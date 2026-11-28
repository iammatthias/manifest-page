# One identity passkey and one value: the core API

Owner: "Yes build it, one key for all is fine". Design: DESIGN.md section 27. This file is the contract the Studio, CLI and journey workers build on. It replaces `linked-passkeys.md`. Built on branch `switch` in commits f0e6323 (adapters-browser) and 27c7d31 (core).

One identity passkey signs every publication's head. Each ceremony writes the whole value (format 6, `packages/protocol/src/v2/value.ts`) to the passkey it asks. There are no publication passkeys, no delegations and no per-publication copy state. Nothing is live, so there is one format and no migration.

## State

`packages/core/src/ports/log.ts`:

```ts
type Continuation = { v: 3; head: Head; authorization: WebAuthnProof2 | null; publication: PublicationRecord2; edge: string[]; newest: string | null; deleted?: string[] };   // deleted: the list the head names, when known (MP2-201)
type PublicationLogState = { continuation: Continuation; held: Held; origin: Origin; proven: Proven | null };
type Proven = { head: Head; proof: WebAuthnProof2; publication: PublicationRecord2; deleted?: string[] };   // the last head with a counting proof (MP2-199); deleted as for Continuation
type Close = { publicationId: string; proof: WebAuthnProof2; origin: 'made' | 'taken' };   // a publication-close proof (MP2-196); where it came from (MP2-200)
type IdentityRow = { v: 3; serial: number; closed: Close[]; passkey: CopyState; unread: Unread | null };
type CopyState = 'current' | 'stale' | 'ahead' | 'unsupported';
type Unread = 'newer-format' | 'unreadable' | 'another-publisher' | 'diverged' | 'retires-this-key' | 'unrelated';
```

