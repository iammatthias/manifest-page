# Slice `api` notes (MP-API-001 to MP-API-033)

Repository read at `/Users/iam/Developer/manifest-page-worktrees/audit`. `bun test` in `packages/core` passes 33 tests in 3 files at this head.

Counts: done 0, untested 4, partial 17, missing 12, blocked-owner 0.

## Done rows

None. Each row has at least one clause with no implementation or no test. The `gap` cell in `rows-api.tsv` names the clause.

## Operation coverage: spec/operations.json (49 operations)

How I judged each one. An operation counts as implemented only if `AuthorService` in `packages/core/src/service.ts` has a handler for it. That handler must take the operation's call envelope, parse its params, and return its `*_Data` shape. I compared each handler with `spec/schemas/api.schema.json`. Exactly 14 handlers exist, the keys of `PARAMS` in `packages/core/src/params.ts`. Where a store method or a reader view function does similar work outside the API, the table names it, but the operation is still marked "no". The name sweep turned up some hits that are not handlers: `project.list` matched `project.listPublications()`, `catalog.list` matched `catalog.listings`, and `reader.select`/`reader.preferences` matched a member of the reader page object.

Partial means the handler exists but misses part of its schema or behavior, including a result enum value it can never produce. The same rule applies to every row.

| Operation | Implemented | Where | Tested |
| --- | --- | --- | --- |
| system.describe | no | none | none |
| project.create | no | the store primitive `StudioStore.createProject` (packages/adapters-browser/src/storage/studio.ts) is not an operation | none |
| project.open | no | none | none |
| project.export | no | none | none |
| project.import | no | none | none |
| publisher.create | no | Studio founds through `enrollPublisher` plus `store.commitFoundedPublisher` in apps/web/src/studio/setup.ts, outside the service and with no envelope | none (e2e `tests/e2e/studio-enroll.ts` covers the UI path only) |
| publisher.addCredential | no | none | none |
| publisher.retireCredential | no | none | none |
| publication.create | yes | packages/core/src/workspace.ts `createPublication` | packages/core/test/journey.test.ts::a new publication gets default branding and RSS off |
| publication.update | yes | packages/core/src/workspace.ts `updatePublication` | packages/core/test/publish.test.ts::changing branding; packages/core/test/journey.test.ts::changed branding freezes the next publication revision |
| draft.create | yes | packages/core/src/workspace.ts `createDraft` | packages/core/test/prepare.test.ts::drafts page with a cursor bound to the project revision (called through the harness) |
| draft.read | yes | packages/core/src/workspace.ts `readDraft` | packages/core/test/prepare.test.ts::raw HTML prepares with blockers and cannot be published; packages/core/test/prepare.test.ts::every failure carries the full schema error shape |
| draft.write | yes | packages/core/src/workspace.ts `writeDraft` | packages/core/test/publish.test.ts::editing the draft |
| draft.delete | no | none | none |
| asset.optimize | no | none | none |
| asset.attach | no | none | none |
| asset.detach | no | none | none |
| edition.prepare | partial | packages/core/src/editions.ts `prepareEdition`, freeze.ts, measure.ts | packages/core/test/prepare.test.ts::preparation leaves the project revision unchanged and reads back; packages/core/test/prepare.test.ts::a stale expected draft revision is rejected; packages/core/test/prepare.test.ts::a draft too large for a URL points to file export and still yields verifiable .manifest bytes |
| edition.publish | yes | packages/core/src/publish.ts `Publisher.publish` | packages/core/test/publish.test.ts::a replayed request returns the same receipt and signs once; packages/core/test/publish.test.ts::reusing a requestId for another preparation is a conflict; packages/core/test/publish.test.ts::a failed local commit keeps the signed envelope and retries without signing again; packages/core/test/journey.test.ts::prepare, publish, and the share URL verifies with the compiled document |
| catalog.publish | no | none | none |
| edition.discardPreparation | partial | packages/core/src/editions.ts `discardPreparation` | packages/core/test/publish.test.ts::a discarded preparation |
| bundle.inspect | partial | packages/core/src/bundles.ts `inspectShare` | packages/core/test/journey.test.ts::prepare, publish, and the share URL verifies with the compiled document; packages/core/test/prepare.test.ts::a tampered share URL inspects as invalid with its protocol code |
| bundle.import | no | `CollectionStore.saveBundle` (packages/adapters-browser/src/storage/collection.ts) is used by the reader outside the API | none |
| bundle.export | partial | packages/core/src/bundles.ts `exportBundle` | packages/core/test/journey.test.ts::bundle.export re-emits the committed snapshot as a URL and as .manifest bytes |
| catalog.list | no | none | none |
| reader.select | no | `selectEdition` view-state function in packages/reader/src/state.ts, not an operation | none |
| library.remove | no | `CollectionStore.removeItem` primitive only | none |
| project.delete | no | none | none |
| draft.restore | no | none | none |
| library.export | no | none | none |
| library.import | no | none | none |
| reader.preferences | no | `CollectionStore.setPreferences` and packages/reader/src/preferences.ts, not an operation | none |
| catalog.prepare | no | none | none |
| project.selectBranch | no | none | none |
| system.cancel | no | none | none |
| project.list | no | `StudioStore.listProjects` primitive only | none |
| publication.list | yes | packages/core/src/workspace.ts `listPublications` | packages/core/test/journey.test.ts::a new publication gets default branding and RSS off (no cursor test) |
| draft.list | yes | packages/core/src/workspace.ts `listDrafts` | packages/core/test/prepare.test.ts::drafts page with a cursor bound to the project revision |
| library.list | no | `CollectionStore.read` primitive only | none |
| publisher.read | yes | packages/core/src/workspace.ts `readPublisher` | packages/core/test/prepare.test.ts::unknown params members are rejected with their path; packages/core/test/prepare.test.ts::preparation leaves the project revision unchanged and reads back |
| preparation.read | partial | packages/core/src/editions.ts `readPreparation`, thaw.ts | packages/core/test/prepare.test.ts::preparation leaves the project revision unchanged and reads back; packages/core/test/publish.test.ts::editing the draft |
| asset.read | no | none | none |
| draftShare.encode | no | none | none |
| draftShare.inspect | no | none | none |
| draftShare.import | no | none | none |
| print.prepare | no | packages/print/src/index.ts is `export {};` | none |
| print.preview | no | none | none |
| print.proof | no | none | none |
| print.open | no | none | none |

