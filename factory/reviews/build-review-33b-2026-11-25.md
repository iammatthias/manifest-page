# Build review 33b: several accounts in one browser, units 6 and 7 (2026-11-25)

Reviewer: a non-author agent, model `claude-opus-5-5`, run as an independent adversarial review. I wrote none of section 33, none of the commits under review and none of their journeys. This is not the Codex review that AGENTS.md requires for storage, the session boundary, the login rule and the bridge (33.14 unit 8), and it does not close that gate.

Under review: `git diff 33a85b0e aba14f0a`, the commits 1bdba9c8 to aba14f0a (units 6 and 7: the screens and the journeys). Read: `factory/protocol-v2/DESIGN.md` section 33 in full, with 33.5, 33.6, 33.15 and 33.16 as the build left them; `factory/reviews/build-review-33-2026-11-25.md`; the attack lists of design reviews 33 and 33b; the owner rulings in the last rows of `factory/trail.md`. I read the code, not the author's summary.

Evidence classes. **RAN** means I ran it in a scratch clone at aba14f0a: a journey on Chromium headless shell 1243 with the virtual authenticator, the synthetic PRF and the synthetic large blob, against `wrangler dev` on port 8979 (`CDP_PORT_OFFSET=1427`). That is virtual-authenticator evidence, not a device, a provider, Safari or WebKit. **REASONED** means read from the code and not run. The probes named below are scratch files and are not committed. Nothing touched staging.

## Verdict

No critical or high finding. One medium with a failing run, F1: from a login until Studio is mounted, the tab has no check points. A tab on the first-publication naming screen is not locked by Lock in another tab or by 30 minutes idle, the bridge answers for the account, and a publication can be added to a locked account with no login. It breaks R1's "Lock locks the account in every tab" and R4 for that screen. It is a one-place fix.

Four lows. F2 and F3 ran, F4 and F5 are reasoned:

- **F2.** A gate that loaded while the browser held nothing keeps offering "Restore a backup" after another tab adds an account. A file of that account's own publisher then waits there and merges at that account's next login in that tab. That is the sequence 33.4 gives as the reason Restore leaves a gate that holds accounts.
- **F3.** Step 4's refused login for a held publisher's longer history ends that account's session in every tab, and keeps the refused passkey's verdict, capacity and large-blob records. 33.16 names the pin, the verdict and this tab's session only. The account's own state is untouched.
- **F4.** N2's hold is keyed to any service call in flight, not to a ceremony, and is measured once.
- **F5.** The account note is rewritten whole by each tab, so a Lock can be lost to another tab's activity write.

The notes after them are limits, copy and dead code.

On the questions asked: I found no in-page holder that carries one publisher's state into another across a switch (attack 1), beyond F1's window. The step 4 write-before-decide path cannot reopen R4-2, H1 or M1, because everything it writes needs the passkey to be active in a verified history of that publisher, which only that publisher's own keys can approve (attack 2). The waiting backup's window holds (attack 3). The 17 prompt rows the journeys measure match 33.10 and 33.16, and the recovery variance is by key, not a regression. The committed prompt table is stale and carries none of them (attack 7). The publisher's name reaches no server, report, link, log or reader (attack 8). It does travel in backup files (Note 4).

## Findings, most severe first

### F1. Medium. RAN. The check points start only once Studio is mounted, so the naming screen is never locked, and the bridge answers there

`enter()` sets `author` at once, then awaits `hasNamedPublication`, the naming screen (`nameFirst`, which waits for the person), `landsOnWriting`, `openDraft` and the Home import. Only after `mount(Studio)` does it install `watchAccount` (`apps/web/src/studio/write.ts:270`, `:279`, `:290`). Until then:

- nothing listens for `storage`, input, `visibilitychange` or the minute timer, so neither a Lock elsewhere nor 30 minutes idle reaches the tab;
- `guardPrompts` holds no check (`apps/web/src/studio/passkey.ts:72-85`), so a prompt is not refused with "Locked.";
- the bridge's gate lets every call through, because `watch?.check() !== false` is true while `watch` is null (`write.ts:138-141`).

The naming screen is where every new account lands (Create a passkey, on an empty gate or beside other accounts), and where any login lands for an account with no named publication. A person can make a passkey and leave before naming the publication.

**Sequence, idle.** Probe `r33b-naming.ts`, part 1:

