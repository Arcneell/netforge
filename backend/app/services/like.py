"""LIKE / ILIKE helpers shared by the search-style services."""

from __future__ import annotations

# Backslash as the LIKE/ILIKE escape character — must be escaped itself
# first so a literal backslash in `q` doesn't turn the following escaped
# char back into a wildcard.
LIKE_ESCAPE = "\\"


def escape_like(value: str) -> str:
    """Escape `%`, `_` and the escape character itself so free-text search
    input can't widen its own ILIKE pattern (a hostname or description that
    happens to contain `%` or `_` must match literally, not as a wildcard)."""
    return (
        value.replace(LIKE_ESCAPE, LIKE_ESCAPE * 2)
        .replace("%", f"{LIKE_ESCAPE}%")
        .replace("_", f"{LIKE_ESCAPE}_")
    )
