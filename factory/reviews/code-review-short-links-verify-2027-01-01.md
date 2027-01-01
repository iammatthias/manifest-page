**Changes requested.** I found no path that lets a publisher or admin take over an existing slug. I did find failures in exact retries, recovery of saved puts, listing verification, and removal handling.

Reviewed `a6f67663..8bc689aa`, against the original review and DESIGN §§34.13–34.16. File references below are relative to `apps/web/src/` unless otherwise noted.

## 1. Original findings

| # | Severity | Finding | Status | Evidence |
|---|---|---|---|---|
| 1 | High | Delayed request spends expired nonce | **Fixed** | `worker.ts:116`, `short/server.ts:557–563,582–583,695–696`. The clock is read after body receipt, and spent nonces survive an additional hour, as amended by §34.16. |
| 2 | High | Standalone publish redirected by another tab | **Fixed** | `studio/PublishDialog.svelte:275–276,338`. The prepared publication, sequence and frozen titles are checked before arming. Separate recovery defects remain below. |
| 3 | High | Uninvited account disclosed through `/admin` | **Fixed** | `studio/admin/page.ts:27–31,46–48`, `studio/short-gate.ts:25–30`. Invitation precedes the nonce request, and mounting requires admin access. |
| 4 | Medium | Items query returns replacement membership | **Fixed** | `short/server.ts:630–640`. List existence, membership selection and returned bytes share a transaction. |
| 5 | Medium | Old issue remains visible during fragment change | **Fixed** | `reader/short.ts:59–66,211–216`. The mounted reader is destroyed immediately. |
| 6 | Medium | Removed issue reopens from back-forward cache | **Fixed** | `reader/short.ts:237–241`. Persisted restoration resolves the address again. |
| 7 | Medium | Lost response or storage failure orphans a link | **Partly fixed** | `short/client.ts:193–206`, `studio/short/kept.ts:21–45`. Pre-saving and readback work, but recovery and concurrent operations can still lose access. |
| 8 | Medium | Removal depends on successful export | **Fixed** | `studio/short/IssueDialog.svelte:44–49,140–158`. Confirmed saved links have independent removal controls. |
| 9 | Medium | Expired rows consume live quota | **Fixed** | `short/server.ts:344,353–354`. Both quota checks use `LIVE()`. |
| 10 | Medium | Duplicate admin keys across publishers | **Fixed** | `short/server.ts:189–191`. Key uniqueness covers the entire configuration. |
| 11 | Medium | Incomplete listing challenge context | **Partly fixed** | `short/shape.ts:98–110`, `short/proof.ts:50–57`. Environment and required members are checked. Noncanonical nonce encodings still pass. |
| 12 | Medium | Proof and page size limits | **Partly fixed** | `short/server.ts:483–486,633–645`, `short/proof.ts:27–36`. Proof size is enforced. Multi-row pages still count raw ciphertext alone. |
| 13 | Medium | Stale admin inspection grants previous input | **Fixed** | `studio/admin/Admin.svelte:57–75,119`. Input changes invalidate pending inspections. |
| 14 | Low | Privacy disclosure incomplete | **Fixed** | `docs/privacy.md:48–58`. Full-link access, grouping and retained copies are explained. |
| 15 | Low | Successful HTML shells lack `no-store` | **Fixed** | `worker.ts:147–149`. The secured response receives the header for short routes. |

**12 fixed, 3 partly fixed.**

## 2. Original weak tests

All six original weaknesses are addressed in the test source.

| # | Severity | Status | Evidence |
|---|---|---|---|
| T1 | Medium | **Fixed** | `tests/unit/short-markers.test.ts:38–43,55–66` captures live tables after each put and listing and scans them. |
| T2 | Medium | **Fixed** | `tests/unit/short-server.test.ts:116–119` uses the same secret in staging against a production context, with a positive control. |
| T3 | Medium | **Fixed** | `tests/unit/short-server.test.ts:305–318` requires two 200s and checks issue and membership counts for listed and unlisted puts. |
| T4 | Low | **Fixed** | `tests/unit/short-server.test.ts:704–719` checks foreign Origin, malformed input and an unread stream for both endpoints. |
| T5 | Low | **Fixed** | `tests/unit/short-crypto.test.ts:153–155` signs the noncanonical challenge itself. |
| T6 | Low | **Fixed** | `tests/e2e/short-worker.test.ts:122–144` captures the production client's URL, headers and body and verifies the returned link. |

T3 still misses a quota-boundary race described below.

## 3. Remaining defects

### High — A listed retry can create a membership the reader will always reject

`short/client.ts:96,194–200` · `studio/short/signer.ts:29–38` · `short/server.ts:348,355–361` · `short/proof.ts:55–56` · `reader/short.ts:147,203` · `studio/short/IssueDialog.svelte:97–98,127`

