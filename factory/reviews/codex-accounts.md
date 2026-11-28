# Accounts conformance review

Reviewer: Codex, runtime model `gpt-6-astra`, effort `ultra`; thread `01a2197a-2b87-7b91-a422-956d4a510664` (runtime metadata, not a routing label).
Date: 2026-11-26. Independent review; no implementation authored by this run.
Revision: `b0864f2bba959c85954e873c016aaa0057c3b7a4`.
Snapshot: `/tmp/manifest-accounts-review.PpWrxw`, extracted with `git archive b0864f2b | tar -x -C <empty directory>`.
Contract: `factory/protocol-v2/DESIGN.md` §§33.1–33.16 and `factory/amendments.md`; brief supplied from the shared checkout (not present in the archived revision).
Read the relevant specification baseline, operation/policy catalogs, unit dependencies in §33.14, named implementation/model/journey files, and the four earlier reviews to exclude recorded findings.
Parallel independent inspections used the same model: `/root/accounts_invariant`, `/root/removal_migration`, `/root/bridge_login`. Root integrated their findings and ran the browser checks.

**Result: not fully conformant.** One medium finding, four low findings, and one conflicting acceptance criterion below. No critical/high finding or S1 key-sharing counterexample found. Passing journeys do not cover the newly reproduced interleavings and boundaries.

Evidence labels: **BROWSER** = local Chromium virtual authenticator, synthetic PRF/large blob, never a real provider; **SYNTHETIC** = production functions with software credentials/fake IndexedDB or memory storage; **SOURCE** = inspected, not executed as a journey.

## Findings

### F1 — Medium: removing A can erase B's newly committed passkey metadata

Location: `apps/web/src/studio/remove-account.ts:46`, `:54`, `:61`; `apps/web/src/studio/accounts.ts:133`.
Contract: §33.7, “What stays”: other accounts' per-credential records remain byte for byte.
**SYNTHETIC, reproduced:** call production `forgetAccount` with two accounts in the real browser adapter and real `AuthorService`, using fake IndexedDB/software credentials. Pause its `deleteProject` call after `namedByOthers` has captured B's credentials. Complete `publisher.addCredential` for B's new X; record X's local made-here/name/handle and pin, as the successful UI add does. Confirm B names X and `mayAsk(X,B)` is true; resume A's removal.
Observed: removal returns `{kind:'removed'}` and B's publisher read is unchanged and still names X, but X's passkey note and pin are null and `mayAsk(X,B)` becomes false.
The sweep uses the earlier credential set, so it deletes records now owned by B. X finished committing before A's deletion began; this exceeds §33.7's stated exception for a creation still in progress. It loses B's pin and creation provenance, including eligibility for subsequent deletion signalling. This is controlled scheduling, not an observed browser race.

### F2 — Low: the idle lock can occur almost one minute early

Location: `apps/web/src/studio/accounts.ts:58–60`, `:113–119`; `apps/web/src/studio/watch.ts:46–53`.
Contract: §33.6 and the 2026-11-25 session amendment say 30 minutes without trusted input; brief item 2 explicitly requires “not before.”
**SYNTHETIC and BROWSER, reproduced:** let the stored activity time be T. Send a trusted Shift key event at T+59,999 ms. It falls inside `noteActive`'s throttle, leaving the stored activity at T. With a controlled `Date.now`, call `project.list` at T+1,799,999, then T+1,800,000.
Observed: the first call succeeds; the second returns `INTERACTION_REQUIRED`, “Studio is locked. Sign in on this page first.” The page reloads to the anonymous locked gate with a null login. The actual input gap is **1,740,001 ms = 29 minutes 0.001 seconds**, not 30 minutes. No console/CSP errors occurred.
§33.6 also prescribes writing activity at most once a minute. The implementation follows that throttle but does not preserve the exact last-input deadline. The report does not choose between those requirements. This was a controlled clock boundary, not a 30-minute wall-clock or phone-background run.

### F3 — Low: restore refusals omit the required recovery wording

Location: `apps/web/src/studio/backup.ts:69–90`; `apps/web/src/studio/RestoreDialog.svelte:56–57`.
Contract: §33.9 requires “Another publisher here uses this passkey. Use another browser profile for it.”; §33.4 requires “This backup is for another publisher.”
**SYNTHETIC, reproduced:** C holds A at epoch 0 and B. Another browser adds X to A. B's different public key carries X's credential id (valid software authority fixture). Export A's longer backup; run production `previewRestore` and `applyRestore` in C.
Observed: preview is `ready`, `canRestore:true`, `strategy:'merge'`, no conflicts. Apply correctly refuses with `STALE_REVISION` / `diagnosticCode:'shared-key'`, but its displayed message is “Studio changed in another tab. Choose the file again.” C retains two projects and A's original single-epoch chain. S1 works; choosing the same file again cannot resolve the conflict.
**SOURCE:** choosing B's valid backup while A is open takes `RestoreDialog.svelte:57` and says “This backup was made with another passkey. Nothing was changed.” The refusal is correct, but it does not use §33.4's required publisher wording.

