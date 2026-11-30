---
phase: 04-read-only-content
verified: 2026-11-30T13:30:00Z
status: passed
score: 5/5 must-haves verified
covered_files: [".planning/phases/04-read-only-content/04-01-PLAN.md", ".planning/phases/04-read-only-content/04-01-SUMMARY.md", ".planning/phases/04-read-only-content/04-02-PLAN.md", ".planning/phases/04-read-only-content/04-02-SUMMARY.md", ".planning/phases/04-read-only-content/04-03-PLAN.md", ".planning/phases/04-read-only-content/04-03-SUMMARY.md", ".planning/phases/04-read-only-content/04-04-PLAN.md", ".planning/phases/04-read-only-content/04-04-SUMMARY.md", ".planning/phases/04-read-only-content/04-05-PLAN.md", ".planning/phases/04-read-only-content/04-05-SUMMARY.md", ".planning/phases/04-read-only-content/04-06-PLAN.md", ".planning/phases/04-read-only-content/04-06-SUMMARY.md", ".planning/phases/04-read-only-content/04-07-PLAN.md", ".planning/phases/04-read-only-content/04-07-SUMMARY.md", ".planning/phases/04-read-only-content/04-08-PLAN.md", ".planning/phases/04-read-only-content/04-08-SUMMARY.md", ".planning/phases/04-read-only-content/04-09-PLAN.md", ".planning/phases/04-read-only-content/04-09-SUMMARY.md", ".planning/phases/04-read-only-content/04-10-PLAN.md", ".planning/phases/04-read-only-content/04-10-SUMMARY.md", "src/content/address.ts", "src/content/array-join.ts", "src/content/cache-store.ts", "src/content/docx-read.ts", "src/content/download.ts", "src/content/etag.ts", "src/content/headers.ts", "src/content/images.ts", "src/content/listing.ts", "src/content/parse.ts", "src/content/problem.ts", "src/content/refresh-routes.ts", "src/content/routes.ts", "src/content/service.ts", "src/content/single-flight.ts", "src/content/unreachable.ts", "src/content/xlsx-read.ts", "src/content/zip-limits.ts", "test/helpers/mirror.ts", "test/helpers/read-app.ts", "test/integration/content-cache.test.ts", "test/integration/read-canary.test.ts", "test/integration/read-docx.test.ts", "test/integration/read-download.test.ts", "test/integration/read-images.test.ts", "test/integration/read-limits.test.ts", "test/integration/read-listing.test.ts", "test/integration/read-mirror.test.ts", "test/integration/read-refresh.test.ts", "test/integration/read.test.ts", "test/integration/ready.test.ts", "test/unit/content-address.test.ts", "test/unit/content-array-join.test.ts", "test/unit/content-config.test.ts", "test/unit/content-docx.test.ts", "test/unit/content-etag.test.ts", "test/unit/content-headers.test.ts", "test/unit/content-images.test.ts", "test/unit/content-listing.test.ts", "test/unit/content-parse.test.ts", "test/unit/content-xlsx.test.ts", "test/unit/content-zip-limits.test.ts", "test/unit/single-flight.test.ts", "vitest.config.ts"]
covered_digest: "v4:sha256:dfcbbcbe568283aba3d3b7480be84d4e51f31ea4ee589d8d4eb0cbf79a28f160"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: passed
  previous_score: 5/5
  gaps_closed: []
  gaps_remaining: []
  regressions: []
---

# Phase 4: Read-only Content Verification Report

**Phase Goal:** API consumers read Drive-edited spreadsheets, Word documents and files as fast, cached JSON and Markdown, while staff keep working in Drive.
**Verified:** 2026-11-30T13:30:00Z
**Status:** passed
**Re-verification:** Yes. The previous report went stale because `test/integration/read-mirror.test.ts` (and `vitest.config.ts`) changed in `bbcd569` after it ran. All truths were re-checked against HEAD `bbcd569`; no regressions.

**MVP note:** ROADMAP marks `mode: mvp`, but the goal string is not in canonical user-story form. The ROADMAP success criteria 1-5 are used as the contract.

## What changed since the previous verification

`bbcd569` touched only test infrastructure: it removed vitest 5 pool options that no longer exist (`minWorkers`, `poolOptions`; `fileParallelism: false` plus `maxWorkers: 1` remains) and made `read-mirror.test.ts` `beforeAll` wait until the mirror workbook holds the header plus both records (`readRows(file, "contact").rows.length >= 3`). No `src/` file changed. `readRows` and `waitUntil` exist in `test/helpers/mirror.ts` and are correctly typed. The wait closes a real race: a debounced first upload holding one record could otherwise be cached by the sheet read.

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria)

| # | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | `.xlsx` read as JSON rows with header-derived fields; every sheet and column exposed, hidden included | VERIFIED | `src/content/xlsx-read.ts`, `headers.ts`, `array-join.ts`; unit `content-xlsx.test.ts` ("includes hidden sheets and columns"), 560/560 unit pass at HEAD; HTTP round trip in `read.test.ts` and `read-mirror.test.ts` (CI integration job green at HEAD) |
| 2 | `.docx` read as sanitised Markdown (no `javascript:` etc.); images extracted to the assets mount else dropped | VERIFIED | `docx-read.ts` (`ALLOWED_SCHEMES = http, https, mailto, tel`; control-char/whitespace stripping before scheme check); `images.ts`, `service.ts` (`createImageSink` only when `#images` is configured); unit `content-docx.test.ts`, `content-images.test.ts`; integration `read-docx.test.ts`, `read-images.test.ts` |
| 3 | Shallow folder list and downloads as attachments with `nosniff` | VERIFIED | `listing.ts`, `service.ts#refreshListing` (`view.list(path)`, shallow); `download.ts` L34 `content-disposition: attachment` and L123 `x-content-type-options: nosniff`; unit `content-listing.test.ts`; integration `read-listing.test.ts`, `read-download.test.ts` |
| 4 | Mongo cache with TTL, single-flight, `ETag`/`Cache-Control`/`304`, stale-if-error only when Drive is down, parse failures reported at once | VERIFIED | `service.ts#get` (TTL check, `#refreshFlight.run`, stale served only when `driveState()==="unavailable"` or `storageUnreachableForStale`); parse failure is persisted as `failed` payload and overwrites the older good entry (not served stale); `routes.ts` L69-74 (`etag`, `cache-control`, `ifNoneMatch` then 304); unit `single-flight.test.ts`, `content-etag.test.ts`; integration `content-cache.test.ts` |
| 5 | Over-limit `.xlsx`/`.docx` rejected before parse; Operator can force a cache refresh | VERIFIED | `parse.ts` reads with `maxFileBytes` cap, then `inspectZip` (`zip-limits.ts` L188-197: `maxUncompressedBytes`, `maxCompressionRatio`) before any parser runs; `refresh-routes.ts` `POST /cache/refresh` gated by `requireGrant(keyStore, "cache", "refresh")`, `force: true`; registered in `app.ts` L69; unit `content-zip-limits.test.ts`; integration `read-limits.test.ts`, `read-refresh.test.ts` |

**Score:** 5/5 truths verified (0 present, behavior-unverified)

### Integration evidence (Docker daemon not used locally)

Local Docker was not used for this run. The integration slice that exercises truths 1-5 over HTTP, MongoDB and WebDAV was instead confirmed by CI on the exact commit under verification:

- GitHub Actions run 46382439315 (`https://github.com/europeanresolve/mailbox-org-drive-rest-api/actions/runs/46382439315`), `headSha` = `bbcd569ac84e54ecf57c245bc81140952dad0c1d` = local HEAD = `origin/main`. Conclusion `success`; jobs `check`, `integration` and `image` all `success`.
- The `integration` job runs `docker compose up -d --wait` then `pnpm test:integration`; its log shows `Test Files 31 passed (31)`.
- Working tree has no tracked modifications (only three untracked TDD evidence files), so CI tested the code verified here.

### Required Artifacts

27/27 plan `must_haves.artifacts` pass (`verify.artifacts` per plan: 8, 3, 2, 2, 3, 3, 2, 1, 1, 2). All are substantive (`src/content/*.ts`, 2,519 lines in total) and wired.

### Key Link Verification

26/26 plan `must_haves.key_links` verified (`verify.key-links` per plan: 5, 3, 2, 3, 3, 3, 2, 1, 3, 1). Spot-confirmed by grep: `app.ts` -> `registerContentRoutes` and `registerCacheRoutes`; `server.ts` -> `new ContentService`; `service.ts` -> `parseContent`, `SingleFlight`, `createImageSink`.

### Data-Flow Trace (Level 4)