- **Trigger** — Save a listed put, lose the request before D1 receives it, then change the active and granted signing key to one absent from the saved issue's frozen authority. Retry the put.
- **Result** — The retry explicitly skips `linkKeys`. Since the slug is absent, the server creates both rows using the new assertion. Studio marks the issue listed. The reader rejects the signing key and silently omits the issue.
- **Smallest fix** — Apply the frozen-key restriction to every listed put that can create a membership. When no eligible key remains, distinguish acknowledgement of an existing commitment from creation of a new link.

### High — Concurrent exact retries can discard the only saved key

`short/server.ts:339–346,352–359` · `short/client.ts:160,203` · `studio/short/kept.ts:42–45`

- **Trigger** — With 1,999 live issues, start two identical puts with fresh nonces. Both read an absent slug. The first commits before the second reads usage. Lose the first response.
- **Result** — The second request sees 2,000 rows and returns `quota` before reaching the transactional exact-retry bypass. Studio treats that refusal as proof of absence and deletes the pending put. The live row remains. The same ordering exists when the first put commits and the list is subsequently turned off before the second preflight checks it.
- **Smallest fix** — Make the absent-versus-identical decision and creation-only checks transactional. At minimum, recheck the commitment before returning a preflight quota or list refusal.

### Medium — A pending link cannot be removed when export becomes unavailable

`studio/short/kept.ts:30–39` · `studio/short/IssueDialog.svelte:44–49,97,140–158,174–176` · `studio/short/link.ts:16–23`

- **Trigger** — A listed put commits, its response is lost, and the publication becomes `head-unsigned` before Studio retries.
- **Result** — The pending record contains the slug and key but is excluded from `keptLinks`. Export fails before `ready` is set. Neither retry nor removal is offered while the short link remains live.
- **Smallest fix** — Expose pending entries independently of export, with a removal action using the saved slug. Keep copying disabled until creation is confirmed.

### Medium — Two tabs can overwrite each other's saved links

`studio/short/kept.ts:11–27,42–45` · `short/client.ts:196–200`

- **Trigger** — Two tabs create links for different issues in one account. Both read the same local-storage array before either writes. Each writes and confirms its own array in succession. Lose the response for the first put.
- **Result** — Both storage checks can succeed, but the second write has erased the first pending record. Its server row can commit without a recoverable local key.
- **Smallest fix** — Store each slug separately or serialize the complete account-level read-modify-write operation across tabs.

### Medium — An exact retry can fail because of a proof it will never store

`short/server.ts:340–348,355–361,483–486`

- **Trigger** — Successfully create a listed issue. Retry the identical commitment with a fresh, valid assertion whose serialized listing proof exceeds 4,096 bytes.
- **Result** — `proofOf()` runs while constructing the plan, even for a known identical live row. The request returns 413 instead of the required unchanged 200.
- **Smallest fix** — Enforce the stored-proof bound only on the branch that inserts a membership. Preserve assertion verification on both branches.

### Medium — An old list can reappear after a removal notice

`reader/short.ts:69–80,175–183,198–205` · `reader/short-listing.ts:33–34`

- **Trigger** — Page one contains two verified issues with different future expiries. Turn the list off or purge its publisher before page two returns. Page two answers 404. Wait for the first issue's expiry.
- **Result** — The reader initially shows the failure notice. The timer from page one then renders the surviving issue and old publication title again, replacing the notice.
- **Smallest fix** — Cancel the list expiry timer when entering a terminal failure view and invalidate callbacks belonging to that listing.

### Medium — The publish dialog can show the wrong previously published issue

`studio/PublishDialog.svelte:274–275,343–352` · `packages/core/src/v2/edition.ts:284–295`

- **Trigger** — Open a draft targeting publication A, which already has an issue. Another tab moves the draft to B, where its contents exactly repeat B's latest issue.
- **Result** — Preparation against B produces `repeats-latest-edition`. Before checking `prepared.chosen`, the dialog calls `showLatest()` using A's publication ID. It displays A's unrelated latest issue as published and offers its link.
- **Smallest fix** — Check the prepared publication ID before handling repetition. Preserve the intentional standalone repeat behavior only for the matching publication.

### Medium — Rechoosing standalone can loop on a stale title

`studio/PublishDialog.svelte:158–170,237–244,257–258,300–303,338` · `studio/standalone-make.ts:22–33`

- **Trigger** — While a standalone publish is open, rename the draft in another tab without changing its publication. Let the first tab reprepare, then choose **No publication** again.
- **Result** — The title mismatch correctly disarms signing. `chooseAgain()` retains the old draft, so `standaloneFor()` names the publication with the old title again. Preparation reads the new stored revision and fails the same check repeatedly.
- **Smallest fix** — Refresh the draft used for reselection from the stored revision, including its title, before constructing the standalone publication.

### Medium — Multi-row items responses exceed 1 MB

