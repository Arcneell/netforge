"""VLAN detail (subnets, sites, ports) — real Postgres."""

from __future__ import annotations

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Room, Site
from app.models.ip import Ip, IpStatus
from app.models.port import Port, PortMode, PortVlan
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.vlan import Vlan
from app.services.vlan_matrix import get_vlan_detail

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


_CLEAN = (
    "DELETE FROM ports WHERE switch_id IN (SELECT id FROM switches WHERE name LIKE 'vd-%')",
    "DELETE FROM switches WHERE name LIKE 'vd-%'",
    "DELETE FROM ips WHERE subnet_id IN (SELECT id FROM subnets WHERE site_id IN "
    "(SELECT id FROM sites WHERE code LIKE 'VD-%'))",
    "DELETE FROM subnets WHERE site_id IN (SELECT id FROM sites WHERE code LIKE 'VD-%')",
    "DELETE FROM rooms WHERE code LIKE 'vd-%'",
    "DELETE FROM sites WHERE code LIKE 'VD-%'",
    "DELETE FROM vlans WHERE name LIKE 'vd-%'",
)


async def _wipe(db: AsyncSession) -> None:
    await db.rollback()
    for stmt in _CLEAN:
        await db.execute(text(stmt))
    await db.commit()


@pytest_asyncio.fixture(autouse=True)
async def _clean(db: AsyncSession):
    await _wipe(db)
    yield
    await _wipe(db)


async def _seed(db: AsyncSession) -> int:
    """Seed with unique names; returns the VLAN pk."""
    par = Site(code="VD-PAR", name="Paris detail")
    lyo = Site(code="VD-LYO", name="Lyon detail")
    vlan = Vlan(vlan_id=3010, name="vd-users")
    db.add_all([par, lyo, vlan])
    await db.flush()
    room = Room(site_id=par.id, code="vd-r1")
    db.add(room)
    await db.flush()
    s_par = Subnet(cidr="10.1.10.0/24", site_id=par.id, vlan_id=vlan.id)
    s_lyo = Subnet(cidr="10.2.10.0/24", site_id=lyo.id, vlan_id=vlan.id)
    db.add_all([s_par, s_lyo])
    await db.flush()
    db.add(Ip(subnet_id=s_par.id, address="10.1.10.5", status=IpStatus.assigned))
    sw_a = Switch(name="vd-sw-a", port_count=8, room_id=room.id)
    sw_b = Switch(name="vd-sw-b", port_count=8)
    db.add_all([sw_a, sw_b])
    await db.flush()
    access = Port(switch_id=sw_a.id, number=3, mode=PortMode.access, native_vlan_id=vlan.id)
    both = Port(switch_id=sw_a.id, number=4, mode=PortMode.trunk, native_vlan_id=vlan.id)
    trunk = Port(switch_id=sw_b.id, number=5, mode=PortMode.trunk)
    db.add_all([access, both, trunk])
    await db.flush()
    db.add_all(
        [
            PortVlan(port_id=both.id, vlan_id=vlan.id),
            PortVlan(port_id=trunk.id, vlan_id=vlan.id),
        ]
    )
    await db.commit()
    return vlan.id


async def test_vlan_detail(http: AsyncClient, db: AsyncSession) -> None:
    vlan_pk = await _seed(db)
    r = await http.get(f"/api/vlans/{vlan_pk}/detail")
    assert r.status_code == 200
    body = r.json()
    assert body["vlan"]["vlan_id"] == 3010
    assert [s["site_code"] for s in body["subnets"]] == ["VD-LYO", "VD-PAR"]
    par_subnet = body["subnets"][1]
    assert par_subnet["used"] == 1
    assert par_subnet["usable"] == 254
    assert [(p["switch_name"], p["port_number"], p["tagged"]) for p in body["ports"]] == [
        ("vd-sw-a", 3, False),
        ("vd-sw-a", 4, False),
        ("vd-sw-b", 5, True),
    ]
    assert body["ports"][0]["mode"] == "access"
    assert body["ports"][2]["site_id"] is None
    assert body["ports"][0]["site_id"] is not None
    assert body["ports_total"] == 3
    sites = {s["code"]: s for s in body["sites"]}
    assert [s["code"] for s in body["sites"]] == ["VD-LYO", "VD-PAR"]
    assert (sites["VD-LYO"]["subnet_count"], sites["VD-LYO"]["port_count"]) == (1, 0)
    assert (sites["VD-PAR"]["subnet_count"], sites["VD-PAR"]["port_count"]) == (1, 2)


async def test_vlan_detail_ports_cap(db: AsyncSession) -> None:
    vlan_pk = await _seed_second(db)
    detail = await get_vlan_detail(db, vlan_pk, ports_cap=2)
    assert len(detail["ports"]) == 2
    assert detail["ports_total"] == 3


async def _seed_second(db: AsyncSession) -> int:
    vlan = Vlan(vlan_id=3011, name="vd-cap")
    db.add(vlan)
    await db.flush()
    sw = Switch(name="vd-sw-cap", port_count=8)
    db.add(sw)
    await db.flush()
    db.add_all(
        Port(switch_id=sw.id, number=n, mode=PortMode.access, native_vlan_id=vlan.id)
        for n in (1, 2, 3)
    )
    await db.commit()
    return vlan.id


async def test_vlan_detail_unknown_404(http: AsyncClient) -> None:
    r = await http.get("/api/vlans/999999/detail")
    assert r.status_code == 404
    assert r.json()["detail"]["error"]["code"] == "NOT_FOUND"
