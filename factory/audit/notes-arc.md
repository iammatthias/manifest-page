# Slice arc: MP-ARC, MP-SEC, MP-OPS (33 ids)

Audited at a49899f in /Users/iam/Developer/manifest-page-worktrees/audit. Read-only. I ran no build, server or e2e script. e2e files were read, not run.

Counts: done 3, partial 22, untested 6, missing 2, blocked-owner 0.

## Done rows: each clause and the test that covers it

### MP-ARC-008
- Authority chains are stored and checked per publisher: packages/adapters-browser/test/studio.test.ts::rejects a certificate for another publisher
- Studio stores projects, publishers (public credential metadata), authorities, publications (settings), drafts with revisions, records, snapshots, preparations and receipts, with indexes: packages/adapters-browser/test/studio.test.ts::survives closing and reopening the database; ::save and load with revisions; packages/adapters-browser/test/publishing.test.ts::writes records, snapshot, head and receipt together; ::preparations do not change the project revision
- The stored shapes match the local-data schema: packages/adapters-browser/test/schema-parity.test.ts::stored shapes match spec/schemas/local-data.schema.json
- The reader stores saved verified bundles, record dedup by full hash, a snapshot catalog and preferences: packages/adapters-browser/test/collection.test.ts::saves verified bundles, deduplicating records by full hash; ::removal and preferences follow their own revisions
- A failed untrusted import is never persisted as verified: packages/adapters-browser/test/collection.test.ts::the same hash over different bytes is refused and nothing is saved. packages/reader/test/reader.test.ts::saves the transported records and proofs once. `saveToLibrary` reads only `session.verified` (packages/reader/src/page/actions.ts). I read "draft revisions" as revisioned drafts, not a stored history of every revision.

### MP-ARC-013
- Supported constructs (h1-h6, paragraphs, emphasis, strong, nested lists, quotes, inline and fenced code, breaks, links, asset images) compile: packages/content/test/corpus.test.ts::supported construct %s has a compiling case
- Pinned CommonMark adapter tested against the corpus: ::expected HTML matches the CommonMark reference renderer under the declared deviations
- Raw HTML rejected with source locations: packages/editor/test/unsupported.test.ts::raw HTML block and inline HTML have source ranges; packages/content/test/corpus.test.ts::yields the expected diagnostics; packages/core/test/prepare.test.ts::raw HTML prepares with blockers and cannot be published
- Executable code fences and embeds: fenced code always compiles to inert pre/code, and embeds can only arrive as raw HTML, which is rejected (fixtures/markdown/raw-html-script.json). I read the clause as satisfied by that. No separate detector exists.
- GFM tables, task lists, strikethrough, footnotes, math and directives are detected: packages/editor/test/unsupported.test.ts::tables, task lists, strikethrough, footnotes, math and directives; packages/content/test/corpus.test.ts::excluded construct %s has a diagnostic case
- Import requires explicit conversion or source correction: packages/editor/test/session.test.ts::a draft with unsupported syntax opens in Source with the findings
- ProseMirror schema aligned with Markdown, with parser and serializer mappings: packages/editor/test/markdown.test.ts::Markdown round trip

### MP-ARC-017 (as amended: hill mark)
- Default branding is deterministic from the publication identity: packages/content/test/branding.test.ts::is deterministic and always parses; ::fixture publication id: digest e5 74 f6 27 88 1c; packages/core/test/journey.test.ts::a new publication gets default branding and RSS off
- The mark derives from the publisher id, with the amended seed rule: packages/brand/test/brand.test.ts::an identity seeds from its first four bytes; ::the hill path for a seed is stable
- The algorithm and tokens are frozen in the snapshot: packages/core/test/journey.test.ts::changed branding freezes the next publication revision
- Readers override text size and color mode locally: packages/reader/test/reader.test.ts::change presentation without touching the rendered content nodes
- The mark is decorative: packages/reader/test/mark.test.ts::the mark is decorative SVG drawn from the publisher fingerprint
- The algorithm is pinned by fixed literals: packages/reader/test/mark.test.ts::seedFromIdentity and hillPath match the brand algorithm for fixed inputs. Under the amendment the pin lives in the brand package and this test, not in spec/policy.json.
- Identity uses the full fingerprint: packages/reader/test/corpus.test.ts::the valid share URL is verified and renders the fixture document (asserts the full publisherId in .mr-details)

