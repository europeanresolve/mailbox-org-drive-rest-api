# Phase 4: Read-only Content - Pattern Map

**Mapped:** 2026-11-29
**Files analyzed:** 28 new/modified (+ fixtures)
**Analogs found:** 22 / 28

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `src/content/routes.ts` | route | request-response | `src/collections/routes.ts` | role-match |
| `src/content/cache-store.ts` | store | CRUD | `src/collections/store.ts` | role-match |
| `src/content/cache-service.ts` | service | transform | `src/storage/drive-health.ts` + `src/mirror/state.ts` | partial |
| `src/content/single-flight.ts` | utility | pub-sub | `src/storage/drive-health.ts` | exact |
| `src/content/etag.ts` | utility | transform | `src/collections/if-match.ts` + `src/collections/routes.ts` | partial |
| `src/content/zip-limits.ts` | utility | transform | _(none)_ | — |
| `src/content/xlsx-read.ts` | service | file-I/O | `test/helpers/mirror.ts` (`readRows`) | role-match |
| `src/content/array-join.ts` | utility | transform | `src/mirror/columns.ts` + `test/unit/mirror-workbook-arrays.test.ts` | partial |
| `src/content/headers.ts` | utility | transform | `src/mirror/columns.ts` | partial |
| `src/content/docx-read.ts` | service | file-I/O | `src/mirror/workbook.ts` (buffer pipeline only) | partial |
| `src/content/markdown.ts` | utility | transform | _(none)_ | — |
| `test/helpers/read-app.ts` | test helper | request-response | `test/helpers/collections-app.ts` | exact |
| `test/unit/content-*.test.ts` | test | batch | `test/unit/if-match.test.ts` | role-match |
| `test/integration/read-*.test.ts` | test | request-response | `test/integration/collections-canary.test.ts` | role-match |
| `test/fixtures/content/**` | fixture | file-I/O | `test/helpers/synthetic-residue.ts` patterns | partial |
| `package.json` / lockfile | config | — | existing `exceljs` dep pattern | role-match |
| `src/app.ts` | config | — | existing `mirror` / `collections` options | exact |
| `src/server.ts` | config | — | `createDriveHealth` + `buildApp` wiring | exact |
| `src/config/schema.ts` | config | — | existing `mirror` / `mounts` TypeBox blocks | role-match |
| `src/config/load.ts` | config | — | `src/collections/definition.ts` semantic checks | role-match |
| `src/collections/definition.ts` | config | — | `OPERATOR_GRANTS` + `RESERVED_COLLECTION_NAMES` | exact |
| `src/auth/api-keys.ts` | middleware | request-response | existing `requireGrant` | exact |
| `src/http/docs.ts` | route | — | existing collection OpenAPI registration | role-match |
| `README.md` | config | — | existing mirror/docs sections | partial |
| `.planning/REQUIREMENTS.md` | config | — | N/A (planning doc) | — |
| Example config YAML | config | — | `test/helpers/collections-app.ts` YAML builder | role-match |

## Pattern Assignments

### `src/content/routes.ts` (route, request-response)

**Analog:** `src/collections/routes.ts` (CRUD plugin) + `src/mirror/routes.ts` (operator POST at app root)

**Imports pattern** (lines 1-14, collections):

```typescript
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Db } from "mongodb";
import {
	ConfigKeyStore,
	type KeyStore,
	principalOf,
	requireGrant,
} from "../auth/api-keys.ts";
import type { Config } from "../config/schema.ts";
import { PROBLEM_JSON, problem } from "../http/logging.ts";
```

**Problem+json reject helper** (lines 54-61, collections):

```typescript
function reject(
	reply: FastifyReply,
	status: number,
	errors?: readonly { keyword: string; pointer?: string }[],
) {
	return reply.status(status).type(PROBLEM_JSON).send(problem(status, errors));
}
```

**Grant hook per operation** (lines 170-173, collections; mirror uses same hook at lines 18-28):

```typescript
const guard = (operation: string, policy: string) =>
	policy === "apiKey"
		? { onRequest: requireGrant(keyStore, name, operation) }
		: { onRequest: limited };
```

```typescript
app.post(
	"/mirror",
	{ onRequest: requireGrant(options.keyStore, "mirror", "rebuild") },
	async (request, reply) => { /* ... */ },
);
```

