# Phase 4: Read-only Content - Research

**Researched:** 2026-11-29
**Domain:** Fastify read API, MongoDB content cache, exceljs/mammoth parsing, WebDAV ETags
**Confidence:** HIGH

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

Phase boundary, addressing, access, listing, sheet→JSON, document→Markdown, cache/HTTP, and operator refresh are defined in `.planning/phases/04-read-only-content/04-CONTEXT.md` (`<decisions>`). Planner must treat those as contract — especially:

- **D-01:** Path-based URLs under `/v1/{mount}/...` (listing, workbook, per-sheet, docx JSON, docx images, raw download via `?download`).
- **D-03:** All sheets/columns exposed; REQUIRES.md READ-02 reword (no column allow-list).
- **D-05:** Per-mount `policy: anonymous | apiKey`; no policy ⇒ mount not served; grants `{mount}:read`.
- **D-09–D-14:** Mirror-inverse nested records, array sheet joins, header rules, D-13 partial-success envelope on parse errors.
- **D-15:** Stale-if-error **only** when Drive unreachable — not on parse failure; READ-07 reword.
- **D-16–D-20:** Docx JSON envelope; link allow-list; images to configured read-write `images.mount` (READ-04 reword).
- **D-21–D-26:** ETag-keyed Mongo cache, TTL, single-flight, limits, Cache-Control, listing cached / raw download not cached, `POST /cache/refresh`.

### Claude's Discretion

- Whether `tel:` links are allowed (D-17).
- 5xx status for parse failures (default 500).
- Single-flight mechanism (in-process vs Mongo lease).
- Turndown rules beyond D-17 link allow-list.
- Exact config key names (`cache`, `limits`, `images`, mount `policy`/`ttl`).
- OpenAPI shape for dynamic mount paths.

### Deferred Ideas (OUT OF SCOPE)

- Query params to hide hidden sheets/columns or system columns.
- Recursive listings and listing pagination.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| READ-01 | `.xlsx` worksheet as JSON rows with header field names | exceljs read path + header/unflatten/join pipeline (mirror-inverse of `src/mirror/*`) |
| READ-02 | Expose configured columns/sheets only | **Superseded by D-03:** expose all sheets/columns; planner rewords requirement |
| READ-03 | `.docx` → Markdown via mammoth → turndown, sanitised links | Stack locked in PROJECT.md; turndown rules + scheme allow-list |
| READ-04 | Embedded images dropped or inlined with cap | **Superseded by D-18:** extract to `images.mount` or drop; planner rewords |
| READ-05 | Shallow list + file download with attachment + nosniff | `MountView.list`/`read`; Fastify reply headers |
| READ-06 | Mongo cache on Drive ETag + TTL | New `ContentCacheStore`; PROPFIND stat refresh pattern |
| READ-07 | Stale-if-error when Drive down | `createDriveHealth` state gate + cached payload |
| READ-08 | Single-flight refresh | Reuse `drive-health.ts` / `MirrorLease` patterns |
| READ-09 | Response ETag, Cache-Control, 304 | Composite validator per D-24; Fastify conditional handling |
| READ-10 | Pre-parse size + zip ratio limits | EOCD scan before exceljs/mammoth (see zip-limits) |
| READ-11 | Operator force refresh | Root `POST /cache/refresh`; grant `cache:refresh` |
</phase_requirements>

## Summary

Phase 4 adds a **read path parallel to collections and mirror**: Fastify routes under `/v1/{mount}/…` that read from configured mounts through existing `MountView` + `WebDAVAdapter`, but serve parsed JSON/Markdown from a **MongoDB cache** keyed on the Drive **ETag** (not `lastModified` on OX — C-1). Hot requests stay off Drive when TTL-fresh; after TTL they stat once and either extend TTL or download+parse. **`createDriveHealth`** already models background single-flight probing — reuse that shape for per-entry refresh and for stale-if-error when Drive is `unavailable`/`degraded`.

