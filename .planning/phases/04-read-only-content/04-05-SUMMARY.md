---
phase: 04-read-only-content
plan: 05
subsystem: api
tags: [exceljs, xlsx, mirror, read-workbook, headers, array-join]

requires:
  - phase: 04-01
    provides: readWorkbook stub, corrupt-file envelope, content cache integration
  - phase: 04-02
    provides: forms mount read API, apiKey grants, sheet addressing
provides:
  - headerKeys, planRecordShape, buildRecord (nested DTO shape, D-11/D-13)
  - joinArraySheets inverting mirror array sheet naming (D-10)
  - Completed readWorkbook with native cell typing (D-12) and per-sheet failures (D-13)
  - Unit and integration proof of mirror round trip vs collection list API
affects: [04-06, 04-08, 04-10]

actuals:
  tokens: 52000
  tasks: 2
  commits: 4
plan_head_before: 7492dcb19d4093d65b811c83da3dd1e6c6581bd9
plan_head_after: ab9b396434ac871c68b5fd3361e64af4c4a94386

tech-stack:
  added: []
  patterns:
    - "Flat sheet pipeline: read → joinArraySheets → planRecordShape → buildRecord"
    - "Object.defineProperty for every header key (prototype safety)"

key-files:
  created:
    - src/content/headers.ts
    - src/content/array-join.ts
    - test/unit/content-headers.test.ts
    - test/unit/content-xlsx.test.ts
    - test/unit/content-array-join.test.ts
    - test/integration/read-mirror.test.ts
  modified:
    - src/content/xlsx-read.ts

key-decisions:
  - "Date-only vs instant uses numFmt time tokens (not bare mm month tokens)"
  - "Object-array elements include joined fields absent from array sheet headers"

patterns-established:
  - "Mirror array sheets joined deepest-first by sheet name grammar"

requirements-completed: [READ-01, READ-02]

coverage:
  - id: D1
    description: Typed nested records from arbitrary workbooks with header conflict partial errors
    requirement: READ-01
    verification:
      - kind: unit
        ref: test/unit/content-headers.test.ts
        status: pass
      - kind: unit
        ref: test/unit/content-xlsx.test.ts
        status: pass
    human_judgment: false
  - id: D2
    description: Mirror workbook read matches collection DTOs with arrays rebuilt from side sheets
    requirement: READ-02
    verification:
      - kind: unit
        ref: test/unit/content-array-join.test.ts
        status: pass
      - kind: integration
        ref: test/integration/read-mirror.test.ts
        status: pass
    human_judgment: false

duration: 65min
completed: 2026-11-29
status: complete
---

# Phase 4 Plan 05: Xlsx read semantics Summary

**Workbook parsing with dotted-header unflattening, exceljs native typing, mirror array-sheet join, and collection API round trip.**

## Performance

- **Duration:** ~65 min
- **Tasks:** 2 / 2
- **Commits:** 4 (measured `7492dcb..ab9b396`)

## TDD Gate Compliance

| Task | RED commit | GREEN commit |
| --- | --- | --- |
| Task 1 | `51baf3a` test(04-05): header and xlsx tests | `71a074f` feat(04-05): headers and typing |
| Task 2 | `b848c2c` test(04-05): array join + integration | `ab9b396` feat(04-05): joinArraySheets |

## Accomplishments

- Implemented `headerKeys`, `planRecordShape`, and `buildRecord` with prototype-safe own properties (T-04-13).
- Extended `readWorkbook` for exceljs value types, merged cells, trailing row trim, hidden sheets/columns, and per-sheet D-13 errors.
- Added `joinArraySheets` to rebuild arrays from mirror-style side sheets before unflattening.
- Proved mirror → read equality against collection list items via `read-mirror.test.ts`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Include joined nested fields on object-array elements**
- **Found during:** Task 2 unit round trip
- **Issue:** Mirror object-array sheets omit nested array columns; elements only copied declared headers.
- **Fix:** `elementValue` merges joined keys present on flat rows but not in the header row.
- **Files modified:** `src/content/array-join.ts`
- **Commit:** `ab9b396`

None otherwise — plan executed as written.

## Self-Check: PASSED

- `src/content/headers.ts` — FOUND
- `src/content/array-join.ts` — FOUND
- `test/integration/read-mirror.test.ts` — FOUND
- Commits `51baf3a`, `71a074f`, `b848c2c`, `ab9b396` — FOUND on HEAD ancestry