| Artifact | Data variable | Source | Status |
| -------- | ------------- | ------ | ------ |
| Workbook JSON | sheet rows | `view.read` -> `parseContent` -> exceljs -> Mongo `content_cache` keyed on ETag | FLOWING |
| Markdown JSON | `markdown` | `view.read` -> mammoth -> turndown | FLOWING |
| Listing items | `items[]` | `view.list` (PROPFIND) plus cached workbook row counts | FLOWING |
| Download body | stream | Drive read (not Mongo-cached, by design D-25) | FLOWING |
| Extracted images | image bytes | written via `ImageSink` to the images mount, served under the document URL | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Unit suite | `pnpm exec vitest run --project unit` | 41 files, 560/560 pass | PASS |
| Typecheck | `pnpm exec tsc --noEmit` | exit 0 | PASS |
| Lint/format | `pnpm exec biome ci .` | exit 0, 157 files | PASS |
| Integration suite | CI `pnpm test:integration` at `bbcd569` | 31 files pass | PASS (CI) |

### Probe Execution

No `scripts/*/tests/probe-*.sh` declared for Phase 4: N/A.

### Requirements Coverage

Requirement IDs declared across the 10 PLAN frontmatters: READ-01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11 (all 11). These match the ROADMAP Phase 4 requirement list and the REQUIREMENTS.md traceability table (all `Phase 4 | Complete`). No orphaned IDs.

| Requirement | Source Plans | Status | Evidence |
| ----------- | ------------ | ------ | -------- |
| READ-01 | 04-01, 04-02, 04-05 | SATISFIED | `xlsx-read.ts`, `read.test.ts` |
| READ-02 | 04-05, 04-10 | SATISFIED | hidden sheets/columns unit test |
| READ-03 | 04-06, 04-10 | SATISFIED | `docx-read.ts` scheme allow-list, `content-docx.test.ts` |
| READ-04 | 04-03, 04-09, 04-10 | SATISFIED | `images.ts`, `read-images.test.ts` |
| READ-05 | 04-07, 04-10 | SATISFIED | `listing.ts`, `download.ts` nosniff attachment |
| READ-06 | 04-01, 04-04 | SATISFIED | `service.ts` TTL, `content-cache.test.ts` |
| READ-07 | 04-04, 04-10 | SATISFIED | `#handleRefreshError`, `unreachable.ts` |
| READ-08 | 04-04, 04-10 | SATISFIED | `single-flight.ts` plus `#refreshFlight` |
| READ-09 | 04-01, 04-02, 04-07, 04-09, 04-10 | SATISFIED | `routes.ts` ETag/304/Cache-Control |
| READ-10 | 04-08 | SATISFIED | `zip-limits.ts`, `parse.ts` |
| READ-11 | 04-02, 04-04, 04-10 | SATISFIED | `refresh-routes.ts` |

### PLAN prohibition (test-tier)

| Prohibition | Status | Evidence |
| ----------- | ------ | -------- |
| A mount MUST NOT be served without an explicit `policy` | VERIFIED | `read.test.ts` asserts 404 for an unserved mount; read routes are registered only for served mounts. Enforcement test exists and passed in CI |

### Anti-Patterns Found

| File | Pattern | Severity | Impact |
| ---- | ------- | -------- | ------ |
| `src/content/`, `test/integration/read*.test.ts`, `content-cache.test.ts` | `TBD`/`FIXME`/`XXX`/`TODO`/`HACK` scan | none | clean |
| `test/` | `.skip`/`.todo`/`xit` scan | none | no disabled tests |
| `test/integration/read-mirror.test.ts` L35 | `readRows` throws if the `contact` sheet is absent while the file already exists | Info | A mid-write read is not expected (mirror writes via tmp + move); worst case is a `beforeAll` failure, not a product defect |
| `.planning/phases/04-read-only-content/` | Three untracked TDD evidence files (`04-02-task1-red-*`, `tdd-red-04-08-task1.json`) | Info | Housekeeping for the orchestrator commit |

The earlier `read-listing.test.ts` order-dependence note is addressed by `5943ff8` (serialised integration suite, isolated WebDAV harness paths); the full suite passed in CI.

### Human Verification Required

None. This is a backend read API whose acceptance criteria are exercised by automated unit tests and the CI integration run.

### Gaps Summary

None. All five ROADMAP success criteria hold at HEAD `bbcd569`, all 11 READ requirements are accounted for, and no `src/` code changed since the previous pass. The only delta is test-infrastructure hardening, which CI confirms green.

---

_Verified: 2026-11-30T13:30:00Z_
_Verifier: Claude (gsd-verifier)_
