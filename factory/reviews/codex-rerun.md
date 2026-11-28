# Conformance rerun of the five 2026-11-26 reviews

Model: `gpt-6-astra`, effort `ultra` (runtime turn metadata). Thread: `01a21bd9-55d5-7f72-ab4c-a7635c080519`; turn: `01a21bd9-656a-71f0-be83-1fb097bdc065`. Review date: 2026-11-26 Pacific. Parallel reviewers: `/root/value_core`, `/root/accounts_reader`, `/root/cli_signer`.
Candidate: **`f611fd135a0475037417d53ef686cc73657edaf8`**, extracted with `git archive f611fd13 | tar -x -C /private/tmp/manifest-rerun.DNtlSR`. All execution below used that snapshot, not the moving checkout.

**Result: changes requested.** Eighteen of twenty code-fix findings now match. CP-02 and CP-05 still differ on the wider checks expressly requested by the brief: stale assertion release, changed settings accepted by an old signing ceremony, and cached expired content reaching browser printing. All seven written rulings match the checked code/behavior. No fix-introduced regression was demonstrated by the earlier passing checks repeated here. This is conformance evidence, not release acceptance.

## Findings fixed in code

| Finding | Rerun result |
| --- | --- |
| VK-1 | **Now matches:** original same-head backup restores pending title, expiry `86400`, `settingsWait:true`; preview reports unsigned settings (DESIGN §§29.8/32.4). |
| VK-2 | **Now matches:** the malformed client-data `0xff` byte survives packing exactly, `141 → 141` bytes (§§21.4/21.5). |
| VK-3 | **Now matches:** both 262,145 ASCII characters and 131,073 two-byte characters return `SIZE_LIMIT` at `/records/2/html` (MP2-070 step 3). |
| VK-4 | **Now matches:** both own `__proto__` values, `{}` and `null`, round-trip unchanged; `constructor` control passes (MP2-103). |
| Accounts F1 | **Now matches:** pause A's deletion, commit B with new X and its local notes, resume A; B's publisher, pin/name/handle/made-here survive unchanged, and `mayAsk(X,B)=true` (§§33.7/33.16). |
| Accounts F2 | **Now matches:** trusted input at T+59,999ms; Chromium stays open at T+1,800,000 and T+1,859,999, refuses at T+1,860,000, then reloads locked; elapsed inactivity is 30m+1ms (§33.16). |
| Accounts F3 | **Now matches:** shared-key backup preview and apply both say another publisher uses the passkey; apply returns `STALE_REVISION/shared-key`. Other-publisher dialog now says “This backup is for another publisher” (source check; §§33.4/33.9/33.16). |
| CS-01 | **Now matches:** injected first `logs.delete` `UnknownError` returns `STORAGE_UNAVAILABLE/unavailable`, retaining `Gone`, revision 1; retry regression applies `Arrived`, revision 2 (`project.import` atomicity; §29.8). |
| CS-02 | **Now matches:** retired-key revision 2,147,483,648 returns `INVALID_ARGUMENT/cannot-be-signed` and stores nothing; 2,147,483,647 control adopts unsigned (MP-API-003/025; MP2-214). |
| CS-03 | **Now matches:** original returned-copy probe still gives `hasCovers:false,ok:true`; held covers remain. Removing held covers independently makes actual `ceremony.commit` and `edition.publish` refuse `STALE_PREPARATION/ceremony-without-covers` (§29.3 item 9). |
| Reader/Worker 1 | **Now matches:** original 1,452-byte JPEG: cold false descriptor fails `not-as-signed`, honest descriptor verifies, warm false descriptor again fails; two fetches total (MP2-173/R1). |
| Reader/Worker 3 | **Now matches:** all four correctly signed empty bodies (`""`, whitespace, `<p> </p>`, `<p></p>`) are `content-rejected`, mounting no body (MP-CNT-001). |
| Reader/Worker 5 | **Now matches:** local and staging reader GET `/usage` returns 404/0 bytes; Studio returns 405/0 bytes with `Allow: POST` (§30.2). |
| CP-01 | **Now matches:** injected lock-release `EACCES` returns successful storage Outcome with persisted draft/projectRevision 1; lock remains. Write-`EISDIR` control returns structured `STORAGE_UNAVAILABLE/write-failed`, unchanged bytes, no lock (MP-API-003; MP-DAT-006). |
| CP-02 | **Still differs, narrowed:** original stale/superseded inputs and changes during approval now refuse `STALE_PREPARATION/draft-changed` or `ceremony-not-found`; wider stale-release and settings cases remain below. |
| CP-03 | **Now matches:** `604800` renders “Expires after 1 week” in both `Signs` and `Also signs` approval rows (§29.3 item 9; MP-ACT-004). |
| CP-04 | **Now matches:** removing eight returned-preview body runs leaves all eight in actual output, `85/85` source units and a matching recomputed layout digest (MP-PRT-007/016/017/020). |
| CP-05 | **Still differs, narrowed:** original verifier/service probe now refuses expired prepare/open with `INVALID_ARGUMENT/EXPIRED` and zero print callbacks; native browser printing still outputs an already-built sheet, below. |
| CP-06 | **Now matches for diagnostics:** missing memory-vault key returns `PASSKEY_UNAVAILABLE` without the full credential ID in stderr; intentional public metadata results still carry it, as distinguished in the original report (MP-OPS-006). |
| CP-07 | **Now matches:** refused generic `edition.publish` exits 4 with the complete failure envelope on stdout; AJV accepts it and the invalid-project control (MP-API-002/003/029). |

