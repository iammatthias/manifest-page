# Manifest local API contract

Version 1.1.1. Status: implementation specification. The operations in this document execute in the client. The TypeScript SDK is the first implementation. The record format, serialized operation contracts, verification behavior, and conformance fixtures define compatibility for a later Rust implementation.

## API 1 Scope and ownership

**MP-API-001.** All UI workflows use the same application service exposed by the local SDK. Astro layouts, Svelte components, ProseMirror transactions, browser agent bridges, and future native interfaces adapt to that service. The protocol package owns record encoding, identities, content hashes, Merkle proofs, signed commitments, and bundle verification. The application package owns local draft revisions, preparation lifecycle, catalog queries, and commit coordination. Adapters own IndexedDB, WebAuthn, file selection, image decoding, and browser navigation.

**MP-API-002.** Public calls receive one object conforming to their input schema and return a Promise resolving to a versioned result envelope. Values crossing the portable boundary use JSON types. Binary fields use unpadded Base64url. Integers are safe integers. Operation implementations must reject unknown object fields unless the schema explicitly permits an extension map. DOM nodes, editor transactions, CryptoKey objects, functions, and platform handles stay within adapters.

**MP-API-003.** Every result identifies API version 1, the operation, the caller's request ID, and success or failure. Success includes data. Failure includes code, message, retryable, and nullable fieldPath, diagnosticCode, and resolution. Expected input, permission, quota, cancellation, and conflict failures return structured failures. Unexpected implementation faults are surfaced as INTERNAL_ERROR with a local diagnostic reference; content and complete share URLs never enter remote diagnostics. The serialized call has apiVersion, operation, requestId, and params; result has apiVersion, operation, requestId, ok, and exactly one of data or error. window.manifest.call is the documented local browser entrypoint and resolves the corresponding response schema.

**MP-API-004.** The browser bridge uses the same operation names and schema definitions as the SDK. The studio exposes mutation capabilities only within its trusted origin and the user's current workspace. The reader exposes inspection, catalog navigation, and explicit reader-library operations. Capabilities are discovered through system.describe; callers must not infer that a reader can mutate an author project. HTTP documentation routes describe this local interface accurately. Astro API endpoints implement the separately specified stateless HTTP behavior within the application Worker; the 49 core local operations remain client/runtime calls and are never automatically exposed as network endpoints.

## API 2 Common records

| Record | Definition |
| --- | --- |
| Project | Local author workspace containing publisher credentials' public metadata, publications, drafts, signed snapshots, and backup metadata |
| Publisher | Stable identity anchored to the founding public key and portable authority history |
| Publication | Stable identity plus versioned title, branding, description, and editorial settings |
| Draft | Local Markdown, asset references, publication association, revision, and working metadata |
| Preparation | Frozen export records, manifest selection, authority reference, expected local revisions, proposed commitment, and measured limits |
| Share bundle | Versioned portable signed snapshot with selected records, authorization material, and required proofs |
| Reader library | Explicitly saved verified bundles and derived catalog indexes in the reader's origin |
| Catalog cursor | Opaque encoding of the manifest hash, parent identity, filter/order parameters, and next position |
| Verification result | Overall validity and separate structural, cryptographic, authorization, content-policy, availability, and lineage results |

Draft and editor state are working material. Signed records are immutable. Display labels remain ordinary text; full cryptographic identities identify records.

## API 3 Operation catalog

All identifiers and field types are defined by the accompanying schemas. Identity creation, importing, and publication update are explicit mutations. Pure inspection creates no persistent state.

