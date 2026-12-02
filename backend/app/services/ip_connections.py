"""Resolve the switch port each IP is plugged into."""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, joinedload

from app.models.core import Room
from app.models.device import Device
from app.models.ip import Ip
from app.models.link import Link
from app.models.port import Port
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.schemas.ip import (
    DeviceRef,
    IpContext,
    IpPortContext,
    IpRead,
    PortRef,
    RoomRef,
    SiteRef,
    SubnetRef,
    UplinkRef,
    VlanRef,
)
from app.schemas.port import PortOccupancy, PortOccupant
from app.services.switches import get_switch


def _ref(port: Port, switch_name: str) -> PortRef:
    return PortRef(
        port_id=port.id,
        port_number=port.number,
        port_label=port.label,
        switch_id=port.switch_id,
        switch_name=switch_name,
    )


async def ports_for_ips(db: AsyncSession, ips: Sequence[Ip]) -> dict[int, PortRef]:
    """Map `ip.id -> PortRef` (two queries at most).

    A port with `connected_ip_id == ip.id` wins over a port reached through
    `connected_device_id == ip.device_id`; ties resolve to the lowest
    (switch name, port number).
    """
    if not ips:
        return {}
    ip_ids = {ip.id for ip in ips}
    device_to_ips: dict[int, list[int]] = {}
    for ip in ips:
        if ip.device_id is not None:
            device_to_ips.setdefault(ip.device_id, []).append(ip.id)

    order = (Switch.name, Port.number)
    result: dict[int, PortRef] = {}

    direct = await db.execute(
        select(Port, Switch.name)
        .join(Switch, Switch.id == Port.switch_id)
        .where(Port.connected_ip_id.in_(ip_ids))
        .order_by(*order)
    )
    for port, switch_name in direct.all():
        if port.connected_ip_id is not None:
            result.setdefault(port.connected_ip_id, _ref(port, switch_name))

    if device_to_ips:
        via_device = await db.execute(
            select(Port, Switch.name)
            .join(Switch, Switch.id == Port.switch_id)
            .where(Port.connected_device_id.in_(device_to_ips))
            .order_by(*order)
        )
        seen: set[int] = set()
        for port, switch_name in via_device.all():
            device_id = port.connected_device_id
            if device_id is None or device_id in seen:
                continue
            seen.add(device_id)
            ref = _ref(port, switch_name)
            for ip_id in device_to_ips[device_id]:
                result.setdefault(ip_id, ref)
    return result


def _addr(value: object) -> str:
    return str(value).split("/")[0]


def ip_occupant(ip_id: int, address: object, hostname: str | None) -> PortOccupant:
    """Occupant for an IP: "<address> (<hostname>)", or "<address>" without hostname."""
    addr = _addr(address)
    return PortOccupant(kind="ip", id=ip_id, label=f"{addr} ({hostname})" if hostname else addr)


async def _uplinks_by_switch(
    db: AsyncSession, switch_ids: set[int]
) -> dict[int, list[tuple[int, UplinkRef]]]:
    """`switch_id -> [(local_port_id, UplinkRef)]` for links leaving those switches."""
    pa, pb = aliased(Port), aliased(Port)
    sa, sb = aliased(Switch), aliased(Switch)
    rows = await db.execute(
        select(pa.id, pa.switch_id, pa.number, sa.name, pb.id, pb.switch_id, pb.number, sb.name)
        .select_from(Link)
        .join(pa, pa.id == Link.port_a_id)
        .join(pb, pb.id == Link.port_b_id)
        .join(sa, sa.id == pa.switch_id)
        .join(sb, sb.id == pb.switch_id)
        .where(
            pa.switch_id != pb.switch_id,
            or_(pa.switch_id.in_(switch_ids), pb.switch_id.in_(switch_ids)),
        )
    )
    out: dict[int, list[tuple[int, UplinkRef]]] = {}
    for a_id, a_sw, a_num, a_name, b_id, b_sw, b_num, b_name in rows.all():
        if a_sw in switch_ids:
            out.setdefault(a_sw, []).append(
                (
                    a_id,
                    UplinkRef(
                        local_port_number=a_num,
                        remote_switch_id=b_sw,
                        remote_switch_name=b_name,
                        remote_port_number=b_num,
                    ),
                )
            )
        if b_sw in switch_ids:
            out.setdefault(b_sw, []).append(
                (
                    b_id,
                    UplinkRef(
                        local_port_number=b_num,
                        remote_switch_id=a_sw,
                        remote_switch_name=a_name,
                        remote_port_number=a_num,
                    ),
                )
            )
    return out