Parsing reuses **exceljs 4.4.0** (already pinned; integration tests already load workbooks in `test/helpers/mirror.ts`) and adds **mammoth 1.13.0 → turndown 7.2.5 + turndown-plugin-gfm 1.0.2** for docx. The hardest engineering is **mirror-inverse sheet logic** (nested headers, array side sheets, TEXTJOIN replacement) — plan should share or cross-test against `src/mirror/columns.ts`, `sheet-names.ts`, and `workbook.ts` rather than re-deriving rules.

**Primary recommendation:** Implement `src/content/` as a route plugin + `ContentCacheService` (Mongo) + pure converters; confine **exceljs read** to one module (exception to mirror-only rule); pre-scan zip central directory in-process before any parser; extend `requireGrant` pattern for `{mount}:read` and operator `cache:refresh`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Route auth (mount policy) | API / Backend | — | Same as collections; mount `policy` in config |
| Path guard / mount resolve | API / Backend | — | Existing `Mounts` + `MountView` |
| Drive stat/read | API / Backend (adapter) | — | `StorageAdapter`; not on hot path when cache fresh |
| Parse xlsx/docx | API / Backend (pure converters) | — | CPU-bound; no Drive in converter |
| Content cache persistence | Database (MongoDB) | — | READ-06; keyed by mount+path+representation |
| Image asset writes | API / Backend | Drive via adapter | D-18/D-20 to read-write images mount |
| HTTP caching headers | API / Backend | — | ETag/Cache-Control on responses |
| Operator refresh | API / Backend | Mongo + Drive | Root route like `/mirror` |

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| exceljs | 4.4.0 | Read `.xlsx` | Already in repo; mirror tests prove `workbook.xlsx.load` [VERIFIED: package.json:28] |
| mammoth | 1.13.0 | `.docx` → HTML | PROJECT.md / stack locked; `convertToHtml({ buffer })` [CITED: github.com/mwilliamson/mammoth.js README] |
| turndown | 7.2.5 | HTML → Markdown | PROJECT.md; Node uses domino backend [ASSUMED: stack doc] |
| turndown-plugin-gfm | 1.0.2 | GFM tables | Word tables need `<table>` support per PROJECT.md |
| @types/turndown | 5.0.6 | Types | devDependency for turndown |

### Supporting (already present)

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| fastify | 5.12.8 | HTTP | Route plugin pattern from collections/mirror |
| mongodb | 7.9.1 | Cache + optional lease | Same DB as records/mirror_state |
| typebox + ajv | (existing) | Config extension | `cache`, `limits`, `images`, mount `policy` |
| webdav | 5.11.0 | Drive access | Via `WebDavAdapter` only |

### Not adding

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New xlsx reader | read-excel-file | exceljs already pinned and used in tests |
| mammoth.extractRawText | turndown pipeline | Raw text loses structure; conflicts with READ-03 |
| jszip full load for bomb check | EOCD-only scan | Full load defeats READ-10; jszip already transitive via exceljs |

**Installation:**

```bash
pnpm add mammoth@1.13.0 turndown@7.2.5 turndown-plugin-gfm@1.0.2
pnpm add -D @types/turndown@5.0.6
```

**Version verification:** `npm view` on 2026-11-29 returned mammoth 1.13.0, turndown 7.2.5, turndown-plugin-gfm 1.0.2, exceljs 4.4.0, jszip 3.10.2.

## Package Legitimacy Audit

| Package | Registry | Verdict | Disposition |
|---------|----------|---------|-------------|
| mammoth | npm | OK | Approved |
| turndown | npm | SUS (`too-new` from seam) | Flagged — planner adds `checkpoint:human-verify` before install |
| turndown-plugin-gfm | npm | OK | Approved |
| exceljs | npm | OK (pre-existing) | Approved |
| jszip | npm | OK (transitive) | No direct add unless zip API chosen |

**Packages removed due to [SLOP] verdict:** none  
**Packages flagged as [SUS]:** `turndown` — high downloads and known repo; seam flags recent publish line only.

