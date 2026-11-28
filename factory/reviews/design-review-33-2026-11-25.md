# Design review 33: several accounts in one browser, attacked before it is built (2026-11-25)

Reviewer: a non-author agent, model `claude-opus-5-5`, run as an independent adversarial review. I wrote none of section 33, its model, its tests or the earlier reviews.

Under review: `factory/protocol-v2/DESIGN.md` section 33 as committed in `45a7aa12` and `0c386d2d`, its model `packages/core/test/v2/accounts-model.ts` and `accounts-model.test.ts`, and the owner's five rulings recorded in `factory/trail.md` at `cd55f7fc`. I read the code section 33 reasons about: `apps/web/src/studio/gate.ts`, `read.ts`, `session.ts`, `write.ts`, `held.ts`, `passkey.ts` (lines 90 to 360), `backup.ts`, `delete-account.ts`, `DeleteAccountDialog.svelte` (lines 83 to 212), `leaving.ts`, `pin.ts` (the judge and the pin rules), `publisher.ts`, `Gate.svelte` (the gate branches), `BridgeReview.svelte`, `shown.ts`, `apps/web/src/bridge/bridge.ts` and `studio.ts`, `apps/web/src/usage/report.ts` and `record.ts` (the stored columns and the limiter), `packages/adapters-browser/src/storage/custody.ts` and `commitFoundedPublisher` in `studio.ts`, `packages/core/src/v2/value.ts` (`sessionFor` to `committedWrite`), `merge-value.ts` (lines 150 to 290), `packages/core/src/backup/import.ts` (lines 155 to 227), `packages/core/src/bundles.ts` (inspection and export), the operation definitions in `packages/core/src/ops`, `packages/protocol/src/authority.ts` (`verifyAuthorityChain`) and `openValue` in `packages/protocol/src/v2/value.ts`. I also read build review 32 in full, the head of design review 32c, and MP-ACT-004 in `spec/HUMAN-AGENTS.md`.

Evidence classes. **RAN** means I ran it in a scratch clone of main at `cd55f7fc` (Bun, software keys). **MODEL** means I ran it on the designer's model, which has no keys, no credential ids, no cryptography and no device. Where a finding needs a real sequence to reach a state the model shows, the state is MODEL and the sequence is REASONED. **REASONED** means read from the code and not run. **REPORTED** means a third-party source that I did not verify. No finding here comes from a browser, a device, a provider or a journey.

## Verdict

**Change the design before unit 1. H1 and M1 must be closed in section 33's text first.** R4-2 as review 32 stated it is not reopened. A party that can write a passkey's stored value without the passkey still gets nothing listed, vouched or signable. Every path that takes content opens it under the read's own PRF key, and section 33 adds no keyless reader.

Section 33 opens a different door. A backup file, not a stored value, decides which account a login opens:

- **H1.** A file restored on a locked gate can found a phantom account on one of the person's own passkeys, one that was added after its publisher's founding. Section 33 adds that restore button, and it needs no prompt. The person's next login with that passkey opens the phantom. From there, Delete account asks the provider to delete that passkey, past at most one warning. An empty passkey takes the phantom's value. "Replace anyway" can write the phantom's state over the honest value.
- **M1.** A key history may give its own key another passkey's credential id. A one-key rule checked by key id lets such a file name a held passkey, and the login rule, which matches by credential id, then opens neither account.

The bridge scope (M2) is checked after the passkey prompt, not before it. Ruling 2 leaves the gate's "Remove" with no way to say which account it removes (M3). The rest are low.

## What the owner's rulings remove, narrow or add

The rulings are recorded in the latest row of `factory/trail.md`. I reviewed against them as well as against section 33 as written.

| Ruling | Removes or narrows | Adds or makes worse |
| --- | --- | --- |
| 1. A switch locks the account left | 33.7's restated limit 3: a tab holds one key again. Narrows M2 to ceremonies that carry no write, if the switch drops the left account's key | 33.4's "0 prompts back" row is wrong. Whether the lock ends the record for other tabs is not decided (see prompt counts) |
| 2. No marks or names at the gate | S4's mark ground to look like a held account, and 33.12 question 2 | M3. 33.5's "Last unlocked" defence goes, which H1 had already defeated |
| 3. One discovery login, no per-account Unlock | 33.3's argued clause about a platform that ignores an allow list, and the 33.9 row "Not needed: an allow list narrows the sheet" | Every login now goes through the resolution rule that H1 and M1 attack. L7 now governs every login |
| 4. Inactivity per account forces re-authentication | None | L9: the code has no timer, and the bridge does not close on a lock in the page |
| 5. Replace over another publisher's value goes behind "Replace anyway" | Puts H1 step (c) behind one more confirmation | None |

