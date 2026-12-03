"""VLAN x site matrix builder."""

from __future__ import annotations

from ipaddress import IPv4Network
from typing import Any

from sqlalchemy import select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.core import Site
from app.models.port import Port, PortVlan
from app.models.subnet import Subnet
from app.models.vlan import Vlan
from app.services.subnets import _per_subnet_used_counts, usable_hosts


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