1. Create account A. The tab is on "Name your publication", logged into A.
2. Move the page clock 31 minutes, then send a trusted key press.
3. Printed: `naming screen still shown = true; project.list ok = true`. Under 33.6 the input finds A idle and sends the tab to the gate, and a bridge call answers locked.

**Sequence, Lock in another tab.** Probe `r33b-naming.ts`, part 2:

1. Tab 1 creates A and stays on the naming screen.
2. Tab 2 signs in to A, names the first publication "Field Notes", and Locks from home. A's note goes from `"locks":0` to `"locks":1`.
3. Tab 1 gets a trusted key press. Printed: `naming screen still shown = true, logged in = <A>; publication.list ok = true ["Field Notes"]`. The bridge in tab 1 lists A's publications after A was locked.
4. Tab 1 names a publication "Planted After Lock". Studio mounts, the new watch finds A locked at the next input, and the tab goes to the gate.
5. Tab 2 signs in to A again. Printed: `A's publications after the next login: ["Planted After Lock","Field Notes"]`. A publication was added to a locked account with no login.

**Who meets it.** Anyone who reaches a Studio tab left on the naming screen, and any script confined to `window.manifest` in that tab, for as long as the screen stays up. The account's data is not drawn on that screen, so a person sees nothing of it there. The bridge is part of what the gate gates (`gate.ts`, first paragraph), and through it a script can read, export and prepare for the account. A ceremony's prompt still needs the person's tap on the review. A reload ends the window, since `gateFor` checks the account first.

The same gap covers the shorter awaits of every login (a fraction of a second), and the `stop('Drafts could not be opened. Reload Studio.')` path, which leaves `author` set and no watch, so the bridge stays open behind the error.

**What would close it.** Start `watchAccount` first in `enter()`, before any await, with a `save` that does nothing until Studio is mounted. Then make the bridge's gate fail closed when `watch` is null: `author !== null && watch !== null && watch.check()`. A journey that holds a tab on the naming screen through a Lock in another tab, and through 31 minutes, pins it.

### F2. Low. RAN. A gate that loaded empty keeps "Restore a backup" after another tab adds an account, and the file merges into that account at its next login there

The gate's state is computed once, when the page loads (`gateFor`, `apps/web/src/studio/gate.ts`; `Gate.svelte:50`). Nothing refreshes it when another tab adds an account. While it says `new`, the gate shows "Restore a backup" (`Gate.svelte:333-334`), and `chosen` keeps any file with a publisher waiting (`RestoreDialog.svelte:65`, `Gate.svelte:78-82`) without asking whether the browser now holds an account. At the next login, step 5 is skipped because the publisher is held (`login.ts:93`), so the passkey opens the account by step 1, and `settleWaiting` merges the file into it because it is that account's (`signin.ts:322-330`).

33.4 ("Why not on a gate that holds accounts") gives this as the reason Restore is only on an empty gate: a person holding the device chooses a file of a held account's own publisher, with content of their choosing, at no prompt, and the owner's next login merges it. A file of a publisher's own epoch 0 can be rebuilt by anyone from one of its links, since epoch 0 carries no approval.

**Sequence, A's own export.** Probe `r33b-stale-gate.ts`:

1. Tab 1 loads Studio while the browser holds nothing: the empty gate.
2. Tab 2 creates A, writes a draft "From the file", exports A, deletes the draft, and Locks.
3. Tab 1, not reloaded, still shows `{"kind":"new","restore":true}`. A's file is chosen there and waits: "Sign in to restore this backup."
4. Tab 1 signs in with A's passkey. Printed: `page=home; home says "Restored."; drafts: ["From the file"]`. The draft A had deleted is back.

