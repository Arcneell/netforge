from __future__ import annotations

from app.services.prefix_space import free_blocks


def test_gaps_between_children() -> None:
    assert free_blocks("10.0.0.0/24", ["10.0.0.0/26", "10.0.0.128/27"]) == (
        [
            {"cidr": "10.0.0.64/26", "size": 64},
            {"cidr": "10.0.0.160/27", "size": 32},
            {"cidr": "10.0.0.192/26", "size": 64},
        ],
        False,
    )


def test_no_children_and_full() -> None:
    assert free_blocks("10.0.0.0/24", []) == (
        [{"cidr": "10.0.0.0/24", "size": 256}],
        False,
    )
    assert free_blocks("10.0.0.0/24", ["10.0.0.0/25", "10.0.0.128/25"]) == ([], False)


def test_overlap_and_outside_ignored() -> None:
    blocks, trunc = free_blocks(
        "10.0.0.0/24", ["10.0.0.0/25", "10.0.0.0/26", "10.9.0.0/24"]
    )
    assert blocks == [{"cidr": "10.0.0.128/25", "size": 128}]
    assert trunc is False


def test_numeric_order_and_decomposition() -> None:
    blocks, trunc = free_blocks("10.0.0.0/16", ["10.0.100.0/24", "10.0.20.0/24"])
    assert [b["cidr"] for b in blocks] == [
        "10.0.0.0/20", "10.0.16.0/22", "10.0.21.0/24", "10.0.22.0/23",
        "10.0.24.0/21", "10.0.32.0/19", "10.0.64.0/19", "10.0.96.0/22",
        "10.0.101.0/24", "10.0.102.0/23", "10.0.104.0/21", "10.0.112.0/20",
        "10.0.128.0/17",
    ]  # fmt: skip
    assert sum(b["size"] for b in blocks) == 65024
    assert trunc is False


def test_cap_keeps_largest() -> None:
    blocks, trunc = free_blocks(
        "10.0.0.0/24", [f"10.0.0.{i}/30" for i in range(0, 128, 8)], cap=4
    )
    assert [b["cidr"] for b in blocks] == [
        "10.0.0.4/30", "10.0.0.12/30", "10.0.0.20/30", "10.0.0.128/25",
    ]  # fmt: skip
    assert trunc is True
