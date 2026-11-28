# Review of the trust fixes, the head commitment and usage counts (2026-11-23)

Reviewed commit: `b95f55c761c234197054e775d15d04fc429f6884` (main, "Record the two-level head commitment"). Studio was read as committed there. `f2c42f8` (Studio wired to the usage counts, Delete account signed) landed on main during the review and is not reviewed here.

Reviewer: claude-opus-5-5, in its own clones of `b95f55c` under the session scratchpad, ports 8961 to 8963 and CDP offsets 1137 and 1237. One delegated lane (core merge and restore fixes, M1, M2, M4, M5/V1, M6, B1, B2) ran on claude-opus-5-5 in a separate clone. Its results were rerun by the reviewer before being marked CONFIRMED; see the core lane section. The author wrote none of this review. No product code was changed.

Every signature here is a software key or Chromium's virtual authenticator with the synthetic large blob. Nothing here is a real passkey, provider, sync or device. The required independent Codex review has not run; this Claude review does not close that gate.

## Verdict

**No.** Do not deploy `b95f55c` to staging as the release candidate. Three high findings are confirmed by runs (F1 to F3), and AGENTS.md blocks on any high finding. Each lets input nobody signed become signed state, or wedge a publication in every browser, through paths the M5 and M6 fixes were meant to close.

All three fixes are code-only. None changes a signed preimage, the link format or the passkey value format. The head commitment held against every attack tried: every head member is bound, no two challenge forms collide, and the account deletion close cannot stand in for a publication close. The format can therefore be fixed now, and what blocks is code in `packages/core`. A staging deploy made only to exercise the Worker would lock nothing in. It would still not be the candidate, and a passkey made on it signs heads this code would wedge.

The usage endpoint held: no count without a valid signature, one entry per signed head under concurrency, and no answer that depends on what is stored. The M3 journey fails when its fix is reverted, but it reports the failure as a setup problem (F5).

The required independent Codex review has not run.

## Findings

Each finding is CONFIRMED (reproduced in a run by this reviewer) or PLAUSIBLE (read from the code, not run). Severity is what an attacker or a mistake could cause a writer or reader. F1 to F4 came from the delegated core lane. The reviewer reran all of them: `bun test test/zz-review` in `packages/core` of the core-lane clone printed the lines quoted below.

### F1. High, CONFIRMED. An unsigned deleted mark becomes a "deletion made here", and the next ordinary publish signs it (M6, by a value)

- **Inputs.** A publishes A1, A2 and A3 and Saves. Browser B first reads a value that carries the publication as a pointer with no run, as when the run is dropped to fit, so B holds no row for A2. Then B reads a value with no proof and head revision +1, whose run is `[A1, {kind:'deleted', hash:A2}, A3]` with `deleted: [A2]`.
- **Output.**
  - `B merges hostile {"outcome":"merged","deleted":0,"passkey":"current"}`
  - `B publishes B3 published, nothing listed`: no `unsigned` answer, so a plain caller signs.
  - `value B wrote: deleted ["tTVLaz7…"]` (A2).
  - After B's Save: `A merges B write {"deleted":1} A2 record held by A before true after false`.
- **Effect.** The honest author loses A2 in every browser, under a signature, with nothing shown.
- **Control.** When B holds A2 as a row, `prepareSign` lists `deleted: [A2]` as unsigned and nothing is dropped.
- **Fault (read by the lane, not patched).**
  - `packages/core/src/v2/merge.ts:571-574`: with a prior log, `joinHeld` takes the raw rows, so the `unsignedStub` mapping at `:564-566` never applies. The `same` branch at `:601-604` and `:621` passes raw rows too (not exercised).
  - The deleted rows then join the stored deleted list (`packages/adapters-browser/src/storage/logs.ts:444-446`).
  - `packages/core/src/v2/unsigned.ts:64` and `packages/core/src/v2/value.ts:147-156` treat that list as this browser's own deletions.
- **DESIGN.** 29.6: "One named only by an unproven head is unsigned input: the entry stays."
- **PoC.** `core-lane/packages/core/test/zz-review/m6-run-stub.test.ts`.

