# Adversarial design review 34b

**Changes requested.** The revision closes the original issue-key disclosure, but the authority anchor, list proof, transaction semantics and deletion lifecycle still have blocking defects.

Reviewed working tree `68553007`. Read-only review. No edits, builds, tests or servers. The named advisor was unavailable, so this is an independent Codex review.

`D` below means `factory/protocol-v2/DESIGN.md`. Other paths are repository-relative.

## 1. Disposition audit

| Finding | Closed? | Assessment |
|---|---|---|
| C1 | Yes | Random issue keys eliminate both hash disclosures. The current usage path does not transmit the publication seed. |
| C2 | Partial | An established anchor helps. First-write enrollment, divergence recovery and concurrent advancement remain unsafe. |
| H1 | Yes | The new challenge binds the identity, founding history, tip, key, environment and ordered operations. |
| H2 | Yes | Client-selected slugs resolve the encryption dependency and define collision retry. |
| H3 | Partial | Publisher-scoped locators fix lookup occupation. The two tables lack global slug uniqueness. |
| H4 | Partial | Random authenticated nonces and unique insertion fix replay within a successful transaction. Retry and cleanup semantics remain incomplete. |
| H5 | Yes | The specified strict checks and separate signature verification match the existing verifier. |
| H6 | No | The reader lacks a complete, independently verifiable list-proof contract. |
| H7 | Yes | The ordinary policy-checked `inspectLink` acceptance rule is appropriate. |
| H8 | Partial | Metadata and grace are corrected. Eventual collection and live reader expiry remain unresolved. |
| H9 | No | Tombstone uniqueness contradicts re-enabling lists. Stale devices can recreate issues under new slugs. |
| H10 | Partial | Export preflight and the second ceremony are correct. The backfill promise exceeds the batch limits. |
| H11 | Yes | Removing the schema change preserves older passkey-value and backup compatibility. |
| H12 | Yes | Single form is now presentation behavior. The new heuristic has separate defects below. |
| M1 | Partial | The route matrix exists, but dispatch precedence and method handling remain incomplete. |
| M2 | Partial | In-memory canonical URL recovery, CSP and indexing are addressed. Resource selection and navigation remain unspecified. |
| M3 | Partial | The 500-item plaintext fits. The complete proof-bearing row has no enforced size bound. |
| M4 | Partial | Aggregate caps exist. Individual resource and verification budgets remain missing. |
| M5 | Partial | Correlation and invitation enumeration are disclosed. Credential identifiers and proof metadata are omitted. |
| M6 | Yes | Permanent readership and retained copies are explicitly acknowledged. |
| M7 | Partial | `resolve` finds an existing list, but cannot recover unlisted issues or reconcile ambiguous commits. |
| M8 | Yes | There is no new field to lose during settings reconstruction. |
| M9 | Partial | Title retention is acknowledged, but the closure description contradicts core behavior. |
| M10 | Partial | Rate limits and reader concurrency help. Storage quotas and endpoint-specific abuse controls remain missing. |
| L1 | Yes | No record or frame change remains. |
| L2 | Yes | Identity authorization is correctly distinguished from authenticator provenance. |
| L3 | Partial | Grammar and checksum are specified. The filtered vocabulary's actual cardinality and uniqueness still need validation. |
| L4 | Yes | Synthetic request, response and persistence markers are the right verification boundary. |

## 2. Blocking findings

### B1 — Critical · §34.4 · First writer can permanently capture the authority anchor

An invitation binds only `publisherId`, which is derived from the founding public key. It does not select a founding record or authority history.

A retired key can submit a valid historical chain with a divergent extension before the legitimate publisher's first write. The server permanently anchors that branch and subsequently refuses the legitimate history. The stated limitation about retirement lasting until the next write understates this failure.

Additionally, the stored tip hashes authority **bodies**, whereas the cited `relateHistories` compares approvals too, except at epoch zero. The proposed columns cannot implement the claimed comparison exactly.

