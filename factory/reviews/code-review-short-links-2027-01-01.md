**Release recommendation — changes requested.** I found three high-severity issues, including a way to publish to the wrong publication and a nonce expiry check that can accept a late write.

Reviewed commit `6c4f5931bd7d0edeb647e7047f8e246bd92935ba`. I applied the requested subsection precedence. The findings below are based on source tracing, including the downstream verification and commit paths.

## High

### 1. A delayed request can spend an expired nonce

`apps/web/src/worker.ts:117` · `apps/web/src/short/server.ts:547–554,566–579,678`

- **Trigger** — Obtain a nonce and sign a write. Start the POST just before its five-minute deadline, then finish sending the body after the deadline.
- **Result** — The Worker captures `now` before reading the body. Both `checkNonce` and the SQL guard compare against that same timestamp. The batch accepts the expired nonce. If collection has removed a previously spent nonce during that interval, the uniqueness check can also lose its replay protection.
- **Requirement** — §§34.4, 34.13 require an unused, unexpired nonce inside the batch.
- **Smallest fix** — Compare expiry against the database's execution-time clock in the batch. Keep the preliminary check for a useful refusal. Apply the same execution-time cutoff to live-row guards.

### 2. A second tab can redirect a standalone publish into an existing publication

`apps/web/src/studio/PublishDialog.svelte:110–113,249–257,310–326,459–469` · `packages/core/src/v2/edition.ts:155–157,185–197,523`

- **Trigger** — Open the same unpublished draft in two tabs. In A, choose **No publication** and wait for the signing screen. In B, assign the draft to existing publication B, wait for the assignment to save, then cancel. Return to A and sign.
- **Result** — The storage notification makes A prepare again using the latest stored draft revision. Core reads B from that draft. The dialog retains its standalone selection and builds its review using the old publication. The ceremony can show B's name in its separate signing notice, but nothing requires B to match the selected destination. Core commits to B, potentially as edition 2 or later.
- **Requirement** — §34.8 requires a standalone issue to become edition 1 of its own same-title publication.
- **Smallest fix** — Refuse preparation when the stored draft's publication differs from the selected publication. Before arming the ceremony, also compare the returned head's publication ID and, for standalone issues, sequence and frozen title. Require a fresh selection on mismatch.

### 3. Opening `/admin` reveals an uninvited account's publisher ID

`apps/web/src/studio/admin/page.ts:23–31` · `apps/web/src/studio/admin/Admin.svelte:29–40` · `apps/web/src/short/client.ts:49–72`

- **Trigger** — Sign in with an uninvited account and navigate directly to `/admin` on Studio.
- **Result** — The page checks whether the account is open, mounts `Admin`, loads its publisher ID and immediately calls `warm()`. That sends `{publisher}` to `/s/api/nonce`. The eventual refusal cannot undo the disclosure. The normal home-page invitation check is bypassed.
- **Requirement** — §34.15 says only an account whose tag is listed asks for a nonce. `apps/web/src/docs/privacy.md:36` promises an unlisted account sends nothing about itself.
- **Smallest fix** — Run the shared invitation check before warming a nonce or mounting the admin controls. Require the resulting access to identify an admin.

## Medium

### 4. The items query can return a different membership from the one it selected

`apps/web/src/short/server.ts:606–628`

- **Trigger** — Start reading list A. After the candidate query selects issue S, but before the final query, move S to list B using `list-issue`. Alternatively, turn A off, turn it on again and relist S.
- **Result** — The final query selects by slug alone. It returns the replacement membership's wrapped key and proof through the old request. In the different-publication case the reader rejects it, but the API has already disclosed the other membership. For a replacement generation of the same publication, the reader can accept it.
- **Requirement** — §§34.5, 34.13 restrict the response to live memberships of the requested list, publisher, locator and current generation.
- **Smallest fix** — Repeat all membership and live-list predicates in the final query, including the requested list slug, or select the page from one consistent database snapshot.

### 5. Changing the fragment can leave the previous verified issue visible past expiry

`apps/web/src/reader/short.ts:40–45,198–216,220–229`

