---
phase: 04-read-only-content
plan: 06
subsystem: api
tags: [content, docx, mammoth, turndown, markdown, tdd]

requires:
  - phase: 04-04
    provides: cache refresh route and document cache kind
  - phase: 04-02
    provides: document address parsing
provides:
  - GET /v1/{mount}/{path}.docx as { name, markdown } with ETag representation markdown
  - htmlToMarkdown sanitiser with D-17 link allow-list and no raw HTML
  - readDocument mammoth pipeline with externalFileAccess false
  - test/helpers/zip.ts for synthetic docx fixtures
affects: [04-09, 04-10]

actuals:
  tokens: 52000
  tasks: 3
  commits: 3

plan_head_before: 706f98adac2a699cbafc00042f236c569b81680d
plan_head_after: 58ce9cfbb0d9fb053db56cf03aa25a2e1edac21e

tech-stack:
  added: [mammoth@1.13.0, turndown@7.2.5, turndown-plugin-gfm@1.0.2, @types/turndown@5.0.6]
  patterns:
    - "mammoth convertToHtml then turndown GFM in docx-read.ts"
    - "Named turndown rule functions for link, image, table, keep"

key-files:
  created:
    - src/content/docx-read.ts
    - src/types/turndown-plugin-gfm.d.ts
    - test/helpers/zip.ts
    - test/unit/content-docx.test.ts
    - test/integration/read-docx.test.ts
  modified:
    - package.json
    - pnpm-lock.yaml
    - src/content/parse.ts
    - src/content/routes.ts
    - src/content/service.ts

key-decisions:
  - "Package gate approved for turndown@7.2.5 and @types/turndown@5.0.6 (human 2026-11-29)"
  - "mammoth 1.13.0 publishes w:vanish runs (HIDDEN-TEXT); plan 04-10 should document in README"
  - "Manual percent-encoding for ), (, <, > in markdown hrefs because encodeURIComponent leaves ) unescaped"

patterns-established:
  - "Document responses use ETag representation markdown distinct from workbook"

requirements-completed: [READ-03]

coverage:
  - id: D1
    description: "htmlToMarkdown allow-list and XSS hardening"
    requirement: READ-03
    verification:
      - kind: unit
        ref: test/unit/content-docx.test.ts#htmlToMarkdown
        status: pass
    human_judgment: false
  - id: D2
    description: "GET .docx JSON cached like workbooks with refresh kind document"
    requirement: READ-03
    verification:
      - kind: integration
        ref: test/integration/read-docx.test.ts
        status: pass
    human_judgment: false

duration: 65min
completed: 2026-11-29
status: complete
---

# Phase 4 Plan 6: Docx to safe Markdown Summary

**Word documents on content mounts convert through mammoth and turndown into allow-listed GFM JSON with cache, ETag, and operator refresh.**

## Package legitimacy (Task 1)

| Package | Version | Verdict |
|---------|---------|---------|
| turndown | 7.2.5 | **Approved** by user after SUS audit (mixmark-io/turndown, no install scripts) |
| @types/turndown | 5.0.6 | **Approved** by user (DefinitelyTyped) |

## Performance

- **Duration:** 65 min
- **Tasks:** 3/3
- **Commits:** 3 (`0633049`, `9fd4e65`, `58ce9cf`)

## Accomplishments

- Pinned mammoth, turndown, turndown-plugin-gfm with exact versions
- Implemented `htmlToMarkdown`, `isAllowedHref`, and `readDocument` in `src/content/docx-read.ts`
- Wired document kind through `parseContent`, `ContentService`, and content routes
- Added ZIP/docx test helpers and unit plus integration coverage for READ-03

## Mammoth tracked-change and hidden text (mammoth 1.13.0)

| OOXML feature | In API markdown |
|---------------|-----------------|
| `w:ins` | Published |
| `w:del` | Omitted |
| Comments | Omitted |
| `w:vanish` runs | **Published** (observed; document for README in plan 04-10) |

## Deviations from Plan

None material — execution followed plan after package gate approval.

## Self-Check: PASSED

- FOUND: `.planning/phases/04-read-only-content/04-06-SUMMARY.md`
- FOUND: `src/content/docx-read.ts`
- FOUND: `test/unit/content-docx.test.ts`
- FOUND: `test/integration/read-docx.test.ts`
- FOUND: commit `0633049`
- FOUND: commit `9fd4e65`
- FOUND: commit `58ce9cf`