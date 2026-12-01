"""Byte-level handling of the uploaded payloads.

Decoding, delimiter, header rewriting and ZIP explosion — everything that
happens before a single row is validated, plus the size caps that bound the
memory and transaction time of a bulk upload.
"""

from __future__ import annotations

import csv
import io
import zipfile

from fastapi import HTTPException

from app.services.csv_formula import unguard_cell

# Hard caps to keep memory + transaction time bounded. Tuned so a full
# round-trip of `/api/exports/all` always fits.
BULK_MAX_FILES = 50
BULK_MAX_TOTAL_BYTES = 50 * 1024 * 1024  # 50 MiB total across all CSVs
ZIP_MAX_UNCOMPRESSED = 50 * 1024 * 1024  # guard against zip bombs

# Sentinel key `_parse_csv` uses to flag a malformed row instead of raising.
# `driver._import_one` checks for it before handing the row to Pydantic and
# turns it into a normal `ImportErrorRow` in the report.
TOO_MANY_COLUMNS_KEY = "__too_many_columns__"

# `_parse_csv` / `_read_headers` decode with `errors="replace"` so a single
# mis-encoded byte can't turn into a 500 for the whole import — but silently
# swallowing it means the operator has no idea a value was corrupted.
# Every invalid byte sequence is replaced by this exact character, so its
# presence in a decoded cell is a reliable (if approximate — a file that
# legitimately contains U+FFFD looks the same) signal of a decode failure.
REPLACEMENT_CHAR = "�"


def _rows_with_invalid_encoding(rows: list[dict[str, str]]) -> list[int]:
    """0-based positions (within `rows`) of data rows still carrying the
    Unicode replacement character after decoding.

    Called by the driver right after `_parse_csv` so it can turn a silent
    `errors="replace"` substitution into a per-line warning in the import
    report instead of leaving the operator to discover the corrupted value
    on their own later.
    """
    return [
        i
        for i, row in enumerate(rows)
        if any(REPLACEMENT_CHAR in v for v in row.values() if isinstance(v, str))
    ]


def _parse_csv(content: bytes) -> list[dict[str, str]]:
    text = content.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text), delimiter=";")
    rows: list[dict[str, str]] = []
    for raw in reader:
        # `csv.DictReader`'s default `restkey` is `None` — a row with more
        # fields than the header stuffs the overflow under `raw[None]` as a
        # list. The old `(v or "").strip()` below assumed every value was a
        # string and crashed with `AttributeError: 'list' object has no
        # attribute 'strip'` on any such row, turning one malformed CSV line
        # into a 500 for the whole import. Drop the overflow bucket and flag
        # the row instead so the caller can report a clean per-row error.
        if raw.pop(None, None):
            rows.append({TOO_MANY_COLUMNS_KEY: "1"})
            continue
        # Export prefixes one quote to formula-looking text; take it back off
        # every cell so `-core` does not return as `'-core`.
        rows.append(
            {(k or "").strip(): unguard_cell((v or "").strip()) for k, v in raw.items()}
        )
    return rows


def _read_headers(content: bytes) -> list[str]:
    """Return the column names from the first line of the CSV, or [] if the
    file is empty / unreadable."""
    text = content.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(text), delimiter=";")
    try:
        first = next(reader)
    except StopIteration:
        return []
    return [(h or "").strip() for h in first if h is not None]