**Postinstall:** `mammoth` and `turndown` report no `postinstall` script on npm view (2026-11-29).

## Architecture Patterns

### System Architecture Diagram

```
Client GET /v1/{mount}/path[/{sheet}]
        │
        ▼
┌───────────────────┐     policy?     ┌─────────────────┐
│ Fastify read      │─── apiKey/anon ──►│ KeyStore grants │
│ routes plugin     │                   │ {mount}:read    │
└─────────┬─────────┘                   └─────────────────┘
          │ resolve path (Mounts)
          ▼
┌───────────────────┐     fresh TTL     ┌─────────────────┐
│ ContentCache      │◄──────────────────│ MongoDB         │
│ Service           │─── miss/stale ───►│ content_cache   │
└─────────┬─────────┘                   └─────────────────┘
          │ single-flight refresh
          ▼
┌───────────────────┐     stat/read     ┌─────────────────┐
│ MountView         │──────────────────►│ WebDAVAdapter   │
│ (per mount)       │                   │ (Drive)         │
└─────────┬─────────┘                   └─────────────────┘
          │ buffer
          ▼
┌───────────────────┐
│ zip-limits scan   │──► exceljs / mammoth converters
└─────────┬─────────┘
          │ parsed JSON / markdown
          ▼
     reply + ETag + Cache-Control
```

### Recommended Project Structure

```
src/content/
├── routes.ts           # /v1/* mount catch-all + /cache/refresh
├── cache-store.ts      # Mongo upsert/get; key: mount, path, repr
├── cache-service.ts    # TTL, stale-if-error, single-flight orchestration
├── single-flight.ts    # in-process Map<key, Promise> (+ optional lease)
├── etag.ts             # response validators (driveEtag + repr + parserVersion)
├── zip-limits.ts       # EOCD central-directory scan (READ-10)
├── xlsx-read.ts        # only second exceljs import site (read)
├── array-join.ts       # invert mirror array sheets (D-10)
├── headers.ts          # unflatten, duplicate/empty headers (D-09,D-11,D-13)
├── docx-read.ts        # mammoth HTML + image extraction hooks (D-18–D-20)
└── markdown.ts         # turndown + link scheme filter (D-17)
```

### Pattern 1: Read-through cache with ETag validator

**What:** Cache documents store `driveEtag` from `StatEntry.etag` (`"etag": string | null` [VERIFIED: src/storage/adapter.ts:12-14]). On refresh, stat first; if ETag unchanged, bump `checkedAt` only (no download). OX: use ETag string as returned (unquoted); send quoted strong ETag on If-None-Match [CITED: docs/ox-webdav-compatibility.md §Consequences §1].

**When:** Every parsed listing, workbook, sheet, docx JSON.

### Pattern 2: Drive-health-gated stale serve

**What:** If `driveHealth.state()` is not `"up"`, return last good Mongo payload even past TTL (D-15). If Drive is up and parse fails, return D-13 envelope immediately — no stale parse fallback.

**When:** READ-07; wire `driveState` from existing `createDriveHealth` in `src/server.ts`.

### Pattern 3: Composite response ETag

**What:** `hash(driveEtag + representation + parserVersion)` so JSON vs `?download` vs per-sheet never share validators (D-24).

**When:** READ-09; handle `If-None-Match` in route preHandler (collections already set ETag headers on writes [VERIFIED: src/collections/routes.ts:77-98]).

### Pattern 4: Grant hooks mirroring collections

**What:** Extend `OPERATOR_GRANTS` pattern (`"mirror" → status/rebuild` [VERIFIED: src/collections/definition.ts:42-46]) with `cache → refresh`. Mount routes use `requireGrant(keyStore, mountName, "read")` or a thin `requireMountRead` wrapper for `{mount}:read` exact grants (D-05).

### Anti-Patterns to Avoid

