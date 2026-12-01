# 10 — Roadmap

Estimates in half-days (HD) for a part-time developer. Adjust based on actual availability.

## Shipped — phases 0 to 10

The original build plan, now complete. Detail lives in the docs for each area.

- [x] **Phase 0 — Preparation**: repo, folder structure, Entra ID app, Docker
      host, internal DNS.
- [x] **Phase 1 — Backend foundations**: FastAPI app, Pydantic settings, async
      SQLAlchemy, Alembic with the [03-data-model.md](03-data-model.md) schema,
      `/api/health`, backend Dockerfile and dev compose.
- [x] **Phase 2 — Authentication**: OIDC flow, sessions with sliding renewal,
      `require_role`, JIT provisioning + bootstrap admin, rate limiting on
      `/auth/*` (see [06-auth.md](06-auth.md)).
- [x] **Phase 3 — Core resource CRUD**: sites, rooms, VLANs, subnets (GiST
      overlap constraint), IPs, devices, switches (auto-generated ports),
      ports, links, audit log.
- [x] **Phase 4 — Utility endpoints**: global search, next free IP, topology,
      free-IP calculation on the SQL side.
- [x] **Phase 5 — CSV import / export**: dry-run, row-by-row error reports,
      `/api/imports/{entity}` and `/api/exports/{entity}`
      (see [08-import-csv.md](08-import-csv.md)).
- [x] **Phase 6 — Frontend foundations**: Vite + Vue 3 + TypeScript + Tailwind +
      Pinia, generated API types, app shell, router auth guard, UI primitives,
      dark mode, frontend Dockerfile.
- [x] **Phase 7 — CRUD pages**: dashboard, subnets (`IpGrid`), VLANs,
      switches (`PortTable`, rack view), devices, sites & rooms, audit log.
- [x] **Phase 8 — Topology**: Vue Flow + dagre graph, site filter, PNG export
      (see [09-topology.md](09-topology.md)).
- [x] **Phase 9 — Import UI**: dropzone, preview, post-import report.
- [x] **Phase 10 — Polish & hardening**: empty/error states, `GlobalSearch`
      (cmd+k), keyboard shortcuts, accessibility pass, strict CSP, Playwright
      E2E on the critical flows, rate limiting on write endpoints.

## Phase 11 — v1 go-live (2 HD)

Code-side prep done in this repo (Phase 11 PR):
- [x] [07-deployment.md](07-deployment.md) checklist rewritten and grouped by area;
      env vars aligned with what the code actually reads.
- [x] `scripts/backup.sh` + `scripts/restore.sh` shipped and documented.
- [x] [docs/12-user-guide.md](12-user-guide.md) — half-page end-user guide.
- [x] Logo unified: site icon (`BrandMark.vue`), favicon and README banner
      now share the same hexagon + 4-node mark.

Host-side, done at install time (out of repo):
- [ ] TLS certificate issued and mounted.
- [ ] Backup cron entry installed and the first restore drill executed.
- [ ] Zabbix template imported and alerts on `/api/health`.
- [ ] First real CSV import of the existing subnets + VLANs + switches.
- [ ] [docs/12-user-guide.md](12-user-guide.md) shared with the team.

## Estimated v1 total

**~38 to 54 half-days**, i.e. **4 to 7 weeks** part-time. Adjust based on actual availability.

## Phase 12 — AI (shipped 2026-05)

A provider-agnostic AI surface — Anthropic Claude, OpenAI, Google Gemini.
All features are admin-only, rate-limited per-user, and gated by
`AI_ENABLED` (off by default for fresh installs). Privacy-sensitive
deployments can disable individual features via `AI_DRAFTS_ENABLED` and
`AI_SCHEDULER_ENABLED`.

- [x] **Suggest links** — scan that proposes missing port-to-port
      topology links from port labels / notes / VLAN profiles. Workflow:
      accept / reject each suggestion.