Totals: 9 yes, 5 partial, 35 no. So 14 of the 49 have a handler.

Why five handlers are only partial:
- edition.prepare returns `{ state: 'blocked', preparationId: null, diagnostics }` when a draft does not compile. That shape is outside `edition_prepare_Data` (PreparationResult), whose state enum is ready, stale or committed. It also never handles assets: it compiles with an empty asset list and sets `assetHashes: []`.
- edition.discardPreparation keeps an in-memory tombstone in `Publisher.discarded` and leaves the stored preparation in place. After a restart the preparation is readable and publishable again.
- bundle.inspect parses `useLocalLibrary` but never reads it. `sessionId` is always null, and availability never reports `local`. Continuity is never `conflict`.
- preparation.read never returns the `committed` state, because the store deletes a preparation when it commits.
- bundle.export fails every non-null `sessionId` with MISSING_CONTENT. The sparse branch (non-empty `editionIds`) has no test.

Schema comparison for the 9 "yes" handlers: the param parsers match `*_Params` member for member, including required/optional, bounds, the Hash pattern, and `ShareSelection`/`SelectionPublication`. The result types in packages/core/src/wire.ts match `*_Data`. No test validates any result against api.schema.json. The adapters-browser parity test (`packages/adapters-browser/test/schema-parity.test.ts`) covers local-data shapes only.

## Operation coverage: spec/print-export.operations.json (4 operations)

| Operation | Implemented | Where | Tested |
| --- | --- | --- | --- |
| print.exportPdf | no | none (packages/print-export does not exist) | none |
| plotter.prepare | no | none | none |
| plotter.preview | no | none | none |
| plotter.exportSvg | no | none | none |

## Spec contradictions and gaps

- edition.prepare blockers have no wire shape. The API.md table (API 3, edition.prepare row) promises "projected size, violations", but `edition_prepare_Data` is `PreparationResult`, which requires a frozen snapshot and has no `blocked` state. A draft that fails to compile has nowhere valid to report its violations except as a failure envelope. The trail already notes this ("a blocked preparation uses a shape outside api.schema.json"). It needs an owner decision: an amendment for a blocked variant, or mapping to an UNSAFE_CONTENT failure with diagnostics.
- MP-API-016 and MP-API-020 require "API behavior fixtures" and "deterministic fixture outputs". spec/conformance holds protocol fixtures only (`vectors.json` keys: canonicalJson, merkle, identifiers, assertion, validBundle, invalidBundles, sparseBundle, signedUnsafeHtml). No API fixture exists to pass.
- PROTOCOL.md section 9 error codes differ from the api.schema.json `Error.code` enum (trail Open list). packages/core/src/boundary.ts `PROTOCOL_TO_API` bridges them. MP-API-025 does not say where CONTINUITY_UNVERIFIED, BRANCH_CONFLICT or SIZE_LIMIT map. The code maps them to MISSING_CONTENT, HISTORY_FORK and SIZE_LIMIT, which is an implementer's choice.
- MP-API-027 and MP-API-007 give a default page size of 12, but every list `*_Params` in api.schema.json makes `limit` required, so the default can never apply at the wire.
- MP-API-004 says the 49 core operations are never network endpoints. The 49 in operations.json include the four print operations (print.prepare, print.preview, print.proof, print.open), while print export is a separate optional catalog. That is consistent, but it means the core count includes print work that `packages/print` (an empty skeleton) does not start.
- The API.md table says edition.discardPreparation "Removes temporary preparation". The store has no delete for a preparation except inside `commitPublication`, so the implementation cannot meet this without a store change.