- **Parsing on every request:** violates READ-06; always go through cache service.
- **Deep PROPFIND:** listing uses shallow `list` only (STOR-05).
- **Logging paths or cell values:** D-13 allows header names in errors, never cell content.
- **exceljs scattered:** keep write in `src/mirror/workbook.ts`, read in `src/content/xlsx-read.ts` only.

## Parsing Approach

### XLSX (READ-01, D-07–D-14)

1. **Load:** `new ExcelJS.Workbook(); await workbook.xlsx.load(buffer)` — same as `test/helpers/mirror.ts` `readRows` [VERIFIED: test/helpers/mirror.ts uses exceljs load].
2. **Sheets:** Include `veryHidden`/`hidden` per D-03; iterate `workbook.worksheets` in workbook order.
3. **Headers:** Row 1 text, trimmed; empty → column letter; duplicates → `_2` suffix (D-11).
4. **Cells:** Map `ExcelJS.ValueType` — number/boolean/date (ISO UTC), formula → `result`, rich text → plain, hyperlink → display text, blank → `null` (D-12). Reuse mirror test cell-type knowledge from `MirrorCell` helper.
5. **Unflatten:** Split headers on `.` into nested objects; detect conflicts (`address` + `address.country`) → D-13 error object for that sheet (D-09, D-13).
6. **Array sheets:** Detect sheets matching mirror convention (`id`, `index` columns, name from `mirrorSheetName` / array path rules in `src/mirror/columns.ts` + `sheet-names.ts`); join into parent by `id`, ordered by `index`; omit joined sheets from top-level `items` (D-10).
7. **Trim trailing empty rows** after last non-empty row (D-14).
8. **Listing metadata:** For each `.xlsx` child, attach sheet names + row counts from cache (parse on cold list if needed, D-07).

### DOCX (READ-03, D-16–D-20)

1. **Zip guard** on buffer (READ-10) before mammoth.
2. **mammoth:** `convertToHtml({ buffer }, { convertImage, externalFileAccess: false })` — default blocks external file refs [CITED: mammoth README `externalFileAccess`].
3. **Images:** If `images.mount` configured, `convertImage` writes bytes via **writable** `MountView` to `<images mount>/<source mount>/<doc>.images/<n>.<ext>`; Markdown links to `/v1/{doc mount}/.../images/n.ext` (D-18, D-19). Else drop images, keep alt text.
4. **turndown:** GFM plugin for tables; custom rule on `<a href>` — allow `http`, `https`, `mailto`, relative, `#anchor` only (D-17); reject `javascript:`, `data:`, `file:`, etc. by emitting plain text. Strip unsupported HTML to text (no raw HTML in output).
5. **Envelope:** `{ name, markdown }` JSON; failures use same partial pattern as sheets where applicable (D-16).

**Open verification (planner spike task):** mammoth behaviour on tracked changes, comments, hidden text (flagged in STATE.md) — document outcome in tests/fixtures; no silent publish of comment text [ASSUMED: needs fixture run in Wave 0].

### Zip / size limits (READ-10, D-23)

Defaults from CONTEXT: `maxFileBytes: 10 MiB`, `maxUncompressedBytes: 100 MiB`, `maxCompressionRatio: 100`, `maxDownloadBytes: 25 MiB` (align with `DEFAULT_MAX_READ_BYTES = 25 * 1024 * 1024` [VERIFIED: src/storage/adapter.ts:4-4]).

**Approach:** Implement `inspectZipLimits(buffer, limits)` in `zip-limits.ts` that parses EOCD + central directory only (PKZIP spec), sums `uncompressedSize` per entry, compares to `maxUncompressedBytes` and ratio `uncompressed/compressed`. Reject before `exceljs`/`mammoth`. Stat `size` on Drive before `read()` with `maxFileBytes`.

Do **not** hand-roll Markdown or xlsx XML parsing; do hand-roll **only** the zip directory scan (no mature lightweight dependency found in-repo; jszip load is risky for bombs).

