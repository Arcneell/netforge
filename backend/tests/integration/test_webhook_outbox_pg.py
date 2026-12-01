"""DB-level tests for the webhook outbox durability guarantee — real Postgres.

Covers what the unit suite (`test_webhooks.py::write_outbox_row`,
`test_audit.py`) can only approximate with a mocked `Connection`: that
`write_outbox_row` genuinely shares the mutation's transaction rather than
merely being called with the right arguments. A `flush()` without a
`commit()` must leave zero `webhook_outbox` rows once rolled back — the
exact CSV dry-run scenario `services/webhooks.py`'s module docstring calls
out (Codex P1 on PR #62), now extended to the durable outbox that sits
ahead of the ContextVar-based committed bucket.

Filters every assertion by the specific row's `entity_id` rather than
scanning the whole table — `webhook_outbox` isn't wiped between tests (only
`ips`/`subnets`/`vrfs`/`sites` are, per `conftest.db`), and other
integration modules in this package mutate `sites`/`subnets`/`vrfs` too,
which the same audit listeners also turn into outbox rows.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models.core import Site
from app.models.webhook import Webhook, WebhookDelivery, WebhookOutbox
from app.services import webhooks as webhooks_module
from app.services.audit import register_audit_listeners
from app.services.webhooks import WebhookEvent, _dispatch_events, _sweep_outbox_once

from .conftest import INTEGRATION_DB_URL_VAR, integration_db_url

if not integration_db_url():
    pytest.skip(
        f"{INTEGRATION_DB_URL_VAR} is not set — skipping Postgres integration tests",
        allow_module_level=True,
    )

# Idempotent (see `register_audit_listeners`'s docstring) — safe to call
# even though `app.main` importing `create_app()` at module scope already
# does this for any process that also imported the unit suite.
register_audit_listeners()


async def _outbox_rows_for(db: AsyncSession, *, entity: str, entity_id: int) -> list[WebhookOutbox]:
    rows = await db.execute(
        select(WebhookOutbox).where(
            WebhookOutbox.entity == entity, WebhookOutbox.entity_id == entity_id
        )
    )
    return list(rows.scalars().all())


async def test_rollback_after_flush_leaves_no_outbox_row(db: AsyncSession) -> None:
    """Mirrors the CSV `dry_run=true` path: flush (fires the audit/outbox
    listener on the `Connection` beneath this session), then roll back
    instead of committing. The outbox row must not survive — same contract
    `audit_log` already has, now shared by `webhook_outbox`."""
    site = Site(code="RBOX", name="Rollback outbox co")
    db.add(site)
    await db.flush()  # Assigns site.id and fires the after_insert listener.
    site_id = site.id
    assert site_id is not None

    await db.rollback()

    # New session so we're not just reading back the rolled-back
    # transaction's own (uncommitted) view.
    rows = await _outbox_rows_for(db, entity="site", entity_id=site_id)
    assert rows == []


async def test_commit_after_flush_persists_matching_outbox_row(db: AsyncSession) -> None:
    """The row committed alongside the mutation carries the same event
    shape `WebhookEvent.to_payload()` would have produced."""
    site = Site(code="CBOX", name="Commit outbox co")
    db.add(site)
    await db.commit()
    await db.refresh(site)

    rows = await _outbox_rows_for(db, entity="site", entity_id=site.id)
    assert len(rows) == 1
    row = rows[0]
    assert row.event_type == "site.create"
    assert row.dispatched_at is None
    assert row.attempts == 0
    assert row.last_error is None
    assert row.payload["event"] == "site.create"
    assert row.payload["after"]["code"] == "CBOX"


# --- retries of failed deliveries (audit B6) ----------------------------------


class _Receivers:
    """Replaces `safe_post`: the status each webhook URL answers with, plus a
    log of every POST."""

    def __init__(self) -> None:
        self.status: dict[str, int] = {}
        self.posts: list[str] = []

    async def __call__(self, url: str, **_kwargs: object) -> httpx.Response:
        self.posts.append(url)
        return httpx.Response(self.status.get(url, 200), text="boom")


@pytest.fixture
def receivers(monkeypatch: pytest.MonkeyPatch, migrated_database: str) -> Iterator[_Receivers]:
    fake = _Receivers()
    engine = create_async_engine(migrated_database, poolclass=NullPool)
    monkeypatch.setattr(
        webhooks_module, "SessionLocal", async_sessionmaker(engine, expire_on_commit=False)
    )
    monkeypatch.setattr(webhooks_module, "safe_post", fake)
    yield fake


async def _fresh_outbox(db: AsyncSession, *urls: str) -> tuple[list[int], int]:
    """Wipe webhooks, park every pre-existing outbox row, then create one
    enabled `*` webhook per URL and one open outbox row. Returns
    (webhook ids, outbox id)."""
    await db.execute(text("DELETE FROM webhooks"))
    await db.execute(text("UPDATE webhook_outbox SET dispatched_at = now() WHERE dispatched_at IS NULL"))
    hooks = [Webhook(name=f"hook{i}", url=u, secret="s", events=["*"]) for i, u in enumerate(urls)]
    db.add_all(hooks)
    await db.flush()
    # Park the outbox rows the audit listener just wrote for the webhooks.
    await db.execute(text("UPDATE webhook_outbox SET dispatched_at = now() WHERE dispatched_at IS NULL"))
    row = WebhookOutbox(
        event_type="site.create",
        entity="site",
        entity_id=424242,
        payload={"event": "site.create"},
    )
    db.add(row)
    await db.commit()
    return [h.id for h in hooks], row.id


async def _reload(db: AsyncSession, outbox_id: int) -> WebhookOutbox:
    db.expire_all()
    return (await db.execute(select(WebhookOutbox).where(WebhookOutbox.id == outbox_id))).scalar_one()


async def test_failed_delivery_keeps_outbox_row_open(
    db: AsyncSession, receivers: _Receivers
) -> None:
    ids, outbox_id = await _fresh_outbox(db, "https://ok.example/", "https://bad.example/")
    receivers.status["https://bad.example/"] = 500
    ev = WebhookEvent("site", "create", 424242, None, {}, None)
    ev.outbox_id = outbox_id

    await _dispatch_events([ev])

    row = await _reload(db, outbox_id)
    assert row.dispatched_at is None
    assert row.attempts == 1
    assert row.pending_webhook_ids == [ids[1]]
    assert "HTTP 500" in (row.last_error or "")


async def test_retry_only_failed_subscribers_then_closes(
    db: AsyncSession, receivers: _Receivers
) -> None:
    ids, outbox_id = await _fresh_outbox(db, "https://ok.example/", "https://bad.example/")
    receivers.status["https://bad.example/"] = 500
    ev = WebhookEvent("site", "create", 424242, None, {}, None)
    ev.outbox_id = outbox_id
    await _dispatch_events([ev])
    receivers.posts.clear()
    async def make_due() -> None:
        await db.execute(
            text("UPDATE webhook_outbox SET next_attempt_at = :t WHERE id = :i"),
            {"t": datetime.now(UTC) - timedelta(seconds=1), "i": outbox_id},
        )
        await db.commit()

    await make_due()
    await _sweep_outbox_once()  # still failing: only the bad one is retried
    assert receivers.posts == ["https://bad.example/"]
    assert (await _reload(db, outbox_id)).attempts == 2

    receivers.status["https://bad.example/"] = 200
    receivers.posts.clear()
    await make_due()
    await _sweep_outbox_once()
    assert receivers.posts == ["https://bad.example/"]
    row = await _reload(db, outbox_id)
    assert row.dispatched_at is not None
    assert row.pending_webhook_ids == []
    assert row.attempts == 3
    assert row.last_error is None
    # Every HTTP attempt is logged: 2 on the first pass + 1 + 1 for the bad hook.
    n = (
        await db.execute(
            select(WebhookDelivery).where(WebhookDelivery.webhook_id == ids[1])
        )
    ).scalars().all()
    assert len(n) == 3


async def test_gives_up_after_max_attempts(db: AsyncSession, receivers: _Receivers) -> None:
    _ids, outbox_id = await _fresh_outbox(db, "https://bad.example/")
    receivers.status["https://bad.example/"] = 500
    await db.execute(
        text(
            "UPDATE webhook_outbox SET attempts = 7, created_at = :t, pending_webhook_ids = NULL"
            " WHERE id = :i"
        ),
        {"t": datetime.now(UTC) - timedelta(hours=3), "i": outbox_id},
    )
    await db.commit()

    await _sweep_outbox_once()

    row = await _reload(db, outbox_id)
    assert row.attempts == 8
    assert row.dispatched_at is not None
    assert "HTTP 500" in (row.last_error or "")


async def test_failed_attempt_schedules_next_attempt_from_now(
    db: AsyncSession, receivers: _Receivers
) -> None:
    _ids, outbox_id = await _fresh_outbox(db, "https://bad.example/")
    receivers.status["https://bad.example/"] = 500
    ev = WebhookEvent("site", "create", 424242, None, {}, None)
    ev.outbox_id = outbox_id

    before = datetime.now(UTC)
    await _dispatch_events([ev])  # fast path: attempt 1 -> +30s
    row = await _reload(db, outbox_id)
    assert row.next_attempt_at is not None
    assert before + timedelta(seconds=30) <= row.next_attempt_at <= (
        datetime.now(UTC) + timedelta(seconds=30)
    )

    await db.execute(
        text("UPDATE webhook_outbox SET created_at = :t, next_attempt_at = :t WHERE id = :i"),
        {"t": before - timedelta(hours=1), "i": outbox_id},
    )
    await db.commit()
    before = datetime.now(UTC)
    await _sweep_outbox_once()  # attempt 2 -> +2 min, anchored on now, not created_at
    row = await _reload(db, outbox_id)
    assert row.attempts == 2
    assert before + timedelta(minutes=2) <= row.next_attempt_at <= (
        datetime.now(UTC) + timedelta(minutes=2)
    )


async def test_not_yet_due_failing_rows_do_not_starve_a_due_row(
    db: AsyncSession, receivers: _Receivers
) -> None:
    """More than one batch (100) of OLDER rows still waiting out a backoff
    must not hide a newer row that is due."""
    _ids, due_id = await _fresh_outbox(db, "https://ok.example/")
    now = datetime.now(UTC)
    await db.execute(
        text(
            "INSERT INTO webhook_outbox (event_type, entity, entity_id, payload, created_at,"
            " attempts, next_attempt_at, last_error, pending_webhook_ids) "
            "SELECT 'site.create', 'site', 500000 + g, '{}'::jsonb, :old, 1, :later, 'HTTP 500', "
            "ARRAY[1] FROM generate_series(1, 120) g"
        ),
        {"old": now - timedelta(days=1), "later": now + timedelta(minutes=10)},
    )
    await db.execute(
        text("UPDATE webhook_outbox SET created_at = :t WHERE id = :i"),
        {"t": now - timedelta(minutes=5), "i": due_id},
    )
    await db.commit()

    await _sweep_outbox_once()

    row = await _reload(db, due_id)
    assert row.dispatched_at is not None
    assert receivers.posts == ["https://ok.example/"]