### F2. High, CONFIRMED. A restored file's row marked deleted is signed as a deletion made here (B1/M6, by a backup)

- **Inputs.** The publisher's own backup, resealed with `logRows[0].rows[1].content = 'deleted'`. The head and its proof are untouched.
- **Output, over a log held without rows.**
  - `victim after [2]`
  - `value written by victim: proof true deleted ["7sIzvy8…"]` (A2)
  - `A merges {"deleted":1} A2 record still held by A false`
- **Output, fresh browser** (`restoreNew`; the preview shows no conflict).
  - `fresh victim log deleted [2]`
  - `fresh victim publish published`
  - `value written: deleted ["VHMxSUy4…"]` (A2)
- **Fault (read).**
  - `packages/core/src/backup/logs.ts:323` writes a new log's rows raw, and `:339-345` joins the file's rows.
  - `verifyLogs` (`:136-141`) checks nothing on a pruned or deleted row.
- **What the tests miss.** `test/restore-deleted.test.ts` covers only a victim that holds the rows.
- **Design point.** An honest export also writes a waiting local deletion as `content: 'deleted'` (`publication.ts:402`). A row therefore cannot say who deleted it. A file's deleted marks belong in `unsigned.deleted`, not in the list of deletions made here.
- **PoC.** `b1-deleted-row.test.ts`.

### F3. High, CONFIRMED. The wedge returns one below the bound, and through the record revision (M5/V1)

- **Bound probes, refused as intended.** 4294967296 gives `refused/unreadable/ahead`. 4294967295 unproven is not taken, and a later publish verifies.
- **Head revision 4294967294, no proof.**
  - `B merge {"outcome":"merged","passkey":"current"}`, with nothing listed as unsigned.
  - `B publish B2 (plain browser, nothing accepted) verified`, then `B head revision now 4294967295`.
  - `B publish B3 ERR … ".next.continuation.head.revision: expected integer 1..4294967295" … storage-input`, and the same for B4.
  - After B's Save: `A merges B write {"outcome":"merged","passkey":"current"} A head revision 4294967295 signed true`, and A's publish fails the same way.
  - So a provider's one number becomes a proven head that blocks every later publish in every browser.
- **Record revision 4294967295.** A planted record titled "Planted", no proof, same tree.
  - B takes it (`["merged",null]`).
  - A's proven rename does not displace it (`{"outcome":"nothing-new","passkey":"stale"}`), and B's Save spreads it to A (`[["Planted",false]]`).
  - B can publish only by accepting the attacker's title (`"settings":["title"]`).
  - A rename fails after the prompt: `ceremony.commit failed: … ".continuation.publication.revision: expected integer 1..4294967295"`. The tap is spent and nothing is signed.
- **Fault.**
  - `packages/core/src/v2/merge.ts:594` excludes only a head revision of exactly REVISION_MAX and checks no record revision.
  - `merge.ts:417-420` ranks a same-tree head by revision before proof.
  - `packages/core/src/v2/unsigned.ts:47-70` does not count a revision jump as unsigned.
  - `packages/core/src/v2/state.ts:79` computes `prior.revision + 1` with no check before the ceremony.
  - `packages/core/src/backup/logs.ts:311` has the same head-only check for files (read, not run).
- **DESIGN.** 29.3 item 2 and 29.7 name only the exact maximum, so the rule must change as well as the code. For example, refuse to take an unproven head or record whose revision leaves no room to sign the next one, and check the bound before a ceremony is prepared.
- **PoCs.** `m5-head-revision.test.ts`, `m5-record-revision.test.ts`.

### F4. Medium, CONFIRMED behaviour; needs a ruling against 29.3 item 1. A proven rename does not replace a planted record of higher revision

- **Inputs.** A planted record at revision 7 with no proof, against A's proven rename at revision 2.
- **Output.** B keeps the planted record, and `B link of Z1 after the proven rename names Zine`.
- **Why it matters.** 29.3 item 1 says `proven` is the last head with a counting proof, and here the arriving proven head is not kept even as `proven`.
- **Recovery.** A can rename again at a higher revision (`A commit ok 8 Back`), so this is recoverable below the bound in F3.
- **PoC.** `m3-record-order.test.ts`.