No ruling removes H1 or M1.

## Findings, most severe first

### H1. High. MODEL for the state; REASONED for the real sequence. A backup restored on a locked gate founds a phantom account on one of the person's passkeys, and the next login with that passkey opens it

**The sequence.**

1. This browser holds account A with passkey K. On another device the person added passkey X to A. This browser has not read A's longer history, so A here does not name X. The same holds for a passkey that was added later to an account B that this browser does not hold.
   - X's public key and credential id are public, because a link carries the key history.
2. Someone with the locked device taps "Restore a backup". 33.3 puts that button on a locked gate that holds accounts, at 0 prompts. The file holds publisher P, founded on X:
   - P's publisher id is the digest of X's key, and its epoch 0 is [X] with no approval.
   - `verifyAuthorityChain` accepts it. Epoch 0 must hold exactly the founding key (`packages/protocol/src/authority.ts:130`). It may carry no approval under `epochZeroApproval: 'optional'` (`authority.ts:145`), which a version 2 restore passes (`packages/core/src/backup/import.ts:180`).
   - S1 passes, because A does not name X yet.
3. The person logs in with X, the passkey they added for A. Step 1 of 33.3 applies: X is active in exactly one held account, P.
   - `readOwn` on P passes `verifyUnlock`, because X's real key is P's founding key (`apps/web/src/studio/gate.ts:94-103`).
   - P opens, and its "last unlocked" date is set.
4. From P:
   - **(a) Delete account.** The close is signed by X, which verifies under P.
     - The credential ids to signal come from P's key history, which is [X] (`apps/web/src/studio/DeleteAccountDialog.svelte:97-101`, `:160`).
     - One check sits between the close and the signal. `afterAccountClose` merges what the close read (`apps/web/src/studio/leaving.ts:28-39`).
     - When X holds nothing and P holds no publication, the check answers `go`.
     - When X holds A's value, the merge refuses it as another publisher's value. The dialog then shows "Your passkey holds a copy this browser has not checked." and its button becomes "Delete anyway", which goes on (`DeleteAccountDialog.svelte:117-133`, `:243`). That line does not say the passkey holds another account.
     - Then `askDeviceToDelete` signals X (`DeleteAccountDialog.svelte:174`, `apps/web/src/studio/delete-account.ts:43-55`). The provider is asked to delete X on every device it syncs to.
     - Suppose the other device had retired K, as the D5 incident flow tells a person to do after a theft. X is then A's only active passkey, and A has none left.
   - **(b) X holds nothing**, because the "Save" to it was left unfinished. P's first publish writes P's value onto X, sealed with X's PRF key. A fresh browser that later logs in with X opens that value with `held: null` (`apps/web/src/studio/read.ts:225-236`), finds it verifies, and founds P instead of joining A. A's own devices then read X as another publisher's value.
   - **(c) X holds A's value.** P's copy is `ahead` and nothing is written, until "Replace anyway" (ruling 5) writes P's state over A's value on X.
5. The attacker never holds a key of P. A later epoch needs a key-accept proof from each key it adds (`authority.ts:150-157`), so the attacker cannot add one. The harm is to X and to X's copy, not new signing power.

**What H1 covers.** H1 needs X to be a passkey added after its publisher's founding.

- For a founding passkey X of B, which is the owner's Mac case, a file founded on X has B's own publisher id, so it is not another publisher.
- Such a file restores as B. If it carries B's real records with extra content, that is backup trust as on main.
- If it changes B's founding record, the key histories diverge. I did not trace that case.

**What I ran.** I ran probes on the model, in the clone and not committed.

- `review33-phone.test.ts` matches the sequence above. The passkey was added after the founding, so the model's `foundedFor` is null. I ran it with the passkey holding nothing, and again with it holding A's value.
  - The restore took 0 prompts.
  - The login opened the phantom, whose copy was `current` in the first run and `ahead` in the second.
  - Delete account of the phantom signalled `phone-key`.
  - `violations()` returned `[]` both times.
- `review33-probe.test.ts` showed an empty passkey taking the phantom's value, with `violations()` `[]`.
  - Its other run plants on the Mac passkey, which founded `publisher-B`. The real protocol cannot reach that state, for the reason given above.

**Today on main.**

- The locked gate offers Unlock and "Remove from this browser" only. "Restore a backup" appears only when `gate.kind === 'new'` (`apps/web/src/studio/Gate.svelte:232-238`, `:261-264`).
- A phantom on X can be restored today only in a browser that holds nothing, and the person must then unlock it through its own allow list.

**What section 33 adds.**

