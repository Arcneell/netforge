"""Sites overview builder — sites, rooms and aggregate counts."""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Room, Site
from app.models.device import Device
from app.models.ip import Ip
from app.models.subnet import Subnet
from app.models.switch import Switch


async def build_sites_overview(db: AsyncSession) -> list[dict[str, Any]]:
    """Every site with its rooms and counts. Fixed query count: 7."""
    sites = (await db.execute(select(Site).order_by(Site.code))).scalars().all()
    rooms = (await db.execute(select(Room).order_by(Room.code, Room.id))).scalars().all()

    switch_by_room = dict(
        (await db.execute(
            select(Switch.room_id, func.count()).where(Switch.room_id.is_not(None)).group_by(Switch.room_id)
        )).all()
    )
    device_by_room = dict(
        (await db.execute(
            select(Device.room_id, func.count()).where(Device.room_id.is_not(None)).group_by(Device.room_id)
        )).all()
    )
    subnet_rows = (
        await db.execute(
            select(Subnet.site_id, func.count(), func.count(func.distinct(Subnet.vlan_id)))
            .group_by(Subnet.site_id)
        )
    ).all()
    subnets = {sid: (n, v) for sid, n, v in subnet_rows}
    ip_by_site = dict(
        (await db.execute(
            select(Subnet.site_id, func.count(Ip.id))
            .join(Ip, Ip.subnet_id == Subnet.id)
            .group_by(Subnet.site_id)
        )).all()
    )

    rooms_by_site: dict[int, list[Room]] = {}
    for room in rooms:
        rooms_by_site.setdefault(room.site_id, []).append(room)

    out: list[dict[str, Any]] = []
    for site in sites:
        site_rooms = rooms_by_site.get(site.id, [])
        n_subnets, n_vlans = subnets.get(site.id, (0, 0))
        out.append(
            {
                "id": site.id,
                "code": site.code,
                "name": site.name,
                "address": site.address,
                "rooms": [
                    {
                        "id": r.id,
                        "code": r.code,
                        "description": r.description,
                        "switch_count": switch_by_room.get(r.id, 0),
                        "device_count": device_by_room.get(r.id, 0),
                    }
                    for r in site_rooms
                ],
                "subnet_count": n_subnets,
                "ip_count": ip_by_site.get(site.id, 0),
                "vlan_count": n_vlans,
                "switch_count": sum(switch_by_room.get(r.id, 0) for r in site_rooms),
                "device_count": sum(device_by_room.get(r.id, 0) for r in site_rooms),
            }
        )
    return out
