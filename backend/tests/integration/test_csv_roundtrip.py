"""Export -> wipe -> import must give the inventory back — real Postgres (B7, B8).

Seeds every exported entity (VRF, subnet tree, switch, ports, link, cable and
free-text values that start with a formula character), exports the ZIP, empties
the data tables, re-imports the ZIP through the bulk importer and compares the
two inventories by natural key (never by id or timestamp).
"""

from __future__ import annotations

import csv
import io
import zipfile
from collections.abc import AsyncIterator

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.cable import Cable
from app.models.core import Room, Site
from app.models.device import Device, DeviceType
from app.models.ip import Ip, IpStatus
from app.models.link import Link, LinkType
from app.models.port import Port, PortAdminStatus, PortMode, PortVlan
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.vlan import Vlan
from app.models.vrf import Vrf
from app.services import csv_export
from app.services.csv_import import extract_zip, run_bulk_import

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )

# Data tables only — never alembic_version or the auth / audit tables.
_DATA_TABLES = (
    "cables, links, port_vlan, ports, switches, ips, devices, subnets, vrfs, "
    "vlans, rooms, sites"
)


_SIDE_EFFECT_TABLES = ("audit_log", "webhook_outbox")


async def _wipe(db: AsyncSession) -> None:
    await db.execute(text(f"TRUNCATE {_DATA_TABLES} CASCADE"))
    await db.commit()


@pytest.fixture(autouse=True)
async def _clean_around(db: AsyncSession) -> AsyncIterator[None]:
    """Start from empty data tables and leave no rooms / devices / switches
    behind: the shared `db` fixture only clears ips, subnets, vrfs and sites,
    so rows from other modules would pollute the comparison and
    `DELETE FROM sites` would trip on the rooms this module creates."""
    await _wipe(db)
    # Audit listeners are process-wide, so seeding writes audit + outbox rows
    # as a side effect; drop exactly those so other modules start clean.
    marks = {
        table: (await db.execute(text(f"SELECT COALESCE(MAX(id), 0) FROM {table}"))).scalar_one()
        for table in _SIDE_EFFECT_TABLES
    }
    await db.commit()
    yield
    await db.rollback()
    await _wipe(db)
    for table, mark in marks.items():
        await db.execute(text(f"DELETE FROM {table} WHERE id > :m"), {"m": mark})
    await db.commit()


async def _seed(db: AsyncSession) -> None:
    site = Site(code="HQ", name="Headquarters", address="1 Main St")
    db.add(site)
    await db.flush()
    room = Room(site_id=site.id, code="R1", description="Server room")
    vlan = Vlan(vlan_id=10, name="users", color="#112233")
    vrf = Vrf(name="red", rd="65000:1", description="Red tenant")
    blue = Vrf(name="blue", rd="65000:2")
    db.add_all([room, vlan, vrf, blue])
    await db.flush()

    supernet = Subnet(cidr="10.0.0.0/16", site_id=site.id, vrf_id=vrf.id,
                      description="supernet")
    db.add(supernet)
    await db.flush()
    db.add_all(
        [
            Subnet(cidr="10.0.1.0/24", site_id=site.id, vrf_id=vrf.id,
                   parent_subnet_id=supernet.id, vlan_id=vlan.id,
                   gateway="10.0.1.1", dhcp_enabled=True,
                   dhcp_range_start="10.0.1.100", dhcp_range_end="10.0.1.200"),
            Subnet(cidr="192.168.0.0/24", site_id=site.id, description="global"),
        ]
    )
    await db.flush()
    flat = (
        await db.execute(select(Subnet).where(Subnet.cidr == "192.168.0.0/24"))
    ).scalar_one()
    nested = (
        await db.execute(select(Subnet).where(Subnet.cidr == "10.0.1.0/24"))
    ).scalar_one()
    # The same CIDR in two VRFs.
    red_dup = Subnet(cidr="172.16.0.0/24", site_id=site.id, vrf_id=vrf.id)
    blue_dup = Subnet(cidr="172.16.0.0/24", site_id=site.id, vrf_id=blue.id)
    db.add_all([red_dup, blue_dup])
    await db.flush()
    db.add_all(
        [
            # Inside the nested child, whose supernet was created first.
            Ip(subnet_id=nested.id, address="10.0.1.5", status=IpStatus.assigned),
            Ip(subnet_id=red_dup.id, address="172.16.0.7", status=IpStatus.assigned),
            Ip(subnet_id=blue_dup.id, address="172.16.0.8", status=IpStatus.assigned),
        ]
    )

    core = Device(name="-core", type=DeviceType.server, vendor="Acme",
                  room_id=room.id, description="@home")
    db.add(core)
    await db.flush()
    db.add(Ip(subnet_id=flat.id, address="192.168.0.10", status=IpStatus.assigned,
              hostname="core", device_id=core.id))

    sw1 = Switch(name="sw1", port_count=4, room_id=room.id, vendor="Acme")
    sw2 = Switch(name="sw2", port_count=4, room_id=room.id)
    for sw in (sw1, sw2):
        for n in range(1, sw.port_count + 1):
            sw.ports.append(
                Port(number=n, mode=PortMode.access, admin_status=PortAdminStatus.up)
            )
    db.add_all([sw1, sw2])
    await db.flush()
    p1 = sw1.ports[0]
    p1.notes = "=SUM(A1)"
    p1.label = "uplink"
    p1.native_vlan_id = vlan.id
    p1.connected_device_id = core.id
    sw1.ports[1].mode = PortMode.trunk
    await db.flush()
    db.add(PortVlan(port_id=sw1.ports[1].id, vlan_id=vlan.id))
    link = Link(port_a_id=p1.id, port_b_id=sw2.ports[0].id,
                link_type=LinkType.fiber, speed_mbps=10000, description="+uplink")
    db.add(link)
    await db.flush()
    db.add_all(
        [
            Cable(label="PA-01", link_id=link.id, length_m=3, color="blue",
                  notes="-fragile"),
            Cable(label="STOCK-1", notes="in stock"),
            Cable(notes="unlabelled stock"),
            Cable(label="DUP", notes="first"),
            Cable(label="DUP", notes="second"),
        ]
    )
    await db.commit()