For content: mount-scoped reads use `requireGrant(keyStore, mountName, "read")` or `{mount}:read` exact grant (extend `src/auth/api-keys.ts`). Operator `POST /cache/refresh` mirrors mirror rebuild — root-level route, grant `cache:refresh`.

**Encapsulated plugin + `/v1` prefix** (lines 141-167, 413-414, collections):

```typescript
app.register(
	async (scope) => {
		scope.addHook("onRequest", originGuard(definition.cors?.origins ?? []));
		// ... routes ...
	},
	{ prefix: `/v1/${name}` },
);
```

Content plugin should register under `/v1` without shadowing collection plugins: only paths that are configured mount names (validated at startup in `definition.ts`). Use `MountView` for `list` / `stat` / `read`, not raw adapter.

**List response shape** (lines 264-290, collections — DTO for listing JSON):

```typescript
return {
	items: items.map(toRecord),
	nextCursor:
		hasMore && last !== undefined
			? encodeCursor({ /* ... */ })
			: null,
};
```

**ETag on GET** (lines 295-306, collections):

```typescript
reply.header("etag", etag(found._v));
return toRecord(found);
```

Use Drive/composite ETags from `src/content/etag.ts`; implement `If-None-Match` → 304 in read preHandler (collections only uses If-Match on writes today).

**Cache-Control by principal** — mirror status sets `no-store` (lines 21-22, `src/mirror/routes.ts`):

```typescript
return reply.header("cache-control", "no-store").send({ collections });
```

Content: `principalOf(request)` → `public, max-age=…` vs `private, no-cache` (D-24).

---

### `src/content/cache-store.ts` (store, CRUD)

**Analog:** `src/collections/store.ts`

**Imports + collection naming** (lines 1-22, store):

```typescript
import type { Db, Document, Filter } from "mongodb";

export class RecordStore {
	readonly #db: Db;

	constructor(db: Db) {
		this.#db = db;
	}

	#records(name: string) {
		return this.#db.collection<RecordDocument>(`records_${name}`);
	}
```

Content cache: single Mongo collection `content_cache` (RESEARCH), keyed by `(mount, path, representation)`. Use `findOneAndUpdate` with `upsert` for refresh wins (same style as `replace` lines 56-73).

---

### `src/content/cache-service.ts` (service, transform)

**Analog:** `src/storage/drive-health.ts` (stale serve + background refresh) + `src/mirror/state.ts` (Mongo metadata)

**Drive-health-gated stale serve + single-flight probe** (lines 11-57, `drive-health.ts`):

```typescript
/**
 * Drive state from a cached, single-flight probe. state() never awaits: it
 * returns the cached value and, when none is fresh and none is running, starts
 * one probe in the background.
 */
export function createDriveHealth(options: DriveHealthOptions): {
	state(): DriveState;
} {
	// ...
	let inflight: Promise<void> | undefined;
	// ...
	return {
		state() {
			const stale = checkedAt === undefined || now() - checkedAt >= ttlMs;
			if (inflight === undefined && stale) {
				inflight = new Promise<unknown>((resolve) => resolve(probe())).then(
					() => settle("up"),
					(err: unknown) => settle(stateOf(err), err),
				);
			}
			return current;
		},
	};
}
```

Cache service: if `driveHealth.state() !== "up"`, return last Mongo payload even past TTL (D-15). If Drive is up and parse fails, surface D-13 immediately — no stale parse.

**Mongo upsert pattern** (lines 47-60, `mirror/state.ts`):

```typescript
await this.#collection.updateOne(
	{ _id: name },
	{
		$inc: { dirtySeq: 1 },
		$max: { dueAt },
		$min: { pendingSince: now },
		$setOnInsert: { mirroredSeq: 0 },
	},
	{ upsert: true },
);
```

Map to cache fields: `driveEtag`, `expiresAt`, `payload`, `checkedAt`, `parserVersion`.

---

### `src/content/single-flight.ts` (utility, pub-sub)

**Analog:** `src/storage/drive-health.ts` (`inflight` promise) + optional `src/mirror/lease.ts` for multi-replica

