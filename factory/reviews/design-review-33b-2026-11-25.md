# Design review 33b: the revision of section 33, checked against review 33 (2026-11-25)

Reviewer: a non-author agent, model `claude-opus-5-5`, run as an independent adversarial review. I wrote none of section 33, its model, its tests, review 33 or the revision.

Under review: `factory/protocol-v2/DESIGN.md` section 33 at `b1ce7d33` (the revision is `151f2f5b` and `b1ce7d33`), its model `packages/core/test/v2/accounts-model.ts` and `accounts-model.test.ts`, against design review 33 (`factory/reviews/design-review-33-2026-11-25.md`) and the owner's rulings of 2026-11-25 in `factory/trail.md`. I read the code each claim below rests on, at `b1ce7d33`.

Evidence classes. **RAN** means I ran it in a scratch clone at `b1ce7d33` (Bun, software keys). **MODEL** means I ran it on the designer's model, which has no keys, no cryptography and no device. **READ** means read from the named file. **REASONED** means argued from the code and not run. No finding here comes from a browser, a device, a provider or a journey.

## Verdict

**Ready to build after named fixes.** Every finding of review 33 is closed, or kept as a limit the text now states. H1 and M1 are closed. I found no sequence, run or reasoned, in which a file decides which account a login opens, or a file's key counts for a passkey this browser holds. The revision's new pieces add seven low findings and five notes. None is above low, and none touches unit 1.

Fix in section 33 before the unit named:

- **Unit 4:** N1 (step 4's missing condition), N5 (an inactivity lock writes no last Lock), N6 (the waiting backup's silent drop), N7 (migration of a staging browser with two publishers), and the naming notes in I3.
- **Unit 5:** N3 (`project.delete` over the bridge) and N4 (the bridge's approval and its passkey label).
- **Units 4 and 6:** N2 (a Lock that reaches a tab during its prompt).

## Review 33's findings, now

| Finding | Now | Evidence |
| --- | --- | --- |
| H1 | **Closed** | A gate that holds an account offers no Restore (DESIGN.md:4718, 4765). A file founded on a passkey added later never counts, because that passkey's handle is 16 bytes and cannot name a founding (READ). A passkey's own value outranks a file (4732). Delete account asks only about passkeys made here (4844). MODEL and RAN, below |
| M1 | **Closed** | A login counts an account only when the assertion verifies under the key that account gives the credential id (4725). S1 compares credential ids (4867). RAN: both spoofs verify in the protocol, so both defences are needed. MODEL: each defence alone stops the file (test "M1", re-run) |
| M2 | **Closed** | Every lock reloads (4817), which empties the bridge's map. A `ceremonyId` missing from that map is refused before `perform` (`apps/web/src/bridge/bridge.ts:121-123`, READ). In-page, the ceremony keeps its project and is checked before the prompt (4821). One residue: the `approve` path (N4) |
| M3 | **Narrowed to a stated limit** | Remove is in the account menu and acts on the open account. The gate keeps "Remove everything from this browser" (4835). An account no login can open is removed only with everything (4842). With H1 closed, no planted account can be one of those, except one a bridge script added on main before the migration (N7) |
| L1 | Closed in the text | The bridge's service sees a one-project view, `bundle.export` included (4861). Unit 5's test names every operation that reads the store |
| L2 | Closed | `end(projectId)` with four callers named (4710). My grep finds exactly those four (`read.ts:156`, `RemoveDialog.svelte:88`, `DeleteAccountDialog.svelte:163`, `Home.svelte:690`) |
| L3 | Closed | The queue's seal, clear and flush take the account (4838). A report is queued with its commit. MODEL: test "L3" and m30 |
| L4 | Closed | S1 runs in every commit that moves `selectedAuthorityHash`, and a founding stores its whole chain at once (4869-4870). My grep finds exactly three writers: `commitFoundedPublisher` (`adapters-browser/src/storage/studio.ts:227`), `commitAuthority` (`custody.ts:233`) and the import (`core/src/backup/import.ts:397`) |
| L5 | Narrowed: kept as a stated limit | 4874, with the line "Another account here uses this passkey. Use another browser profile for it." |
| L6 | Closed in the text | The rule runs before the read writes anything (4722). Step 0's value arm opens a value and writes nothing |
| L7 | Closed in the text | 33.12's row is corrected for an account not held (4946). It has no model test, as the revision says |
| L8 | Closed | 4862 |
| L9 | Closed; one check unpinned | A stored time per account, its check points and a reload (4825-4829). The check before a ceremony's prompt has no test (mutation n16) |

### H1, the sequence against the revised text

Review 33's sequence was: A is held; another device adds X to A; a file founds a phantom on X; the person logs in with X.

1. On A's locked gate there is no Restore. MODEL (ported probe, both X empty and X holding A's value): the restore answers `not-offered`, the login is refused when X holds nothing and opens A when X holds A's value, and nothing is signalled. `FIRST` still reproduces review 33's harms (`signalled-foreign`, plus `wrote-foreign-passkey` when X was empty).
2. On a gate that holds nothing, the file waits. Step 0 asks a founding key for a handle that names the file's founding. X's handle is 16 random bytes (`packages/core/src/credentials.ts:141`), and `decodeUserHandle` refuses every length but 32 (`packages/protocol/src/recover.ts:180`). So the file never counts for X. With X holding A's value, A is added from the value and the file is dropped. With X empty, the login is refused, and a later login with A's founding key adds A (MODEL, probe "every arrival order").
3. **A file cannot borrow X's real key.** A key added after the founding needs a key-accept proof. That proof signs the authority body's hash (`packages/protocol/src/authority.ts:169`), which commits to the publisher id and record. So X's proof from A's history cannot be replayed into another publisher (READ).
4. **A file on a founding key is that publisher.** The publisher id is the digest of the founding key alone (`packages/protocol/src/records.ts:200`). A file on A's founding key with another `createdAt` shares A's id, fails the handle check, and reaches the import's diverged-history conflict ("The backup and this browser changed the passkeys in different ways", `import.ts:401-408`). That is backup trust as on main (READ).
5. Core's add path has given every added passkey a 16-byte handle since it was written in `dfd923c0` (2026-11-21), and Studio's "Add a passkey" goes through it. The gate's founding is the one caller of `armIdentity` (`Gate.svelte:111`), with the handle's time and `createdAt` from one `now` (`passkey.ts:394-396`) (READ, `git log -S`). I did not check what handle the version 1 "publication passkeys" of `541497e0` got. They are staging passkeys of the older format.

