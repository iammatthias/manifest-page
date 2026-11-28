# Build review 33: several accounts in one browser, units 1 to 5 (2026-11-25)

Reviewer: a non-author agent, model `claude-opus-5-5`, run as an independent adversarial review. I wrote none of section 33, the commits under review or the design reviews. This is not the Codex review that AGENTS.md requires for storage, the session boundary, the login rule and the bridge (33.14 unit 8). It does not close that gate.

Under review: `git diff 69de0700 8e58594b`, the commits 16d7a71f, 9606de6d, 9bfc751f, 937e7cb5, 7c5536dd, 01fb4b84, 2e7fa957 and 8e58594b. Design read: `factory/protocol-v2/DESIGN.md` section 33 in full, `factory/reviews/build-review-32-2026-11-24.md`, and the attack lists of design reviews 33 and 33b.

Evidence classes. **RAN** means I ran it in a scratch clone at 8e58594b (Bun, fake-indexeddb, software ES256 keys, synthetic PRF), or as a journey in that clone on Chromium's virtual authenticator against `wrangler dev` on port 8963. **REASONED** means read from the code and not run. Nothing here comes from a device, a provider, Safari or WebKit. The scratch tests named below are not committed.

Labels. F1 to F3 and Notes A to D are this review's own. M1, H1, L5, N7, I5 and the like are the labels of design reviews 33 and 33b, as section 33 uses them.

## Verdict

I found no critical or high finding. There is one medium, F1, with a failing run: through the bridge's one-project view, a record hash of another account is answered differently from a hash no record has. So a page script in A's view that knows one edition hash of B, which every public link of B carries, learns that this browser holds B. 33.8 lets lookups by hash pass the view, and this is what that costs. F1 does not touch a one-account browser. It should be closed before unit 6 lets a person hold several accounts.

Units 1 to 5 hold for a browser with one account. I found no path by which a key, a pin, a write or a project crosses from one account to another in the code as built. A one-account browser shows today's prompts: the prompt table journey ran at the head and matches the recorded table (item 6).

There are two low findings, both with a failing sequence run. F2 is the open gap the author stated, built: a shared-key clash at a later epoch leaves the epochs before it selected, and with one more step it leaves the browser selecting a history that retires its own signing key, with no choice offered. F3 is a bridge commit that names a project other than its ceremony's. It passes the new scope check, shows the review and makes the prompt, and only then is refused.

Four notes follow them:

- **Note A.** The one-epoch rule in `session.ts` is safe only while a tab holds one account. Nothing in that file enforces it.
- **Note B.** The S1 chain walk fails open at a missing link, though I found no writer that leaves one.
- **Note C.** The bridge has its own author service, and the store has no ceremony lease.
- **Note D.** `resolveRead` counts any claim whose chain names the passkey, whether or not that chain was ever verified. Unit 6's caller must hand it verified chains.

F1, F2, Note A and Note D should be closed before unit 6, since unit 6 is what lets a person reach several accounts.

## Findings, most severe first

### F1. Medium. RAN. Through the view, a record hash of another account answers differently from a hash no record has

`oneProjectStore` passes `getRecord` and `getAuthority` through unchanged (`packages/core/src/ports/one-project.ts:16`, `BY_HASH`). 33.8 says so: "Records and authorities are found by their full hash, as before." Records are shared by hash across every account in the store. So any operation that loads a caller-supplied hash before checking it against the open project's own data acts as an oracle.

`link.export` is one. It loads `params.editionId` from the store (`packages/core/src/v2/share.ts:84-86`) before it checks that the edition belongs to the named publication (`share.ts:89-91`):

- A hash some account here holds as an edition, but not of this publication, answers `INVALID_ARGUMENT` with `edition-not-held`.
- A hash no record has answers `MISSING_CONTENT` with `record-missing` (`absentEdition`, `share.ts:47`).
- A hash held as another kind of record answers `INTERNAL_ERROR` with `record-kind` (`packages/core/src/author-state.ts:40`).

**Sequence.** Scratch test `br33-oracle.test.ts` (in the evidence folder, below):

1. World W holds account A and publishes in it once.
2. World B, elsewhere, publishes one edition and exports its project. That backup is restored into W's store as a new project, as main's bridge allowed (N7) and as unit 6's login will add one.
3. A service over `oneProjectStore(w.store, () => A)` calls `link.export` for A's publication, first with B's edition hash, then with a hash no record has.
4. Printed: `answer for B's edition: {"code":"INVALID_ARGUMENT","diagnosticCode":"edition-not-held"} | for a hash no record has: {"code":"MISSING_CONTENT","diagnosticCode":"record-missing"}`.