**In-process single-flight** — same `inflight` variable pattern as drive-health (lines 29-52 above).

**Mongo lease (optional cross-host)** (lines 13-48, `lease.ts`):

```typescript
export class MirrorLease {
	async acquire(name: string): Promise<{ token: number } | null> {
		const doc = await this.#collection.findOneAndUpdate(
			{
				_id: name,
				$or: [
					{ expiresAt: { $lte: now } },
					{ expiresAt: { $exists: false } },
				],
			},
			{
				$set: { owner: this.#owner, expiresAt },
				$inc: { token: 1 },
			},
			{ upsert: true, returnDocument: "after" },
		);
```

Lease id pattern: `content_refresh:{mount}:{path}` per RESEARCH.

---

### `src/content/etag.ts` (utility, transform)

**Analog:** `src/collections/routes.ts` (`etag()` helper) + `src/collections/if-match.ts`

**Strong ETag format on responses** (line 77, collections):

```typescript
const etag = (version: number): string => `"${version}"`;
```

Content uses Drive `StatEntry.etag` and composite hash `driveEtag + representation + parserVersion` (RESEARCH Pattern 3).

**If-Match parsing style** (lines 1-21, `if-match.ts`) — reuse strict comparison mindset for `If-None-Match`:

```typescript
const STRONG_TAG = /^"(\d{1,15})"$/;

export function parseIfMatch(header: string | undefined): IfMatch | undefined {
	if (header === undefined) return undefined;
	if (header.trim() === "*") return { any: true };
	// ...
}
```

Implement `parseIfNoneMatch` / composite tag compare alongside; OX ETag strings per `docs/ox-webdav-compatibility.md`.

---

### `src/content/zip-limits.ts` (utility, transform)

**Analog:** _(none — hand-rolled EOCD scan per RESEARCH)_

**Size cap alignment** (`src/storage/adapter.ts` lines 3-4):

```typescript
export const DEFAULT_MAX_READ_BYTES = 25 * 1024 * 1024;
```

Stat `size` before `read()`; reject when over `limits.maxFileBytes`; run EOCD scan before `exceljs` / mammoth.

---

### `src/content/xlsx-read.ts` (service, file-I/O)

**Analog:** `test/helpers/mirror.ts` (`readRows`) — only in-repo ExcelJS **read** pattern; write stays in `src/mirror/workbook.ts`

**ExcelJS load + row iteration** (lines 105-146, `test/helpers/mirror.ts`):

```typescript
export async function readRows(
	buffer: Buffer,
	sheetName?: string,
): Promise<{ sheet: string; rows: unknown[][]; cells: MirrorCell[][] }> {
	const workbook = new ExcelJS.Workbook();
	await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
	const sheet =
		sheetName === undefined
			? workbook.worksheets[0]
			: workbook.getWorksheet(sheetName);
	// ...
	sheet.eachRow((row) => {
		row.eachCell({ includeEmpty: true }, (cell, col) => {
			const raw = cell.value;
			const value =
				raw !== null &&
				typeof raw === "object" &&
				"result" in raw &&
				typeof (raw as { formula?: string }).formula === "string"
					? (raw as { result: unknown }).result
					: raw;
			// ...
		});
	});
```

Orchestrate `array-join.ts` + `headers.ts`; keep `import ExcelJS` limited to this file and mirror `workbook.ts` (RESEARCH anti-pattern).

---

### `src/content/array-join.ts` (utility, transform)

**Analog:** `src/mirror/columns.ts` + round-trip tests in `test/unit/mirror-workbook-arrays.test.ts`

**Column / array sheet types** (lines 1-50, `columns.ts`):

```typescript
export type Column = {
	header: string;
	path: readonly string[];
	kind: ColumnKind;
};

export type ArraySheetPlan = {
	path: readonly string[];
	sheetCandidate: string;
	columns: ArraySheetColumn[];
	summaryKind: SummaryKind;
	elementTemplates?: ElementSheetTemplate[];
};
```

Inverse mirror array sheets (D-10): tests already exercise `buildWorkbook` → ExcelJS → sheet names (`mirror-workbook-arrays.test.ts` lines 40-60).

---

### `src/content/headers.ts` (utility, transform)

**Analog:** `src/mirror/columns.ts` (`planColumns` / path flattening)

