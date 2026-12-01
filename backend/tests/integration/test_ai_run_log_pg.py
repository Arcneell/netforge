"""AI run-log integrity and draft auditing — real Postgres.

The unit suite proves the control flow with mocks; these prove the rows are
actually COMMITTED (visible from an independent connection) when a stream is
torn down by a client disconnect or cancellation, and when a draft is
rejected after the provider call. They also pin that `apply_draft` is audited
with the applying admin as actor (finding A6).
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models.ai import AIActionDraft, AIActionDraftStatus, AIRunLog
from app.models.core import Site
from app.models.user import AuditLog, User, UserRole
from app.services.ai import actions, nl_query
from app.services.ai.types import AIProviderError, StreamDelta, StreamDone, TokenUsage
from app.services.audit import current_user_id_var, register_audit_listeners

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )

register_audit_listeners()

MODEL = "it-run-log-model"


@pytest.fixture
async def factory(migrated_database: str):
    engine = create_async_engine(migrated_database, poolclass=NullPool)
    async with engine.begin() as conn:
        await conn.execute(text("DELETE FROM ai_run_logs WHERE model = :m"), {"m": MODEL})
    try:
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()


async def _logs(factory) -> list[AIRunLog]:
    # A brand new session: only COMMITTED rows are visible to it.
    async with factory() as s:
        return list((await s.execute(select(AIRunLog).where(AIRunLog.model == MODEL))).scalars())


def _stream_env(monkeypatch: pytest.MonkeyPatch, factory) -> None:
    async def stream_call(**_kwargs):
        yield StreamDelta(text="Hello")
        yield StreamDelta(text=" world")
        yield StreamDone(text="Hello world", usage=TokenUsage(prompt_tokens=4, completion_tokens=2))

    provider = SimpleNamespace(name="anthropic", model=MODEL, stream_call=stream_call)
    monkeypatch.setattr(nl_query, "get_provider", lambda: provider)

    async def ctx(_db):
        return {"sites": []}, False

    monkeypatch.setattr(nl_query, "build_topology_context_cached", ctx)
    monkeypatch.setattr(nl_query, "SessionLocal", factory)


async def test_disconnect_row_is_committed(monkeypatch: pytest.MonkeyPatch, factory) -> None:
    _stream_env(monkeypatch, factory)
    async with factory() as request_db:
        gen = nl_query.run_query_streaming(
            request_db, user_id=None, question="q", history=[], language_instruction=None
        )
        assert (await gen.__anext__())[0] == "delta"
        await gen.aclose()
    rows = await _logs(factory)
    assert len(rows) == 1
    assert rows[0].success is False and rows[0].error == "client_disconnected"


async def test_cancellation_row_is_committed(monkeypatch: pytest.MonkeyPatch, factory) -> None:
    """Task cancelled while the generator is suspended on the provider."""
    gate = asyncio.Event()

    async def stream_call(**_kwargs):
        yield StreamDelta(text="x")
        await gate.wait()  # never set: the task is cancelled here

    provider = SimpleNamespace(name="anthropic", model=MODEL, stream_call=stream_call)
    _stream_env(monkeypatch, factory)
    monkeypatch.setattr(nl_query, "get_provider", lambda: provider)

    async def consume() -> None:
        async with factory() as request_db:
            async for _ in nl_query.run_query_streaming(
                request_db, user_id=None, question="q", history=[], language_instruction=None
            ):
                pass

    task = asyncio.create_task(consume())
    await asyncio.sleep(0.5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    await asyncio.sleep(0.5)  # the shielded write finishes on its own
    rows = await _logs(factory)
    assert len(rows) == 1
    assert rows[0].success is False and rows[0].error == "client_disconnected"


async def test_provider_error_row_is_committed(monkeypatch: pytest.MonkeyPatch, factory) -> None:
    async def stream_call(**_kwargs):
        yield StreamDelta(text="x")
        raise AIProviderError("boom")

    provider = SimpleNamespace(name="anthropic", model=MODEL, stream_call=stream_call)
    _stream_env(monkeypatch, factory)
    monkeypatch.setattr(nl_query, "get_provider", lambda: provider)
    async with factory() as request_db:
        _ = [
            e
            async for e in nl_query.run_query_streaming(
                request_db, user_id=None, question="q", history=[], language_instruction=None
            )
        ]
    rows = await _logs(factory)
    assert len(rows) == 1 and rows[0].success is False and "boom" in (rows[0].error or "")


async def test_completed_stream_logs_success_once(
    monkeypatch: pytest.MonkeyPatch, factory
) -> None:
    _stream_env(monkeypatch, factory)
    async with factory() as request_db:
        events = [
            e
            async for e in nl_query.run_query_streaming(
                request_db, user_id=None, question="q", history=[], language_instruction=None
            )
        ]
    assert events[-1][0] == "done"
    rows = await _logs(factory)
    assert len(rows) == 1 and rows[0].success is True and rows[0].prompt_tokens == 4


async def test_rejected_draft_run_log_is_committed(
    monkeypatch: pytest.MonkeyPatch, factory
) -> None:
    async def call(**_kwargs):
        return SimpleNamespace(
            usage=TokenUsage(prompt_tokens=3, completion_tokens=1),
            tool_call=SimpleNamespace(input={"intent": "drop_database", "payload": {}}),
        )

    provider = SimpleNamespace(name="anthropic", model=MODEL, call=call)
    monkeypatch.setattr(actions, "get_provider", lambda: provider)

    async def ctx(_db):
        return {"sites": []}, False

    monkeypatch.setattr(actions, "build_topology_context_cached", ctx)

    async with factory() as db:
        with pytest.raises(AIProviderError):
            await actions.draft_action(db, user_id=None, prompt="drop it")
    rows = await _logs(factory)
    assert len(rows) == 1
    async with factory() as s:
        found = (
            await s.execute(select(AIActionDraft).where(AIActionDraft.prompt == "drop it"))
        ).first()
        assert found is None


async def test_apply_draft_is_audited_as_admin(factory) -> None:
    async with factory() as db:
        admin = User(provider="it", subject="a16", email="a16@example.com", role=UserRole.admin)
        db.add(admin)
        await db.flush()
        draft = AIActionDraft(
            user_id=admin.id,
            prompt="make a site",
            intent="create_site",
            payload={"code": "A16", "name": "Audit site"},
            status=AIActionDraftStatus.pending,
        )
        db.add(draft)
        await db.commit()
        admin_id, draft_id = admin.id, draft.id

    token = current_user_id_var.set(admin_id)
    try:
        async with factory() as db:
            applied = await actions.apply_draft(db, draft_id=draft_id, user_id=admin_id)
    finally:
        current_user_id_var.reset(token)
    assert applied.status == AIActionDraftStatus.applied

    async with factory() as s:
        site = (await s.execute(select(Site).where(Site.code == "A16"))).scalar_one()
        audit = (
            (
                await s.execute(
                    select(AuditLog).where(
                        AuditLog.entity == "site", AuditLog.entity_id == site.id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert [a.user_id for a in audit] == [admin_id]
        await s.execute(text("DELETE FROM audit_log WHERE entity = 'site' AND entity_id = :i"), {"i": site.id})
        await s.execute(text("DELETE FROM webhook_outbox WHERE entity = 'site' AND entity_id = :i"), {"i": site.id})
        await s.delete(site)
        await s.execute(text("DELETE FROM ai_action_drafts WHERE id = :i"), {"i": draft_id})
        await s.commit()