**Who can do it.** A caller confined to `window.manifest` in A's tab, such as an agent working for A, that knows one edition hash of B. Every public link of B carries its edition hashes. The answer links two identities to one browser, which separate accounts exist to keep apart (MP-LOC-001, 33.8).

**Why the unit test did not catch it.** `tests/unit/bridge-scope.test.ts` swaps B's project id for a missing one. It never swaps B's record hashes under A's own project id.

**What I checked and found closed.** Each of these checks the open project's own data first:

- `edition.prepareDelete` and `edition.delete` read the log row first (`entryOf`, `packages/core/src/v2/publication.ts:412-415`). That is also before `sessionFor`, so `readFirst` never reaches write.ts's unscoped `store.getRecord` in `prepareReviewOf` with a foreign hash.
- `asset.read` asks for a draft or the selected snapshot that names the asset.
- `bundle.export` searches the listed project only.

I did not trace `publication.adopt` or the compiler's handling of `asset:` references in a draft (Not checked).

**What would close it.** Two options, and the design should choose:

- In core, check every caller-supplied hash against the open project before loading it. For `link.export` that means reading the rows first, as `entryOf` does.
- Or scope `getRecord` and `getAuthority` in the view to what the open project references, and drop 33.8's sentence.

Either way, `bridge-scope.test.ts` should also compare every operation that takes a hash, under A's project id, with B's hashes and with unknown ones.

### F2. Low. RAN. A shared key at a later epoch leaves the earlier epochs selected, and can select a history that retires the signing key

`adoptHistory` commits a longer history one epoch at a time (`packages/core/src/v2/merge-value.ts:93`). When the store refuses an epoch with `shared-key`, `mergeValue` returns `refused('shared-key')` (`merge-value.ts:260`). By then the epochs before it are stored and selected. `refused` then settles the identity row against `before` (`merge-value.ts:202`). That settle succeeds, because `commitAuthority` moves the project revision and not the identity serial. So the answer says nothing was taken while the selected history moved.

**Sequence 1, the stated gap.** Scratch test `br33.test.ts`:

1. Browser W founds A on K0 and publishes. It adds K1 (epoch 1) and K2 (epoch 2), then publishes again, so K0's value carries epochs 0 to 2.
2. Browser C holds A at epoch 0. It also holds account B, founded on another key that carries K2's credential id (L5, or a file).
3. C reads K0. Printed: `merge: {"outcome":"refused","reason":"shared-key","passkey":"ahead"}`, `selected epochs after the refusal: 2`, `identity.unread: shared-key`.

Epoch 1 is A's own and verified, so on its own this costs nothing. But the merge never judged epoch 1 under 29.5, which judges only the last epoch (`isActive(context.key, value.authorityChain)`).

**Sequence 2, the consequence.** Scratch test `br33-retire.test.ts`. `verifyAuthorityChain` lets a retired key come back, as an added key with its own key-accept proof (`packages/protocol/src/authority.ts:132-157`).

1. W holds A with K1 and K2 (`twoKeys`). It retires K1, the key it signs with (epoch 2: K2 only).
2. Epoch 3, authorized by K2, adds K1 back beside a key X. K1 and X each give a key-accept proof. W signs with K1 again and publishes, so K1's value carries epochs 0 to 3.
3. C holds A at epoch 0, signing with K1, and holds B, whose key carries X's credential id.
4. C reads K1. The value's last epoch keeps K1 active, so adoption starts. Epochs 1 and 2 commit, and epoch 3 is refused.

Printed:

- `merge: {"outcome":"refused","reason":"shared-key","passkey":"ahead"}`
- `selected epochs: 3 signing key K1 active in the selected last epoch: false`
- `second read: {"outcome":"refused","reason":"shared-key","passkey":"ahead"}`
- `prepareSave after: {"ceremony":null}`

C now selects a history in which the key it signs with is retired. That is the `retires-this-key` state, which 29.5 never takes without the person's choice. It is reached here with no choice offered, since `choicesOf` gives `shared-key` none (`apps/web/src/studio/unread.ts:48`). Every later read stops at the same epoch. The way out is to remove B. The next read then adopts epoch 3.

