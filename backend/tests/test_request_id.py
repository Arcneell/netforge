"""X-Request-ID must be echoed only when it is a safe token."""

import re
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app


async def _rid_for(value: str) -> str:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        r = await client.get("/api/health", headers={"X-Request-ID": value})
    return r.headers["x-request-id"]


@pytest.mark.asyncio
async def test_request_id_rejects_unsafe_value() -> None:
    for bad in ("abc\r\nX: y", "a" * 65, "with space", "a/b", "caf\u00e9"):
        try:
            rid = await _rid_for(bad)
        except Exception:
            # httpx itself refuses to send some header values; that is fine.
            continue
        assert rid != bad
        assert str(uuid.UUID(rid)) == rid


@pytest.mark.asyncio
async def test_request_id_valid_value_is_echoed() -> None:
    for ok in ("abc-123_x.y", "a" * 64):
        assert re.fullmatch(r"[A-Za-z0-9._-]{1,64}", ok)
        assert await _rid_for(ok) == ok