MP-SEC-002 was moved to untested. Every clause is implemented, but no test fails if the publish-time self-inspection in packages/core/src/publish.ts is removed.

## Contradictions

- factory/amendments.md row 2 says `apps/web/src/brand/hills.ts` holds the hill algorithm. That file does not exist (packages/reader/test/mark.test.ts still cites the old path in a comment). The algorithm is in packages/brand/src/hills.ts, as AGENTS.md "Shared styles" says. The amendment row needs a path fix.
- spec/CONTENT.md:58 still specifies the mirrored 5x5 grid mark. The amendment overrides it, and MP-ARC-017's "algorithm pinned in the content policy" now points at a brand-package algorithm that spec/policy.json does not pin.
- MP-ARC-003 makes a standalone Rust verifier the initial migration milestone. spec/IOS-QUICKSTART.md:14 says a Rust core "can be evaluated" and that iOS does not require it. Whether the Rust verifier is in this release is unclear.
- MP-ARC-002 and ARCHITECTURE section 5 include a local CLI package (`cli` in the amendment's package list). No packages/cli exists, and spec/tasks.json artifact paths still name packages/core, packages/browser and packages/sdk (amended).
- apps/web/src/surfaces.ts serves an extra `/brand` route locally that MP-ARC-005 does not list. It is gated to the local profile, so it is not a production contradiction.

## Needs the owner

- MP-ARC-005, MP-ARC-006, MP-OPS-001: attaching both Custom Domains, the production and staging deploys, and inspecting deployed resources need deploy authorization (AGENTS.md, MP-OPS-005).
- MP-OPS-005: real-device verification and the release decision. A staging account and hostnames are also needed before the staging stage can run.
- MP-OPS-004: a CI host has to be chosen and access granted.
- MP-SEC-006, MP-SEC-007, MP-OPS-003: real passkey providers (UV enforcement, synced passkeys, offline signing). Only Chromium's virtual authenticator has run.
- MP-ARC-003: the decision on whether the Rust verifier milestone is in scope.
Every one of these rows also has code or test work still open, so none of them is blocked-owner.

## Defects seen

- apps/web/wrangler.jsonc: the only configuration sets `MANIFEST_ENV: "local"` and the localhost hosts. It has no `env.production` or `env.staging` and no routes. A plain `wrangler deploy` would ship the local profile, which needs `http:` and the `*.localhost` hosts, so every production request would return 404.
- packages/adapters-browser/src/storage/announce.ts: stores post change announcements on a BroadcastChannel, but nothing in apps/web, packages/editor or packages/reader listens. External edits are noticed only at the next save conflict (MP-ARC-010).
- apps/web/src/middleware.ts: the 404 and 405 responses are text/plain. MP-ARC-006 requires readable HTML and Markdown error representations.
- tests/e2e/worker-gate.test.ts: the CSP assertion checks only `default-src 'none'`. Any other directive could regress unnoticed.
- packages/core/tsconfig.json: enables the `DOM` and `DOM.Iterable` libs, which weakens the MP-ARC-002 rule that core never touches DOM or IndexedDB globals. Core also depends on @manifest/adapters-browser, though only for types.
- apps/web/src/studio/SettingsDialog.svelte: has no control for `publisherMark`, so an author cannot hide the mark even though branding v1 has the field and the reader honours it (packages/reader/src/page/edition.ts).
- Still open from factory/reviews/codex-recovery-conformance.md: C1 (packages/reader/src/policy.ts accepts listed assets the document does not use), C3 (the deadline does not cover crypto awaits, and reader validation runs without a worker), C4 (packages/protocol/src/inspect.ts treats a wrong-type cached predecessor as absent), C6 (size limits run after cryptography).
- packages/protocol/src/inspect.ts: the mixed-publisher checks (lines near 286, 327, 342, 372) and the unique, sorted records check (near 266) are implemented but no test covers them.
- F7 is still open in factory/trail.md: the Studio store does not recompute record hashes before `putImmutable` (packages/adapters-browser/src/storage/immutable.ts).