**Sequence, a file built from A's public parts.** Probe `r33b-stale-planted.ts`, the same steps with another file. It is built in an in-memory store with `foundPublisher` from A's founding key, credential id and `createdAt` (read through tab 2's bridge here; every link of A carries the same publisher record and key history), a made-up user handle, and one draft "Planted draft".

- Printed: `rebuilt publisher id matches A's: true`, then after tab 1's login: `home says "Restored."; drafts: ["From the file","Planted draft"]`.
- So content no one in A chose merged into A at A's own login. That a real link yields these exact values is REASONED from 33.8 and the record shapes, not run from a link.

**Why low.** The waiting line names a backup, the file waits 30 minutes at most, and the same file on a gate that truly holds nothing reaches the same account the same way, which 33.4 accepts. The phantom of H1 stays closed here, since step 0's founding-handle check does not depend on which gate the file was chosen on. What it reopens is the one case 33.4 removed by hiding Restore, in tabs that loaded before an account existed.

**What would close it.** In `chosen`, and again in `signIn` before it passes `chosen`, ask `accountsIn(store)` and drop the waiting file when any account is held. Better, have the gate listen on the store's channel and recompute `gate.kind`, which also fixes the stale lines that `refusedLine` picks for a `new` gate.

### F3. Low. RAN. Step 4's refused login for a held publisher writes more than 33.16 says

33.16 says of step 4 for a held publisher's longer history: "Its pin and verdict are kept and its session completed; when the merge leaves it inactive, the session ends and the login is refused." The code does that (`signin.ts:246`, `:148-158`). What 33.16 does not say:

- **Every tab's session of that account ends.** `completeRead` replaces the account's one session record, and `sessions().end(projectId)` then removes it (`signin.ts:156`). So a refused login on one tab's gate takes the read of every tab that is logged into that account and working, and each one's next publish reads first.
- **More per-credential records stay.** Besides the pin and the verdict, `merge` keeps the passkey's capacity and large-blob support, and its last value when core takes the bytes (`read.ts:155-157`). They are swept at the next removal of any account, since no account names the passkey. The probe observed the verdict, the capacity and the large-blob support. The pin key (`manifest:pin:`) was outside its filter, so the pin is REASONED from `keep` (`read.ts:93-95`) and 33.16.

**Sequence.** Probe `r33b-fork.ts`:

1. Browser W holds A and adds Y there, so A in W is epoch 0 and one epoch naming Y. Tab 1 in W stays logged into A, with its session.
2. Browser W2 takes A from its value, then adds X, then X2. X2's value holds epoch 0, X and X2.
3. X2, holding that value, reaches W. A second tab in W signs in with it.
4. Printed: `the X2 login: page=gate alert="This passkey cannot sign in here. Use another of your passkeys." prompts=get+read`. Then: W's session records before `{"<A>":{...}}`, after `{}`; X2's keys after `blob-capacity.<X2>`, `large-blob.<X2>`; the login tab's verdicts `{"<X2>":{"verdict":"vouched","write":true,"replace":"offer",...}}`; A's identity row `{"passkey":"stale","unread":null}` before and after.

So the account's own state holds. I had expected the merge's refusal to leave A's copy `ahead`. It does not: core settles nothing when the session's passkey is not active in the held history (`own`, `packages/core/src/v2/merge-value.ts:226`, `:203`). The cost is the other tabs' session, and records for a passkey that opened nothing.

**Does it reopen R4-2, H1 or M1?** No (REASONED). Step 4 reaches the merge only when the value opened under this read's PRF key, its whole chain verifies from epoch 0 with every later epoch's approvals and key-accept proofs (`login.ts:57-58`), and the assertion verifies under the key that chain gives this credential id in its last epoch (`login.ts:86`). So the passkey is one the publisher's own keys approved, on some branch of its history. A file cannot reach it (H1), a spoofed credential id fails the signature (M1), and a value the key did not seal fails `openValue` (R4-2). What is left is a passkey of the person's own forked branch, or one in a history that clashes under S1.

**What would close it.** Decide before the session is replaced: core could answer whether the value's history would be taken (`openValue` with `held` set, which needs no session) before `completeRead` runs. At least, say in 33.16 that a refused step 4 ends the account's session in every tab.

### F4. Low. REASONED. N2's hold is measured once, from a count of every service call, and the page stays live while it holds

`leave()` decides whether to wait 4 seconds by reading `workState().held > 0` once (`apps/web/src/studio/watch.ts:48-51`). `held` counts every passkey prompt and every `Author.call` (`apps/web/src/studio/author.ts:25`, `:32`), so any listing or autosave in flight at that moment gives an account that locked elsewhere, or went idle, 4 seconds more on screen with nothing to show. During `settled()` and the 4 seconds the page is live. The check refuses prompts and bridge calls, but "Back up" and "Remove from this browser" make no prompt.

A script's ceremony caught by a Lock ends differently from Studio's own. Its commit goes through the bridge's gate, which answers "Studio is locked. Unlock it with its passkey in this browser." (`write.ts:141`) after its prompt may have written the passkey. The review dialog has closed, so the person sees no outcome line. Core would have refused that commit too (the Lock ended the session, and the idle limit is the read's away limit), so the end state matches N2. The message the script gets says nothing of the write and still says "Unlock".

