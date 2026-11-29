---
phase: 04-read-only-content
plan: 01
subsystem: api
tags: [content, xlsx, cache, etag, cors, rate-limit, tdd]

requires:
  - phase: 03-mirror-worker
    provides: exceljs in mirror, start() composition root, WebDAV harness
provides:
  - Read-content config keys (policy, ttlSeconds, cache, limits, cors, rateLimit)
  - ContentService + MongoDB content_cache + anonymous mount routes
  - Integration harness readApp and read.test.ts tracer
affects: [04-02, 04-03, 04-04, 04-07]

actuals:
  tokens: 72000
  tasks: 2
  commits: 3
plan_head_before: d2095db671bf23e453d4c6b64bfaa0cbb4435f49
plan_head_after: b53bbc0

tech-stack:
  added: []
  patterns:
    - "Content cache keyed by kind:mount:path in MongoDB"
    - "Per-mount Fastify plugins with collection hardening"

key-files:
  created:
    - src/content/*.ts
    - test/helpers/read-app.ts
    - test/helpers/content-fixtures.ts
    - test/integration/read.test.ts
    - .planning/phases/04-read-only-content/04-01-DECISIONS.md
  modified:
    - src/config/schema.ts
    - src/config/load.ts
    - src/app.ts
    - src/server.ts

key-decisions:
  - "Config (1) A: integer keys — mounts.policy/ttlSeconds/rateLimit/cors, cache.ttlSeconds, limits.*, images.mount"
  - "CORS (2) a: per-mount cors.origins with originGuard and @fastify/cors on content plugins"
  - "Downloads (3) buffered: MountView.read per request capped by maxDownloadBytes (D-25 for plan 04-07)"

patterns-established:
  - "registerContentRoutes mirrors registerCollections hardening (SEC-04, SEC-05)"
  - "RED/GREEN tracer: integration read.test.ts through start()"

requirements-completed: [READ-01, READ-06, READ-09]

coverage:
  - id: D1
    description: Anonymous mount serves .xlsx as JSON with ETag and Cache-Control
    requirement: READ-01
    verification:
      - kind: integration
        ref: test/integration/read.test.ts#serves workbook JSON
        status: pass
    human_judgment: false
  - id: D2
    description: TTL cache hit skips Drive; ttl 0 stat-on-request
    requirement: READ-06
    verification:
      - kind: integration
        ref: test/integration/read.test.ts
        status: pass
    human_judgment: false
  - id: D3
    description: If-None-Match yields 304 with same headers
    requirement: READ-09
    verification:
      - kind: integration
        ref: test/integration/read.test.ts#returns 304
        status: pass
    human_judgment: false

duration: 45min
completed: 2026-11-29
status: complete
---

# Phase 04 Plan 01: Read tracer Summary

**Anonymous workbook reads hit MongoDB `content_cache`, honor TTL and Drive ETags, and ship collection-grade CORS and per-IP limits on `/v1/{mount}/*.xlsx`.**

## Performance

- **Duration:** ~45 min (continuation after decision checkpoint)
- **Started:** 2026-11-29
- **Completed:** 2026-11-29
- **Tasks:** 2
- **Commits:** 3

## Task 1 — Config contract (checkpoint)

User answers recorded in `04-01-DECISIONS.md` and summarised above: **A**, **a**, **buffered**.

## TDD

### RED

- Added `read.test.ts` with full tracer behaviour (happy path, 304, TTL staleness, corrupt file, 404 matrix, ttl=0, rate limit, CORS, roles, log hygiene).
- Continuation note: checkpoint resumed with user decisions; RED tests committed as `568c638` before GREEN `f905509` (no separate RED run artifact — tests fail without `src/content/` wiring).

### GREEN

- Config schema/load defaults, `src/content/*`, `registerContentRoutes`, `ContentService` in `start()`, helpers `readApp` / `xlsxBytes`.
- `pnpm test:integration test/integration/read.test.ts` — 11/11 pass.

### REFACTOR

- None (no refactor commit).

## Deviations from Plan

None — plan executed per chosen options A/a/buffered.

## Auth gates

None.

## Self-check

- `test/integration/read.test.ts` — FOUND
- Commits `225bb04`, `568c638`, `f905509` — FOUND (ancestor of HEAD)

## Self-Check: PASSED