### F5. Low, CONFIRMED. `tests/e2e/trust-M3.ts` fails without the fix, but as a setup failure

- **Runs.**
  - Built `b95f55c` as is and served it with `wrangler dev` on port 8961, CDP offset 1137: `ok M3: …`, exit 0.
  - Then `gateUnsigned` returned null (the core gate removed, `packages/core/src/v2/unsigned.ts:84`), built and served on 8962: `SETUP M3 failed: timed out waiting for home names what a sign of Zine covers`, exit 2.
  - Then core was restored and Studio's `prepareShown` accepted without drawing (`apps/web/src/studio/unsigned.ts:32`): the same line, exit 2.
- **What this shows.** The journey does catch both halves of the fix. It stops at a wait before any prompt and never prints `FINDING M3 reproduces`, so a regression reads as an environment problem. `test:e2e` still stops on it.
- **Fix.** Make the home line's absence part of `holds` rather than a `setup` wait.

### F6. Low, CONFIRMED. The build guard accepts observability on, any plaintext variable and any limiter values

- **Run.** `configRefusals` (`apps/web/src/sw/build.ts:123`) returned `[]` for each of these:
  - `observability: {enabled: true, logs: {enabled: true, invocation_logs: true}}`
  - `vars` with an extra `API_TOKEN`
  - `ratelimits[0].simple: {limit: 100000, period: 10}`
  - `assets.binding: "FILES"`
- **Which layer closes what.**
  - The preflight (`factory/deploy-preflight.sh:52`, `:69`) refuses the first two: it checks observability and the dry run's exact `env.` list.
  - The runbook's settings GET (`factory/reference/deploy.md:182`) checks the bindings after deploy.
  - No layer checks the limiter's numbers.
  - Secrets put on the account outside the configuration are seen only by that settings GET.
- **Comment drift.** The build comment says it refuses "any binding but the two usage counts use", and a plaintext variable is a binding.

### F7. Low, PLAUSIBLE. The CLI software signer binds a `sign` ceremony only to the publication's existence

- **Fault.** `approveCeremony` (`packages/core/src/signer/software.ts:283-293`) checks a `publish` commitment against the stored preparation and a `close` against `closeCommitment`. For `sign` it checks only that the publication's settings or log exist, so any `publication-head` commitment for a stored publication is signed.
- **Review text.** `signView` (`packages/cli/src/review.ts:124-134`) shows "Signs: the settings above" without computing the commitment. A sign over accepted unsigned entries therefore names no entries (MP-ACT-004).
- **Reach.** A caller needs code in the CLI process, which can read the keychain item anyway. This is defence in depth that the docstring claims and the code does not give.

### F8. Low, PLAUSIBLE. A refused whole request caps this browser's writes for good at the refused size

- **Fault.** `afterWholeRefusal` (`apps/web/src/studio/capacity.ts:93`) sets the browser cap to `min(prior, bytes.length, 2049)`, and it is never cleared (29.13 item 9). A `NotSupportedError` on a write smaller than 2 KB, from any cause, stops every later write of that size or more. A value is always larger than its fixed part, so this browser then never writes.
- **Second prompt.** The retry is a second `get()` in the same tap (`apps/web/src/studio/passkey.ts:110-115`). Whether a real provider shows a second sheet, or whether Safari's user-activation rule refuses it, is unverified.

### F9. Low, PLAUSIBLE. Sign-in refuses a passkey whose readable value omits its key, rather than signing in with the copy `ahead`

- **Fault.** `apps/web/src/studio/gate.ts:260-262`: when the value unpacks and its history verifies, the assertion must verify under that history's last keys, else the sign-in is refused.
- **Effect.** A value of another publisher, or one whose history leaves this key out, makes the passkey unable to sign in to a new browser at all. A value that does not unpack signs in with the copy `ahead` (29.9). The honest case, a retired passkey, is right to refuse. The hostile case is a provider, who could also delete the passkey, so this is low.

