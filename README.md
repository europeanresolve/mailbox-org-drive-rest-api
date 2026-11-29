# mailbox-org-drive-rest-api

A self-hostable REST API that puts a **mailbox.org Drive** (or another WebDAV store) behind clean JSON endpoints:

- **Collections** — create, read, update and delete JSON records, validated against a JSON Schema, stored in MongoDB and mirrored to `.xlsx` workbooks on the Drive so people can open them in a spreadsheet.
- **Sheets** — expose an `.xlsx` file kept on the Drive as read-only JSON (for example a list of articles that staff edit by hand).
- **Documents** — serve `.docx` files from the Drive as Markdown.
- **Files** — list and download files from allow-listed Drive folders.
- *Later:* an S3-compatible object API for larger files.

> **Unofficial project.** Not affiliated with, endorsed by or supported by mailbox.org / Heinlein Support GmbH or Open-Xchange. "mailbox.org" is used only to describe compatibility.

> **Status: pre-alpha.** Collections with API keys, anonymous form submission, the spreadsheet mirror worker and read-only content mounts are implemented. OIDC and object storage remain later milestones. Planning artefacts live in [`.planning/`](.planning/).

---

## Why

Small organisations that already pay for a privacy-respecting mailbox.org account have Drive storage that staff use every day. This project lets a website or internal tool use that same storage:

- form submissions land in a spreadsheet staff can open, without anyone running a CMS;
- content that staff edit in Drive (spreadsheets, Word documents) can be published through an API;
- data stays with the organisation's existing provider.

The API is **generic**: nothing in this repository is specific to any one organisation. Each deployment describes its own collections, folders and access rules in a config file.

## Architecture

```mermaid
flowchart LR
  C[Clients<br/>website, internal tools] --> G[API gateway<br/>e.g. Kong: rate limits]
  I[OIDC provider<br/>e.g. Keycloak] -. tokens .-> C
  G --> A[mailbox-org-drive-rest-api]
  A <--> M[(MongoDB<br/>system of record + cache)]
  A <-->|WebDAV| D[(mailbox.org Drive)]
```

| Data | Source of truth | Direction |
|------|-----------------|-----------|
| Collection records (e.g. form responses) | MongoDB | API writes to MongoDB, then a single background writer regenerates the `.xlsx` mirror on the Drive. The mirror is **read-only for people**. |
| Sheets (e.g. a newsfeed index) | Drive `.xlsx` | Staff edit on the Drive; the API reads and caches it in MongoDB, refreshing when the file's ETag changes. |
| Documents (`.docx`) | Drive | Staff edit on the Drive; the API converts to Markdown on request and caches the result per file version. |
| Files | Drive | Read-only passthrough from allow-listed folders. |

Why MongoDB in front of the Drive: WebDAV has no transactions, so two writers updating one workbook can silently lose a record, and reading the Drive on every request is slow. MongoDB keeps writes safe and reads fast; the Drive stays the place people work.

## Concepts (planned)

- **Mount** — a named, allow-listed folder on the Drive, with `read` or `read-write` mode. The API can never reach outside its mounts.
- **Collection** — a named set of JSON records with a JSON Schema, an access policy and an optional `.xlsx` mirror on a mount.
- **Sheet** — a named `.xlsx` file (and worksheet) on a mount, exposed as JSON rows.
- **Access policy** — per collection and per operation: `anonymous`, `apiKey` or `oidc` (OIDC arrives in a later milestone).

### Example configuration

A complete, loadable example with every collection key is [`config/config.example.yaml`](config/config.example.yaml). In short:

```yaml
storage:
  webdav:
    url: ${WEBDAV_URL}
    username: ${WEBDAV_USERNAME}
    password: ${WEBDAV_APP_PASSWORD}

mongo:
  uri: ${MONGO_URI}

mounts:
  forms:   { path: "/Userstore/Example Service/forms",   mode: read-write }  # no policy: not served at /v1/forms
  content:
    path: "/Userstore/Example Service/content"
    mode: read
    policy: anonymous   # or apiKey (needs grant content:read)

collections:
  contact:
    schema: { $ref: contact.schema.json }   # or an inline JSON Schema
    operations: { create: anonymous, list: apiKey, get: apiKey, delete: apiKey }
    indexes: [topic]                        # fields list may filter and sort on
    honeypot: website                       # hidden form field that only bots fill
    cors: { origins: ["https://www.example.org"] }
    rateLimit: { max: 10, windowSeconds: 60 }
    bodyLimit: 16384

apiKeys:
  - name: website-backend
    hash: "<output of pnpm keygen>"
    grants: ["contact:list", "contact:get", "contact:delete"]
```

