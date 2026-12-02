"""Port references + site/VLAN/address filters on IP lists — real Postgres."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db import get_session as get_db_session
from app.main import app
from app.models.core import Room, Site
from app.models.device import Device, DeviceType
from app.models.ip import Ip, IpStatus
from app.models.port import Port
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.user import User, UserRole
from app.models.vlan import Vlan
from app.schemas.common import PageParams
from app.services.ips import list_ips
from app.services.subnets import list_subnet_ips

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


@dataclass
class Seed:
    site_a: int
    site_b: int
    vlan: int
    subnet_a: int
    subnet_b: int
    by_addr: dict[str, int]
    ports: dict[int, int]


@pytest_asyncio.fixture
async def seed(db: AsyncSession) -> AsyncIterator[Seed]:
    site_a = Site(code="SA", name="Site A")
    site_b = Site(code="SB", name="Site B")
    db.add_all([site_a, site_b])
    await db.flush()
    room = Room(site_id=site_a.id, code="R1")
    vlan = Vlan(vlan_id=100, name="v100")
    db.add_all([room, vlan])
    await db.flush()
    switch = Switch(name="sw-a", room_id=room.id, port_count=3)
    device = Device(name="dev-1", type=DeviceType.server, room_id=room.id)
    db.add_all([switch, device])
    await db.flush()
    sa = Subnet(cidr="10.0.1.0/24", site_id=site_a.id, vlan_id=vlan.id)
    sb = Subnet(cidr="10.0.2.0/24", site_id=site_b.id)
    db.add_all([sa, sb])
    await db.flush()

    def ip(subnet: Subnet, addr: str, **kw: object) -> Ip:
        return Ip(subnet_id=subnet.id, address=addr, status=IpStatus.assigned, **kw)

    ips = [
        ip(sa, "10.0.1.5", mac="aa:bb:cc:00:00:05"),  # linked via connected_ip_id
        ip(sa, "10.0.1.50", device_id=device.id),  # linked via device -> port 3
        ip(sa, "10.0.1.51", device_id=device.id),  # both -> connected_ip_id wins
        ip(sa, "10.0.1.52"),  # unlinked
        ip(sb, "10.0.2.5"),
    ]
    db.add_all(ips)
    await db.flush()
    by_addr = {str(i.address).split("/")[0]: i.id for i in ips}
    p1 = Port(switch_id=switch.id, number=1)
    p2 = Port(switch_id=switch.id, number=2, label="uplink",
              connected_ip_id=by_addr["10.0.1.5"])
    p3 = Port(switch_id=switch.id, number=3, connected_device_id=device.id)
    db.add_all([p1, p2, p3])
    await db.flush()
    p1.connected_ip_id = by_addr["10.0.1.51"]  # port 1 by ip, port 3 by device
    await db.commit()
    yield Seed(site_a.id, site_b.id, vlan.id, sa.id, sb.id, by_addr,
               {1: p1.id, 2: p2.id, 3: p3.id})
    await db.rollback()
    for table in ("ports", "switches", "devices", "ips", "subnets", "rooms", "vlans"):
        await db.execute(text(f"DELETE FROM {table}"))
    await db.commit()


async def _list(db: AsyncSession, **kw: object) -> list[str]:
    items, _ = await list_ips(db, PageParams(page=1, page_size=50), **kw)  # type: ignore[arg-type]
    return sorted(str(i.address).split("/")[0] for i in items)


async def test_site_filter(db: AsyncSession, seed: Seed) -> None:
    assert await _list(db, site_id=seed.site_b) == ["10.0.2.5"]
    assert len(await _list(db, site_id=seed.site_a)) == 4


async def test_vlan_filter(db: AsyncSession, seed: Seed) -> None:
    assert len(await _list(db, vlan_id=seed.vlan)) == 4
    assert await _list(db, vlan_id=seed.vlan + 999) == []


async def test_address_exact(db: AsyncSession, seed: Seed) -> None:
    assert await _list(db, address="10.0.1.5") == ["10.0.1.5"]


async def test_q_matches_mac(db: AsyncSession, seed: Seed) -> None:
    assert await _list(db, q="aa:bb") == ["10.0.1.5"]
    assert await _list(db, q="aa:bb:cc:00:00:05") == ["10.0.1.5"]


@pytest_asyncio.fixture
async def http(db: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _db() -> AsyncIterator[AsyncSession]:
        yield db

    app.dependency_overrides[get_db_session] = _db
    app.dependency_overrides[get_current_user] = lambda: User(
        id=1, provider="github", subject="v", email="v@example.com",
        display_name="V", role=UserRole.viewer,
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        yield c
    app.dependency_overrides.clear()


async def test_http_items_carry_cidr_and_port(http: AsyncClient, seed: Seed) -> None:
    r = await http.get("/api/ips", params={"site_id": seed.site_a, "page_size": 50})
    assert r.status_code == 200
    items = {i["address"].split("/")[0]: i for i in r.json()["items"]}
    assert items["10.0.1.5"]["subnet_cidr"] == "10.0.1.0/24"
    assert items["10.0.1.5"]["connected_port"] == {
        "port_id": seed.ports[2], "port_number": 2, "port_label": "uplink",
        "switch_id": items["10.0.1.5"]["connected_port"]["switch_id"],
        "switch_name": "sw-a",
    }
    assert items["10.0.1.50"]["connected_port"]["port_number"] == 3
    assert items["10.0.1.51"]["connected_port"]["port_number"] == 1
    assert items["10.0.1.52"]["connected_port"] is None


async def test_http_filters_and_validation(http: AsyncClient, seed: Seed) -> None:
    r = await http.get("/api/ips", params={"address": "10.0.1.5"})
    assert [i["address"].split("/")[0] for i in r.json()["items"]] == ["10.0.1.5"]
    assert (await http.get("/api/ips", params={"address": "nope"})).status_code == 422
    assert (await http.get("/api/ips", params={"site_id": 0})).status_code == 422
    assert (await http.get("/api/ips", params={"vlan_id": 0})).status_code == 422


async def test_subnet_ips_carry_connected_port(http: AsyncClient, seed: Seed) -> None:
    r = await http.get(f"/api/subnets/{seed.subnet_a}/ips")
    assert r.status_code == 200
    by = {e["address"]: e for e in r.json()["ips"]}
    assert by["10.0.1.5"]["connected_port"]["port_number"] == 2
    assert by["10.0.1.50"]["connected_port"]["port_number"] == 3
    assert by["10.0.1.52"]["connected_port"] is None
    assert by["10.0.1.99"]["status"] == "free"
    assert by["10.0.1.99"]["connected_port"] is None


async def test_list_subnet_ips_service(db: AsyncSession, seed: Seed) -> None:
    _, entries = await list_subnet_ips(db, seed.subnet_a)
    by = {e.address: e for e in entries}
    assert by["10.0.1.51"].connected_port is not None
    assert by["10.0.1.51"].connected_port.port_number == 1