- `authorization` is the head's proof by an identity key, as verified when it was taken. It counts only while its key is active in the last epoch of the key history this browser holds (`activeProof` in `v2/identity.ts`). After a retirement, the old key's proofs stay stored and count as none.
- `closed` holds every deleted publication's id with the proof that closed it, strictly ascending by id. A value that still lists one of them never brings it back. No publication is closed without a proof (DESIGN 27.16). A close `made` here (the person deleted it in this browser) stays for ever; when its key is no longer active it *waits*, and Save signs it again. A close `taken` from a value or a file counts only while its key is active: when a history this browser holds retires that key (a merge that takes one, or `publisher.retireCredential` here), the close is dropped from the row and never signed again here, and the publication returns from any value that lists it (DESIGN 29.4). A row stored before `origin` reads its closes as `taken`. The value always carries every close, and never a log for a closed id.
- `deleted` on a Continuation or a Proven is the list of deleted entries its head names (MP2-201), kept when this browser made the head (the entries deleted here when it was built) or took it from a value (the value's list is the list its head names). It is absent for a head that names none, and for one taken from a link or an older backup, whose list is not known here: such a head's value is written with every deletion here listed and without its proof, as before. This replaces the guess that read the list off the digest by assuming signed deletions come first in sequence order.
- `unread` says why the copy is `ahead`, and is null exactly when it is not (`advance` in `v2/identity.ts` keeps that rule). A row stored before it reads as null.
- `passkey` is one copy state for the passkey this browser signs with (`signingKey`). Copies are not tracked per credential: the code had no cheap place for that. A write to another passkey (a Save to a just-added one) leaves the state as it was.
- Storage is the IndexedDB database `manifest-studio-identity` (`STUDIO_DATABASE_2`). A browser that holds `manifest-studio-publications` data shows the first-visit gate, because nothing reads the old database.

Copy state rules:

| State | When |
| --- | --- |
| `current` | after a write with `written: true`; after a read when this browser holds nothing the value lacks |
| `stale` | this browser holds something the value lacks: a publication, a newer or other head, a deleted entry, a closed id, or a newer key history. Also set by `edition.delete` (the drop of an entry no signature covers), `publication.delete` (of one with no proven head), `publisher.addCredential`, `publisher.retireCredential`, an adopted link that changed a log, `written: false`, and every refusal of `edition.publish` or `ceremony.commit` after its get() reported `written: true` |
| `ahead` | the last read held something this browser could not take: an unrelated head (`unrelated`), a key history that diverged (`diverged`), another publisher's value (`another-publisher`), a format byte of 7 to 31 (`newer-format`), bytes that do not unpack or whose key history does not verify, `bytes: null`, or no bytes with `heldValue: true` (`unreadable`). Such a read moves the copy to `ahead` from any state, `unsupported` included (MP2-202). A write to this passkey is not offered. Signatures still work. Only a read taken whole or `value.overwrite` leaves it |
| `unsupported` | the host offered 0 or less, or not even the fixed part fits, or `written: null` on an offered write. A read does not clear it, except that a read refused under MP2-202 makes it `ahead`, so no later write replaces bytes this browser could not read. Only a write that succeeds clears it |

Three things never make the copy stale: an entry the newest-first fit left out, a head without its proof, and an expired entry.

## Ceremonies

`packages/core/src/v2/ceremony.ts`:

```ts
type HeadCeremony = {
  ceremonyId: string;
  kind: 'publish' | 'sign';
  publicationId: string;
  credentialId: string;              // the one allowed credential: an identity key
  challenge: string;                 // Base64url
  input: { purpose: 'publication-head'; commitmentHash: string; keyId: string; nonce: string };
  write: string | null;              // the whole value, Base64url; null when none is offered
};
type SaveCeremony = {
  ceremonyId: string;
  kind: 'save';
  publicationId: null;
  credentialId: string;
  challenge: string;                 // 32 random bytes: get() needs one, nothing it returns is kept
  input: null;
  write: string;
};
type Ceremony = HeadCeremony | SaveCeremony;
type CommitParams = { projectId: string; ceremonyId: string; proof: WebAuthnProof2 | null; written: boolean | null };
```

A held ceremony is bound to the identity serial and to the selected authority hash. A commit after either moved is refused with `STALE_PREPARATION`, `identity-moved` or `authority-changed`. Studio prepares again. A value read that changes nothing leaves the serial alone, so prepared buttons stay valid across an unlock.

A head ceremony's value holds every head proof this browser holds that counts, except the proof of the head being signed. That proof cannot be in its own ceremony's value. The next write from this browser carries it, whatever that write is for (27.4). Every publication whose head goes without its proof carries its proven head instead as the value's `base` (DESIGN 29.3 item 3), when that head is older and no larger; the packer leaves it out when the carried run does not reach back to it. At the 900-byte default capacity the base leaves room for titles only (`expiry-store.test.ts` now runs at Studio's first offer).

## Operations

