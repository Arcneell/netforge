"""IPs service.

Pre-validates that `address ∈ subnet.cidr` in Python before insert. The DB
trigger `ips_check_in_subnet` is kept as the safety net — anything that
bypasses the service (manual SQL) will still be rejected.
"""

from __future__ import annotations

from ipaddress import IPv4Address, IPv4Network

from sqlalchemy import Text, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.device import Device
from app.models.ip import Ip
from app.models.ip import IpStatus as DbIpStatus
from app.models.port import Port
from app.models.subnet import Subnet
from app.schemas.common import PageParams
from app.schemas.ip import (
    BulkIpAction,
    BulkIpRange,
    IpCreate,
    IpStatus,
    IpUpdate,
)
from app.schemas.port import PortOccupant
from app.services.errors import business_rule, catch_integrity_errors, conflict, not_found
from app.services.ip_connections import ip_occupant
from app.services.like import LIKE_ESCAPE, escape_like
from app.services.net_text import ip_text as _ip_text

# Cap on a single bulk-IP call. Picked to comfortably cover a full /24
# (254 host addresses) plus a bit of slack for /23 sweeps. Larger ranges
# should be split client-side — keeps each transaction small enough to
# stay inside the request timeout and the audit log readable.
_MAX_BULK_RANGE = 512


async def list_ips(
    db: AsyncSession,
    page: PageParams,
    subnet_id: int | None = None,
    status: IpStatus | None = None,
    q: str | None = None,
    site_id: int | None = None,
    vlan_id: int | None = None,
    address: str | None = None,
) -> tuple[list[Ip], int]:
    base = select(Ip)
    count_q = select(func.count()).select_from(Ip)
    if site_id is not None or vlan_id is not None:
        base = base.join(Subnet, Subnet.id == Ip.subnet_id)
        count_q = count_q.join(Subnet, Subnet.id == Ip.subnet_id)
    if site_id is not None:
        base = base.where(Subnet.site_id == site_id)
        count_q = count_q.where(Subnet.site_id == site_id)
    if vlan_id is not None:
        base = base.where(Subnet.vlan_id == vlan_id)
        count_q = count_q.where(Subnet.vlan_id == vlan_id)
    if address is not None:
        base = base.where(func.host(Ip.address) == address)
        count_q = count_q.where(func.host(Ip.address) == address)
    if subnet_id is not None:
        base = base.where(Ip.subnet_id == subnet_id)
        count_q = count_q.where(Ip.subnet_id == subnet_id)
    if status is not None:
        base = base.where(Ip.status == status)
        count_q = count_q.where(Ip.status == status)
    if q:
        like = f"%{escape_like(q)}%"
        # `host()` drops the `/32` suffix `text(inet)` would append, so a
        # query like "32" never matches every host.
        cond = or_(
            Ip.hostname.ilike(like, escape=LIKE_ESCAPE),
            func.host(Ip.address).ilike(like, escape=LIKE_ESCAPE),
            cast(Ip.mac, Text).ilike(like, escape=LIKE_ESCAPE),
        )
        base = base.where(cond)
        count_q = count_q.where(cond)

    total = (await db.execute(count_q)).scalar() or 0
    result = await db.execute(
        base.order_by(Ip.address).offset(page.offset).limit(page.limit)
    )
    return list(result.scalars().all()), int(total)


async def subnet_cidrs(db: AsyncSession, subnet_ids: set[int]) -> dict[int, str]:
    """`subnet.id -> cidr` text for the given ids (one query)."""
    if not subnet_ids:
        return {}
    rows = await db.execute(
        select(Subnet.id, Subnet.cidr).where(Subnet.id.in_(subnet_ids))
    )
    return {int(sid): str(cidr) for sid, cidr in rows.all()}


async def get_ip(db: AsyncSession, ip_id: int) -> Ip:
    ip = await db.get(Ip, ip_id)
    if ip is None:
        not_found("IP", ip_id)
    return ip


