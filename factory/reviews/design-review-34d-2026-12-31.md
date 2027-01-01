## Verification review 34d

Reviewed `ed7cd71b`, read-only. **No critical findings. Five high findings remain.** `D` below means `factory/protocol-v2/DESIGN.md`.

### Blocking findings

**1. High — §§34.4, 34.13 · Listing proofs do not authenticate the listed content (C4).**

The reader checklist omits signature verification and comparison of the signed ciphertext and wrapped-key digests. Moreover, `list-issue` signs no ciphertext digest. A party holding the list key can reuse a valid wrapped key and substitute another verified edition from the same publication.

**Evidence** — `D:5358–5359,5377,5493–5501`, `packages/protocol/src/webauthn.ts:196–208`.

**Fix** — Include the ciphertext digest in `list-issue`, check it against the stored row inside the batch, return the proof with each item, and verify the complete assertion, signature, operation context and both digests against the received bytes.

**2. High — §§34.2, 34.6, 34.13 · Key rotation breaks listing existing issues (C4).**

A newly enrolled key can list an older short link whose frozen authority chain predates that key. The server accepts the write, but the reader necessarily rejects its proof.

**Evidence** — `D:5329,5391,5469,5498`, `packages/core/src/v2/share.ts:102–108`.

**Fix** — Before requesting a signature, require an enrolled signer active in the frozen child's final epoch. If unavailable, offer to re-export and shorten the issue under the current authority chain.

**3. High — §§34.4, 34.13 · Deletion can leave a list falsely enabled (C5).**

Generic `delete` accepts a live list slug. Administrative `purge` tombstones everything. Neither advances `short_list.generation` or switches it off. Studio can consequently report an enabled list with a dead URL and accept outstanding membership requests.

**Evidence** — `D:5362,5479–5482,5490–5492`.

**Fix** — Restrict `delete` to issue rows. Require `list-off` for list removal. Have `purge` atomically disable affected lists, advance their generations and tombstone their slugs.

**4. High — §§34.4, 34.13 · Exact retries still fail after successful creation (C3).**

The put guard requires remaining quota and an enabled matching list generation even for an identical existing creation. A successful final-quota write whose response is lost cannot be acknowledged on retry. Switching the list off creates the same problem.

**Evidence** — `D:5476,5485–5487`.

**Fix** — After authorization and nonce consumption, branch transactionally. An identical live commitment succeeds without mutation. Only an absent slug requires quota and current listing checks. A conflicting or tombstoned slug fails.

**5. High — §§34.2, 34.13 · A delayed purge can destroy a replacement grant's links (C1).**

`purge` is expressly exempt from the generation check. A valid administrative purge signed before revocation and re-enrollment can arrive afterward and tombstone the newly authorized publisher's links.

**Evidence** — `D:5356,5362,5466–5467,5482`.

**Fix** — Sign and enforce `expectedGeneration` for `purge` too. Preserve the monotonic generation across recovery.

### Closure audit

| 34c | Disposition |
|---|---|
| C1 | Partial. Grant and revoke ordering fixed. Purge remains unsafe. |
| C2 | Closed at design level. Separate configured-admin and enrolled-writer authorization predicates. |
| C3 | Partial. Exact retry remains inconsistent. |
| C4 | Partial. HKDF identity fixed. Listing authentication and rotation remain open. |
| C5 | Partial. Unique list state fixed. Removal bypasses it. |
| C6–C10 | No further high or critical blockers identified. |

The §34.12 dispositions therefore remain incomplete for H4/B3, H6/B2 and H9/B5. The original critical disclosure and first-writer authority capture remain closed.

**D1 guard confirmed.** [Cloudflare documents transactional batch rollback](https://developers.cloudflare.com/d1/worker-api/d1-database/), [SQLite evaluates CASE lazily](https://sqlite.org/lang_expr.html), and [D1 rejects malformed JSON](https://developers.cloudflare.com/d1/sql-api/query-json/). The `json('x')` mechanism is sound.

**Routing confirmed at design level.** The amended classifier ordering accommodates the existing method gate, Studio rewrite, CSP, indexing and document negotiation in `apps/web/src/worker.ts:29–50,110–126`, `surfaces.ts:93–123` and `middleware.ts:30–53`.

No edits, builds, tests or servers. An independent second reviewer corroborated the principal findings. The named Fable advisor was unavailable.

**Verdict — Changes requested.**