**Evidence** — D:5339,5352–5361; `packages/protocol/src/records.ts:199–203`; `packages/protocol/src/authority.ts:103–130,144–171`; `packages/protocol/src/v2/value-key.ts:129–140`.

**Fix** — Enroll a trusted epoch-zero hash and current history commitment alongside each invitation. Define authenticated advancement, administrative recovery and retirement synchronization. Store a commitment sufficient for the chosen history-equivalence rule. Make advancement conditional inside the transaction.

### B2 — High · §§34.3–34.6 · The reader cannot reconstruct the signed list challenge

An assertion signs the entire ordered batch, including the nonce, environment and every operation. The reader receives a list ciphertext, an undefined `proof` and a revision. The described proof does not specify how to reconstruct the other operations or establish the resulting revision.

WebAuthn client data contains the challenge digest. It does not recover its preimage. Returning every operation also exposes unrelated batch metadata.

The reader additionally needs to bind the list's founding authority to the children's publication identity. Equal publisher IDs alone permit different founding histories. Duplicate edition hashes do not detect two different editions claiming the same sequence.

**Evidence** — D:5346,5353–5357,5379,5389–5393; `packages/protocol/src/webauthn.ts:215–242`; `packages/protocol/src/v2/types.ts:115–123`; `packages/protocol/src/v2/link.ts:286–318`.

**Fix** — Freeze a verifiable proof envelope containing the complete signed commitment and a membership proof for the list operation, or use a separately signed list manifest. Bind the resulting revision, locator, environment and slug. Require the signer's epoch zero to match the child identity and reject conflicting sequences. Verify historical assertions without requiring a still-live write nonce.

### B3 — High · §§34.3–34.4 · D1 batch success does not establish mutation success

A conditional update matching zero rows is a successful SQL statement. Consequently, a stale list revision or foreign deletion can leave the nonce consumed, the anchor advanced and earlier operations committed.

The anchor comparison also occurs before the batch. Two concurrent requests can validate against the same old tip and subsequently overwrite one another.

The nonce insertion itself is sound if it is an ordinary unique insert. Its protection does not extend to these other conditions.

**Evidence** — D:5357–5359; `apps/web/src/usage/record.ts:201–205,248–265`; [Cloudflare D1 batch semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/).

**Fix** — Make ownership, live state, expected revision and expected authority tip transactional preconditions that cause an actual SQL error on failure. Define conflict attribution, duplicate operations, nonce expiry at consumption and a durable request receipt for lost responses. Test competing requests against real D1 semantics.

### B4 — High · §§34.2–34.6 · Tombstones contradict list recreation and slug identity

`UNIQUE(publisher, locator)` survives deletion. Re-enabling the same publication recomputes the same locator, so inserting the promised new slug conflicts with the tombstone. Updating the original row's slug loses the old reservation.

Separately, `short_issue` and `short_list` have independent primary keys. Both can contain the same slug. Their public URLs are identical, and the reader has no specified way to determine which API to call.

**Evidence** — D:5319,5327–5329,5336–5344,5355–5358,5377–5386.

**Fix** — Give all slugs one permanent namespace with a resource kind. Separate the current list pointer from immutable slug reservations. Define generation and revision preconditions for creation, deletion and explicit re-enabling. Return the resource kind from one bounded lookup.

### B5 — High · §§34.2–34.7 · A stale device can recreate a removed issue

Tombstones protect a slug. They do not protect an edition. The design expressly permits another device to shorten the same unlisted issue using a fresh key and slug.

A device holding an older publication can therefore undo an intentional removal through automatic backfill. After losing a response, even the original device cannot distinguish an unsuccessful write from a committed one without a receipt.

Listing mode also has no authoritative cross-device representation. A list containing items does not establish whether the publisher selected automatic shortening.

**Evidence** — D:5329,5344,5367–5369,5381,5400–5405; `packages/protocol/src/v2/value.ts:103–113`.