**Who meets it.** Only a browser that holds two accounts whose histories name one key. That needs L5 (a command-line agent key in two publishers) or a holder of an active key of A. Sequence 2 also needs a retired key brought back. That is rare. It is still the one place where S1 changes what an account selects, and unit 6 makes it reachable.

**What would close it.** Either option 33.9 names: one commit for the whole extension, or a `sharedKey` check of every new epoch before the first commit. A regression test is sequence 1 with `expect(selectedAuthorityChain).toHaveLength(1)`.

### F3. Low. RAN at the bridge, REASONED in the page. A commit naming another project passes the scope check, makes its prompt, and is refused after it

`bridgeCall` checks the project the handed ceremony's prepare named (`apps/web/src/bridge/bridge.ts:138`). It then dispatches the commit with the commit request's own `params.projectId`, unchanged (`bridge.ts:144`). Nothing compares the two.

**Sequence.** Scratch test `br33-bridge.test.ts`, on the `bridge-scope.test.ts` page with a `perform` that answers `performed`:

1. `value.prepareSave` for the open account A hands out a ceremony.
2. `ceremony.commit` with that ceremonyId and `projectId` set to B, then to an id no project has.
3. Printed: `performed: ["ceremony.commit","ceremony.commit"]`. Each commit was then refused with `STALE_REVISION` and the reason `missing`.

In Studio, `perform` builds the review from `author.projectId` and makes the prompt on the person's tap (`apps/web/src/studio/write.ts`, the `perform` hook). For a save or a sign that carries a write, that prompt writes the passkey. The commit is then refused, so the passkey holds bytes this browser did not commit. `onMutation` never runs, so the session is not settled. That is release review S3's case, which the comment at `bridge.ts:133` says the bridge prevents ("a refused commit never writes the passkey").

Nothing crosses accounts: core finds no ceremony for B through the view. The same mismatch existed at 69de0700, where core would refuse `ceremony-not-found` after the prompt (REASONED from `heldCeremony`; I did not run the base). Unit 5's check is keyed to the ceremony, so it does not cover the commit. Fix: refuse `fields.projectId !== handed.projectId` before `perform`, with the same answer, or send the commit under `handed.projectId`.

### Note A. The stale session RAN, the commit under it REASONED. The one epoch is safe only while a tab holds one account, and `session.ts` does not hold it to one

`refresh` drops any answer that began before the last read or end in the tab (`apps/web/src/studio/session.ts:270-276`). Its comment rests on R1: a tab reads only the account it shows. But `completeRead` keeps every account's key a tab has read, because keys are dropped only when no record names their session (`session.ts:260-267`).

