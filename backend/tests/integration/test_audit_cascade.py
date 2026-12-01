"""Cascaded deletes must leave an audit + outbox trail — real Postgres.

`subnets -> ips` and `switches -> ports -> links` are removed by
`ON DELETE CASCADE` (`passive_deletes=True`), so the ORM never fires
`after_delete` for the children. The delete services emit those entries
explicitly (audit finding B2).
"""

from __future__ import annotations

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ip import Ip, IpStatus
from app.models.link import Link, LinkType
from app.models.port import Port, PortAdminStatus, PortMode
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.user import AuditLog
from app.models.webhook import WebhookOutbox
from app.services.audit import register_audit_listeners
from app.services.subnets import delete_subnet
from app.services.switches import delete_switch

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )

register_audit_listeners()


async def _delete_ids(db: AsyncSession, entity: str, ids: list[int]) -> list[int]:
    rows = await db.execute(
        select(AuditLog.entity_id).where(
            AuditLog.entity == entity,
            AuditLog.action == "delete",
            AuditLog.entity_id.in_(ids),
        )
    )
    return sorted(r for r in rows.scalars().all() if r is not None)


async def _outbox_delete_ids(db: AsyncSession, entity: str, ids: list[int]) -> list[int]:
    rows = await db.execute(
        select(WebhookOutbox.entity_id).where(
            WebhookOutbox.entity == entity,
            WebhookOutbox.event_type == f"{entity}.delete",
            WebhookOutbox.entity_id.in_(ids),
        )
    )
    return sorted(r for r in rows.scalars().all() if r is not None)


async def test_subnet_delete_audits_child_ips(db: AsyncSession, site_id: int) -> None:
    subnet = Subnet(cidr="10.77.0.0/24", site_id=site_id)
    db.add(subnet)
    await db.flush()
    ips = [Ip(subnet_id=subnet.id, address=f"10.77.0.{i}", status=IpStatus.assigned) for i in (1, 2, 3)]
    db.add_all(ips)
    await db.commit()
    subnet_id = subnet.id
    ip_ids = sorted(ip.id for ip in ips)

    await delete_subnet(db, subnet_id)

    assert await _delete_ids(db, "subnet", [subnet_id]) == [subnet_id]
    assert await _delete_ids(db, "ip", ip_ids) == ip_ids
    assert await _outbox_delete_ids(db, "ip", ip_ids) == ip_ids
    left = await db.execute(select(Ip).where(Ip.id.in_(ip_ids)))
    assert left.scalars().all() == []


async def test_switch_delete_audits_ports_and_links(db: AsyncSession) -> None:
    await db.execute(text("DELETE FROM switches WHERE name LIKE 'casc-%'"))
    await db.commit()
    sw_a = Switch(name="casc-a", port_count=2)
    sw_b = Switch(name="casc-b", port_count=2)
    db.add_all([sw_a, sw_b])
    await db.flush()
    p_a1 = Port(switch_id=sw_a.id, number=1, mode=PortMode.access, admin_status=PortAdminStatus.up)
    p_a2 = Port(switch_id=sw_a.id, number=2, mode=PortMode.access, admin_status=PortAdminStatus.up)
    p_b1 = Port(switch_id=sw_b.id, number=1, mode=PortMode.access, admin_status=PortAdminStatus.up)
    db.add_all([p_a1, p_a2, p_b1])
    await db.flush()
    link = Link(port_a_id=p_a1.id, port_b_id=p_b1.id, link_type=LinkType.copper)
    db.add(link)
    await db.commit()
    link_id = link.id
    a_port_ids = sorted([p_a1.id, p_a2.id])
    switch_id = sw_a.id

    await delete_switch(db, switch_id)

    assert await _delete_ids(db, "switch", [switch_id]) == [switch_id]
    assert await _delete_ids(db, "port", a_port_ids) == a_port_ids
    assert await _outbox_delete_ids(db, "port", a_port_ids) == a_port_ids
    assert await _delete_ids(db, "link", [link_id]) == [link_id]
    assert await _outbox_delete_ids(db, "link", [link_id]) == [link_id]
    # The other switch's port survives and is not reported as deleted.
    assert await _delete_ids(db, "port", [p_b1.id]) == []
