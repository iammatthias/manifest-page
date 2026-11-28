# Design review 32c: the PRF-derived value key (DESIGN 32.19), attacked before it is built (2026-11-24)

Reviewer: a non-author agent, model `claude-opus-5-5`. I wrote none of section 32, its model, its tests, or the earlier reviews.
Design read: `factory/protocol-v2/DESIGN.md` 32.19 in full (parts 1 to 10, "Checked against the web guidance guides", "What this subsection replaces"), at commit `71b26017`. Of the earlier subsections I read 32.11 (limits 1 to 8), the rollout of 32.13 and the folds of 32.18. I did not open 32.9 or 32.16, and know them only as 32.19 states them. I also read `packages/protocol/test/v2/value-key-model.ts`, `value-key.test.ts`, the last two sections of `factory/experiments/publication-keys/results.md`, the finding lists of design reviews 32 and 32b, R4-2 of fix review 4, `apps/web/src/surfaces.ts` (the RP id), `handOut` in `apps/web/src/bridge/bridge.ts`, and the PRF inputs of `apps/web/src/probe/probe.ts` and `factory/experiments/publication-keys/prompts.js`. I grepped, and did not read whole: `apps/web/src/studio/passkey.ts` and `credentials.ts` (every `userVerification`, every `get()` and `create()`, every extensions object), `apps/web/src/studio/session.ts` (the freshness constants), `apps/web/src/worker.ts` (the Permissions-Policy), `packages/cli/src` (no `largeBlob`, `openValue` or `unpackValue`), and `packages/core/src/backup/format.ts`.

Evidence classes. **CONFIRMED** means I ran it against the designer's model in a clone at `71b26017` (Bun, software PRF secrets). The model has no device, provider or sync. So where a finding needs a sequence of devices to reach a state, the state the model gives is CONFIRMED and the sequence is ARGUED. **ARGUED** means reasoned from the design and the code, not run. *Recalled* marks a platform fact from memory that I did not check today. The counterexamples are in the appendix, together with C1 to C3 applied to a copy of `judge` and run against the designer's own tests. Every test passes, which for X1 to X6 means each defect is present in the model as written.

## Verdict

**Do not replace the session key with 32.19 as written. Replace it after the iPhone-to-Mac measurement, with the changes named below.** I could not plant anything. With write access to the stored value and no passkey, every forgery, swap, move and replay I tried either fails the tag or is the rollback that limit 1 already states. R4-2 is not reopened, because nothing that fails the tag is listed or signable, and no keyless reader takes content.

The weak part is part 2, which handles a wrong key. It is new, and its stated limits are narrower than what the model does:

- A key that changes for every device leaves the passkey's copy unreadable everywhere (D1).
- `rekey` has a dead end in exactly the case it was added for (D2).
- One empty read moves a wrong-key device into "Replace anyway" over the honest value (D3).
- At the switch, no browser can write to a passkey that holds a format 6 value (D4).

None of these lets a party plant content. Each costs a writer the passkey copy, and D1 can cost data when no browser holds it.

The changes to make before unit 1b: C1 to C4 and C8, which are rows of `judge`, `pinAfter` and its state. I ran C1 to C3 on a copy of `judge` (appendix). They keep every safety property of K5 (e), and they change exactly the rows they mean to change. C5 to C7 are statements and one rule, and can go in before unit 3. C9 to C11 are small. The switch (unit 3) should wait for measurement M1, because 32.19's own outcome table reverses the recommendation if M1 fails.

## Findings, most severe first

### D1. Medium. CONFIRMED (model state, X4); the cause and the data cost ARGUED. A key that changes for every device leaves the copy readable by no one, and nothing in part 2 recovers it

- **Sequence.** A passkey X's PRF output changes for every device. Possible causes: a provider change, a passkey moved between providers, a platform update, or a restored keychain. The 32.19 text gives "a platform change" as a cause; whether any provider does this is not measured.
  - Every pinned browser now reads `key-changed`, and `write` is false.
  - Every browser with no pin reads `other-key`, and `write` is false.
  - In X4 no input to `judge` gives `vouched` or `write` for a value sealed under the old key, with one exception. A creating browser whose pin is still provisional, reading its own last write, gets `rekey`. Every other browser, and that browser once its pin is confirmed, gets nothing.
