"""Physical links between two switch ports."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Text, UniqueConstraint, func
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base

if TYPE_CHECKING:
    from app.models.port import Port


class LinkType(str, Enum):
    copper = "copper"
    fiber = "fiber"
    dac = "dac"
    virtual = "virtual"


class Link(Base):
    __tablename__ = "links"
    __table_args__ = (
        CheckConstraint("port_a_id <> port_b_id", name="links_distinct_ports"),
        CheckConstraint("port_a_id < port_b_id", name="links_canonical_order"),
        UniqueConstraint("port_a_id", "port_b_id", name="links_ports_uniq"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    port_a_id: Mapped[int] = mapped_column(
        ForeignKey("ports.id", ondelete="CASCADE"),
        nullable=False,
    )
    port_b_id: Mapped[int] = mapped_column(
        ForeignKey("ports.id", ondelete="CASCADE"),
        nullable=False,
    )
    link_type: Mapped[LinkType] = mapped_column(
        SAEnum(LinkType, name="link_type", native_enum=True),
        nullable=False,
    )
    speed_mbps: Mapped[int | None] = mapped_column()
    description: Mapped[str | None] = mapped_column(Text)
    # No created_at: nothing reads it. The column exists for the read-cache
    # fingerprint (an in-place edit must move it); a DB trigger (migration
    # 0025) also bumps it for writes that bypass the ORM.
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    port_a: Mapped[Port] = relationship(foreign_keys=[port_a_id])
    port_b: Mapped[Port] = relationship(foreign_keys=[port_b_id])