### M1, the protocol facts it rests on

- **The founding spoof** (review 33's `review33-spoof.test.ts`, re-run): a founding descriptor carrying another passkey's credential id verifies, with the same credential id and another key id. RAN.
- **The later-epoch spoof**, which 33.14 marks "argued, not run" (`review33b-spoof-later.test.ts`, new): epoch 1 adds an attacker key labelled with a victim's credential id, with the attacker's own key-accept proof, and `verifyAuthorityChain` accepts it. The proof's `credentialId` field is not under the signature, so the attacker sets it to the label. RAN, 1 pass. 33.14 can mark it run. It is unit 1's first test as planned.

## The author's claims, tested

| Claim | Holds | Evidence |
| --- | --- | --- |
| Restore is offered only on a gate holding no account; the file waits at most 30 minutes | Yes | 4718, 4765; model `gateOffers`, m33 and m34 caught (re-run). The 30-minute drop says nothing (N6). A second tab can add an account while the file waits; the file then merges at the first page's login, which reaches no further than main's immediate restore (MODEL probe) |
| An account counts only when the signature verifies under its key, plus, for a founding key, a user handle or a value naming it | Yes | 4724-4728. `verifyUnlock` finds the key by credential id and then verifies the signature under it (`apps/web/src/studio/gate.ts:94-104`). m14, m15 and my n2, n5, n6 are caught. The value arm is never exercised by the model (n3) |
| Passkeys added later have random 16-byte handles | Yes, on core's add path | `credentials.ts:141`, since `dfd923c0`. The version 1 publication passkeys are not checked (H1, point 5) |
| Delete account signals only passkeys this browser made for that account | Yes, for Delete account | 4844; m18 caught. A retirement is said to follow the same rule (4849), and no test pins it (n15 survives) |
| Logins match on credential id and a verified signature | Yes | As above |
| Every lock reloads the page; the bridge checks a ceremony's account before its prompt | Yes, for ceremonies | `bridge.ts:121-123`; m22 and m23 caught. Not for the `approve` path (N4). Not while another tab's prompt is open (N2) |
| Remove acts on the open account; the gate keeps "Remove everything" | Yes, on Studio's screens | 4835; m29 caught. `project.delete` over the bridge is a second removal that skips 33.7 (N3) |
| Passkeys are named from the publication name typed on the first screen, and renamed with `signalCurrentUserDetails` only after a typed rename | Yes, on Studio's screens | 4792, 4799. The bridge's `publisher.addCredential` is a third source of names (N4). No path sends the name to a server, report, link or log (below) |

## New findings, most severe first

All seven are low. Each is a sentence or a rule the build would otherwise settle by accident.

### N1. Low. MODEL and READ. Step 4 adds a publisher not held without asking that its history name the passkey

- 33.3 step 4, second case: "Q is not held: Q is added beside the others, its whole chain in one transaction under S1" (4734). The held case has the condition ("names this passkey active"). This case does not.
- Today `signInRead`'s `readBy` verifies the sign-in against the active keys of the value's history, and throws `credential-mismatch` when the reader is not among them (`read.ts:231`, `:238`; `gate.ts:96`). So main refuses and adds nothing.
- The model adds Q, then `read` refuses it as `inactive`, and Q stays held with no login having opened it. Probe "step 4, a value of a publisher not held whose history does not name the passkey": `refused: 'inactive'`, Q held, `violations()` `[]`. That contradicts S4's "an account exists here only if a passkey counted for it" (4890). Mutation n13, which adds the condition, survives, so nothing pins either behaviour.
- It cannot be exploited: the value opens only under that passkey's own PRF key, so only a holder of the passkey wrote it.
- **Change.** Step 4's second case: "Q is added only when its history names this passkey active, as `signInRead` does today. Else refused." In the model, check before `add`, and add an invariant for a held account that no login opened.

### N2. Low. REASONED. A Lock that reaches another tab during its prompt reloads that tab before its outcome is shown

- 33.6: a tab that sees the account's new last Lock "drops its flag and key, saves its open draft and reloads into the gate" (4812). The text says nothing of a prompt open in that tab.
- **The sequence.**
  1. Tab 2 shows A, and its publish sheet is open. A sign-in on a phone, for example, keeps a sheet up for some time.
  2. In tab 1 the person locks A.
  3. Tab 2 gets the `storage` event and calls `location.replace('/')`.
  4. If the authenticator has already written the value, the commit never runs.
- **What the person sees.** Today the same Lock ends the session, and tab 2's commit is refused with "Not published, but the passkey was written." As designed, tab 2 shows the gate with no line.
- **What else goes.** The signature's usage report is never queued, because 33.7 queues it with the commit. A Delete account caught this way has signed its close, may have sent its account report, and keeps the account held.
- Also unsaid: "If the save fails, they stop" (4823) binds the tab that locks. For the other tabs the text gives no answer. The inactivity rule says "whatever the save answered" (4829).
- The model cannot express it: `lockTab` sends other tabs to the gate in the same step.
- **Change.** A tab with a ceremony in flight lets it end, since the ended session refuses its commit, shows the outcome, then reloads. Other tabs reload whatever their save answered, as the inactivity lock does.

### N3. Low. READ for the operation; REASONED for the rest. `project.delete` over Studio's bridge skips 33.7's removal

- `project.delete` is on the `studio` surface, with no passkey, no gesture and no availability guard (`packages/core/src/ops/project.ts:46-54`). `forget.ts:7` says it "is not registered yet". It is registered: `projectOperations` is in core's `DOMAINS` (`packages/core/src/ops/index.ts:15`), which the service flattens into its registry, and Studio's bridge lists every available operation on its surface (`apps/web/src/bridge/studio.ts`).
- As designed the bridge reaches the open account only, so a page script can delete that account. That runs core's `deleteProject` and nothing else:
  - no `beforeLeaving` check;
  - no `end(projectId)`;
  - no sweep of the per-credential keys, the made-here records, names and handles among them;
  - no clear of the account's queue, last activity or last Lock. The queue left behind is the model's `stray-queue`.
- On main the same call deletes the one account the same way. This is a base issue that several accounts widen.
- **Change.** Route the bridge's `project.delete` of the open project through `forgetAccount`, or take it off Studio's bridge. Name it in unit 5 and in the bridge's amendment row.

### N4. Low. READ. The bridge's approval runs before its account check, and `publisher.addCredential` names a passkey with the script's text

- **The approval.** A signer-policy operation sent without a `ceremonyId` (`publisher.addCredential`, `publisher.retireCredential`) goes through `approve` before `dispatch` (`bridge.ts:136-141`). Studio's `approve` is `window.confirm("Sign <operation> with your passkey?")` (`write.ts:148`).
  - So a script in A's page can raise that dialog for B's project id.
  - After a yes, the one-project view answers "missing" before any passkey prompt, because `addCredential` reads the project's publisher first (`credentials.ts:214`). REASONED.
  - 33.6's "The bridge checks before any prompt" covers ceremonies (4821), not this dialog.
- **The label.** `publisher.addCredential` takes `label: text(0, 160)` from the caller (`ops/credential.ts:11`). Core passes it to `create()` as `user.name` and stores it as `credentials[].label` (`credentials.ts:143`, `:243`).
  - 33.5 says every passkey Studio makes is named by the person (4790), and its add path asks for the name in a field (4794). The bridge's add is not mentioned.
  - Under R2 the names in the sheet are the one thing that tells accounts apart.
- **Change.** Run the scope check before `approve` as well as before `perform`. The bridge's add shows 33.5's name field, with the script's label at most as its starting text.

### N5. Low. MODEL. An inactivity lock writes no last Lock, so a tab that slept through it stays open after another tab logs in

- **The sequence** (probe "inactivity: a hidden tab that slept through the limit").
  1. t1 and t2 show A.
  2. 31 minutes pass. t1 is visible, and its timer sends it to the gate. t2 is hidden and checks nothing.
  3. The person signs in to A in t1, which moves A's last activity.
  4. t2 becomes visible. Its check finds a fresh last activity, and its flag still stands, so t2 stays in A.
- No one gains anything, since this device just logged into A. But the summary row "30 minutes with no input in an account sends every tab showing it to the gate" (4625) is not what happens, and t2's flag is older than the lock.
- **Change.** The first tab that finds the account idle writes its last Lock, so every tab compares its own login with it. A counter in place of a time also survives a clock set back, which would otherwise bounce every new login to the gate until the clock passes the last Lock.

### N6. Low. MODEL. A waiting backup is dropped at 30 minutes without a word

- The model's own test "a backup chosen on the gate waits for 30 minutes at most" signs in after 31 minutes and asserts `{ prompts: 1, project }`. The account opens, and nothing says the backup was not restored.
- The text says 30 minutes drop the file (4765), but not that the gate's line "Sign in to restore this backup." goes then. A person whose backup holds drafts the passkey does not hold loses them without being told.
- Also unpinned:
  - whether a refused login drops the file (mutation n4 survives);
  - what "Create a passkey" does with a waiting file (the model keeps it until the next lock).
- **Change.** At 30 minutes the line and Cancel go, and the gate says "The backup was not restored. Choose it again." State whether a refused login keeps the file, and that Create drops it.

### N7. Low. READ. Migration assumes one publisher per staging browser, which a bridge script can make false

- 33.11 says the first load "meets one project with one publisher" (4933).
- Home's Restore keeps that true. `RestoreDialog` refuses a file whose publishers do not include the open account's, with "This backup was made with another passkey. Nothing was changed." (`apps/web/src/studio/RestoreDialog.svelte:53-54`). So review 33's M1 base line, "Home's Restore can add such a project beside A", does not hold.
- The bridge does not keep it true. `project.import` is on the `studio` surface and takes `strategy: 'new'` from the caller (`packages/core/src/ops/project.ts:53`). Core then imports into a new project (`packages/core/src/backup/import.ts:498`), and the dialog's check never runs. So on main a page script can add another publisher's project, an M1 file included. The design's amendment row closes this for the new build ("`project.import` merges into that project and never adds one").
- So a staging browser can hold two publishers only if a script did this. This build would turn them into two accounts that S1 never checked, since S1 runs only at commits (4869). No passkey counted them either, against 4873's "every account here was made here or counted by a passkey".
- This affects staging only, per 33.11.
- **Change.** On the first load, check S1 across the held accounts, and on a clash keep the older and say so. Or state the case in 33.11 as a limit.

### Notes

- **I1. The handle comparison.** Compare the handle's first 8 bytes with `Date.parse(createdAt)` in milliseconds. `decodeUserHandle` also refuses a time before 2026-01-01 or more than a day ahead (`recover.ts:181-184`). That window belongs to recovery. Applied to a held account's login, it fails the handle arm for a founding passkey made on a clock more than a day fast. The value arm still opens that passkey when it holds a value, so the login refuses one that holds nothing, where today's Unlock opens it.
- **I2. One credential id under two keys in one chain.** `verifyAuthorityChain` checks credential ids for uniqueness per epoch only (`authority.ts:124`). So one chain can give one credential id two keys in different epochs. Only the publisher's own keys can make such a chain. Step 0's "the public key that account's selected chain gives this credential id" should say which one: the last epoch's that holds it.
- **I3. Name defaults.**
  - The add field holds "this browser's name for the passkey the tab logged in with" (4794). It has no value when that passkey was made elsewhere or before this build. Say what it holds then.
  - A creation whose save fails leaves a passkey at the provider under the typed name. If the name is recorded only at the commit, the retry takes the same name, so the sheet shows two passkeys with one name. A later sign-in with the orphan then founds an empty account by recovery. Record the name at the creation.
  - Today the founding name goes into `credentials[].label` (`gate.ts:141`), and an import merges a file's labels into the publisher's (`import.ts:392`). 33.1 moves names to localStorage. Unit 4 should name both paths, so no screen reads a name from `credentials[].label`.
- **I4. The model does not sweep made-here.** `remove` never deletes `madeHere`, so the sweep 33.7 lists is not modelled. It is harmless while project ids are never reused (probe).
- **I5. What the reload meets.** REASONED from the code; nothing here was run in a browser.
  - *Drafts.* Lock and a switch save first in the tab that locks. In other tabs a failed save has no stated answer (N2).
  - *The editor.* In-page state goes, as with today's Lock: undo history, the selection and an open publish dialog. The address becomes `/`, and after the login the account's own last draft opens (4823).
  - *Handed ceremonies.* The page's map goes, and a `ceremonyId` from before the reload is refused before `perform` (`bridge.ts:85`, `:121-123`).
  - *The service worker.* It holds no account data. A navigation is answered from the network, and from the stored page only when the network fails or is slow (`apps/web/src/sw/policy.ts:51`, `sw.ts:129`). The worker skips waiting and claims its clients (`sw.ts:106`, `:123`). So a reload loads the newest build. After a deploy, a Lock moves that account's tabs to the new build, and other accounts' tabs stay on the old one. When the new build upgrades the session database to version 2, an old tab closes its connection on `versionchange` (`apps/web/src/studio/session.ts:144`), and its next session call opens version 1 and fails. 33.11 should say what those old tabs show. Staging only today.
  - *Other tabs.* Only tabs that show the locked account reload. The cases are a prompt in flight (N2) and a tab asleep (N5).

## The model

- `accounts-model.test.ts`: 47 pass (RAN). `bun run test` in `packages/core` at `b1ce7d33`: 865 pass, 0 fail (RAN), as 33.13 says.
- **The author's 34 mutations**, re-run with the author's script `mutate33.ts` in my clone: 30 caught, and m2, m3, m7 and m32 survive, as 33.13's table says. The model file was restored (`git status` clean).
- **Sixteen mutations of mine** (`r33b-mutate.py`), each applied alone, the 47 tests run, and the file restored. 9 caught, 7 survived.

| Mutation | Result | Reading |
| --- | --- | --- |
| n1: step 0's value arm accepts any value | Caught (2) | Only through variants where a file commits at once. Under DESIGN alone a file reaches step 0 only at step 5, when the passkey holds no value, so the arm is inert for files |
| n2: the handle arm accepts any founding handle | Caught (2) | |
| n3: the value arm removed | **Survived** | Equivalent in the model: every founding handle matches, so 33.12's `userHandleIsTheOneCreated()` false case is never exercised. A model gap |
| n4: a login keeps the waiting file | **Survived** | The text does not say whether a refused login drops it (N6) |
| n5: no founding check for a waiting file | Caught (4) | |
| n6: no founding check for held accounts | Caught (4) | |
| n7: last activity moves every account | Caught (1) | |
| n8: the phantom invariant reads `foundedFor` instead of `madeFor` | Caught (6) | The invariant reads the world, as the revision says |
| n9: Lock ends no session in the other tabs | Caught (1) | |
| n10: a reload keeps the waiting file | **Survived** | Equivalent in practice: a reload empties page memory by construction |
| n11: the bridge check ignores a removed project | **Survived** | Equivalent in the model: `remove` clears other tabs' `shown` at once, so the window before a tab hears is not expressible for a ceremony |
| n12: Delete account flushes its queue after the removal | Caught (1) | |
| n13: step 4 asks that a new Q's history name the passkey | **Survived** | The rule is unstated (N1) |
| n14: S1 skipped when a login adds an account from a value | Caught (2) | |
| n15: a retirement asks about every passkey | **Survived** | Missing test for 4849 |
| n16: no inactivity check before a ceremony's commit | **Survived** | Missing test for 4828's "before every prompt" |

- **The phantom invariant.** `opened-by-foreign-passkey` holds up. Mutating its input (n8), the founding check for files (n5) or for held accounts (n6), and the handle rule (n2) are each caught. What it cannot see is a held account that no login opened (N1), because it reads only the tabs that show an account.
- **Ported probes.** I ported review 33's `review33-phone` and `review33-probe` H1 runs to the new API: `restore` takes a tab, a file names its founding key, and a passkey names the publisher it was made for. Unported, they answer `not-offered` or throw for API reasons, which says nothing about the design. The new suite covers `review33-m9` and `review33-rulings` directly (m9 caught; the prompt table).

## Passkey names: where the typed name can go

The text typed on the first screen has two lives.

- **As the publication's title.** It is in the signed publication record, so it is in every link of that publication once the person publishes it. That is the publication's content, published by the person's choice, as today.
- **As the passkey's name.** The rest of this section is about that copy.

Where the passkey's name can go:

- **Into links:** no. A key descriptor holds `keyId`, `credentialId` and `publicKey`, and a publisher record holds no label (`records.ts:9-17`) (READ).
- **Into usage reports:** no. A report carries the signing key's coordinates, the proof without its credential id, and expiry lines (`apps/web/src/usage/report.ts:54-60`) (READ).
- **Into logs or any other request:** no. The Worker logs nothing (30.2). I searched `apps/web/src` for `fetch(`, `sendBeacon`, `XMLHttpRequest`, `WebSocket` and `EventSource`. The only calls a page makes are the usage POST (`report.ts:140`) and the external-image fetch (`studio/treatments.ts:200`), which requests an address the writer typed, with `credentials: 'omit'` and no referrer. The rest are the service worker's own fetches of pages and assets. `packages/core/src` and `packages/adapters-browser/src` make no network call (READ).
- **To the provider:** yes, by design, as `user.name` and `displayName`. 33.15 question 1 puts that to the owner.
- **Into a backup file:** today, yes. The founding name goes into `credentials[].label` (`gate.ts:141`). 33.1 moves names to localStorage, so a backup made by this build would not carry them (I3). A backup is an explicit file in any case.
- **From a script:** the bridge's `publisher.addCredential` label becomes `user.name` (N4).

## The prompt table against the code

No row of 33.10 contradicts the code I read.

- "Sign in" arms a read with no allow list (`Gate.svelte:124`).
- After a login the gate mounts Studio in the same page (`write.ts:291-294`, `onEnter` then `enter`, with no navigation). So the login's key is held, and the first write after it is 1 prompt.
- Lock, Remove and Delete account already reload (`Home.svelte:690`, `RemoveDialog.svelte:92`, `DeleteAccountDialog.svelte:179`).
- The rows rest on the model and on two platform assumptions, `discoveryReadCarriesPrf()` and `userHandleIsTheOneCreated()`. The second is new in step 0, and the model cannot make it false (n3).

## What I ran

All in a scratch clone of `b1ce7d33`, with `bun install --frozen-lockfile`. Nothing here is committed except this file.

- `bun test test/v2/accounts-model.test.ts` in `packages/core`: 47 pass.
- `bun run test` in `packages/core`: 865 pass.
- `packages/protocol/test/review33-spoof.test.ts` (review 33's, copied) and `review33b-spoof-later.test.ts` (new): 2 pass.
- `packages/core/test/v2/review33b-probes.test.ts`: the ported H1 runs and the probes named above, 10 pass. They print the states quoted here.
- The author's `mutate33.ts`: 30 caught, 4 survived.
- My `r33b-mutate.py`: 16 mutations, 9 caught, 7 survived. The model file was restored and checked by comparison.
- `git log -S` over the user-handle code in `packages/core/src` and `apps/web/src`.

## Not checked

- No browser, no device, no provider and no journey. I did not run `bun run check`, the protocol suite as a whole, or `tsc`.
- I did not build a real backup for the empty-gate sequence. Step 0 is checked on the model and against `verifyUnlock` and `decodeUserHandle` as read.
- I did not run `importProject` on a file founded on a held founding key with another `createdAt`. The conflict it reaches is read (`import.ts:401-408`).
- I did not read `PasskeysDialog.svelte`, `RemoveDialog.svelte` or `DeleteAccountDialog.svelte` in full, or `Home.svelte` beyond Lock.
- I did not check whether `signalCurrentUserDetails` needs user activation, or what any provider shows after it. 33.12 lists both for the device run.
- I did not check the user handles of the version 1 publication passkeys (`541497e0`).
- I did not run a page through a deploy with tabs of two accounts open (I5).
