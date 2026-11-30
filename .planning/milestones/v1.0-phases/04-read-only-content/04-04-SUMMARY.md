---
phase: 04-read-only-content
plan: 04
subsystem: api
tags: [content, cache, single-flight, stale-if-error, tdd]

requires:
  - phase: 04-01
    provides: ContentService, cache store, etag helpers
  - phase: 04-02
    provides: parseContentAddress sheet paths
provides:
  - SingleFlight in-process refresh coalescing per cache key
  - ContentService stale-if-error (D-15) and force refresh option
  - POST /cache/refresh with cache:refresh grant
affects: [04-05, 04-06, 04-07, operations]

actuals:
  tokens: 92000
  tasks: 2
  commits: 5

tech-stack:
  added: []
  patterns:
    - "SingleFlight promise map keyed by cacheId"
    - "Operator refresh route at app root with requireGrant"

key-files:
  created:
    - src/content/single-flight.ts
    - src/content/refresh-routes.ts
    - src/content/problem.ts
    - src/content/unreachable.ts
    - test/unit/single-flight.test.ts
    - test/integration/content-cache.test.ts
    - test/integration/read-refresh.test.ts
    - test/helpers/content-cache-harness.ts
  modified:
    - src/content/service.ts
    - src/content/routes.ts
    - src/app.ts

key-decisions:
  - "In-process SingleFlight per API instance (D-22); MirrorLease noted in shortcut comment"
  - "Stale serving only on driveState unavailable and StorageError unavailable, never on 429"
  - "force: true skips TTL and stale shortcuts; operator route never returns stale on outage"

patterns-established:
  - "ContentError mapped through sendContentProblem for HTTP routes"

requirements-completed: [READ-06, READ-07, READ-08, READ-11]

coverage:
  - id: D1
    description: "Single-flight refresh and stale-if-error on expired entries"
    requirement: READ-07
    verification:
      - kind: unit
        ref: "test/unit/single-flight.test.ts"
        status: pass
      - kind: integration
        ref: "test/integration/content-cache.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "POST /cache/refresh operator force refresh"
    requirement: READ-11
    verification:
      - kind: integration
        ref: "test/integration/read-refresh.test.ts"
        status: pass
    human_judgment: false

duration: 45min
completed: 2026-11-29
status: complete
plan_head_before: dd0c8ef871e80f0e81753018efec0d16b7bdc641
plan_head_after: 70d46978e2d701bcae61fe31ff701d02325c2bf7
commits: 5
---

# Phase 4 Plan 04: Cache refresh semantics Summary

**In-process single-flight cache refresh with D-15 stale-if-error and grant-gated POST /cache/refresh for operators.**

## Performance

- **Duration:** ~45 min
- **Tasks:** 2/2
- **Commits:** 5 (2 RED, 2 GREEN, 1 refactor)

## TDD Gate Compliance

| Cycle | Task | Evidence |
|-------|------|----------|
| RED | Task 1 | test/unit/single-flight.test.ts + content-cache integration failures before feat |
| GREEN | Task 1 | SingleFlight + ContentService refresh |
| RED | Task 2 | read-refresh.test.ts + force-unavailable cases |
| GREEN | Task 2 | refresh-routes + registerCacheRoutes |

## Accomplishments

- Expired entries refresh once per key per process under concurrency; waiters share one Drive stat/read.
- Stale payloads served only while Drive is unreachable (health or StorageError unavailable); 429 and parse failures are not masked.
- Operators with `cache:refresh` can force workbook/sheet re-parse via `POST /cache/refresh`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Mount-root mkdir in cache harness**
- **Found during:** Task 1 tests
- **Issue:** MemoryAdapter paths include mount root segment; writes failed without creating mount dir.
- **Fix:** Seed harness mkdir on mount root before writes.
- **Files modified:** test/helpers/content-cache-harness.ts
- **Commit:** 556fbef

**2. [Rule 2 - Missing critical] Instrumented stat hold ordering**
- **Found during:** Task 1 concurrent stale test
- **Issue:** statReject threw before hold gate, defeating single-flight coalescing under errors.
- **Fix:** Await hold gate before applying statReject.
- **Files modified:** test/helpers/content-cache-harness.ts
- **Commit:** 556fbef

## Self-Check: PASSED

- FOUND: src/content/single-flight.ts
- FOUND: src/content/refresh-routes.ts
- FOUND: test/integration/read-refresh.test.ts
- FOUND: .planning/phases/04-read-only-content/04-04-SUMMARY.md
- FOUND: a76fdc4
- FOUND: 556fbef
- FOUND: 553f34a
- FOUND: 369c937
- FOUND: 70d4697