`short/server.ts:348,633–645` · `short/shape.ts:35–37` · `tests/unit/short-server.test.ts:566–580`

- **Trigger** — List two issues containing 400,000 ciphertext bytes each.
- **Result** — Both fit the SQL running total. Their Base64url ciphertext strings alone occupy 1,066,668 bytes, before wrapped keys, proofs and JSON. The single-row exception in §34.16 does not apply. The new test explicitly expects three rows totaling 1,000,000 raw bytes.
- **Smallest fix** — Budget the serialized UTF-8 response, including the cursor and metadata. Admit the first row unconditionally and stop before each subsequent row that would exceed the bound.

### Low — Listing proof accepts a malformed nonce encoding

`short/shape.ts:46,109` · `short/proof.ts:50–57` · `packages/protocol/src/base64url.ts:69–73`

- **Trigger** — Sign an otherwise valid canonical listing challenge whose 43-character nonce MAC ends in a character with nonzero unused Base64url bits.
- **Result** — The reader's regex accepts the nonce. The Worker's decoder rejects the same encoding. A genuine publisher signature is still required.
- **Smallest fix** — Decode both nonce segments with the strict shared decoder and require 24 and 32 bytes respectively.

## 4. DESIGN §34.16 lifecycle

### Slug reuse and response behavior

I traced the shared slug primary key, preflight reads, transactional guards, creation statements and every tombstoning statement.

In the table, **refused** applies to both `put-issue` and `list-on`, for the original publisher, another granted publisher and a configured admin writing under its own identity. It includes the original publisher after regrant.

| Existing slug | GET before collection | GET after collection | GET after purge | Reuse |
|---|---|---|---|---|
| Live issue | 200 | 200 | 404 | Refused, except identical authorized put |
| Expired issue beyond grace | 410 | 410 | 410 | Refused |
| Explicitly deleted issue | 404 | 404 | 404 | Refused |
| Issue purged while live | 404 | 404 | 404 | Refused |
| Live list | 200 | 200 | 404 | Refused |
| List turned off | 404 | 404 | 404 | Refused |
| Purged list | 404 | 404 | 404 | Refused |
| Never allocated | 404 | 404 | 404 | Available to an authorized creator |

**Evidence**

- `short/server.ts:63–74,257–264` — common slug primary key and permanent tombstones.
- `short/server.ts:337–362,398–410` — both creation operations check occupied slugs inside the batch.
- `short/server.ts:384–395,415–425` — delete accepts live issues only. List-off clears membership and advances generation.
- `short/server.ts:458–473` — purge removes live rows, retains already-expired notices and advances list generations.
- `short/server.ts:610–619` — 410 returns `{error:"expired",expiresAt}`. 404 returns `{error:"not-found"}`.
- `reader/short.ts:220–229` — a syntactically valid wrong key receives the expiration notice before decryption. A malformed or missing key fails locally.
- `tests/unit/short-server.test.ts:674–691` — explicitly codifies expiry surviving a later purge. I interpreted §34.16 according to the first event that ended the link.

The expiry boundary is inclusive through the 300-second grace at `short/server.ts:126–128`. The short reader uses the full reader's `expiredLine` at `reader/short.ts:225` and `packages/reader/src/page/views.ts:93`.

### Concurrency and exact retries

| Case | Traced result |
|---|---|
| Different puts competing for one slug | One creation. The other fails the batch guard. |
| Put versus list-on | One creation. The shared slug guard prevents the other creation. |
| Two list-on requests | Generation and slug guards prevent duplicate creation. |
| Identical puts, distinct nonces | Normally two 200s, one issue and at most one membership. The quota and list preflight races above remain. |
| Same nonce used twice | The primary key on `short_nonce` prevents the second committed spend. |
| Creation racing deletion, collection, list-off or purge | An occupied or ended row cannot be recreated by a stale plan. |
| Exact retry after unlisting or list-off | Existing commitment succeeds without restoring the old membership, subject to the proof-size defect above. |
| Changed ciphertext, expiry, locator, wrapped key or generation | Different commitment is refused. |
| Revocation followed by regrant | Existing slug reservation survives. Regrant restores write eligibility only. |

The decisive guards are `short/server.ts:267–273,352–361,405–407,582–591`. I found no operation that replaces an existing row's ciphertext, publisher or kind, or changes what a live issue opens. Explicit removal clears expiry metadata to preserve the 404 outcome.

The spent-nonce clock and retention changes satisfy the amended timing rule. I found no separate regression in the admin inspection token or the transactional membership selection.

**Verification limits:** This was a read-only source review of the clean clone. Dependencies are absent, so I did not execute the D1, browser or unit suites. Concurrent outcomes above are traced interleavings, not observed runtime results. The working tree remains clean. No files or processes were left behind.

**Verdict — Not ready for staging.**