Scratch test `br33-epoch.test.ts`. Tab T reads A, then B. Tab V reads B, and T's refresh is in flight when T reads A again. Printed: `T snapshot(B): the replaced session, with its key | stored B: V's read`. Core's commit check asks this same memory (`committedWrite`, `session(projectId)`), so a write T prepared for B would commit under a session V replaced. It would stay so until T's next message.

This cannot happen in units 1 to 5, where a browser has one account. In unit 6 it is closed only by the reload on every lock (33.6). A structural guard would be one line: `completeRead(projectId)` drops this tab's keys for every other account. Then the epoch argument holds in the file that states it.

### Note B. REASONED. The S1 chain walk fails open at a missing link

`chainKeys` stops at a selected chain's first missing certificate (`packages/adapters-browser/src/storage/one-key.ts:19`). The keys of the epochs before it then go uncounted, and S1 passes. I found no writer that leaves a gap. `commitAuthority` needs `previous` to be the selected hash. `commitFoundedPublisher` stores the whole chain it checked. Core's import verifies every chain from epoch 0 and stores it (`packages/core/src/backup/import.ts:166-184`). `deleteProject` drops only its own publisher's certificates (`custody.ts`, `authoritiesOf`). So S1 depends on every writer, present and future, keeping chains whole. Failing closed would make it a property of the store: answer `shared-key` or `invalid` when a link is missing.

### Note C. REASONED, with one RAN check. The bridge's service shares no memory with Studio's, and the store has no ceremony lease

`bridged` is a second `AuthorService` (`apps/web/src/studio/write.ts:127`). It has its own `Publisher`, so it has its own lanes, its own `discarded` and `signed` maps (`packages/core/src/publish.ts:86-88`) and its own held ceremonies (`packages/core/src/v2/sign.ts:55`).

What follows from that:

- **Held ceremonies.** A script's prepare no longer replaces Studio's own ceremony in core's slot. `held.ts` observes both services' answers (`studio/author.ts` and `bridge/studio.ts`), so the screens still disarm a replaced button, and `perform` still refuses a replaced ceremony before its review. If both commit, the store's identity serial refuses the second. That is a refusal after a prompt, which two tabs could already reach.
- **Discarded and signed.** A discard in one service is not seen by the other. Studio's own screens never call `edition.discardPreparation`, so I found no outcome that changes.
- **The lease.** `ProjectStorePort.ceremony` may be left out "when the project is reachable from one service instance only" (`packages/core/src/ports/store.ts:162-166`). The browser store leaves it out, and a tab now has two instances. 33.14 says the store's revisions order them instead. That is true for every commit I traced, which are guarded inside the transaction. The port's comment should say so, or the lease should be added.
- **RAN.** `studioOperations` over the view and over the plain service differ by `project.delete` alone.

### Note D. RAN. `resolveRead` trusts its claims' chains

`counts` looks the credential id up in the claim's chain, verifies the assertion under the key it finds, and decides "founding" by key id: `found.key.keyId === claim.publisher.foundingKey.keyId` (`apps/web/src/studio/accounts.ts:56-61`). Nothing in `resolveRead` verifies that chain. The `Claim` type says nothing about it either. Only the test helper's comment does: "the caller of resolveRead verified every chain" (`tests/unit/accounts.test.ts`, `history`).

Scratch test `br33-claims.test.ts`. A waiting backup founded on an attacker's key is read by X, whose handle is 16 bytes. Printed: `unverified later epoch: {"kind":"add","from":"backup"} | epoch 0 not the founding key: {"kind":"add","from":"backup"}`. In the first case a later epoch names X with no key-accept proof. In the second, epoch 0 holds X's descriptor though the founding key is the attacker's.

`verifyAuthorityChain` refuses both. A later epoch needs a key-accept proof from each new key (`packages/protocol/src/authority.ts:132-157`). Epoch 0 must equal the founding key (`authority.ts:129-130`). `requireValidKey` binds each key id to its public key (`packages/protocol/src/records.ts:213-220`). So review 33's H1 and M1 hold exactly when unit 6 hands `resolveRead` chains that passed it. A held account's chain was verified before it was stored. A chosen backup's chain is verified by the import planner (`packages/core/src/backup/import.ts:180`), so unit 6 must pass that verified chain and not the file's raw one.

A type that only a verifying function can make (a branded `VerifiedClaim`) would hold that rule in the code. Today it is held by a comment in a test.

## The named attacks

1. **oneProjectStore's allow-list: holds for project ids. Fails for record hashes (F1).**
   - Every store member core reaches is named. That is `project`, `readArchive`, `loadPendingCredential`, `savePendingCredential`, `commitAuthority` and `deleteProject` by project, plus `getRecord` and `getAuthority` by hash, `listProjects` and `commitImport`. The one duck-typed lookup, `authorityStore`'s `typeof commitAuthority` (`merge-value.ts:83`), finds the wrapper. `createProject` and `commitFoundedPublisher` are not passed on, and core calls neither.
   - No operation reaches another project's data by its project id.
   - Lookups by hash pass through, and `link.export` answers by them whether this browser holds a record (F1). `asset.read`, `bundle.export`, `edition.prepareDelete`, `edition.delete` and an import check the open project's own data first.
   - **RAN.** Restoring another held account's backup into the open one answers exactly as restoring a backup of a publisher never held, apart from the file's own publisher id.
   - The separate service is Note C.
2. **S1's chain walk and the open gap.** Each commit's check holds, because it runs inside the transaction after its certificates are put. The silent stop is Note B. The gap is built in F2, with its worst case.
3. **session.ts: holds for units 1 to 5.**
   - A key is found by session id, a snapshot and `verify` by project. The tap check binds the write to its session and its credential.
   - `noteWrite`'s early return is right. A session no longer in the tab's memory was replaced in the store as well, and its compare-and-set would fail anyway.
   - **RAN.** The version 2 upgrade: a version 1 database with `current` and an older tab open. The older tab closes on `versionchange`, `all()` answers `[]`, a read stores one record by project, and the older build reopening version 1 gets `VersionError`, which sends that tab to its memory store (I5).
   - The latent case is Note A.
4. **The bridge.**
   - The ceremony's project is the prepare's `params.projectId`. That equals the project core held it under, since the prepare ran through the view.
   - `scope` runs before `approve` and before `perform`. Its unit test uses its own copy of the hook (`tests/unit/bridge-scope.test.ts:71`), not write.ts's. write.ts's hook has no unit test, and `bridge-publish` covers only the open account.
   - `project.delete` is off the bridge. `project.import` with `strategy: 'new'` is sent on as a merge into an id no project has, and fails. The commit's own project is F3.
5. **resolveRead against review 33's M1 and H1: holds for verified claims, REASONED. Fails for unverified ones, RAN (Note D).**
   - The founding test is by key id. In a verified chain that is sound, because epoch 0 must be the founding descriptor and every key id is its key's fingerprint (Note D). `resolveRead` does not check either fact itself.
   - Step 0 verifies the assertion under the key the claim's chain gives this credential id in the last epoch that names it, through `verifyUnlock`'s full check. So a file whose key carries a held credential id never counts (review 33's M1).
   - A founding claim also needs its own 32-byte handle with the record's `createdAt`, or a value opened under this read's key that names the claim's publisher. So a file founded on a later passkey's public key never counts, whether that passkey holds A's value or nothing (H1).
   - The same holds for a phantom a staging browser already holds from main. The exception is one whose own publish on main already wrote its value onto the passkey (33.4's `wrote-foreign-passkey`), which is staging damage.
   - A file can found a publisher on a founding passkey's key only under that passkey's own publisher id (`publisherIdOf(founding.publicKey)`, `authority.ts:103`). So it cannot pass the handle check for an account of its own.
   - `resolveRead` is not wired to any screen. These are library facts, under Note D's condition.
6. **A one-account browser: holds, RAN.**
   - `prompt-table.ts` at the head wrote all 32 rows and every check passed. The table equals the recorded one but for the recovery row: 3 prompts here, 4 recorded. That count depends on whether the first recovered key candidate is the right one (`packages/protocol/src/recover.ts:268-286`), so it varies by key and is not a regression.
   - Also run at the head: `signin` (32 ok), `second-device` (18 ok), `delete-account` (53 ok), `bridge-publish` (25 ok), and `bun run test` (exit 0, no failure).
   - What a one-account browser shows differently is the bridge, and only a script sees it. `project.delete` is gone, `project.import` cannot make a project, and a passkey the bridge adds takes Studio's name. The two amendment rows are in `factory/amendments.md`, marked awaiting the owner.
   - The session database's upgrade makes the first write after the first load read first, once (33.11).

## What I ran

- A clone at 8e58594b in my scratchpad, then `bun install --frozen-lockfile` and `bun run test`: every suite passed.
- Scratch tests, not committed, each with its output quoted above. They ran from the clone's `packages/core/test/v2/` (the core ones) and `tests/unit/` (the rest). They are kept in `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/br33-evidence/`, which is temporary:
  - `br33.test.ts` (F2, sequence 1)
  - `br33-retire.test.ts` (F2, sequence 2)
  - `br33-oracle.test.ts` (F1)
  - `br33-bridge.test.ts` (F3, the restore comparison, the operation lists)
  - `br33-claims.test.ts` (Note D)
  - `br33-session-upgrade.test.ts` (attack 3)
  - `br33-epoch.test.ts` (Note A)
- `apps/web` built with `bun run build`, then served by `wrangler dev --port 8963 --inspector-port 9963`, then stopped.
- Journeys with `BASE_PORT=8963 CDP_PORT_OFFSET=6173` and Playwright's Chromium 1243: `prompt-table`, `signin`, `second-device`, `delete-account` and `bridge-publish`. `bridge.ts` is a helper module and printed nothing.

## Not checked

- Nothing on a device, a provider, Safari, WebKit or Ladybird. No layout check, since no screen changed.
- For F1's family, `publication.adopt`'s lookups, and whether the compiler refuses an `asset:` reference that is not in the draft's own list before `edition.prepare` loads it by hash (`packages/core/src/v2/edition.ts:177`). Each takes a hash and could be a second oracle.
- The model's 55 mutations and the walk, which I did not rerun. I did not read `tests/unit/accounts.test.ts` row by row against 33.3's table.
- F3 driven through Studio's review in a browser. Note A and F2 through Studio's screens, which unit 6 has not built.
- The journeys the author ran that I did not: `trust-S2`, `trust-S3-delete`, `studio-enroll` and the other 13 of unit 3.
- 16d7a71f's revisions of the design text, beyond reading section 33 as it stands.
- `bun run check`, the spec validator and the protocol reference.
