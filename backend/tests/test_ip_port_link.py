"""Occupancy decision table for IP <-> port assignment (mocked session)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.models.device import Device
from app.models.ip import Ip
from app.models.port import Port
from app.services.ips import _link_port

IP_ID, DEV_ID = 10, 5


def _db(port: Any, others: dict[type, Any] | None = None) -> MagicMock:
    db = MagicMock()
    lookup = {Port: port, **(others or {})}
    db.get = AsyncMock(side_effect=lambda model, _id: lookup.get(model))
    result = MagicMock()
    result.scalars.return_value.all.return_value = []
    db.execute = AsyncMock(return_value=result)
    db.rollback = AsyncMock()
    return db


def _port(ip_id: int | None = None, dev_id: int | None = None) -> SimpleNamespace:
    return SimpleNamespace(id=1, connected_ip_id=ip_id, connected_device_id=dev_id)


_IP = SimpleNamespace(id=IP_ID, device_id=DEV_ID)
_OTHERS: dict[type, Any] = {
    Ip: SimpleNamespace(id=99, address="10.0.0.9/32", hostname="h"),
    Device: SimpleNamespace(id=77, name="other-dev"),
}

# (connected_ip_id, connected_device_id, occupied)
CASES = [
    pytest.param(None, None, False, id="free"),
    pytest.param(IP_ID, None, False, id="same-ip"),
    pytest.param(None, DEV_ID, False, id="same-device"),
    pytest.param(99, None, True, id="other-ip"),
    pytest.param(None, 77, True, id="other-device"),
]


@pytest.mark.parametrize(("ip_id", "dev_id", "occupied"), CASES)
async def test_without_move(ip_id: int | None, dev_id: int | None, occupied: bool) -> None:
    port = _port(ip_id, dev_id)
    db = _db(port, _OTHERS)
    if occupied:
        with pytest.raises(HTTPException) as exc:
            await _link_port(db, _IP, 1, False)  # type: ignore[arg-type]
        assert exc.value.status_code == 409
        assert exc.value.detail["error"]["code"] == "PORT_OCCUPIED"  # type: ignore[index]
        details = exc.value.detail["error"]["details"]  # type: ignore[index]
        assert details["port_id"] == 1
        assert details["occupant"]["kind"] == ("ip" if ip_id else "device")
        db.rollback.assert_awaited_once()
        assert (port.connected_ip_id, port.connected_device_id) == (ip_id, dev_id)
    else:
        await _link_port(db, _IP, 1, False)  # type: ignore[arg-type]
        assert port.connected_ip_id == IP_ID


@pytest.mark.parametrize(("ip_id", "dev_id", "occupied"), CASES)
async def test_with_move(ip_id: int | None, dev_id: int | None, occupied: bool) -> None:
    port = _port(ip_id, dev_id)
    await _link_port(_db(port, _OTHERS), _IP, 1, True)  # type: ignore[arg-type]
    assert port.connected_ip_id == IP_ID
    # A foreign device is replaced by the IP's own device; same/no device is kept.
    assert port.connected_device_id == (DEV_ID if dev_id == 77 else dev_id)


async def test_unknown_port_is_404() -> None:
    db = _db(None)
    with pytest.raises(HTTPException) as exc:
        await _link_port(db, _IP, 1, False)  # type: ignore[arg-type]
    assert exc.value.status_code == 404
