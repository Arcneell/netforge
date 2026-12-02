"""Resolve the switch port each IP is plugged into."""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ip import Ip
from app.models.port import Port
from app.models.switch import Switch
from app.schemas.ip import PortRef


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