- A write path into a browser that holds accounts, needing no passkey.
- A resolution rule that sends the person's ordinary login to the file's account.

33.7's "A planted account restored first" names this state and stops at "nothing is written". It misses (a), (b) and (c). It also misses the case where the account X belongs to is held here and does not yet name X. Under ruling 2 nothing on the screen says which account opened.

**What would close it.**

1. Offer "Restore a backup" only on a gate that holds no account, and inside an opened account, as main does now. This alone removes the path that needs no passkey. The person restoring a file themselves remains, which is today's exposure.
2. Let a passkey's own value decide over a file. Suppose the value opens under the read's PRF key and names publisher Q. The login then goes to Q, by joining it or adding it beside the others. It never goes to an account of another publisher that only a file put here. This closes (c).
3. Signal deletion only for a credential this browser created for that account, which is a local record no file can carry. Leave every other credential to the device settings line that exists today ("Delete the passkey in your device's passwords settings."). This closes (a) whatever else is planted.
4. Add model invariants that would have caught this. One is "a login opened an account no passkey read here vouched for". Another is "a credential was signalled that this browser did not create for that account". The other is "an account wrote a value onto a passkey whose value, or whose key history elsewhere, names another publisher".

### M1. Medium. RAN for the key history; REASONED for the rest. A key history may label its own key with another passkey's credential id, so a one-key rule by key id lets a file name a held passkey

- **What I ran.** A key id is the hash of the public key alone (`packages/protocol/src/records.ts:199`). `verifyAuthorityChain` requires unique credential ids within one epoch (`authority.ts:124`) and binds nothing across publishers. `review33-spoof.test.ts` (in the clone, not committed) founded a publisher on a fresh key with A's credential id. The chain verified, with the same credential id and a different key id.
- **The sequence.**
  1. A file holds publisher P, founded on the attacker's key and labelled with X's credential id, where X is A's passkey. It is restored by H1's path or by the person.
  2. S1 by key id, as unit 1 specifies it, passes.
  3. The person logs in with X. 33.3's step 1 reads "The credential is active in the last epoch of exactly one held account's key history". So the rule matches by credential, and X is active in A and in P. Step 2 refuses and nothing opens.
  4. Under ruling 3 there is no other way into A with X. A later epoch of P can label one attacker key for each of A's passkeys, each with the attacker's own key-accept proof. Then no passkey opens A, until the person finds and removes P, which M3 makes hard.
- **What else breaks.**
  - 33.7 says "Every per-credential record belongs to exactly one account". That is false, because localStorage is keyed by credential id.
  - The removal sweep keeps A's records while P names them.
  - The person can never open P, because its keys are the attacker's. So its labels never reach a Delete account signal, and H1's signal stays limited to the phantom's founding key.
- **Today on main.** Home's Restore can add such a project beside A. `storedPublisher` takes the first project with a publisher (`apps/web/src/studio/publisher.ts:9-22`). If `listProjects` lists P first, the gate shows P, and P's Unlock never verifies. This is a base issue. I did not check `listProjects` order.
- **Change.**
  - S1 compares credential ids as well as key ids, in every epoch.
  - The resolution rule counts an account only once the assertion's signature verifies under that account's descriptor for the credential.

### M2. Medium as designed; Low under ruling 1 if the switch reloads the page. REASONED. The bridge checks the account after the passkey prompt for a ceremony handed out before a switch

- **Where the check runs.**
  - `bridgeCall` runs the host's `perform` for a `ceremonyId` before it calls `dispatch` (`apps/web/src/bridge/bridge.ts:120-141`).
  - Unit 5 puts the scope in `write.ts`'s gated call, which is `dispatch`.
  - The handed ceremonies live for the page (`bridge.ts:85`). `held.ts`'s slots are module state with no project in the slot key (`apps/web/src/studio/held.ts:9-11`).
  - 33.4 makes a switch a remount in the page.
- **The sequence.**
  1. The tab shows B. A script calls `publication.prepareClose` for a publication of B, and the bridge keeps the ceremony.
  2. The person switches to A. As designed, B stays unlocked and its key stays in memory.
  3. The script calls `ceremony.commit` with that `ceremonyId`. `current(ceremony)` is true.
  4. `reviewOf` reads the shown author's publisher (`apps/web/src/studio/write.ts:183-199`). So the review shows A's fingerprint for B's ceremony.
  5. The tap check and the seal look up B's session (33.2). This tab holds B's key, so B's passkey is prompted and written.
  6. Then `dispatch` refuses B as a missing project. The person sees "Not published, but the passkey was written" after a review that named the wrong account.
