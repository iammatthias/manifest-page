# Release review before the first deploy (2026-11-23)

Reviewed commit: `6e5aeb24719bcac8157dba909aa09df446534680` (main). The theme build widens the branding record after this commit. That change is not reviewed here.

This is a review. No product code was changed. Every run used software keys or Chromium's virtual authenticator with the synthetic large blob. Nothing here is a real passkey, provider, sync or device.

## Verdict

Do not make the first deploy from this commit. Ten high findings are confirmed by runs, and AGENTS.md blocks release on any high finding. No finding lets someone with no key make a link that verifies as another publisher: about 200,000 mutated links and every cross-publication, cross-publisher, cross-purpose and cross-origin replay were refused.

The weak side is the passkey value and everything that trusts it. The value is unsigned, and the merge takes heads, settings, deletions, key history and revisions from it. Anyone who can hand a browser a value (a sync provider, another device's bug, a holder of a retired key) can plant content the person's next tap signs, delete publications for good, or wedge a publication.

The required independent Codex review did not run. Claude reviewers do not close that gate.

### What must be settled before the first deploy

These change signed bytes, packed bytes, or what deployed code accepts, or they are behaviour of the first deployed code that later code cannot repair. Each is detailed below.

1. **M1**: what a `publication-close` signs and which keys may close. Today a retired key closes any publication for good.
2. **L2**: the reader still verifies version 1 bundles. Whatever the deployed reader accepts stays accepted.
3. **L3**: nothing signs a bare epoch 0 or ties the head to the publisher record. Each fix is in the head preimage or the verifier's rule; L3 lists the options and what each pins.
4. **V1**: no upper bound on the head revision in the value reader or the head schema.
5. **V2**: a value this code cannot read (a future format 7, a damaged value) is overwritten by the next write. The first deployed code must already refuse to write over it.
6. **S4**: an old tab keeps writing the passkey after a newer build takes the database. Tabs running the first build cannot be patched later.
7. **L1**: a retired key makes verified links for ever, with any dates and a longer forged key history. No format change fixes it. The owner should accept it in writing, and Studio should not present retiring as revocation.
8. **M6 / V3**: entry deletions are unsigned. Known in DESIGN 27.16 as the owner's decision; signing them later is a format change.
9. Optional format tightenings that are permanent if wanted: the external image address form (R3), a covered newest leaf in a bare head (V4), item and publication count limits (L5, V5, V6), version 1 records inside format 4 (L2).

Everything else is code-only and can follow a deploy, though the high ones (M3, M2, M4, M5, B1, B2, S1) still block under AGENTS.md. M3 is the most serious of these. No format change is known that closes it (see M3), so it is not in the list above, but the value's design rests on it.

## Who reviewed, and what each covered

- **Codex did not run.** `codex exec` (codex-cli 0.171.0) answered: "You've hit your usage limit ... try again at Nov 28th, 2026 8:53 PM." The trail says 27 November. No other non-Claude CLI is installed (`gemini`, `opencode`, `aider`, `cursor-agent`, `amp`, `ollama`, `llm`, `copilot`: not found), so every reviewer was a Claude model.
- **Ten fresh reviewers**, each in its own clone of the reviewed commit, none given another's conclusions or the builders' reasons. Model identifiers are as each reviewer reported them.
- **Coordinator**: claude-fable-5-2. Reran the repro behind every finding in the High, Medium and Low sections and read each cited line in a clone of the reviewed commit, except the items marked "reported, not rerun". A finding is listed as confirmed only when the rerun printed the output quoted. The section of the builders' questions mixes these reruns with the reviewers' own negative results, which the coordinator did not rerun one by one; it says which is which.

| Lane | Model | Covered |
| --- | --- | --- |
| link-a | claude-opus-5-5 | format 4 walk, codes, expiry, formats accepted, fuzz, WebAuthn checks |
| link-b | claude-sonnet-5-5 | the same, blind |
| value-a | claude-opus-5-5 | format 6 bytes: inflate, CBOR, structure, pack and unpack, capacity |
| value-b | claude-sonnet-5-5 | the same, blind |
| merge-a | claude-opus-5-5 | `value.merge`, closes, key history, forks, arithmetic |
| merge-b | claude-sonnet-5-5 | the same, blind |
| render | claude-opus-5-5 | content policy, headers on every route, fragment leak, drafts, external images (headless Chromium) |
| backup | claude-sonnet-5-5 | backup import and restore, CLI project file |
| worker | claude-sonnet-5-5 | per-host routes and headers on the production build, RP ID, generated config, endpoints |
| studio | claude-opus-5-5 | storage inventory, Remove, bridge, ceremonies, update path (headless Chromium, virtual authenticator) |

Tools: `bun test` and bun scripts, curl, headless Chromium 1243 over CDP against a build of the reviewed commit served on port 8931, `wrangler dev` on the production bundle, a local HTTPS image host.

Proof scripts are under `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/review/<lane>/`. That folder is temporary, so each finding quotes the inputs and the output lines that carry it.

Tags: **PERMANENT** means the fix changes signed bytes, packed bytes, a signing preimage, or what a deployed verifier or reader accepts. **CODE-ONLY** means it can be fixed after a deploy without a format change.

---

## High

### M1. A close signed by a retired key deletes a publication for good (PERMANENT)

- **Inputs.** Key history: K1 founds, K2 is added, K1 is retired. K1's holder then signs a `publication-close` proof over a publication id and puts it in a value.
- **What happens.** `value.merge` removes the publication, its log, rows and unpublished drafts. The browser's own next write carries the close on. A later honest value listing the publication open changes nothing, and adopting a link of it is refused ("This publication was deleted.").
- **Proof.** merge-b `mb5.test.ts`: `merge {"closed":1}`, `publications before ["Zine","Notes"] after ["Zine"]`, `drafts after GONE: ... no such draft`, `closed in owner's own next write: [ "VYQvMK by m7Vjzj" ] K1 m7Vjzj`. merge-a `review-q3.test.ts`: `B reads the retired key holder value: {"closed":2}`, `B shelf after: []`, `owner browser: {"closed":2} []`, `honest value after: {"passkey":"stale"} []`.
- **Fault.** `packages/core/src/v2/merge.ts:719-721` verifies closes under every key the history ever named. The close's signed content is only the publication id, so nothing orders it against the retirement. DESIGN 27.16 chose this rule and listed it for review.
- **Smallest fix.** Accept a close only from a key active in the last epoch the browser holds, keep closes already taken, and have a retirement name or re-sign the ids already closed. To let a retired key's earlier close stand, the close must commit to its epoch, which changes the signing preimage.

### M3. An unsigned value plants entries, publications and settings that the next ordinary tap signs (CODE-ONLY; no format fix known)

- **Inputs.** The author's own value with one more entry appended and `proof: null`; or a new publication (its id is the hash of the publisher id and any seed); or the same tree under a publication record with a higher revision and other settings.
- **What happens.** The merge takes it with `passkey: "current"`. The shelf lists the planted item like the person's own. The next Sign, Save or publish signs a head over it, and its link verifies in the reader. A planted settings record replaces a signed head, drops its proof, and the next entry inherits its expiry.
- **Proof.** merge-a `review-q1.test.ts`: `shelf after read: [ "A1", "FORGED BY PROVIDER" ]`, `LINK of forged entry verifies: FORGED BY PROVIDER signed by key 2TmCKWp5`; `proof before true proof after false record title Renamed by provider expiry 86400`, `signed link now names title: Renamed by provider expiry 86400`. `review-q1b.test.ts`: `shelf [ "Zine", "Planted (unsigned)" ]`, `planted link verifies`. merge-b `mb1.test.ts` (`titles after [ "A1", "EVIL" ]`, `after sign {"signed":true,"size":2}`) and `mb7.test.ts` (`Z3 expiresAt 2026-11-22T10:00:17.000Z`, one day after creation).
- **Fault.** `packages/core/src/v2/merge.ts:469-504` takes a head with `authorization: null`; `:368-371` orders heads over one tree by record revision, so an unsigned head replaces a signed one; `:120-124` (`carries`) takes a record two revisions on as carrying the local settings. Nothing in the merge result or the ceremony names what arrived unsigned.
- **Smallest fix.** In format 6 an honest newest head and a forged one both arrive without a proof (27.4), so merge code cannot tell them apart. Code-only: never let an unproven head replace a held proven one or win a fork, keep the last proven head as the base, and show the person the entries and settings they have not signed before the prompt.
- **No format fix is known.** One reviewer proposed that the head proof's challenge also cover the value it is written with, and tagged that PERMANENT. The other tagged the finding CODE-ONLY. The coordinator's reading (reasoned, not run): that proposal does not help, because the case to distinguish is a head that arrives with no proof at all, and a proof that is absent can commit to nothing. Carrying the previous proven head beside the newest one (an option weighed in 27.4) would give every reader a signed base; that adds to the value and would be a later format. So M3 is tagged CODE-ONLY, and the owner should know the mitigation is a confirmation, not a proof.

### M2. A retired-key holder forks the key history and a browser that is behind adopts it (CODE-ONLY)

- **Inputs.** A browser holds epochs 0 and 1. The honest epoch 2 retires K1. K1's holder signs a competing epoch 2 that adds its own key.
- **What happens.** The browser adopts the forged history: the retired key is active again and the adversary's heads count as signed and export with no prompt. After it reads the honest history its copy is `ahead` and Save offers nothing.
- **Proof.** merge-b `mb3.test.ts`: `B active keys after ["E4GIob","HLdPlg"] K1 HLdPlg K2 4QNdXQ K3 E4GIob`, `prepareSave ... credential asked = K1(retired)`, `B reads honest e2 {"passkey":"ahead"}`, `B prepareSave after {"ceremony":null}`. merge-a `review-q2b.test.ts`: `adversary publication on B: Adversary zine signed true`, `B exports it with no prompt: verifies`.
- **Fault.** `packages/core/src/v2/merge.ts:594-606`, `:708-713`: any longer chain that verifies is adopted. An epoch needs one approval by any key active in the previous epoch.
- **Smallest fix.** Adopt a longer history only when this browser's own signing key stays active in it, and ask the person on the first read of a diverged history.

### M4. A crafted run raises the fork point and the browser loses its older entries from the tree (CODE-ONLY)

- **Inputs.** The browser holds E1 to E3. The value has the same size, a higher head revision, no proof, and a run `from: 2` with a random peak and the browser's real E3 as the one carried entry.
- **What happens.** `chained` finds the same edition at sequence 3, so the fork point is 3 and nothing is republished. The head now covers a garbage prefix. Links to E1 and E2 can no longer be made, the next write spreads the head, and the honest value never wins back.
- **Proof.** merge-b `mb2.test.ts`: `"forks":[{"kept":"other-browser","forkPoint":3,"republished":[]}]`, `export E1 after ERR ... INVALID_PROOF ... the inclusion path does not reach the head root`. `mb12.test.ts`: `Q7 honest browser C reads it -> {"forks":[["other-browser",3,0]]} C head rev 1000001`, `honest old value re-read by C -> []`.
- **Fault.** `packages/core/src/v2/merge.ts:362-363` (DESIGN 27.15 item 21 flagged it), `:536` (revision alone wins a fork), `packages/protocol/src/v2/carry.ts:282-286` (an even `from` binds `previous` to nothing).
- **Smallest fix.** Raise the fork point only where the remote subtrees up to that sequence equal this browser's own.

### M5 / V1. Head revision 2^53-1 wedges a publication everywhere, and a merge that throws midway is not atomic (reader bound PERMANENT, merge CODE-ONLY)

- **Inputs.** The author's value with one publication's `revision = 9007199254740991` and `proof: null`.
- **What happens.** The merge takes it. Sign fails with `INTERNAL_ERROR value-unpackable`, publish with `INVALID_ENCODING`, on every retry. Save still works, so an honest write to another publication spreads it. In a fork it makes `value.merge` throw `storage-input` after earlier publications merged and before later ones, with the copy left `current`.
- **Proof.** Found by four reviewers. merge-b `mb7.test.ts`: `rev 9007199254740991`, `sign 0 ERR ... only safe integers are encoded` three times. merge-a `review-q6c.test.ts`: `B reads A's honest write ... B Zine rev 9007199254740991`, `B prepareSign Zine: value-unpackable`, `B Save: save`. value-a `zz-review-erase.test.ts`: `a third browser that signs in: cannot publish`. merge-b `mb13.test.ts`: `poison last: THROWS ... | first ["N1","N2"] -> ["N1","N2","EXTRA"] | last ["E1"] -> ["E1"] | copy current -> current`.
- **Fault.** `packages/protocol/src/v2/value.ts:500` (`nat(fields[0])`, no upper bound), `packages/core/src/v2/merge.ts:370`, `:536`, `:671-753` (steps commit separately; `settle` is skipped on a throw).
- **Smallest fix.** Bound the revision in the value reader and the head schema (reject, never clamp). Never let an unproven head win on revision. Catch failures per publication, count them as `needs`, and always settle the copy state.

### V2. A value this browser cannot read is overwritten by its next write (CODE-ONLY, must be in the first deploy)

- **Inputs.** The passkey holds two publications. A browser reads the value with format byte 7, or cut short by 5 bytes, or with one bit flipped, then publishes.
- **What happens.** The read fails with a structured error and the copy state becomes `stale` or stays `current`. The publish writes, and the passkey then holds only that browser's publication. A read that ended `ahead` or `unsupported` is also reset to `stale`.
- **Proof.** value-b `zz-review-rule6.test.ts`: `passkey holds [ "Zine(2)", "Notes(1)" ]`, `B reads it -> INVALID_ARGUMENT/UNSUPPORTED_VERSION | B copy state: current`, `after B publishes one entry the passkey holds [ "Mine(1)" ]`. value-a `zz-review-erase.test.ts`: `ahead, then a format-7 read: stale`, `unsupported, then a format-7 read: stale`. Studio's capacity rule: `after reading a 500000-byte unreadable value: proven 0 offer 131072 cannotSave false`.
- **Fault.** `packages/core/src/v2/merge.ts:696-699` ("it holds nothing this browser could lose"), `apps/web/src/studio/capacity.ts:84-87`, and `apps/web/src/studio/gate.ts:228` (`unpackValue(value).catch(() => null)` turns a damaged value into the sign-in with no value; read, not driven in a browser).
- **Smallest fix.** Treat `UNSUPPORTED_VERSION`, and any non-empty value that does not unpack, like `bytes: null`: the copy is `ahead` and no write is offered until the person chooses to replace it.

### B1. A restored file replaces a signed log with an unsigned one (CODE-ONLY)

- **Inputs.** A backup for the victim's publisher, built from public data, whose log has `authorization: null` and one extra entry with `<script>` in its document; inventory and checksum resealed.
- **What happens.** Merged over a signed two-entry log with no conflict shown. The forged document is stored. The person's next publish signs a head whose chain includes the forged entry.
- **Proof.** backup `zz-forge2.test.ts`: `before {"size":2,"signed":true}`, `preview conflicts [] diagnostics ["backup-holds-no-passkey"]`, `apply ok true`, `after {"size":3,"signed":false,"needsSignature":true}`, `hostile document record stored in the browser: true true`, `victim publishes four: verifies; size 4 previous===forged true`.
- **Fault.** `packages/core/src/backup/logs.ts:171-173` accepts an unsigned head whenever a row exists; the `extends` case at `:256` writes it over the signed state, against the comment at `:210`. Version 2 documents in a backup get no content-policy check.
- **Smallest fix.** Never replace a held signed log with an unsigned one; refuse with a visible conflict. Run the content policy over every restored document.

### B2. Restoring an older backup revives a closed publication and drops its close from the value (CODE-ONLY)

- **Inputs.** Close "Gone", restore a backup in which it is open, publish to another publication.
- **What happens.** "Gone" is back with its log and drafts, and the value written lists it open with no close. In the reverse case a genuine close arriving in a backup only hides the publication; its log and rows stay stored.
- **Proof.** backup `zz-closes2.test.ts`: `CONTROL value: pubs=["Keep"] closed=1`, `REVIVE preview conflicts: []`, `REVIVE value: pubs=["Keep","Gone"] closed=0`, `NEWER visible publications: 0  log rows still stored: 1 rows 2`.
- **Fault.** `packages/core/src/backup/import.ts:368`, `packages/core/src/backup/logs.ts` (`planLogs`), and `packages/core/src/v2/value.ts:175`, which filters out a close whenever a log for that id exists.
- **Smallest fix.** Skip logs, rows, publications and drafts whose id is closed here or in the file, delete local data when a close arrives from a file, and stop `value.ts:175` dropping a close.

### S1. "Remove from this browser" says publications stay on the passkey when another device has overwritten them (CODE-ONLY)

- **Inputs.** Device C publishes C2. Device A publishes A2 without reading first, so its write replaces C's value. C removes Studio.
- **What happens.** C's copy state still reads `current`, the dialog says "Drafts here are deleted, and publications stay on your passkey.", and after Remove and sign-in C2 is in no Studio.
- **Proof.** studio `remove-loss.ts`: `C copy state now: current`, `C Remove dialog says: Drafts here are deleted, and publications stay on your passkey.`, `C after Remove and sign-in lists: ["No. 2 · A2","No. 1 · A1"]`.
- **Fault.** `apps/web/src/studio/forget.ts:113-123` trusts the local copy state, which cannot see another device's write; `apps/web/src/studio/RemoveDialog.svelte:73`.
- **Smallest fix.** Read the passkey and merge before offering Remove, or say only what this browser last wrote and offer a backup.

### L1. A retired key keeps making verified links, with any dates and a longer forged history (a decision that becomes permanent)

- **Inputs.** Founding key F, later retired. Its holder signs a new head for an existing or new publication and attaches a key history cut before the retirement, or extends that history with its own keys.
- **What happens.** The reader verifies it under the publisher's fingerprint. The forged history can show a higher key list number than the real one. No date is checked against any other.
- **Proof.** link-a `q1-retired-key.ts`: `F forges existing publication "Field Notes", chain cut to epoch 1, head revision 9999, dated 2031: verified | file: verified`, `same publisher fingerprint as real link: true`, `Key list number = 0` against the real link's 2. link-b `q1b.test.ts`: `forked 4-epoch history made from stolen K ... verified epoch=3`. `q1c.test.ts`: `K-signed head dated 2030 (long after K retired ...): verified`, `key2-signed head dated 2000-01-01 (26 years before key2 existed): verified`. Control: the same head under the full chain is `INVALID_AUTHORITY@/authorization/keyId`.
- **Fault.** `packages/protocol/src/v2/link.ts:203-211`: the signer must be active only in the last epoch the link itself carries. DESIGN 27.11 accepts that old links keep verifying; it does not state forged entries, forged histories or the missing date checks.
- **Smallest fix.** None inside the format without a shared state authority. Code-only: the reader remembers the newest key list seen per fingerprint and says when a link carries an older or different one. Otherwise the owner accepts it in writing.

---

## Medium

### L2. The deployed reader still verifies version 1 bundles (PERMANENT)

- **Proof.** link-a `q6-formats.ts`: `v1 conformance bundle link (#p=) [formatOf 1]: verified`, `v1 conformance bundle file (.manifest gzip) [formatOf 1]: verified`, `v1 bundle signed now (#p=): verified`. Also a format 4 link whose edition names a version 1 PublicationRecord with `rssEnabled: true` verifies.
- **Conflict.** DESIGN 27.2 and MP2-002 say there is one format and the reader keeps no version 1 path. `factory/amendments.md:28` says "The reader still opens older links". The code follows the amendment. AGENTS.md calls such a conflict a defect.
- **Fault.** `packages/reader/src/source.ts:38-41` (`formatOf`), `packages/reader/src/run.ts:40`.
- **Smallest fix.** Send every source to the format 4 verifier so anything else is `UNSUPPORTED_VERSION`. This also fixes L6.

### L3. With a bare epoch 0 nothing signs the publisher record or epoch 0 (PERMANENT)

- **Inputs.** Any link signed by the founding key with its chain cut to epoch 0. Change the publisher's `createdAt`, epoch 0's `createdAt`, or the founding `credentialId` (in the publisher record, epoch 0 and the proof together).
- **Proof.** link-a `q2-bare-epoch0.ts`: `publisher.createdAt -> 1970: verified`, `epoch0.createdAt -> 1999: verified`, `founding credentialId ... -> other bytes: verified`, each with the same entry id and a different key list id. Controls: `other key as founding key, victim fingerprint kept: rejected:INVALID_AUTHORITY`, `signature by another key: rejected:INVALID_SIGNATURE`. An approved epoch 0 can have its approval stripped and then verifies with changed members.
- **Effect.** No one can sign as another publisher. One link becomes many, and the same gap lets a value with a changed epoch 0 force a browser's copy to `ahead` (M8).
- **Fault.** `packages/protocol/src/authority.ts:138-142`; the Head in `packages/protocol/src/v2/types.ts` commits to no publisher hash.
- **Fix options, and what each pins** (reasoned from the record shapes and the runs above, not built):
  - The publisher record's hash in the Head pins the publisher record (its `createdAt` and founding key). It does not pin epoch 0's own `createdAt`: the run changed that member with the publisher record intact and the link verified.
  - Epoch 0's authority hash in the Head pins both, since epoch 0 names the publisher record. Epoch 0 never changes, so no head needs re-signing when a key is added or retired.
  - The last epoch's authority hash in the Head pins everything but forces every head to be re-signed on each key change (27.4), and does not stop L1.
  - Requiring the epoch 0 approval in links pins both and costs the founding prompt that 24.12 item 1 removed.
  - Whatever is chosen, the founding `credentialId` inside the proof stays outside every challenge, so no consumer should trust it from a link.

### M6 / V3. Unsigned deleted hashes delete held entries (signed deletion would be PERMANENT)

- **Proof.** merge-b `mb9.test.ts`: `merge {"deleted":2}`, `after [ "<deleted>", "<deleted>", "A3" ]`, `after honest value [ "<deleted>", "<deleted>", "A3" ]`. value-a: `forged deletion of A2 -> merge {"outcome":"merged","deleted":1,"passkey":"current"}`.
- **Fault.** `packages/core/src/v2/merge.ts:555-560`, `packages/protocol/src/v2/value.ts:518-520`. DESIGN 27.16 leaves this to the owner.
- **Smallest fix.** A signed deletion like the close; or, code-only, a deleted hash from a value hides the row and keeps the record until confirmed here.

### V4. The newest entry's hash is unbound in a bare head (format option PERMANENT, core option CODE-ONLY)

- **Proof.** value-a `zz-review-erase.test.ts`: `bare forged last: merge {"outcome":"merged","needs":0,"passkey":"current"}; published; new edition 3 previous=q6urq6urq6ur... | A reads it: {"outcome":"merged","needs":0,"forks":1,"passkey":"stale"}`. The control with the genuine `last` gives `forks:0`. The reviewer also reported the protocol reader accepting the replaced `last` under a genuine proof; the coordinator saw only the core lines.
- **Fault.** `packages/protocol/src/v2/value.ts:509-513`.
- **Smallest fix.** Require a run or stub covering the newest leaf when size is above 0, or have core treat a bare `last` as unverified and never build on it.

### M7. An expired stub hides an unexpired entry in a fresh browser (CODE-ONLY)

- **Proof.** merge-b `mb12.test.ts`: `(b) fresh browser reads stub [ "A1", "<pruned>", "A3" ]`, `(b) then honest value with the entry live -> {"outcome":"merged","changed":1} [ "A1", "<pruned>", "A3" ]`. A browser that already holds the entry keeps it.
- **Fault.** `packages/core/src/v2/merge.ts:222-228`.
- **Smallest fix.** A stub row from a value is not final: when a later value carries the live record and the clock says live, restore it.

### M8. A crafted value forces the copy to `ahead` (CODE-ONLY)

- **Proof.** merge-b `mb8.test.ts` and `mb13.test.ts`: a garbage tree, another publisher's value, or a bare epoch 0 with another `createdAt` each give `"passkey":"ahead"` and `prepareSave: NONE`. A good read clears it.
- **Smallest fix.** Treat a history that differs only in a bare epoch 0's `createdAt` as the same history; the rest follows from L3.

### L5 / V5. A few kilobytes cost seconds and hundreds of megabytes before refusal (CODE-ONLY unless the bound tightens the format)

- **Proof.** link-a `chunks.ts`: `frame 8350503 B, file 8658 B: rejected SIZE_LIMIT ... | 1529 ms | rss +636 MB`. value-a: an 8,168-byte value reached `255328256 maximum resident set size` in the coordinator's rerun; the reviewers measured up to 2.2 GB (link) and 1.13 GB (value) for other item types.
- **Fault.** `packages/protocol/src/v2/pack.ts:74`, `packages/protocol/src/v2/value.ts:543`, `packages/protocol/src/v2/carry.ts:330`: `maxItems` is the byte length, and size is checked after the whole structure is built.
- **Smallest fix.** A real item bound, or check the top-level shape before decoding the lists.

### V6. Fake unsigned publications make the merge quadratic (CODE-ONLY; a count limit is PERMANENT)

- **Proof.** value-a: `2000 fake publications: 84916 B, value.merge 20228 ms, added 2001, copy current`. value-b measured a factor of four per doubling.
- **Fault.** `packages/core/src/v2/merge.ts:441` reads the identity once per publication.
- **Smallest fix.** Read the identity once per merge.

### B3. A backup's settings and copy state are taken on trust (CODE-ONLY)

- **Proof.** backup `zz-misc.test.ts`: `Q2 settings title local vs signed HOSTILE TITLE | HOSTILE TITLE`, `Q2 next signed publication record title HOSTILE TITLE revision 2`. A fresh browser that restores reports `passkey: current`, where the contract (`factory/handoff/one-value.md`) says a restore leaves it `stale`.
- **Fault.** `packages/core/src/backup/import.ts` (`planNew`), `packages/core/src/backup/parse.ts:179`.
- **Smallest fix.** Take settings from the signed publication record or show the difference, and set the copy to `stale` on every restore.

### S2. The bridge's approval runs after the passkey has signed and written (CODE-ONLY)

- **Inputs.** A same-origin script prepares a publish and performs the `get()` itself; the person declines the confirm that follows.
- **Proof.** studio `decline.ts`: `get() returned, written = true (... no confirm has been shown yet)`, the confirm reads only `Sign edition.publish with your passkey?`, `edition.publish after decline: ... Nothing was signed.`, `passkey value now carries the declined entry: true`, a second browser lists `No. 2 · CANARYDECLINED`, signs it on its first share tap, and `reader on declined entry: verified`.
- **Fault.** `apps/web/src/studio/write.ts:97`, `apps/web/src/bridge/bridge.ts:73-81`. HUMAN-AGENTS MP-ACT-004 asks the approval to name the publisher, operation and content and to gate the credential operation.
- **Smallest fix.** The bridge performs the `get()` after a Studio-drawn review and never takes a caller-made proof; a decline after a write marks the copy stale.

### S3. A prepared write is not withdrawn when its ground moves (CODE-ONLY)

- **Proof.** studio `extras.ts`: a bridge `edition.prepare` replaces the held ceremony, the tap still writes (`blob 539 -> 629`), the dialog says "Not published", and the copy stays `current`. `stale-tap.ts`: another tab deletes E2, `A button state after B changed: enabled`, the tap writes `["E1","E2","E3-SHOWN"]`, and the screen says "The draft changed. Try again."
- **Fault.** `packages/core/src/v2/edition.ts:368-369`, `packages/core/src/v2/publication.ts:246` (refused before `wroteUncommitted`); the dialogs do not listen on the store's BroadcastChannel.
- **Smallest fix.** Mark the copy stale on every refusal that follows a `get()`, disarm prepared buttons when the channel announces a change, and correct the message.

### S4. An old tab's armed button still writes the passkey after a newer build takes the database (CODE-ONLY, must be in the first deploy)

- **Proof.** studio `old-tab.ts`: `newer build opens the database: upgraded to 99`, `old tab button: still enabled`, `passkey value changed by the old tab: true`.
- **Fault.** `packages/adapters-browser/src/storage/database.ts:193` closes the database only; `apps/web/src/studio/update.ts:23-27` never reloads a visible tab.
- **Smallest fix.** On `versionchange`, disarm every prepared ceremony and show a reload line.

### R1. External image bytes are never checked against the signed size (CODE-ONLY)

- **Proof.** render `run-bomb.ts`: `bomb 20000x20000 (400 MP), 48685 bytes on the wire`, `state/naturalWidth verified 20000; peak chrome RSS 2445 MB`. With `externalImages: "open"` this needs no tap.
- **Fault.** `packages/reader/src/external.ts:73-75`, `packages/reader/src/external-view.ts:44-56`.
- **Smallest fix.** After the hash matches, read the header and require type, width and height to equal the signed values.

### R2. Studio reads an external image body without bound (CODE-ONLY)

- **Proof.** render `apps/web/scratch-external.test.ts`: `result {"refused":"This image is over 20 MB."} MB read before refusing 200`. The fetch starts with no click when an image node appears in Writing mode.
- **Fault.** `apps/web/src/studio/treatments.ts:202-203`.
- **Smallest fix.** Use the reader's streaming bound from `packages/reader/src/external.ts:27`.

### W1. The binding guard is a denylist and ignores `workers_dev` (CODE-ONLY)

- **Proof.** Coordinator's run in a scratch clone: the production profile with `"workers_dev": true` and `"ai": { "binding": "AI" }` builds with exit 0, and `dist/server/wrangler.json` has `workers_dev True ai {'binding': 'AI'}`. The worker lane showed `kv_namespaces`, `d1_databases`, `r2_buckets`, `images`, `queues` and `durable_objects` do fail the build.
- **Fault.** `apps/web/src/sw/build.ts:15-28`.
- **Smallest fix.** Fail on any key outside an allowlist, and when `workers_dev` or `preview_urls` is not false.

### W2. Studio's passkey scripts are served on the reader host (CODE-ONLY)

- **Proof.** `curl http://manifest.localhost:8931/_astro/publisher.EoxK0odh.js` returns 200, as do `bridge.*.js` and the probe page script. The reader's pages do not load them and its `Permissions-Policy` denies passkey calls, so this is defence in depth.
- **Fault.** `apps/web/src/worker.ts` hands every `/_astro/*` path to Static Assets with no per-surface check.
- **Smallest fix.** Answer 404 on the reader host for assets only Studio's pages load, and drop the probe script from production builds.

### B4. The CLI reads the project file with no size limit (CODE-ONLY)

- **Proof.** Coordinator's run: a `manifest-project.json` of 50 MB of `[` made `manifest describe` reach `3885842432 maximum resident set size` in 1 s, then print "Signing key: none (not made)." with no word that the file is bad. The backup lane measured 10.8 GB for 300 MB.
- **Fault.** `packages/cli/src/store.ts:365`, `:312`.
- **Smallest fix.** Check the file size against a cap before reading it.

---

## Low

- **L4 / V7.** A crafted frame throws the module-private `Unavailable` out of `unpackFrame`. The reader reports `PROCESSING_LIMIT` with resolution `retry`; `value.merge` reports `INTERNAL_ERROR` and leaves the copy `current`. `packages/protocol/src/v2/frame.ts:176-178`, `:387`. Proof: link-a `unavailable.ts`, value-b `zz-review-unavail.test.ts`. Fix: guard `keySlot` and map any other error from the unpack to `INVALID_JSON`. A second source: a Base64url string of length 1 mod 4 passes the parameter check and `decodeBase64Url` throws a plain error, so `value.merge` gives `INTERNAL_ERROR` (value-b `zz-review-b64.test.ts`).
- **L6.** A file whose pack byte is 3 is `INVALID_GZIP` in the reader, where DESIGN 27.15 item 16 says `UNSUPPORTED_VERSION`. `packages/reader/src/source.ts:39`.
- **L7.** The packer drops a leading BOM in `clientDataJSON`. `packages/protocol/src/v2/frame.ts:291`. Such a proof is refused either way. Fix: decode with `ignoreBOM: true`.
- **L8.** An expired entry whose content fails the policy opens as `content-rejected` with "Signature valid", "Download file" and Details. `packages/protocol/src/v2/link.ts:185-187` checks content before expiry. The two link reviewers read 24.8 differently: one called this consistent with "after every other check passes", the other a breach of "one line and nothing of the entry". The body is never drawn. Fix, if wanted: test expiry before returning `content-rejected`.
- **L9.** The fingerprint on the main line is 48 bits. A 20-bit match took 13.8 s on one core; the full match was not run. `packages/reader/src/mark.ts:44-47`. Fix: show at least 96 bits.
- **V8.** The order and subset of `content` records are not checked against the packer's. `packages/protocol/src/v2/value.ts:557-572`.
- **V9.** A `createdAt` before 1970 makes `packValue` throw (`TIME 1969-12-31T23:59:59.000Z THROW RangeError protocol numbers are non-negative`), which core reports as `value-unpackable`. Shown at protocol level only; no path that puts such a time in a browser was shown.
- **M9.** Honest three-way forks converge and lose nothing, but 16 of 30 runs ended with a duplicated entry. `packages/core/src/v2/merge.ts:363`, `fork.ts`.
- **R3.** The external image address accepts loopback, private and link-local hosts and any port (`https://192.168.1.1:8443/...`, `https://169.254.169.254/...`), and `externalImages: "open"` fetches with no tap. The request is a credential-less CORS GET; the publisher cannot read the answer. `packages/protocol/src/treatment.ts:81`. Restricting the form in the schema is PERMANENT; refusing in the reader is not. Not tested from a public origin.
- **R4.** Entry text can mimic the verification line above the real one, in the same face. The coordinator looked at the 390-wide screenshot: "Signature valid · 0000 0000 0000" appears three times above the real line. `packages/reader/src/page/edition.ts:99`. Fix: draw the verdict in reader chrome outside the publication's page.
- **S5.** An unlocked Studio opens unlocked in a window opened by a page of another origin in the same tab, with `opener` set; Studio sends no `Cross-Origin-Opener-Policy`. The opener cannot read the window or reach the bridge. `apps/web/src/studio/gate.ts:56-68`. Fix: `Cross-Origin-Opener-Policy: same-origin` on Studio (not tested) and an unlock an opened window does not inherit.
- **W3.** Non-GET methods on `/_astro/*` return 200; pages return 405. Fix: one method check before every response.
- **W4.** No `Strict-Transport-Security`, `Cross-Origin-Opener-Policy` or `Cache-Control` on any shell. Zone settings could not be inspected.
- **W5.** A staging build given production host variables serves the production hostnames, including the passkey probe page. `apps/web/src/surfaces.ts:20-33`. Fix: refuse production host names in the staging profile. Reported by the worker lane, not rerun.
- **B5.** A restore brings back locally deleted drafts (backup `zz-overwrite.test.ts`: `drafts after ["new draft","old draft","two","one"]`). The backup lane also reported that `RestoreDialog.svelte` never shows the preview's notes; that part is not rerun.
- **Test.** `tests/e2e/custody.ts` fails at this commit because it clicks "Add a passkey" while the button is still disabled (studio lane).

---

## What Studio stores unencrypted (studio lane's inventory; `extras.ts` rerun, the rest reported)

- **In the browser.** One IndexedDB database, `manifest-studio-identity` version 4, in clear: drafts including unpublished ones, entry HTML and image bytes, credential ids and public keys, the user handle and credential labels, and each published link's full file (`headReceipts.outputBytes`). localStorage holds the last draft and publication ids, the persistence answer, and capacity records whose key names carry the credential id. sessionStorage holds the unlock (the publisher id). One static cache and one service worker, with no writing in them. No cookies. The reader origin in the same browser holds nothing.
- **In the passkey's value, in clear.** The publisher record and key history; each publication's title, description and branding; every carried entry's title, date, HTML and image bytes; head proofs; the hashes of deleted entries. Drafts, the user handle, labels, receipts and links stay local.
- **Two things a person would not expect.** A deleted entry's body stays on the passkey until the next write (rerun: `after edition.delete, before Save: passkey carries deleted body: true | copy: stale`). Settings that have not been signed travel in the value (rerun: `after Save, value carries unsigned description: true`). A declined or refused publish can also leave its content there (S2, S3).
- **Not covered.** The inventory after adding a second passkey, and titles of expired entries.

## The builders' questions

An answer that cites a finding id (L1, M3, and so on) rests on output the coordinator reproduced. The other answers are the reviewers' own runs, mostly negative results, reported and not rerun, except the signed hostile-HTML cases, the address list of R3 and the per-host asset checks, which the coordinator also reran.

- **A link by a retired key under a history cut before the retirement:** verifies (L1). Without the key, a holder can only re-pair an old head with a prefix where its signer was active, which is the old link.
- **Bare epoch 0:** L3. Nobody else can show the same fingerprint.
- **A head replayed under another publication, publisher or origin:** refused in every case tried (`INVALID_PROOF`, `MISSING_CONTENT`, `INVALID_HASH`, `INVALID_AUTHORITY`, `WRONG_ORIGIN`). 6,006 grafted Merkle paths and 5,434 head swaps: 0 accepted. Close, authority, key-accept and snapshot proofs are not accepted as head proofs, or the reverse.
- **Origin and RP:** the verifier requires the exact Studio origin and `rpIdHash` of the Studio host. Production and staging links fail on each other. User presence and verification are required. The RP ID in production is `studio.manifest.page`, so the reader origin is outside it.
- **Expiry:** removing or extending `expiresAt` gives `INVALID_PROOF`. Verified through T+300 s exactly, expired from T+300.001 s. A missing or NaN clock gives a structured refusal. A clock set in the past shows the entry, which is inherent. Print refuses an expired entry. Exception: L8.
- **Unsigned parts of the value:** M3, M6, M2, V4. A retired key's head proofs are dropped.
- **The signed close:** forged, cross-purpose, wrong-publication and never-in-history closes are dropped. A stale value does not revive a closed publication. A re-created publication gets a new id. A retired key's close counts (M1). A restore revives one (B2).
- **Merge rules:** same tree at equal revision converges; a lower head revision replaces a higher one, signed or not (M3); the fork point trusts the value's rows (M4); `carries` two revisions on is exploitable (M3).
- **`closeOf` throwing:** not reachable from `value.merge`; the row takes only closes that verify under the history, and the history only grows (merge-a, reported). Not answered for restore: see "Plausible, not proven".
- **Decompression bounds:** the inflate stops at the bound in about 10 ms for a 524,288-byte bomb. The item count is the gap (L5 / V5).
- **Malformed input past a boundary:** two sources of a non-structured throw (L4 / V7: `Unavailable`, and the Base64url length case) in about 200,000 link mutations, 210,000 value mutations and 2,100 backup mutations. No hang.
- **A browser never writes less than it read:** broken by V2, and by M3, M4 and M5 after a hostile read. It held in every order tried with values the browser could unpack.
- **Rendering:** 80 hostile HTML cases and the signed-link forms were all refused; titles and descriptions render as text; outbound links send no referrer and no opener. No finding beyond R4.
- **Content security policy:** every response on both hosts, including errors, assets and the service worker, carries the strict policy, `Referrer-Policy: no-referrer` and `nosniff`. `connect-src https:` appears only on `/read` and the Studio host.
- **Fragment leak:** no request URL, header, body or cache entry carried the fragment or the entry, with the service worker in control. The Worker has no logging.
- **Drafts:** a draft share is refused by the reader in every form; `draft: true` is `SCHEMA_INVALID`.
- **Per-host behaviour:** each host serves only its own shell; unknown hosts, ports, trailing dots and `workers.dev` names get 404; forwarded headers are ignored.
- **Generated config:** no KV, D1, R2, Images, Durable Object, queue or session binding in the production or staging build. The guard is incomplete (W1).
- **Remove everything:** deletes `manifest-studio-identity`, `manifest-studio-publications`, `manifest-studio-author` and every Studio storage key. The cache and service worker stay and hold no writing. Exception: S1.
- **Bridge:** `window.manifest.call` is the only API, same-origin only, with no `message` listener. A URL alone does nothing. Exception: S2.
- **Ceremonies:** every `get()` asked for user verification, every write allowed exactly one credential, none read and wrote together.

## Plausible, not proven

- `closeOf` (`packages/protocol/src/v2/value.ts:169-176`) throws when a held close names a key the selected history never held, and core reports that as `value-unpackable` on every later write. A restore unions closes, and `packages/core/src/backup/import.ts:352` lets the person choose between diverged histories. A restore that keeps one history and a close signed under the other would leave a browser that can never write. Not built or run.
- Sign-in with a value of an unknown format takes the no-value path and the first publish overwrites it (`gate.ts:228`; the browser run timed out).
- After a restore into a fresh browser, the next publish rolls the passkey back (the copy reads `current`; the loss did not show in the rerun).
- A phone tab dies on L5 / V5 and R1. No device was used.
- Private-address fetches (R3) may be blocked by Chromium's local network checks from a public origin.
- A 48-bit fingerprint match (L9) end to end.
- An unattended CLI key signing content from a hostile project directory.
- Core callers of `inspectLink` (`share.ts`, `adopt.ts`, `packages/rss`) do not catch `Unavailable` (read, not run).

## What nobody covered

- Codex, or any model outside the Claude family.
- Real passkeys, providers, sync, and real devices. WebKit and Ladybird.
- The gate's sign-in paths in a browser with hostile or damaged values.
- Adding and retiring a passkey through Studio's screens, and their prompt shapes.
- The plotter and printer exports, and the print page's DOM branches.
- The CLI `adopt` command and the real macOS keychain. The Studio restore dialog end to end.
- Multi-epoch key histories in a restore, and a version 1 backup over a version 2 project.
- Version 1 bundle verification beyond showing it is still accepted.
- Cloudflare's edge and account: zone HTTPS and HSTS settings, Workers Logs, absolute-URI request lines.
- `packages/rss` beyond its expiry answer. No RSS route exists in `apps/web` at this commit.
- The branding record the theme build widens after this commit.
