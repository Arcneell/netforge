"""webhook_outbox retry bookkeeping: pending_webhook_ids + next_attempt_at

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-01

Audit finding B6: a dispatch attempt marked the outbox row `dispatched_at`
whether or not the subscribers answered 2xx, so a receiver returning 500 or
timing out never got the event again.

Rows now stay undispatched while any subscriber failed. This column stores
the webhook ids still owed the event: NULL means "all matching subscribers"
(never attempted per subscriber), an empty array means nobody is left. The
sweep posts only to the listed ids.

`next_attempt_at timestamptz NULL` is when the sweep may retry next (last
attempt + backoff step 30s / 2min / 10min). NULL means never attempted: due
at `created_at` + 30s. The sweep filters and orders on
`COALESCE(next_attempt_at, created_at + 30s)` in SQL so open rows waiting out
a backoff cannot fill the batch window and starve rows that are due; the
partial index `webhook_outbox_due_idx` covers open rows only.

Downgrade drops the index and both columns; rows keep their other bookkeeping.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "webhook_outbox",
        sa.Column("pending_webhook_ids", sa.ARRAY(sa.Integer()), nullable=True),
    )
    op.add_column(
        "webhook_outbox",
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "webhook_outbox_due_idx",
        "webhook_outbox",
        ["next_attempt_at", "created_at"],
        postgresql_where=sa.text("dispatched_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("webhook_outbox_due_idx", table_name="webhook_outbox")
    op.drop_column("webhook_outbox", "next_attempt_at")
    op.drop_column("webhook_outbox", "pending_webhook_ids")