| Operation | Required input | Success result | Interaction and persistence |
| --- | --- | --- | --- |
| system.describe | API version | Supported operations, protocol versions, policy limits, capability flags, schema references | Read only |
| project.create | Local label | Project ID and revision | Creates an empty local workspace |
| project.open | Project ID | Workspace summary and capabilities | Selects existing local workspace |
| project.export | Project ID and expected revision | Backup bytes, digest, revision, size, and filename | Read only; download is a UI action |
| project.import | Backup bytes and mode | Verified import summary, conflicts, and project ID | Preview first; explicit apply commits atomically |
| publisher.create | Project ID and display label | Publisher identity, founding key record, verified possession proof | Configured passkey provider and owner/approval policy |
| publisher.addCredential | Publisher ID and expected authority revision | New authority state and authorization proofs | Existing authorized passkey plus new credential possession required |
| publisher.retireCredential | Publisher ID, key ID, expected authority revision | New authority state and authorization proofs | Authorized passkey required; at least one active credential remains |
| publication.create | Publisher ID, title, description, theme, optional RSS setting defaulting false | Publication identity and local settings revision | Local mutation |
| publication.update | Publication ID, expected revision, settings including explicit rssEnabled | New local settings revision | Local mutation; affects future preparations |
| draft.create | Publication ID, title, Markdown | Draft ID and revision | Local mutation |
| draft.read | Draft ID | Markdown, title, asset references, revision, save status | Read only |
| draft.write | Draft ID, expected revision, complete Markdown and title | New revision and validation summary | Atomic local update; invalidates dependent preparations |
| draft.delete | Draft ID and expected revision | Deletion result and local undo token | Explicit local deletion; signed editions unaffected |
| asset.optimize | Input bytes, declared media type, target byte limit | Validated raster bytes, digest, dimensions, media type, optimization report | Local processing; candidate remains temporary |
| asset.attach | Draft ID, expected revision, optimized asset, alt text | New draft revision and asset reference | Atomic local update |
| asset.detach | Draft ID, expected revision, asset reference | New draft revision | Unreferenced data becomes eligible for local garbage collection |
| edition.prepare | Draft ID, expected revision, manifest selection, includeSource | Preparation ID, frozen root/records, preview model, projected size, violations | Local preparation; no passkey prompt |
| edition.publish | Preparation ID and request ID | Verified signed bundle, exact URL, root, edition ID, final size, new local revision | Configured passkey provider/approval policy and atomic local commit |
| edition.discardPreparation | Preparation ID | Discard result | Removes temporary preparation |
| bundle.inspect | Complete share URL or bundle bytes | Verification result, safe metadata, included/missing content summary | Pure; no network or import |
| bundle.import | Complete URL or bundle bytes, destination library, expected revision | Verified imported snapshot IDs and conflicts | Explicit local save after inspection |
| bundle.export | Stored signed snapshot ID, selected edition IDs, output format | Reusable proof-bearing bundle or complete URL plus size | Pure export of already authorized records |
| catalog.list | Manifest hash, parent ID, cursor, limit | Items, availability states, next cursor, manifest hash | Pure query over the selected snapshot |
| reader.select | Bundle ID, publication ID, edition ID | Verified render model and navigation state | Local view state; never changes a signed record |
| library.remove | Library item ID and expected revision | Removal result | Explicit local removal with confirmation where destructive |
| project.delete | Project ID, expected revision, confirmed scope digest | Removal result and reclaimed bytes | Explicit local project deletion |
| draft.restore | Project ID and undo token | Restored draft and revision | Restores a session tombstone while it remains available |
| library.export | Collection revision and selected item IDs | Collection backup bytes, digest, size, and filename | Read only; distinct from author backup |
| library.import | Collection backup bytes, preview/apply mode, destination revision | Preview or committed import result | Staged verification and explicit atomic apply |
| reader.preferences | Expected settings revision and replacement preferences | New settings revision and preferences | Local mutation; signed branding remains unchanged |
| catalog.prepare | Project ID, expected revision, selected publications/editions, output format | Frozen catalog preparation and preview | Creates a share selection from already published records |
| catalog.publish | Preparation ID and request ID | Signed snapshot, exact output, and local revision | Policy-authorized passkey assertion and atomic commit |
| project.selectBranch | Project ID, expected revision, branch kind, target hash | Selected local head and new revision | Explicit choice among locally verified known branches |
| system.cancel | Target request ID | Cancel outcome and observed operation state | Stops cancellable local work before atomic commit |
| project.list | Cursor and limit | Local projects and next cursor | Read only |
| publication.list | Project ID, cursor and limit | Publication settings and next cursor | Read only |
| draft.list | Project ID, optional publication filter, cursor and limit | Draft summaries and next cursor | Read only; Markdown is retrieved through draft.read |
| library.list | Cursor, limit and local search | Saved collection items and next cursor | Read only |
| publisher.read | Project ID | Local publisher metadata and selected authority chain | Read only |
| preparation.read | Project ID and preparation ID | Frozen preview, bindings status, limits, and diagnostics | Read only |
| asset.read | Project ID and asset hash | Validated raster record | Read only |
| draftShare.encode | Explicit DraftShare and output format | Unsigned draft link/file, digest, and sizes | Read only; deliberate source-sharing action |
| draftShare.inspect | Draft URL or draft file bytes | Unsigned source, safe optional preview, and diagnostics | Read only |
| draftShare.import | Encoded draft, target project/publication, project revision | Newly created local draft and revision | Explicit import; creates no signed edition |
| print.prepare | Verified source snapshot/edition and bound print recipe | Ready or blocked preflight, frozen job/plan identity, counts, normalized recipe, diagnostics | Local derived job; no signature or persistent mutation |
| print.preview | Job ID, reading/imposed view, offset and bounded limit | Typed logical-page commands, sheet placements, source coverage, fonts/assets | Read only; at most four selected pages or sheet sides |
| print.proof | Paper, format, page count, margins and guide settings | Content-free numbered/calibration print job | Local derived job; available without selecting an edition |
| print.open | Ready job ID and reading/imposed view | Dialog requested, final outcome unknown | Browser activation as required; no passkey; does not report physical completion |