- **End state.** The value on X can be opened by no device and replaced by no device. Studio's copy of the writer's entries then lives only in browsers.
- **Who loses data.** A Safari-only writer whose site data was evicted, or anyone whose only other copy was the passkey. They lose the passkey's entries.
- **Against 32.18.** Under the session key the value is verified by signatures. Those do not depend on PRF, so a PRF change costs nothing there.
- **What the copy says.** The `key-changed` line says "use a device that still opens it". In this case no such device exists.
- **The part that is not a defect.** It fails safe for planting, as 32.19 says.
- **Change (C1, second half; C2).**
  - In every `key-changed` and `other-key` state where the browser holds publications, lead with "Back up" and with "Add a new passkey". The new passkey's value is written under its own key from this browser's state, so the person keeps a working copy.
  - State D1 in part 2's limits, beside the "two honest keys" case.
  - Add M3 (stability over time and across an OS update) to the measurements that would reverse the recommendation.

### D2. Medium. CONFIRMED (model state, X2); the sequences ARGUED. A provisional pin that meets a verifying value is a permanent dead end, and one junk write stops `rekey`

`rekey` exists for an engine where `create()` returns key Kc and reads return Kr. Two sequences end where `rekey` was meant to help.

- **(a) A value that verifies is refused.**
  1. The Mac creates the passkey and pins Kc provisionally. Under `creationKeyIsTheReadKey()` it writes its first value under Kc.
  2. A phone restored from a backup file reads before that value arrives, so the passkey looks empty (29.14). The phone writes under Kr and pins Kr.
  3. The Mac's next read derives Kr, and the phone's value verifies under it. `judge` returns `key-changed`, and K4c line 227 pins that outcome.
  4. The Mac is told "This device now gets a different key from your passkey than it did before". That is false. It now gets the key every device gets.
  5. The Mac never writes again, because a provisional pin that disagrees with a verified read never moves.
- **(b) One junk write.**
  1. Between the Mac's first write and its next read, a party with write access writes any junk:
     - a random key check,
     - Kc's key check over another stream with a bad tag,
     - or format 6 bytes.

     Kc's key check over the Mac's own stream with a bad tag is not junk by this rule. The name leaves the tag out (X5), so `ownWrite` is true and the Mac rekeys, which loses nothing.
  2. The Mac reads `key-changed`, and every other browser reads `other-key` or `unvouched`, all with `write` false.
  3. While the junk stays, no browser can save to that passkey.
- **Why this is wrong.** A provisional pin is evidence of nothing but the creation result, and on this engine that result is known to be wrong. A tag that verifies under the read key proves that a holder of the passkey wrote it, whatever the pin says. Authenticity in this design never depends on the pin.
- **Change (C1)**, for the case where the pin is provisional, the answer came from `platform`, and the derived key differs. The rows run in this order:
  1. `rekey` as today: over nothing, or over this browser's own last write by name.
  2. On `ok`: `vouched`, and the pin moves to the read key.
  3. Otherwise: the pin moves to the read key and stays provisional, and the read is judged under that pin.
  4. Only a pin that a read confirmed can give `key-changed`.

  Run on a copy of `judge` (C-X2): sequence (a) is closed, and format 6 junk in (b) becomes replaceable under C2. Format 8 junk under any key check but the read key's still blocks. Under C3 it gives `other-key` and `withheld`, as it does for every browser with no pin, so that part of (b) is the restored-browser limit and stays stated.

### D3. Medium. CONFIRMED (model state, X1); the sequence ARGUED. One empty read moves a wrong-key device from "withheld" to "Replace anyway" over the honest value

- **What part 2 says.** Case 1 holds that a browser with no pin is offered "Replace" only over bytes that carry its own key check. T-K7 promises that "Replace" is absent for a second authenticator whose PRF differs.
- **Sequence.** Device W derives Kw for the passkey, every other device derives K, and W holds publications from a backup file.
  1. The party with write access serves W one empty read, or sync lag does it (29.14).
  2. The row "no bytes, no pin, platform" lets W write, and `wrote-first` pins Kw.
  3. The party then serves the honest value under K. W now has a pin, reads `value-key`, and gets `unvouched` with `warned`, which is "Replace anyway".