- **Trigger** — Open a verified, expiring issue. Change its fragment to another syntactically valid 16-byte key while the next row request is stalled. Let the original issue pass its signed expiry and grace.
- **Result** — `resolve()` cancels the old expiry timer immediately but leaves the old mounted reader and verified content in place until the replacement fetch settles. The old issue remains visible under the new address, potentially indefinitely.
- **Requirement** — §34.5 requires cancellation of earlier work on history changes and removal of an issue when its validity ends.
- **Smallest fix** — Destroy the existing reader and replace its contents with a neutral loading view at the start of every resolution, before canceling its timer or awaiting the network.

### 6. A removed issue can reopen from the back-forward cache

`apps/web/src/reader/short.ts:110–115,222–229`

- **Trigger** — Open a valid short issue, navigate away, remove its short link on another device, then return through a persisted back-forward-cache restoration.
- **Result** — The verified branch reopens the previously decrypted full link without fetching the short row. The signature still verifies, so the removed short address displays the issue again.
- **Requirement** — §§34.5–34.7 require restoration checks and removal of access through that short URL. The full link remains valid separately.
- **Smallest fix** — On persisted `pageshow`, resolve the short address again for both issues and lists.

### 7. Lost responses and failed local storage can orphan live short links

`apps/web/src/short/client.ts:143–164` · `apps/web/src/studio/short/IssueDialog.svelte:76,82–97` · `apps/web/src/studio/short/kept.ts:18–22` · `apps/web/src/studio/local-keys.ts:116–120`

- **Trigger** — Let a listed put commit, then lose the response. Retry **Make short link**. The same problem occurs when `localStorage.setItem` throws after a successful write.
- **Result** — Studio discards the original slug and issue key. Retrying generates a different slug, key and ciphertext. The original row remains live, consumes quota and can remain listed. Studio has no saved entry from which to remove it. Storage exceptions are silently swallowed.
- **Requirement** — §§34.4, 34.6 and 34.14(4) provide exact retries and require Studio to retain the slug and key.
- **Smallest fix** — Persist a pending operation, including the original bytes and key, before submitting it. Retry that operation with a fresh nonce. Confirm local persistence before reporting success.

### 8. Existing links cannot be removed when the current issue cannot be exported

`apps/web/src/studio/short/IssueDialog.svelte:44–50,138–154` · `apps/web/src/studio/short/link.ts:13–25`

- **Trigger** — Make a short link, then put its publication in a state where export returns `head-unsigned`. Open the existing short link's dialog.
- **Result** — Studio retrieves the saved URL, but `load()` returns before setting `ready`. The removal button is inside `{#if ready}`. The stored short URL remains live and the writer cannot remove it from that dialog, even though `delete` needs only the slug and an authorized assertion.
- **Requirement** — §34.6 provides removal of an existing URL independently of creating a new one.
- **Smallest fix** — Render removal for saved links independently of export and listing readiness.

### 9. Expired rows count against the live quota

`apps/web/src/short/server.ts:338–340,347–348,576`

- **Trigger** — Reach 2,000 issue rows, let one expire beyond grace, then submit a new put before another successful write or daily collection.
- **Result** — The quota queries count every untombstoned issue, including expired ones. The put is refused before collection runs. The same problem affects the byte quota.
- **Requirement** — §34.13 specifies 2,000 **live** issue rows and 200 MB of live ciphertext.
- **Smallest fix** — Use the existing live-row predicate in both quota queries, with the appropriate cutoff, preserving the exact-retry bypass.

### 10. Duplicate admin keys across publishers are accepted

`apps/web/src/short/server.ts:179–191,198–200,557–564`

- **Trigger** — Configure two distinct admin publisher IDs with the same otherwise valid public key and key ID.
- **Result** — Publisher uniqueness is checked globally, but key uniqueness is checked separately inside each publisher. The configuration passes and that key can authorize admin operations under either ID.
- **Requirement** — §34.13 requires duplicate-free admin configuration and refusal of every admin operation on a defective configuration.
- **Smallest fix** — Maintain one set of key IDs across the entire configuration and reject a repeated ID.

### 11. The reader accepts a listing challenge with missing or incorrect context

`apps/web/src/short/proof.ts:45–59` · `apps/web/src/reader/short.ts:130–134`