| Operation | Params | Result |
| --- | --- | --- |
| `edition.prepare` | `{ projectId, draftId, expectedRevision, includeSource, outputFormat, expires?, acceptUnsigned? }` | `HeadPreparationResult & { ceremony: HeadCeremony }`, `BlockedPreparation`, or `{ state: 'unsigned', preparationId: null, diagnostics: [], unsigned: Unsigned, accept }` when the next head would also sign unsigned input (below). A first publish needs nothing before it. `key` is gone. `INVALID_ARGUMENT` `newest-unverified` (resolution `adopt-newest-link`) when the publication's newest leaf is not bound to its tree here (V4): no held row at the head's size and the right edge does not give the leaf, as for a value's bare `last` over an even size; adopting the newest link binds it |
| `edition.publish` | `{ projectId, preparationId, ceremonyId, proof, written }` | as before |
| `edition.prepareDelete` | `{ projectId, publicationId, editionId, acceptUnsigned? }` | `{ ceremony: HeadCeremony \| null }`, or `unsigned` with `accept` as `publication.prepareSign` answers. One get() that signs the head naming the entry as deleted and writes the value; the ceremony is `kind: 'sign'` with `deletes` set to the entry. `ceremony.commit` stores the head and drops the entry in one transaction. Null for an entry no proven head covers. `edition-deleted` for one already deleted (DESIGN 29.6, MP2-216) |
| `edition.delete` | `{ projectId, publicationId, editionId }` | `{ projectRevision }`. No prompt, and only for an entry no proven head covers; any other is refused with `delete-needs-signature`. The copy becomes stale. An entry no proven head covers (sequence after `provenSize`, or any entry when none counts) is unsigned input: it and every entry after it are dropped, and the head falls back to the proven head when that is the size left, else to a head over the leaves left with no proof; dropping entry 1 of a publication with no proven head removes the publication (DESIGN 29.3 item 6). A later read of a value that still carries them takes them again as unsigned |
| `publication.create` | as before | as before. The publication stays local until its first publish |
| `publication.update` | as before, without `keyName` | `{ publication, projectRevision }` |
| `publication.list` | as before | `items: PublicationSummary2[]` (below) |
| `publication.adopt` | as before | as before. Refusal reason `closed` only |
| `publication.delete` | `{ projectId, publicationId }` | `{ projectRevision }`. For a publication never published: no prompt, nothing closed, the copy as it was. For one with no proven head here (29.3 item 6): no prompt, nothing closed, the copy stale. One with a proven head is refused with `close-needs-signature` |
| `publication.prepareClose` | `{ projectId, publicationId }` | `{ ceremony: CloseCeremony \| null }`. One get() that signs a `publication-close` proof over the publication's identity (DESIGN 31, MP2-212) and writes the value as it stands. `ceremony.commit` removes the log, rows, drafts and settings, keeps the close, and leaves the copy stale. Null for a publication never published, or one with no proven head here: `publication.delete` removes it with no prompt (29.3 item 6) |
| `publication.prepareSign` | `{ projectId, publicationId, acceptUnsigned? }` | `{ ceremony: HeadCeremony \| null }`, or `{ ceremony: null, unsigned, accept }` (below). Signs the same tree at revision + 1 when the head lacks a counting proof (MP2-192), or a head over changed settings. Writes the whole value. Null when nothing waits |
| `value.merge` | `{ projectId, bytes: string \| null, heldValue?: boolean }` | `{ outcome: 'nothing-new' \| 'merged' \| 'refused', reason: 'another-publisher' \| 'unreadable' \| 'newer-format' \| null, added, changed, closed, deleted, forks: MergedFork[], needs: string[], resign: string[], keyHistory: 'same' \| 'older' \| 'taken' \| 'retires-this-key' \| 'diverged', histories: { here: HistoryKey[], passkey: HistoryKey[] } \| null, passkey: CopyState, projectRevision }`. `HistoryKey` is `{ keyId, credentialId, epoch }`: a key active in that history's last epoch and the first epoch naming it. `histories` is set only for `diverged` |
| `value.prepareSave` | `{ projectId, credentialId?, acceptUnsigned? }` | `{ ceremony: Ceremony \| null }`, or `{ ceremony: null, unsigned, accept }` when the sign it would make covers unsigned input (Save, below) |
| `ceremony.commit` | `CommitParams` | `{ kind: 'sign' \| 'close' \| 'save', publicationId: string \| null, projectRevision, passkey: CopyState, publication: PublicationSummary2 \| null }` |
| `value.overwrite` | `{ projectId }` | `{ passkey: CopyState, projectRevision }`. The person chose "Replace" (MP2-202): an `ahead` copy becomes `stale`, so the next write replaces what the passkey holds. Any other state is left as it is |
| `identity.read` | `{ projectId }` | `{ passkey: CopyState, unread: Unread \| null, publications: number, unsigned: string[] }`. `unsigned` lists the publicationIds whose head lacks a counting proof |
| `link.export`, `link.inspect`, `preparation.read`, `edition.discardPreparation`, `publisher.read`, `publisher.addCredential`, `publisher.retireCredential` | as before | as before. Links carry the whole key history this browser holds |

