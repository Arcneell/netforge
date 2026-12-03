"""VLAN x site matrix — real Postgres."""

from __future__ import annotations

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Site
from app.models.ip import Ip, IpStatus
from app.models.port import Port, PortMode, PortVlan
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.vlan import Vlan
from app.models.vrf import Vrf

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


_CLEAN = ("ports", "switches", "ips", "subnets", "vrfs", "sites", "vlans")


async def _wipe(db: AsyncSession) -> None:
    for table in _CLEAN:
        await db.execute(text(f"DELETE FROM {table}"))
    await db.commit()


@pytest_asyncio.fixture(autouse=True)
async def _clean(db: AsyncSession):
    await _wipe(db)
    yield
    await _wipe(db)


async def test_vlan_matrix(http: AsyncClient, db: AsyncSession) -> None:
    par = Site(code="PAR", name="Paris")
    lyo = Site(code="LYO", name="Lyon")
    v10 = Vlan(vlan_id=10, name="users")
    v20 = Vlan(vlan_id=20, name="voice")
    v98 = Vlan(vlan_id=98, name="orphan")
    v99 = Vlan(vlan_id=99, name="trunked")
    vrf = Vrf(name="matrix-vrf")
    db.add_all([par, lyo, v10, v20, v98, v99, vrf])
    await db.flush()
    s10_par = Subnet(cidr="10.1.10.0/24", site_id=par.id, vlan_id=v10.id)
    s10_lyo = Subnet(cidr="10.2.10.0/24", site_id=lyo.id, vlan_id=v10.id)
    s20_b = Subnet(cidr="10.1.20.128/25", site_id=par.id, vlan_id=v20.id)
    s20_a = Subnet(cidr="10.1.20.0/25", site_id=par.id, vlan_id=v20.id, vrf_id=vrf.id)
    db.add_all([s10_par, s10_lyo, s20_b, s20_a])
    await db.flush()
    db.add_all(
        [
            Ip(subnet_id=s10_par.id, address="10.1.10.5", status=IpStatus.assigned),
            Ip(subnet_id=s10_par.id, address="10.1.10.6", status=IpStatus.assigned),
        ]
    )
    sw = Switch(name="sw-matrix", port_count=3)
    db.add(sw)
    await db.flush()
    access = Port(switch_id=sw.id, number=1, mode=PortMode.access, native_vlan_id=v10.id)
    trunk = Port(switch_id=sw.id, number=2, mode=PortMode.trunk)
    db.add_all([access, trunk])
    await db.flush()
    db.add_all(
        [
            PortVlan(port_id=access.id, vlan_id=v10.id),
            PortVlan(port_id=trunk.id, vlan_id=v99.id),
        ]
    )
    await db.commit()

    r = await http.get("/api/vlans/matrix")
    assert r.status_code == 200
    body = r.json()
    assert [s["code"] for s in body["sites"]] == ["LYO", "PAR"]
    rows = {v["vlan_id"]: v for v in body["vlans"]}
    assert [v["vlan_id"] for v in body["vlans"]] == [10, 20, 98, 99]

    site_code = {s["id"]: s["code"] for s in body["sites"]}
    assert [site_code[c["site_id"]] for c in rows[10]["cells"]] == ["LYO", "PAR"]
    par_cell = rows[10]["cells"][1]
    assert par_cell["subnets"][0]["used"] == 2
    assert par_cell["subnets"][0]["usable"] == 254

    assert len(rows[20]["cells"]) == 1
    assert [s["cidr"] for s in rows[20]["cells"][0]["subnets"]] == [
        "10.1.20.0/25",
        "10.1.20.128/25",
    ]

    assert rows[98]["cells"] == []
    assert rows[98]["port_count"] == 0
    assert rows[99]["port_count"] == 1
    assert rows[10]["port_count"] == 1