## Caching / ETag Patterns

| Concern | Decision |
|---------|----------|
| Cache key | `{ mount, path, representation }` where representation ∈ `listing`, `workbook`, `sheet:{name}`, `markdown`, `download` (planner may normalize) |
| Validity | Drive `etag` on document; `lastModified` optional hint only on OX (C-1) |
| TTL | Global `cache.ttl` default 5m; per-mount override (D-21) |
| Fresh request | Serve Mongo; no Drive |
| Expired | Stat; ETag same → extend TTL; ETag changed → download+parse+upsert |
| Stale-if-error | Drive health ≠ `up` → serve Mongo even if TTL expired (D-15) |
| Single-flight | One refresh per key; concurrent waiters await same promise (D-22); multi-replica optionally `MirrorLease`-style Mongo lease on `content_refresh:{mount}:{path}` |
| Listing cache | Full shallow listing payload cached (D-25) |
| Raw download | **Not** stored in Mongo; stream `read()` each time; still ETag from Drive stat for 304 (D-25) |
| Cache-Control | `anonymous` → `public, max-age=<ttlSeconds>`; `apiKey` → `private, no-cache` (D-24) |
| Operator | `POST /cache/refresh` body `{ mount, path }`, grant `cache:refresh` (D-26) |

**Mongo collection:** suggest `content_cache` with indexes on `(mount, path, representation)` and optional TTL on `expiresAt` for housekeeping (not authoritative — ETag/TTL logic in service).

## Security (docx → Markdown and files)

### Applicable ASVS (level 1)

| Category | Applies | Control |
|----------|---------|---------|
| V5 Input Validation | yes | Size + zip ratio before parse; mount path guard |
| V6 Cryptography | no new crypto | Existing API key hashing |
| V4 Access Control | yes | Mount policy default deny; `{mount}:read` grants |
| V12 Files | yes | nosniff on downloads; attachment disposition |

### Docx / Markdown threat model

| Threat | Mitigation |
|--------|------------|
| `javascript:` / `data:` links in Markdown | Turndown link filter allow-list (D-17) |
| Zip bomb / bloated xlsx/docx | EOCD scan + `maxFileBytes` (READ-10) |
| XXE / external entities in docx | mammoth `externalFileAccess: false` default |
| Inline HTML in output | Turndown-only output; unknown elements → text |
| PII in logs | No bodies; no paths; header names only in parse errors |
| Anonymous mirror exposure | Startup warn when mirror mount `anonymous` (D-06) |

**Recommendation on `tel:`:** Disallow (treat like `javascript:`) unless product needs click-to-call — fits “allow-list” posture [ASSUMED: discretion D-17].

## Integration Test Strategy

Follow existing **Compose stack** (`STACK` in `test/integration/global-setup.ts`: Mongo + hacdias WebDAV) and **`collectionsApp` / `start()`** pattern — add **`readApp`** helper that writes `config.yaml` with read mounts, policies, optional `images` mount, and seeds files via WebDAV `PUT` (reuse `putMirrorRaw` patterns).

| Area | Test type | Approach |
|------|-----------|----------|
| Header unflatten + conflicts | unit | Pure `headers.ts` fixtures |
| Array sheet join | unit | Round-trip: `buildWorkbook` → parse → compare DTO shape |
| Zip limits | unit | Synthetic tiny zip with inflated central directory |
| Link sanitisation | unit | HTML snippets through `markdown.ts` |
| xlsx read end-to-end | integration | Upload fixture xlsx → GET workbook/sheet JSON |
| Mirror round-trip | integration | Create collection record → wait mirror → GET mirror xlsx via read mount |
| Cache TTL / ETag | integration | Two GETs; change file on WebDAV; assert refresh |
| 304 | integration | `inject` with `If-None-Match` |
| Stale-if-error | integration | Stop WebDAV or force adapter failure + assert cached body |
| Single-flight | integration | Parallel `fetch` after TTL expiry; count Drive reads (mock counter on adapter wrapper in test) |
| Auth | integration | 401/403 problem+json; anonymous vs apiKey Cache-Control |
| Operator refresh | integration | `POST /cache/refresh` with grant |
| Log canary | integration | Extend `collections-canary` pattern — no cell values in logs |