- [x] **Infra advisor** — full-snapshot review surfacing SPOF / capacity /
      security / segmentation / naming / redundancy / other findings,
      each with a concrete recommendation. Cached run, re-run on demand.
- [x] **Ask AI** — multi-turn natural-language Q&A on the live inventory,
      SSE-streamed reply rendered as Markdown with clickable entity chips.
- [x] **Integrity checks** — zero-LLM deterministic detectors (duplicate
      MACs, orphan IPs, switches without ports, …), shown alongside the
      advisor findings.
- [x] **CSV mapping assistant** — paste foreign headers + sample rows;
      the model proposes the canonical NetForge column mapping with
      confidence scores, and auto-rewrites the CSV header row for
      one-click import.
- [x] **Scheduled runs + webhook** — opt-in periodic advisor /
      suggest-links scan; advisor schedule can fire a Slack / Mattermost /
      Teams webhook on **new** findings above a chosen severity.
- [x] **NL-to-action drafts** — free-text request →
      LLM-drafted CRUD payload (create site / room / VLAN / subnet) that
      an admin reviews and explicitly applies. Never auto-applied.
- [x] **AI Usage dashboard** — per-day / per-feature / per-provider
      token + USD cost estimate from public list prices, with sparkline
      and breakdowns.
- [x] **PDF export** of the advisor report.
- [x] **Localisation** — AI responses + integrity check titles /
      descriptions / recommendations follow the operator's UI language
      (EN + FR shipped).
- [x] Performance & UX: per-user rate limiter, prompt-injection
      sanitisation of free-text fields, topology snapshot cache,
      Anthropic prompt caching on system + large user blocks, SDK client
      reuse across requests, axios 120s timeout on AI endpoints, full
      rollback on partial draft-apply failure.

## Phase 13+ — v2

In order of perceived value, no dates:

1. **Aruba SNMP polling**: a cron that reads `BRIDGE-MIB`, `IF-MIB`, `LLDP-MIB` tables and pre-fills `port.connected_device`, discovers LLDP links automatically. Requires a dedicated Python worker (additional `netforge-poller` container).
2. **Zabbix sync**: read the Zabbix API (hosts, interfaces) → auto-enrichment of `devices`.
3. **Alerts (non-AI)**: subnet > 90% full, port down, link dropping → configurable webhook (Slack, Telegram, Mattermost, email, etc.). The AI advisor + scheduler webhook shipped in Phase 12 covers the *insight*-driven case; this addition is for deterministic Zabbix-style thresholds.
4. **Extended inventory** (partly shipped): `serial` and `warranty_expires_at` already exist on devices and switches. Still open: contract and purchase records.
5. ~~**API token** for external integrations~~ — **shipped**: scoped personal access tokens (`full` / `read_only`), managed from a browser session; see [06-auth.md](06-auth.md#personal-access-tokens-api).

### v2 backlog — out of scope for now

Features rather than fixes, deliberately left out of the repo cleanup:

- SNMP poller, Zabbix sync, non-AI threshold alerts (items 1-3 above).
- Extended inventory: contract and purchase records (item 4).
- User / role management API (no API changes a user's role today).
- Global search over subnets and VRFs.
- Session-cache eviction on role change (no API changes roles yet).
- Viewer access to `GET /api/exports/{entity}` (viewers already read the same data through the API).
- Anthropic `temperature` on newer models (unverified).

## Risks & mitigations

| Risk | Mitigation |
|--------|-----------|
| Part-time dev, project drags on | Split into phases that are independently shippable. Phases 1-5 are already useful even without a frontend (curl/postman). |
| Entra ID complex to configure | Detailed doc here. As a last resort, fall back to local admin auth for dev / evaluation. |
| Advanced PostgreSQL constraints (GiST, triggers) unfamiliar | Dedicated migration, pytest tests on every constraint. |
| Heavy initial manual data entry | CSV import is designed to minimize this cost. Existing Excel exports → CSV → bulk import. |
| Scope creep (urge to add SNMP in v1) | Document it cleanly in v2, hold the line. |