async def _check_address_in_subnet(
    db: AsyncSession, subnet_id: int, address: str
) -> None:
    """Reject early if `address` is not contained in the referenced subnet."""
    subnet = await db.get(Subnet, subnet_id)
    if subnet is None:
        not_found("Subnet", subnet_id)
    # asyncpg deserialises CIDR columns to ipaddress.IPv4Network, which is
    # not JSON-serialisable — coerce to str for the error response details.
    cidr_str = str(subnet.cidr)
    network = IPv4Network(cidr_str, strict=False)
    if IPv4Address(address) not in network:
        business_rule(
            "IP_NOT_IN_SUBNET",
            f"{address} is not contained in {cidr_str}.",
            details={"address": address, "cidr": cidr_str, "subnet_id": subnet_id},
        )


_PORT_FIELDS = ("connected_port_id", "move_port_occupant")


def _is_occupied(port: Port, ip: Ip) -> bool:
    """True when `port` is plugged into something other than `ip` / its device."""
    if port.connected_ip_id not in (None, ip.id):
        return True
    return port.connected_device_id is not None and port.connected_device_id != ip.device_id


async def _occupant_of(db: AsyncSession, port: Port) -> PortOccupant:
    if port.connected_ip_id is not None:
        other = await db.get(Ip, port.connected_ip_id)
        if other is not None:
            return ip_occupant(other.id, other.address, other.hostname)
    device = (
        await db.get(Device, port.connected_device_id)
        if port.connected_device_id is not None
        else None
    )
    if device is None:
        return PortOccupant(kind="device", id=port.connected_device_id or 0, label="?")
    return PortOccupant(kind="device", id=device.id, label=device.name)


async def _link_port(db: AsyncSession, ip: Ip, port_id: int | None, move: bool) -> None:
    """Point `port_id` at `ip` (None: unlink it everywhere); caller commits.

    Any failure rolls the whole transaction back first so the pending IP
    changes (create/update) are not saved either.
    """
    port: Port | None = None
    if port_id is not None:
        port = await db.get(Port, port_id)
        if port is None:
            await db.rollback()
            not_found("Port", port_id)
        if _is_occupied(port, ip) and not move:
            occupant = await _occupant_of(db, port)
            await db.rollback()
            conflict(
                "PORT_OCCUPIED",
                "This port is already in use.",
                details={"port_id": port_id, "occupant": occupant.model_dump()},
            )
    stale = (
        await db.execute(
            select(Port).where(
                Port.connected_ip_id == ip.id,
                Port.id != (port_id if port_id is not None else 0),
            )
        )
    ).scalars().all()
    for other in stale:
        other.connected_ip_id = None
    if port is not None:
        port.connected_ip_id = ip.id
        if port.connected_device_id not in (None, ip.device_id):
            port.connected_device_id = ip.device_id


async def create_ip(db: AsyncSession, payload: IpCreate) -> Ip:
    data = payload.model_dump(exclude=set(_PORT_FIELDS))
    await _check_address_in_subnet(db, data["subnet_id"], data["address"])
    ip = Ip(**data)
    db.add(ip)
    if "connected_port_id" in payload.model_fields_set:
        with catch_integrity_errors():
            await db.flush()  # need ip.id
            await _link_port(db, ip, payload.connected_port_id, payload.move_port_occupant)
    with catch_integrity_errors():
        await db.commit()
    await db.refresh(ip)
    return ip


async def update_ip(db: AsyncSession, ip_id: int, payload: IpUpdate) -> Ip:
    ip = await get_ip(db, ip_id)
    patch = payload.model_dump(exclude_unset=True, exclude=set(_PORT_FIELDS))

    # If subnet_id or address change, re-validate inclusion.
    new_subnet_id = patch.get("subnet_id", ip.subnet_id)
    new_address = patch.get("address", ip.address)
    if "subnet_id" in patch or "address" in patch:
        await _check_address_in_subnet(db, new_subnet_id, new_address)

    for field, value in patch.items():
        setattr(ip, field, value)
    with catch_integrity_errors():
        if "connected_port_id" in payload.model_fields_set:
            await _link_port(db, ip, payload.connected_port_id, payload.move_port_occupant)
        await db.commit()
    await db.refresh(ip)
    return ip


async def delete_ip(db: AsyncSession, ip_id: int) -> None:
    ip = await get_ip(db, ip_id)
    await db.delete(ip)
    with catch_integrity_errors():
        await db.commit()


# --- Bulk range operations -------------------------------------------------