**Fix** — Introduce a stable publisher-scoped opaque edition locator and retained deletion generation, or explicitly narrow removal to an individual URL. Persist listing mode, pending operations and receipts independently of issue content. Require reconciliation before automatic backfill and explicit restoration after deletion.

### B6 — High · §§34.3–34.6 · The new protocol sends credential identifiers to the Worker

The publisher record contains a founding credential ID. Every authority key descriptor contains another, and approval proofs carry credential IDs too.

Section 30 deliberately avoids transmitting this history because of that exact property. Section 34 now requires it and stores a list proof that may redistribute it publicly. The metadata disclosure omits this change.

**Evidence** — D:2665,2686,5345,5356,5389; `packages/protocol/src/records.ts:9–41`; `apps/web/src/usage/report.ts:50–62`.

**Fix** — Resolve the privacy change explicitly before implementation. Either authorize and document transmission, retention and redistribution of credential identifiers, or adopt an enrollment and proof representation that avoids them. Simply stripping identifiers from existing hashed records invalidates verification.

### B7 — High · §34.7 · “Every issue” cannot be one prepared batch

A batch permits 100 operations. Creating 100 issues and their list requires 101. Two MiB can be exceeded much earlier. A publication permits 65,536 editions, and only the newest 500 can appear in the list.

The design also gives no recovery rule when some batches succeed and subsequent ceremonies are cancelled.

**Evidence** — D:5346,5355–5356,5401–5403; `packages/protocol/src/v2/limits.ts:5–18`; `packages/core/src/v2/share.ts:67–124`.

**Fix** — Plan batches by actual encoded bytes and operation count, reserve capacity for list updates, disclose the ceremony count and persist acknowledged progress. Define whether older-than-500 issues are shortened at all. Reconcile partial completion before retry.

### B8 — High · §34.8 · A presentation heuristic triggers destructive publication closure

An ordinary publication with one matching title is indistinguishable from an ad-hoc issue. The design calls that harmless, then specifies publication closure on deletion.

Core closure removes the publication, log, rows, drafts and settings. It is a separate signed operation. An existing publication can therefore lose unrelated drafts because two titles happen to match.

The statement that its title stays like any publication title is also inaccurate after closure. The retained close contains an ID and proof.

**Evidence** — D:5411–5413; `apps/web/src/studio/Home.svelte:619–642,699–702`; `packages/core/src/v2/publication.ts:475–478,502–514`; `packages/protocol/src/v2/value.ts:103–112`.

**Fix** — Keep the heuristic presentation-only. Never infer permission to close a publication from matching titles. Use an explicit closure confirmation that enumerates affected drafts and invokes the existing close ceremony. Specify expiration separately.

## 3. Other material findings

### B9 — Medium · §34.2 · Seed stability is supported, but the secrecy claim needs qualification

**Confirmed:** Studio generates 32 random bytes, preserves them on revision, and verification checks the publication ID against the seed. The usage report transmits commitments and deleted hashes, without the raw seed. I found no current application request forwarding that field to the Cloudflare Worker.

Two qualifications remain. Backups and local records also contain the seed. The protocol validates its shape and identity relationship, not its original entropy. Moreover, a normal link need not contain the first publication revision.

**Evidence** — D:5326–5328; `packages/core/src/workspace.ts:57–75`; `packages/core/src/v2/state.ts:73–84`; `packages/core/src/backup/logs.ts:106`; `packages/protocol/src/v2/inspect.ts:94–113`; `packages/protocol/src/v2/link.ts:307–309,357–358`; `apps/web/src/usage/report.ts:54–62`; `packages/protocol/src/v2/types.ts:140–148`.

**Fix** — Derive from any verified revision. Freeze decoded input bytes, HKDF salt, output lengths and vectors across revisions and restoration. State the entropy assumption for imported publications and include the seed in synthetic disclosure tests.

### B10 — Medium · §34.8 · Reader and Studio can disagree about single-issue presentation

