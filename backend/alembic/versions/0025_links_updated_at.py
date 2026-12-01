"""links.updated_at so in-place link edits move the read-cache fingerprint

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-01

Audit finding B5: `services/read_cache.py` tracked `links` by `max(id)`
because the table had no timestamps. An in-place edit (`speed_mbps`,
`link_type`, `description`) changes neither `count(*)` nor `max(id)`, so
cached topology stayed stale until the TTL.

Adds `updated_at timestamptz NOT NULL DEFAULT now()` (existing rows get the
migration time) plus the same BEFORE UPDATE trigger migration 0007 installed
on the other topology tables, so raw-SQL updates bump it too. `created_at`
is deliberately not added: nothing reads it.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "links",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION set_updated_at_links()
        RETURNS TRIGGER AS $$
        BEGIN
            NEW.updated_at = now();
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        """
        CREATE TRIGGER trg_links_set_updated_at
        BEFORE UPDATE ON links
        FOR EACH ROW EXECUTE FUNCTION set_updated_at_links();
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_links_set_updated_at ON links;")
    op.execute("DROP FUNCTION IF EXISTS set_updated_at_links();")
    op.drop_column("links", "updated_at")
