"""Per-IP rate limit on write methods and expensive export GETs, backed by a
shared DB counter.

The audit log and DB integrity already protect against accidental damage,
but a hot-looped script or a curl mistake could still flood writes and burn
through DB connections. We cap writes to N per window per IP.

Reads are cheap and un-throttled *except* for a short list of expensive GET
prefixes (`_EXPENSIVE_GET_PREFIXES` below) — CSV/ZIP/PDF export endpoints
that stream the whole inventory or render a report, and can be looped by a
viewer-role token to balloon worker memory or exfiltrate data at will. Those
share the exact same limit/window as the write bucket but are counted in a
separate scope (`SCOPE_READ_EXPENSIVE_IP`) so an export binge doesn't eat
into (or benefit from) the write budget.

Bucket key: IP only, not (IP, user_id). This middleware runs as raw ASGI
*before* FastAPI's dependency injection, so resolving the current user would
mean re-implementing `get_current_user`'s bearer-token / session-cookie /
DB-lookup dance here — an extra DB round trip on every request paid twice
(once here, once in the route dependency) just to key a rate limiter. If a
per-user key ever becomes worth that cost, resolve the user id once in a
dependency upstream of the routers and thread it through request.state
instead of duplicating the auth path here.

Where the counter lives
-----------------------
Outside this process, so the cap is a fleet-wide budget rather than a
per-worker one: either in `rate_limit_counters` (PostgreSQL,
`RATE_LIMIT_STORE=database`, the default) or in Redis
(`RATE_LIMIT_STORE=redis`). The previous in-memory `deque` was per worker, so
a deployment with N uvicorn workers or N replicas enforced N x the configured
cap and a script could simply spread its load across workers. See
`app/services/rate_limit_store.py` for the algorithm rationale shared by both
backends (tumbling buckets, one atomic check-and-increment) and for when
Redis is worth the extra service.

Cost on the hot path: exactly one extra round trip — an AUTOCOMMIT statement
on Postgres, or one EVALSHA on Redis — for each POST/PUT/PATCH/DELETE and
each expensive export GET. Ordinary reads are never rate-limited: the
dashboard and topology views fire several GETs per page load and we don't
want to penalise normal browsing. Exempt paths (health, auth) skip the
counter entirely, so probes cost nothing.

Degradation policy: FAIL OPEN
-----------------------------
If the counter cannot be read/written, the request is *allowed* through,
after being counted against a process-local fallback window (the legacy
per-worker algorithm). Rationale:

- This limiter guards against abuse, and every request it guards is a
  write that needs the very database that just failed. Failing closed
  would convert a counter hiccup into a total write outage while
  protecting nothing — the writes would fail on their own anyway.
- The fallback still caps a runaway script at `limit` per worker, i.e. it
  degrades to exactly the behaviour this module had before the shared
  counter existed, which was considered acceptable for years.

The AI limiter (`app/services/ai/rate_limit.py`) makes the *opposite*
choice, deliberately: it guards spend, not load.

A circuit breaker keeps a Postgres (or Redis) outage from costing every write
a connection timeout — one failure parks the shared path for
`_CIRCUIT_COOLDOWN_SECONDS`, and the fallback window carries the load.

Implementation note: this is a raw ASGI middleware, NOT a
`BaseHTTPMiddleware` subclass. Starlette's `BaseHTTPMiddleware` bridges
the response through an anyio memory stream, which silently breaks
`text/event-stream` streaming (chunks pile up until the response ends).
The raw ASGI shape pipes `(scope, receive, send)` straight through, so
SSE on `/api/ai/query/stream` actually flushes per-token.
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncEngine
from starlette.types import ASGIApp, Receive, Scope, Send

from app.services.rate_limit_store import (
    SCOPE_READ_EXPENSIVE_IP,
    SCOPE_WRITE_IP,
    CircuitBreaker,
    Decision,
    InProcessWindows,
    maybe_purge_expired,
    try_consume,
    try_consume_redis,
)
from app.utils.request import client_ip

logger = logging.getLogger("netforge")

WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# Paths that should pass through unconditionally. Health probes must not be
# throttled. The OAuth callback is NOT exempt: it mints sessions, so it is
# counted against the write budget (see `_WRITE_BUDGET_GET_PATHS`).
_EXEMPT_PATHS = frozenset({"/api/health", "/api/auth/login", "/api/auth/logout"})

# GET paths that create state and so share the write bucket.
_WRITE_BUDGET_GET_PATHS = frozenset({"/api/auth/callback"})

# GET path prefixes expensive enough to throttle: CSV/ZIP entity exports and
# the PDF advisor report. Matched by prefix (not exact path) so
# `/api/exports/{entity}` and friends are all covered without the middleware
# needing to know the entity list — that list lives in the exports router,
# out of this module's scope.
_EXPENSIVE_GET_PREFIXES = (
    "/api/exports",
    "/api/ai/insights/export.pdf",
)

# How long the DB path stays parked after a failure. 30s is short enough
# that a blip barely widens the cap and long enough that a real outage does
# not re-pay a connection timeout on every write.
_CIRCUIT_COOLDOWN_SECONDS = 30.0

# One process-local window shared by every middleware instance in this
# process, rather than one per instance.
#
# In production there is exactly one instance, so the two are equivalent. It
# matters when a process builds the app more than once — test factories, a
# `uvicorn --reload` cycle, a future multi-app harness: per-instance windows
# would each enforce the cap independently, quietly multiplying the effective
# limit by the number of apps built. A single window also gives tests one
# thing to reset (`reset_fallback_windows`) instead of having to reach inside
# a middleware instance buried in Starlette's stack.
_FALLBACK_WINDOWS = InProcessWindows()


def reset_fallback_windows() -> None:
    """Drop every process-local counter.

    Test hook. The unit suite runs with `RATE_LIMIT_STORE=memory` and drives
    hundreds of writes through one imported app; without a reset between
    tests the shared window fills up and later tests collect 429s purely
    because of how many tests ran before them.
    """
    _FALLBACK_WINDOWS.clear()


class WriteRateLimitMiddleware:
    """Raw ASGI middleware — see module docstring for why not BaseHTTPMiddleware."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        max_per_window: int,
        window_seconds: int,
        engine: AsyncEngine | None = None,
        redis_client: Any = None,
        cache_key_prefix: str = "netforge",
    ) -> None:
        """`engine` / `redis_client` select the shared-counter backend.

        `redis_client` wins when both are passed — `main.create_app` only ever
        passes one, and the precedence keeps the constructor total rather than
        raising on a combination that cannot occur.

        Passing neither selects the legacy process-local window. That is the
        `RATE_LIMIT_STORE=memory` mode (single-worker deployments that want
        zero extra DB traffic) and what the unit suite uses so it never
        needs a database or a Redis.
        """
        self.app = app
        self._max = max_per_window
        self._window = int(window_seconds)
        self._engine = engine
        self._redis = redis_client
        self._prefix = cache_key_prefix
        self._fallback = _FALLBACK_WINDOWS
        self._breaker = CircuitBreaker(_CIRCUIT_COOLDOWN_SECONDS)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope.get("method", "")
        path = scope.get("path", "")
        if path in _EXEMPT_PATHS:
            await self.app(scope, receive, send)
            return

        is_write = method in WRITE_METHODS or (
            method == "GET" and path in _WRITE_BUDGET_GET_PATHS
        )
        is_expensive_get = method == "GET" and path.startswith(_EXPENSIVE_GET_PREFIXES)
        if not is_write and not is_expensive_get:
            await self.app(scope, receive, send)
            return

        rate_scope = SCOPE_WRITE_IP if is_write else SCOPE_READ_EXPENSIVE_IP

        # Build a tiny Request just to reuse the `client_ip` resolution logic
        # (it normalises X-Real-IP vs scope["client"]).
        request = Request(scope)
        key = client_ip(request) or "unknown"
        decision = await self._consume(rate_scope, key)
        if not decision.allowed:
            await self._reject(decision, scope, receive, send)
            return

        await self.app(scope, receive, send)

    async def _consume(self, rate_scope: str, key: str) -> Decision:
        """Count one hit for `(rate_scope, key)`, falling back in-process on DB trouble.

        The in-process fallback namespaces its own key by `rate_scope` too —
        otherwise a write and an expensive-GET from the same IP would share
        one deque and each would eat into the other's budget.
        """
        fallback_key = f"{rate_scope}:{key}"
        engine = self._engine
        redis = self._redis
        if self._breaker.is_open():
            return self._fallback.consume(
                fallback_key, limit=self._max, window_seconds=self._window
            )
        try:
            if redis is not None:
                decision = await try_consume_redis(
                    redis,
                    namespace=self._prefix,
                    scope=rate_scope,
                    key=key,
                    limit=self._max,
                    window_seconds=self._window,
                )
            elif engine is not None:
                decision = await try_consume(
                    engine,
                    scope=rate_scope,
                    key=key,
                    limit=self._max,
                    window_seconds=self._window,
                )
            else:
                # RATE_LIMIT_STORE=memory — no shared backend was wired.
                return self._fallback.consume(
                    fallback_key, limit=self._max, window_seconds=self._window
                )
        except Exception:
            self._breaker.record_failure()
            logger.warning(
                "rate_limit.write.degraded reason=counter_unavailable "
                "cooldown_s=%s — falling back to a per-worker window",
                int(_CIRCUIT_COOLDOWN_SECONDS),
                exc_info=True,
            )
            return self._fallback.consume(
                fallback_key, limit=self._max, window_seconds=self._window
            )
        self._breaker.record_success()
        # Housekeeping, throttled to once per 10 minutes per worker and never
        # allowed to raise. Hung off the write path because it is the only path
        # that creates counter rows in the first place. Postgres only: Redis
        # retires its own buckets via EXPIRE.
        if self._engine is not None and self._redis is None:
            await maybe_purge_expired(self._engine)
        return decision

    async def _reject(
        self, decision: Decision, scope: Scope, receive: Receive, send: Send
    ) -> None:
        retry_after = decision.retry_after_seconds
        method = scope.get("method", "")
        kind = (
            "write"
            if method in WRITE_METHODS or scope.get("path") in _WRITE_BUDGET_GET_PATHS
            else "export"
        )
        response = JSONResponse(
            status_code=429,
            content={
                "error": {
                    "code": "RATE_LIMITED",
                    "message": (
                        f"Too many {kind} requests. Limit is {self._max} per {self._window}s."
                    ),
                    "details": {"retry_after_seconds": retry_after},
                }
            },
            headers={"Retry-After": str(retry_after)},
        )
        await response(scope, receive, send)


__all__ = ["WRITE_METHODS", "WriteRateLimitMiddleware"]