- **If the person taps it.** The passkey's copy becomes W's state under Kw. Every honest device then sees `value-key` with a pin and is offered "Replace anyway" in turn. The two sides alternate, and a new browser reads `other-key`. Each browser keeps its own state, so nothing is lost from a browser. The cross-device copy is lost.
- **The precondition.** It needs a real mismatch, which is the case part 2 exists for. The party with write access can produce the race at will.
- **The copy, the other way round.** In the expected world, where every device gets one key, the `warned` row is reached only through junk. There the screen says "Do not replace it" over bytes that are safe to replace. A party that writes once under a random key check gets a block that each pinned browser is told to keep. Each browser with no pin is withheld, so the block lasts until someone disobeys the screen (K5 b, X2 b).
- **The only tie-break.** A pinned browser cannot tell "my key is the odd one" from "junk". Only the signed commitment that part 2 declined can tell them apart.
- **Change (C3).**
  - Make a pin set by `wrote-first` provisional, like a creation's, and give a provisional pin `withheld` on `value-key`. Run (C-X1): this closes the one-empty-read sequence. It does not close a longer one. A pin confirmed by reading W's own write back still reaches `warned`, so the party must also serve W its own value once before the honest one.
  - **The cost of C3** (run, "C3 cost"). A first writer whose pin is still provisional, from a creation or a first write, loses "Replace anyway" over junk under a foreign key check until one of its reads verifies. That widens the block described above for a new writer, for the time between the first write and the first read that verifies it. The owner should weigh it against the sequence it closes.
  - Rewrite the `warned` copy so that it states both cases in order of likelihood: "Open Studio on another device first. If it cannot open this copy either, replace it."
  - Decide the signed commitment after M1 and M5. If any own-copy path shows a second key, add the key check of each passkey to its key-accept record, from the creation result where that result is measured to be the read key. 32.19's five reasons against still apply.
  - Correct T-K7, which as written promises more than the rule gives.

### D4. Medium-low (pre-launch). CONFIRMED (X3). With no pin, any bytes that are not format 8 block the browser for good, so the switch is a dead end, and F9 is not "unchanged"

- **What the rule does.** `judge` gives `unvouched` or `withheld` with `write` false for `value-format` and `envelope-malformed` when there is no pin. `pinAfter` sets no pin from such a read.
- **At the switch.** No browser has a pin, and every passkey on main holds format 6. So no browser can ever write to an existing passkey.
- **What 32.13 promised.** Its rollout recovery ("Reload Studio on your other devices, then Refresh", with "Replace" where this browser holds publications) cannot happen.
- **Before launch.** The owner's rule makes old values void and asks for a new passkey, so the cost today is small. The rule is still wrong as a rule.
- **Junk in general.** It also extends the restored-browser limit from "junk under a random key check" to any junk at all.
- **Why the empty row is the right guide.** For bytes that are not format 8, the case-3 argument for withholding (an honest value under another key) does not apply. Such bytes are no more an honest value than an empty read is, and part 2 lets a browser with no pin write over an empty read.
- **Change (C2).** For a browser with no pin, holding publications, with the answer from `platform`: treat `value-format` (6 and 7, not 9 to 31) and `envelope-malformed` as the empty row is treated, and offer "Replace". Run (C-X3): offered on the device's own copy, and withheld through another device or without publications. Write the 32.13 rollout into part 2, and correct F9's row in part 8.

### D5. Medium. ARGUED. Part 6's end is deletion at the provider. Retirement alone is N3's mechanism again, so N3 moved and is not gone

- **What part 6 claims.** "Once no device can use the passkey, no device reads such a value. No record has to reach anyone for that."
- **Retirement does not get there.** It makes devices that know the retirement stop unlocking with X. A device learns of it only through a value that carries the newer key history, or a link.
- **Where the stolen key still works.**
  - A browser that has never seen the publisher signs in with X. That is a discoverable sign-in, and X is still in the person's keychain.
  - The browser reads X's value, which the stolen key rewrote with the key history from before the retirement.
  - It accepts it. That is limit 5, and it is N3's "a record that travels only in a value any old write erases", applied to retirement.
- **What actually ends it.** Deleting X at the provider. Studio can ask for that (`signalUnknownCredential`) and cannot confirm it.
- **The precondition stays.** The hostile code must be gone from every browser where the person taps. Otherwise the new passkey's PRF leaks at its first read.
- **Is it a real remedy for a writer with one passkey?** Yes, if the provider's deletion syncs:
  1. Add a new passkey from a clean browser: 4 or 5 prompts.
  2. Retire the old one.
  3. Delete it at the provider.
  4. Confirm it is gone on each device.
- **Change (C5).**
  - Rewrite the limit's last sentences so that deletion at the provider is the end and retirement is a step.
  - After a retirement, Studio sends the signal and then shows the person how to check each device.
  - Correct N3's row in part 8 to "moved into part 6's end".

