"""IP search must treat the query literally — real Postgres (audit finding B9)."""

from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ip import Ip, IpStatus
from app.models.subnet import Subnet
from app.schemas.common import PageParams
from app.services.ips import list_ips

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


async def _seed(db: AsyncSession, site_id: int) -> None:
    subnet = Subnet(cidr="10.0.0.0/24", site_id=site_id)
    db.add(subnet)
    await db.flush()
    db.add_all(
        [
            Ip(subnet_id=subnet.id, address="10.0.0.1", status=IpStatus.assigned,
               hostname="plain-host"),
            Ip(subnet_id=subnet.id, address="10.0.0.2", status=IpStatus.assigned,
               hostname="50%_off"),
        ]
    )
    await db.commit()


async def _search(db: AsyncSession, q: str) -> list[str]:
    items, _ = await list_ips(db, PageParams(page=1, page_size=50), q=q)
    return sorted(str(i.address) for i in items)


async def test_ip_search_escapes_like_wildcards(db: AsyncSession, site_id: int) -> None:
    await _seed(db, site_id)
    # `%` is a literal: only the hostname that really contains it matches.
    assert await _search(db, "%") == ["10.0.0.2"]
    assert await _search(db, "_") == ["10.0.0.2"]
    assert await _search(db, "%_o") == ["10.0.0.2"]
    assert await _search(db, "0%1") == []


async def test_ip_search_ignores_prefix_length(db: AsyncSession, site_id: int) -> None:
    await _seed(db, site_id)
    # `text(inet)` renders `10.0.0.1/32`; the prefix length is not searchable.
    assert await _search(db, "32") == []
    assert await _search(db, "/32") == []
    assert await _search(db, "0.0.1") == ["10.0.0.1"]