Read-only content is served per **mount** (only mounts with a `policy` are exposed):

```
GET /v1/{mount}/           # list folder (trailing /)
GET /v1/{mount}/{path}     # workbook, sheet, .docx, download, image
POST /cache/refresh        # operator refresh (grant cache:refresh)
```

Worksheet JSON: `GET /v1/{mount}/path/to/file.xlsx/{sheet-name}`. Document images: `GET /v1/{mount}/path/to/file.docx/images/{n}.{ext}`. Append `?download` for raw bytes.

## Collections

A collection is a set of JSON records defined entirely in config. Startup fails, with every problem listed at once, if a definition is invalid. Each operation has a policy, `anonymous` or `apiKey`; an operation that is not listed does not exist and answers `404`.

> **Warning: `get: anonymous` or `list: anonymous` exposes every record to anyone who can reach the API.** Records from a contact form are personal data. Use `anonymous` for `create` only, unless the records are meant to be public.

### Routes

| Operation | Route | Success |
|-----------|-------|---------|
| `create` | `POST /v1/{name}` | `201`, `ETag` |
| `list` | `GET /v1/{name}` | `200`, `{ items, nextCursor }` |
| `get` | `GET /v1/{name}/{id}` | `200`, `ETag` |
| `replace` | `PUT /v1/{name}/{id}` | `200`, `ETag` |
| `patch` | `PATCH /v1/{name}/{id}` (`application/merge-patch+json`) | `200`, `ETag` |
| `delete` | `DELETE /v1/{name}/{id}` | `204` |

A record is `{ ...your fields, id, createdAt, updatedAt }`. The `id` is a server-generated UUID. An anonymous `create` answers only `{ id, createdAt }`, so a visitor never sees fields they did not send. Bodies must be `application/json`; every body is validated against the collection's JSON Schema and is never coerced, stripped or defaulted. `PUT` replaces the whole record; `PATCH` applies an RFC 7396 merge patch and validates the merged result.

### Status codes

Every error is `application/problem+json` with fixed text. A `400` lists JSON Schema keywords and pointers to declared fields, never a submitted value.

| Status | When |
|--------|------|
| `400` | The body or the list query is invalid |
| `401` | A key is required and missing or unknown |
| `403` | The key lacks the grant (`<collection>:<operation>`), or the `Origin` is not on the collection's `cors.origins` |
| `404` | No such record, route or operation |
| `409` | An `Idempotency-Key` request is still in flight, or a `PATCH` kept losing a race with another writer |
| `412` | `If-Match` does not match the record's current version |
| `413` | The body is over the collection's `bodyLimit` |
| `415` | The `Content-Type` is not the one the operation takes |
| `422` | An `Idempotency-Key` was used before with another body or another API key |
| `429` | The per-IP rate limit of an anonymous operation is spent; see `Retry-After` |

### List, filters and paging

`GET /v1/{name}` returns `{ items, nextCursor }`, newest first.

- Filter on `createdAt`, `updatedAt` and the fields in `indexes`: `?topic=billing`, or a range with `.gt`, `.gte`, `.lt`, `.lte`: `?createdAt.gte=2026-11-01`. Dates are ISO 8601, a day or a date-time with a zone. A key may appear once.
- Order with `sort=topic` or `sort=-createdAt` (the default). Only the filterable fields can be sorted on.
- Page with `limit` (1 to 200, default 50) and `cursor`: pass the previous `nextCursor` until it is `null`. A cursor only works with the sort it came from.
- An unknown parameter, a filter on a field that is not indexed, or a malformed value gives `400`.

### If-Match

A `create`, `get`, `replace` or `patch` response sets an `ETag` holding the record's version, such as `"3"`. Send it back as `If-Match` on `PUT` or `PATCH` to change the record only if nobody else has: a stale version gives `412` and changes nothing. `If-Match: *` matches any existing record. A weak, unquoted or malformed value never matches, so it gives `412` rather than overwriting. Without the header, a `PUT` is last-writer-wins.

### Idempotency-Key