- **Under ruling 1**, suppose the switch drops this tab's key for B.
  - A ceremony that carries a write gets `keyless` at the tap and makes no prompt.
  - A ceremony that carries no write still prompts B's passkey and makes a signature that `dispatch` then refuses. `tapReady` answers `ok` whenever the write is null (`apps/web/src/studio/passkey.ts:137`). That happens for a passkey known to hold no large blob, or a copy that offers no write.
- **Today on main.** There is one account, so every handed ceremony belongs to the shown account.
- **Change.**
  - Keep the project with each handed ceremony. Refuse in `bridgeCall`, before `perform`, a ceremony whose project is not the shown one.
  - Build the review from the ceremony's own project.
  - Make a switch reload the page, as Lock does (`apps/web/src/studio/Home.svelte:690`). A reload empties the bridge's map, `held.ts` and `shown.ts`, and drops the key.

### M3. Medium, from ruling 2. REASONED. With no marks at the gate, "Remove from this browser" cannot say which account it removes

- 33.5's chooser at the gate shows each mark with "Last unlocked". Ruling 2 removes the marks.
- An account the person can open can be removed from inside it, after a login.
- An account that no login opens can then be removed only by removing everything, which takes every other account's drafts. That covers a phantom whose passkey the person no longer has, an M1 file, and an account whose passkeys were deleted.
- A decision is owed before unit 6. Two options:
  - A chooser shown only after a login, listing accounts by local facts alone ("Added here 25 Nov", "Never opened here").
  - "Remove accounts you cannot open", which removes every account never opened here.

### L1. Low. REASONED. `bundle.export` takes no project id and searches every project

- The operation's params hold no project id (`packages/core/src/ops/bundle.ts:19`). `findSnapshot` loops over `listProjects` (`packages/core/src/bundles.ts:142-148`).
- The operation is on the `studio` surface and in format 2's registry (`packages/core/src/service.ts:63-66`).
- A script in A's view can export B's version 1 snapshot by its hash. A success answers that this browser holds it, and `MISSING_CONTENT` answers that it does not.
- Unit 5's scan covers "every operation taking a project id", so it misses this. Only projects holding version 1 snapshots are reachable.
- Change: scope the operation to the shown project, or take it off Studio's bridge. Restate unit 5's rule as "every operation that reads the store".

### L2. Low. REASONED. Section 33 names `endAll` for Lock and no other caller of `sessions().end()`

- Three callers end the one record today: `read.ts:156` (a merge that threw), `RemoveDialog.svelte:88` and `DeleteAccountDialog.svelte:163`.
- Built per account without a project, removing A or a failed merge in A also ends B's session. That breaks 33.5's "byte for byte".
- The port needs `end(projectId)`, and unit 3 should name each caller.

### L3. Low. REASONED. The usage queue's seal and its flush are per page, not per account

- `sealUsageQueue` seals the page's localStorage as a whole, through a WeakSet of storages (`apps/web/src/usage/report.ts:101-118`).
- `reportUsage` flushes the whole queue after every signature (`report.ts:199-203`).
- So 33.5's "sealed as sealUsageQueue seals it today", applied to A's removal, stops every later queue write in that page. B's reports that get the answer `later` are then lost.
- `leftJustNow` clears the queue only on a `new` gate (`apps/web/src/studio/write.ts:66-76`, `:290`).
- The seal, the clear and the flush each need the account's queue key.

### L4. Low. REASONED. S1's scope and atomicity are not exact enough to build

- **Which certificates count.** A restore stores every branch in the file, not only the selected chain (`import.ts:166-183`).
  - If S1 counts every stored certificate, a planted side branch blocks an honest login for good.
  - If S1 counts only the selected chain, it must be checked again at every commit that moves `selectedAuthorityHash`.
  - State the second: each held account's selected chain, checked at every commit that moves it.
- **One sign-in, several transactions.** Sign-in stores epoch 0 in one transaction (`commitFoundedPublisher`, `packages/adapters-browser/src/storage/studio.ts:235`). It stores the later epochs one by one (`gate.ts:164-178`).
  - An S1 refusal at a later epoch leaves an account with epoch 0 only. `foundStudio` then answers "Not saved. Try again." and keeps the project.
  - Two tabs can interleave between those transactions. "Inside the commit's own transaction" holds per commit, not per sign-in.
  - Either check the whole chain before epoch 0 is stored, or remove the project on a later refusal.

### L5. Low. REASONED. The one-key rule refuses a case the spec allows

- MP-ACT-004's second paragraph says: "Adding an agent credential to another publisher uses the existing authorized-key addition and new-key possession flow. That workflow does not limit an agent's ability to found a separate publisher."
- So a credential that founded an agent's publisher, and was added to the person's publisher, is named by two publishers.
- Studio's own flows never do this, because each add is a `create()`. A command-line client can.
- Such a person can hold only one of the two accounts in a browser. "In any epoch" means retiring the key from one account does not help.
- Narrow 33.7's "Honest accounts never meet it". Give the refusal line a next step, such as another browser profile.

