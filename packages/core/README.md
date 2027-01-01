# @manifest/core

The local operation service (API.md, MP-API-001). `AuthorService` takes one call envelope and resolves to one result envelope. It dispatches to operation definitions registered by domain modules in `src/ops/`.

## Layout

| Path | Holds |
| --- | --- |
| `src/registry.ts` | `Operation`, `defineOperation`, `OperationMeta`, `ServiceScope` |
| `src/service.ts` | The dispatcher, and `OperationName`, `ParamsOf`, `DataOf` and `AuthorServiceDeps`, all derived from the domain list |
| `src/ops/index.ts` | `DOMAINS`, the list of domain modules |
| `src/ops/<domain>.ts` | One domain: its context type, params parsers and definitions |
| `src/boundary.ts`, `src/envelope.ts` | Envelope checks, structured errors, the protocol-to-API code map |
| `src/publish.ts` | The transaction coordinator: request replay and one ceremony at a time per project |
| `src/params.ts` | Parser combinators |
| `src/deps.ts` | `Host`, everything a host can supply |
| `src/ports/store.ts` | The storage port. The browser adapter satisfies it structurally |
| `tests/api-fixtures/<operation>.json` | Recorded request and response pairs, one file per operation |

## Adding a domain

1. Create `src/ops/<domain>.ts`. Declare the context the handlers need as `Pick<Host, ...>`, and add `ServiceScope` if they publish. Bind it with `const op = defineOperation<MyContext>()`. Then export `myOperations = [op({...}), ...] as const`. Each definition has these parts:
   - `name`: the name from `spec/operations.json`.
   - `meta`: the entry's `surfaces`, `persistentMutation`, `requiresUserGesture`, `requiresPasskey` and `interactionRequirement`, copied exactly. `test/registry.test.ts` compares them.
   - `params`: a parser built from `src/params.ts` that matches the operation's `*_Params` in `api.schema.json`. Export its type with `Parsed<typeof parser>` for your implementation files. Never import `ParamsOf` or `DataOf` inside a domain, because that makes a circular type.
   - `run(ctx, params, call)`: the handler. Throw `fail(...)` from `src/envelope.ts` for expected failures. `call.requestId` is the idempotence key.
   - `available(ctx)`, optional: whether this host can run the operation. `describe()` reports it.
2. Keep new result types in your domain or implementation files, not in `wire.ts`. Callers name them as `DataOf['your.op']`.
3. Register the domain in `src/ops/index.ts`: add one import and one entry in `DOMAINS`. Nothing else in a shared file changes.
4. To get a new host capability, such as a media decoder, add it to your context type as an optional member (`media?: MediaPort`) and gate on it in `available`. `AuthorServiceDeps` picks it up, and `apps/web` keeps compiling until the coordinator wires it. When your handler runs without the capability, it must fail with the matching API code.
5. To get new store methods, declare the interface in `src/ports/<domain>.ts` and require it in your context (`store: StudioStorePort & MyStorePort`). The adapter implements it. Add an assignment from the adapter class to your port in a test so that drift fails `tsc`, as `adapterSatisfiesPort` in `test/registry.test.ts` does.

## Adding fixtures

1. Create `test/fixtures/<domain>.fixtures.ts` that exports `async function record(r: Recorder)`. It runs in a fresh seeded world (`r.w`), with a fixed clock, seeded randomness, a deterministic synthetic signer and in-memory IndexedDB. To give that world a host capability your domain adds, also export `options = { host: { media: ... } }`.
2. Record one case per behavior with `r.call(name, operation, params)`. Use `r.invalid(name, operation, request)` for a request that breaks the schema on purpose. Every registered operation needs at least one successful case. Record only your own domain's operations, and set up the rest with `r.w.data(...)`, so that each fixture file has one owner.
3. Run `bun packages/core/test/fixtures/write.ts`. It rewrites `tests/api-fixtures/`. Commit the JSON files.
4. `test/api-fixtures.test.ts` validates each case against `api.schema.json`, regenerates every file byte for byte, and fails when a registered operation has no fixture. `test/params.test.ts` mutates each fixture request field by field and requires your parser to reject exactly what the schema rejects, at the same path.

If an output cannot validate because the schema has no shape for it, do not add a deviation yourself. Report it to the coordinator, who decides whether it goes into `DEVIATIONS` in `test/schema.ts`.

## Declared deviations