**Fixtures:** Only synthetic data under `test/fixtures/content/` (DEV-04). Build docx/xlsx in tests via exceljs/mammoth where possible.

**Vitest:** `test:integration` project, `fileParallelism: false`, 30s timeout [VERIFIED: vitest.config.ts].

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| docx → structured text | Custom OPC/XML parser | mammoth | OOXML complexity |
| HTML → Markdown | Regex HTML strip | turndown + GFM | Tables, lists, emphasis |
| WebDAV IO | Ad-hoc fetch | `MountView` + adapter | Retries, errors, mounts |
| API key verify | Custom header parser | `requireGrant` | Timing-safe, problem+json |
| Mirror column planning | Duplicate schema walk | Import/shared tests with `planColumns` | Round-trip correctness |

**Exception:** Zip central-directory limit check — small dedicated module (no full unzip).

## Common Pitfalls

### Pitfall 1: OX ETag changes on identical bytes

**What goes wrong:** Cache thinks file changed every mirror write; excess parse work.  
**Why:** OX increments ETag even when content identical (P-06).  
**How to avoid:** Still correct functionally; rely on stat-before-download; mirror already skips unchanged hash.  
**Warning signs:** High parse CPU after mirror churn.

### Pitfall 2: exceljs in many files

**What goes wrong:** Unmaintained exceljs spread; hard to swap later.  
**Why:** Phase 3 confined write path to `workbook.ts`.  
**How to avoid:** Single read module; shared types only.  
**Warning signs:** `import ExcelJS` outside mirror/content.

### Pitfall 3: Stale parse on corrupt file

**What goes wrong:** Serving old JSON after staff uploads corrupt xlsx.  
**Why:** Mis-implementing READ-07/D-15.  
**How to avoid:** Parse failure → immediate D-13 error when Drive is up.  
**Warning signs:** Tests pass with corrupt file but old cache served.

### Pitfall 4: Cold listing latency

**What goes wrong:** TIMEOUT on large folder first list.  
**Why:** D-7 parses uncached xlsx during listing.  
**How to avoid:** Limits (D-23); integration test with few files; document ops cost.  
**Warning signs:** 30s vitest timeouts on listing tests.

### Pitfall 5: Mount/collection name clash

**What goes wrong:** Wrong handler for `/v1/events/...`.  
**Why:** Shared `/v1` namespace (D-02).  
**How to avoid:** Startup validation in `collections/definition.ts` + config loader.  
**Warning signs:** Collection route shadowing mount.

### Pitfall 6: Image write blocking Markdown

**What goes wrong:** 500 on doc with images when Drive slow.  
**Why:** D-20 requires non-blocking image failures.  
**How to avoid:** Catch image write errors; omit link; log without content.

## Code Examples

### ExcelJS read row (mirror test pattern)

```typescript
// Source: test/helpers/mirror.ts (existing integration helper)
const workbook = new ExcelJS.Workbook();
await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
sheet.eachRow((row) => { /* map cell.type, formula, value */ });
```

### Mammoth buffer + image hook

```typescript
// Source: [CITED: github.com/mwilliamson/mammoth.js README]
import mammoth from "mammoth";

const result = await mammoth.convertToHtml(
  { buffer: docxBuffer },
  {
    convertImage: mammoth.images.imgElement(async (image) => {
      const bytes = await image.readAsBuffer();
      const src = await storeImage(bytes, image.contentType);
      return { src, alt: "" };
    }),
  },
);
const html = result.value;
```

### Turndown GFM + link filter (skeleton)