### F10. Low. DESIGN 30.2 says the deleted hashes "are in no link", but they are edition ids

- **Fault.** A head report's `deleted` list holds the deleted entries' edition hashes (MP2-201). An edition hash is `recordHash2` of the edition record that every link of that entry carries, and it is the tree leaf. So anyone who held a link of a later-deleted entry can match it to the report.
- **Status.** Reasoned from `types.ts:165` and `build.ts`, not run. The text should say so.

### Notes (no finding)

- An account deletion proof sent as `kind: 'close'` with `identity` equal to its key id is a verified report (204) that counts nothing, since no row has that identity.
- `request.text()` (`apps/web/src/usage/record.ts:314`) reads a body without a `Content-Length` header in full before the length check. Cloudflare bounds the body, so this is low and not run.
- `externalImages` is not among the settings `unsigned.ts:26` lists. Today no store accepts the member: a value carrying it is refused per publication with `storage-input`, so it ends in `needs` with the copy `ahead` (run: `.continuation.publication.externalImages: expected no such property`). When Studio gains that setting, it must join `MEMBERS` and `unsignedItems`.
- At `b95f55c` nothing calls `reportUsage`, and `USAGE_QUEUE_KEY` is not in `STUDIO_KEYS` (`apps/web/src/studio/local-keys.ts:49`). `f2c42f8`, not reviewed, says it wires both.

## What was checked and found sound

### The head commitment (DESIGN 31; 3370fc3, e637697)