**MP-API-005.** project.import supports preview and apply as explicit modes. Preview reports publisher identities, format versions, counts, and collisions without changing storage. Apply requires the preview digest and expected destination revision. Merge deduplicates identical hashes; it never overwrites a different immutable record or silently chooses between authority/history forks.

**MP-API-006.** system.describe identifies the active credential provider, owner, approval policy, registration/assertion availability, unattended evidence, required browser activation, and whether each operation is read only, persistent, or reversible. interactionRequirement distinguishes none, browser-activation, and signer-policy. The operation catalog is generated from the machine-readable contract so UI, agent tools, and documentation stay aligned. requiresUserGesture describes browser activation, while signer-policy operations follow their actual provider/approval contract.

**MP-API-007.** Catalog pagination is stable within one manifest hash. A cursor for another manifest, parent, or filter returns INVALID_CURSOR. Default page size is 12, maximum 50. Availability distinguishes included content, explicitly saved local content, and metadata whose payload is absent. Pagination never performs a network lookup for a content hash.

## API 4 Preparation and publication transaction

**MP-API-008.** Preparation reads the current draft, publication settings, authority state, and relevant local publication head in one coherent local snapshot. It compiles supported Markdown, validates output policy, optimizes only explicitly selected candidate media, freezes branding, assembles selected edition records, calculates the manifest, computes the Merkle tree and proposed commitment, and measures transport size. It records every source revision used. Preparation never changes an existing published record.

**MP-API-009.** Preparation is identified by a digest of its immutable unsigned content and local revision bindings. A preparation stays valid until an input revision, authority state, selection, or policy version changes, or the user discards it. Reopening the app may restore preparations only after validating all bindings. An expiration time is unnecessary for artifact publication, although the browser's active passkey ceremony has its own timeout.