async def ip_context(db: AsyncSession, ip: Ip) -> IpContext:
    """Build the IP side-panel payload (fixed number of queries, no N+1)."""
    subnet = (
        await db.execute(
            select(Subnet)
            .where(Subnet.id == ip.subnet_id)
            .options(joinedload(Subnet.site), joinedload(Subnet.vlan))
        )
    ).scalar_one()
    device = await db.get(Device, ip.device_id) if ip.device_id is not None else None

    cond = Port.connected_ip_id == ip.id
    if ip.device_id is not None:
        cond = or_(cond, Port.connected_device_id == ip.device_id)
    rows = (
        await db.execute(
            select(Port, Switch.name, Room.id, Room.code)
            .join(Switch, Switch.id == Port.switch_id)
            .outerjoin(Room, Room.id == Switch.room_id)
            .where(cond)
            .order_by(Switch.name, Port.number)
        )
    ).all()
    # `via="ip"` entries first, then device-only ones (stable: already ordered).
    rows = sorted(rows, key=lambda r: r[0].connected_ip_id != ip.id)

    uplinks = await _uplinks_by_switch(db, {r[0].switch_id for r in rows}) if rows else {}
    ports = [
        IpPortContext(
            **_ref(port, switch_name).model_dump(),
            port_mode=port.mode,
            room=None if room_id is None else RoomRef(id=room_id, code=room_code),
            via="ip" if port.connected_ip_id == ip.id else "device",
            uplinks=sorted(
                (u for local_id, u in uplinks.get(port.switch_id, []) if local_id != port.id),
                key=lambda u: (u.local_port_number, u.remote_switch_name, u.remote_port_number),
            ),
        )
        for port, switch_name, room_id, room_code in rows
    ]
    vlan = subnet.vlan
    return IpContext(
        ip=IpRead.model_validate(ip),
        subnet=SubnetRef.model_validate(subnet, from_attributes=True),
        site=SiteRef.model_validate(subnet.site, from_attributes=True),
        vlan=None if vlan is None else VlanRef.model_validate(vlan, from_attributes=True),
        device=None if device is None else DeviceRef(id=device.id, name=device.name),
        ports=ports,
    )


async def switch_port_occupancy(db: AsyncSession, switch_id: int) -> list[PortOccupancy]:
    """Every port of a switch with what is plugged into it (IP wins over device)."""
    await get_switch(db, switch_id)
    rows = await db.execute(
        select(Port, Ip.id, Ip.address, Ip.hostname, Device.id, Device.name)
        .outerjoin(Ip, Ip.id == Port.connected_ip_id)
        .outerjoin(Device, Device.id == Port.connected_device_id)
        .where(Port.switch_id == switch_id)
        .order_by(Port.number)
    )
    out: list[PortOccupancy] = []
    for port, ip_id, address, hostname, device_id, device_name in rows.all():
        occupant: PortOccupant | None = None
        if ip_id is not None:
            occupant = ip_occupant(ip_id, address, hostname)
        elif device_id is not None:
            occupant = PortOccupant(kind="device", id=device_id, label=device_name)
        out.append(
            PortOccupancy(
                port_id=port.id,
                number=port.number,
                label=port.label,
                mode=port.mode,
                admin_status=port.admin_status,
                occupant=occupant,
            )
        )
    return out
