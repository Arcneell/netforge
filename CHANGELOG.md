# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Pin a released tag (e.g. `v0.1.0`) rather than `latest` — see
[docs/07-deployment.md](docs/07-deployment.md).

## [Unreleased]

### Fixed
- AI: OpenAI reasoning models (`gpt-5*`, `o1`, `o3`, `o4`) get 8192 extra
  completion tokens and `reasoning_effort=low`, so reasoning no longer eats the
  answer budget and ends the call with `finish_reason=length`.
- Frontend: the topology page shows an error instead of the "no devices yet"
  empty state when its load fails; a non-401 rejection of the AI chat stream
  shows a translated message instead of a raw English one.
- CI: release runs are serialized (`concurrency` group), so an older release can
  no longer finish last and overwrite `latest`.

### Documentation
- `.env.example` documents `WEBHOOK_OUTBOX_SWEEP_ENABLED`; the deployment guide
  documents the `restore.sh` environment variables (`COMPOSE_FILE`,
  `SAFETY_DIR`, `SKIP_SAFETY_BACKUP`) and that backup rotation also deletes
  pre-restore snapshots; the security guide describes the shipped
  `RATE_LIMIT_STORE=redis` backend instead of calling it a future step.

## [0.1.0] - 2026-12-01

Initial tracked baseline: IPAM/infra inventory (sites, rooms, racks,
switches, ports, devices, subnets, IPs, VLANs, VRFs, links, cables), CSV
import/export, audit log, webhooks, optional AI features, pluggable auth
(OIDC, GitHub, dev), and the Vue 3 SPA frontend.

