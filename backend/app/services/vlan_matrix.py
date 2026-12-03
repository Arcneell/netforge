"""VLAN x site matrix builder."""

from __future__ import annotations

from ipaddress import IPv4Network
from typing import Any

from sqlalchemy import false, func, select, true, union, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Room, Site
from app.models.port import Port, PortVlan
from app.models.subnet import Subnet
from app.models.switch import Switch
from app.models.vlan import Vlan
from app.schemas.vlan import VlanRead
from app.services.subnets import _per_subnet_used_counts, usable_hosts
from app.services.vlans import get_vlan

VLAN_DETAIL_PORTS_CAP = 200


async def build_vlan_matrix(db: AsyncSession) -> dict[str, Any]:
    """Every site, every VLAN, and per-VLAN cells of subnets grouped by site.

    Fixed query count: sites, vlans, subnets, used counts, port counts.
    """
    sites = (await db.execute(select(Site).order_by(Site.code))).scalars().all()
    vlans = (await db.execute(select(Vlan).order_by(Vlan.vlan_id))).scalars().all()
    subnets = list(
        (await db.execute(select(Subnet).where(Subnet.vlan_id.is_not(None))))
        .scalars()
        .all()
    )
    used = await _per_subnet_used_counts(db, subnets)

    # distinct (vlan, port) pairs across native + tagged, then count per VLAN.
    pairs = union(
        select(Port.native_vlan_id.label("vlan"), Port.id.label("port")).where(
            Port.native_vlan_id.is_not(None)
        ),
        select(PortVlan.vlan_id.label("vlan"), PortVlan.port_id.label("port")),
    ).subquery()
    port_counts: dict[int, int] = {}
    for (vlan_pk,) in (await db.execute(select(pairs.c.vlan))).all():
        port_counts[vlan_pk] = port_counts.get(vlan_pk, 0) + 1

    by_vlan_site: dict[int, dict[int, list[Subnet]]] = {}
    for s in subnets:
        by_vlan_site.setdefault(s.vlan_id, {}).setdefault(s.site_id, []).append(s)  # type: ignore[arg-type]

    def sort_key(s: Subnet) -> tuple[int, int]:
        net = IPv4Network(str(s.cidr), strict=False)
        return int(net.network_address), net.prefixlen

    rows = []
    for v in vlans:
        sites_map = by_vlan_site.get(v.id, {})
        cells = [
            {
                "site_id": site.id,
                "subnets": [
                    {
                        "id": s.id,
                        "cidr": str(s.cidr),
                        "used": used.get(s.id, 0),
                        "usable": usable_hosts(str(s.cidr)),
                    }
                    for s in sorted(sites_map[site.id], key=sort_key)
                ],
            }
            for site in sites
            if site.id in sites_map
        ]
        rows.append(
            {
                "id": v.id,
                "vlan_id": v.vlan_id,
                "name": v.name,
                "color": v.color,
                "description": v.description,
                "port_count": port_counts.get(v.id, 0),
                "cells": cells,
            }
        )
    return {
        "sites": [{"id": s.id, "code": s.code, "name": s.name} for s in sites],
        "vlans": rows,
    }


async def get_vlan_detail(
    db: AsyncSession, vlan_pk: int, ports_cap: int = VLAN_DETAIL_PORTS_CAP
) -> dict[str, Any]:
    """Subnets, sites and ports carrying one VLAN. Raises 404 if unknown."""
    vlan = await get_vlan(db, vlan_pk)

    subnet_rows = (
        await db.execute(
            select(Subnet, Site.code)
            .join(Site, Site.id == Subnet.site_id)
            .where(Subnet.vlan_id == vlan_pk)
        )
    ).all()
    used = await _per_subnet_used_counts(db, [s for s, _ in subnet_rows])

    def net_key(s: Subnet) -> tuple[int, int]:
        net = IPv4Network(str(s.cidr), strict=False)
        return int(net.network_address), net.prefixlen

    subnet_rows = sorted(subnet_rows, key=lambda r: (r[1], *net_key(r[0])))
    subnets = [
        {
            "id": s.id,
            "cidr": str(s.cidr),
            "site_id": s.site_id,
            "site_code": code,
            "vrf_id": s.vrf_id,
            "description": s.description,
            "used": used.get(s.id, 0),
            "usable": usable_hosts(str(s.cidr)),
        }
        for s, code in subnet_rows
    ]

    # One entry per port; native wins over tagged.
    native = select(Port.id.label("port_id"), false().label("tagged")).where(
        Port.native_vlan_id == vlan_pk
    )
    tagged = select(PortVlan.port_id.label("port_id"), true().label("tagged")).where(
        PortVlan.vlan_id == vlan_pk
    )
    pairs = union_all(native, tagged).subquery()
    is_tagged = func.bool_and(pairs.c.tagged)
    port_rows = (
        await db.execute(
            select(
                Port.id,
                Port.number,
                Port.label,
                Port.mode,
                is_tagged,
                Switch.id,
                Switch.name,
                Room.site_id,
            )
            .select_from(pairs)
            .join(Port, Port.id == pairs.c.port_id)
            .join(Switch, Switch.id == Port.switch_id)
            .outerjoin(Room, Room.id == Switch.room_id)
            .group_by(Port.id, Switch.id, Room.site_id)
            .order_by(Switch.name, Port.number)
        )
    ).all()
    all_ports = [
        {
            "port_id": pid,
            "port_number": number,
            "port_label": label,
            "mode": getattr(mode, "value", str(mode)),
            "tagged": bool(tg),
            "switch_id": sw_id,
            "switch_name": sw_name,
            "site_id": site_id,
        }
        for pid, number, label, mode, tg, sw_id, sw_name, site_id in port_rows
    ]

    subnet_counts: dict[int, int] = {}
    for sub, _code in subnet_rows:
        subnet_counts[sub.site_id] = subnet_counts.get(sub.site_id, 0) + 1
    port_counts: dict[int, int] = {}
    for p in all_ports:
        if p["site_id"] is not None:
            port_counts[p["site_id"]] = port_counts.get(p["site_id"], 0) + 1
    site_ids = set(subnet_counts) | set(port_counts)
    sites = []
    if site_ids:
        site_models = (
            (
                await db.execute(
                    select(Site).where(Site.id.in_(site_ids)).order_by(Site.code)
                )
            )
            .scalars()
            .all()
        )
        sites = [
            {
                "id": s.id,
                "code": s.code,
                "name": s.name,
                "subnet_count": subnet_counts.get(s.id, 0),
                "port_count": port_counts.get(s.id, 0),
            }
            for s in site_models
        ]

    return {
        "vlan": VlanRead.model_validate(vlan).model_dump(),
        "sites": sites,
        "subnets": subnets,
        "ports": all_ports[:ports_cap],
        "ports_total": len(all_ports),
    }