```typescript
// Source: [ASSUMED: turndown + turndown-plugin-gfm conventional usage]
import Turndown from "turndown";
import { gfm } from "turndown-plugin-gfm";

const turndown = new Turndown({ headingStyle: "atx" });
turndown.use(gfm);
turndown.addRule("safeLinks", {
  filter: "a",
  replacement: (content, node) => {
    const href = (node as HTMLAnchorElement).getAttribute("href") ?? "";
    if (!isAllowedHref(href)) return content;
    return `[${content}](${href})`;
  },
});
```

## Planned File Touch List

### New

| Path | Role |
|------|------|
| `src/content/routes.ts` | Fastify `/v1` mount routes + image sub-routes |
| `src/content/cache-store.ts` | Mongo persistence |
| `src/content/cache-service.ts` | TTL, refresh, stale-if-error |
| `src/content/single-flight.ts` | Per-key inflight map |
| `src/content/etag.ts` | Response validator helpers |
| `src/content/zip-limits.ts` | READ-10 guard |
| `src/content/xlsx-read.ts` | exceljs read + orchestrate join |
| `src/content/array-join.ts` | D-10 inverse of mirror |
| `src/content/headers.ts` | D-09, D-11, D-13 |
| `src/content/docx-read.ts` | mammoth pipeline |
| `src/content/markdown.ts` | turndown + sanitise |
| `test/helpers/read-app.ts` | Integration app builder |
| `test/unit/content-*.test.ts` | Parsers, zip, markdown |
| `test/integration/read-*.test.ts` | E2E cache, auth, 304 |
| `test/fixtures/content/**` | Synthetic xlsx/docx bytes |

### Modified

| Path | Change |
|------|--------|
| `package.json` / `pnpm-lock.yaml` | mammoth, turndown, gfm, types |
| `src/app.ts` | Register read plugin; pass cache deps |
| `src/server.ts` | Construct cache store, wire driveHealth, images mount |
| `src/config/schema.ts` | `cache`, `limits`, `images`; mount `policy`, `ttl` |
| `src/config/load.ts` | Semantic validation, warnings (anonymous mirror/images) |
| `src/collections/definition.ts` | RESERVED names (`cache`); mount/collection clash; drop `files`/`sheets`/`documents` |
| `src/auth/api-keys.ts` | Optional `requireMountRead` / document operator grants |
| `src/http/docs.ts` | OpenAPI entries for `/cache/refresh`, mount paths if feasible |
| `README.md` | Mount policies, anonymous mirror warning |
| `.planning/REQUIREMENTS.md` | READ-02, READ-04, READ-07 reword per D-03/D-18/D-15 |
| Example config YAML | New blocks documented |

### Unchanged but depended on

`src/storage/mount-view.ts`, `webdav-adapter.ts`, `drive-health.ts`, `src/mirror/*`, `src/collections/routes.ts` (DTO shapes), `test/helpers/mirror.ts`.

## Project Constraints (from CLAUDE.md)

- Generic repo — no org-specific schemas; synthetic fixtures only.
- TypeScript Node 26+, Fastify, pino without PII, EUPL-1.2.
- Mongo system of record for collections; Drive source of truth for files; Mongo **cache** for parsed content keyed on ETag.
- TDD (`workflow.tdd_mode: true`); trunk-based `main`.
- Integration tests against local Compose only — never real Drive.
- exceljs for xlsx; mammoth → turndown for docx (not mammoth Markdown export).
- Least privilege; secrets via env / `*_FILE`.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|-------------|-----------|---------|----------|
| Node.js | runtime | ✓ | v26.0.0 | engines `>=26` |
| pnpm | install | ✓ | 12.21.0 | — |
| Docker | integration stack | ✓ | 29.9.3 client | tests skip if stack down |
| MongoDB 8 | cache + app | ✓ (Compose) | 8.0 image | — |
| hacdias/webdav | Drive fake | ✓ (Compose) | v5 | contract tests |

## Security Domain

See **Security (docx → Markdown and files)** above. `security_enforcement: true` in `.planning/config.json`.

## State of the Art