**What would close it.** Hold only for a prompt or a ceremony's commit (a count of its own in `passkey.ts`), and disable the account menu once leaving starts.

### F5. Low. REASONED. The account note is read, changed and written whole, so a Lock can be lost to another tab's activity write

`noteActive`, `raiseLock`, `nameAccount` and `markLogin` each read `manifest.studio.account.<id>`, then write the whole JSON back (`apps/web/src/studio/accounts.ts:42-51`, `:66-76`). That much is read from the code. Nothing makes the read and the write one step across tabs. *Assumed, not checked here:* tabs run in different processes, and one tab's localStorage write reaches another tab's copy a moment later. Then a tab that writes its once-a-minute activity, or a login, just as another tab's Lock raises `locks` can write the old count back. Tabs that check after that see no rise and stay open. The tab that wrote it still gets the `storage` event and leaves.

It needs input in one tab within that moment of a Lock in another, so it is rare. Keeping the count in its own key, written only by `raiseLock`, would make the Lock a write nothing else touches.

## Notes

1. **The untracked login (attack 5).** `markLogin` marks a login `untracked` only when its own note did not stick (`accounts.ts:74`), and `checkAccount` then answers `open` for good (`:100`). In practice that needs localStorage refused while IndexedDB works, or a full localStorage. Where both are refused, Studio stops at its storage line. In Safari's private browsing, localStorage works and is cleared with the window, so I expect the note to be kept and the limit not to be met there. That is REASONED: no WebKit or device ran here. The limit is avoidable: an untracked tab could still count its own idle time in memory. One more edge, REASONED: with localStorage full and the note older than 30 minutes, the login's write fails, the old note stays, and every login of that account is sent back to the gate at its first check.
2. **A login in flight when the 30 minutes end.** If the wait's timer fires between the assertion and `fromBackup`, `fromBackup` returns at `if (!waiting) return;` with `running` still `'sign-in'` (`Gate.svelte:137`). The gate's buttons stay disabled until a reload, and `found.keep()` has already kept the pin and verdict. The window is the login's own processing, well under a second.
3. **A drafts-only backup on the empty gate is restored at once.** Only files with a publisher wait (`RestoreDialog.svelte:65`). A file with drafts only commits a project with no publisher, and the next account added here, by Create or by Sign in, adopts its drafts (`signin.ts:133`). 33.4 says a restore on the gate "adds nothing by itself". This is main's behaviour for one account, and 33.16 does not list it.
4. **The publisher's name is in backup files (attack 8).** The name typed at creation goes into `LocalPublisher.credentials[].label` (`signin.ts:177`), and so does the name an add takes (`credentials.ts:493`, through core). A backup carries that label (`packages/core/src/backup/parse.ts:42`). No screen reads it (`rg '\.label'` in `apps/web/src/studio`), and no link, report or log carries it. The key descriptor has no label (`packages/protocol/src/records.ts:9`), and a usage report carries the key, the proof and expiry lines only. 33.5 says the name "is kept in this browser's localStorage and given to the passkey's provider". A backup file the person shares now carries their publisher name. A script in the open account reads it through `publisher.read`, as it can read the rest of that account.
5. **What came with the last read is not keyed by account.** 33.1 says `PASSKEY_VALUE` and `PASSKEY_VALUE_SHOWN` name their account. As built, every login writes `PASSKEY_VALUE` again, so it is always the open account's. `PASSKEY_VALUE_SHOWN` is compared by string, so two accounts whose news reads alike would show it once between them. Cosmetic.
6. **Copy.** The bridge's locked answer still says "Unlock it with its passkey in this browser." and "Unlock Studio, then try again." (`write.ts:141`), where Studio now says "Sign in". The refusal in `addBackup` uses the empty gate's line "This passkey cannot sign in here. Restore a backup." while a backup is already waiting (`signin.ts:308`).
7. **Dead code.** `restoredInto`'s `restored = true; gate = { kind: 'locked' }` (`Gate.svelte:258-259`) can no longer run: on the gate, every file with a publisher goes to `onChosen`, and a drafts-only file returns before it.
8. **One unreadable account stops every login.** `heldAccounts` throws `storage` when any held account's publisher record does not load (`signin.ts:70`), so no passkey can sign in to any account until it is removed. I know of no writer that leaves that state.