## Remaining differences

**CP-02-A · Medium · Freshness is checked before asynchronous assertion work finishes.** `packages/core/src/signer/software.ts:326–328`.

Input: prepare and approve an issue; during the second asynchronous memory-vault `get`, after `ceremonyCurrent` succeeds, change the draft or prepare a replacement. Output: each `host.sign` returns an independently valid head proof; commit then refuses `STALE_PREPARATION/draft-changed` or `ceremony-not-found`, with zero receipts. Replacing publication-sign, edition-delete and publication-close ceremonies at the same point also releases assertions before `ceremony-not-found`; the close proof independently verifies. Replacement before signing refuses correctly. This is controlled scheduling at the exported host boundary, not an observed ordinary terminal race.

The retained v1 library branch has the same incomplete protection at `software.ts:263–269,330–332`: `draft.write` during the approval callback succeeds, a snapshot proof independently verifies, then publish refuses `STALE_PREPARATION/stale-preparation`. This is retained conformance/migration code, not a current v1 product journey.

Clause: MP-ACT-004 invalidates changed approval opportunities; MP-API-009 and rerun item 2 require stale/replaced preparation protection through assertion release. No committed-data loss or commit acceptance was demonstrated in these timing cases. Reproduce with `.review/cli-signer/approval-rerun.ts`, `ceremony-paths.ts`, `v1-path.ts`. Recheck after asynchronous assertion work, before returning the proof, with the applicable preparation binding.

**CP-02-B · Medium · Changing settings does not invalidate a prepared publication-sign ceremony.** `packages/core/src/v2/edition.ts:419–423`; commit counterpart `packages/core/src/v2/publication.ts:340–348`.

Input: publish → `publication update --expires 1w` → `publication.prepareSign` → `publication update --expires 1d` → sign and commit the old ceremony. Output: `ceremonyCurrent` returns `null`; approval says “Expires after 1 week”; assertion and commit both succeed. Local settings remain `expiry:86400,settingsRevision:2,settingsWait:true`: the obsolete week setting is signed while the newer day setting waits unsigned. The check compares authority/head, without the prepared settings revision. This is a deterministic SDK sequence, without injected faults; no loss of the newer settings is claimed.

Clause: MP-ACT-004 explicitly invalidates approval when settings change; MP-API-009 binds validity to input revisions. Reproduce with `.review/cli-signer/settings-stale.ts`. Bind publication-sign freshness and commit checks to the settings used to prepare it.

**CP-05 · Medium · Cached output bypasses expiry through native browser printing.** `apps/web/src/print/page.ts:303,450–456`; `apps/web/src/print/mount.ts:72–78`; related asynchronous preparation gap at `packages/print-browser/src/service.ts:179–190`.

Input: open the real built `/print` page using the signed expiry fixture at `expiresAt−1s`; wait for its ready sheet; move the page clock to `expiresAt+301s`. Invoke native `window.print()` directly, then Chromium `Page.printToPDF`, bypassing the app button. Output: native `beforeprint` fires, but state stays `ready`, Print stays enabled, and the sheet retains the same 69 paths. Chromium produces a **29,839-byte PDF** visibly containing “Field Notes”, “Issue 9: notes from the river”, and “Entry 9 of the expiry fixtures.” After clicking the app button, it correctly says “This entry has expired, so it cannot be printed,” but retains that output; browser printing produces the content again. No console errors, exceptions or CSP violations occurred. The PDF was rendered with Quick Look and visually inspected.