def apply_column_mapping(content: bytes, mapping: dict[str, str | None]) -> bytes:
    """Rewrite the header row of a CSV in-memory using `{csv_column → canonical}`.

    - A mapping value of `None` (or a value that resolves to the canonical
      name `null`) means "drop this column entirely" — the rest of the
      rows lose that field as well.
    - Headers absent from the mapping are passed through verbatim, which
      is what lets the AI assistant only worry about the columns it
      successfully identified.
    - The CSV is assumed to use the canonical NetForge encoding (`;`
      delimiter, `utf-8-sig`). Mixed delimiters in the same file are not
      supported because the import pipeline doesn't accept them either.

    Returns the rewritten bytes. The original `content` is not mutated.
    """
    if not mapping:
        return content
    text = content.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(text), delimiter=";")
    try:
        headers = next(reader)
    except StopIteration:
        return content
    # Build per-column decisions in original order: either the rewritten
    # name (and we keep the column) or None (and we drop the column from
    # every row below). Decisions stored as a list of (keep, new_name).
    decisions: list[tuple[bool, str | None]] = []
    for h in headers:
        target = mapping.get(h, h) if h in mapping else h
        if target is None:
            decisions.append((False, None))
        else:
            decisions.append((True, str(target)))
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";")
    writer.writerow([new_name for keep, new_name in decisions if keep])
    for row in reader:
        # Skip empty trailing lines without breaking — csv emits a `[]` for
        # them.
        if not row:
            writer.writerow([])
            continue
        writer.writerow(
            [
                row[i] if i < len(row) else ""
                for i, (keep, _new_name) in enumerate(decisions)
                if keep
            ]
        )
    return out.getvalue().encode("utf-8-sig")


def extract_zip(
    content: bytes, *, bulk_budget: int | None = None
) -> list[tuple[str, bytes]]:
    """Pull every .csv member out of a ZIP archive.

    Rejects anything that would expand beyond `ZIP_MAX_UNCOMPRESSED` — defends
    against zip bombs without forcing us to disk-spool. Non-CSV members are
    silently skipped (a backup ZIP may legitimately contain a README).

    `bulk_budget` is the number of uncompressed bytes the caller can still
    accept across a whole bulk upload. When set, extraction aborts with the
    `BULK_TOO_LARGE` envelope as soon as this archive's output would exceed
    it, mid-archive, instead of inflating everything first.
    """
    try:
        zf = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=400,
            detail={
                "error": {
                    "code": "BAD_ZIP",
                    "message": f"ZIP archive is invalid: {exc}",
                }
            },
        ) from exc

    # Bound the decompressed budget against ACTUAL bytes read, not the
    # attacker-supplied `info.file_size` field from the ZIP central
    # directory. A malicious ZIP can declare each member as 1 byte and
    # then explode on `fh.read()` — the previous check (`total +=
    # info.file_size`) accepted that lie and OOM'd the worker.
    out: list[tuple[str, bytes]] = []
    remaining = ZIP_MAX_UNCOMPRESSED
    for info in zf.infolist():
        if info.is_dir():
            continue
        name = info.filename.rsplit("/", 1)[-1]
        if not name.lower().endswith(".csv"):
            continue
        # First-line defence: if the declared size already overflows the
        # remaining budget we can refuse without opening the member. Cheap
        # and catches non-malicious "this export is huge" cases.
        if bulk_budget is not None and info.file_size > bulk_budget:
            _raise_bulk_too_large(bulk_budget)
        if info.file_size > remaining:
            _raise_zip_too_large()
        with zf.open(info, "r") as fh:
            # Read at most `remaining + 1` so we can detect overflow even
            # when the header lied about the size. The extra byte means
            # we never read more than the cap (limit on the next member
            # is reduced to 0, which triggers the refusal above).
            limit = remaining if bulk_budget is None else min(remaining, bulk_budget)
            buf = fh.read(limit + 1)
            if len(buf) > limit:
                if bulk_budget is not None and limit == bulk_budget < remaining:
                    _raise_bulk_too_large(bulk_budget)
                _raise_zip_too_large()
            remaining -= len(buf)
            if bulk_budget is not None:
                bulk_budget -= len(buf)
            out.append((name, buf))
    return out


def _raise_bulk_too_large(budget: int) -> None:
    raise HTTPException(
        status_code=400,
        detail={
            "error": {
                "code": "BULK_TOO_LARGE",
                "message": "Total upload exceeds the bulk byte limit.",
                "details": {"max_remaining": budget},
            }
        },
    )


def _raise_zip_too_large() -> None:
    raise HTTPException(
        status_code=400,
        detail={
            "error": {
                "code": "ZIP_TOO_LARGE",
                "message": (
                    f"ZIP expands to more than "
                    f"{ZIP_MAX_UNCOMPRESSED} bytes uncompressed."
                ),
            }
        },
    )