## The named attacks

1. **The switch without a reload. Holds, but for F1. RAN and REASONED.**
   - What a switch empties by hand: `watch.stop()` unguards prompts, `author = null` closes the bridge, `lockAccount` ends the session (which drops the key) and raises the count, and `unmount` takes Home with its armed buttons and timers. Each ceremony the bridge handed out is stamped with the login and void under the next. RAN: `accounts-bridge` passed in my clone, including "a ceremony A was handed, committed after a switch to B, is refused with no prompt" and the same back in A.
   - Holders I traced and found keyed so they cannot cross:
     - `held.ts` slots are keyed by kind and publication id or credential id, and S1 makes a credential one account's. Publication ids are drawn at random.
     - `shown.ts` is keyed by ceremony id and cleaned by its component.
     - The author services take the project per call. The bridge's view reads `author?.projectId` at each call, so an operation started in A and finished after the login to B fails closed on A's id.
     - `session.ts` keys are dropped by `end` and cleared by `completeRead`.
     - The usage queue is per account, and `report()` checks the stored head against the proof's commitment (`usage.ts:91`), so even a report sent under the wrong account would send nothing.
     - The open draft cannot be open at a switch: "Switch account" is only in home's menu.
     - The excerpt and published-draft caches are keyed by draft id and revision.
   - Survivors that are inert:
     - `write.ts`'s `signedByScript`. A switch between a script's prompt and its commit would need a tap during a modal review, and the commit is then refused by the gate, so `onMutation` never runs.
     - `credentials.ts`'s `made`, the creation keys. Each is spent by the add's own save, and a creation that never committed is never asked for, since no chain names it.
     - `refreshWhenIdle`'s uncleared timer (`Home.svelte:201`) can list an unmounted home again. It prepares ceremonies for an account no button holds.
   - The model still reloads (m22, m23), as 33.16 says. The journeys stand in for it, and I found nothing they miss but F1.