**Unsigned input (DESIGN 29.3 item 4, MP2-199; `v2/unsigned.ts`).** When the held head has no counting proof, the three prepares above compare it with the proven head. `Unsigned` is `{ whole, entries: { sequence, editionId, title, createdAt }[], settings: ('title' | 'description' | 'branding' | 'expiry')[], deleted: string[] }`: `whole` when no proven head counts (the lists are then empty); else the entries after the proven head, the members of the head's record that differ from the proven record and that the signature would carry (a member changed here, or settings kept here under 27.16, are not unsigned), and the deleted entries the head names that the proven head does not (until item E this is read from the digests by the old sequence-order guess). `accept` is the hash of the held head. Nothing is held and no value is packed. The caller shows the list and prepares again with `acceptUnsigned` equal to `accept`; one that names another head is `STALE_PREPARATION` `unsigned-moved`. An unproven head whose record, entries and deletions all match the proven head's is not unsigned input. A ceremony prepared over an accepted head is refused at commit if the head moves (`head-changed` or `identity-moved`).

Callers: the CLI prints the list and exits 4 (`INTERACTION_REQUIRED` `unsigned-input`, with `unsigned` and `accept` in `--json`), and signs only when run again with `--accept-unsigned <accept>`. The browser bridge passes `unsigned` and `accept` out and refuses any request carrying `acceptUnsigned` (`INVALID_ARGUMENT` `caller-accept`). Studio passes `acceptUnsigned` in one place (`prepareShown` in `apps/web/src/studio/unsigned.ts`), after the screen has drawn the list: home marks each entry after `provenSize`, and a publication whose `provenSize` is null, "Not signed here"; every other member (settings, deletions, an entry home does not list, a whole publication of more than one entry) is named on one "Also signs: …" line beside the button that signs (the publish dialog, home's Sign, Sign again and Save, the settings dialog's Sign). A share tap on a marked entry accepts with no line when the marks show all of the list.

`PublicationSummary2` is `{ publicationId, title, publication: LocalPublication | null, log: { headHash, revision, size, signed, provenSize, needsSignature, settingsWait, origin, heldFrom, newestEditionId, expired, deleted } | null }`. `key` and `passkey` are gone.

- `proven` is the last head taken or made here with its proof; `signedState` in `v2/state.ts` is the one place it is set. It counts only while its key is active (`provenHead`). `provenSize` is its size, or null when none counts: entries up to it are covered by a signature here, later ones are not (DESIGN 29.3).
- `signed: false` means the head lacks its proof here. Its entries are listed. `link.export` of an entry inside the proven head (sequence up to `provenSize`) makes its link under the proven head and its proof, with no prompt, when this browser's subtrees give its path in that tree (DESIGN 29.3 item 5); any other entry is refused with `head-unsigned`. Studio prepares `publication.prepareSign` before it enables that publication's share buttons. Then the tap is one prompt, and the copy is a second tap.
- `settingsWait` means the local settings differ from the head: a rename, an expiry default, or settings a merge kept (below). That is home's "Sign", with or without the head's proof.

`value.merge` does these steps in order:

0. Bytes this build cannot read end the merge as `refused` with the copy `ahead` (DESIGN 29.9): a first byte of 7 to 31 is `newer-format`; anything else that does not unpack, or whose key history does not verify, is `unreadable`; so are `bytes: null` and zero bytes with `heldValue: true`. This is a result, never a thrown failure. Only a string that is not Base64url is `INVALID_ARGUMENT`. Zero bytes without `heldValue` is an empty passkey: `nothing-new`, and the copy `stale` when this browser holds anything.