async def bulk_ip_range(
    db: AsyncSession, subnet_id: int, payload: BulkIpRange
) -> dict[str, int]:
    """Reserve or release every address in `[start, end]` within one subnet.

    All-or-nothing transaction: any FK / trigger violation rolls back the
    whole batch. The cap (`_MAX_BULK_RANGE`) and the in-subnet check up
    front mean by the time we reach the loop we know every address is
    valid — the loop just chooses between INSERT / UPDATE / DELETE / skip
    per existing-row state.

    Boundary addresses (network / broadcast on /≤30) are left untouched;
    the GiST exclusion would still accept them but counting them as
    "reserved" would break the same accounting `_per_subnet_used_counts`
    relies on (Codex P2 thread on #74).
    """
    subnet = await db.get(Subnet, subnet_id)
    if subnet is None:
        not_found("Subnet", subnet_id)

    network = IPv4Network(str(subnet.cidr), strict=False)
    start_addr = IPv4Address(payload.start)
    end_addr = IPv4Address(payload.end)
    if start_addr > end_addr:
        business_rule(
            "INVALID_RANGE",
            f"Range start ({start_addr}) is after end ({end_addr}).",
            details={"start": str(start_addr), "end": str(end_addr)},
        )
    if start_addr not in network or end_addr not in network:
        business_rule(
            "IP_NOT_IN_SUBNET",
            f"Range {start_addr}–{end_addr} is not fully contained in {network}.",
            details={
                "start": str(start_addr),
                "end": str(end_addr),
                "cidr": str(network),
                "subnet_id": subnet_id,
            },
        )
    span = int(end_addr) - int(start_addr) + 1
    if span > _MAX_BULK_RANGE:
        business_rule(
            "BULK_RANGE_TOO_LARGE",
            f"Bulk range {start_addr}–{end_addr} covers {span} addresses; "
            f"the per-call cap is {_MAX_BULK_RANGE}. Split the range and "
            f"retry.",
            details={"requested": span, "max": _MAX_BULK_RANGE},
        )

    # Boundary set so we never touch the network/broadcast slots.
    boundaries: set[str] = set()
    if network.prefixlen < 31:
        boundaries.add(str(network.network_address))
        boundaries.add(str(network.broadcast_address))

    targets = [
        str(IPv4Address(int(start_addr) + i))
        for i in range(span)
        if str(IPv4Address(int(start_addr) + i)) not in boundaries
    ]

    # One round-trip to find existing rows in the range so the inner loop
    # is a pure dispatch — no per-address SELECT. Compare directly against
    # the INET column: Postgres coerces our text targets to inet host
    # addresses (no mask) and the equality works. The previous
    # `cast(Ip.address, String).in_(targets)` matched against the inet
    # text form, which includes `/32`, so existing rows were never found —
    # bulk reserve then tried to INSERT them again and tripped the UNIQUE
    # constraint (Codex P1 on #80).
    existing_rows = (
        await db.execute(
            select(Ip).where(
                Ip.subnet_id == subnet_id,
                Ip.address.in_(targets),
            )
        )
    ).scalars().all()
    # Canonicalise the key so `existing_by_addr["10.0.0.11"]` works
    # whether asyncpg returned `"10.0.0.11"` or `IPv4Interface('10.0.0.11/32')`.
    existing_by_addr: dict[str, Ip] = {_ip_text(r.address): r for r in existing_rows}

    created = updated = deleted = skipped = 0
    if payload.action is BulkIpAction.release:
        for addr in targets:
            row = existing_by_addr.get(addr)
            if row is None:
                skipped += 1
                continue
            await db.delete(row)
            deleted += 1
    else:  # reserve
        for addr in targets:
            row = existing_by_addr.get(addr)
            if row is None:
                db.add(
                    Ip(
                        subnet_id=subnet_id,
                        address=addr,
                        status=payload.status,
                        description=payload.description,
                    )
                )
                created += 1
            elif payload.overwrite:
                # The schema and model each declare their own IpStatus enum
                # with identical members; convert rather than relying on both
                # being str subclasses.
                row.status = DbIpStatus(payload.status.value)
                if payload.description is not None:
                    row.description = payload.description
                updated += 1
            else:
                skipped += 1

    with catch_integrity_errors():
        await db.commit()

    return {
        "requested": span,
        "created": created,
        "updated": updated,
        "deleted": deleted,
        "skipped": skipped + (span - len(targets)),
    }