### D6. Low-medium. ARGUED. Memory only costs a prompt after a reload only while the read still counts

- **When it costs a prompt.** `readIsFresh` counts a read for 8 hours, and stops counting after 30 minutes away (`READ_CAP_MS`, `READ_AWAY_MS`, `session.ts`).
  - A reload after more than 30 minutes away costs a read under both designs.
  - The extra prompt of 32.19 arises only when the tab is reloaded or discarded within 30 minutes of the writer's last activity.
  - On iOS that is the ordinary case of switching to the camera or another app and coming back. Safari discards background tabs under memory pressure (recalled, not measured here).
- **How often.** For a phone writer, plausibly once or more per writing session that involves another app (argued). The cost is one more Face ID sheet inside the tap already made. It is never a second tap.
- **What storing the key would add.** Storing the non-extractable key in IndexedDB until `readIsFresh` lapses makes the reload row 1 again. It adds:
  - use without a tap by any Studio-origin page while it is stored;
  - a key at rest in the profile, where Chromium's storage format is unverified (F1 part 4);
  - and, unlike the session key, a key that never expires. A copy of a profile taken while the key is stored yields a permanent secret if Chromium stores it raw. Deleting it from IndexedDB at lapse does not promise that it is erased from disk.
- **Change.** None to the design. Put the choice to the owner in those words: "one more confirmation after a reload within 30 minutes of activity, against a permanent key at rest for as long as the read counts". The read counts for up to 8 hours of activity, plus up to 30 minutes away.

### D7. Low. CONFIRMED (X5). The name leaves the tag out, so Delete account's keyless "same name: go" passes a copy no device can open

- **What X5 shows.** A copy with its 32 tag bytes replaced has the same name, `valueDigest`, as the honest value, and fails `openEnvelope` with `value-mac`.
- **Where that matters.** Delete account's keyless read compares names. A party with write access can corrupt the tag and keep the name, and the dialog then proceeds as if the passkey held this browser's entries.
- **The consumers of the name I checked.**
  - `ownWrite` in `rekey` is safe, because it rewrites from local state.
  - The memory of names is safe, because a failed tag moves no memory.
  - Delete account is the one that relies on name equality to mean "the copy holds it".
- **Change (C4).** In the keyless read, compare the whole bytes, or a digest that includes the tag, with the bytes this browser last wrote or took.

### D8. Low. ARGUED. The PRF key is bound to the RP id, not to Studio's origin

- **What can reach the secret.** The RP id is `studio.manifest.page` (`surfaces.ts`). A PRF evaluation can be requested from any origin that may use that RP id: subdomains of `studio.manifest.page`, and origins listed in a `/.well-known/webauthn` related-origins file.
- **The contrast.** The session key's authorization is an assertion whose client data origin `readEnvelope` checks (`checkAssertion(..., profile)`, `session.ts`). The PRF result carries no origin.
- **The reader cannot reach it.** The reader origin `manifest.page` cannot claim the RP id `studio.manifest.page`: an RP id must be the origin's own host or a suffix of it, and `manifest.page` is the parent. The reader surface is also served with `publickey-credentials-get=()` (`worker.ts`). So the two-origin model holds as it stands.
- **Today.** No subdomain of the Studio host and no related-origins file exists, so nothing is open now. This is a rule the design must hold.
- **Change (C6).** Add to part 3: no content is served from a subdomain of the Studio host, and no related-origins file is published, while values are keyed by PRF. Pin it with a check on the deployed hostnames.

### D9. Low. ARGUED (CTAP fact recalled). A PRF result from a call without user verification is a different key

- **The fact.** CTAP 2's `hmac-secret` keeps one secret for evaluations with UV and another for evaluations without (recalled, CTAP 2.1).
- **Today.** Every call I found asks `userVerification: 'required'`: the three request builders in `passkey.ts` (lines 76, 149 and 188), its `create()` (236), and `create()` in `credentials.ts` (142). That is from a grep of both files, not a full read.
- **The risk.** A future call that asks `preferred` on a roaming key with no PIN would derive another key. On a pinned browser, `judge` would call that `key-changed`, which is permanent.
- **Change (C7).** Derive the key only from a call whose verified assertion has the UV flag set. Treat any other result as `no-key`, never as `key-changed`.

### D10. Low. CONFIRMED (X6). A roaming key added as a second passkey can never hold a copy (F4 moved)

