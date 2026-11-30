---
phase: 04-read-only-content
plan: 02
subsystem: api
tags: [content, apiKey, etag, grants, tdd, sheets]

requires:
  - phase: 04-read-only-content
    provides: content tracer routes, config contract, readApp harness
provides:
  - Mount read grants and cache:refresh operator grant validation
  - apiKey content mounts behind requireGrant and private Cache-Control
  - Weak/list If-None-Match and policy-aware cache headers
  - D-01 parseContentAddress grammar and per-sheet JSON responses
affects: [04-03, 04-04, 04-07]

actuals:
  tokens: 92000
  tasks: 3
  commits: 7
plan_head_before: b55125665cb349a038e43c20b678b206d82662dc
plan_head_after: 8838cc92dc336dbd1589acdc48cc40aabbe8229b

tech-stack:
  added: []
  patterns:
    - "cachedJson centralizes ETag, Cache-Control and 304 handling"
    - "parseContentAddress ordered rules for D-01 kinds"

key-files:
  created:
    - test/unit/content-config.test.ts
    - test/unit/content-etag.test.ts
    - test/unit/content-address.test.ts
  modified:
    - src/collections/definition.ts
    - src/content/etag.ts
    - src/content/address.ts
    - src/content/routes.ts
    - test/integration/read.test.ts

key-decisions:
  - "Mount apiKey grants accept only <mount>:read plus operator cache:refresh"
  - "Sheet ETags use representation sheet:<name> distinct from workbook ETags"

patterns-established:
  - "apiKey content plugins use requireGrant onRequest without rate limits"
  - "Sheet responses reuse the workbook cache entry and filter items by exact name"

requirements-completed: [READ-01, READ-09, READ-11]

coverage:
  - id: D1
    description: Config accepts mount read and cache:refresh grants
    requirement: READ-11
    verification:
      - kind: unit
        ref: test/unit/content-config.test.ts
        status: pass
    human_judgment: false
  - id: D2
    description: apiKey mounts enforce exact grants and private caching
    requirement: READ-09
    verification:
      - kind: unit
        ref: test/unit/content-etag.test.ts
        status: pass
      - kind: integration
        ref: test/integration/read.test.ts#apiKey content mounts
        status: pass
    human_judgment: false
  - id: D3
    description: Single workbook sheets are addressable with conditional caching
    requirement: READ-01
    verification:
      - kind: unit
        ref: test/unit/content-address.test.ts
        status: pass
      - kind: integration
        ref: test/integration/read.test.ts#workbook sheets
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-11-29
status: complete
---

# Phase 04 Plan 02: Grants, apiKey mounts, sheets Summary

**Mount read grants, apiKey-gated content routes with full conditional caching, and per-sheet URLs over the D-01 address grammar.**

## TDD Gate Compliance

| Gate | Commit | Evidence |
|------|--------|----------|
| RED Task 1 | 08e9ea8 test(04-02): content config grants | ConfigError on content:read / cache:refresh before GREEN |
| GREEN Task 1 | 0a2dfa0 feat(04-02): mount grants | content-config unit tests pass |
| RED Task 2 | 2ffe6bc test(04-02): etag and apiKey tests | ifNoneMatch and Cache-Control assertions fail pre-implementation |
| GREEN Task 2 | c2304bf feat(04-02): apiKey mounts | etag unit + read integration apiKey cases pass |
| RED Task 3 | f44b69e test(04-02): address and sheet tests | parseContentAddress and sheet HTTP cases fail pre-implementation |
| GREEN Task 3 | 8838cc9 feat(04-02): sheet URLs | address unit + sheet integration pass |

REFACTOR: b8701ae (biome formatting only).

## Deviations from Plan

None — plan executed as written. Full parallel `pnpm test:integration` occasionally flakes in unrelated mirror/collection suites; targeted reruns pass.

## Self-Check: PASSED

- test/unit/content-config.test.ts FOUND
- test/unit/content-etag.test.ts FOUND
- test/unit/content-address.test.ts FOUND
- Commits 08e9ea8, 0a2dfa0, 2ffe6bc, c2304bf, f44b69e, 8838cc9 FOUND on branch