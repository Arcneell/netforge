"""Create/update an IP and its port assignment in one transaction — real Postgres."""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from dataclasses import dataclass

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.main import app
from app.models.core import Room, Site
from app.models.device import Device, DeviceType
from app.models.ip import Ip, IpStatus
from app.models.port import Port
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.user import User, UserRole

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )


@dataclass
class Seed:
    subnet: int
    ip: int  # 10.0.1.5, hostname "web"
    other_ip: int  # 10.0.1.6, hostname "db", plugged into port 4
    ports: dict[int, int]  # number -> id (port 5 holds another device)


@pytest_asyncio.fixture
async def seed(db: AsyncSession) -> AsyncIterator[Seed]:
    site = Site(code="SA", name="Site A")
    db.add(site)
    await db.flush()
    room = Room(site_id=site.id, code="R1")
    db.add(room)
    await db.flush()
    switch = Switch(name="sw-a", room_id=room.id, port_count=5)
    other_dev = Device(name="srv-2", type=DeviceType.server, room_id=room.id)
    subnet = Subnet(cidr="10.0.1.0/24", site_id=site.id)
    db.add_all([switch, other_dev, subnet])
    await db.flush()
    ip = Ip(subnet_id=subnet.id, address="10.0.1.5", hostname="web", status=IpStatus.assigned)
    other = Ip(subnet_id=subnet.id, address="10.0.1.6", hostname="db", status=IpStatus.assigned)
    db.add_all([ip, other])
    ports = [Port(switch_id=switch.id, number=n) for n in range(1, 6)]
    db.add_all(ports)
    await db.flush()
    by = {p.number: p for p in ports}
    by[4].connected_ip_id = other.id
    by[5].connected_device_id = other_dev.id
    await db.commit()
    yield Seed(subnet.id, ip.id, other.id, {n: p.id for n, p in by.items()})
    await db.rollback()
    for table in ("ports", "switches", "devices", "ips", "subnets", "rooms"):
        await db.execute(text(f"DELETE FROM {table}"))
    await db.execute(text("DELETE FROM audit_log WHERE entity IN ('port', 'ip')"))
    await db.commit()


@pytest.fixture
def admin(http: AsyncClient) -> Iterator[None]:
    app.dependency_overrides[get_current_user] = lambda: User(
        id=1, provider="github", subject="a", email="a@example.com",
        display_name="A", role=UserRole.admin,
    )
    yield


async def _port(db: AsyncSession, port_id: int) -> Port:
    db.expire_all()
    port = await db.get(Port, port_id)
    assert port is not None
    return port


def _new(seed: Seed, **kw: object) -> dict[str, object]:
    return {"subnet_id": seed.subnet, "address": "10.0.1.20", "status": "assigned", **kw}


async def test_create_with_port_links_it(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    r = await http.post("/api/ips", json=_new(seed, connected_port_id=seed.ports[1]))
    assert r.status_code == 201
    assert "connected_port_id" not in r.json()
    assert (await _port(db, seed.ports[1])).connected_ip_id == r.json()["id"]


async def test_update_moves_link_between_ports(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    first = await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": seed.ports[2]})
    assert first.status_code == 200
    r = await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": seed.ports[3]})
    assert r.status_code == 200
    assert (await _port(db, seed.ports[2])).connected_ip_id is None
    assert (await _port(db, seed.ports[3])).connected_ip_id == seed.ip


async def test_null_unlinks_everywhere(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": seed.ports[2]})
    r = await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": None})
    assert r.status_code == 200
    assert (await _port(db, seed.ports[2])).connected_ip_id is None


async def test_unset_leaves_ports_untouched(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": seed.ports[2]})
    r = await http.put(f"/api/ips/{seed.ip}", json={"hostname": "web2"})
    assert r.status_code == 200
    assert (await _port(db, seed.ports[2])).connected_ip_id == seed.ip


async def test_occupied_without_move_is_409_and_nothing_saved(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    r = await http.put(
        f"/api/ips/{seed.ip}",
        json={"connected_port_id": seed.ports[4], "hostname": "renamed"},
    )
    assert r.status_code == 409
    err = r.json()["detail"]["error"]
    assert err["code"] == "PORT_OCCUPIED"
    assert err["details"] == {
        "port_id": seed.ports[4],
        "occupant": {"kind": "ip", "id": seed.other_ip, "label": "10.0.1.6 (db)"},
    }
    db.expire_all()
    ip = await db.get(Ip, seed.ip)
    assert ip is not None and ip.hostname == "web"
    assert (await _port(db, seed.ports[4])).connected_ip_id == seed.other_ip


async def test_occupied_by_device_reports_device(
    http: AsyncClient, seed: Seed, admin: None
) -> None:
    r = await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": seed.ports[5]})
    assert r.status_code == 409
    occupant = r.json()["detail"]["error"]["details"]["occupant"]
    assert (occupant["kind"], occupant["label"]) == ("device", "srv-2")


async def test_occupied_with_move_clears_previous_occupant(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    r = await http.put(
        f"/api/ips/{seed.ip}",
        json={"connected_port_id": seed.ports[4], "move_port_occupant": True},
    )
    assert r.status_code == 200
    # Port 4 now holds the moved IP; the previous occupant is no longer on it.
    assert (await _port(db, seed.ports[4])).connected_ip_id == seed.ip


async def test_create_duplicate_address_with_port_is_409_port_unchanged(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    r = await http.post(
        "/api/ips", json=_new(seed, address="10.0.1.5", connected_port_id=seed.ports[1])
    )
    assert r.status_code == 409
    assert r.json()["detail"]["error"]["code"] == "DUPLICATE_IP"
    await db.rollback()  # the shared test session stands in for get_db's cleanup
    assert (await _port(db, seed.ports[1])).connected_ip_id is None


async def test_unknown_port_is_404(http: AsyncClient, seed: Seed, admin: None) -> None:
    r = await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": 999999})
    assert r.status_code == 404


async def test_link_change_is_audited(
    http: AsyncClient, db: AsyncSession, seed: Seed, admin: None
) -> None:
    await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": seed.ports[1]})
    rows = (
        await db.execute(
            text(
                "SELECT action, changes FROM audit_log "
                "WHERE entity = 'port' AND entity_id = :i ORDER BY id DESC"
            ),
            {"i": seed.ports[1]},
        )
    ).all()
    assert rows and rows[0][0] == "update"
    assert "connected_ip_id" in str(rows[0][1])


async def test_viewer_cannot_link(http: AsyncClient, seed: Seed) -> None:
    r = await http.put(f"/api/ips/{seed.ip}", json={"connected_port_id": seed.ports[1]})
    assert r.status_code == 403