### L6. Low. REASONED. Today's read paths have side effects before any account is chosen

- `signInRead` runs `judgeRead` first, which saves the pin and keeps a verdict for the credential (`read.ts:81-94`, `:222`).
- `readOwn` and `mergeAfterSaving` complete the session before the merge (`read.ts:186`, `:208`).
- Consider step 4's join path. Completing A's session over a passkey A does not yet name replaces A's record whole. Every other tab then drops its key for A, even when the merge refuses.
- Unit 4 should run `resolveRead` before `judgeRead`. It should complete a session only for the account and key the rule chose.

### L7. Low. REASONED. 33.9's fallback for `discoveryReadCarriesPrf()` is wrong for an account this browser does not hold

- With no PRF result, `signInRead` never opens the value (`read.ts:225-237`) and goes to recovery (`read.ts:256-263`).
  - A founding passkey costs 3 prompts, and the copy starts `ahead`.
  - A passkey added later ends `not-recoverable`.
- "One more prompt in that tap" holds only for a passkey of a held account.
- Ruling 3 makes every login a discovery read, so this row now governs every login.

### L8. Low. REASONED. "A script cannot tell that another account exists" holds only for a caller confined to `window.manifest`

- A script on Studio's page can open IndexedDB and list localStorage keys. As designed, the per-account keys carry the project id. It can also call the Signal API.
- 33.6's first paragraph says so. The bridge bullet should say the same.
- The scope check also answers before any store read, so a caller that times its calls can tell "another account" from "missing".

### L9. Low, from ruling 4. REASONED. Forced re-authentication needs a mechanism the code lacks

- A lapse is noticed only at the next trusted input (`apps/web/src/studio/session.ts:286-300`).
- The unlock flag holds no time (`gate.ts:52-64`).
- A lock after inactivity needs a timer and a stored time per account.
- The bridge checks only `author !== null` (`write.ts:130-133`). So a lock in the page must also clear the author, drop the key and empty the bridge's handed ceremonies. Otherwise a script keeps working an account that the screen shows as locked. A reload into the gate does all of this.

## Verdict per attack area

1. **The one-key rule: bypassable as specified.**
   - It can be bypassed by credential id (M1), and its scope and atomicity are loose (L4).
   - A retirement keeps the key named, so that case holds.
   - A longer history and a restore merge go through `commitAuthority` and `commitImport`, which unit 1 lists. Those hold once S1 compares both ids.
   - A race between tabs holds per commit and not per sign-in (L4).
   - The bridge no longer adds a new project. A merge into the shown project still runs `commitImport`, so that path is covered.
   - A person who legitimately has one passkey in two accounts is refused (L5).
2. **Gate resolution: H1 and M1.**
   - A retired passkey is refused by step 3, once L6's order holds.
   - A longer history is joined only when it names the passkey. That holds in core: `openValue` checks the reader against the longer chain, and `merge-value.ts:250-256` takes it only when it keeps the signing key active.
   - A planted file opens as an account through H1 and blocks one through M1.
   - Under ruling 2 a planted account cannot look like a held one at the gate. Nothing shows which account opened either.
3. **Sessions and keys: hold inside the shown account.**
   - Core's `sessionFor` needs the snapshot's credential active in the project's chain (`packages/core/src/v2/value.ts:315-324`). With the port taking the project, a write prepared under A cannot reach B's passkey or value.
   - A switch during a ceremony is M2.
   - Two tabs on two accounts hold. Lock in one tab ends the other's session, which 33.2 chooses.
   - Lock's effect is untested (mutation m10 below). The other callers of `end()` are L2.
   - The presence rule holds on the model as 33.2 states it: activity moves only the shown account's session (the test "activity in one account's tab"). Ruling 4's forced re-authentication is L9.