### Added
- **Migrations `0025`, `0026` and `0027`** (run `alembic upgrade head`):
  `links.updated_at` with a `BEFORE UPDATE` trigger (#234);
  `webhook_outbox.pending_webhook_ids` and `next_attempt_at` (#234);
  `ai_run_log.cache_read_tokens` / `cache_write_tokens`, default 0 (#235).
- **`WEBHOOK_MAX_ATTEMPTS`** (default 8): total delivery attempts per webhook
  event; failed subscribers are retried by the outbox sweep after 30 s / 2 min /
  10 min, then every 10 min (#234).
- **`AI_REQUEST_TIMEOUT_SECONDS`** (default 120): per-request timeout for every
  AI provider call (#235).
- VRF and cable create/update/delete are now audited and emit webhook events
  (`vrf` and `cable` join the webhook entity list); deleting a subnet or a
  switch audits the IPs, links and ports it cascades to (#234).
- The ZIP export includes `vrfs.csv` and `cables.csv`; subnets carry `vrf` and
  `parent_subnet`, IPs carry `subnet` and `vrf`, as natural keys that the
  import resolves. Older exports still import (#234).
- Opt-in visual regression spec (`frontend/e2e/visual.spec.ts`, tagged
  `@visual`, run with `VISUAL=1`) for styling migrations (#229).
- **Optional Redis cache (`REDIS_URL`).** The compose stack gained a `redis`
  service and the backend three consumers for it. Set `REDIS_URL=` (empty) and
  every one of them falls back to Postgres, so the stack behaves exactly as it
  did without Redis; a Redis that goes down mid-flight is treated as a cache
  miss, never an error.
  - **Session cache.** `get_current_user` cost two SELECTs on *every*
    authenticated request (`sessions`, then `users`) — the only fixed cost paid
    unconditionally by every endpoint. Those are now cached per session digest.
    Sessions live in a table precisely so revocation is immediate, so the
    trade-off is bounded on three sides: logout evicts its own entry, the TTL is
    short (`CACHE_SESSION_TTL_SECONDS`, default 30s), and nothing is cached once
    a session enters its sliding-renewal window (where a hit would skip
    `touch_session`). Bearer-token requests are deliberately never cached —
    `verify_token` writes `last_used_at`, and a revoked token must stop working
    now.
  - **Read cache** for `/api/topology`, `/api/search`, `/api/subnets/tree` and
    `/api/subnets/capacity-overview` — the reads whose cost is assembly rather
    than row fetching. Correctness does not rely on invalidation: keys embed a
    single-query fingerprint (`count(*)` plus a per-table discriminator) of the
    inventory, so a write changes the key. The SPA flow of "POST a switch, then
    immediately refetch the topology" cannot be served the pre-write graph,
    which is the failure mode a generation-counter design would have had.
    `CACHE_READ_TTL_SECONDS` is a memory bound, not a staleness bound.
  - `/api/health` now reports `cache: disabled | ok | down`. A down cache
    deliberately leaves `status: "ok"` — every consumer degrades to Postgres, so
    the app is still healthy.
- **`RATE_LIMIT_STORE=redis`**, a third counter backend alongside `database`
  (default) and `memory`. Same fleet-wide budget as the Postgres store with the
  same tumbling-bucket semantics — including "a rejected call does not consume
  budget" — via an atomic Lua check-and-increment, taking the counter off the
  DB's write path. The bucket boundary comes from the Redis server clock, so
  replicas with NTP skew still agree on which bucket they are incrementing, and
  `EXPIRE` retires buckets so there is no `purge_expired` equivalent to run.
  Both limiters keep their existing (and opposite) degradation policies: fail
  open for the write limiter, fail closed for the AI spend limiter.
  `Settings` now refuses to boot on an unrecognised `RATE_LIMIT_STORE`, or on
  `redis` without a `REDIS_URL`, rather than silently degrading to the
  per-process window.
- Functional CRUD tests for sites, rooms, VLANs, devices (previously only
  auth-guard smoke tests existed for these routes).
- `pytest-cov` wired into CI with a measured coverage floor (81% at the time
  the 79% gate was added); `mypy` config plus a **blocking** CI step —
  `backend/app` type-checks clean against it; `.pre-commit-config.yaml`
  (ruff check + frontend eslint/prettier).
- Vitest coverage thresholds plus new unit tests for `utils/cidr.ts` edge
  cases, the CSV-import composables, `useApiErrorMessage`, and
  `ConfirmDialog.vue`.
- Global search results for VLANs/sites/rooms deep-link with
  `?highlight=<id>` (scroll + temporary ring on the target row).
- Playwright `globalSetup` fails fast with a clear message if the dev stack
  isn't up; e2e switch seeds clean up after themselves.
- `docker-build` CI job now caches layers via GHA (own scope from `release.yml`).
- `.env.example` documents every backend setting, including
  `WEBHOOK_ALLOW_PRIVATE_TARGETS` and `TRUSTED_PROXIES`.

### Changed
- **Release images are published only after CI passes on `main`.** `release.yml`
  now runs on completion of a successful `ci` push run, builds the commit CI
  tested, and tags `main-<sha>` from it; version tags and manual dispatch
  behave as before (#237).
- **`scripts/restore.sh` refuses to run while the backend is up** unless
  `--force` is passed (before the dump path), and the restore is a single
  transaction (`pg_restore --single-transaction --exit-on-error`): a failing
  dump leaves the database unchanged (#237).
- **CSV import: a blank optional cell now leaves an existing value untouched**
  (and stores NULL on create), matching the documented "empty columns =
  untouched" (#234).
- A subnet CIDR change that would leave existing IPs outside the new range is
  rejected with `409 SUBNET_IPS_OUTSIDE_CIDR` (#234). An explicit `null` on a
  non-nullable field of an update now returns 422 instead of 500 (#234).
- `SESSION_COOKIE_SECURE` defaults to deriving from `PUBLIC_URL` (https means
  `Secure`); an explicit value still wins (#233).
- Frontend moved to Tailwind CSS 4 (browser floor: Safari 16.4+, Chrome 111+,
  Firefox 128+), vue-router 5 and vue-tsc 3 (#229, #228). Backend lockfile
  regenerated, including SQLAlchemy 2.1 (#226).
- `npx prettier --check .` is enforced in the frontend CI job (#236).
- Gemini 2.5 Pro runs with an explicit thinking budget and Flash with thinking
  disabled; OpenAI reasoning models (`gpt-5`, `o1`, `o3`, `o4`) get
  `max_completion_tokens` and no `temperature` (#235).
- **The topology view is rebuilt on Vue Flow (replacing Cytoscape.js), front and
  back (#227).** The graph now draws four
  node kinds instead of one: sites and rooms as compound group boxes, with
  switches and the devices plugged into them as plates inside. Cables and
  device attachments are distinct edge kinds. Selecting a node dims everything
  outside its neighbourhood, and an inspector panel shows its location,
  hardware, port utilisation and neighbour list with one click through to the
  full record. Filters (site, room, VLAN, show-devices) are server-side, so
  the payload and its counts always describe exactly what is on screen; the
  header strip surfaces isolated switches and nodes with no room assigned.
  A permanent legend replaces the on-selection-only one.
- The topology page also has a **List view** rendering the same nodes and
  edges as two real tables. That is the accessible path — the canvas is
  pointer-only and is now correctly marked `aria-hidden` rather than
  advertising itself as a static image via `role="img"` while handling taps.
- `GET /api/topology` gained `room_id`, `vlan_id` and `include_devices` query
  parameters and returns a `stats` block. Node payloads carry `kind`,
  `entity_id`, `parent`, and (for switches) `ports_used`.

### Fixed
- Audit, cache and webhooks: the topology cache is invalidated by in-place link
  edits; a dead webhook receiver no longer starves other outbox rows; IP,
  subnet and global search escape LIKE wildcards and match the host address,
  so `q=32` no longer matches every `/32` (#234).
- CSV round trip: export, wipe and import reproduces every entity, including
  nested subnets, cross-VRF IPs, stock cables and formula-guarded values (a
  device named `-core` comes back as `-core`) (#234).
- AI accounting and integrity: Anthropic cache reads/writes and Gemini thinking
  tokens are counted in usage and cost; dated model ids are priced by longest
  known prefix instead of as Sonnet; a streamed query aborted by the client is
  logged as failed (`client_disconnected`); a rejected draft keeps its paid run
  log; a scheduler replica with a stale row no longer re-runs a schedule;
  `GET /api/ai/drafts` returns 404 when drafts are disabled (#235).
- Frontend: list views, the dashboard and the settings tabs show an error
  instead of a misleading empty state when a load fails; slow earlier pages and
  searches no longer overwrite newer ones; a backend restart (502) shows a
  retry screen instead of bouncing to `/login`; AI streams abort cleanly and
  handle 401; hard-coded English aria-labels are translated (#236).
- Mypy errors in `csv_export` under SQLAlchemy 2.1 typing (#226).
- Rate-limit counters in `RATE_LIMIT_STORE=memory` mode now live in one
  process-global window instead of one per middleware instance, and the test
  suite resets it between tests. Previously a process that built the app more
  than once enforced the cap once per app, and three import tests failed in
  the full suite while passing alone — cumulative counters, not a bug in the
  tests under scrutiny.
- Default AI model IDs and the cost table are current: OpenAI defaults to
  `gpt-5.5` (`gpt-5.1` was retired from ChatGPT in March 2026), Anthropic to
  `claude-sonnet-5`, and pricing rows were verified against published rates
  rather than left as placeholders. The Gemini default stays `gemini-2.5-pro`
  — the newest generally-available Pro model — with a note that it shuts down
  on 2026-10-16 and Google's named replacement is still preview-only.
- `Site.rooms` no longer cascade-deletes at the ORM level: deleting a site
  that still has rooms now surfaces the DB's `ON DELETE RESTRICT` violation
  as a 409 instead of silently destroying the rooms before the DB could
  object. `Subnet.ips`, `Switch.ports` and `Port.tagged_vlans` gained
  `passive_deletes=True` so Postgres handles their cascades in one statement.
- The `ips_check_in_subnet` trigger now raises with
  `ERRCODE = 'check_violation'` (migration 0020) so a violation maps to a
  clean 409 instead of a 500.
- CSV import: a row with more columns than the header is reported as a row
  error instead of crashing the import; the apply phase now reports **all**
  failing rows in one pass (per-row SAVEPOINT retry on integrity errors)
  instead of stopping at the first; files containing U+FFFD replacement
  characters get an explicit encoding warning; imports are capped at
  `CSV_IMPORT_MAX_ROWS` (default 50000).
- Concurrent link creation on the same port is now rejected at the DB level
  (`links_validate_port_exclusivity` trigger, migration 0022) instead of
  relying on a racy pre-check.
- Topology responses are bounded (500 nodes / 2000 edges) and flag
  `truncated: true` beyond that instead of serialising unbounded inventories.
- AI: LLM snapshot context is capped per entity type (500 rows, with explicit
  truncation notes); provider clients get explicit request timeouts; provider
  rate limits (429 / Anthropic 529) map to a dedicated `AI_RATE_LIMITED` 429
  with a single app-level retry, instead of a generic 5xx; all AI routes use
  the canonical `{"error": {code, message}}` shape and never echo raw
  provider errors (streaming included); the scheduler survives per-schedule
  bookkeeping failures and takes a Postgres advisory lock so multi-replica
  deploys can't double-fire a run; conversation `updated_at` ordering and
  draft double-apply (`SELECT … FOR UPDATE`) corrected; datetime filters on
  audit/export endpoints normalised to UTC; ILIKE search input escaped;
  cables and VRFs lists paginated.
- Frontend: `nf-legend` contrast raised above WCAG AA (3.6:1 → 6.3:1);
  topology link deletion uses the app's `ConfirmDialog` instead of
  `window.confirm`; CIDR/IP form fields validate with the shared
  `parseCidr`/`isValidIpv4` helpers (and on blur) instead of a permissive
  regex; French Settings tab label shortened to "IA"; overlay/tooltip colors
  moved onto the plate design tokens; unknown backend error codes fall back
  to a translated generic message.

### Security
- **API token management is session-only.** Listing, minting and revoking
  tokens with a bearer token (any scope) now returns `403 SESSION_REQUIRED`,
  closing a path where a leaked `read_only` token could mint a `full` one;
  `expires_at` must lie in the future (#233). **Operator-visible:** scripts that
  managed tokens with a token must use a browser session.
- **The SNMP community string is no longer returned by the API.** Switch
  responses expose `has_snmp_community`; on update an absent field keeps the
  value, `null` or `""` clears it and any other string sets it (#233). **Operator-visible:**
  clients reading `snmp_community` must switch to `has_snmp_community`.
- Session fixation: the login callback revokes the session cookie the browser
  already carried; `X-Request-ID` is echoed only if it matches
  `[A-Za-z0-9._-]{1,64}`; the bulk ZIP import enforces its size cap while
  extracting (#233).
- nginx: security headers (CSP, nosniff, ...) are included in every location,
  so static assets no longer lose them; HSTS is only sent by the TLS server;
  the inline theme script moved to `theme-init.js` so `script-src 'self'`
  holds; only hashed `/assets/*` is cached as immutable (#233).
- Dependency advisories (pillow, authlib, pyasn1, urllib3, joserfc, fpdf2,
  cryptography, certifi; vue-i18n, axios and others on the frontend) fixed by
  refreshing the lockfiles (#226).
- Every free-text field in the AI topology snapshot, and the CSV mapping
  prompt's column names and sample cells, is sanitised against prompt
  injection (#235).
- Booting with a placeholder `SESSION_SIGNING_KEY` is refused for any real
  IdP (`github`/`oidc`) regardless of `SESSION_COOKIE_SECURE`; the dev
  compose placeholder key is recognised as such.
- Refuses to boot when `CORS_ORIGINS` contains `*` (the API always runs
  credentialed CORS).
- OAuth flows send PKCE (S256) on both the OIDC and GitHub providers.
- `snmp_community` is redacted from audit-log diffs and outbound webhook
  payloads.
- Prompt-injection sanitisation now covers every free-text field shipped to
  the LLM (names, vendor/model, port labels, device names), not just
  descriptions/notes.
- AI scheduler webhooks can be HMAC-signed (`AI_WEBHOOK_SIGNING_SECRET`,
  `X-Netforge-Signature`).
- Expensive export GETs (CSV/ZIP/PDF) are rate-limited in their own bucket;
  optional audit-log retention via `AUDIT_LOG_RETENTION_DAYS` (default:
  unlimited).
- Compose hardening: `no-new-privileges` on all services, prod image tag
  defaults to a pinned version instead of `latest`, backup script writes
  dumps with `umask 077`, TLS ciphers restricted to the Mozilla
  intermediate list.