**MP-API-010.** The UI and SDK expose the frozen preview, selected collection, size estimate, and full publisher fingerprint before publication. The signer receives the exact immutable commitment. An agent can register its own founding passkey and complete publishing under the supported unattended provider profile, or request the configured approval. Approval binds the exact preparation and current authority. Provider ceremony requirements and ordinary signature checks remain enforced in both profiles. Cancellation leaves the draft intact. HUMAN-AGENTS.md defines the required host qualification and complete journeys.

**MP-API-011.** After the assertion returns, the application verifies it through the protocol verifier, constructs the final envelope, measures the exact compressed URL, and performs an atomic local compare-and-commit. The expected draft/settings/authority/head revisions must still match. A mismatch yields STALE_PREPARATION. The application never presents a share URL as successfully published before the local transaction commits. A failed local transaction can retain the verified envelope as a recoverable temporary object, clearly marked uncommitted; retry uses the same frozen bytes.

**MP-API-012.** The final WebAuthn envelope changes the compressed size. Preparation presents an estimate with reserved proof overhead and publishing enforces the exact hard limits. If the resulting bundle exceeds a limit, return SIZE_LIMIT with measured and allowed values, retain the draft/preparation, and offer a smaller selection or media budget. Do not crop content or silently remove editions.

**MP-API-013.** requestId supplies local idempotence for publication. Repeating the same committed request returns the same saved result. Reusing a requestId with a different preparation fails REQUEST_CONFLICT. Only one active ceremony exists per studio workspace. Use a short local lease around preparation-to-commit coordination and a final IndexedDB transaction; BroadcastChannel provides notification, not authority.

**MP-API-014.** Exporting a sparse selection from an existing signed snapshot retains the original signed manifest and inclusion proofs. Missing catalog entries become explicitly unavailable. Changing a signed manifest, ordering, branding, or content requires preparation and a new authorization. Recompression of unchanged records may change URL bytes while preserving record and snapshot identities.

## API 5 Error taxonomy

| Code | Meaning | Recovery |
| --- | --- | --- |
| INVALID_ARGUMENT | Input violates the operation schema | Correct the identified field |
| UNSUPPORTED_VERSION | Record, bundle, API, or policy version unsupported | Use a compatible client or supported export |
| INVALID_ENCODING | Malformed UTF-8, Base64url, gzip, JSON, or canonical record | Obtain an intact copy |
| SIZE_LIMIT | Encoded, decoded, node, image, or parser budget exceeded | Reduce the selected bundle or media |
| INVALID_PROOF | Hash, signature, inclusion, or authority proof fails | Reject the bundle; obtain a valid copy |
| UNSAFE_CONTENT | The record violates the supported inert content policy | Correct source and publish a new edition |
| MISSING_CONTENT | A referenced record needed for rendering is absent | Import its complete bundle or choose an included edition |
| INVALID_CURSOR | Pagination cursor does not match the selected snapshot | Restart that catalog query |
| STALE_REVISION | A mutable local object changed | Reload and reconcile |
| STALE_PREPARATION | A preparation's input bindings changed | Prepare again |
| REQUEST_CONFLICT | An idempotence key was reused for different work | Use a new request ID after inspecting the prior result |
| AUTHORITY_FORK | Conflicting valid authority branches are known | Show both; require explicit user selection and explain its scope |
| HISTORY_FORK | Multiple valid successors are known | Preserve both; show branch choice |
| INTERACTION_REQUIRED | Operation needs browser activation or configured provider approval | Present the typed local approval/activation path |
| PASSKEY_CANCELLED | User cancelled or ceremony timed out | Leave draft intact; allow another attempt |
| CANCELLED | Cancellable local processing stopped before commit | Keep original input available; retry deliberately |
| PASSKEY_UNAVAILABLE | Required credential or platform capability unavailable | Use another authorized credential/device or restore project |
| STORAGE_QUOTA | Browser storage write failed for quota/capacity | Export current recoverable data and free space |
| STORAGE_UNAVAILABLE | Local persistence unavailable | Explain temporary mode and offer export |
| IMPORT_CONFLICT | Imported mutable records require reconciliation | Review preview and choose merge/new workspace |
| INTERNAL_ERROR | Unexpected implementation failure | Preserve recoverable local state and surface local diagnostics |
| PROCESSING_LIMIT | Bounded processing exceeded its time budget | Reduce input or use a capable supported device |