def _csv_tables(archive: bytes) -> dict[str, list[dict[str, str]]]:
    out: dict[str, list[dict[str, str]]] = {}
    with zipfile.ZipFile(io.BytesIO(archive)) as zf:
        for name in zf.namelist():
            raw = zf.read(name).decode("utf-8-sig")
            out[name] = list(csv.DictReader(io.StringIO(raw), delimiter=";"))
    return out


async def test_zip_roundtrip_preserves_everything(db: AsyncSession) -> None:
    await _seed(db)
    archive = await csv_export.build_zip(db)
    before = _csv_tables(archive)

    # The bundle carries every entity, VRFs and cables included, and subnets
    # export their VRF and parent as natural keys.
    assert set(before) == {f"{e}.csv" for e in csv_export.ENTITIES}
    assert [r["name"] for r in before["vrfs.csv"]] == ["blue", "red"]
    assert len(before["cables.csv"]) == 5
    child = next(r for r in before["subnets.csv"] if r["cidr"] == "10.0.1.0/24")
    assert (child["vrf"], child["parent_subnet"]) == ("red", "10.0.0.0/16")

    await _wipe(db)

    report = await run_bulk_import(db, extract_zip(archive), dry_run=False)
    assert report.applied, [f.error_rows for f in report.files]

    # Natural-key comparison: the re-exported CSVs match the originals row for
    # row (no ids or timestamps are ever written to them).
    after = _csv_tables(await csv_export.build_zip(db))
    for name, rows in before.items():
        assert after[name] == rows, name

    # Every IP keeps its exact subnet, by (vrf, cidr) natural key.
    ip_subnets = {
        str(addr): (vrf_name, str(cidr))
        for addr, cidr, vrf_name in (
            await db.execute(
                select(Ip.address, Subnet.cidr, Vrf.name)
                .join(Subnet, Ip.subnet_id == Subnet.id)
                .outerjoin(Vrf, Subnet.vrf_id == Vrf.id)
            )
        ).all()
    }
    assert ip_subnets == {
        "192.168.0.10": (None, "192.168.0.0/24"),
        "10.0.1.5": ("red", "10.0.1.0/24"),
        "172.16.0.7": ("red", "172.16.0.0/24"),
        "172.16.0.8": ("blue", "172.16.0.0/24"),
    }

    # Every stock cable survives: unlabelled and same-label ones included.
    cable_rows = (
        await db.execute(select(Cable.label, Cable.notes).order_by(Cable.id))
    ).all()
    assert sorted(cable_rows, key=lambda r: (r[0] or "", r[1] or "")) == [
        (None, "unlabelled stock"),
        ("DUP", "first"),
        ("DUP", "second"),
        ("PA-01", "-fragile"),
        ("STOCK-1", "in stock"),
    ]

    # Re-importing the same file onto the populated DB creates no duplicate
    # of anything with a natural key, labelled stock cables included. (An
    # unlabelled stock cable has no key, so each import inserts it again.)
    again = await run_bulk_import(db, extract_zip(archive), dry_run=False)
    assert again.applied, [f.error_rows for f in again.files]
    labelled = (
        await db.execute(
            select(Cable.label, Cable.notes)
            .where(Cable.label.is_not(None))
            .order_by(Cable.label, Cable.notes)
        )
    ).all()
    assert labelled == [
        ("DUP", "first"),
        ("DUP", "second"),
        ("PA-01", "-fragile"),
        ("STOCK-1", "in stock"),
    ]
    unlabelled = (await db.execute(select(Cable.id).where(Cable.label.is_(None)))).all()
    assert len(unlabelled) == 2
    after_again = _csv_tables(await csv_export.build_zip(db))
    for name, rows in before.items():
        if name != "cables.csv":
            assert after_again[name] == rows, name

    # Formula-guarded values come back as typed, without the guard quote.
    assert (await db.execute(select(Device.name))).scalars().all() == ["-core"]
    notes = (await db.execute(select(Port.notes).where(Port.notes.is_not(None)))).scalars().all()
    assert notes == ["=SUM(A1)"]
    # Hierarchy and VRF survive.
    sub = (await db.execute(select(Subnet).where(Subnet.cidr == "10.0.1.0/24"))).scalar_one()
    parent = await db.get(Subnet, sub.parent_subnet_id)
    vrf = await db.get(Vrf, sub.vrf_id)
    assert parent is not None and str(parent.cidr) == "10.0.0.0/16"
    assert vrf is not None and vrf.name == "red"
    cable = (await db.execute(select(Cable).where(Cable.label == "PA-01"))).scalar_one()
    assert cable.link_id is not None
