"""Shared schemas and helpers reused by every CRUD router.

- `Page[T]` â€” list response envelope `{ items, total, page, page_size }`
- `PageParams` â€” FastAPI dependency for `?page=&page_size=`
- `ErrorDetail` / `ErrorResponse` â€” uniform error body `{ error: { code, message, details? } }`
"""

from __future__ import annotations

from typing import Annotated, Any, ClassVar, Generic, TypeVar

from fastapi import Query
from pydantic import BaseModel, ConfigDict, Field, model_validator

T = TypeVar("T")


class PageParams:
    """`?page=1&page_size=50` query parameters."""

    def __init__(
        self,
        page: Annotated[int, Query(ge=1)] = 1,
        page_size: Annotated[int, Query(ge=1, le=200)] = 50,
    ) -> None:
        self.page = page
        self.page_size = page_size

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size

    @property
    def limit(self) -> int:
        return self.page_size


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int = Field(ge=1)
    page_size: int = Field(ge=1)

    model_config = ConfigDict(arbitrary_types_allowed=True)


class ErrorDetail(BaseModel):
    code: str
    message: str
    details: dict[str, Any] | None = None


class ErrorResponse(BaseModel):
    error: ErrorDetail


class PatchModel(BaseModel):
    """Base for PUT/PATCH bodies: absent means "unchanged", but an explicit
    JSON `null` on a NOT NULL column is rejected with a 422 instead of
    reaching the database and surfacing as a 500.

    Subclasses list those columns in `non_nullable`. Fields that really are
    nullable (descriptions, `vrf_id`, ...) are left out and keep accepting
    `null` as "clear the value".
    """

    non_nullable: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="before")
    @classmethod
    def _reject_explicit_null(cls, data: Any) -> Any:
        if isinstance(data, dict):
            nulls = sorted(f for f in cls.non_nullable if f in data and data[f] is None)
            if nulls:
                joined = ", ".join(nulls)
                raise ValueError(f"{joined} cannot be null; omit the field to leave it unchanged")
        return data
