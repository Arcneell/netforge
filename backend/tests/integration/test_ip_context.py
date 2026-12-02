"""IP context + switch port occupancy endpoints — real Postgres."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Room, Site
from app.models.device import Device, DeviceType
from app.models.ip import Ip, IpStatus
from app.models.link import Link, LinkType
from app.models.port import Port, PortAdminStatus, PortMode
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.vlan import Vlan

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


@dataclass
class Seed:
    site: int
    vlan: int
    subnet: int
    sw_a: int
    sw_core: int
    ips: dict[str, int]
    ports_a: dict[int, int]
    ports_core: dict[int, int]
    device: int


@pytest_asyncio.fixture
async def seed(db: AsyncSession) -> AsyncIterator[Seed]:
    site = Site(code="SA", name="Site A")
    db.add(site)
    await db.flush()
    room = Room(site_id=site.id, code="R1")
    vlan = Vlan(vlan_id=100, name="v100", color="#aabbcc")
    db.add_all([room, vlan])
    await db.flush()
    sw_a = Switch(name="sw-a", room_id=room.id, port_count=4)
    sw_core = Switch(name="sw-core", room_id=None, port_count=2)
    device = Device(name="srv-1", type=DeviceType.server, room_id=room.id)
    subnet = Subnet(cidr="10.0.1.0/24", gateway="10.0.1.1", site_id=site.id, vlan_id=vlan.id)
    db.add_all([sw_a, sw_core, device, subnet])
    await db.flush()
    ips = [
        Ip(subnet_id=subnet.id, address="10.0.1.5", hostname="web", status=IpStatus.assigned,
           device_id=device.id),
        Ip(subnet_id=subnet.id, address="10.0.1.6", status=IpStatus.assigned),
        Ip(subnet_id=subnet.id, address="10.0.1.7", status=IpStatus.assigned,
           device_id=device.id),
        Ip(subnet_id=subnet.id, address="10.0.1.8", status=IpStatus.reserved),
    ]
    db.add_all(ips)
    await db.flush()
    by = {str(i.address).split("/")[0]: i.id for i in ips}
    pa = [Port(switch_id=sw_a.id, number=n) for n in (1, 2, 3, 4)]
    pc = [Port(switch_id=sw_core.id, number=n) for n in (1, 2)]
    db.add_all(pa + pc)
    await db.flush()
    pa[1].connected_ip_id = by["10.0.1.5"]  # sw-a:2
    pa[1].label = "web"
    pa[1].mode = PortMode.hybrid
    pa[2].connected_device_id = device.id  # sw-a:3 (device only)
    pa[3].connected_ip_id = by["10.0.1.6"]  # sw-a:4 (no hostname)
    pa[3].admin_status = PortAdminStatus.down
    uplink = sorted([pa[0].id, pc[0].id])  # sw-a:1 <-> sw-core:1
    # Same-switch link must never show up as an uplink.
    internal = sorted([pa[2].id, pa[3].id])
    db.add_all([
        Link(port_a_id=uplink[0], port_b_id=uplink[1], link_type=LinkType.fiber),
        Link(port_a_id=internal[0], port_b_id=internal[1], link_type=LinkType.copper),
    ])
    await db.commit()
    yield Seed(site.id, vlan.id, subnet.id, sw_a.id, sw_core.id, by,
               {p.number: p.id for p in pa}, {p.number: p.id for p in pc}, device.id)
    await db.rollback()
    for table in ("links", "ports", "switches", "devices", "ips", "subnets", "rooms", "vlans"):
        await db.execute(text(f"DELETE FROM {table}"))
    await db.commit()


async def test_context_of_ip_on_port(http: AsyncClient, seed: Seed) -> None:
    r = await http.get(f"/api/ips/{seed.ips['10.0.1.5']}/context")
    assert r.status_code == 200
    body = r.json()
    assert body["ip"]["address"].split("/")[0] == "10.0.1.5"
    assert body["subnet"] == {"id": seed.subnet, "cidr": "10.0.1.0/24", "gateway": "10.0.1.1"}
    assert body["site"] == {"id": seed.site, "code": "SA", "name": "Site A"}
    assert body["vlan"] == {"id": seed.vlan, "vlan_id": 100, "name": "v100", "color": "#aabbcc"}
    assert body["device"] == {"id": seed.device, "name": "srv-1"}
    port = body["ports"][0]
    assert port["port_id"] == seed.ports_a[2]
    assert port["port_number"] == 2
    assert port["port_label"] == "web"
    assert port["switch_name"] == "sw-a"
    assert port["port_mode"] == "hybrid"
    assert port["room"]["code"] == "R1"
    assert port["via"] == "ip"
    assert port["uplinks"] == [{
        "local_port_number": 1,
        "remote_switch_id": seed.sw_core,
        "remote_switch_name": "sw-core",
        "remote_port_number": 1,
    }]


async def test_context_uplinks_are_ordered(http: AsyncClient, db: AsyncSession, seed: Seed) -> None:
    # Extra links inserted in "wrong" order: sw-a:6 -> core:3 first, sw-a:5 -> core:4 second.
    # Expected order: local port number, then remote switch name, then remote port.
    extra = [Port(switch_id=seed.sw_a, number=n) for n in (5, 6)]
    extra += [Port(switch_id=seed.sw_core, number=n) for n in (3, 4)]
    db.add_all(extra)
    await db.flush()
    p5, p6, c3, c4 = (p.id for p in extra)
    for a, b in ((p6, c3), (p5, c4)):
        lo, hi = sorted([a, b])
        db.add(Link(port_a_id=lo, port_b_id=hi, link_type=LinkType.fiber))
    await db.commit()
    body = (await http.get(f"/api/ips/{seed.ips['10.0.1.5']}/context")).json()
    got = [
        (u["local_port_number"], u["remote_switch_name"], u["remote_port_number"])
        for u in body["ports"][0]["uplinks"]
    ]
    assert got == [(1, "sw-core", 1), (5, "sw-core", 4), (6, "sw-core", 3)]


async def test_context_lists_ip_port_then_device_ports(http: AsyncClient, seed: Seed) -> None:
    # 10.0.1.5 plugged on sw-a:2 by IP; its device also sits on sw-a:3 (via
    # device).
    body = (await http.get(f"/api/ips/{seed.ips['10.0.1.5']}/context")).json()
    assert [(p["port_number"], p["via"]) for p in body["ports"]] == [(2, "ip"), (3, "device")]
    # 10.0.1.7 has no port of its own; its device is on sw-a:3 only.
    body = (await http.get(f"/api/ips/{seed.ips['10.0.1.7']}/context")).json()
    assert [(p["port_number"], p["via"]) for p in body["ports"]] == [(3, "device")]


async def test_context_without_port_or_vlan(http: AsyncClient, seed: Seed) -> None:
    body = (await http.get(f"/api/ips/{seed.ips['10.0.1.8']}/context")).json()
    assert body["ports"] == []
    assert body["device"] is None


async def test_context_unknown_ip_404(http: AsyncClient, seed: Seed) -> None:
    r = await http.get("/api/ips/999999/context")
    assert r.status_code == 404
    assert r.json()["detail"]["error"]["code"] == "NOT_FOUND"


async def test_occupancy_lists_ports_in_order(http: AsyncClient, seed: Seed) -> None:
    r = await http.get(f"/api/switches/{seed.sw_a}/ports/occupancy")
    assert r.status_code == 200
    rows = r.json()
    assert [p["number"] for p in rows] == [1, 2, 3, 4]
    assert [p["port_id"] for p in rows] == [seed.ports_a[n] for n in (1, 2, 3, 4)]
    assert rows[0]["occupant"] is None
    assert rows[1]["occupant"] == {
        "kind": "ip", "id": seed.ips["10.0.1.5"], "label": "10.0.1.5 (web)"
    }
    assert rows[1]["label"] == "web"
    assert rows[1]["mode"] == "hybrid"
    assert rows[2]["occupant"] == {"kind": "device", "id": seed.device, "label": "srv-1"}
    assert rows[3]["occupant"] == {
        "kind": "ip", "id": seed.ips["10.0.1.6"], "label": "10.0.1.6"
    }
    assert rows[3]["admin_status"] == "down"
    assert rows[0]["admin_status"] == "up"


async def test_occupancy_unknown_switch_404(http: AsyncClient, seed: Seed) -> None:
    r = await http.get("/api/switches/999999/ports/occupancy")
    assert r.status_code == 404
    assert r.json()["detail"]["error"]["code"] == "NOT_FOUND"