Send an `Idempotency-Key` header (1 to 255 visible ASCII characters, for example a random UUID) on `POST` so a retry after a timeout cannot store a record twice:

- the same key and body returns the original status, `ETag` and body, and stores nothing new;
- the same key with another body, or from another API key, gives `422`;
- a retry while the first request is still running gives `409`; try again in a moment;
- keys are scoped to a collection and kept for 24 hours; deleting a record also deletes the key entry that holds its data;
- the key is stored only as a hash and is never logged.

The header is ignored on every other operation.

### Honeypot

Add a hidden field to the form (`display: none`, no autocomplete) and name it in `honeypot`. People never fill it; bots do. A submission with that field filled gets a normal-looking `201` with a made-up `id` and nothing is stored. An empty value is accepted and dropped. The field must not appear in the schema.

### API keys

```sh
pnpm keygen              # in the container image: node dist/keygen.js
# key: mdra_...          give to the caller, shown once, stored nowhere
# hash: 3f9a...          paste into apiKeys[].hash in the config
```

Callers send `Authorization: Bearer <key>`. Only the SHA-256 hash is in the config, compared in constant time. List two entries in `apiKeys` while rotating, then remove the old one. Grants are exact `<collection>:<operation>` pairs without wildcards, and an operation with no grant is denied.

### OpenAPI document and UI

Set `server.docs: true` to serve an OpenAPI 3.1 document at `/docs/json` and an interactive UI at `/docs`. The document is generated from the config, so it lists exactly the collections and operations this deployment allows, with each collection's schema, the `Idempotency-Key` and `If-Match` headers and the problem responses. The UI's assets are served by the API itself; nothing loads from a CDN.

It is **off by default**: the document reveals collection names and schemas to anyone who can reach `/docs`. Turn it on for development, or in production restrict the `docs` route at the gateway (see [`deploy/kong.yml`](deploy/kong.yml)).

## Spreadsheet mirror

Each collection with a `mirror` block gets a **read-only-for-people** `.xlsx` workbook on a dedicated read-write mount. MongoDB stays the system of record; one background writer regenerates the file after API writes. Staff open the workbook on the Drive; the API does not serve spreadsheet bytes on collection routes.

### Configuration

The mirror block is **required** once any collection is defined:

```yaml
mounts:
  forms: { path: "/Userstore/Example Service/forms", mode: read-write }  # dedicated mirror folder
mirror:
  mount: forms
  # debounceSeconds: 15
  # maxWaitSeconds: 180
  # reconcileMinutes: 15
  # maxCellLength: 32767
```

Use a **dedicated read-write mount** that is not reused for uploads staff edit by hand. The worker overwrites `<collection>.xlsx` on every successful pass; anything else in that folder can be replaced.

Defaults: 15 s debounce after the last write, 180 s maximum debounce, reconcile every 15 minutes, 32 767 characters per cell. See [`config/config.example.yaml`](config/config.example.yaml) for comments on operator API keys (`mirror:status`, `mirror:rebuild`).

### File layout

| Item | Rule |
|------|------|
| Path | `<collection>.xlsx` at the mirror mount root; nested collection names use subfolders (e.g. `events/2026/signups.xlsx`). |
| Main sheet | Named like the collection (flat names) or a safe worksheet title for nested names. |
| Columns | `id`, schema fields in definition order, then `createdAt` and `updatedAt` (UTC ISO 8601). |
| Rows | Newest first by `createdAt`, then `id`. |
| Long text | Values longer than `maxCellLength` are truncated with a `…[truncated]` suffix; the worker logs a count, never the value. |

### Arrays

Array fields get **item sheets** (one row per element) and optional **element sheets** for object arrays. The main sheet holds `TEXTJOIN` and `COUNTIF` summary columns that point at those sheets. If someone sorts an item sheet in Drive, the summary formulas can point at the wrong rows until the next regeneration — open the regenerated `.xlsx` rather than relying on a manually sorted sheet.

### Safety

- Formula-like text (leading `=`, `+`, `-`, `@`) is stored as **plain text**, not as a live formula.
- Illegal XML characters are stripped before write.
- **CSV caution:** if staff export the mirror folder to CSV and reopen it in a spreadsheet, formula-like strings may be evaluated. Prefer opening the `.xlsx` directly.

### Writes and versions

