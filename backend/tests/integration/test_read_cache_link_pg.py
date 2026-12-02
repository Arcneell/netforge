"""An in-place link edit must move the read-cache fingerprint — real Postgres.

`links` used to be tracked by `max(id)`, which an UPDATE of `speed_mbps` or
`link_type` never moves, so cached topology stayed stale until the TTL
(audit finding B5). `links.updated_at` (column + trigger, migration 0025)
closes that.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.link import Link, LinkType
from app.models.port import Port, PortAdminStatus, PortMode, PortVlan
from app.models.switch import Switch
from app.models.vlan import Vlan
from app.services.read_cache import _fingerprint

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


async def _make_link(db: AsyncSession) -> Link:
    await db.execute(text("DELETE FROM switches WHERE name LIKE 'rc-%'"))
    await db.commit()
    sw_a = Switch(name="rc-a", port_count=1)
    sw_b = Switch(name="rc-b", port_count=1)
    db.add_all([sw_a, sw_b])
    await db.flush()
    p_a = Port(switch_id=sw_a.id, number=1, mode=PortMode.access, admin_status=PortAdminStatus.up)
    p_b = Port(switch_id=sw_b.id, number=1, mode=PortMode.access, admin_status=PortAdminStatus.up)
    db.add_all([p_a, p_b])
    await db.flush()
    lo, hi = sorted((p_a.id, p_b.id))
    link = Link(port_a_id=lo, port_b_id=hi, link_type=LinkType.copper, speed_mbps=1000)
    db.add(link)
    await db.commit()
    return link


async def test_link_update_changes_fingerprint(db: AsyncSession) -> None:
    link = await _make_link(db)
    before = await _fingerprint(db)
    await db.commit()  # end the read transaction so the next now() is fresh

    link.speed_mbps = 10000
    await db.commit()

    assert await _fingerprint(db) != before


async def test_raw_sql_link_update_changes_fingerprint(db: AsyncSession) -> None:
    """The DB trigger, not only the ORM `onupdate`, bumps `updated_at`."""
    link = await _make_link(db)
    before = await _fingerprint(db)
    await db.commit()

    await db.execute(text("UPDATE links SET link_type = 'fiber' WHERE id = :i"), {"i": link.id})
    await db.commit()

    assert await _fingerprint(db) != before


async def test_fingerprint_survives_large_port_vlan_port_id(db: AsyncSession) -> None:
    """`sum(port_id * 1_000_003 + vlan_id)` overflowed INTEGER once a
    `port_vlan.port_id` passed ~2147, so every cached read returned 500."""
    await db.execute(text("DELETE FROM switches WHERE name LIKE 'rc-%'"))
    await db.execute(text("DELETE FROM vlans WHERE name = 'rc-vlan'"))
    await db.commit()
    sw = Switch(name="rc-big", port_count=1)
    db.add(sw)
    await db.flush()
    port = Port(id=5000, switch_id=sw.id, number=1, mode=PortMode.access, admin_status=PortAdminStatus.up)
    vlan = Vlan(vlan_id=3999, name="rc-vlan")
    db.add_all([port, vlan])
    await db.flush()
    db.add(PortVlan(port_id=port.id, vlan_id=vlan.id))
    await db.commit()

    with_row = await _fingerprint(db)
    assert len(with_row) == 20
    int(with_row, 16)  # hex digest
    await db.commit()

    await db.execute(text("DELETE FROM port_vlan WHERE port_id = :p"), {"p": port.id})
    await db.commit()

    assert await _fingerprint(db) != with_row