## Requirements that need the owner

- MP-API-010 needs the owner after the code and tests are done. Proving an agent can register its founding passkey and publish under a qualified unattended provider, per HUMAN-AGENTS.md, needs a real provider and host. Every test signer is synthetic (`packages/core/test/software-authenticator.ts`), and `tests/e2e` uses Chromium's virtual authenticator. Neither counts.
- MP-API-028 has one clause, "closing a prompt follows platform behavior", that needs real Safari and Chrome prompts to confirm after system.cancel exists.
- MP-API-013: the cross-tab single-ceremony behaviour should get one manual two-tab check with a real passkey once a lease exists.
- MP-API-029: the edition.prepare blocked result needs an owner decision or amendment, since `spec/` is the owner's archive (see the contradictions above).
- MP-API-016 and MP-API-020: the API behavior fixtures must come from the owner, because spec/conformance is byte-frozen and has none.
- None of the 33 is blocked only on the owner. All of them have code or tests missing first.

## Defects seen in code

- packages/core/src/editions.ts `discardPreparation`: the discard lives only in memory. After a restart, `preparation.read` returns the discarded preparation as ready and `edition.publish` signs it.
- packages/core/src/boundary.ts `respond`: a failure caused by a malformed or missing requestId echoes `requestId: ''`, which violates the Response schema's requestId pattern. An unknown operation also echoes `operation: ''`.
- packages/core/src/boundary.ts `toApiError`: INTERNAL_ERROR puts the JS error name in diagnosticCode and records no local diagnostic reference, so MP-API-003's "local diagnostic reference" is not met.
- packages/core/src/bundles.ts `inspectShare`: `useLocalLibrary` is accepted and ignored, and no session is created (MP-API-031).
- packages/core/src/bundles.ts `inspectionResult` and `fromProtocol`: protocol error messages pass into Diagnostic.message and Error.message with no 2048-character cap. The schema's maxLength is enforced only on the storage path (`fromStorage` slices to 2048).
- packages/core/src/publish.ts `Publisher.exclusive`: the one-ceremony lane is per service instance, so two Studio tabs can prompt for the same workspace at once. The IndexedDB commit still arbitrates, but a second tab gets STALE_PREPARATION after a wasted ceremony.
- packages/core/src/publish.ts `Publisher.signed`: the verified-but-uncommitted envelope is held in memory only and is lost on reload (also in the trail Open list).
- packages/core/src/editions.ts `readPreparation`: the `committed` state of PreparationResult is never produced. After commit the store deletes the preparation, so a read returns STALE_PREPARATION "no such preparation".
- packages/core/src/freeze.ts `freeze`: drafts compile with `compileMarkdown(draft.markdown, [])` and editions get `assetHashes: []`, so a draft with an `asset:` reference cannot be published even once assets exist.
- apps/web/src/studio/setup.ts and apps/web/src/studio/publisher.ts: Studio's publisher creation, recovery and lookup bypass AuthorService and call the store directly (MP-API-001).
- packages/reader/src/state.ts: the reader verifies with `inspectBundle` directly, not through the service's bundle.inspect, so reader and SDK results can drift (MP-API-020 parity).
- packages/core/src/publish.ts `commitOf` and packages/adapters-browser/src/storage/studio.ts `commitPublication`: the commit's `expected` has no authority hash, so the authority check at commit time depends on authority changes advancing the project revision. Today no operation changes authority, so nothing guarantees that.
- apps/web/src/studio/PublishDialog.svelte: the review shows `fingerprint()`, the six-byte short form, where MP-API-010 asks for the full publisher fingerprint. It always prepares with `outputFormat: 'url'`, so a URL size failure cannot be retried as a file preparation.