- **What X6 shows.** `pinAfter(created, cross-platform)` sets no pin, and an empty read with no pin through `cross-platform` may not be written.
- **The cost.** A security key added in the Passkeys dialog signs and never saves. 32.19 states this for the first save. It applies to every rotation onto such a key as well.
- **Change.** Tell hybrid apart from a roaming key with the transports `create()` reports (`getTransports()`: `hybrid` against `usb`, `nfc` or `ble`), and let a roaming key's creation set its pin. Or state the limit for rotations too (argued; the transport reports are not measured).

### D11. Low. ARGUED. Three model and text gaps

- **The provisional bit has no lifecycle (C8).** `pinAfter` returns a key check and never a provisional flag. `provisional` is an input to `judge` that nothing produces.
  - So K4c's "a pin a read once confirmed never moves" is tested only by passing `provisional: false` by hand.
  - Nothing says whether the pin is provisional after `rekey` or after `wrote-first`. D3's change needs the latter.
  - Change: make the pin `{ check, provisional }` in the model, and let T-K5 pin its transitions.
- **The tap check after a reload (C9).** Part 5 adds "this tab holds the key" to N1's tap check. After a reload the tab does not hold the key at the tap, and the chained read supplies it. State that the check runs after the chained read, before sealing.
- **K1's comment (C10).** "The salt separates the domains" is wrong. The salt is the same 32 zero bytes for every use. The PRF input separates purposes at the authenticator, and the HKDF `info` separates the MAC key from the key check. Correct the comment.

## The attacks, one by one

1. **Planting. Held.**
   - Forging the key check gives `value-mac` or `value-key`. Swapping it breaks the tag. A key of the party's own is derived by no reader (K5 a to e).
   - Moving a value from another passkey fails (K7).
   - Replaying an older authentic value opens (H2). That is limit 1, unchanged, and the same under the session key.
   - A value under a different key never makes a reader think its own device is at fault. `key-changed` comes only from the pin, and the pin is only ever a key this browser derived (H1). Part of the copy does point that way (D3).
   - An empty read lets a browser with no pin write its own state and pin its own key (H1), so it gives no content to anyone. Its cost is D3.
   - `rekey` cannot be reached while the derived key equals the pin, whatever the bytes say (H1). Over a replay or an emptied value it rewrites local state only.
   - The provisional creation key cannot be steered by a party with write access, because a mismatch needs a real PRF difference. Its costs are D2.
   - R4-2 needs a planted publication to be listed. Under 32.19 that happens only through a value whose tag verifies, and no such value can be made without the PRF.
2. **The wrong-key rules.**
   - Two honest devices, A on key K, which wrote first, and B on key Kb:
     - B with no pin reads `other-key` and is withheld.
     - B restored from a file can be moved into `warned` (D3).
     - A with a pin, after B wrote over an empty read, gets `warned`.
     - Neither browser loses local data. The cross-device copy is lost if either taps "Replace anyway".
   - A local pin is enough to stop planting. It cannot tie-break, and only the signed commitment can (D3).
   - A browser restored from a backup, with no pin, cannot replace junk. With C2 it can replace junk that is not format 8.