- **Trigger** — Supply a valid child issue and a genuine assertion by its active key over a canonical listing challenge containing the correct publisher, operation and digests, but an incorrect `environment` or no `nonce`.
- **Result** — The reader checks purpose, version, publisher, key, operation, digests and signature. It never validates those other challenge members. Such a proof passes even though the Worker would not construct that challenge for this environment. This still requires the publisher's signature.
- **Requirement** — §§34.4, 34.13 and 34.14(1) require the complete listing challenge and its context.
- **Smallest fix** — Parse the exact challenge shape, require a nonce of the expected format and compare the signed environment to the page's configured environment. Keep the existing origin and RP checks.

### 12. Proof and page size bounds are not enforced as specified

`apps/web/src/short/server.ts:475–476,617–625` · `apps/web/src/short/proof.ts:27–30` · `apps/web/src/short/shape.ts:208–214`

- **Trigger** — Submit a valid listing assertion whose client data contains enough permitted JSON whitespace to make the serialized proof exceed 4,096 bytes. Separately, list an accepted 1,100,000-byte ciphertext as the first item on a page.
- **Result** — The server stores the oversized proof. The reader limits only the challenge string's length. The items endpoint deliberately admits an oversized first item and counts raw ciphertext bytes alone.
- **Requirement** — §34.13 caps a listing proof at 4,096 bytes and an items page at 50 rows or 1 MB, whichever comes first.
- **Smallest fix** — Measure the complete serialized proof in UTF-8 on both sides. Enforce the page budget before adding even the first row. Resolve the design's conflicting single-item and page limits by refusing oversized listings or defining a separate retrieval path.

### 13. The admin can grant the previously checked link after the input changes

`apps/web/src/studio/admin/Admin.svelte:69–91,123,139`

- **Trigger** — Submit valid link A for inspection. Before its asynchronous inspection finishes, replace the field with link B. Allow A's inspection to finish, then press **Grant**.
- **Result** — The input handler clears `checked`, but A's pending inspection subsequently restores A's publisher and keys. Grant signs A's details while the input contains B. The displayed facts do identify A, but the page has accepted a stale inspection.
- **Requirement** — §§34.2, 34.6 and 34.13 require the grant to be based on the issue link the admin checked.
- **Smallest fix** — Invalidate pending inspections on every input change and accept a result only if its inspection token and original input still match.

## Low

### 14. The privacy page understates what publication readers can access

`apps/web/src/docs/privacy.md:48–56` · `apps/web/src/short/crypto.ts:20–34` · `apps/web/src/short/server.ts:586–597`

- **Trigger** — Give someone an ordinary full issue link from a publication with an enabled list, without giving them the list URL.
- **Result** — They have the seed and publication identity needed to derive the list key and locator. The public list-state endpoint supplies the slug. They can open every listed issue. The privacy page describes list-link holders and file importers but omits this general access route. It also omits the stored locator and resulting publication-level grouping.
- **Requirement** — §§34.3, 34.10 and 34.13 explicitly require these consequences to be stated.
- **Smallest fix** — Explain that any holder of any full publication issue link can discover and decrypt the list, that the server can group listed issues, and that removing an entry cannot retract previously recovered keys or copies.

### 15. Successful HTML shells lack an explicit HTTP cache prohibition

`apps/web/src/worker.ts:43–54,105–117,134–148` · `apps/web/src/middleware.ts:40–55`

- **Trigger** — Request a valid reader short-link page or the Studio admin page by GET or HEAD.
- **Result** — The Worker applies `no-store` to API responses and short-route errors. Successful page requests pass through Astro without this application-level header. The service worker correctly excludes both paths from its navigation cache.
- **Requirement** — §§34.5 and 34.13 expressly require `no-store` for API answers and errors. They do not expressly extend that wording to successful HTML shells. This is a gap against the additional cache criterion in your review request.
- **Smallest fix** — Set `Cache-Control: no-store` on successful short and admin page responses too, and assert it in the Worker tests.

## Tests that can miss the behavior they claim to check