### F4 — Low: first load discards the dismissal instead of migrating it

Location: `apps/web/src/studio/accounts.ts:149–155`; `apps/web/src/studio/local-keys.ts:46–47`.
Contract: §33.11 requires the usage queue, last draft, last publication **and second-passkey dismissal** to move to the sole account.
**SYNTHETIC, reproduced:** seed those four legacy keys, then call production `firstLoad(storage,['project-a'],['project-a'])` twice. Exactly three project keys remain; the dismissal is gone and has no per-account replacement. The second call changes nothing.
`tests/unit/accounts.test.ts:558–564` deliberately expects this deletion. The preference is currently unused, so this is a low contract discrepancy rather than loss of a draft or publication. §33.16 records no exception for it.

### F5 — Low: Delete reverses the specified report/removal order

Location: `apps/web/src/studio/DeleteAccountDialog.svelte:181–188` (one account of several).
Contract: §33.7 explicitly orders account report, own queue, local removal, then deletion signals.
**SOURCE:** after a successful Delete prompt with A and B held, the code snapshots A's waiting reports, awaits `forgetAccount(A)`, then starts `sendUsageOnce` and `flushUsage`, and finally asks the provider. Thus local removal precedes both sends. The comments document avoiding reports for failed removals; §33.16 does not record this departure.
**BROWSER:** `accounts-delete-one` passes the report-content and isolation checks, but does not assert this ordering. This finding establishes the code/design difference, not an observed report-loss incident or a preference for either ordering.

### C1 — Low contract conflict: Switch starts discovery before locking

Location: `apps/web/src/studio/Home.svelte:711–713`; `apps/web/src/studio/write.ts:340–348`.
Brief item 2 asks for locking before the passkey picker. §33.6 instead explicitly says the tap starts the discovery read first, then locks the departing account; §33.16 records the switch without a reload.
**BROWSER:** instrumenting `navigator.credentials.get` and lock-count storage writes during B→A recorded get at `performance.now() = 219.5 ms`, with B's login still present and an empty allow list; the lock-count write followed at `219.80000019073486 ms`, approximately **0.3 ms later**.
Code follows §33.6; it does not meet the brief's opposite order. Virtual-authenticator instrumentation observes the API invocation, not when a native picker becomes visible. Reconcile the criteria before treating this item as passed or failed.

## Checks found correct

- **1 / S1:** all selected-chain writers enforce key-id and credential-id uniqueness inside their write transaction; founding stores the full chain atomically. Creation, sign-in, restore and bridge add reach those writers; removal/delete cannot introduce sharing. Source review, model, core and 10 adapter tests found no counterexample; restore wording remains F3.
- **1 / Sign-in refusal:** the login resolver verifies the assertion against the claimed key, checks founding provenance and rejects retired/shared credentials with the prescribed login messages (synthetic cases and source).
- **2 / Session keys:** `session.ts:347` clears other keys on `completeRead`; keys are indexed by session id. Separate accounts retain separate session records (session tests and switch journey).
- **2 / Lock:** ordinary Lock sends another tab showing the same publisher to the gate; another publisher's tab/session remains open and unchanged (switch/removal journeys). No unmeasured millisecond propagation guarantee is claimed.
- **2 / Idle check:** at the stored activity boundary, the bridge succeeds at 29:59.999 and refuses at 30:00.000 before reading the project; actual input timing is defective as F2 records.
- **3 / Gate/discovery:** the locked gate says “Studio Sign in Create a passkey Remove everything from this browser”, draws zero publisher marks and names no publisher; discovery uses an empty allow list (browser probe, switch and other-device journeys).
- **3 / Unknown publisher:** a passkey carrying another publisher adds a separate local project; a founding passkey carrying nothing recovers separately; A's drafts/publication remain unchanged (`accounts-other-device`, synthetic provider sync).
- **4 / Ordinary Remove:** A's project, local keys and session disappear; B's keys/session remain byte-identical and its tab stays open (`accounts-remove-one`); concurrent addition is F1.
- **4 / Delete signals:** `mayAsk` requires locally recorded `made === projectId`; imports cannot set it. The browser signal stub recorded only A's locally created passkey, never B's; model tests also cover foreign/retired keys.
- **4 / Shared links:** Remove describes local deletion; Delete explicitly says shared links keep opening (`RemoveDialog.svelte:123`, `DeleteAccountDialog.svelte:254`, source).
- **5 / Bridge hooks:** `bridge.ts:145` scopes before `perform` and `:154` before `approve`; the hook requires the live open project. Tests cover both hooks; a ceremony from before a switch is refused without a review or prompt even after switching back.
- **5 / Bridge data:** `oneProjectStore` restricts projects, hashes and exports to the open account; foreign projects answer like missing ones, import cannot create another account and bridge delete is unavailable (scope tests and `accounts-bridge`).
- **6 / Migration:** the old `current` session is deleted unread, the old unlocked flag is ignored, and the three migrated values survive a repeated first load without duplication (fake IndexedDB/session tests and production `firstLoad` probe); F4 is the exception.

