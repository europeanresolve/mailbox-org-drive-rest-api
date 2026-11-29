# Plan 04-01 — config contract decisions (Task 1)

Recorded from user checkpoint answers (2026-11-29).

| Question | Choice | Summary |
|----------|--------|---------|
| (1) Config key names and units | **A** | Integer seconds/bytes in key names: `mounts.<name>.policy`, `ttlSeconds`, `rateLimit`, `cors`; top-level `cache.ttlSeconds`, `limits.*`, `images.mount`. |
| (2) Read-mount browser origins (SEC-04) | **a** | Per-mount `cors.origins` allow-list; `originGuard` + `@fastify/cors` same as collections. |
| (3) Plain download read mode (D-25) | **buffered** | `MountView.read` per request, capped by `maxDownloadBytes`; plan 04-07 stays as written. |

These names are published in Task 2 (`src/config/schema.ts`) and reused by plans 04-02 onward.