**MP-API-015.** Verification errors reveal bounded metadata only. Malformed fields must not become executable HTML, clipboard instructions, command arguments, or remote error-report payloads. Keep a machine-readable result for each stage so the UI distinguishes a valid signature from an unavailable predecessor or unsupported renderer policy.

## API 6 Adapter contracts and migration

**Storage adapter.** Provides read snapshots, revision-guarded transactions, temporary preparation persistence, object-by-hash lookup, local catalog indexes, backup/import staging, and garbage collection of unreferenced temporary records. Browser implementation uses IndexedDB. Transaction success means every selected write committed. Project and reader origins have separate adapters and stores.

**Signer adapter.** Provides structured capability discovery, credential creation, and authorization of an exact protocol commitment under the configured owner/approval policy. Returns public credential metadata and complete assertion bytes. Private keys stay in the credential provider. The browser implementation uses WebAuthn at studio.manifest.page. An agent-provider adapter must qualify its actual origin binding, custody, registration, assertion, and unattended behavior. Tests use an explicitly marked virtual/test adapter and fixed conformance origin; it cannot count as a qualified production provider.

**Editor adapter.** Converts the supported Markdown document to editor state and back, reports unsupported input visibly, preserves meaningful formatting, manages selection/undo/IME, and submits complete draft updates with revision guards. Editor-specific state is local working metadata; the portable project stores Markdown and versioned assets/settings.

**Media adapter.** Accepts local bytes; checks format/size/dimensions; applies EXIF orientation; strips metadata by re-encoding; exposes bounded raster output. It cannot fetch remote URLs. User selection/crop/quality preferences are explicit inputs. Pixel output may vary between supported browser codecs; the accepted bytes establish the asset's identity.

**MP-API-016.** A later native or Rust implementation may use its own rendering and persistence, but must pass the record hash, Merkle, assertion verification, bundle, and API behavior fixtures. UI state and native layout are outside cryptographic identity. Exact historical HTML remains stored in each edition. Version changes use migration functions for local drafts and retain readers for existing signed formats.

## API 7 Agent and CLI behavior

**MP-API-017.** The browser bridge exposes system.describe and the operations appropriate to its surface. It never exposes a raw private key, unrestricted signer, arbitrary evaluation, filesystem access, or hidden mutation bypass. Mutations identify their resulting draft revision and emit the same visible save/validation state as human controls.

**MP-API-018.** The local CLI provides inspect, verify, catalog, export, and project validation from files/stdin. Full URLs are passed as data to the decoder. It reports structured JSON on request and meaningful nonzero exit statuses for invalid input or proofs. Interactive authoring and passkey flows remain in the studio until a native signer adapter has its own acceptance evidence. CLI operations make zero publication-data network requests.

**MP-API-019.** Optional WebMCP integration is an adapter over the same operations. Capability detection and documented supported browser versions determine availability. DOM controls and the local SDK remain independently usable. No protocol identity depends on a browser-specific WebMCP namespace.

**MP-API-020.** API conformance requires: deterministic fixture outputs, accurate capability reporting, preparation immutability, no successful commit after cancellation, duplicate request idempotence, conflicting tab recovery, strict schema rejection, stable cursor behavior, and the same verification outcome in the reader and CLI.

## API 8 Complete collection and lifecycle operations

**MP-API-021.** library.export and library.import use the collection-backup contract in DATA.md. Project exports use the project-backup contract. Preview and apply bind identical file digests and destination revisions. Import accepts a collection into the reader library; it never creates a writable studio publisher merely from a public share. Reader preferences contain text scale, color mode, contrast preference, and a revision; the portable catalog and signed bytes do not change.