The same fixture also demonstrates the completion gap: begin `print.prepare` before expiry and advance the controlled clock before its real composition runner returns; the service returns/stores `ready` after expiry, although a subsequent preview refuses `EXPIRED`. Neither completion nor the page's retained native print surface enforces the new guard.

Clause: DESIGN §24.8 MP2-156, retained by §27.10: no print job for an expired entry, using the reader's 300-second allowance. Reproduce with `.review/print/browser-expiry.ts` and `expiry-during-prepare.ts`. Recheck completed work and native print entry, clearing expired output. Headless native printing/PDF output is executed evidence; no visible OS print-dialog or physical-paper claim is made.

## Findings settled by written rulings

| Finding | Ruling/code comparison, without judging the ruling |
| --- | --- |
| Accounts F4 | **Matches:** `firstLoad` twice migrates exactly the three account keys and drops the dismissal, now expressly prescribed by §§33.11/33.16. |
| Accounts F5 | **Matches:** `DeleteAccountDialog.svelte:181–188` snapshots queue, awaits successful removal, starts account/queue sends, then asks provider; failed removal returns before sending. Matches amended §§33.7/33.16 (source check). |
| Accounts C1 | **Matches:** Chromium records discovery `get` with empty allow list and previous account login present at 710.300ms, then Lock at 710.500ms, as §§33.6/33.16 prescribe. |
| SC-04 | **Matches the coordinator's commit-only ruling:** two simultaneous service ceremonies produce two signatures; one commit succeeds and the other returns `REQUEST_CONFLICT/request-reused`. The trail explicitly records the departure from MP-API-013 and remains open for the owner. |
| Reader/Worker 2 | **Matches owner amendment:** local and staging GET `/draft` return 404; the owner explicitly removed traveling draft links. |
| Reader/Worker 4 | **Matches coordinator amendment:** all three original nesting inputs return `invalid-nesting` and signed `CONTENT_POLICY_VIOLATION`; that amendment still says awaiting owner. |
| Reader/Worker 6 | **Matches owner amendment:** successful staging GETs retain Cloudflare `NEL` and `Report-To`; report delivery was not tested. |

## Execution, retained controls and limits

Read the five original reports, the specified trail/amendment/DESIGN rulings, applicable immutable specification clauses, policy/operation catalogs and review/print dependencies. No contract precedence was silently changed. `bun install --frozen-lockfile --cache-dir <snapshot>/.bun-cache` installed 471 packages after the sandboxed registry attempt failed. `ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH=<temporary log> bun run build` passed; local build ID `c375be81a9ffcf25`. `bun run check:spec` passed. All **2,219 archived files** matched their Git blob hashes after execution.

Commands below ran from the snapshot. Evidence paths are temporary, not an additional committed bundle.

| Procedure | Result |
| --- | --- |
| `bun .review/value-core/format.ts`; `adopt.ts`, `atomic.ts`, `concurrency.ts` | Original codec, revision-bound, atomicity and concurrency inputs reproduced as reported. |
| `bun test ./.review/value-core/trust.test.ts ./.review/value-core/returned-covers.test.ts`; `held-covers.test.ts` | 6 own tests pass. |
| `bun test packages/core/test/{restore-atomic,restore-same-head-settings}.test.ts packages/core/test/v2/{adopt-bound,ceremony-covers}.test.ts packages/protocol/test/v2/{client-data-invalid-utf8,document-size-code,special-member}.test.ts` | 20 fix regressions pass. |
| `bun .review/accounts-reader/{review-external-cache,empty-content-probe,content-probe,accounts-probe}.ts` (each separately) | Original cache/content/account inputs match. |
| `bun test tests/unit/{remove-account,backup,accounts,watch}.test.ts`; `bun test packages/reader/test/{external,v2,content}.test.ts` | 50 + 36 pass; 115 + 134 expectations. |
| `BASE_PORT=8926 CHROME_PATH=<cached headless shell> bun .review/accounts-reader/browser.ts` | Local virtual-authenticator F2/C1 journeys pass; no browser errors. |
| `bun .review/cli-signer/faults.ts release-eacces` and `write-eisdir`; `original-approval.ts`, `approval-rerun.ts`, `ceremony-paths.ts`, `settings-stale.ts`, `v1-path.ts`, `cli.ts`, `refused-call.ts` | Fixed cases and residuals above; original approval probe's first stale exception is expected, remaining cases exercised separately. |
| `bun test packages/cli/test/cli.test.ts -t 'approval policy\|approval binds one ceremony\|changed settings are signed\|declined publication sign\|deleting'` | 19 pass, 205 expectations. |
| `bun .review/print/probe.ts`; `expiry.ts`; `expiry-during-prepare.ts` | Preview isolation and original expiry case match; completion gap reproduced. |
| `bun test packages/print-browser/test/service.test.ts packages/print-browser/test/render.test.ts` | 29 pass, 30,272 expectations. |
| `CHROME_PATH=<cached headless shell> bun .review/print/browser-expiry.ts` | Native print/PDF expiry bypass reproduced twice; second run also invokes native `window.print`. |
| `python3 .review/accounts-reader/{staging-get,local-get}.py` (each separately) | Curl plain GETs: `/draft` 404, `/usage` statuses above, reader `/read` and Studio `/` 200. Initial Python HTTP-client staging attempts returned 403; curl reached the application. |

