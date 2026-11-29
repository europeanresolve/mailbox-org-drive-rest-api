---
phase: 04-read-only-content
plan: 09
subsystem: api
tags: [docx-images, webdav, etag, cache, tdd, mammoth]

requires:
  - phase: 04-03
    provides: content routes, etag helpers, cache service
  - phase: 04-07
    provides: document listing and refresh patterns
  - phase: 04-08
    provides: bounded parse pipeline
provides:
  - createImageSink with hash skip, stale file deletion, and incomplete flag
  - Document images written to <images mount>/<doc mount>/<path>.images/
  - GET /v1/<mount>/<doc>/images/<n>.<ext> authorised by the document mount policy
affects: [04-read-only-content, ship]

actuals:
  tokens: 95000
  tasks: 2
  commits: 2
plan_head_before: 21836f3d82322f43766a7cb38f7aa8a1b2aada6f
plan_head_after: b17795ae4600f6dd9f7e0bc76a35891fe8b73e11

tech-stack:
  added: []
  patterns:
    - Image extraction inside mammoth convertImage with allowed MIME allow-list
    - Cache entries track images[] and incomplete for Drive-side write failures

key-files:
  created:
    - src/content/images.ts
    - test/unit/content-images.test.ts
    - test/integration/read-images.test.ts
  modified:
    - src/content/docx-read.ts
    - src/content/parse.ts
    - src/content/service.ts
    - src/content/cache-store.ts
    - src/content/routes.ts
    - src/server.ts
    - test/helpers/zip.ts

key-decisions:
  - "Image URLs stay under the document mount path; the images mount stores bytes only (D-18, D-19)"
  - "Incomplete document entries bypass etag short-circuit so a later GET can retry without a Drive content change (D-20, D-22)"

patterns-established:
  - "createImageSink lists the folder once, skips writes on matching SHA-256, and deletes stale files on finish"

requirements-completed: [READ-04, READ-09]

coverage:
  - id: D1
    description: Embedded docx images land in the images mount with hash skip and stale deletion
    requirement: READ-04
    verification:
      - kind: unit
        ref: test/unit/content-images.test.ts
        status: pass
      - kind: integration
        ref: test/integration/read-images.test.ts
        status: pass
    human_judgment: false
  - id: D2
    description: Image URLs use document policy with ETag, Cache-Control, and 304 without re-reading bytes
    requirement: READ-09
    verification:
      - kind: integration
        ref: test/integration/read-images.test.ts
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-11-29
status: complete
---

# Phase 04 Plan 09: Document Images Summary

**Docx images extract to a staff-visible Drive folder, link in Markdown, and serve under the document mount policy with content-hash ETags.**

## Performance

- **Duration:** ~25 min
- **Started:** 2026-11-29T20:12:00Z
- **Tasks:** 2
- **Commits:** 2

## Accomplishments

- `createImageSink` writes png/jpeg/gif/webp/bmp only, skips unchanged hashes, deletes stale files, and surfaces `incomplete` when storage I/O fails.
- `ContentService` wires the configured images mount through document refresh; cache entries store `images` metadata (not bytes).
- Image routes validate against the current document cache record, honour `If-None-Match` before WebDAV reads, and set `nosniff` on responses.

## TDD Gate Compliance

| Task | RED (test) | GREEN (feat) | REFACTOR |
|------|------------|--------------|----------|
| Task 1: Extract document images | b51679e | b17795a | — |
| Task 2: Serve extracted images | b51679e | b17795a | — |

## Deviations from Plan

None — plan executed as written.

## Self-Check: PASSED

- FOUND: src/content/images.ts
- FOUND: test/unit/content-images.test.ts
- FOUND: test/integration/read-images.test.ts
- FOUND: b51679e
- FOUND: b17795a