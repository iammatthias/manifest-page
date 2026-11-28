# Slice `pro`: MP-PRO-* coverage notes

Audited at `a49899f` in `/Users/iam/Developer/manifest-page-worktrees/audit`. `bun test` in `packages/protocol` passed 249 of 249 at this head. Paths are repo-relative.

Rule for negative clauses ("no name registry", "no network lookup"). If the clause has a code path a test can exercise, it needs a test that drives that path with a trap. If there is nothing to drive, a grep showing the code is absent counts. Under this rule MP-PRO-005 ("no name registry") passes on absence. MP-PRO-006 ("no lookup when a record is missing") fails, because the missing-content path has no test with a network trap.

e2e evidence. `tests/e2e/worker-gate.test.ts`, `studio-enroll.ts`, `journey.ts` and `signin.ts` are wired into the root `test:e2e`. They need a running preview and Chromium. Their passkey steps use the Chromium virtual authenticator. They count as code-path evidence and never as real-device evidence. The `production mode refuses the development hosts` check in worker-gate runs only with `EXPECT_PRODUCTION_REFUSAL` set, so no row cites it.

## Done rows: clause to test

Done rows are MP-PRO-005, 012, 014 and 040. MP-PRO-003 (link hole under 080 and the C1 residual), 011 (exact-string preservation rests on a weak test) and 032 (no agent-provider adapter, and labelling enforced only by comments and a flag) were downgraded after review. Their partial evidence is in the rows file.

### MP-PRO-005
- Identity is the founding key fingerprint and is independent of creation time: `packages/protocol/test/protocol.test.ts::the same key and time give the same identities` and `::the publisher identity ignores the creation time, the authority hash does not`.
- It matches the corpus: `packages/protocol/test/conformance.test.ts::founding the fixture key reproduces the publisher record bytes and identifiers`.
- The identity survives authorization history (added and retired keys): `packages/protocol/test/builder.test.ts::a snapshot signed by a newly added key verifies` and `::an old snapshot stays valid under its historical authority after a key retires`.
- No name registry: nothing in `packages/*/src` or `apps/web/src` implements one, and the Worker refuses every method except GET and HEAD. This is the negative-clause rule above.

### MP-PRO-012
- The decoder rejects padding, whitespace, the alternate alphabet, bad lengths and nonzero trailing bits: `packages/protocol/test/protocol.test.ts` base64url `rejects %p` over `'AA==', 'A', 'AB', 'A A', '+/8A'`. Trailing bits in a URL are covered by `codec.test.ts` `noncanonical Base64url trailing bits`.
- Digests are complete. Truncated values are refused: `packages/protocol/test/codec.test.ts::a truncated e`. Short digests fail the schema mutations.
- keyId, publisherId and record-hash domains: `packages/protocol/test/conformance.test.ts::founding the fixture key reproduces the publisher record bytes and identifiers` and `packages/protocol/test/inspect.test.ts::the %s canonical fixture hashes to its vector`.
- Snapshot hash domain: `conformance.test.ts::the snapshot hash matches the vector`.
- publicationId domain: inspection recomputes it (`inspect.ts` `publicationIdOf`), so `inspect.test.ts::%s verifies with the vector result` fails if the domain breaks.
- WebAuthn challenge domain: `conformance.test.ts::every proof in the valid bundle verifies` recomputes the challenge for every corpus proof.

### MP-PRO-014
- Identity comes before gzip. Different compressions give the same snapshot: `packages/protocol/test/inspect.test.ts::%s verifies with the vector result`. The corpus JSON, `.manifest` and URL forms all produce the vector snapshotHash. Also `::re-encoding the valid bundle reproduces its canonical bytes through file and URL forms`.
- The signature is outside identity: `packages/core/test/journey.test.ts::prepare, publish, and the share URL verifies with the compiled document`. The receipt carries the snapshotHash computed before signing, and the inspected signed bundle has the same value.
- A single deterministic member: `packages/protocol/test/codec.test.ts::writes one member with mtime zero that a standard decoder reads back`.

### MP-PRO-040
- RFC 9162 shape with no duplicate-last-leaf (the 17-leaf vector): `packages/protocol/test/merkle.test.ts::the %d-leaf root and every proof reproduce`.
- Exact proof consumption, extra or missing siblings, and index below leafCount: `merkle.test.ts::every 17-leaf proof fails with %s` and `::a single-leaf tree accepts only the empty path`.
- 65,536 leaves with 16 siblings work and 65,537 fail: `merkle.test.ts::a 65,536-leaf tree yields 16-sibling proofs that verify at both edges`.
- Deduplication by full hash: `packages/protocol/test/builder.test.ts::a founding-key bundle verifies through URL and file transports, with duplicates merged` (5 records from 6 with one duplicate).
- Raw unsigned-byte order: the corpus `valid.bundle.json` records are sorted by raw bytes and not by Base64url string order (checked here: the string sort differs). So `inspect.test.ts::%s verifies with the vector result` would fail under string-order comparison.
- Authority certificates and assertions are not leaves: `conformance.test.ts::the snapshot hash matches the vector` (vector leafCount and root).