1. It verifies the key history from epoch 0 (DESIGN 29.5). A newer history that extends this browser's, and whose last epoch keeps the key this browser signs with (`signingKey`) active, becomes this browser's history (`commitAuthority`): `taken`. One whose last epoch does not is not taken: `retires-this-key`, the copy `ahead`. A diverged history is never taken: `diverged`, both lists in `histories`, the copy `ahead`; `value.overwrite` is "keep this browser's list". A shorter one is `older` and makes the copy stale. A bare epoch 0 that differs only in `createdAt`, with nothing after it, counts as this browser's own (`older`): it is unsigned, so anyone can re-date it (M8).
2. Taken closes whose key the history held now retires are dropped. Each close in the value's `closed` whose proof verifies under a key active in the last epoch of this browser's key history removes that publication here and joins this browser's `closed` as `taken`. One by a retired key, or one whose proof fails, is unsigned input and removes nothing (MP2-200).
3. Each other publication is merged by MP2-126. Its proof is verified against the head the value rebuilds, under the last epoch of this browser's key history. A proof by a key not active there, or one that fails verification, is dropped: the head is taken without its proof (MP2-192). `needs` lists only heads that could not be related.
   A head with no counting proof is taken only by a browser that holds nothing of the publication, or as an extension of the head held here (the proven head stays); it never wins a fork, whatever its revision, and one at REVISION_MAX is not taken (DESIGN 29.3 item 2). An older or forked unproven head leaves this browser's head and the copy `stale`, so a fork between two browsers settles when each has read the other's proven head: up to one Save and read per side. An unproven head's settings are followed and shown like any head's, and `carries` (27.16) is asked of it as of any head (29.3 item 7). Only settings a proven head here signed are kept against a head that does not carry them (`resign`); settings followed from a head with no proof follow the next head taken, and dropping an unsigned entry (`edition.delete`) puts the proven record's settings back when the local settings were the dropped head's: its settings that differ from the proven record are in `unsigned` until its proof arrives, and a link inside the proven head names the proven record.
   **Deletions (DESIGN 29.6, MP2-201).** An entry is dropped here as deleted only when the proven head held after the merge names it. One that only a head with no proof names stays, and is listed in that publication's `unsigned.deleted` (DESIGN 29.6: "until the head's proof arrives or a prompt here signs it"); the value this browser writes then carries it as a deleted stub with no body, so the list stays the one the head names, while this browser keeps the entry. A signature here names every entry deleted here and every one the held head names, so signed deletions never shrink (`nextDeleted` in `v2/value.ts`); when it commits, the entries it names that this browser still held become deleted here (`applyNamed`). A deleted stub in a carried run for an entry this browser does not hold is stored as `pruned`, not `deleted`, unless the proven head names it, so the next head signed here does not name it. Deletions made here wait for this browser's next signature for that publication (a publish, `publication.prepareSign`, or Save's `sign`); `settingsWait` is true while one waits, as for a rename: an entry deleted here that the held head's list does not name. A browser that deleted nothing but holds a head naming a deletion has no wait.
   A head taken without its proof takes the value's base as its proven head when the base's proof verifies under this browser's key history and its publication record is the carried one or in the carried content, and it is later (larger, then higher revision) than the proven head held; the same for a value whose head is the one held. So a browser several heads behind learns that only the entries after the base are unsigned. A base beside a head that is older or forks is not read (not built: 29.3 item 3 reads the base "first", which would also take a base that extends the head held when the head beside it is not taken).
   An entry this browser holds as `pruned` (an expired stub taken from an earlier value, never a `deleted` one) that the value carries live, with its record, while this device's clock reads it live, is held live again (M7; `LogPublicationCommit.revive`). An entry this device pruned by its own clock is not, since its clock no longer reads it live.
4. A publication the value does not list stays here.
5. A publication that fails to merge (any error inside it) is listed in `needs`, and the merge goes on to the next. The identity row and every log are read once per merge, not once per publication (DESIGN 29.7, M5 and V6).
6. The copy state is settled as in the table above.

Studio's gate `storeLater` after sign-in still works, but the merge now does the same.

### Save

`value.prepareSave { projectId, credentialId? }` is one get() that writes the whole value.