4. **Removal and Delete account: hold for records, keys, pin and capacity. They fail for the queue seal (L3) and for the deletion signal (H1 a).**
   - Before an account's commit, a creation writes only `recordCreated` and `noteCreated` (`passkey.ts:418-425`), which the next write learns again.
   - The pin is written after the commit (`read.ts:275-287`, called from `found.created` after `foundStudio`'s commit). So the sweep never takes a named passkey's pin, and the `rekey` row keeps its inputs.
5. **Privacy: holds on the wire, with the stated caveat.**
   - The Worker stores HMACs of keys and publications and nothing per request (`apps/web/src/usage/record.ts:1-9`, `:194-198`). Its limiter holds `cf-connecting-ip` for its window (`record.ts:296-302`), so no stored row pairs two accounts.
   - The per-account queue removes the mix in flight.
   - Links read one project (`packages/core/src/v2/share.ts:50`, `:68`), and a backup is one project.
   - Passkey names are treated in their own section below. The rest is L8.
6. **The bridge scope: enforced at `dispatch` only.**
   - The commit's prompt runs first (M2).
   - An operation with no project id reaches every project (L1).
   - A page script reaches everything anyway (L8).
7. **Prompt counts: four rows wrong or conditional.** See the next section.
8. **The model: catches most single-rule removals.** Several survivors are real gaps, two invariants are unreachable, and it cannot express H1, M1 or M2. See its section.

## A discovery-only login, case by case (ruling 3)

Here no request at the gate ever names an allow list. The picker lists every passkey of the site, and 33.3's rule decides each case.

| The passkey the person picks | Rule | Result | Finding |
| --- | --- | --- | --- |
| Active in exactly one held account | Step 1 | That account opens, 1 prompt | Holds, unless a file labels another key with its credential id (M1) |
| Retired in a held account | Step 3 | Refused: "This passkey was removed. Use another of your passkeys." | Holds if the rule runs before the read's side effects (L6) |
| Named by no held account; its value is a held publisher's, with a longer history that names it | Step 4, first case | Joins that account, 1 prompt | Holds in core: `openValue` checks the reader against the longer chain, and `merge-value.ts:250-256` takes it only when the signing key stays active. A clash with another account leaves the copy `ahead` (33.7) |
| Named by no held account; its value is a held publisher's and does not name it | Step 4, first case | Refused | Holds (the model's test, and `openValue`'s reader check) |
| Its value is a publisher's this browser does not hold | Step 4, second case | A new account beside the others, 1 prompt | Holds. H1's second change makes this outrank a file |
| An empty founding passkey of an account not held | Step 4, recovery | A new account, 3 prompts | Holds |
| An empty passkey added after its publisher's founding | Step 4 | `not-recoverable`: refused, and no account opens through it | Prompt table, conditional |
| Named only by a phantom a file founded on it | Step 1 | The phantom opens | H1 |
| Named by a held account, and labelled on a file's key | Step 2 | Refused, and the held account does not open | M1 |
| Any passkey, when the read gives no PRF result | Step 1, or step 4 | A held account opens, and its first write costs 2 from one tap. An account not held goes to recovery (3) or is refused | L7 |

## Prompt counts, row by row

| Row | Section 33 says | What the code does | Verdict |
| --- | --- | --- | --- |
| Unlock a held account | 1 | `readOwn` after `armRead` with the allow list | Right. Under ruling 3 it becomes a discovery login, still 1, with L7's caveat |
| Sign in with nothing held | 1; 3 with recovery | `signInRead`, then found or two proofs | Right |
| The owner's case | 1 | 1 only when the Mac passkey holds B's value. A passkey made by "Create a passkey" holds nothing until its first publish. So if B never published on the Mac, `signInRead` goes to recovery: 3 | Conditional. The `accounts-other-device` journey as written (browser 2 creates B and does not publish) would count 3 |
| A passkey another device added to a held account | 1, by either button | By "Sign in": 1 only when that passkey holds a value whose history names it. If its save was left unfinished it holds nothing, and its 16-byte handle is `not-recoverable`, so it is refused. By Unlock: 1, and the browser learns the passkey only when the value it reads carries the longer history | Conditional |
| Restore a backup | 0, then 1 | As stated | Right |
| Switch to an account this tab unlocked | 0 | As designed | Wrong under ruling 1: 1, a login |
| First write after a switch back, key held | 1 | As designed | Right. Under ruling 1 the login read supplies the key, so still 1 |
| First write after a lapse or a reload | 2 from one tap | As designed | Right as designed. Under ruling 4: a login (1), then the write (1), in two taps |
| Two tabs on two accounts | 1 each | Per-account records | Right |
| Remove one of several | 0 | 0, or 1 when the person takes `beforeLeaving`'s offered read | Right, with that option |
| Delete account, one of several | 1 | One close that reads the value | Right |
| Lock | 0 | 0 | Right |

**What rulings 1 and 4 do to the counts** (MODEL, `review33-rulings.test.ts`, not committed). I ran this sequence: A, then B, then A, then B in one tab, with a publish in each, then 40 minutes idle and a publish. It costs 8 prompts as designed and 10 under rulings 1 and 3, because each switch back is a login.

- Under ruling 4 the idle publish stays at 2 prompts if the inactivity limit is 30 minutes, but it takes two taps. A shorter limit adds a login each time it passes.
- Under ruling 3, if a platform's discovery read carries no PRF, the cost rises further:
  - every login to an account not held goes to recovery (L7);
  - every first write after a login to a held account costs 2 from one tap.
- Ruling 1 leaves one question open: does the switch end the left account's record for every tab, as Lock does, or only drop this tab's flag and key?
  - If it ends the record, a second tab on that account pays a read on its next write.
  - If it only drops this tab's flag and key, the second tab pays nothing.
  - Lock reloads today. A switch in the page does not, which is why M2's change asks for a reload.

## Passkey names and the Signal API (ruling 2)

**Today.** A passkey's `user.name` and `displayName` are set once at `create()` to "manifest.page · 23 Nov 2026, 10:28" (`passkey.ts:371-381`, `credentials.ts:153`, `passkey-name.ts`). They are never changed.

**Renaming a passkey that exists.** WebAuthn has one call for this, `PublicKeyCredential.signalCurrentUserDetails({ rpId, userId, name, displayName })`.

- Support:
  - Chrome and Edge 132 and later, on desktop and Android.
  - Safari 26 on macOS and iOS.
  - Firefox has none.
  - Sources: Chrome's Signal API guide and caniuse. Chrome's guide still calls Safari "supportive but not yet implemented" beside a Safari 26 badge.
- Whether Google Password Manager shows a new name is unresolved. The same Chrome guide says it can reflect the signal and, elsewhere, that it "does not reflect that change". Test it on the device run.
- On Apple's 26 releases, one vendor post (Corbado) reports that the call updates the name and touches only that user id. REPORTED.
- The call names a user id, not a credential id. Each Studio passkey has its own user handle: the founding one is time-coded, and one added later is 16 random bytes. So one call renames one passkey.
- Studio stores the founding handle (`LocalPublisher.userHandle`). It learns any handle from an assertion's `userHandle`.

**Where a name goes.**

- The provider stores the name and syncs it to every device of that provider account.
- It shows in the system picker at every login, which ruling 3 makes the only way in. It also shows in the password manager, in shared password groups and in exports.
- An assertion does not return it to the page.
- So a name is shown to anyone who can tap "log in" on the device, which ruling 2 accepts once a login is prompted.

**Risks.**

- A name made from a publication title, a draft or anything in a file puts that text into the provider's cloud. That goes against "payloads stay on the device".
- A file could choose the name of the person's passkey. Under H1, if Studio renames on every login, a captured passkey takes the phantom's name.
- Any same-origin script that holds a user handle can rename a passkey silently. I did not check whether the call needs user activation. Chrome's guide does not say it does.

**Recommendation.**

- A short label the person types in Studio, set at `create()`.
- For a passkey that exists, set the label through `signalCurrentUserDetails`, only after a read of that passkey whose signature verified in the account it names.
- Never use text from a file, a title or a value.
- Detect the call, and keep the minute name where it is missing.

**A related report, unverified, that bears on today's Delete account.** On iOS and macOS 26, `signalUnknownCredential` and `signalAllAcceptedCredentials` are reported to delete passkeys of other accounts on the same RP id. The report says this happens when those accounts are stored as combined password and passkey entries. Sources: Corbado, WebKit bugs 302624 and 322267. Deleted items are said to stay in the Passwords app's Deleted section for 30 days. Delete account and retirement call `signalUnknownCredential` today. Studio's entries hold a passkey alone, so the reported condition may not apply. Put it on the device run, with two accounts held.

## The model

**Mutations** (MODEL, `accounts-model.ts` changed one line at a time, the 28 tests run, the file restored each time).

| Mutation | Tests | Kind |
| --- | --- | --- |
| m1: S1 removed from the longer-history read only | 1 fails | Caught |
| m2: tap check ignores the account's removal | all pass | Equivalent: `remove()` deletes that account's session first |
| m3: commit ignores the account's removal | all pass | Equivalent, for the same reason |
| m4: prepare ignores `ahead` | 2 fail | Caught |
| m5: prepare ignores whether the key is active | 1 fails | Caught |
| m6: another publisher's value does not set `ahead` | 2 fail | Caught |
| m7: removal keeps this tab's unlock flag | all pass | Equivalent: project ids are never reused |
| m8: removal sweeps no per-passkey record | 1 fails | Caught |
| m9: retirement leaves the retired key's session | all pass | Missing test: under m9, a write armed before a retirement and tapped after it commits on the model (`review33-m9.test.ts`). I did not check the real code |
| m10: Lock ends no session | all pass | Missing test: 33.2's "Lock ends every session in the browser" is not pinned |
| m11: a backup of a held account adds a second account | all pass | Missing test: under S1 it becomes a refusal instead of a merge, and no test restores a held account's own backup |
| m12: an ambiguous passkey picks the first account | 1 fails | Caught |
| m13: Delete account does not signal retired keys | all pass | Missing test |

**Reachability** (MODEL; 400 seeds, 80 steps each, every invariant collected at every step).

- DESIGN reaches none.
- As built reaches `mixed-request`, `shared-key`, `unlock-not-earned` and `unlocked-by-inactive-key`.
- Taking one rule away reaches only these:
  - `keyBy: 'account'`: `overwrote-another-account` and `wrong-key`;
  - `unlockBy: 'publisher'`: `unlock-not-earned`;
  - `queue: 'browser'`: `mixed-request`;
  - S1 off: `overwrote-another-account` and `shared-key`;
  - `resolveHeldFirst` off: `unlocked-by-inactive-key`.
- `session: 'browser'` and `removeOne` off reach no invariant. Their tests check prompt counts and behaviour only.
- No variant reaches `cross-account` or `sent-after-removal`. 33.7 cites `cross-account` as one of the holds, so that appeal is vacuous.

**What the model cannot say.**

- It has no public keys and no credential ids, so M1 cannot be written in it.
- Its bridge is the one line the bridge test asserts, with no `perform` and no operation without a project. So M2 and L1 cannot be written in it.
- The walk taps only when the tab still shows the armed account (`accounts-model.test.ts:477`), so a switch during a ceremony never runs.
- `unlock()` skips the resolution rule. 33.3 marks this as argued, and under ruling 3 the model's gate should be `signIn` alone.
- The model reaches H1 and flags nothing, because no invariant names it (`review33-probe.test.ts`).

## What I ran

- I cloned main into my scratchpad at `cd55f7fc` and ran `bun install --frozen-lockfile`.
- `bun test test/v2/accounts-model.test.ts` in `packages/core` passed 28 of 28.
- `packages/core/test/v2/review33-phone.test.ts`: H1 on a passkey added after its publisher's founding, run with the passkey empty and with it holding A's value. Not committed.
- `packages/core/test/v2/review33-probe.test.ts`: the empty-passkey write, the run on a founding passkey that the protocol cannot reach, and the reachability print over 10 variants. Not committed.
- `packages/core/test/v2/review33-m9.test.ts`: a write armed before a retirement. It answers `read-needed` as designed and `committed` under m9. Not committed.
- `packages/core/test/v2/review33-rulings.test.ts`: the prompt counts under rulings 1 and 3. Not committed.
- `packages/protocol/test/review33-spoof.test.ts`: a key history that verifies with another passkey's credential id. Not committed.
- The 13 mutations of `accounts-model.ts` above, each restored with `git checkout` in the clone.
- I searched the web for Signal API support and Apple's behaviour (sources below).

## Not checked

- No browser, no device, no provider and no journey. I did not run the whole `bun run test` or `bun run check`.
- I did not build a real backup file for H1. `commitImport`'s acceptance of an epoch-0-only version 2 file is read (`import.ts:180`), not run.
- I did not trace a file that reuses a founding passkey's publisher id under another `createdAt`. That file reaches the diverged-history choice and its "Keep these" (build review 32, L3).
- I did not re-check whether a restored file's unsigned heads can be listed or signed after a login. That is backup trust as it stands on main, and section 33 does not change it.
- I read `DeleteAccountDialog.svelte` from line 83 to 212 and `leaving.ts`. I did not read `Home.svelte`, `RemoveDialog.svelte`, `PasskeyChoice.svelte` or `PasskeysDialog.svelte` in full.
- I did not check `listProjects` order for M1's base line.
- I did not check whether `signalCurrentUserDetails` needs user activation, or what Google Password Manager shows after it.
- I did not read design review 32c beyond its head and D1 to D3.

## Sources

- [Chrome: Keep passkeys consistent with credentials on your server with the Signal API](https://developer.chrome.com/docs/identity/webauthn-signal-api)
- [caniuse: PublicKeyCredential.signalCurrentUserDetails()](https://caniuse.com/mdn-api_publickeycredential_signalcurrentuserdetails_static)
- [MDN: PublicKeyCredential.signalCurrentUserDetails()](https://developer.mozilla.org/docs/Web/API/PublicKeyCredential/signalCurrentUserDetails_static)
- [web-platform-dx developer-signals issue 381](https://github.com/web-platform-dx/developer-signals/issues/381)
- [Corbado: Signal API iOS passkey deletion bug](https://www.corbado.com/blog/signal-api-ios-passkey-deletion-bug) (REPORTED)
- [WebKit bug 298951](https://bugs.webkit.org/show_bug.cgi?id=298951)
