# Adversarial design review 34c

**Changes requested.** The third draft removes several genuine failure modes. I found no new critical defect, but five high-severity findings remain, including three in the write path. The stop rule at `DESIGN.md:5309` applies.

Reviewed working tree `c6ce3e8b`. Read-only inspection, including current Cloudflare and SQLite documentation. No edits, builds, tests or servers. The named advisor was unavailable.

`D` means `factory/protocol-v2/DESIGN.md`. Other paths are repository-relative.

## Blocking findings

### C1 — High · §§34.2, 34.4 · Enrollment can restore retired authority

`inspectLink` establishes that the supplied history is internally valid. It cannot establish that it is current. An older, still-readable issue can enroll a retired key, including when replacing an existing grant.

There is a second problem. A previously signed grant can arrive after a successful revoke, or after a newer grant, within its nonce lifetime. The transaction has no expected grant generation. It can restore the superseded keys.

The first-writer capture from B1 is gone. Administrative rollback remains possible.

**Evidence** — D:5327–5330,5356–5365; `packages/protocol/src/v2/link.ts:286–295`; `packages/protocol/src/authority.ts:109–130`; `packages/core/src/v2/share.ts:93–108`.

**Fix** — Make enrollment explicitly independent of publication authority freshness. Show the exact publisher, epoch and key changes for administrative confirmation. Require trusted confirmation of the current keys. Maintain a monotonically increasing grant generation, including after revocation. Sign the expected generation and enforce it in the grant/revoke transaction.

### C2 — High · §§34.2, 34.4 · The transaction has no complete authorization predicate

The prescribed preconditions require an owned live row for every non-put operation and an unrevoked database key for every write. Neither applies to an administrator granting a new publisher from configuration.

The distinction between an admin principal and an enrolled writer is also insufficiently defined. Looking up a key ID globally or falling back to any admin key would be unsafe. A key can legitimately occur under multiple publishers.

Revoking a database grant cannot disable an administrator still present in the Worker variable.

**Evidence** — D:5325–5331,5357–5365,5393; `packages/protocol/src/records.ts:199–202,213–232`; `packages/protocol/src/authority.ts:121–130`.

**Fix** — Specify separate authorization branches.

- Writer operations require the exact enrolled `(publisher, keyId, publicKey, generation)` still active at commit.
- Administrative operations require the exact configured `(publisher, keyId, publicKey)` tuple and an explicit administrative operation allowlist.
- Validate configured and granted P-256 keys, recompute key IDs, reject duplicate or ambiguous entries, and fail closed on malformed configuration.
- Define admin removal through configuration and distinguish it from writer revocation.

### C3 — High · §34.4 · Mutation and retry semantics are incomplete

The proposed `json('x')` guard itself is sound. The problem is what it guards.

An owned live row is insufficient for `list-issue` and `unlist-issue`. Neither requires `kind = 'issue'`. No transactional precondition enforces the quota, a valid listing state, or nonce expiration at consumption.

The retry rule contradicts the absent-row precondition. A ciphertext digest cannot identify a `put-list`, which has no ciphertext. For issues, an identical ciphertext can accompany different expiry, locator or wrapped-key values.

**Evidence** — D:5341–5348,5356–5367.