Import `Column`, `ColumnKind`, and path conventions from `columns.ts`. Unflatten dotted headers (D-09), detect duplicates/empty (D-11), emit D-13 partial error envelope (header names only in `errors`, never cell values — same constraint as `problem()` errors in collections).

---

### `src/content/docx-read.ts` (service, file-I/O)

**Analog:** `src/mirror/workbook.ts` (buffer in → structured out; error kind discipline)

**Mirror write pipeline boundary** (lines 1-14, `workbook.ts`):

```typescript
import ExcelJS from "exceljs";
import type { RecordDocument } from "../collections/store.ts";
import {
	planArraySheets,
	planColumns,
} from "./columns.ts";
```

Docx: call `zip-limits` first, then mammoth `convertToHtml` with `externalFileAccess: false`. Image writes via **writable** `MountView` (see `src/storage/mount-view.ts` lines 62-66). Catch image errors without failing whole Markdown response (D-20).

---

### `src/content/markdown.ts` (utility, transform)

**Analog:** _(none)_ — RESEARCH skeleton only; follow turndown + GFM + allow-list link rule (D-17).

---

### `test/helpers/read-app.ts` (test helper, request-response)

**Analog:** `test/helpers/collections-app.ts`

**Start real composition root with generated YAML** (lines 84-95, collections-app):

```typescript
/**
 * Starts the real composition root (`start()`) from a generated config.yaml,
 * against its own MongoDB database on the Compose stack, and drops that
 * database on close.
 */
export async function collectionsApp(
	options: CollectionsAppOptions,
): Promise<CollectionsApp> {
```

Extend options: read mounts, `cache`, `limits`, `images`, grants `{mount}:read` and `cache:refresh`. Reuse `STACK`, `newKey()`, `putMirrorRaw` from `test/helpers/mirror.ts` for WebDAV fixtures.

---

### `test/unit/content-*.test.ts` (test, batch)

**Analog:** `test/unit/if-match.test.ts`

**Table-driven pure function tests** (lines 1-11, if-match):

```typescript
import { describe, expect, it } from "vitest";
import { parseIfMatch } from "../../src/collections/if-match.ts";

describe("parseIfMatch", () => {
	it("gives undefined for an absent header", () => {
		expect(parsed(undefined)).toBe("undefined");
	});
```

Apply to `headers.ts`, `zip-limits.ts`, `markdown.ts`, `array-join.ts` — no Drive, no Mongo.

---

### `test/integration/read-*.test.ts` (test, request-response)

**Analog:** `test/integration/collections-canary.test.ts`

**Compose + `collectionsApp` + canary hygiene** (lines 1-11, collections-canary):

```typescript
import {
	type CollectionsApp,
	collectionsApp,
	newKey,
} from "../helpers/collections-app.ts";

const CANARY = "CANARY-7f3a@example.invalid";
const CANARY_PATTERN = /canary-7f3a/i;
```

Cover 304, stale-if-error, auth problem+json, Cache-Control, log canary (no paths/cell values).

---

### Modified wiring files

#### `src/app.ts`

**Analog:** existing `mirror` / `collections` optional blocks (lines 13-59):

```typescript
export interface AppOptions {
	collections?: { config: Config; db: Db; keyStore?: KeyStore; mirrorState?: MirrorStateStore };
	mirror?: { keyStore: KeyStore; state: MirrorStateStore; names: string[] };
}
// ...
if (options.mirror) {
	registerMirrorRoutes(app, options.mirror);
}
if (options.collections) registerCollections(app, options.collections);
```

Add `content?: { /* config, db, mounts, cacheService, driveHealth, keyStore */ }` and register `registerContentRoutes` only when `role !== "worker"`.

#### `src/server.ts`

**Analog:** lines 59-98 — wire `createDriveHealth`, `buildApp`, `ConfigKeyStore`, `openMount` for writable image mount:

```typescript
driveHealth = createDriveHealth({
	probe: () => adapter.stat(mounts.get(firstMount).root),
	log: app.log,
});
```

Construct `ContentCacheStore` + `ContentCacheService` here; pass into `buildApp`.

#### `src/collections/definition.ts`

