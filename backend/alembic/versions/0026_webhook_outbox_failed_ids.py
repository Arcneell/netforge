"""webhook_outbox.pending_webhook_ids so retries target only failed subscribers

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

Downgrade drops the column; rows keep their other bookkeeping.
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


def downgrade() -> None:
    op.drop_column("webhook_outbox", "pending_webhook_ids")