2. **Step 4's write before decide. Holds against R4-2, H1 and M1, RAN for the fork and REASONED for the rest.** No key stays: `end` drops it with the record. The pin, the verdict and the capacity records stay for a passkey that opened nothing, and every tab's session of the account ends (F3).
3. **The waiting backup's window. Holds, REASONED.** Between `applyRestore` and the check in `addBackup` (`signin.ts:301-309`), the new project is reachable only by another tab's gate, as a held account under the login rule. Every bridge is scoped to its own account, and this tab's bridge is closed on the gate. The check can fail only if the import stored another publisher or chain than `backupClaim`. Both read the same staging (`packages/core/src/backup/import.ts:509-517`), and the destination of a file chosen on an empty gate is always a new project, so the delete never takes existing data. If the tab dies in the window, the account stays without its session, preferred passkey and handle, and the next login with that passkey opens it by step 1.
4. **N2. Holds for Studio's own ceremonies, RAN; F4 for the rest.** RAN: `accounts-lock-tabs` passed. A tab whose prompt was open when another tab locked A did not reload during its ceremony, showed its outcome, then reloaded, and the next login took the entry the passkey was written with.
5. **The locked answer for a missing note, and the untracked login.** Fail closed is right: the note goes only with a removal, with "Remove everything", or with a cleared site, and each should lock. The untracked case is Note 1.
6. **Rename and names. Holds, REASONED.**
   - `signalCurrentUserDetails` is called only from the Passkeys form's submit, in one loop with no await (`PasskeysDialog.svelte:186-199`), for keys whose handle this browser holds.
   - Handles are written only at a creation here (`passkey.ts:443`, `credentials.ts:187`) and by `learnHandle` after a login whose signature verified in that account (`signin.ts:85-87`, called only after step 1's `readOwn`, after step 4's active check, and after `addBackup`'s check).
   - Account names come only from the gate's field, the Passkeys field and Rename (`signin.ts:163`, `PasskeysDialog.svelte:171`, `:195`).
   - The bridge's add replaces the script's label with the publisher's name, else the minute name (`bridge/studio.ts:56-62`). Core's only use of a label is that add's `user.name` (`packages/core/src/credentials.ts:143`).
   - Not checked: whether a provider renames on the call (33.12).
7. **Prompt counts. The 17 rows the journeys measure match 33.10 and 33.16, RAN; the committed table does not carry them.**
   - My run of the accounts journeys wrote 17 rows to `tests/e2e/out/accounts-rows.json`, and each count equals the one 33.16 records. Create, 1. A new account beside one, 1. Log in, 1. Publish while the read counts, 1. The owner's case, 1 with a value and 3 without. Switch, 1. Switch back then write, 1 then 1. Two tabs on two accounts, 1 each. Back after 30 minutes, 1 to look and 2 in two taps to publish. A second tab after a Lock, 1 and 2. Remove one, 0. Delete one, 1. Another device's passkey, refused at 1 holding nothing and joining at 1 holding the value.
   - Not compared: "Replace anyway" (no journey reaches it), Lock, Remove everything, Delete the only account, and "Restore a backup with nothing held, then in" (`custody` passed, but I did not read its prompt count).
   - The tracked `tests/e2e/out/prompt-table.md` at aba14f0a was last committed at 5b7491e0. It still says "Unlock", records the recovery path at 4 prompts, and has no section for several accounts. `accounts-rows.json` is not in the main checkout. So 33.16's "Prompts, measured" table has no committed artifact behind it. My run reproduced it, and the regenerated table is in my clone only.
   - The recovery variance showed in one run: the owner's case took 3 (a read and two confirms) in `accounts-other-device`, while `prompt-table`'s recovery took a read and one confirm.
   - `completeRecovery` asks its second proof only when the first candidate key fails its own proof (`packages/protocol/src/recover.ts:266-286`). Which candidate comes first depends on the key, so the count is 2 or 3 by key. Each proof is checked under the candidate it names, so the 2-prompt path is not weaker. 33.10's 3 is the most, as 33.16 says.
8. **Privacy of the name. Holds for servers, reports, links, logs and the reader. RAN for the page's requests, REASONED for the rest.**
   - Probe `r33b-wire.ts` wrapped the page's `fetch`, `sendBeacon` and `XMLHttpRequest` before Studio's script. It then created an account named "Zyxquorra Vintelbeck", published, locked and signed in again.
   - Printed: `requests captured: 3; to /usage: 1; carrying the name: 0`. The search covered the URL, the headers, the body, the URL-encoded name and its base64.
   - Not covered by the run: the service worker's own requests, and what the provider does with `user.name`, which 33.5 sends it on purpose. Note 4 covers the backup file.

## What I ran

- A clone of this repository at aba14f0a in my scratchpad, `bun install --frozen-lockfile`, `bun run build` (exit 0), and `bun run test` (exit 0: 12 suites, 5,396 pass, 0 fail, 8 skip, 4 todo).
- `wrangler dev --port 8979 --inspector-port 9979` from the clone's `apps/web`, with `BASE_PORT=8979 CDP_PORT_OFFSET=1427` and Chromium headless shell 1243.
- Journeys, each exit 0: `accounts-two`, `accounts-other-device`, `accounts-switch`, `accounts-remove-one`, `accounts-delete-one`, `accounts-planted`, `accounts-bridge`, `accounts-idle`, `accounts-lock-tabs`, `custody`, `prompt-table`.
- Scratch probes, not committed: `r33b-naming.ts` (F1), `r33b-stale-gate.ts` and `r33b-stale-planted.ts` (F2), `r33b-fork.ts` (F3) and `r33b-wire.ts` (attack 8), in `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/clone33b/tests/e2e/`. Their logs are `r33b-p-naming.log`, `r33b-p-stale.log`, `r33b-p-stale-planted.log`, `r33b-p-fork.log` and `r33b-p-wire.log` in the scratchpad above it. The scratchpad is temporary.
- The Worker was stopped when the runs ended.

## Not checked

- Nothing on a device, a provider, Safari, WebKit or Ladybird. I reviewed the screens' code and behaviour, not their look: I opened none of the author's screenshots in `tests/e2e/out/accounts/` and ran no layout check. Unit 6's layout claims rest on the author's runs.
- "Replace anyway" in a browser. No journey reaches another publisher's value, and neither did I.
- The model, its 55 mutations and the walk. I did not rerun them, and I did not port F1 or F2 to it. The model holds the naming screen and the gate's state as neither.
- `bun run check`, the spec validator and the protocol reference.
- The other journeys of `test:e2e` beyond those listed, and Codex's review of units 1, 2, 4 and 5.
- Staging. I did not open it.