3. **The pin.**
   - Losing it (cleared data, a new browser, Safari's seven-day eviction) turns a browser into a fresh one. A party with write access can time junk for that moment. The outcome is a block, never a plant (X2 b, K5 b).
   - `rekey` cannot move a pin that a read confirmed (K4c, H1). With C1, a provisional pin also yields to a verified read, which is what it should do.
4. **PRF hygiene. Held, with D8 and D9.**
   - `extensionsFor` puts PRF in creation and reads only (K9). `passkey.ts` asks for no PRF today. Its extensions come from `createExtensions` and `readExtensions` and from two write-only objects (lines 75 and 147), and its four `get()` sites (118, 123, 168, 205) take those objects. So the switch's rule ("`prf` in `armCreate` and `armRead` only") has two places to go and is pinned by T-K3. That is from a grep, not a full read. Per part 3, a link or the usage endpoint carries only assertions from calls without PRF.
   - No derived byte is stored except the key check. That is an HKDF output under its own `info`, and it is in the value anyway.
   - The probe page and the `/prompts` experiment use other PRF inputs, so the fingerprints in `results.md` are not of the value key.
   - The fixed zero salt survives a second purpose, because the purpose is separated by the PRF input and the `info`, not by the salt.
   - Hostile script can ask for any PRF input, including a future purpose's. So domain separation guards against honest reuse, not against F1's party.
5. **The permanent secret.** See the table below and D5.
6. **Readers with no key. Held, with D7.**
   - The command-line tool: a grep of `packages/cli/src` finds no `largeBlob`, `openValue` or `unpackValue`, so it takes no value.
   - A backup file: per part 4's table, it holds no value bytes, key or pin. I grepped `backup/format.ts` and did not re-read it.
   - The bridge: `handOut` strips `write` from every ceremony it returns (read). Per part 4, its merge verifies under the tab's key, so its only power is rollback.
   - Delete account reads by name and acts on nothing in the bytes, though its warning can be suppressed (D7).
7. **Prompts and failure paths.**
   - Creation that returns no PRF result: the first write reads first, 3 prompts.
   - A provider with no PRF at all: `no-key` and `unsupported`, so it signs and does not save. `prfSupported()` does not say what it answers when `getClientCapabilities` is missing. Make that `false` with the same line, or state it.
   - A cancelled read stops the act before anything is signed.
   - A chained read that brings something new stops the chain (32.18).
   - The reload row: D6.
8. **The re-score.** See the table below.
9. **What it rests on.** See the measurements below.

## The permanent secret against F1

| | Session key (32.18) | PRF key (32.19) |
| --- | --- | --- |
| What one tap under hostile script yields | A key the script made, by swapping the challenge (an active change) | The 32 PRF bytes, by reading `getClientExtensionResults()` (passive). So does any library or extension that serialises the credential (`toJSON()`) |
| Without a tap, later | Signs with the stored key from any Studio-origin page while the record exists | Nothing, unless the owner stores the key (D6) |
| Which origins can obtain it | Studio's origin, checked in the authorization | Any origin that may use the RP id (D8) |
| Reach | Values on any active passkey of the publisher | Values on that one passkey |
| Lifetime | Until retirement, or a sign-out on devices that read it (N3) | For as long as that passkey can be used anywhere |
| What ends it | Retirement, sign-out (weak) | Deletion at the provider. Retirement alone does not reach a fresh browser (D5) |
| Non-extractable import | Stops export of the stored key | Stops only script that arrives after the read and gets no tap. Script present at the read, or an extension that wraps `navigator.credentials` or `crypto.subtle.importKey`, sees the bytes first |

## Every finding, scored again

| Finding | 32.19 says | I find |
| --- | --- | --- |
| F1 | Changed | Changed, as the table above shows. Add D5 and D8 |
| F2, F3, F5, N4, N8 | Unchanged | Agree |
| F4 | Gone | The refusal is gone. A roaming second passkey can never save (D10) |
| F6, F8, N9 | Changed | Agree |
| F7 | Gone | The malleability is gone. The tagless name now lets Delete account's keyless check pass a corrupt copy (D7) |
| F9 | Unchanged | **Changed.** The `older-format` recovery is lost for browsers with no pin, and at the switch that is every browser (D4) |
| N1 | Changed in one sequence | Agree, plus the order of the tap check after a reload (D11) |
| N2 | Gone | Gone. Its job, recovering from a refused copy, is now the restored-browser limit. With C2 that limit is narrower |
| N3 | Gone as a finding | **Moved** into part 6's end (D5) |
| N5, N6, N7 | Gone | Gone. I checked: no generation, no skip rule, no no-change record remain in the model or in part 9's plan |

## What it rests on: measurements, most decisive first

1. **M1.** A passkey made on the iPhone in Safari, read on the Mac through the Mac's own copy, in both Safari and Chromium: the same fingerprint. 32.19's table reverses on this one.
2. **M2.** Safari's `create()`: whether PRF is enabled, whether a result comes back, and whether it equals later reads. This decides `creationKeyIsTheReadKey()` and how often D2 can arise.
3. **M3.** Stability of the same passkey's fingerprint after days, after an OS update, and on a device newly signed in to the keychain or restored. The run on record spans two minutes, and D1 is what a failure here costs.
4. **M4.** The QR path: that `authenticatorAttachment` reports `cross-platform` on hybrid in Chromium and in Safari, and whether its fingerprint differs. Part 2's guard on the first save trusts that report.
5. **M5.** A second provider: Google Password Manager on Chrome and Android, and one third-party provider (an extension, and on iOS). Is PRF present, and is it the same across devices?
6. **M6.** A discoverable sign-in with PRF and a large blob read, on a real device.
7. **M7.** On Safari, a chained read, then merge and seal, then write, with realistic work between the read and the write.

**What Studio does if the belief fails for one user.** A device whose key differs reads `key-changed` or `other-key` and writes nothing. Nothing is planted, and the failure is visible on the first read from the odd device. It is not silent. It is not free either: D1 and D3 are the costs, and C1 to C3 are what keep the data. A wrong key is detectable, so building units 1b and 2b before the measurements is defensible: they are wired to nothing and can be undone. The switch is not, until M1, because the design's own outcome table reverses on it.

## The two designs, as facts

| | Session key (32.18) | PRF key (32.19) |
| --- | --- | --- |
| Planting by a party with write access | Closed if the provider cannot sign with the passkey | Closed if the provider cannot evaluate its PRF. That both secrets sit under the same protection in one keychain item is recalled for Apple and argued elsewhere |
| Machinery a reader checks | Assertion, origin, generation, low `s`, authorization CBOR | Key check, HMAC tag |
| New exposure | A stored key, usable without a tap from any Studio page until the session ends. It ends with retirement, or weakly with sign-out | A permanent per-passkey secret, read passively at any read. Nothing stored. It ends with deletion at the provider |
| Failure when a platform assumption breaks | Signature checks do not depend on PRF. A copy stays readable | A device or a whole passkey can open nothing (D1, D2) |
| Prompts | First visit 3. A reload within the read window costs 1 where the session was kept | First visit 2 on Chromium, 3 elsewhere. A reload within 30 minutes costs 2, in one tap |
| Bytes in front of the stream | 490 to 599 | 81 |
| Code on main | Units 1 and 2, unwired | The model and its tests. Part 9 removes most of units 1 and 2 |
| Must be measured | Chrome's client data size on a real device. How Chromium stores a CryptoKey at rest | M1 to M7 |

## What I attacked and could not break

- **Forgery without the key.** A chosen, copied or swapped key check, and a tag over swapped parts (K3, K5).
- **A value moved between passkeys** (K7).
- **Any way for bytes to set or move a pin** (H1).
- **`rekey` over a replay or an emptied value.** It rewrites local state only.
- **A keyless reader that takes content.** The command-line tool (grep), the bridge (`handOut`, read), a backup file (part 4's table), and Delete account (32.19's text).
- **PRF in any ceremony whose assertion leaves the device** (K9, and a grep of `passkey.ts`).
- **Learning the MAC key from the key check** (separate HKDF `info`).
- **R4-2's planted twin.** It needs a value whose tag verifies.

## The changes, collected

- **C1.** A provisional pin yields to a platform read that disagrees with it, after the `rekey` rows. On `ok` the result is `vouched` and the pin moves. Otherwise the pin moves, stays provisional, and the read is judged under it. Only a confirmed pin gives `key-changed`. `key-changed` and `other-key` lead with "Back up" and "Add a new passkey" (D1, D2).
- **C2.** No pin, holding publications, `platform`, and bytes that are not format 8 (6, 7, or malformed): "Replace" is offered, as over an empty read. The 32.13 rollout is written into part 2 (D4).
- **C3.** A pin from `wrote-first` is provisional, and a provisional pin is `withheld` on `value-key`, at the stated cost to a new writer. The `warned` copy states both cases. T-K7 is corrected. The signed commitment is decided after M1 and M5 (D3).
- **C4.** The keyless read compares whole bytes, the tag included (D7).
- **C5.** The limit names deletion at the provider as the end. N3 is re-scored as moved (D5).
- **C6.** No Studio subdomain or related-origins file while values are keyed by PRF (D8).
- **C7.** The key is derived only from an assertion with UV set. Otherwise the result is `no-key` (D9).
- **C8.** The model's pin carries `provisional`, and T-K5 pins its lifecycle (D11).
- **C9.** The tap check runs after the chained read (D11).
- **C10.** K1's comment is corrected (D11).
- **C11.** A roaming key's creation may set its pin, told apart from hybrid by transports, or the limit is stated for rotations (D10).

## Appendix: the counterexamples

`packages/protocol/test/v2/review-32c.test.ts` and `judge-c.ts`, in a clone at `71b26017`, run with `bun test test/v2/review-32c.test.ts` from `packages/protocol`: 13 pass, 1342 expect() calls. The designer's own `value-key.test.ts` passes in the same clone: 13 pass, 7 todo. The same file run against `judgeC` (C1 to C3) fails in exactly two places, and both are the rows C1 means to change:

- K4c line 225: a provisional pin over junk gives `other-key` where the model gives `key-changed`. Both withhold, and neither writes.
- K5 (e) line 271: `vouched` is now also reached from a provisional pin on a platform read whose tag verifies.

`C-inv` checks K5 (e)'s other properties over the whole input space, plus `holds`, for `judgeC`:

- the `rekey` formula is unchanged;
- `vouched` needs a verified tag;
- `write` only follows `vouched`, `empty` or `rekey`;
- a browser with no pin is withheld over another key's check;
- `warned` needs a confirmed pin equal to the derived key;
- a confirmed pin that differs is `key-changed`.

None of these files is committed. Their core lines follow.

```ts
// X1: one empty read turns a wrong-key device from "withheld" into "Replace anyway"
expect(judge(facts({ mine: w.keyCheck, opened: 'value-key' }))).toEqual({ verdict: 'other-key', write: false, replace: 'withheld' });
expect(judge(facts({ mine: w.keyCheck, opened: 'empty' }))).toEqual({ verdict: 'empty', write: true, replace: 'withheld' });
const pin = pinAfter(null, { kind: 'wrote-first', mine: w.keyCheck });
expect(judge(facts({ mine: w.keyCheck, pin, opened: 'value-key' }))).toEqual({ verdict: 'unvouched', write: false, replace: 'warned' });

// X2: a provisional pin meets a value that verifies under the read key, and one junk write
expect(await verdict(await seal(read, s), read)).toBe('ok');
expect(judge(facts({ mine: read.keyCheck, pin: born.keyCheck, provisional: true, opened: 'ok' })).verdict).toBe('key-changed');
for (const junk of [sealRaw(random(16), NO_VALUE, random(32), s), sealRaw(born.keyCheck, NO_VALUE, random(32), concat(s, Uint8Array.of(0))), concat(Uint8Array.of(6), random(80))]) {
  const opened = await verdict(junk, read);
  expect(judge(facts({ mine: read.keyCheck, pin: born.keyCheck, provisional: true, ownWrite: false, opened }))).toEqual({ verdict: 'key-changed', write: false, replace: 'withheld' });
  expect(judge(facts({ mine: read.keyCheck, opened })).write).toBe(false);
}

// X3: no pin and a format 6 value: no write, no pin, ever
expect(judge(facts({ mine: k.keyCheck, opened: 'value-format' }))).toEqual({ verdict: 'unvouched', write: false, replace: 'withheld' });
expect(pinAfter(null, { kind: 'read', mine: k.keyCheck, verdict: 'unvouched' })).toBeNull();

// X4: the PRF changes for every device: no input opens or writes the old value
for (const pin of [null, before.keyCheck]) for (const attachment of ['platform', 'cross-platform']) for (const provisional of [false, true]) {
  const j = judge({ mine: after.keyCheck, pin, attachment, opened: 'value-key', provisional, ownWrite: false });
  expect(j.verdict === 'vouched' || j.write).toBe(false);
  // the exception: a provisional pin over its own last write rekeys
  expect(judge({ mine: after.keyCheck, pin, attachment, opened: 'value-key', provisional, ownWrite: true }).write).toBe(pin !== null && provisional && attachment === 'platform');
}

// X5: a replaced tag keeps the name
bent.set(random(32), ENVELOPE_BYTES - 32);
expect(same(await valueDigest(bent), await valueDigest(value))).toBe(true);
expect(await verdict(bent, k)).toBe('value-mac');

// X6: a cross-platform creation never gets a pin, and cannot make the first save
expect(pinAfter(null, { kind: 'created', mine, attachment: 'cross-platform' })).toBeNull();
expect(judge(facts({ mine, opened: 'empty', attachment: 'cross-platform' })).write).toBe(false);

// H1 (holds): every pin is a key this browser derived; rekey is unreachable when the derived key equals the pin
// H2 (holds): an older authentic value still opens (limit 1)

// C1 to C3 on a copy (judge-c.ts): the order of the mismatch rows
if (pin !== null && !same(pin, mine)) {
  if (!(provisional && attachment === 'platform')) return KEY_CHANGED;
  if (opened === 'empty' || (opened === 'value-key' && ownWrite)) return REKEY;        // unchanged
  if (opened === 'ok') return VOUCHED;                                                // C1, the pin moves
  pin = mine; provisional = true;                                                     // C1, judged under the moved pin
}
// C3: value-key is 'warned' only under a confirmed pin. C2: no pin, platform, holds, value-format or envelope-malformed: 'offer'
```