The worker always **PUT**s the same file path, so share links and file identity stay stable. Every PUT creates a new OX version. Unchanged content (same hash and ETag) skips the upload.

### Timing and health

Debounced uploads share one worker per process. **Reconciliation** runs on worker boot and every `reconcileMinutes`. Drive outages use exponential backoff on mirror passes; **`/ready` still follows MongoDB only** — a stuck mirror does not flip readiness.

### Operator API

Bearer API keys with explicit grants (no wildcards):

| Route | Grant | Success |
|-------|-------|---------|
| `GET /mirror/status` | `mirror:status` | `200` — per-collection `lastMirroredAt`, lag, pending writes, failures, `lastError`, `nextAttemptAt`, external change counters (no record values). |
| `POST /mirror` | `mirror:rebuild` | `202` — force regeneration; optional `?collection=` for one collection. |

These routes are available on **every role** that runs with a mirror block (`api`, `worker`, `all`). Documented in OpenAPI when `server.docs: true`.


## Read-only content

Mounts with a `policy` (`anonymous` or `apiKey`) expose Drive folders at `/v1/{mount}/`. A mount **without** `policy` is never served. An `apiKey` mount needs an exact grant `<mount>:read`. Operators with `cache:refresh` may `POST /cache/refresh` with `{ "mount", "path" }` to force a re-parse.

### Configuration

Example (see [`config/config.example.yaml`](config/config.example.yaml) for comments on cache, limits and images):

```yaml
mounts:
  forms: { path: "/Userstore/Example Service/forms", mode: read-write }  # no policy: unserved
  content:
    path: "/Userstore/Example Service/content"
    mode: read
    policy: anonymous
    # rateLimit: { max: 120, windowSeconds: 60 }   # per client IP (anonymous only)
    # cors:
    #   origins: ["https://www.example.org"]       # CORS option a: without it, any Origin → 403

# cache:
#   ttlSeconds: 300                                # default; per-mount ttlSeconds overrides

# limits:
#   maxFileBytes: 10485760
#   maxUncompressedBytes: 104857600
#   maxCompressionRatio: 100
#   maxDownloadBytes: 26214400

# images:
#   mount: assets                                  # read-write; paths under
#   # <images mount>/<source mount>/<doc path>.images/
```

Startup logs a **warning** if the `images` mount is `anonymous` (`mount.ANONYMOUS_IMAGES`), because extracted images inherit that exposure. Serving a policy on the **mirror** mount publishes every collection workbook — keep the mirror mount unserved unless that exposure is intended.

### Responses and caching

| Shape | Typical URL | JSON body |
|-------|-------------|-----------|
| Listing | `GET /v1/{mount}/folder/` | `{ items, nextCursor }` |
| Workbook | `GET /v1/{mount}/file.xlsx` | `{ items: [{ name, rowCount, items }], nextCursor }` |
| Sheet | `GET /v1/{mount}/file.xlsx/{sheet}` | `{ name, rowCount, items, nextCursor }` |
| Document | `GET /v1/{mount}/file.docx` | `{ name, markdown }` |
| Download | `GET /v1/{mount}/path?download` | `application/octet-stream` attachment with `nosniff` |
| Image | `GET /v1/{mount}/file.docx/images/n.png` | `image/*` bytes |

Every successful JSON or binary response carries `ETag` and `Cache-Control`. Send `If-None-Match` for `304`. While **Drive is unreachable**, the last good cached payload may still be served (`stale-if-error`). When Drive is up, a file that fails to parse is reported at once (HTTP `500` with a fixed error envelope, not the previous good version).

**Single-flight refresh** holds **per API instance**: with one API container, one Drive refresh runs per expired cache entry; with **N** replicas, up to **N** refreshes may run for the same expiry (bounded by replica count, not request count).

### Limits

`limits.maxFileBytes`, `maxUncompressedBytes`, `maxCompressionRatio` and `maxDownloadBytes` are checked before parsing. Oversized archives or downloads fail with fixed error text.

Beyond `limits.maxDownloadBytes`, the app does not bound memory held for **slow clients**. Deployments serving downloads from anonymous mounts should put a response-buffering or send-time-limiting reverse proxy in front.

### Names and exposure

Files and folders whose names are not in Unicode **NFC** form (macOS often writes NFD) appear in listings with an `error` marker and no `sheets`, and cannot be read; a request for such a name reaches the NFC-named twin when one exists, else `404`. Rename the file on the Drive to fix it.