**MP-API-022.** project.delete requires a scope digest obtained from project.open, the matching revision, and the user's explicit local deletion action. A draft deletion keeps a session tombstone until the project closes; draft.restore consumes its undo token and checks for a conflicting restored identifier. If the session ends, this undo is unavailable. Already exported files and recipients' copies are outside local deletion scope. Garbage collection deletes only records unreferenced by retained local objects.

**MP-API-023.** catalog.prepare and catalog.publish let the author select and reorder already published editions into a new signed manifest without creating another edition. Their preparation omits draft bindings and retains project, publication-setting, authority, and snapshot-head bindings. The shared transaction coordinator applies the same authorization, conflict, idempotence, size, and receipt rules as edition publication. Catalog-only publication cannot change an existing EditionRecord or its referenced branding.

**MP-API-024.** edition.prepare and catalog.prepare require outputFormat equal to url or file. The default UI choice is url. URL mode enforces both URL and decoded bundle limits; file mode enforces the .manifest file limits and produces no success URL when it exceeds URL policy. The user may select file mode after a size failure. The resulting signed content remains verifiable through the same protocol. The local preparation identifier binds outputFormat as defined in PROTOCOL.md.

**MP-API-025.** Protocol-specific failures remain available as diagnosticCode within the SDK error. The public operation code is stable across implementations. Invalid framing, gzip, UTF-8, JSON, or canonical encoding maps to INVALID_ENCODING; schema problems to INVALID_ARGUMENT; hashes, signatures, origins, membership or authority failures to INVALID_PROOF; content/asset policy violations to UNSAFE_CONTENT; credential absence to PASSKEY_UNAVAILABLE; processing timeout to PROCESSING_LIMIT. Continuity and branch diagnostics remain structured inspection results when content is otherwise valid. PROCESSING_LIMIT is retryable after reducing the input or using a capable supported device. No diagnostic failure is upgraded to a successful import.

**MP-API-026.** project.selectBranch requires branchKind equal to authority, snapshot, or edition; edition choices also identify publicationId. The target must be a locally known, verified branch of that project's publisher and the relevant publication. The operation records the user's explicit choice with a revision guard, advances only the local selected pointer, invalidates affected preparations, and preserves competing branches. It never synthesizes an authority union or changes already signed records. The result states the scope of the choice so an agent cannot report it as global consensus or revocation.

**MP-API-027.** project.list, publication.list, draft.list, library.list, and publisher.read expose the local data needed to build the complete workspace without UI access to storage internals. Local-list cursors bind collection/project revision, parent, filter, order, and offset. A changed bound revision yields INVALID_CURSOR. These lists use a default page size of 12 and maximum 50. Draft lists return metadata; draft.read returns the actual Markdown.

**MP-API-028.** system.cancel targets a request ID within the caller's local service instance. Cancellation stops bounded decode, media, preparation, or staging work before commit. Once an atomic commit begins, the caller receives commit_in_progress and must inspect the final receipt; cancellation never reports a committed publication as undone. Closing a prompt follows platform behavior and returns an ordinary cancellation outcome. A cancellation request cannot target another origin or another user's process.

**MP-API-029.** Operation JSON Schemas in schemas/api.schema.json and the catalog in operations.json fix the exact wire fields. expectedRevision refers to the draft revision for draft.write/delete and asset.attach/detach/edition.prepare, the settings revision for publication.update, the preferences revision for reader.preferences, and the project/collection revision for other mutations. Cross-object transaction checks still bind their current project state. ShareSelection lists existing edition IDs, which of their bodies to include, optional existing featured edition, placement/featured choice for a new edition, and explicit inclusion of existing public sources. edition.prepare requires a newEdition choice and catalog.prepare requires null. A new edition is inserted into its publication at the chosen position; a missing publication listing is created at the end of the selection. Existing featured selection and newEdition.featured cannot both be set. Unknown or foreign publisher/publication references fail validation.

