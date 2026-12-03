"""Free-space computation inside a parent prefix."""

from __future__ import annotations

from collections.abc import Sequence
from ipaddress import IPv4Network, summarize_address_range
from typing import TypedDict

FREE_BLOCKS_CAP = 32


class FreeBlock(TypedDict):
    cidr: str
    size: int


def free_blocks(
    parent_cidr: str,
    child_cidrs: Sequence[str],
    cap: int = FREE_BLOCKS_CAP,
) -> tuple[list[FreeBlock], bool]:
    """Return the CIDR blocks of `parent_cidr` not covered by any child.

    Children outside the parent are ignored and overlapping children are
    merged. When more than `cap` blocks result, the `cap` largest are kept
    (ties: lower address first), returned in address order, and the second
    tuple item is True.
    """
    parent = IPv4Network(parent_cidr, strict=False)
    p_start = int(parent.network_address)
    p_end = int(parent.broadcast_address)

    spans: list[tuple[int, int]] = []
    for c in child_cidrs:
        net = IPv4Network(c, strict=False)
        start, end = int(net.network_address), int(net.broadcast_address)
        if start < p_start or end > p_end:
            continue
        spans.append((start, end))
    spans.sort()

    blocks: list[FreeBlock] = []
    cursor = p_start

    def _emit(lo: int, hi: int) -> None:
        for n in summarize_address_range(
            IPv4Network(lo).network_address,
            IPv4Network(hi).network_address,
        ):
            blocks.append({"cidr": str(n), "size": n.num_addresses})

    for start, end in spans:
        if start > cursor:
            _emit(cursor, start - 1)
        cursor = max(cursor, end + 1)
    if cursor <= p_end:
        _emit(cursor, p_end)

    if len(blocks) <= cap:
        return blocks, False
    indexed = sorted(
        enumerate(blocks), key=lambda ib: (-ib[1]["size"], ib[0])
    )[:cap]
    kept = [b for _, b in sorted(indexed, key=lambda ib: ib[0])]
    return kept, True