**Analog:** `RESERVED_COLLECTION_NAMES` (lines 13-22) and `OPERATOR_GRANTS` (lines 42-46):

```typescript
export const RESERVED_COLLECTION_NAMES: ReadonlySet<string> = new Set([
	"files", "sheets", "documents", "mirror", "admin", "docs", "health", "ready", "v1",
]);

export const OPERATOR_GRANTS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	["mirror", new Set(["status", "rebuild"])],
]);
```

Add `"cache"` to reserved names; extend `OPERATOR_GRANTS` with `cache → refresh`; validate mount/collection name clash (D-02).

#### `src/auth/api-keys.ts`

**Analog:** `requireGrant` (lines 76-100) — extend grants for `{mount}:read` exact match without changing timing-safe compare loop.

#### `src/config/schema.ts` / `src/config/load.ts`

**Analog:** existing `mounts`, `mirror` TypeBox blocks and semantic validation in `definition.ts` — add `cache`, `limits`, `images`, per-mount `policy` / `ttl`.

#### `src/collections/indexes.ts`

**Analog:** `ensureIndexes` + TTL index on `content_cache.expiresAt` (same style as `_idempotency` TTL, lines 24-28).

---

## Shared Patterns

### Authentication and grants

**Source:** `src/auth/api-keys.ts`
**Apply to:** `src/content/routes.ts`, operator refresh

```typescript
export function requireGrant(
	keyStore: KeyStore,
	collection: string,
	operation: string,
) {
	return async (request: FastifyRequest, reply: FastifyReply) => {
		const token = bearerToken(request.headers.authorization);
		const key = token === null ? null : await keyStore.resolve(token);
		if (key === null) {
			return reply
				.status(401)
				.header("www-authenticate", "Bearer")
				.type(PROBLEM_JSON)
				.send(problem(401));
		}
		if (!key.grants.has(`${collection}:${operation}`)) {
			return reply.status(403).type(PROBLEM_JSON).send(problem(403));
		}
		principals.set(request, key.name);
		return undefined;
	};
}
```

### Problem+json (401/403/404)

**Source:** `src/http/logging.ts`
**Apply to:** All content routes except D-13 parse envelopes

```typescript
export const PROBLEM_JSON = "application/problem+json";

export function problem(
	status: number,
	errors?: readonly { keyword: string; pointer?: string }[],
) {
	return {
		type: "about:blank",
		title: STATUS_CODES[status] ?? "Error",
		status,
		...(errors === undefined ? {} : { errors }),
	};
}
```

### Storage I/O

**Source:** `src/storage/mount-view.ts`
**Apply to:** All Drive reads/writes in content layer

```typescript
async stat(rel: string): Promise<StatEntry> {
	return this.#adapter.stat(this.#mounts.resolve(this.name, rel));
}

async read(rel: string, opts?: ReadOptions): Promise<Buffer> {
	return this.#adapter.read(this.#mounts.resolve(this.name, rel), opts);
}
```

`StatEntry.etag` is the cache validator (`src/storage/adapter.ts`).

### Logging (no PII)

**Source:** `src/http/logging.ts` serializers
**Apply to:** All new routes — never log paths, bodies, or cell values; mirror `serializeError` fields only.

### Fastify app composition

**Source:** `src/app.ts` + `src/server.ts`
**Apply to:** Plugin registration, `role === "worker"` excludes API routes.

---

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `src/content/zip-limits.ts` | utility | transform | EOCD-only scan is new; only size cap exists on adapter |
| `src/content/markdown.ts` | utility | transform | No HTML→Markdown pipeline in repo yet |
| `src/content/docx-read.ts` | service | file-I/O | mammoth/turndown not present; use RESEARCH code examples |
| `.planning/REQUIREMENTS.md` | config | — | Planning artifact, not code pattern |

---

## Metadata

**Analog search scope:** `src/{collections,mirror,storage,auth,http,config,db}`, `test/{helpers,unit,integration}`
**Files scanned:** ~45 TypeScript sources + phase docs
**Pattern extraction date:** 2026-11-29
**Tracked-source check:** Analog paths cited above verified with `git ls-files` (e.g. `src/collections/routes.ts`, `src/mirror/routes.ts`, `src/storage/drive-health.ts`, `test/helpers/collections-app.ts`).