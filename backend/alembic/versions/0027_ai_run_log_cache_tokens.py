"""ai_run_logs: persist prompt-cache read/write token counts

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-01

Audit finding A2: Anthropic reports cache reads and writes apart from
`input_tokens`, but only prompt/completion totals were stored, so the usage
dashboard priced cached calls wrong. Cost is computed at read time from the
stored counts, so they must be persisted. Existing rows backfill to 0 via the
server default (they were logged without cache detail).

Downgrade drops both columns.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "ai_run_logs",
        sa.Column("cache_read_tokens", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "ai_run_logs",
        sa.Column("cache_write_tokens", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("ai_run_logs", "cache_write_tokens")
    op.drop_column("ai_run_logs", "cache_read_tokens")
