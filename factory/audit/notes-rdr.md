# Slice rdr: MP-RDR, MP-CAT, MP-A11Y

Counts: done 4, untested 12, partial 8, missing 2, blocked-owner 0 (26 ids). Rows: `rows-rdr.tsv`.

## Done rows: clause to test

MP-RDR-002 Verification before presentation
- Changed protected content prevents verified presentation: `packages/reader/test/corpus.test.ts::is rejected with` (tampered-record INVALID_HASH, rendered as the rejected view with no `.mr-body`); `packages/protocol/test/inspect.test.ts::is rejected with`.
- Mismatched key: `packages/protocol/test/protocol.test.ts::rejects a signature from a different key`; `packages/protocol/test/protocol.test.ts::rejects a key descriptor whose fingerprint does not match its public key`; `packages/protocol/test/builder.test.ts::a snapshot signed by a key outside the chain is INVALID_AUTHORITY`.
- Mismatched root or proof: corpus tampered-merkle-proof via `corpus.test.ts::is rejected with`; `packages/protocol/test/merkle.test.ts::every 17-leaf proof fails with`.
- Mismatched record or authorization: corpus tampered-signature, authority-discontinuity, wrong-origin, wrong-rp via `corpus.test.ts::is rejected with`.
- Nothing is labelled verified before checks finish: `corpus.test.ts::verified content is never in the DOM before verification settles`.
- Stable error: each corpus case asserts the exact `.mr-code` error code.

MP-RDR-006 Incomplete links
- Missing fragment offers paste/import: `corpus.test.ts::with no source the empty view explains how to open a link or file` (the host passes null when the hash has no `p=`, `apps/web/src/reader/mount.ts`).
- Truncated link explains and offers paste: `corpus.test.ts::a truncated link is rejected with a recovery action and the paste form`.
- Catalog entry without content is explicit and not substituted: `corpus.test.ts::the sparse bundle opens on its missing featured edition and marks it in the catalog` (no `.mr-body`); `content.test.ts::the catalog distinguishes available and missing entries by text and opens missing ones explicitly`; `content.test.ts::selecting a hash outside the signed manifest is refused`; through a link, an unlisted `e=` is INVALID_TRANSPORT (`packages/protocol/src/inspect.ts`), tested by `packages/protocol/test/codec.test.ts::an e that is not listed`.

MP-RDR-007 Safe navigation
- Only supported schemes, no executable ones: `packages/content/test/validate.test.ts::mixed-case javascript link` (and the hostile list); `reader.test.ts::refuses edition links outside the manifest even when handed such a tree` (javascript: rendered as text).
- External-link policy (rel, target, referrer): `content.test.ts::links carry the required rel, safe targets and only allowlisted attributes`.
- Payload never becomes query or path: edition links assert `#p=...&e=` in `content.test.ts::links carry the required rel...` and `content.test.ts::a manifest-edition link navigates inside the reader and tells the host`.
- External resources load only by user navigation: `reader.test.ts::no network call or console output carries the payload across every view` (no fetch/XHR/beacon, no img/link/script with a src or href).

MP-RDR-008 Collection admission
- Explicit Save after verification, records and proofs saved: `reader.test.ts::saves the transported records and proofs once, and reports each result` (6 records, 6 proofs).
- Idempotent: same test, second save reports already saved and stores nothing.
- Atomic: `packages/adapters-browser/test/collection.test.ts::the same hash over different bytes is refused and nothing is saved`.
- Quota keeps the edition readable and offers export: `reader.test.ts::a full disk keeps the edition open and points to the file export`.

## Evidence that lives only in package scripts

`packages/editor/scripts/check-journeys.ts` and `packages/reader/harness/journeys.ts` hold most of the keyboard, 44 px, 320 px and 200% evidence. Neither is in the root `test` or `test:e2e` scripts. The rows say so in `gap`.

## Spec contradictions

Compared: each slice requirement's `definition` in `spec/requirements.json`, `factory/amendments.md`, `AGENTS.md` and `spec/HUMAN-AGENTS.md`. I did not read the qa-cases.

- `factory/amendments.md` (publisher mark row) says `apps/web/src/brand/hills.ts` holds the hill algorithm. That file does not exist. The algorithm is in `packages/brand/src/hills.ts`, which matches AGENTS.md ("`@manifest/brand` owns ... the hill mark algorithm"). The comment at the top of `packages/reader/src/mark.ts` repeats the stale path. The reader imports `hillPath` and `seedFromIdentity` from `@manifest/brand`.
- MP-A11Y-006 is titled for 44 px targets, but its acceptance text asks only for real-device input tests. The row treats both as required.
- No other contradiction found in the material compared.

## Owner-only

- MP-RDR-004, MP-A11Y-001, MP-A11Y-002, MP-A11Y-003, MP-A11Y-004: human keyboard and screen-reader review (VoiceOver, NVDA). Automation can't stand in for it under MP-A11Y-001.
- MP-A11Y-006: real-device tests on the mobile browser matrix. No WebKit runs on this machine (AGENTS.md).
- MP-RDR-009: link compatibility in real messaging apps (MP-Q022).
- MP-A11Y-009: a real production-compatible agent credential provider for the unattended profile (MP-ACT-003, MP-ACT-014), plus an is-agentic scan of the deployed site. The code gaps (system.describe, approval profile, SDK/CLI) can still be built first.

## Defects seen

- `packages/reader/src/reader.css`: `.mr-choice` (the Display panel's color radios and the contrast checkbox) has `min-height: 32px`, below the 44 px product target. MP-A11Y-006 is `partial` for this reason.
- `packages/reader/src/mount.ts` `render`: `renderInert` is not guarded. An exception while building the sheet leaves the view half-replaced, with no error view (MP-RDR-010).
- `packages/reader/src/page/views.ts`: the rejected and content-rejected views give no way to save the received bytes as a file (MP-RDR-010 asks for file-export guidance that keeps the bytes).
- `packages/reader/src/mount.ts` `render(true)`: on every reopen, including popstate and hashchange, focus moves to the nameplate and the page scrolls to the top, so the reading position is lost (MP-A11Y-008).
- `packages/adapters-browser/src/storage/immutable.ts` `putImmutable` compares against an existing copy but never recomputes the hash on a first write (trail F7, confirmed in code).
- `packages/core/src/editions.ts` `continuingSelection` always includes every edition. Core accepts subsets (`packages/core/src/freeze.ts`), but Studio cannot choose one (MP-CAT-004).
- The reader has no library view. Saved items can't be listed or reopened from the reader, so MP-CAT-005 branch visibility has no surface.
- No editor or Studio stylesheet has a `prefers-reduced-motion` rule. No animations were found, so the risk is low.
