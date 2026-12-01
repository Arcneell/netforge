"""The SNMP community is write-only: never returned, tri-state on update."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.auth.dependencies import get_current_user
from app.main import app
from app.models.switch import Switch
from app.models.user import User, UserRole
from app.schemas.switch import SwitchUpdate
from app.services import switches as service


def _switch(community: str | None = "s3cret") -> Switch:
    now = datetime.now(UTC)
    return Switch(
        id=1, name="SW-1", port_count=24, snmp_community=community,
        created_at=now, updated_at=now,
    )


def _user(role: UserRole) -> User:
    return User(
        id=1, provider="github", subject="u",
        email="u@example.com", display_name="U", role=role,
    )


@pytest_asyncio.fixture
async def client() -> AsyncIterator[AsyncClient]:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


@pytest.mark.asyncio
@pytest.mark.parametrize("role", [UserRole.viewer, UserRole.admin])
async def test_switch_read_hides_snmp_community(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch, role: UserRole
) -> None:
    app.dependency_overrides[get_current_user] = lambda: _user(role)
    monkeypatch.setattr(service, "get_switch", AsyncMock(return_value=_switch()))

    resp = await client.get("/api/switches/1")

    assert resp.status_code == 200
    body = resp.json()
    assert "snmp_community" not in body
    assert "s3cret" not in resp.text
    assert body["has_snmp_community"] is True


@pytest.mark.asyncio
async def test_switch_read_has_snmp_community_false_when_unset() -> None:
    from app.schemas.switch import SwitchRead

    assert SwitchRead.model_validate(_switch(None)).has_snmp_community is False
    assert SwitchRead.model_validate(_switch("")).has_snmp_community is False


@pytest.mark.asyncio
async def test_update_without_snmp_keeps_value(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sw = _switch()
    monkeypatch.setattr(service, "get_switch", AsyncMock(return_value=sw))
    await service.update_switch(AsyncMock(), 1, SwitchUpdate(name="SW-2"))
    assert sw.snmp_community == "s3cret"
    assert sw.name == "SW-2"


@pytest.mark.asyncio
async def test_update_empty_string_clears_snmp(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sw = _switch()
    monkeypatch.setattr(service, "get_switch", AsyncMock(return_value=sw))
    await service.update_switch(AsyncMock(), 1, SwitchUpdate(snmp_community=""))
    assert sw.snmp_community is None


@pytest.mark.asyncio
async def test_update_string_sets_snmp(monkeypatch: pytest.MonkeyPatch) -> None:
    sw = _switch(None)
    monkeypatch.setattr(service, "get_switch", AsyncMock(return_value=sw))
    await service.update_switch(AsyncMock(), 1, SwitchUpdate(snmp_community="new"))
    assert sw.snmp_community == "new"
