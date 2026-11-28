# Work packages to feature complete

From the coverage audit of 2026-11-21. `factory/coverage.tsv` holds the per-requirement status and `bun run coverage` checks it. `factory/audit/` holds the audit's notes and the script that proves each open core requirement sits in exactly one package. A worker that closes a requirement updates its row in `coverage.tsv` with the test that proves it.

| Package | Scope | Paths | State |
| --- | --- | --- | --- |
| WP0 | Core operation registry: per-domain `ops/*.ts`, API fixtures, package-boundary test | `packages/core/src/{service,params,boundary,wire,index}.ts`, `tests/unit/boundaries.test.ts`, `tests/api-fixtures/` | Running as `task/core-registry` |
| WP1 | Protocol residuals, DraftShare codec, authority transitions | `packages/protocol/`, reader policy | Merged. Needs a Codex pass on the draft codec and transitions |
| WP2 | Content policy, compile bounds, async compile in core, storage hash check | `packages/content/`, `packages/core/`, Studio adapters | Merged. Content finding 10 (stricter element rules) awaits an owner decision |
| WP3 | Editor fidelity: one Markdown engine for rich mode and publishing, one preview builder, paste, keep-as-literal | `packages/editor/` | Next |
| WP4 | Image pipeline and edition freeze checks | `packages/adapters-browser/src/media/`, `packages/core/src/ops/asset.ts`, `apps/web/src/studio/images.ts` | After WP0 |
| WP5 | Storage lifecycle, project and collection backup, import, delete | `packages/adapters-browser/src/storage/`, `packages/core/src/ops/{project,library}.ts`, `apps/web/src/studio/backup.ts` | After WP0 |
| WP6 | Draft links: `/draft` page and draft import | `packages/core/src/draft-share/`, `apps/web/src/pages/draft.astro`, `apps/web/src/draft/` | After WP0 and WP1 |
| WP7 | Reader catalog, pagination, search, library page | `packages/reader/`, `apps/web/src/reader/`, `apps/web/src/pages/{read,library}.astro` | After WP1 |
| WP8a | Core publishing, catalogs, credentials, RSS policy | `packages/core/src/…`, `packages/core/src/ops/{catalog,credential,publisher}.ts` | After WP0 and WP5 |
| WP8b | Studio publishing, publications and settings pages | `apps/web/src/studio/…`, `apps/web/src/pages/studio/` | After WP8a |
| WP9 | Worker, routes, public docs, discoverability | `apps/web/src/{worker,middleware,surfaces}.ts`, public pages | Merged. Production wrangler profile, prerendering and the service-worker headers remain |
| WP10 | Agent surfaces: `system.describe`, browser bridge, CLI, signer capability contracts | `packages/cli/`, `apps/web/src/bridge/`, `packages/core/src/{ops/system.ts,signer/}` | After WP0 |
| WP11 | Offline service worker, persistence request, update flow | `apps/web/src/sw/`, `apps/web/src/studio/{persistence,update}.ts` | After WP9 |
| WP12 | Accessibility checks, journey suites in root scripts, CI, diagnostics export | root `package.json`, `.github/`, `tests/e2e/` | Late |
| WP13 | Print engine, then browser preview and print dialog | `packages/print/`, `packages/print-browser/`, `apps/web/src/print/` | Engine merged (403 tests). Browser preview and print dialog running as `task/print-browser` |
| WP14 | Factory records and gates | `factory/` | Coordinator, last |

## Shared seams

- Every new operation registers through WP0's registry. The coordinator merges the one-line registrations and the mount points in `Studio.svelte` and the reader `mount.ts`.
- WP8a needs WP5's store changes first: persisted discard, persisted signed-but-uncommitted envelope, receipt lookup by preparation.
- `tests/e2e/journey.ts` belongs to WP8b. `packages/core/test/` existing files belong to WP8a; other packages add new files there.
- WP11 needs WP9's headers and service-worker scope.

## Defects the audit confirmed

- An empty draft prepares as ready (`packages/core/src/freeze.ts` never calls `hasVisibleContent`).
- Rich mode parses with markdown-it and publishing compiles with micromark, so one rich edit can change meaning.
- Retrying a committed preparation with a new request id returns STALE_PREPARATION instead of the stored receipt.
- A discarded preparation is publishable again after a restart.
- Studio reports every WebAuthn failure, including a timeout, as cancelled.
- The editor preview renderer drops `data-language`, asset hashes and heading ids.
- `apps/web/wrangler.jsonc` has only a local profile.

## Needs the owner

- Real iOS and Android devices with platform passkeys, screen-reader review, device performance.
- An unattended production passkey provider for agents. The spec says none is validated.
- Physical A4 and A3 print proofs.
- The production deploy and the scan of the deployed site.
- Decisions listed in the `owner_only` column of `coverage.tsv`.

## Owner addition, 2026-11-22: docs and an OpenAPI description

The owner asked: "Alongside the agentic support, we should provide a way to see docs and the api spec (openapi proper)". WP10 now also delivers an OpenAPI 3.1 document generated from the operation registry and the spec's schemas, served at `/openapi.json`, a readable API reference at `/docs/api` built from the same document, and links to the docs from Studio. The document describes only what answers over HTTP, so WP10 includes the transport it describes.
