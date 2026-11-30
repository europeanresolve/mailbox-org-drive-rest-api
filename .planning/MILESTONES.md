# Milestones

## v1.0 MVP (Shipped: 2026-11-30)

**Phases completed:** 4 phases, 38 plans, 65 tasks

**Key accomplishments:**
- Fastify 5 / TypeScript 7 / pnpm 12 scaffold serving `GET /health` from the unit test, from `node dist/server.js` and from a non-root container image.
- A dependency-free probe script (P-01..P-19, U-01..U-10) with root guard, anonymiser and scrub was built, proven on a local hacdias/webdav container, and then run once by the user against their mailbox.org account. The reviewed, anonymised record (224 files) lives outside the checkout at the `anon_path` below, ready for plan 01-10.
- Segment-array `DrivePath` rules, an allow-listed `Mounts` registry and a branded `ResolvedPath` that cannot escape its mount, proven by a 29-row traversal corpus and a 2000-input seeded property test.
- Allow-list Fastify logging (route template, generated id, status, ms) with problem+json 404/error responses, proven by a canary test over 9 HTTP paths with zero leaks.
- A green `main` run of `check`, `integration` and `image` now publishes `:main` and `:sha-SHORT` to GHCR, both fetchable anonymously; Renovate config is committed but the Renovate App install is still pending an owner action.
- YAML config loader that reports every error in one structured startup failure (file, YAML, env, schema, semantic), resolves `${NAME}` from env or `NAME_FILE`, and never echoes a config value.
- A `StorageAdapter` port with an in-memory adapter that passes a 33-case shared contract (by `StorageError` kind, never HTTP status), plus a `MountView` that rejects every write on a read mount at runtime with zero adapter calls.
- `WebDavAdapter` passes the same 33-case contract as `MemoryAdapter` against Compose hacdias, retries only 429/502/503/504/network/timeout with bounded backoff inside a held concurrency slot, opens a 60 s cooldown on 401, never sends a deep PROPFIND, and throws path-free `StorageError`s only.
- `/ready` fails only on a real MongoDB ping and reports the Drive state from a 30 s cached, single-flight probe that never blocks the request; `start()` now composes config, Mongo, adapter and mounts into `{ app, close }`; and an end-to-end canary sweep shows no Mongo URI password, WebDAV password, mount path or query string reaches a log line on any failure path.
- A 29-row OX App Suite compatibility matrix with six synthetic-ETag fixtures replayed through `WebDavAdapter`, plus a CI guard that rejects real e-mail addresses anywhere and account residue in OX fixtures. The replay found one real adapter bug (C-1: OX `getlastmodified` gives `lastModified: null`) and one path-rule clash (C-2: NFD names), both left for plan 01-12.
- One-command Compose stack (mongo:8.0 + hacdias/webdav:v5 on loopback) with a vitest integration project that does a real MongoDB and a real WebDAV round trip and refuses any non-loopback target.
- The OX matrix's three adapter findings are closed test-first: `lastModified` is now parsed from OX's `b:dt`-tagged `getlastmodified` (C-1), a 415 on GET of a folder maps to `conflict` (C-3), and the NFC/NFD clash (C-2) is resolved by keeping the fold and pinning it. No safety rule was loosened.
- One config collection with a JSON Schema and API keys now runs end to end through `start()`: anonymous `POST /v1/{name}` returns `{ id, createdAt }`, an apiKey `GET /v1/{name}/{id}` returns the record, strict Ajv rejects without echoing input, and a deployer sees every config mistake in one startup failure.
- `GET /v1/{name}` now lists a collection newest first with keyset paging and an opaque tamper-checked cursor, filters on indexed fields and timestamps with typed eq/gt/gte/lt/lte, sorts on any indexed field with an `_id` tie-break, and the compound indexes behind it are created in the background after startup.
- DB-less Kong 3.9.5 reference config that rate-limits per client IP and logs only method, route and status, proven by a canary behavioural check; in-API CAPTCHA (SEC-07) recorded as dropped per D-07.
- A key holder can now replace a record (`PUT`), merge-patch it per RFC 7396 with the merged result re-validated against the full schema (`PATCH`), and delete it for good (`DELETE`), with an optional `If-Match` giving 412 on a stale version and a PATCH that retries on the version it read so concurrent writers never lose each other's fields.
- A website's own origin can call a collection from the browser and every other browser origin is refused with 403 before the body is read; anonymous routes are limited per client IP per collection (default 10 per 60 s, 429 with Retry-After), and a forged `X-Forwarded-For` cannot open a new bucket because Fastify only believes the header from addresses listed in `server.trustProxy`.
- Anonymous write routes now stop oversized bodies (413 at a per-collection byte limit, default 16 KiB), anything that is not the route's JSON type (415 before the body is read), schemas with unbounded strings (rejected at startup), and form bots (a filled hidden field gets a fake 201 that matches a real one in status, headers and body shape, stores nothing and logs only the standard request line).
- A form submission that is retried with the same `Idempotency-Key` is stored exactly once and gets the original answer back; a key reused with another body or by another API key gets 422, a duplicate in flight gets 409, and deleting a record deletes its idempotency entry.
- With `server.docs: true` an integrator gets an OpenAPI 3.1 document and UI at `/docs` that lists exactly what the config allows (schemas, `Idempotency-Key`, `If-Match`, problem+json errors); the example config and README now match the real API; and a sweep through `start()` shows no Phase 2 error path echoes a submitted value.
- End-to-end mirror tracer: dirty mark, exceljs workbook, direct PUT, ROLE, and mandatory mirror config.
- Main-sheet columns follow the collection schema; cells are typed, sanitised, and hashed without trusting xlsx bytes.
- Array fields render on dedicated sheets with TEXTJOIN/COUNTIF main columns, deterministic sheet names, and a formula contract test.
- MongoDB mirror leases with fencing tokens, content-hash skip, and staff edit overwrite (D-03/D-04).
- Sliding debounce with max wait, automatic reconcile sweeps, and exponential backoff on Drive failures — all driven by pure `isDue` scheduling.
- Slash-separated collection names across config, grants, OpenAPI, routes, and mirror paths, with mirror-unsafe property rejection and end-to-end integration coverage.
- Operator mirror status and forced rebuild behind `mirror:status` / `mirror:rebuild` grants on unversioned routes.
- ROLE matrix integration tests, mirror PII canary, OpenAPI operator routes, and deployer README for the spreadsheet mirror.
- Mount read grants, apiKey-gated content routes with full conditional caching, and per-sheet URLs over the D-01 address grammar.
- Shared `/v1` namespace rules and images-mount validation fail startup with precise issues; anonymous mirror/images mounts log warnings without blocking boot.
- In-process single-flight cache refresh with D-15 stale-if-error and grant-gated POST /cache/refresh for operators.
- Workbook parsing with dotted-header unflattening, exceljs native typing, mirror array-sheet join, and collection API round trip.
- Word documents on content mounts convert through mammoth and turndown into allow-listed GFM JSON with cache, ETag, and operator refresh.
- Folder listings cache shallow Drive children with workbook sheet row counts, and every file downloads as a capped nosniff attachment with conditional ETags.
- EOCD zip inspection and parseContent caps block oversized or zip-bomb .xlsx/.docx before exceljs or mammoth, with D-13 cached failures.
- Docx images extract to a staff-visible Drive folder, link in Markdown, and serve under the document mount policy with content-hash ETags.
- OpenAPI, example config, README and a log canary close Phase 4 documentation and privacy proof for every read route.

---

### Known Gaps (override closeout)

- No `v1.0-MILESTONE-AUDIT.md` was run before close.
- Phase 1 verification missing; phases 2 and 3 verification stale (covered source changed after the verifier ran).
- Phase 4 `SECURITY.md` missing (`/gsd-secure-phase` never ran).