- With no `credentialId`, or with the credential this browser signs with: when a close made here waits (its key is no longer active), the result is a `close` ceremony for the first such publication by publicationId, signed by the key this browser signs with; its commit replaces the close's proof, and the next write carries it (DESIGN 29.4). Else, when a rename or a deletion made here waits, a `sign` ceremony for the first such publication by publicationId (one per prompt: two publications with waiting deletions take two Saves). Otherwise a `save`.
- With another active identity passkey (the fourth prompt of "Add a passkey"): always a `save`. Committing it leaves the copy state alone. The value carries the key history that names the new passkey.
- The result is null when no write is offered: the offer is 0 or less, the fixed part does not fit, or the copy of the passkey this browser signs with is `ahead`. For a just-added passkey, null means "Passkey added. Your publications were not saved to it."
- A credential that is not active is refused with `INVALID_ARGUMENT` `key-not-active`.
- A save is committed with `ceremony.commit { proof: null, written }`. `written` true makes the copy current.

Studio shows "Save" when `identity.read().passkey === 'stale'`.

Sign and Save are one button when a rename waits: `value.prepareSave` holds its `sign` ceremony in the slot `publication.prepareSign` uses for that publication, so Studio prepares one or the other, not both.

### Backup

- `project.export` still refuses with `backup-log-unsigned` while a head taken from a value has no proof. Under 27.4 that is a new browser's ordinary state, and home shows no "Sign" for it, so Studio must prepare `publication.prepareSign` for each publication in `identity.read().unsigned` before it backs up.
- A restored head proof is verified under the newest epoch of the backup's key history where its key is active.
- A restore unions `closed` and leaves the copy `stale`.

### Capacity

The host's `pointerBudget(credentialId)` is the offer. Nothing is packed above `VALUE_BYTES_MAX` (524,288 bytes). An offer of 0 or less takes the no-write path and does not throw: `write: null`, and the copy becomes `unsupported` on commit. The host implements MP2-193 rule 6 by answering 0 when its offer is smaller than the value it last read. A RangeError from `packValue` other than "fixed part does not fit" is reported as `INTERNAL_ERROR` `value-unpackable`, never as a capacity.

## After the owner's answers (DESIGN 27.16, 2026-11-23)

- **A signed close.** `CloseCeremony` is a `HeadCeremony` with `kind: 'close'` and `input.purpose: 'publication-close'`, whose `commitmentHash` is the publicationId. `SignedCeremony` is `HeadCeremony | CloseCeremony`; the software signer and Studio's `armAny` take either.
- **Settings in a merge.** Two heads over one tree are ordered by publication record revision, then head revision, then head hash. When a head taken does not carry settings this browser's head had signed, the local settings stay and `value.merge` names the publication in `resign` (`publication.adopt`'s merge has `resign: boolean`). `publication.prepareSign` signs them at the next revision.
- **Studio.** A published publication's settings "Save" reads the passkey first, then the dialog's "Sign" signs. Home shows "Sign again" for a publication in `resign` during that session.
- The tests and counts below predate this. Core now has 526 tests, protocol 796, adapters-browser 117, the CLI 215.

## Tests (software signer, synthetic, never a passkey)

Core has 509 tests, 0 failing. Adapters-browser has 116, protocol 794. `bun run check` passes in all three.

`packages/core/test/v2/one-value.test.ts` has 14 tests:

- 27.7, two browsers writing to different publications without reading each other. No entry is lost. A third browser that read in between converges.
- 27.7, both browsers writing to one publication. The fork rule keeps one order, both entries reach both browsers, and an older value changes nothing.
- A closed id against a stale value. The publication stays deleted, and the next write closes it in the other browser.
- 27.4 with one writer. A new browser gets every head signed except the last-published one, which signs on demand with one ceremony.
- 27.4 with two writers. A third browser finds two heads without proofs, and one after the other browser writes again.
- A proof that does not verify is dropped. The publication is taken without it and signs on its first share.
- A head that cannot be related makes the copy `ahead`. A publish signs without writing, and Save offers nothing.
- A read that changes nothing leaves a prepared publish ceremony valid.
- First visit to first entry is one ceremony after the founding. A second publication through its first entry is one more.
- At the cap, a full value takes a larger entry that evicts several old ones. The write is offered and fits the budget. The copy is current in the writer, in a browser that holds more than the value carries, and in one that holds as much.
- Rule 6. An offer of 0 publishes with `write: null`, the copy is `unsupported`, a read keeps it so, and the next write that succeeds makes it current.
- Deleting an entry: one ceremony signs it and the copy is current; the other browser drops it once that head's proof travels.
- Deleting a never-published publication and a draft. The copy stays current.
- A rename. Save returns a `sign` ceremony and writes the new title.