Earlier passing checks retained: 82 nested vector-link round-trips, 35 record/asset/source/proof round-trips, 74 noncanonical refusals, 22 tree-page digests and two withdrawn page calculations; head-proof/zero-crypto-bound controls; independent close and seven-leaf fork controls; selected accounts/watch/restore and reader/content/external tests; CLI denial, approval binding, wrong-key and content-review controls; valid CLI publish/verify and five successful operation envelopes. Print retained all 85 source units in six A4/A3 × mini8/booklet/reading real-font compositions; both explicit-break controls, shared renderer and unknown-print-outcome tests passed. Previously documented convenience-wrapper schema extras remain, not introduced by these fixes. These are bounded replays, not a new sweep or a claim that every earlier passing test ran again.

Runtime: Bun 1.4.4, Node v22.23.4, cached Chromium headless shell 1243. Local Worker ran on 8926/8927; browser debug ports 9626/9636. No prohibited port was used. Browsers stopped their launched processes by PID; standalone probe PIDs 70674/71081 and Worker tree 71242/71244/71249/71254/71255 were terminated and confirmed absent. Only this report was written in the shared checkout. Source, `spec/`, and unrelated checkout artifacts were untouched.

Signing evidence uses software keys, memory vaults/stores and fake IndexedDB; local Studio uses Chromium's virtual authenticator with explicitly synthetic PRF/large-blob support. No keychain items or real unattended-passkey evidence were created. Staging received plain GETs only; its candidate identity comes from the brief, not a fresh deployment attestation. No physical providers/devices, Safari/iOS, visible OS print-dialog, physical printing/folding, power-loss test, actual NEL delivery, full deployment-binding inventory, optional export gate, broad application suite or Python reference rerun. No UI was edited, so no new four-width/accessibility acceptance is claimed. F3 dialog wording and F5 removal/report ordering were source checks.

SHA-256 anchors (under `/private/tmp/manifest-rerun.DNtlSR`; each `SHA256SUMS` inventories that probe group):

| Artifact | SHA-256 |
| --- | --- |
| `.review/value-core/SHA256SUMS` | `06901aa7e9a3b73128a467886bf36676839a6c88b603f788106aed98ab45f2d4` |
| `.review/accounts-reader/SHA256SUMS` | `1f59f8f169a5c4c1e8c11a7566ba70e33559ee578f18fc80b41e0d68509dfb88` |
| `.review/cli-signer/SHA256SUMS` | `8f8e72c2b66dcd3cf042e6e8df7daf8537f1591cd4c3e1d1b00db629459f5870` |
| `.review/print/SHA256SUMS` | `bd1db0780afaeaf680c7360e50ec69bf9df533bd348b7bf22bdeaed8ea9f7f17` |
| `.review/print/browser-expired.pdf` | `60d30b28e1808354776442b0dfc2e1e287f9f15de3e64212ba13fc52abe4aa99` |
| `.review/root/archive-integrity.json` | `1d9bb7c22d1570e7077f24ca9a04b7e84cce18e07971f4a745a2becfa9ca8f60` |
| `spec/SHA256SUMS` | `a917b82711c6c8488852e59d8694cd5323900a2a2b914e06c47460da1cdbedce` |
| `factory/protocol-v2/DESIGN.md` | `bcba4a3e040bc0a5b282867b5ca60457ce9854e0c4c4b7ad9cc27d414914396c` |
| `factory/amendments.md` | `0ce187be984de8a897894ea0ada9b0748c73d1c596df82999e39c07187d6cf4c` |

**Next action:** correct CP-02's assertion-release/settings validity gaps and CP-05's completion/native-print expiry gaps, then rerun these minimized inputs on the new exact candidate. Preserve the recorded owner-pending rulings and unexecuted device/provider gates as such.