[Cloudflare's D1 batch contract](https://developers.cloudflare.com/d1/worker-api/d1-database/) confirms atomic rollback on statement failure. [SQLite CASE](https://sqlite.org/lang_expr.html) evaluates branches lazily, and [SQLite JSON](https://sqlite.org/json1.html) rejects malformed JSON. D1 [supports `json()`](https://developers.cloudflare.com/d1/sql-api/query-json/). These establish the mechanism, without establishing that the proposed predicates are sufficient.

**Fix** — Freeze an operation-by-operation transaction table. Include row kind, ownership, live state, quota, current authority and nonce validity. Define an immutable creation commitment covering every put field, including kind and publisher. An exact authorized retry of a live matching creation succeeds without mutation. A deleted or conflicting creation fails. Specify nonce collection and conflict attribution separately, since identical JSON errors do not identify which condition failed.

### C4 — High · §§34.3, 34.5 · HKDF does not establish the claimed list identity or endorsement

The revised child check is useful. It prevents an unrelated publication with a different seed and publication ID from passing.

It omits the founding authority, however. Two different epoch-zero histories under the same founding public key can have the same publisher ID, seed and publication ID. Section 31 deliberately distinguishes those publications.

More fundamentally, any reader holding a full link knows the list key. An invited publisher who holds another publisher's links can create their own list row, encrypt those issues and satisfy every child check. The response supplies no authenticated connection between the list owner and the verified children's publisher. The issues are authentic, but the author's listing decision is unproven.

**Evidence** — D:2832–2842,5336,5347–5350,5376–5384; `packages/protocol/src/records.ts:199–202`; `packages/protocol/src/v2/types.ts:115–123`; `packages/protocol/src/v2/link.ts:294–308`.

**Fix** — Derive both values from decoded seed bytes and the complete `publicationIdentity`. Bind the listing to the verified publisher. If independent verification of author-selected membership remains required, provide a verifiable authorization for each listing. Otherwise explicitly trust the service for membership, enforce owner matching, and narrow the reader's assurance accordingly.

### C5 — High · §§34.3–34.6 · Publication listing has no authoritative On/Off state

There is no unique live list per `(publisher, locator)`, no operation to resolve a locator, and no way for a second device to discover whether listing is enabled.

Two devices can create different live list slugs. Turning one off leaves the other serving the same issues. A stale device can also list a new issue after the publisher turned listing off.

The statement that readers can ask for a locator describes an endpoint absent from the route table.

**Evidence** — D:5341–5349,5358–5365,5373–5380,5390–5392; `packages/protocol/src/v2/value.ts:103–113`.

**Fix** — Require a unique live list per publisher and locator, retaining historical slug reservations independently. Add authorized resolution of the current list and its generation. Require that generation when listing an issue, including during `put-issue`. Turning Off must invalidate outstanding listing requests. Explicitly define whether old memberships survive re-enabling.

## Other material findings

### C6 — Medium · §§34.4, 34.5, 34.10 · The resource limits do not compose

Fifty rows approaching the write ceiling can represent roughly 75 MB of request-sized material, before database conversion, serialization and response buffering. Four concurrent reader verifications do not bound Worker memory.

Five thousand maximum-sized writes approach 7.5 GB before overhead. Permanent tombstones also make the quota a lifetime allocation. One `SHORT_LIMIT` configuration does not provide the two independently specified thresholds.

**Evidence** — D:5363–5367,5377,5384,5417; `factory/amendments.md:88`; [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Worker limits](https://developers.cloudflare.com/workers/platform/limits/), [rate-limit bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).

**Fix** — Bound ciphertext and wrapped-key bytes individually, paginate by aggregate response bytes, add storage quotas and indexes, and define nonce cleanup. Use separate limiter configurations or one explicitly shared threshold. Document that Cloudflare's limiter is approximate and location-scoped.

### C7 — Medium · §§34.5–34.6 · The route matrix is still incomplete

The proposed classifier precedence is correct for `/s/`. It does not cover `/admin`, administrative grant enumeration, list resolution or the first items page without a cursor. The existing Studio gate rejects `/admin`.

The admin page needs an authenticated read mechanism. A public publisher ID or successful nonce request cannot establish administrator status.

**Evidence** — D:5371–5380,5389–5393; `apps/web/src/worker.ts:29,40–50,110–126`; `apps/web/src/surfaces.ts:51,93–103,112–123`; `apps/web/src/middleware.ts:30–53`.

**Fix** — Complete the route matrix with authenticated administrative reads, Studio `/admin`, list resolution, optional cursor grammar, query rejection rules, and explicit error headers. Preserve the proposed early classifier and Studio rewrite. Exercise both hosts and Markdown negotiation.

### C8 — Medium · §§34.5, 34.7 · List verification is only page-local

Two legitimate short links for the same edition are expressly supported. When listed, the duplicate rule hides both. When the duplicates occur on different pages, the reader cannot implement “keeps neither” without tracking and retracting earlier results.

The expiry timer is specified for issue pages, without equivalent behavior for already rendered list titles. The existing reader samples time when opening an issue.

**Evidence** — D:5383–5385,5390,5397–5398; `packages/reader/src/state.ts:72`; `packages/protocol/src/v2/expiry.ts:21–26`.

**Fix** — Deduplicate identical edition hashes into one entry. Track conflicting sequences across pages and remove earlier conflicts. Recheck signed expiry before rendering and on restoration, and schedule removal of expired list entries. Preserve the inclusive 300-second boundary.

### C9 — Medium · §§34.3, 34.7, 34.10 · Privacy and key-format claims need narrowing

The wrapped key lacks a specified nonce and wire layout. HKDF input encoding remains ambiguous. Imported seeds are assumed to have sufficient entropy.

Time Travel retains database metadata and enrolled keys alongside ciphertext. The nonce endpoint also exposes invitation membership. The amendment's assertion that issue keys live only in fragments conflicts with local storage and wrapped-key recovery.

**Evidence** — D:5336,5347–5350,5356,5390,5399,5418; `factory/amendments.md:88`; `packages/protocol/src/v2/link.ts:307–309`.

**Fix** — Freeze decoded input lengths, independent random wrapping nonces, tag placement and vectors. Document imported-seed assumptions, invitation enumeration, retained metadata and every location holding recoverable key material.

### C10 — Medium · §34.8 · The presentation rule still has lifecycle gaps

Removing inferred closure resolves B8. The copied title nevertheless survives expiry and deletion in publication metadata. Once the edition becomes a stub, Studio no longer has its title to evaluate the presentation rule. A newly created unsigned publication has the same classification problem.

The existing placeholder title is also treated specially.

**Evidence** — D:5405–5406; `packages/protocol/src/v2/carry.ts:33–44`; `packages/core/src/v2/publication.ts:90–110`; `apps/web/src/studio/start.ts:25–26,41–43,126–135`.

**Fix** — Specify unsigned, pruned, deleted and placeholder-title behavior. Disclose title retention before creating an expiring standalone issue. Keep explicit closure separate.

## §34.12 disposition audit

| Earlier findings | Disposition |
|---|---|
| C1 | Closed for the original hash disclosure. |
| C2, H1, B1 | Partial. Trusted enrollment removes first-writer capture. Enrollment rollback and authorization remain open. |
| H2 | Closed. |
| H3, B4 | Partial. Global slug namespace fixed. Live list uniqueness missing. |
| H4, B3 | Partial. Transaction mechanism sound. Preconditions and retries incomplete. |
| H5 | Closed at design level. Retain strict `checkAssertion` and separate signature verification. |
| H6, B2 | Open. Child verification does not authenticate membership or complete publication identity. |
| M3 | Closed by removing the list blob. |
| H7 | Closed for initial verification. |
| H8, B12 | Partial. Collection and navigation improved. Live list expiry remains open. |
| H9, B5 | Closed for individual URL removal. Publication listing races remain. |
| H10, B7 | Closed by scope reduction. |
| H11, H12, M8, L1, B8 | Closed. |
| M9, B10 | Partial. Presentation predicate improved. Lifecycle gaps remain. |
| M1, M2, B11 | Partial. Classifier ordering fixed. Route inventory incomplete. |
| M4, M10, B13 | Partial. Aggregate storage, response and limiter budgets remain. |
| M5, M6 | Partial. Permanent readership disclosed. Metadata and invitation disclosure incomplete. |
| M7 | Open for publication lists. Device-local issue links are an explicit limitation. |
| L2, L3, L4, B14 | Closed at design level. |
| B6 | Closed. Public-key enrollment avoids credential-ID transmission. |
| B9 | Partial. Seed stability established. Encoding and entropy assumptions remain. |

The ID-copy unit in §34.9 is independently buildable. The short-link server should return to the owner under the stated stop rule before another draft.

**Verdict — Changes requested.**