## Execution and evidence

All commands ran in the snapshot. Only this report was written in the shared checkout; its existing changes were preserved.

- `bun install --frozen-lockfile` first failed on the sandboxed cache; retry with a temporary empty cache failed at the registry proxy. Cloned the existing cache into `/tmp/manifest-accounts-cache`, then `BUN_INSTALL_CACHE_DIR=/tmp/manifest-accounts-cache bun install --frozen-lockfile --offline` succeeded: 223 packages, unchanged lockfile.
- `bun test tests/unit/accounts.test.ts packages/core/test/v2/accounts-model.test.ts packages/core/test/v2/accounts.test.ts`: **98 pass, 0 fail**.
- `bun test tests/unit/session.test.ts tests/unit/watch.test.ts tests/unit/bridge-scope.test.ts`: **38 pass, 0 fail**.
- `bun test packages/adapters-browser/test/one-key.test.ts`: **10 pass, 0 fail**. Total selected tests: **146 pass, 0 fail**; software/model evidence, not real passkeys.
- `bun run preview --port 8897 --inspector-port 9297` built the snapshot. The sandbox blocked listening; the approved local rerun used `WRANGLER_SEND_METRICS=false`, a temporary log path and a synthetic local `USAGE_HASH_KEY`.
- Browser commands: `BASE_PORT=8897 CDP_PORT_OFFSET=14000 bun tests/e2e/{accounts-switch,accounts-other-device,accounts-bridge}.ts`, each separately; offset 15000 for `accounts-remove-one` and `accounts-delete-one`. All **five passed**. `CHROME_PATH` pointed to Playwright's `chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`.
- A Bun stdin probe using `accounts-support`/CDP, offset 16000, executed F2/C1: create A/B, switch B→A with get/storage instrumentation, then drive the clock and trusted input at the exact offsets recorded above. Other stdin probes used production functions for F1/F3/F4; their steps and observed outputs are recorded with each finding.
- `bun run check:spec`: passed checksum verification. Comparing all 2,198 archived files afterward found only generated `tests/e2e/out/accounts-rows.json` changed inside the snapshot; every archived source/specification file remained identical.
- Build identifier: `e8f2d398eb623d91`; generated Worker `apps/web/dist/server/entry.mjs` SHA-256: `3f55924ec838478791278b7672c65d761dbe7775a0b0d58e4c2ceda3c7eabadf`.
- Browser helpers terminate their own Chromium PIDs in `finally`. Preview PID 55869 and descendants 55871, 55872, 55893, 55894, 55897, 55898, 55899 were stopped by PID; none remained. No staging/production requests or deployments were made; ports 8787, 4321 and 8871 were not used by this review.

Local log hashes (SHA-256; temporary evidence, not additional repository files):

| Log under `/tmp/` | Hash |
| --- | --- |
| `manifest-accounts-unit.log` | `5433dc888cffaaea03b04e0ee0ff64804de81d0de725875b5d0385ea23eb9ac5` |
| `manifest-accounts-session-bridge.log` | `8d7336b99b7f00d04d06f9bec49046cf7c17018a340244260d3d466c5b25bb46` |
| `manifest-accounts-one-key.log` | `a36452223eb292904cafa02ed1faf3c069dcfd9564dce8ad2954ebed070069f8` |
| `manifest-accounts-boundary.log` | `e97c95c87fab414b780096578f6718bc305c529db0705566fbf3c86c380e1420` |
| `manifest-review-accounts-switch.log` | `4dcb0193e1b1cbcc52d08a06f56901af7e07bc61a43f33c9136b72988ba8bc3c` |
| `manifest-review-accounts-other-device.log` | `0e863188bc7bcf6dd97079613331530e700f842fa81d6739a6f7f7d6fc295606` |
| `manifest-review-accounts-bridge.log` | `c49963f816de5794bd5dcfc86e7df310c912521a1fc769501007a24f8c90d813` |
| `manifest-review-accounts-remove-one.log` | `1ef830adec74e1af6482efa53e64f149481e118dbabc3c553987301aef28830e` |
| `manifest-review-accounts-delete-one.log` | `09988176f93d579da3e4d4ea22b1d31f1cef544cb15832604caa07bf4a745c54` |

## Limits and next action

Not run: real provider deletion/naming, Safari/iOS/WebKit, phone suspension/discard, native picker visibility, a real-time 30-minute wait, or migration of an actual earlier-build browser profile. Migration evidence uses production functions and synthetic legacy session/storage records. No full test/e2e sweep, protocol reference or specification validator was run: this was a bounded review with no contract/encoding edits. Source/test inspection is not a proof of every browser interleaving.
Excluded as instructed: the prompt-answer/commit Lock window, two racing Locks, the stale settings-screen fixture and the bridge's unnamed-publisher time-based name. Existing acknowledged limits in §33.16 were not reopened.
Next action: address F1/F2 and reconcile F3–F5/C1 with the owner’s contract, then independently review the resulting candidate with these exact reproductions. Real-device gates remain open. This report neither approves integration nor closes a release gate.