The local browser bridge is installed only by the trusted application at its own origin. It accepts calls in that execution context; it exposes no cross-origin postMessage command channel, network listener, or remote credential endpoint. Browser agents use their ordinary authorized page access. The service distinguishes browser activation, signer policy, credential availability, and qualified unattended support from the availability of an operation name. A CLI or agent host forwards signing through a qualified Studio-origin execution context; an arbitrary claimed origin string cannot enable signing.

**MP-API-030.** PreparationResult contains the frozen Snapshot and record pairs under an explicit unsigned-preparation preview status. preparation.read retrieves this object after a view change or restart and rechecks its bindings. The UI renders these frozen records through the same inert policy as the reader. The preview cannot receive published verification status merely because its hashes are well formed.

**MP-API-031.** Successful bundle.inspect may create an ephemeral verified session and return sessionId; a failed inspection returns null. The instance retains at most four sessions with least-recently-used eviction, and their bytes disappear when the surface closes. This changes no persistent library state. catalog.list, reader.select, and bundle.export accept that sessionId or null to use explicitly stored local data. Expired handles return MISSING_CONTENT with a reinspection action. Contextual validation applies to cache-supplied records. The same public share can therefore be read and exported without Save to collection.

**MP-API-032.** asset.attach atomically accepts the optimized record and complete replacement Markdown that includes its asset: reference and matching accessible alt text. asset.detach accepts complete replacement Markdown with all references to the removed asset eliminated. Both enforce the expected draft revision, derive the new attached asset set, and preserve the previous state on any validation failure. Asset bytes may only be obtained through validated local records or explicit local imports; asset.read exposes that read path after reopening a draft.

**MP-API-033.** Unsigned draft operations follow DRAFTS.md and schemas/draft.schema.json. Their response types never reuse a successful signed-bundle verification result. Encoding may take deliberate unsaved editor content, while import creates a fresh local draft under an existing selected publisher. It does not overwrite content or establish signing authority. DraftShare objects reject identity and authorization properties as unknown fields.

## API 12 Print jobs and optional export capabilities

PRINT.md and schemas/print.schema.json define the four core print operations. Recipe geometry uses integer micrometers, type sizes use thousandths of a point, and crop ratios use millionths. Source references bind an exact verified snapshot and edition; recipes additionally bind the document. Jobs retain the accepted immutable plan in the executing client. print.preview returns typed draw commands and imposition placements rather than arbitrary markup or a second pagination pass. system.cancel applies to computation; it cannot retract a native dialog already handed to the operating system.

The recipe and plan domains are manifest:print-recipe:1, manifest:print-proof:1 for content-free settings, and manifest:print-plan:1. The canonical objects, font identities, source bindings, and engine/style versions determine their digests. Acknowledged warning IDs are part of the normalized recipe. Editing them creates a different recipe/plan binding. Runtime job IDs, elapsed measurements, and native dialog outcomes remain outside the plan digest.

The optional print-export.operations.json catalog and schemas/print-export.schema.json define print.exportPdf, plotter.prepare, plotter.preview, and plotter.exportSvg. Installed capability reporting includes only implementations available in the current runtime. These operations share the local request envelope and system.cancel contract while retaining independent file/path budgets and extension gates. Ordinary project/collection FileResult bounds do not define printer or plotter output limits.

Error.limitDetails is null unless the failure concerns a bound; when present it contains resource, measured, allowed, and unit. Generic local cancellation yields CANCELLED, while credential cancellation yields PASSKEY_CANCELLED. library.list returns current preferences and preferencesRevision for revision-guarded changes. Import apply requires a non-null preview digest. New-project import uses expectedRevision zero and a null destination; merge requires an existing project. Imported receipts remain historical data and never confer a publishing shortcut.
