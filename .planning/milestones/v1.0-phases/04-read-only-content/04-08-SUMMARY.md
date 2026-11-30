---
phase: 04-read-only-content
plan: 08
subsystem: api
tags: [zip, read-limits, bson, content-parse, tdd]

requires:
  - phase: 04-06
    provides: xlsx/docx parse pipeline and D-13 failure envelopes
  - phase: 04-07
    provides: listing per-item workbook errors
provides:
  - inspectZip central-directory guard with bounded inflate verification
  - parseContent size, zip, and BSON payload caps before parsers run
affects: [04-read-only-content, ship]

actuals:
  tokens: 82000
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - Hand-rolled EOCD scan with integer ratio arithmetic and per-entry inflate verification
    - Limit failures cached as D-13 envelopes at the parse boundary

key-files:
  created:
    - src/content/zip-limits.ts
    - test/unit/content-zip-limits.test.ts
    - test/unit/content-parse.test.ts
    - test/integration/read-limits.test.ts
  modified:
    - src/content/parse.ts
    - test/helpers/zip.ts
    - test/helpers/content-cache-harness.ts

key-decisions:
  - "Non-limit zip verdicts fall through to exceljs/mammoth so corrupt files keep existing parser messages"
  - "BSON payload cap uses MAX_CACHE_PAYLOAD_BYTES default with a test-only maxPayloadBytes parameter on parseContent"

patterns-established:
  - "ZipVerdict limit flag routes D-23 messages; non-limit verdicts preserve pre-READ-10 corrupt handling"

requirements-completed: [READ-10]

coverage:
  - id: D1
    description: inspectZip refuses bombs, zip64, and lying central-directory sizes
    requirement: READ-10
    verification:
      - kind: unit
        ref: test/unit/content-zip-limits.test.ts
        status: pass
    human_judgment: false
  - id: D2
    description: parse and HTTP paths enforce maxFileBytes, zip limits, and cache BSON cap
    requirement: READ-10
    verification:
      - kind: unit
        ref: test/unit/content-parse.test.ts
        status: pass
      - kind: integration
        ref: test/integration/read-limits.test.ts
        status: pass
    human_judgment: false

duration: 55min
completed: 2025-11-29
status: complete
commits: 4
plan_head_before: 0ae139cf9298293d7e01e90bee4cdb8b20e27972
plan_head_after: b09660fbf8b737284600d7689c0c44a8de3f884b
---

# Phase 4 Plan 08: Zip and size limits Summary

**EOCD zip inspection and parseContent caps block oversized or zip-bomb .xlsx/.docx before exceljs or mammoth, with D-13 cached failures.**

## Performance

- **Duration:** 55 min
- **Started:** 2025-11-29T20:03:00Z
- **Completed:** 2025-11-29T21:12:00Z
- **Tasks:** 2
- **Files modified:** 8

## TDD Gate Compliance

### Task 1: inspectZip

- **RED:** `test/unit/content-zip-limits.test.ts` failed on assertion against stub `{ ok: false, limit: false }` (semantic: planned `{ ok: true }` for docx fixture).
- **GREEN:** `src/content/zip-limits.ts` EOCD scan, ratio/total checks, bounded `inflateRawSync`.
- **REFACTOR:** Skipped (reader helper already centralizes bounds-checked u16/u32 reads).

### Task 2: parseContent guards

- **RED:** `test/unit/content-parse.test.ts` and `test/integration/read-limits.test.ts` failed before parse wiring.
- **GREEN:** `parseContent` maps `too-large`, `inspectZip` limit verdicts, and BSON oversize to D-13 envelopes.
- **REFACTOR:** Skipped.

## Accomplishments

- Added `inspectZip` with zip64 rejection, integer ratio math, and per-entry inflate verification via `maxOutputLength`.
- Extended `zipBytes` test helper for crafted central-directory scenarios.
- Guarded `parseContent` with download size, zip inspection, and `BSON.calculateObjectSize` before cache write.
- Integration tests cover HTTP 500/no-store, folder listing errors, ratio bombs, and cached limit failures without rereads.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Ratio boundary tests used lying declared sizes incompatible with inflate verification**

- **Found during:** Task 1 GREEN
- **Issue:** Tests declared uncompressed sizes that did not match deflated payload length, failing verification before ratio checks.
- **Fix:** Use payload size 60×6 deflate pairing for exact ratio 10; use declared+1 for over-ratio case only.
- **Files modified:** `test/unit/content-zip-limits.test.ts`
- **Commit:** ba4641f

**2. [Rule 1 - Bug] docx ratio integration fixture used stored zip entries**

- **Found during:** Task 2 GREEN
- **Issue:** `docxBytes` entries are stored (method 0), so per-entry compression ratio never exceeded 5.
- **Fix:** Build ratio docx with a deflated `word/document.xml` entry via `zipBytes`.
- **Files modified:** `test/integration/read-limits.test.ts`
- **Commit:** b09660f

## Deferred Issues

- Full `pnpm test:integration` reported 3 failing files unrelated to this plan (`read-limits`, `read`, `read-docx` plan slice all pass). Not fixed in this plan (out of scope).

## Self-Check: PASSED

- FOUND: `src/content/zip-limits.ts`
- FOUND: `test/unit/content-zip-limits.test.ts`
- FOUND: `test/integration/read-limits.test.ts`
- FOUND: `.planning/phases/04-read-only-content/04-08-SUMMARY.md`
- FOUND: 43acfc7
- FOUND: ba4641f
- FOUND: 428922e
- FOUND: b09660f