`DEVIATIONS` in `test/schema.ts` names each shape core uses that `api.schema.json` does not accept. Each fixture case records the deviation it shows, or null. The fixture test fails when a case shows a deviation that is not declared, when a declared one no longer appears in any fixture, and when the unpatched spec starts accepting a case that names one.

There are two kinds:

- **Amendments** carry `amends`, a list of patches to schema properties. The coordinator approved them, and each has a row in `factory/amendments.md`. Requests and results are validated against the patched schema, so the amended shape is checked exactly, and `test/params.test.ts` requires each parser to accept the amended shape and nothing wider.
- **Unexpressed shapes** have `amends: null`. The schema has no shape for them, so the result is not validated. Each needs an owner decision.

| Deviation | Kind | Shape |
| --- | --- | --- |
| `blocked-preparation` | unexpressed | `edition.prepare` returns `{ state: 'blocked', preparationId: null, diagnostics }` |
| `unechoable-request-id` | unexpressed | A call with a requestId that is not a UUIDv4 gets a failure that echoes it |
| `nullable-draft-publication` | amendment | `draft.create` takes `publicationId: null`. `Draft.publicationId` and `DraftSummary.publicationId` are null until the draft is bound |
| `draft-write-publication` | amendment | `draft.write` takes an optional `publicationId`, a full hash, that binds or moves the draft |

`packages/adapters-browser/test/schema-parity.test.ts` lists the same `Draft.publicationId` difference against `local-data.schema.json` in `AMENDED`.

## Adding tests

Add `test/<domain>.test.ts` and build each case on `world()` from `test/harness.ts`, passing `world({ host: { ... } })` for any new capability. Every `w.call`, `w.data` and `w.error` is checked against `api.schema.json`, both the request and the response. To send a request that is invalid on purpose, call `w.service.call` directly. To check a call made on another service instance, pass it to `conform(operation, request, response)`.

A handler that needs the registry itself, such as `system.describe`, adds `Pick<ServiceScope, 'operations'>` to its context and calls `ctx.operations()`.

## Files the domain workers must not edit

`src/service.ts`, `src/registry.ts`, `src/boundary.ts`, `src/envelope.ts`, `src/params.ts`, `src/deps.ts`, `src/wire.ts`, `src/index.ts`, `src/ports/store.ts`, `test/harness.ts`, `test/schema.ts`, `test/fixtures/recorder.ts`, `test/fixtures/write.ts`, `test/api-fixtures.test.ts`, `test/params.test.ts` and `test/registry.test.ts`. The one exception is your line in `src/ops/index.ts`. If you need a new parser combinator, define it in your domain module.

## Version 2 (Host.format 2)

`Host.format` picks the protocol. With 1, the default, nothing differs from the sections above. With 2, `src/ops/v2/index.ts` (`DOMAINS2`) overlays the registry by name: a version 2 definition replaces the version 1 one, and the version 2 operations are added. `AuthorService.operations2` lists them, and `call2`, `ParamsOf2` and `DataOf2` type them. The engine is `src/v2/`: `sign.ts` (`signHead`, the one function that signs a head), `migrate.ts` (`ensureMigrated`), `edition.ts` (prepare, read, discard, publish), `publication.ts`, `share.ts` (link.export, link.inspect) and `adopt.ts` (adoption and pointers). Storage is `ports/log.ts`, reached through `ProjectStorePort.log()`. Without it, every version 2 operation fails STORAGE_UNAVAILABLE.

The contract is the overlay in `factory/protocol-v2/operations.json` and `factory/protocol-v2/api.schema.json`, written by `bun packages/core/test/v2/write-api-schema.ts`. `spec/` is unchanged. `test/schema.ts` loads it, and every helper takes a `format`. Version 2 fixtures come from `test/fixtures/v2.fixtures.ts` (`options.format = 2`, `r.call2`, `r.call2On` for a second browser) and are written to `tests/api-fixtures/v2/`. Version 2 tests live in `test/v2/` and run over the real adapter opened with `studioMigrationsV2` (`world({ format: 2 })`).

Withdrawn (`factory/amendments.md`, 2026-11-22): the sidecar, pagination, publication links and the whole-publication file. A version 2 link carries one edition and nothing about the others.

## Package boundary

`tests/unit/boundaries.test.ts` fails when core imports a DOM, IndexedDB, credential or framework API, or any workspace package other than `protocol` and `content`. It records no exceptions. Core's sources type-check without the DOM lib. `test/tsconfig.json` adds it for the tests, which open a real adapter store.