- **Every head member is bound.** `claimCommitment` (`packages/protocol/src/v2/types.ts:151`) hashes exactly `identity`, `publicationHash`, `revision`, `size`, `root`, `createdAt` and `deleted` when present; `identity` hashes epoch 0's record hash, `publisherId` and `publicationId` (`:122`). `v` and `kind` are compared as constants in `verifyHeadProof` (`link.ts:78`), and a member the Head does not have is refused by `parseHead` (`schema.ts:53`), which the link parser and the backup parser (`packages/core/src/backup/parse.ts:171,178`) both use; the value builds its heads from fields. The existing test that changes each member and expects INVALID_PROOF passes on every verified vector link.
- **The full and the partial check agree on every vector.** A script ran `verifyLink`, the head-proof step alone and `verifyHeadClaim` over all 59 links in `head-key.json`, `link.json` and `client-data.json`. Every vector refused by the head-proof step is refused by the partial check with the same code (purpose, changed head, changed signature, changed deleted digest, changed epoch 0 members, all 14 client-data refusals). The partial check passes where the full check refuses for a reason outside the proof, and only those: the key is not active in the history (`head-key` 5), the credential id differs (`head-key` 14, by design: it is under no signature), another publisher's history or record (`head-key` 10, 11; the full check refuses at step 6), the key history's own approvals (`head-key` 17, 18), and the link's records, tree or content (`link.json` 2 to 5, 8 to 13). The one-proof-check split in `webauthn.ts:133-209` keeps the version 1 order; only the credential comparison is skipped when the verifier holds none. So beyond the credential id the partial check skips only the key's standing in a history, which DESIGN 31.5 says.
- **No two challenge forms collide.** The purpose is a member of the challenge preimage (`records.ts:207`), and every commitment within a purpose is a domain digest with its own tag (31.4's table matches `DOMAINS` in `types.ts:87`). No verifier accepts `manifest:head-proof:1`, `manifest:head:2` or a bare publicationId as a commitment: every close in core, the backup, the CLI review and the software signer is checked against `closeCommitment` (grep of every `verifyCloseProof` caller).
- **The account deletion close is unusable as a publication close.** Run with a software key: an account proof (a `publication-close` over the signer's own key id) checked where a value or backup close is read, with the commitment rebuilt from a listed publication id, is INVALID_PROOF; listed under a publication id equal to the key id it is still INVALID_PROOF; the value packer refuses to write it (`value.ts:225`). A genuine close checked as an account deletion at the endpoint is INVALID_PROOF (401).
- **The model.** `factory/protocol-v2/v2.ts` computes identity, claim and commitment its own way (`:132-149`) and its `claimFault` checks challenge and signature with its own ES256 code. It shares canonical JSON, Base64url and `challengeFor` with the package, so it is a second reading of the hashing order, not of those primitives.

### The release review's high findings

- **M1 (lane, rerun).** A close taken while its key was active is dropped once a history retires that key, and the same close arriving again gives `{"closed":0}`. A value listing the publication brings it back (`{"added":1}`). A file's close by a key retired here removes nothing; the preview does not mention the ignored close (low). Not run: a close by a key whose retirement this browser has not read yet, which 29.4 concedes.
- **M2 (lane).** A diverged key history in a file is an `authority` conflict and apply is `IMPORT_CONFLICT`; the key list is unchanged. Not run: a forged longer history read first, which 29.5 and 29.13 item 7 concede.
- **M3.** Nothing but `prepareShown` in Studio passes `acceptUnsigned`: `PublishDialog.svelte:213` goes through it, `Home.svelte` and `SettingsDialog.svelte` go through `prepareSigning`, the bridge refuses the member (`bridge.ts:92`), and the CLI needs `--accept-unsigned`. The journey passes on the fixed build and fails on both reverts (F5). `shownByMarks` accepts by marks only when every unsigned entry is a listed row, and home's mark (`markedRow`, `Home.svelte:493`) is the same rule as core's list (entries after `provenSize`). Home lists every entry, with no truncation.
- **M4 (lane, rerun).** A fork at revision 1000000 with a forged E3' and a genuine base, over a browser holding E1 to E3 proven: `{"forks":[["this-browser",2]],"passkey":"stale"}`, and links for E1 to E3 still verify. A fresh browser takes the base as proven: E1 and E2 verify, E3' is refused and is listed as unsigned. A base cannot sit beside an even-`from` run with garbage peaks, because the reader rebuilds the base's root from the run (`packages/protocol/src/v2/value.ts:586`, `:600`).
- **M5/V1.** The exact bound is held, and 4294967296 is unreadable everywhere. The near-bound and record cases fail (F3). Not attacked: the per-publication catch for a mid-merge throw; the existing test passes.
- **V2.** `value.merge` (`packages/core/src/v2/merge.ts:839-862`) sends no bytes from a passkey seen holding a value, bytes that do not unpack, a history that does not verify, and another publisher's value to `refused` with the copy `ahead`. Studio's `mergeValue` (`gate.ts:158-176`) passes the bytes through. Its catch leaves the copy state untouched only when core throws, which this review found only for storage failures and non-Base64url input. No crafted value threw outside the per-publication catch (read: `holdsMore`, `relateHistories`, `closeVerifies`).
- **B1 (lane).** An unsigned log over or extending a proven one is skipped as a conflict (existing test). A log proven by a retired key loses its proof (`logs.ts:204`, read). The content policy runs over every restored document (`import.ts:126-130`). It passes `editions: []`, so a restored document is not matched against its edition's image list (PLAUSIBLE, low, not run). The row cases fail (F2).
- **B2 (lane, rerun).** A file restored after a close keeps the publication deleted ("\"Gone\" was deleted here. It stays deleted."), and a close arriving by value removes a restored publication with its data. The next write lists it closed.
- **S1.** `6a148be` removes the claim: the dialog says "Drafts and publications in this browser are deleted." No "stay on your passkey" text remains in `apps/web/src`.
- **L3.** The identity covers epoch 0 and, through it, the publisher record and the founding key. `head-key.json` 19 to 21 (changed publisher `createdAt`, epoch 0 `createdAt`, founding credential id) are INVALID_PROOF in the full and the partial check.
- **M6.** The value control holds (a held row is listed as unsigned). The pointer-only case fails (F1).

### Usage counts (DESIGN 30)

- **No count without a valid signature.** Every statement runs only after `verifyReport` passes for every report in the request (`record.ts:319-324`); one failure is 401 and nothing is written (existing test, and rerun). A public key whose last Base64url character is not canonical is 400. A deleted list in another order is accepted (the digest sorts); one with a duplicate is 401.
- **One signature, one entry.** The same signed head three times in one request counted one entry. In real workerd with local D1, ten concurrent requests from one software key, five carrying one signed size-1 head and five carrying five different signed size-2 heads of the same publication, all answered 204 and left `entry_created 1`, `publication_created 1`, `passkey_created 1` and one row with `size 2, counted 1`. The conditions read their rows inside the acting statement and each request is one batch (`record.ts:207-266`), so nothing is read and written across a gap. Another key's head gets its own row; the key id is in the challenge, so a report cannot be moved to another key. After an account deletion, later heads of that key, old or new publications, count nothing.
- **No latest-state oracle.** `verifyReport` reads nothing stored; a verified request runs the same statement list for its kind and line count and answers 204 whatever the tables hold, and a database fault is caught and answered 204 (`record.ts:325-340`). Timing was not measured; the difference is an insert against an update inside one batch.
- **What reaches the server.** The report carries the claim, the four proof members, the public key's coordinates and, for a head that names deletions, the deleted edition hashes. No credential id (`report.ts:57-58` drops it), no title, entry, link, publication id or publisher id. The Worker has no logging call; observability is off in every environment of the generated configuration. What a link holder can match is as DESIGN 30.2 and 31.6 say, with the correction in the low finding below.
- **The method gate**, by curl against the built Worker: POST `/usage` on Studio without `Origin` 403, with a bad body 400, GET 405, OPTIONS 405, HEAD 405, PUT 405, POST `/usage/` and `/studio/usage` 405, POST on the reader host 405, GET on the reader 404.
- **The generated staging configuration.** `CLOUDFLARE_ENV=staging astro build` in the clone: `refused: []`, `storageBindings ["USAGE","USAGE_LIMIT"]`, `secrets.required ["USAGE_HASH_KEY"]`, observability, logs and traces off, `workers_dev` and `preview_urls` false, routes the two staging custom domains, every other binding key empty.

### Reruns in a clean clone of b95f55c

- `bun run check`: exit 0 (spec checksums, every package, `astro check` 446 files, 0 errors).
- `bun run test`: exit 0, every suite 0 fail (unit 321; packages 122, 136, 224, 863, 645, 500, 68, 463, 941, 128, 21).
- `bun run coverage`: exit 0.
- `bun factory/protocol-v2/model.ts --vectors`, `bun factory/protocol-v2/pack/vectors.ts` (3 pack vectors, 8 value vectors) and `bun packages/core/test/fixtures/write.ts` (47 files, 137 cases): each exit 0, and `git status` and `git diff` after all three were empty. Nothing moved.

## What was not checked

- **Devices and providers.** Real passkeys, providers, sync, iOS Safari and WebKit passkeys. Every run here used software keys or Chromium's virtual authenticator.
- **Timing.** The latest-state timing of the endpoint was not measured.
- **The edge.** Cloudflare's limiter on its network, D1 on its network, and account secrets beyond the configuration.
- **Not reviewed.** `f2c42f8` (Studio wired to the usage counts, Delete account signing), and Studio's working tree as another worker is editing it.
- **The full journey suite.** Only `trust-M3.ts` was run in a browser, not the whole `test:e2e`.
- **Variants the lane named and did not run.** The `same`-branch and `from > 0` variants of F1, the retired-key log in a backup, and the mid-merge throw.
- **The Codex gate.** The independent Codex review required by AGENTS.md has not run.

Proof scripts are in the session scratchpad, which is temporary:
- `fixreview/poc/packages/protocol/test/v2/zz/agree.test.ts`, `account.test.ts`
- `fixreview/poc/tests/unit/zz-usage-review.test.ts`, `zz/guard.test.ts`
- `fixreview/poc/packages/core/test/zz-mine/`
- `fixreview/repo/tests/e2e/zz-race.ts`
- `fixreview/core-lane/packages/core/test/zz-review/`

Each finding above quotes the inputs and output lines it rests on.
