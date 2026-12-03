"""Sites overview + site filter on switches/devices — real Postgres."""

from __future__ import annotations

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Room, Site
from app.models.device import Device, DeviceType
from app.models.ip import Ip, IpStatus
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.vlan import Vlan

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


_CLEAN = (
    "DELETE FROM ports WHERE switch_id IN (SELECT id FROM switches WHERE name LIKE 'so-%')",
    "DELETE FROM switches WHERE name LIKE 'so-%'",
    "DELETE FROM devices WHERE name LIKE 'so-%'",
    "DELETE FROM ips WHERE subnet_id IN (SELECT id FROM subnets WHERE site_id IN "
    "(SELECT id FROM sites WHERE code LIKE 'SO-%'))",
    "DELETE FROM subnets WHERE site_id IN (SELECT id FROM sites WHERE code LIKE 'SO-%')",
    "DELETE FROM rooms WHERE code LIKE 'so-%'",
    "DELETE FROM sites WHERE code LIKE 'SO-%'",
    "DELETE FROM vlans WHERE name LIKE 'so-%'",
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


async def _seed(db: AsyncSession) -> tuple[int, int]:
    par = Site(code="SO-PAR", name="Paris overview", address="1 rue X")
    lyo = Site(code="SO-LYO", name="Lyon overview")
    vlan = Vlan(vlan_id=3110, name="so-users")
    db.add_all([par, lyo, vlan])
    await db.flush()
    r1 = Room(site_id=par.id, code="so-r1")
    r2 = Room(site_id=par.id, code="so-r2")
    db.add_all([r2, r1])
    await db.flush()
    s1 = Subnet(cidr="10.31.1.0/24", site_id=par.id, vlan_id=vlan.id)
    s2 = Subnet(cidr="10.31.2.0/24", site_id=par.id, vlan_id=vlan.id)
    db.add_all([s1, s2])
    await db.flush()
    db.add_all(
        [
            Ip(subnet_id=s1.id, address="10.31.1.5", status=IpStatus.assigned),
            Ip(subnet_id=s1.id, address="10.31.1.6", status=IpStatus.assigned),
            Ip(subnet_id=s2.id, address="10.31.2.5", status=IpStatus.assigned),
            Switch(name="so-sw-a", port_count=8, room_id=r1.id),
            Switch(name="so-sw-b", port_count=8, room_id=r1.id),
            Switch(name="so-sw-orphan", port_count=8),
            Device(name="so-dev-a", type=DeviceType.server, room_id=r1.id),
        ]
    )
    await db.commit()
    return par.id, lyo.id


async def test_sites_overview_counts(http: AsyncClient, db: AsyncSession) -> None:
    await _seed(db)
    r = await http.get("/api/sites/overview")
    assert r.status_code == 200
    by_code = {s["code"]: s for s in r.json()}
    par, lyo = by_code["SO-PAR"], by_code["SO-LYO"]
    assert (par["subnet_count"], par["ip_count"], par["vlan_count"]) == (2, 3, 1)
    assert (par["switch_count"], par["device_count"]) == (2, 1)
    assert par["address"] == "1 rue X"
    assert [x["code"] for x in par["rooms"]] == ["so-r1", "so-r2"]
    r1, r2 = par["rooms"]
    assert (r1["switch_count"], r1["device_count"]) == (2, 1)
    assert (r2["switch_count"], r2["device_count"]) == (0, 0)
    assert lyo["rooms"] == []
    assert [lyo[k] for k in (
        "subnet_count", "ip_count", "vlan_count", "switch_count", "device_count"
    )] == [0, 0, 0, 0, 0]
    codes = [s["code"] for s in r.json()]
    assert codes == sorted(codes)


async def test_site_filter_on_switches_and_devices(
    http: AsyncClient, db: AsyncSession
) -> None:
    par_id, lyo_id = await _seed(db)
    r = await http.get(f"/api/switches?site_id={par_id}")
    assert r.status_code == 200
    assert sorted(s["name"] for s in r.json()["items"]) == ["so-sw-a", "so-sw-b"]
    r = await http.get(f"/api/devices?site_id={par_id}")
    assert [d["name"] for d in r.json()["items"]] == ["so-dev-a"]
    r = await http.get(f"/api/devices?site_id={lyo_id}")
    assert r.status_code == 200
    assert r.json()["items"] == []
    assert r.json()["total"] == 0
    r = await http.get("/api/switches?site_id=0")
    assert r.status_code == 422