**Every sheet and column** in an `.xlsx` is exposed, including hidden sheets and columns; visibility filtering is deferred. **Embedded `.docx` images** go to a configured `images.mount` when set, else are dropped while keeping alt text in Markdown. Word **comments** and **tracked deletions** are not published. Mammoth currently leaves some `w:vanish` runs visible in Markdown (observed in plan 04-06).

> **Warning:** Do not put personal data on an `anonymous` read mount. Anyone who can reach the API can read it.

## Security model

- **Use a dedicated Drive account for the API.** A WebDAV app password unlocks that account's whole Drive, so the API should run as its own account. People share only the folders it needs into that account. Sensitive material never lives in it.
- **Mounts are allow-lists**; paths are normalised and checked to block path traversal.
- **Anonymous endpoints** (e.g. public form submission) rely on schema validation, payload size and content-type limits, a honeypot field, a per-IP rate limit, a CORS allow-list and the gateway. See [Anonymous form submission](#anonymous-form-submission).
- **Secrets** come from environment variables or a secret store, never from the repository.
- **Personal data:** collection records may be personal data under the GDPR. Deployers are responsible for a lawful basis, retention and a data processing agreement with their storage provider (for mailbox.org, Heinlein Support GmbH offers one under Art. 28 GDPR).

### Anonymous form submission

The API does **not** verify CAPTCHAs. That is the caller's job. If a form needs one, the website's own backend checks it (for example with a Turnstile, hCaptcha or reCAPTCHA-style `siteverify` call) and then creates the record with an `apiKey` create, instead of letting the browser post anonymously.

An anonymous create endpoint is protected by:

- strict schema validation (no coercion, no extra properties, required `maxLength` on strings);
- a body size limit and a `Content-Type: application/json` requirement;
- a honeypot field: a submission that fills it is silently discarded;
- a per-IP rate limit inside the API;
- a CORS allow-list of origins per collection;
- the gateway in front (see below).

### Gateway (Kong)

The API works without a gateway. If you run Kong, [`deploy/kong.yml`](deploy/kong.yml) is a reference DB-less config (tested with `kong:3.9.5`). It routes `/v1`, `/health`, `/ready` and `/docs` to the API, rate-limits per client IP (stricter on anonymous-capable `POST /v1` routes), caps the body size on those routes, and logs one JSON line per request with only the method, route name and status. The limits are examples; tune them.

Run Kong with these settings (also listed at the top of the file):

```sh
docker run -d --name kong \
  -e KONG_DATABASE=off \
  -e KONG_DECLARATIVE_CONFIG=/etc/kong/kong.yml \
  -e KONG_PROXY_ACCESS_LOG=off \
  -e KONG_ADMIN_LISTEN=off \
  -e KONG_ANONYMOUS_REPORTS=off \
  -v "$PWD/deploy/kong.yml:/etc/kong/kong.yml:ro" \
  -p 8000:8000 \
  kong:3.9.5
```

- `KONG_PROXY_ACCESS_LOG=off` is required: Kong's nginx access log writes the raw request line, including the query string, which can hold personal data.
- The config expects the API at `http://api:3000`; change the service URL to match your network.

**Pair Kong with `server.trustProxy`.** Behind Kong every request reaches the API from Kong's address, so the API's per-IP rate limit would put all clients in one bucket. Set `server.trustProxy` to Kong's address or CIDR, and nothing else: it does not restrict who may call the API, it only decides whose `X-Forwarded-For` header is believed. A header from any other peer is ignored, so a client cannot forge its IP.

`deploy/kong-check.sh` is a behavioural check (needs Docker and Node; not part of CI). It asks Kong to parse the file, then starts Kong against a stub upstream, sends a request with a canary string in the path, query, a header and the body, and fails if any Kong log line contains the canary or the client address. It also checks that the per-IP limit returns `429`.

```sh
bash deploy/kong-check.sh
```

### GDPR erasure (planned)

Overwriting a file on the Drive keeps its old versions, and deleted files go to the Drive trash. So an erasure is **not** simply "delete the record and regenerate the spreadsheet". The planned procedure:

1. Hard-delete the record in MongoDB.
2. **Delete** the `.xlsx` mirror (never overwrite it).
3. Purge it from the trash and remove its old versions. This probably uses the Open-Xchange HTTP API, because plain WebDAV may not reach the trash; otherwise it becomes a documented manual step.
4. Regenerate a fresh mirror with no version history.
5. Record the erased ID so the erasure is applied again if a database backup is restored.

Copies people have downloaded, and database backups, are outside the API's reach and belong in the deployer's own procedures.

## Tech stack (planned)

Node.js (LTS) · TypeScript · Fastify · JSON Schema (Ajv/TypeBox) · MongoDB · `webdav` client · `exceljs` · `mammoth` + `turndown` (`.docx` → HTML → Markdown) · Vitest · Docker Compose for local development (MongoDB plus a local WebDAV server, so tests never touch a real Drive).

## Local development

Prerequisites: Node 26 and Docker with Compose v2.

```sh
npm install -g pnpm@12.21.0   # the version pinned in package.json
pnpm install                  # install dependencies
pnpm stack:up                 # start MongoDB and a local WebDAV server
pnpm test                     # unit tests
pnpm test:integration         # integration tests against the local stack
pnpm lint                     # Biome lint and format check
pnpm typecheck                # tsc --noEmit
pnpm build                    # compile to dist/
pnpm stack:down               # stop the stack and discard its data
```


### Roles

One container image runs as **`ROLE=api`**, **`ROLE=worker`** or **`ROLE=all`** (default `all`). Only MongoDB and the Drive WebDAV endpoint are required — no Kong or Keycloak in the container itself.

| Role | Serves | Mirror worker |
|------|--------|----------------|
| `api` | `/v1/*`, operator mirror routes | Marks collections dirty only |
| `worker` | `/health`, `/ready`, operator mirror routes (no `/v1`) | Writes `.xlsx` files |
| `all` | Everything in one process | API + worker together |

```sh
docker run --rm -e ROLE=api -e CONFIG_FILE=/config/config.yaml -e MONGO_URI=… -e WEBDAV_URL=… your-image:tag
docker run --rm -e ROLE=worker -e CONFIG_FILE=/config/config.yaml -e MONGO_URI=… -e WEBDAV_URL=… your-image:tag
docker run --rm -e ROLE=all … your-image:tag   # default when ROLE is unset
```

Use **two containers** when you want the API behind a gateway while the worker keeps writing mirrors, or a single `all` container for small deployments.

- Tests never touch a real Drive; they run against the local WebDAV server from the Compose stack.
- Fixtures hold synthetic data only.

## Roadmap

1. **Foundation** — service skeleton, config loading, WebDAV storage adapter, MongoDB, health check, CI, local dev stack.
2. **Collections** — JSON CRUD with schema validation, access policies (anonymous / API key), `.xlsx` mirror worker, reference gateway config with rate limits. *(Mirror and roles: done in Phase 3.)*
3. **Read-only content** — sheets as JSON, file listing and download, `.docx` → Markdown, caching keyed on ETags.
4. **OIDC and erasure** — validate tokens from an OIDC provider such as Keycloak; role-based access per collection; a GDPR erasure endpoint.
5. **Object storage** — an S3-compatible API for larger files (evaluate an `rclone serve s3` sidecar against a native subset).

## Compatibility and provider notes

The Drive adapter targets the WebDAV endpoint of mailbox.org Drive, which is built on Open-Xchange App Suite. It should work with other WebDAV servers, but only mailbox.org is a target for testing.

Things to know about mailbox.org as a backend (as of November 2026):

- **No published WebDAV rate limits**, and no official support for third-party integrations. The client is deliberately gentle: few requests in flight at once, exponential backoff on `429`/`503`, and reads served from cache rather than from the Drive.
- **No webhooks.** Changes on the Drive are detected by checking ETags on a configurable interval.
- **The terms of service** say nothing about automated WebDAV access. They do let the provider end a contract on two weeks' notice. Because MongoDB is the system of record and storage sits behind an adapter interface, a deployment can move to another backend.
- **WebDAV credentials:** if two-factor authentication is on, use an application password.

## Contributing

Not open for contributions yet. Issues and design feedback are welcome once the first milestone is published.

**Never commit real personal data, credentials or production config.** Use the synthetic fixtures in `test/fixtures/`.

## Licence

Licensed under the [European Union Public Licence v1.2](LICENSE) (EUPL-1.2).