The reader renders the edition's frozen publication settings. Its opened model also holds the head's current publication settings. Studio prefers local settings, including unsigned changes. A rename can yield three different titles for the same issue.

Studio additionally rejects duplicate publication names, treats one particular title as a placeholder and automatically selects the last publication for unassigned drafts.

**Evidence** — D:5411–5412; `packages/reader/src/state.ts:96–111`; `packages/reader/src/verify-link.ts:78–94`; `packages/reader/src/page/edition.ts:89–120`; `packages/core/src/v2/publication.ts:90–110`; `apps/web/src/studio/start.ts:25–26,68–82,132–141`; `factory/amendments.md:47`.

**Fix** — Define one predicate using the verified head size and an explicitly selected signed configuration. Carry its result into the reader view. Define Studio behavior for missing, unsigned and pruned entries, duplicate titles, placeholder titles and automatic publication selection.

### B11 — Medium · §34.6 · The route matrix still conflicts with dispatch order

The Worker rejects every proposed POST before Astro except the existing usage route. The host gate strips a trailing slash, rejects unknown Studio routes and classifies unknown reader routes as missing. Middleware can replace an API's own 404 with Markdown.

The proposed catch-all 404 also conflicts with the Worker's general 405 behavior. HEAD, queries and API-error response formats remain ambiguous.

**Evidence** — D:5373–5386; `apps/web/src/worker.ts:29,40–50,69–77,110–126`; `apps/web/src/surfaces.ts:39–58,93–103,112–123`; `apps/web/src/middleware.ts:31–53`.

**Fix** — Specify one exact short-route classifier shared by Worker, host gate and middleware. Apply it after host validation and before generic method checks, slash normalization and document negotiation. Preserve the Studio rewrite. Define HEAD, wrong methods, malformed paths, queries and error headers explicitly.

### B12 — Medium · §§34.5–34.6 · Expiry and navigation guarantees exceed the reader contract

The reader samples time when verification starts. An already rendered issue or list can remain visible past expiry. The current mount also reads `location.href` again on history and fragment changes. A one-time in-memory substitution does not cover those transitions.

Write-driven cleanup provides no eventual collection guarantee when writes cease.

**Evidence** — D:5359,5365–5367,5386–5394; `packages/protocol/src/v2/expiry.ts:8–26`; `packages/reader/src/state.ts:72`; `apps/web/src/reader/mount.ts:12,34–53`.

**Fix** — Specify expiry timers and restoration checks, including the exact inclusive grace boundary. Route navigation through the short-link resolver, cancel outdated work and strictly parse canonical 16-byte keys. Define indexed cleanup with a guaranteed maintenance path or disclose indefinite retention of unread rows.

### B13 — Medium · §§34.3–34.4, 34.9 · Resource budgets remain incomplete

The 2 MiB request ceiling exceeds D1's 2,000,000-byte row limit. The 75 KB list estimate excludes its proof. Legal authority histories can be substantial. An invited writer can also accumulate permanent issue tombstones without a storage quota.

Ten writes a minute does not bound nonce issuance, resolution, retained storage or aggregate verification cost.

**Evidence** — D:5336–5346,5355–5360,5417; `packages/protocol/src/limits.ts:15–30`; `packages/protocol/src/v2/limits.ts:24–32`; [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

**Fix** — Bound each ciphertext, proof, encoded database row, response and validation workload. Set publisher quotas including tombstones, classify all endpoints for rate limiting and specify fail-closed behavior for unavailable dependencies. Update the pending amendment to cover the additional limiter.

### B14 — Low · §34.1 · Advertised slug capacity is unproven

The stated capacity assumes all 7,776 original words survive filtering. The proposed length, character and reserved-word constraints can reduce that number.

**Evidence** — D:5319–5322.

**Fix** — Assert distinct vocabulary entries matching the complete grammar, freeze its version and checksum, and calculate capacity from the resulting count cubed.

**Verdict — Changes requested.**