"""Subnet tree allocation / free blocks — real Postgres."""

from __future__ import annotations

from ipaddress import IPv4Network

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Site
from app.models.subnet import Subnet

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


async def test_tree_free_blocks_ignore_site_filter(
    http: AsyncClient, db: AsyncSession
) -> None:
    site_a = Site(code="TA", name="Site A")
    site_b = Site(code="TB", name="Site B")
    db.add_all([site_a, site_b])
    await db.flush()
    container = Subnet(cidr="10.77.0.0/16", site_id=site_a.id)
    db.add(container)
    await db.flush()
    db.add_all(
        [
            Subnet(cidr="10.77.1.0/24", site_id=site_a.id, parent_subnet_id=container.id),
            Subnet(cidr="10.77.2.0/24", site_id=site_b.id, parent_subnet_id=container.id),
        ]
    )
    await db.commit()

    r = await http.get(
        "/api/subnets/tree", params={"site_id": site_a.id, "auto_group_prefix": 0}
    )
    assert r.status_code == 200
    root = r.json()[0]
    assert root["cidr"] == "10.77.0.0/16"
    assert root["allocated"] == 512
    assert [c["cidr"] for c in root["children"]] == ["10.77.1.0/24"]
    assert root["free_blocks"][0] == {"cidr": "10.77.0.0/24", "size": 256}
    other = IPv4Network("10.77.2.0/24")
    assert not any(IPv4Network(b["cidr"]).overlaps(other) for b in root["free_blocks"])