## Spec contradictions and amendment interactions

- User handle. PROTOCOL.md §3.1 and DATA.md say 32 random bytes. `factory/amendments.md` (2026-11-21) says 8 bytes of creation time plus 24 random bytes. `packages/protocol/src/recover.ts` and `apps/web/src/studio/passkey.ts` follow the amendment. The `FoundedPublisher` wording still says random.
- Error codes. PROTOCOL.md §9 (MP-PRO-070) lists codes that differ from `spec/schemas/api.schema.json` `Error.code`. Core maps between them in `packages/core/src/boundary.ts` (for example `BRANCH_CONFLICT` becomes `HISTORY_FORK`, and `CREDENTIAL_UNAVAILABLE` becomes `PASSKEY_UNAVAILABLE` in `publish.ts`). No amendment records the mapping.
- Recovery action identifiers. MP-PRO-070 requires one per error but defines none. `packages/protocol/src/errors.ts` invents `Resolution` (`request-new-copy`, `export-as-file`, and others). No amendment.
- Client-data numbers. PROTOCOL.md leaves numbers in WebAuthn client data unspecified. The amendment rejects non-safe-integers there, and `webauthn.ts` uses `parseProtocolJson`, so it complies.
- Heading id. `spec/conformance/fixtures/document.canonical.json` has `id="zine-title"` for `# Fixture`, but the compiler derives `zine-fixture` (trail Open list). This touches MP-PRO-080's deterministic compiler output.
- Code precedence. MP-PRO-070 fixes the step order, but `reference.py` reports different codes for simultaneous defects (Codex protocol review: 160 differences, zero acceptance differences). The spec has no shared precedence fixture.
- Preparation binding versus project revision. MP-PRO-060 binds the expected project revision, so any unrelated draft save stales a preparation. This is a known behavior, asserted by `packages/core/test/publish.test.ts` `saving an unrelated draft`. It is in the trail Open list.

## Needs the owner

- MP-PRO-030 and MP-PRO-032: real passkey enrollment and assertion on physical devices (Safari, Chrome, platform providers). Only the Chromium virtual authenticator has run. The code-side add-key flow is also missing.
- MP-PRO-001, MP-PRO-002 and MP-PRO-082: observation of the deployed production Worker (HTTPS, the two origins, the rpId in production, response headers). Code and test gaps remain on each, so none is `blocked-owner`.
- No row in this slice is purely owner-blocked.

## Defects seen in code

- `packages/reader/harness/journeys.ts` and `packages/editor/scripts/check-journeys.ts` hold no check that closes a gap in this slice. Neither is wired into root `test` or `test:e2e`. The editor harness check `Image button inserts a local asset shown from a Blob URL` runs against fake services and is not an authoring image pipeline.

- `packages/reader/src/policy.ts`: the document check only requires used assets to be listed. A listed but unused asset passes (Codex recovery review C1 residual). It violates §3.5 and MP-PRO-070 step 8.
- `packages/protocol/src/inspect.ts` `authenticate`/`loadClosure`: a cached predecessor of the wrong kind returns undefined and is reported `CONTINUITY_UNVERIFIED` instead of failing the edition (C4 residual).
- `packages/protocol/src/inspect.ts`: digest, verify and recordHash awaits run outside `Deadline.race`, and `packages/reader/src/mount.ts` awaits validation on the main thread with no worker (C3 residual).
- `packages/protocol/src/inspect.ts` and `webauthn.ts`: the total raster-pixel budget and standalone `verifyProof` authenticator-data and signature length checks run after key import or digests (C6 residual).
- `packages/content/src/policy.ts` `checkLink`: the mailto branch returns before the credentials check and accepts `mailto:reader@` and `mailto://user:secret@host/x`. URL acceptance differs between Bun and Chromium (Codex content review items 2 and 3).
- `packages/editor/src/preview/render.ts`: Studio preview uses its own renderer. It allows `class` on code and `title` on img, which the reader allowlist lacks, so the preview is not the reader's validated builder (MP-PRO-082).
- `packages/core/src/content-policy.ts`: the author-side policy fails closed on every asset, so no edition with images can be published (MP-PRO-081).
- `packages/core/src/freeze.ts` `signingKey`: when no local credential matches, it falls back to `active[0]`. That is still an active key, but it may be one this device cannot sign with. That causes an avoidable prompt failure rather than an authority violation.
- `packages/core/src/publish.ts`: the discarded set and the signed-uncommitted envelopes are in-memory maps, so a reload forgets a discard and loses a signed but unsaved edition (trail Open item, MP-PRO-060).
- `apps/web/src/surfaces.ts` allowlists `/docs`, `/docs/format`, `/docs/sdk`, `/docs/agents`, `/about`, `/privacy`, `/contact`, `/llms.txt`, `/sitemap.xml`, `/robots.txt`, `/draft` and `/library`. `apps/web/src/pages` has none of them, and there is no `apps/web/public`.
- Untested branches in `packages/protocol/src/webauthn.ts`: the `crossOrigin`/`topOrigin` branch (`cross-origin` failure) and the AT and reserved assertion flags.