| Severity | File and line | Trigger and result | Requirement and smallest fix |
|---|---|---|---|
| Medium | `tests/unit/short-markers.test.ts:48–62` | Store a plaintext marker in a live issue or membership column that deletion clears. The test dumps D1 only after removal, list-off and purge, so the live leak disappears before inspection. | §34.10. Snapshot the tables immediately after each put and listing, before cleanup. |
| Medium | `tests/unit/short-server.test.ts:99–113` | Remove environment separation from nonce validation. The supposed foreign nonce uses another secret in the same environment, so it still fails and the test passes. | §34.4. Issue the nonce with the same secret under a different environment. |
| Medium | `tests/unit/short-server.test.ts:261–270` | Return `409 changed` for one of two concurrent identical puts. The test explicitly permits that outcome despite its name. It also never counts the resulting rows. | §34.14(4). Require two 200 responses and query the final issue and membership rows. |
| Low | `tests/unit/short-server.test.ts:470–473` | Move the Origin check after body parsing. This test sends the correct Studio Origin and expects a malformed-body refusal, so the ordering regression passes. | §34.4. Use a foreign Origin with malformed input and assert the origin refusal before body consumption. |
| Low | `tests/unit/short-crypto.test.ts:148–153` | Remove the canonical challenge comparison. The test changes the challenge text without signing the changed text, so ordinary signature validation still rejects it. | §34.13. Sign the noncanonical challenge itself, then require rejection. |
| Low | `tests/e2e/short-worker.test.ts:103–109` | Change the production Studio client to send an issue key. This test constructs its own request body and checks that hand-built body, so that assertion still passes. | §34.10. Capture the real client's outgoing request, including URL, headers and body. |

## Other checks

I found no traced path in the reviewed production code that sends an issue title, seed, plaintext issue key or credential ID in the normal short-link write. I found no rendering of supplied link titles as HTML. The reader's list entries use text nodes, the admin fields use escaped Svelte interpolation, and the service worker's navigation allowlist excludes both `/s/` and `/admin`.

I also found no fail-open path for a missing D1 database, required nonce secret or applicable rate limiter. The deployment preflight independently checks the required binding set and cron schedule.

## Files read in full

- `spec/AGENTS.md`, `~/.codex/CODING_STANDARDS.md`
- `factory/protocol-v2/DESIGN.md` — all of section 34
- `factory/short-words/generate.ts`
- `apps/web/src/short/` — `client.ts`, `crypto.ts`, `invited.ts`, `proof.ts`, `routes.ts`, `server.ts`, `shape.ts`
- `apps/web/src/reader/` — `short.ts`, `short-listing.ts`, `ReaderPage.astro`
- `apps/web/src/studio/short/` — `IssueDialog.svelte`, `ListSetting.svelte`, `ShortUrl.svelte`, `index.ts`, `kept.ts`, `link.ts`, `signer.ts`, `words.ts`
- `apps/web/src/studio/admin/` — `Admin.svelte`, `page.ts`
- `apps/web/src/studio/` — `short-gate.ts`, `standalone.ts`, `standalone-make.ts`, `PublishDialog.svelte`, `start.ts`, `assign.ts`, `unsigned.ts`, `Covers.svelte`, `held.ts`, `shown.ts`, `local-keys.ts`
- `apps/web/src/pages/s/[slug].astro`, `apps/web/src/pages/studio/admin.astro`
- `apps/web/src/worker.ts`, `surfaces.ts`, `middleware.ts`, `sw/build.ts`, `sw/policy.ts`, `sw/sw.ts`, `print/sources.ts`, `docs/privacy.md`
- `apps/web/wrangler.jsonc`
- `packages/reader/src/` — `standalone.ts`, `mount.ts`, `verify-link.ts`, `source.ts`
- `packages/print/src/compose.ts`
- `packages/protocol/src/json.ts`, `packages/protocol/src/v2/expiry.ts`
- `tests/unit/` — `short-crypto.test.ts`, `short-fixtures.ts`, `short-listing.test.ts`, `short-markers.test.ts`, `short-routes.test.ts`, `short-server.test.ts`
- `tests/e2e/short.ts`, `tests/e2e/short-worker.test.ts`

## What I could not check

- The clean clone has no installed dependencies. I did not install them or run the D1, browser or full unit suites during this read-only review.
- I inspected the generated vocabulary's boundaries and verified the entire file with `bun factory/short-words/generate.ts --check`, which passed. I did not manually read all 7,772 words.
- I traced relevant portions of the supporting core, protocol, browser-storage, Studio integration and deployment-preflight files. I did not review those supporting files in full.
- Actual HTTP caching, back-forward-cache eligibility, concurrent D1 execution, deployed bindings, production logs and physical passkey behavior remain unverified at runtime.

The working tree remains clean. No files changed or processes left running.