`credential.test.ts` has 2 tests:

- A second passkey at epoch 1 makes the copy stale. A Save to the new passkey writes the whole value with its key history and leaves the copy alone.
- Retiring the founding key. Its proofs count as none here. An older value's proofs by that key are dropped. A Save carries none of them. Another browser adopts the newer key history and drops the founding key's proof it held. Re-signing with the remaining key works, and that proof travels to the other browser.

Ported tests that still pass:

- `first-publish`: reload, receipt replay, and a ceremony refused after it wrote, which leaves the copy stale.
- `publish`, `adopt` (value.merge with a value holding only its fixed part, an unrelated head, a damaged value, another publisher's value), `carry`, `bounded` (the 301st edition at a 900 B offer), `expiry`, `expiry-settings`, `expiry-store` (18), `backup-v2` (35).

## Departures from section 27

1. **Copy state per credential is not tracked** (the brief allowed this). A Save to another passkey does not change the copy state.
2. **`value.merge` adopts a newer key history itself, when it keeps this browser's signing key active (29.5).** 27.11 says retiring and adding stay as built. A browser whose signing key another device retired is `ahead` with `unread: 'retires-this-key'` until it signs in again (Studio's gate stores the value's later epochs before the merge, so a new sign-in holds the whole history). Without this, a browser that unlocks after another browser added or retired a key would stay `ahead` forever, or would roll the key history back on its next write. A diverged history makes the copy `ahead`.
3. **Proofs are judged against this browser's own key history.** A proof by a key that only a history this browser lacks names is dropped. This is moot once item 2 has adopted the newer history.
4. **`publication.delete` of a never-published publication closes nothing.** It was never in any value, and closing it would show "Save" after deleting a blank publication.
5. **Expired entries are not a reason for stale.** Two older checks in `settleCopy` are dropped: "pruned here but carried live" and "live here but listed as an expired stub". Each device prunes by its own clock, and `holdsMore` keeps only deleted entries.
6. **Save signs a waiting rename only for the first publication, by publicationId,** when several wait. The others still show "Sign".
7. **`publisher.addCredential` and `publisher.retireCredential` mark the copy stale** in core (`credentials.ts`), so home shows "Save" until the next write.
8. **Every refusal of `edition.publish` or `ceremony.commit` whose `written` was true marks a current copy stale** (`wroteUncommitted`, S3). The passkey then holds a value this browser did not commit. This covers every reason: the staleness reasons, `ceremony-not-found` (a reload, or a ceremony replaced since: one this browser no longer holds is taken as one to its own passkey), `ceremony-of-another-preparation`, and a proof that fails verification. Only a signed edition kept for `retry-commit` after a storage error is left alone. The commit moves the identity serial and the project revision, so the refused ceremony, and any other prepared before it, is prepared again.
9. **`unsupported` stays after a read.** Only a write that succeeds clears it. A read refused under MP2-202 (DESIGN 29.9) moves it to `ahead`: "never reset" is read as never moved toward a write, and `unsupported` would let a later write with a larger offer replace the unreadable bytes.
10. **A proof in a value that fails verification is dropped,** and the publication is taken as a head without its proof. Refusing the publication would leave every browser that reads the value `ahead`, the writer included, with no write that could ever replace it. 27.3 says a present proof "verifies"; it does not say what a failure does.
11. **The software signer (`signer/software.ts`) signs head ceremonies only.** A CLI never saves, because it has no large blob.

## Deleted

- Operations: `publication.addKey`, `publication.prepareDelegation`, `publication.prepareClose`, `identity.merge`, `publication.merge`, `identity.value`.
- Ceremony kinds `delegate` and `close`.
- `PublicationKey`, `IdentityEntry`, `KeySummary`, `KeyReadiness` and the per-log `passkey` and `authorityChain`.
- Code: `relateChains`, `retiredHere`, `unionEntry`, `chainFor`, `keyKind`, `descriptorOf`, `identityValue`, `valueFor`, `publicationValueOf` (`v2/pointer.ts` became `v2/value.ts`) and `settleCopy` and `markCopy`.
- Refusals `delegation-mismatch`, `retired-key`, `key-listed`, `no-key`, `already-delegated`, `key-not-delegated`.
- Delegation types in the browser schema.
- `linked.test.ts`, and the API fixtures of the removed operations.
- `publication.update`'s `keyName`.

`grep -ri delegat packages/core packages/adapters-browser tests/api-fixtures factory/protocol-v2/api.schema.json factory/protocol-v2/operations.json` finds nothing.

## What the next workers will need to change

- **apps/web**
  - `gate.ts`: `mergeIdentity` and `mergePublication` become one `value.merge` call. The publication-handle sign-in path goes (`unpackPublicationValue`, `verifyDelegations`), and `unpackIdentityValue` becomes `unpackValue`. `storeLater` is now redundant but harmless.
  - `credentials.ts`: `writeIdentityValue` becomes `value.prepareSave { credentialId }`, then a get() with its `challenge` and `write`, then `ceremony.commit { proof: null }`.
  - `PublishDialog.svelte`: no `key` stages. The ceremony is always present.
  - `Home.svelte`, `shelf.ts`, `notices.ts`: no `key` or `passkey` on items. Show "Save" from `identity.read().passkey === 'stale'`, and prepare `publication.prepareSign` for `log.signed === false` before enabling share.
  - `SettingsDialog.svelte`: `publication.delete` with no prompt, and no `keyName`.
  - Also `local-keys.ts`, `passkey-name.ts`, `forget.ts`, `start.ts`, `Gate.svelte`, and `docs/operations.ts` (operation descriptions).
  - `VALUE_BYTES` should become 524,288 to match `value.merge`'s param bound: `Math.ceil(524288 * 4 / 3)` characters.
- **packages/cli**: `cli.ts`, `surface.ts` and `vault.ts` call removed operations or the publication-key mode (`holds: 'publication'`). The CLI's signer gets only `publish` and `sign` ceremonies.
- **tests/e2e**: `bridge-publish.ts` and `expiry.ts` use removed operations. The journeys 27.11 lists go (`replace-passkey.ts`, `retired-key.ts`, `linked*.ts`), and `one-value.ts` is new.
- **packages/reader**: another worker changed it in 075b3dc on this branch. Core does not touch it.

## Not verified

- Anything in a browser: no Studio, journey or real-device run. Everything above uses software keys over fake-indexeddb.
- A real 512 KB value. No test packs above about 130 KB. The bound comes from `Math.min(budget, VALUE_BYTES_MAX)` in `v2/value.ts` and the protocol's packer; it was not exercised at the cap.
- Packing time at the cap (27.8).
- `authority-changed` on a sign or save commit has no test of its own (inferred from the code: it uses the same check as `identity-moved`).
- Key-history adoption in `value.merge` writes authority state taken from an unsigned value. Every epoch's signatures are verified from epoch 0 first. It is listed for independent review.
- The CLI, apps/web and tests/e2e do not compile against this API yet.

## Commits

- f0e6323: adapters-browser schema and database name
- 27c7d31: core switch, schema, catalog and fixtures
- 58b168a: this file
- the commit after it: proofs that fail are dropped, Save releases the ceremony it could not use, and two tests
