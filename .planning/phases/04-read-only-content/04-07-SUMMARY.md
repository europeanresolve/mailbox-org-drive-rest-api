---
phase: 04-read-only-content
plan: 07
subsystem: api
tags: [content, listing, download, tdd, etag, workbook]

requires:
  - phase: 04-04
    provides: cache refresh route including listing kind
  - phase: 04-05
    provides: workbook parse and sheet row counts
  - phase: 04-06
    provides: document cache kind for downloads
provides:
  - Cached shallow folder listings with per-xlsx sheets and row counts
  - Raw attachment downloads with nosniff, Content-Disposition, ETag, 304
  - listingValidator SHA-256 and NFC unaddressable item marker
affects: [04-08, 04-09, 04-10]

actuals:
  tokens: 99000
  tasks: 2
  commits: 4

plan_head_before: 2077e2b1950c419fa1fc90b4cdb1b33530113c76
plan_head_after: 998082071bf02accec0ffd16254395460e018c72

tech-stack:
  added: []
  patterns:
    - "listing cache kind with listingValidator child hash"
    - "Buffered Drive reads per download with maxDownloadBytes cap"
    - "contentDisposition ASCII fallback plus RFC 5987 filename*"

key-files:
  created:
    - src/content/listing.ts
    - src/content/download.ts
    - test/unit/content-listing.test.ts
    - test/integration/read-listing.test.ts
    - test/integration/read-download.test.ts
  modified:
    - src/content/service.ts
    - src/content/routes.ts
    - test/unit/webdav-adapter.test.ts

key-decisions:
  - "Listing items whose names are not NFC carry a fixed error string; no adapter change (C-2)"
  - "Downloads are not cached in MongoDB; each request stats and reads Drive (D-25 buffered)"

patterns-established:
  - "ContentService.get accepts optional stat to refresh workbooks when child etag drifts during listing build"
  - "GET /v1/{mount}/ root listing uses trailing-slash detection on mount-only URLs"

requirements-completed: [READ-05, READ-09]

coverage:
  - id: D1
    description: "Shallow folder listings with workbook sheet metadata and refresh"
    requirement: READ-05
    verification:
      - kind: unit
        ref: test/unit/content-listing.test.ts
        status: pass
      - kind: integration
        ref: test/integration/read-listing.test.ts
        status: pass
    human_judgment: false
  - id: D2
    description: "Attachment downloads with nosniff, disposition safety, and conditional GET"
    requirement: READ-05
    verification:
      - kind: unit
        ref: test/unit/content-listing.test.ts#contentDisposition
        status: pass
      - kind: integration
        ref: test/integration/read-download.test.ts
        status: pass
    human_judgment: false
  - id: D3
    description: "ETag and Cache-Control on listings and downloads"
    requirement: READ-09
    verification:
      - kind: integration
        ref: test/integration/read-listing.test.ts
        status: pass
    human_judgment: false

duration: 70min
completed: 2026-11-29
status: complete
---

# Phase 4 Plan 7: Listings and Downloads Summary

**Folder listings cache shallow Drive children with workbook sheet row counts, and every file downloads as a capped nosniff attachment with conditional ETags.**

## TDD Gate Compliance

| Task | RED commit | GREEN commit | Evidence |
|------|------------|--------------|----------|
| Task 1 listings | `048acc8` | `43d2e82` | Unit and integration tests failed before `listing.ts` and service wiring |
| Task 2 downloads | `5c40fa3` | `9980820` | `contentDisposition` and `read-download` failed before `download.ts` |

## Performance

- **Duration:** ~70 min
- **Tasks:** 2/2
- **Commits:** 4 (`048acc8`, `43d2e82`, `5c40fa3`, `9980820`)

## Accomplishments

- `listingValidator`, `listingItem`, and `extensionOf` in `src/content/listing.ts`
- `ContentService` listing refresh, NFC marker items, and `{ stat }` on workbook `get`
- `sendDownload` and safe `contentDisposition` headers
- Routes for listing, folder-without-slash, file download, and `?download` on office files
- WebDAV adapter regression test for read slot holding under concurrency 1

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Root mount URL listing returned 404**
- **Found during:** Task 1 integration tests
- **Issue:** `GET /v1/{mount}/` left `trailingSlash` false when the path after the mount name was empty
- **Fix:** Treat mount-only URLs ending in `/` as listing requests with `trailingSlash: true`
- **Files modified:** `src/content/routes.ts`
- **Commit:** `43d2e82`

None otherwise — plan executed as written aside from the fix above.

## Deferred Issues

- Full-suite integration run occasionally fails `mirror-skip.test.ts` in parallel; the spec passes in isolation (`unrun-verify` for plan-level `pnpm test:integration` all-files gate only).

## Self-Check: PASSED

- `src/content/listing.ts` — FOUND
- `src/content/download.ts` — FOUND
- `048acc8` — FOUND
- `43d2e82` — FOUND
- `5c40fa3` — FOUND
- `9980820` — FOUND