| Old (REQUIREMENTS draft) | Current (Phase 4 CONTEXT) | Impact |
|--------------------------|---------------------------|--------|
| Column/sheet allow-list | All columns/sheets exposed | Simpler parser; no config matrix |
| Images dropped/inlined | Extract to `images.mount` | Drive writes on parse |
| Stale on parse failure | Stale only when Drive down | Clearer error UX |
| `/v1/files|sheets|...` | `/v1/{mount}/path` | URL contract per D-01 |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | EOCD-only zip scan sufficient for READ-10 | Zip limits | Need different library or stricter caps |
| A2 | mammoth drops or exposes tracked changes predictably | DOCX | Unpublished draft text in API |
| A3 | In-process single-flight enough for single-instance deploy | Cache | Duplicate Drive reads under multi-replica |
| A4 | Disallow `tel:` links | Security | Product wants click-to-call |
| A5 | turndown 7.2.5 SUS flag is false positive (legitimate package) | Package audit | Supply-chain review delay |

## Open Questions (RESOLVED)

1. **Multi-replica single-flight** (RESOLVED)  
   - What we know: `MirrorLease` exists for mirror writer.  
   - Gap: Whether read refresh needs cross-host lease on day one.  
   - Recommendation: In-process Map first; add Mongo lease if `ROLE=all` multi-replica tests show duplicate refreshes.  
   - Resolution: plan 04-04 uses an in-process `SingleFlight` keyed by cache id (D-22, planner discretion). The guarantee is one Drive refresh per expired entry per API instance, which is one refresh in the supported deployment (one API container, ROLE api or all). A MirrorLease-style Mongo lease is the recorded upgrade, named in a `shortcut:` comment in `src/content/single-flight.ts`.

2. **OpenAPI for wildcard mount paths** (RESOLVED)  
   - What we know: Collections use config-driven OpenAPI (`docs.ts`).  
   - Gap: Dynamic `/{mount}/*` documentation.  
   - Recommendation: Fixed path templates + description; optional `x-mount` extension.  
   - Resolution: plan 04-10 emits two fixed templates per served mount, `/v1/<mount>/` and `/v1/<mount>/{path}`, with a path description and no `x-mount` extension.

3. **Parser version constant** (RESOLVED)  
   - What we know: Mirror uses `MIRROR_FORMAT_VERSION = 1` [VERIFIED: src/mirror/workbook.ts:16].  
   - Gap: Separate `CONTENT_PARSER_VERSION` for cache invalidation.  
   - Recommendation: Bump on parser semantic changes.  
   - Resolution: plan 04-01 adds `CONTENT_FORMAT_VERSION = 1` in `src/content/parse.ts`, stored on every cache entry; an entry with another version is re-parsed even when the Drive ETag is unchanged. It is bumped when parser output changes after a release.

## Sources

### Primary (HIGH)

- Codebase: `04-CONTEXT.md`, `src/mirror/*`, `src/storage/*`, `test/helpers/mirror.ts`
- `docs/ox-webdav-compatibility.md` §Consequences (ETag validator)
- npm registry version checks (2026-11-29)

### Secondary (MEDIUM)

- [mammoth GitHub README](https://github.com/mwilliamson/mammoth.js/) — `convertToHtml`, `convertImage`, `externalFileAccess`
- `.planning/research/ARCHITECTURE.md` — ContentCache flow (route names superseded by D-01)
- `.claude/CLAUDE.md` stack table

### Tertiary (LOW)

- Web search summaries for mammoth API (cross-check with README)

## Metadata

**Confidence breakdown:**

- Standard stack: HIGH — locked in PROJECT.md and existing exceljs usage
- Architecture: HIGH — CONTEXT decisions + existing mirror/storage patterns
- Pitfalls: MEDIUM — mammoth edge cases need fixtures

**Research date:** 2026-11-29  
**Valid until:** 2026-12-29 (stable stack); 2026-12-06 for mammoth behaviour verification