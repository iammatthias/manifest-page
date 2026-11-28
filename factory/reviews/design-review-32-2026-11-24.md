# Design review 32: the session key, attacked before it is built (2026-11-24)

Reviewer: a non-author agent, model `claude-opus-5-5`. I wrote none of section 32 or its tests.
Design reviewed: `factory/protocol-v2/DESIGN.md` section 32 (32.1 to 32.16) at commit `6fede2ed`, with the sections it builds on (27.4 to 27.7, 27.11, 27.13, 29.1, 29.3, 29.5, 29.6, 29.9, 29.15, 30.2, 31.4), `factory/research/session-key.md`, fix review 4 (R4-2), the models and tests listed in 32.12, and the code it will change.

Evidence classes. **CONFIRMED** means I ran a counterexample against the designer's model, `packages/protocol/test/v2/session-model.ts` (software keys in Bun, no passkey, no browser, no provider, no device). **ARGUED** means read from the design and the code, not run, including anything I ran only against my own transcription of a rule. The model covers MP2-226 steps 1 to 5 and `lineageOf`. Steps 6 to 8 (inflating the stream, relating key histories, the strict body parse) do not exist yet, so everything I say about them is ARGUED. Platform facts are sourced where I checked them and marked "recalled" where I did not. No journey was run: `tests/e2e/provider.ts` and the CDP journeys default to port 8787, which I was told not to touch. The counterexamples are in one scratch file, `packages/protocol/test/v2/review32.test.ts`, in a clone at `6fede2ed`. That file is not committed. It is reproduced whole in the appendix. Run: `bun test packages/protocol/test/v2/review32.test.ts`, with 7 passing. The design's own model tests still pass (`value-session.test.ts`, 19 pass).

## Verdict

**Build with named changes.** The envelope does what it is for. A party that can write the stored value and cannot use the passkey or a session key can no longer plant anything. Every assertion I could obtain from a link, a backup, a value, a usage report, a close, an account deletion or a key-accept failed to authorize a key I held. R4-2 closes for that party.

The design fails its own rules in seven places:

- The write discipline does not do what the owner asked for a writer who writes often.
- The basis is not bound to a passkey, though values are per passkey.
- An honest passkey rotation lands on a refusal, and 32.16 does not say whether "Replace" can then write.
- "Detected and repaired" is false when the replaced writer's browser is gone.
- The session signature is malleable, so the chain can be made to cry wolf.
- The default first visit is the riskier one.
- The exposure to script running as Studio is larger than limit 3 says. The owner must be told in plainer words before this is built.

Only F1 asks for a new mechanism, the revocation lever, and only if the owner accepts the exposure. Each change is listed with its finding.

**What must change before unit 1**, because it touches the format or the port:
- the owner's ruling on F1, which may pick 32.14 instead;
- F3, the basis as `{ credentialId, digest }` that only a passkey call sets;
- F6, form H removed from the format;
- F7, low `s`, or the value's name defined without its signature.

**What can land in unit 2 or 3:** F2's second clock, F4, F5, F8 and F9. A High finding stays open until the owner rules. Nothing here should be read as permission to start unit 1 before that ruling.

## Findings, most severe first

### F1. High, ARGUED (one part CONFIRMED). Script running as Studio gets more than limit 3 says, and it keeps it after it is gone

Limit 3 and MP2-224 say script in Studio's origin "cannot take the session key away", and that "a script on the Studio page can therefore not turn a reviewed prompt into an authorization of a key it holds". The second sentence is true only of an API caller. It is false of page script:

1. **One tap gives an off-device key.** The challenge of a read (unlock, Refresh, sign-in, the settings "Save" read) is built in page script (`armRead`, `passkey.ts`). So is the challenge of a write-only save (`saveCeremony`, `sign.ts`: "nothing it returns is kept"). A script or extension that changes `options.publicKey.challenge` to `sessionChallenge(ownKey)` before the person's tap gets a form R authorization of a key it generated **extractable**. The person sees an ordinary prompt, the write or read still happens, and nothing is verified. The same holds for a head ceremony: a script can arm the derived nonce for its own key. The commit then fails on the nonce, the person sees "Try again", and the assertion still authorizes the script's key, because an authorization's validity never depends on a commit. CONFIRMED, E7: the model accepts an authorization over an exported key whose private half was moved and used elsewhere. The reader cannot tell a non-extractable key from an exported one.
2. **Pre-signed values.** With the real key a script can sign any number of values while the page is open, each with any `previous`, and send out the bytes. Readers accept any `previous` (E7). A provider, or whoever controls the account without the device, can deliver them months later.
3. **No revocation short of retirement.** Lock, "Remove from this browser" and Delete account delete the local key and revoke nothing (32.5's table). Retiring the passkey is the only end, and a writer with one passkey must add another first. The writer has no list of authorized sessions, so they cannot know they need to.
4. **The key is on disk, at least in Chromium.** `extractable: false` is an API promise. WebKit wraps a stored CryptoKey under a master key it keeps in the Keychain (read, WebKit source `Source/WebCore/crypto/cocoa/SerializedCryptoKeyWrapCocoa.mm`, `createAndStoreMasterKey`). So a copy of a Safari profile alone does not yield the key. Chromium's IndexedDB serialization of a CryptoKey is **recalled, not verified** to hold the key material unwrapped. If it does, anyone who copies a Chrome profile gets a key that never expires: malware, a backup, a forensic image. Today the profile holds nothing that signs. Verify Chromium before the owner rules.
5. **Laundering into proofs.** Every device that reads such a value takes it as signed state: its entries, its renames and its deletions, which are applied on arrival (`signed-deletion`). The device's next ordinary publish signs a real head over it with nothing shown, and that head goes into links that verify for every reader.
6. **The gate does not guard the key.** The unlock flag is per tab, and the stored key is per origin. Script in any Studio-origin page can open the IndexedDB database and sign with no tap at all: a locked tab, a tab opened later, the probe page. That includes a tab opened days after the person's last visit, as long as the key was kept. The gate rule of 32.5 ("opens only when the flag is set and the stored session loads") is a rule for the interface, not for the key.

Today such script needs the person's next tap per signature, and its output dies with the page unless it rides a tap. After this change, one tap at any time gives a key that writes signed state to every device until the passkey is retired. The precondition is real. A hostile or compromised browser extension with access to the Studio origin is an ordinary case. The strict CSP does not stand against an extension.

**Change.** Rewrite limit 3 and MP2-224's last paragraph in these words: "one read, save or publish tap under hostile script authorizes a key the script can carry off the device. Values it signs are accepted by every device, deletions included, until that passkey is retired. Nothing in Lock, Remove or Delete account revokes it." Put that sentence to the owner as a decision, beside 32.14's fallback, which has none of this exposure. If the owner accepts it, add the one lever the design lacks: a revocation that does not need a second passkey. For example, a session generation number in the key history. Form R's challenge commits to it. "Sign out other sessions" signs a new epoch with the current passkey, and readers that hold the newer history refuse older generations. The ruling against time (32.9 item 4) stays right. A generation is enforced by the key history, not a clock.

### F2. Medium, ARGUED (run on my transcription of the rule). A write keeps the basis fresh, so a busy tab never reads again

32.16, MP2-227: "The basis lapses … when any of these holds: 30 minutes have passed since the last passkey call that read or wrote (`READ_FRESH_MS`)", and a basis is "the digest of the value it last read from the passkey, or last wrote to it with `written: true`". W4 encodes the same thing as `readIsFresh({ contactAt, hiddenFor, now })`, with one `contactAt`. So a write restarts the window. E2 runs my transcription of those sentences, not the designer's model. A tab that publishes every 25 minutes for 8 hours makes 19 writes on one read made at 0:00.

```ts
for (let t = 25 * 60_000; t <= 8 * 3_600_000; t += 25 * 60_000) { if (!readIsFresh({ contactAt, now: t })) { reads++; contactAt = t; } contactAt = t; }
expect(reads).toBe(1);
```

That is today's "a tab left open reads never again", which the owner asked to end ("if you go to write on a device it looks to make sure it has everything in the passkey first"). Each of those writes can replace another device's write. That device's next read detects it, if the device comes back (F5).

**Change.** Two clocks: 30 minutes since the last read or write, and a hard cap since the last **read** (for example 2 hours). Writing stays cheap for a writer in flow, and the gap becomes bounded. The cheaper-looking fix, letting only reads refresh, costs a second prompt on every publish more than 30 minutes after the unlock. Add W5: a write does not extend the cap.

**The price of the numbers as they stand** (ARGUED from 32.16's table). Take a writer who unlocks on a phone, drafts for an hour and publishes once. They make 3 prompts (unlock, "Refresh", "Sign and publish"), where today they make 2 in a new tab. Switching to another app for 5 minutes changes nothing more, because the one "Refresh" at publish covers it. So "Refresh" stands in front of the first publish of nearly every phone session longer than 30 minutes. Measured only on the design's own arithmetic. It also buys little against the larger part of the race, the provider's sync delay, which 32.16 says is unmeasured and which no window shortens. Measure the sync delay on the owner's devices (32.13 unit 4) before fixing the numbers.

### F3. Medium, ARGUED from the code. The basis is per session, but values are per passkey

Each passkey has its own value (27.7, "two identity passkeys are two copies"). The basis is "the digest of the value it last read" in a session (MP2-227, `SessionPort.basis()`), and no passkey is named. Writes that go to a passkey other than the one the session read:

- `saveToNewPasskey` (`apps/web/src/studio/credentials.ts`) writes the new passkey's value from the old passkey's session.
- The Passkeys dialog's "Save" beside a stale passkey is "one get() on that passkey, write only" (27.7).
- Two tabs. Tab 1 unlocked with P1 and holds P1's basis in memory. Tab 2 unlocks with P2, and `readIdentity` calls `preferCredential(P2)` in the shared store. Tab 1's next publish signs with the preferred key and writes P2's value on P1's basis.

A fourth path concerns what sets the basis. `value.merge` is offered to page scripts over the bridge with `interactionRequirement: 'none'` (`packages/core/src/ops/v2/index.ts:108`, the `local` meta). W1's own comment says its software session's basis is set by "a `value.merge` or a write". If core sets the basis on `value.merge`, a script that kept old bytes satisfies "a fresh read" with no passkey call, and 32.16's "this holds for every caller" fails. W1, as written, would pass in that case, so it does not prove that a write needs a passkey read.

Each is a write with no read of the passkey written, so the owner's rule fails. Each names, as `previous`, a digest from another passkey's chain, so every later reader of that passkey reads `unknown`.

**Change.** Make the basis `{ credentialId, digest, readAt }`. Only the host sets it, from its own `get()` result (`passkey.ts` `read`, or a write that answered `written: true`), and never from `value.merge`'s parameters. Let `writeFor` refuse `read-needed` when the ceremony's `credentialId` differs from the basis's. A passkey added in this session has basis "nothing" for its own credential id, as a created one does. Add a test per path above.

### F4. Medium, CONFIRMED in part. Rotating a passkey always ends on a refused value, and 32.16 does not say whether "Replace" can write

The rotation the product offers is to add a new passkey and then retire the old one. Walk it with section 32 in place:

1. The session is unlocked with P_old, so its authorization is by P_old.
2. "Save to new passkey" writes P_new's value with an envelope authorized by P_old.
3. The retirement's approval is a `get()` on P_new that writes P_new's value (27.11), still under P_old's authorization.
4. The session's own passkey is now retired, so it may not write (32.5), and the gate asks for an unlock with P_new.
5. That read finds P_new's value authorized by a retired key. It is refused `retired-writer`: "This passkey's copy was last saved with a passkey you removed." The only offer is "Replace".

CONFIRMED, E6: the value opens while both keys are active and is `authorization-key` once only P_new is.

So every rotation whose session was unlocked with the old passkey (the usual case, since it was the only one) shows the line meant for a hostile retired key. The retirement part costs 3 prompts (approval, unlock, "Replace") where 32.8 counts 2. Then two holes:

- **"Replace" may never be able to write.** It is a write, and a write needs a basis. 32.16 never says whether a read whose value was refused sets one. If it does not, "Replace" leads to "Refresh", the read is refused again, and the loop never ends. The same loop meets every other refusal: limit 2's blocked writes, `unreadable`, `unvouched`.
- **The lost-device case.** The writer loses the phone that holds P_old and retires P_old from the laptop. The phone's last honest write to P_new is refused whole. The laptop can only "Replace" it, which removes the phone's last entries from the passkey for good, or never write again. The design offers no third way. A fresh browser, which has no anchor, would read the same value under its own key history (limit 5). So the writer is not locked out, but nothing on the screen says so.

**Changes.**
- State that every read sets the basis to the digest of what it read, whatever the verdict, so "Replace" can write.
- Fold the unlock and the Replace into the rotation's own flow and count them (32.8). Do not show the hostile-key line for a rotation this browser performed.
- On a `retired-writer` refusal, also offer "Open this copy as a backup". It brings the value in as unsigned input under 29.8's restore rules, shown before it is signed, by the person's explicit choice, exactly as a restored file is. That keeps rule 1 (nothing from a refused value is listed or signable unseen) and gives the lost-phone writer their entries back.

### F5. Medium, CONFIRMED. A replaced write whose browser is gone is lost silently

32.16 says a replaced write is "never silently" lost and is "repaired by Save". That needs a browser that saw the replaced value to come back. E3:

- A and B both read V0.
- A publishes E, which writes V1 on V0, and then "Remove from this browser". That is the normal end of a borrowed computer.
- B, inside its window, writes V2 on V0.

B's lineage reads `same`, a fresh browser reads `first`, and no browser holds V1's digest. E is gone from the passkey and from every Studio, and survives only in a link the writer copied. Clearing site data and Safari's eviction of script-writable storage (F6) give the same end, with no act by the person.

**Change.** Correct the claim in 32.16 and 32.11 to "detected and repaired if a browser that saw the replaced value reads again". Before "Remove from this browser" and Delete account, make one read, and say plainly that a write in the last few minutes may still be replaced by another device. Point to "Back up" first. Add the case to limit 4.

### F6. Medium, ARGUED. Choose form R for the first visit, and delete form H

Two walks under the default, form H:

- *Create, publish, close the browser, open a second device.* The passkey holds no bytes. Device 2 takes the sign-in with no value: 3 prompts, nothing listed. The writer believes the entry is lost. The link they shared is valid, because it carries its head proof under epoch 0. Device 1, when reopened, shows "Save" after its unlock. If device 1 is inside its first window, its basis is "nothing". Its "Save" then writes blind over anything device 2 wrote meanwhile, which device 2 detects later as `unknown`.
- *Create, publish, clear site data.* The entry exists in its link and in any backup, and nowhere else.

On the owner's phone this is not an edge case. WebKit deletes "all of a website's script-writable storage after seven days of Safari use without user interaction on the site", IndexedDB included. A web app added to the home screen keeps its own counter (read, webkit.org/blog/10218). 32.5 records that `navigator.storage.persist()` answered false on that phone. So a writer who publishes once from iPhone Safari and does not come back within that time loses the only copy that is not a link (ARGUED from WebKit's published policy, not measured here; the 7-day cap would also delete the stored session key, which only costs an unlock).

Prompts to have one entry on two devices: H costs 2, then 3 on the second device, which still shows nothing until device 1 saves. R costs 3, then 1. Under form R the first entry is on the passkey at once, and four special states disappear: "writes nothing", the "Save" line after the first publish, the basis "nothing" of a created passkey, and the empty passkey on device 2. With them go `headNonce`, the derived nonce, MP2-221's second form, the `authorization() null` session, and rule 3's second case. That is a smaller surface to attack. 32.16 already ranks "has everything in the passkey" above the prompt count. The same ranking picks R.

**Change.** Default to form R. Delete form H from the format before unit 1, because a form in the format is a form every reader must check for ever. If the owner keeps 2 prompts, state ruling 15's price in F6's words, the seven-day eviction included.

### F7. Low to medium, CONFIRMED. The session signature is malleable, so a provider can make the chain cry wolf and hide a rollback

`r || s` sits outside everything signed, and `valueDigest` hashes the whole value. Replacing `s` with `n − s` needs no key and yields a second authentic value with another digest (E1):

```ts
expect((await openEnvelope(malleate(v1), active, PROFILE)).ok).toBe(true);
expect(lineageOf(await of(malleate(v1)), { last: digest(v1), seen: [digest(v0)] })).toBe('replaced');           // v1 itself, served again
expect(lineageOf(await of(malleate(v1)), { last: digest(v2), seen: [digest(v0), digest(v1)] })).toBe('replaced'); // a put-back v1 escapes 'rolled-back'
```

The provider can therefore show "Another device saved without the changes made here" for no reason, after every write. Each false line invites a "Save" prompt. A value put back can be shown as a lost update in place of a rollback. "A provider cannot forge the chain" (32.16) holds for `previous` and fails for the digest. The assertion's own DER signature is malleable too, but it sits inside the authorization, which the session signature covers, so that one is safe.

**Change.** Write `s` low (WebCrypto does not, so the writer normalizes), and refuse a high `s` at step 3 as `session-signature`. Or name a value by the digest of everything but the session signature. Add a vector for each.

### F8. Low, measured on fixtures. Chrome's write limit costs more than 32.6 says

The model's client data is the minimal JSON. Chrome adds, in about one call in five, the member `"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"`, which is about 110 bytes (read, Chromium `components/webauthn/core/browser/client_data_json.cc`: `if (base::RandDouble() < 0.2)`). So the same writer's envelope changes size from one prompt to the next. E5 measured the envelope at 456 bytes in read form with minimal client data, and 565 with that member. The head form is about 51 more. `packValue` on the fixtures' short entries, under a one-key history:

| State | Today, 2,047 | 32 as measured, 1,592 | With Chrome's member, 1,483 |
| --- | --- | --- | --- |
| 1 publication of 10 | 10 whole | 10 whole | 10 whole |
| 2 publications of 10 | 20 whole | 12 by title, no text | 10 by title |
| 3 publications of 10 | 15 by title | 4 by title | 2 by title |

A second passkey's epoch takes more, an estimate of a few hundred bytes, not measured: the fixtures have one epoch. So the fixed part leaves almost nothing. Such a browser then falls under capacity rule 6: it signs and does not write, and the account menu says "This browser cannot save to your passkey. Keep a backup". That happens at about a third of today's size. **Change:** quote the bound with Chrome's member in 32.6. Say in 27.6 that a Chrome-only writer stops saving to the passkey at about 2 publications.

### F9. Low, ARGUED. Smaller gaps

- **A tab of the old build on another device.** `versionchange` withdraws old tabs in one browser only. An old tab on another device still writes format 6 blindly after the switch, because format 6 needs no read before a write. So during a rollout an honest, unvouched value can exist, which contradicts ruling 10. The owner's standing rule that values from before a format change are void covers the owner's data. Say it in 32.13.
- **A refused large write.** After Chromium refuses the whole request and the call is made again without the write, `written` is null. 32.16 then lapses the basis ("did not say"), though nothing was written. Lapse it only when a write was asked.
- **The bridge.** The bridge strips `write` from a ceremony it hands out (`bridge.ts`, release review S2). After the change `write` is a sealed, vouched value made before any tap (T12 merges one). If the bridge ever stopped stripping it, a script could get a vouched value with no tap. Name that in MP2-224 and test it at the bridge.
- **32.11 item 8 now has a worse result.** An authenticator that stores the value and then fails the call leaves a head marked vouched that no passkey signed. Under 32.8's change other browsers apply it, its deletions included. It is still content honest Studio prepared, so this is low. It is now applied rather than shown.

## The attacks, one by one

**1. Authorization forgery.** Not broken for a party without page script.

- Form R's tag differs before the first NUL from `manifest:webauthn:1`, which every row of 31.4 and every purpose `/usage` verifies hash under.
- Registration and save challenges are 32 random bytes. The probe page's challenge is the digest of `"manifest.page probe challenge"` or random bytes, so none commits to a session key.
- Form H binds the session public key and the salt through the nonce. A second key needs a second preimage (`value-session.test.ts` M5 and M6 pass).
- A head proof with a random nonce cannot be offered as form H.
- Close, account-deletion, authority and key-accept proofs differ in purpose.
- Reusing an honest authorization with another body fails the session signature. Swapping `previous` fails it too (M10).
- An old authorization with its old body is rollback, which limit 1 accepts and which only a browser with memory detects (subject to F7).
- An honest authorization with a stolen or exported key is F1.

**2. No fallback.** The product decodes a value in three places: `merge.ts:905`, and `gate.ts:145` and `gate.ts:257`. The design replaces all three with `openValue`. The CLI, the reader package and `/usage` never read a value (grep of `packages/cli/src`, `packages/reader/src`, `apps/web/src/usage`). A backup restore reads files, not values. No honest path writes an unvouched value except F9's old tab. A read whose value is refused still needs a defined basis (F4). A key evicted in the middle of a session costs nothing until the next load, because the tab keeps it in memory. That load is locked, and its unlock is the read. A browser that signs in holding nothing, and whose sign-in value is refused, starts `ahead` (29.9). It is still offered "Replace", which would write a value holding nothing over the passkey. 29.9 withholds "Replace" only for a value of ours read whole. Withhold it also from a browser that holds no publication, and say "Open Studio on a device that has your publications". Test helpers decode with `unpackValue`: `prompt-timing.ts`, `trust-support.ts`, `trust-V2.ts`, `expiry.ts`, `trust-M2.ts`, `look-planted.ts`, `planted-untitled.ts`, `trust-M3.ts`, and `factory/protocol-v2/pack/vectors.ts`. Unit 3's list names some of them, not `prompt-timing.ts`, `trust-V2.ts`, `expiry.ts`, `planted-untitled.ts` or the pack vectors. When `unpackValue` goes, the pressure will be to keep a bare decoder "for tests". They should call `openValue` with `held: null`, which opens every honest value.

**3. No laundering.** Not broken for honest writers, judged from the design text and today's `merge.ts`. The standing code does not exist yet, and J2 was not run. These are the places a log's head is replaced, and the writer's-table row each lands on:
- `mergeInto` taking a new or extending head (`take`, `merge.ts:623`): vouched from a vouched value, else proven or unsigned as it came.
- An older proven head over the same tree (`:628`), and the same head arriving with a proof (`:643`, `signs`): they raise standing only on new evidence (rule 2, item 2).
- A fork kept here: unchanged.
- A fork lost here: the republished head is built as `take({ ...p, head: republished.head, …, authorization: republished.editions.length > 0 ? null : p.authorization })` (`:691`). If the build adds `vouched` to the remote beside `authorization`, that spread carries the winner's vouch onto the republished head. That is the one concrete laundering hazard I found. T8 catches it, so keep T8 and add a unit assertion at that line.
- A link or a file (`remoteOfLink`): it carries its own proof, so it is never vouched.
- A restore: unsigned rows stay unsigned (29.8).
- A retirement: judged at use (32.4).
- A head this browser signs: the one row that makes a list.

In short: The writer's table copies a list or writes null, and its only source of a new list is the ceremony being signed, whose unsigned covers the door shows first. Unsigned input from a file, a retired key, a lost fork or an adopted link goes out with `vouchers: null` and stays unsigned at the next reader. A rename and a "Save" that signs pass through the same door. A delete with no covering signature writes nothing. The reader adds the envelope's key, so a vouch dies wherever its relay's passkey is retired. Two things depend on the implementation and need a test each. First, `vouched` must be dropped whenever the log's head changes other than by taking a vouched head (T8 covers only the lost fork). Second, voucher indices must be resolved against the value's own frame before the key history is replaced. Killing a vouch on retirement also makes the honest entries behind it unsigned, and they are signed again at first use (flow 7). That is recoverable and not lost. Script running as Studio launders freely (F1).

**4. The first visit.** F6.

**5. Read before write.** Both reading and both writing, a delayed or reordered sync, a stale synced copy read as fresh, and a publish at minute 29 all end the same way. A device whose write was replaced detects it at its next read as `replaced` or `unknown` and repairs it with "Save" (W2's shape). Nothing signed is lost while that device exists. What fails: F2 (a busy tab), F3 (another passkey), F5 (the device is gone), F7 (false alarms).

**6. The new exposure.** F1. The answer to the question is yes. "Another device countersigns it with nothing shown" understates a key that leaves the device and outlives the page and the person's Lock.

**Steps 6 and 7, and limit 5** (ARGUED). Step 6 takes a longer history before step 7 checks the authorizing key in it. Take a reader that knows a retirement and a value whose history forks from the reader's after it. Step 6 refuses it as diverged, with both lists, before step 7 runs. A reader that does not know the retirement takes a longer branch that the retired key signed. That is 29.5's "What remains", unchanged. The session key adds nothing to what the retired key could already sign. So limit 5's "no worse than today" holds as argued.

**7. Retirement and recovery.** F4. No permanent lockout: a fresh browser reads what an anchored one refuses (limit 5). But the screen offers only "Replace", which in the lost-phone case throws the phone's honest last entries away.

**8. What must not move.** Confirmed. The design does not touch the link format, the head preimage, the reader package, the link and claim vectors or `/usage` (32.8, and grep as above). A head proof with a session-bound nonce passes `verifyHeadProof` (M9) and `verifyHeadClaim`, the usage endpoint's verifier (E4, CONFIRMED). The sizes are F8.

**9. The tests.**
- M1 to M11 prove what they say on the model. M6 rightly accepts the rollback.
- T1, T3 and T9 prove the package matches the model. T9's title names "a retired passkey's" assertion, and its body tests none.
- T5 is a body swap under an honest envelope, the same attack as T3. It does not test the writer's table, which is what rule 2 needs. Replace it with a sequence: an unsigned item restored into A, A writes, B reads and asserts the item unsigned. Add the same for an adopted link from a retired key, and for a voucher retired after the relay.
- T6, T7 and J2 prove the benefit (no marks on an honest second device), not no-laundering. T8 is the only laundering test.
- T10, T11 and J1 prove the provider-only attack fails. They model no session-key holder.
- W1 proves a write needs a `value.merge`, not a passkey read (F3). W2 proves one detection. W3 proves convergence. W4 enshrines F2's rule.
- S1, S2 and S3 match names and regular expressions, so a renamed decoder or `navigator.credentials['get']` passes them.
- No test covers F1 to F7, F9's bridge case, rotation, the basis after a refused read, or "Replace" writing after a refusal.

## The fallback of 32.14

Writing the value as it stood before the act closes R4-2 with fewer new risks.

What goes away, because there is no session key:
- the off-device authorization and the pre-signed values of F1;
- a key at rest and the missing revocation;
- the malleable envelope of F7;
- the rotation refusal of F4.

What it changes in the reader: it takes a head only with a counting proof, and the 31.4 challenge set stays as it is.

What it leaves open: the body stays unsigned, so splices of old proven heads (M7) and blocked writes (M8) remain. So does the per-passkey basis of F3, if 32.16 is built beside it.

The cost falls on every act. A second device is one act behind. The newest act lives in one browser until the next write, which is F5 and F6's failure for every act rather than for the first. "Save" shows after every act. Putting an act on another device at once costs a second prompt, so a phone-and-laptop writer pays 2 prompts per act where section 32 asks 1. It is the safer build, and the worse product for a writer with two devices. The choice between them is F1's question, and it is the owner's.

## What I attacked and could not break

- Planting by a party that holds only the stored bytes, in every form I tried: a swapped, extended or cut body, a raised standing, a stripped envelope under either first byte, a swapped `previous`.
- Domain separation of form R against every challenge in 31.4, section 30 and the probe page.
- Form H against a link's public assertion, any salt, and another key.
- An authorization at another origin or without user verification.
- `verifyHeadClaim` and `verifyHeadProof` on a derived nonce.
- Laundering through an honest writer from a restored file, a retired key, a lost fork or an adopted link.
- The bridge handing a script a nonce or a sealed value today.
- A lockout with no way out.

Next action: the designer amends 32 for F1 to F8, or puts F1 and 32.14 to the owner as one decision. Then the tests are added, and unit 1 can start.

## Appendix: the counterexamples

`packages/protocol/test/v2/review32.test.ts`, placed beside `session-model.ts` in a clone at `6fede2ed`. Run it with `bun test packages/protocol/test/v2/review32.test.ts`: 7 pass. E2 is a transcription of a rule, not the designer's model (F2). E5 prints the table of F8.

```ts
// Design review 32 counterexamples, run against session-model.ts. SOFTWARE KEYS. Not committed.
import { expect, test } from 'bun:test';
import { encodeBase64Url, foundPublisher, publicationIdOf, sha256, verifyAuthorityChain, type AuthorityCertificate, type PublicKey } from '../../src';
import { headSigningRequest, verifyHeadClaim, verifyHeadProof } from '../../src/v2/link';
import { epochZeroHash, headClaim, type Head, type WebAuthnProof2 } from '../../src/v2/types';
import { encodeValue, packValue } from '../../src/v2/value';
import { PROFILE, rawSignatureToDer, softwareAuthenticator, type SoftwareAuthenticator } from '../software-authenticator';
import { NO_PREVIOUS, concat, encodeAuthorization, lineageOf, openEnvelope, seal, sessionChallenge, sessionKey, sessionNonce, signingInput, split, valueDigest, type Bytes } from './session-model';
import { makeAuthor } from './value-fixtures';

const utf8 = (t: string) => new TextEncoder().encode(t);
const b64 = (b: Uint8Array) => encodeBase64Url(b);
const from64 = (t: string) => Uint8Array.from(Buffer.from(t, 'base64url'));
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const big = (b: Uint8Array) => b.reduce((v, x) => (v << 8n) | BigInt(x), 0n);
const bytes32 = (n: bigint) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * (31 - i))) & 0xffn));

async function assertOver(passkey: SoftwareAuthenticator, challenge: Uint8Array, extraClientData = '') {
  const clientDataJSON = utf8(`{"type":"webauthn.get","challenge":"${b64(challenge)}","origin":"${PROFILE.origin}","crossOrigin":false${extraClientData}}`);
  const authenticatorData = new Uint8Array([...(await sha256(utf8(PROFILE.rpId))), 0x05, 0, 0, 0, 3]);
  const signature = rawSignatureToDer(await passkey.sign(concat(authenticatorData, await sha256(clientDataJSON))));
  return { clientDataJSON, authenticatorData, signature };
}

async function world() {
  const passkey = await softwareAuthenticator();
  const { publisher, authority } = await foundPublisher(passkey.publicKey, passkey.credentialId, '2026-11-24T00:00:00.000Z');
  const chain: AuthorityCertificate[] = [{ body: authority, approvals: [] }];
  const verified = await verifyAuthorityChain(publisher, chain, PROFILE, '/authorityChain', '/publisher', { epochZeroApproval: 'optional' });
  const keyId = publisher.foundingKey.keyId;
  const active = new Map<string, PublicKey>([[keyId, passkey.publicKey]]);
  const author = await makeAuthor();
  const stream = new Uint8Array((await encodeValue({ ...(await author.state([])), content: [] })).subarray(1)) as Bytes;
  return { passkey, publisher, chain, verified, keyId, active, stream };
}
type W = Awaited<ReturnType<typeof world>>;

// sessionKey() returns { publicKey, sign }; alias for readability above
const sk = async () => {
  const k = await sessionKey();
  return { publicKey: k.publicKey, session: k.sign };
};

const of = async (v: Uint8Array) => ({ digest: await valueDigest(v), previous: split(v)!.previous });
/** The same value with the session signature's s replaced by n - s: no key needed. */
function malleate(value: Uint8Array): Uint8Array {
  const n = (value[1]! << 8) | value[2]!;
  const at = 3 + n + 32;
  const out = value.slice();
  const s = big(value.subarray(at + 32, at + 64));
  out.set(bytes32(N - s), at + 32);
  return out;
}

test('E1 malleability: a provider makes a second authentic copy of any value, with another digest, and lineage misreads it', async () => {
  const w = await world();
  const s = await sk();
  const authorization = encodeAuthorization({ form: 1, keyId: w.keyId, sessionKey: s.publicKey, ...(await assertOver(w.passkey, await sessionChallenge(s.publicKey))) });
  const writeOn = async (stream: Uint8Array, on: Uint8Array | null) => {
    const previous = on === null ? NO_PREVIOUS : await valueDigest(on);
    return seal(authorization, await s.session(signingInput(authorization, stream, previous)), stream, previous);
  };
  const v0 = await writeOn(w.stream, null);
  const v1 = await writeOn(concat(w.stream, Uint8Array.of(1)), v0);
  const v2 = await writeOn(concat(w.stream, Uint8Array.of(2)), v1);
  const v1x = malleate(v1);
  expect((await openEnvelope(v1x, w.active, PROFILE)).ok).toBe(true);
  expect(Buffer.from(await valueDigest(v1x)).equals(Buffer.from(await valueDigest(v1)))).toBe(false);
  // A browser whose last value is v1 is served v1 again, re-signed by arithmetic: the line is "a lost update, for certain".
  expect(lineageOf(await of(v1x), { last: await valueDigest(v1), seen: [await valueDigest(v0)] })).toBe('replaced');
  // A browser at v2 is served v1 put back: it escapes 'rolled-back' and reads as 'replaced'.
  expect(lineageOf(await of(v1), { last: await valueDigest(v2), seen: [await valueDigest(v0), await valueDigest(v1)] })).toBe('rolled-back');
  expect(lineageOf(await of(v1x), { last: await valueDigest(v2), seen: [await valueDigest(v0), await valueDigest(v1)] })).toBe('replaced');
  // Each malleated copy is a new digest that fills the 64-slot memory: two copies per value, endlessly re-servable.
  expect(Buffer.from(await valueDigest(malleate(v1x))).equals(Buffer.from(await valueDigest(v1)))).toBe(true);
});

test('E2 freshness as written: a tab that writes every 25 minutes never reads again', () => {
  // DESIGN 32.16 and W4: the basis lapses 30 minutes after "the last passkey call that read or wrote" (contactAt).
  const READ_FRESH_MS = 30 * 60_000;
  const readIsFresh = ({ contactAt, now }: { contactAt: number; now: number }) => now >= contactAt && now - contactAt < READ_FRESH_MS;
  let contactAt = 0; // the unlock read
  let reads = 1;
  for (let t = 25 * 60_000; t <= 8 * 3_600_000; t += 25 * 60_000) {
    if (!readIsFresh({ contactAt, now: t })) {
      reads++;
      contactAt = t;
    }
    contactAt = t; // the write answered written: true; it sets the basis and the time
  }
  expect(reads).toBe(1); // 19 writes over 8 hours on a basis read once at 0:00
});

test('E3 a replaced write whose browser is gone is detected by nobody', async () => {
  const w = await world();
  const a = await sk();
  const b = await sk();
  const mk = async (k: typeof a) => encodeAuthorization({ form: 1, keyId: w.keyId, sessionKey: k.publicKey, ...(await assertOver(w.passkey, await sessionChallenge(k.publicKey))) });
  const [authA, authB] = [await mk(a), await mk(b)];
  const write = async (k: typeof a, auth: Bytes, stream: Uint8Array, on: Uint8Array | null) => {
    const previous = on === null ? NO_PREVIOUS : await valueDigest(on);
    return seal(auth, await k.session(signingInput(auth, stream, previous)), stream, previous);
  };
  const v0 = await write(a, authA, w.stream, null);
  // Both read v0. A publishes entry E (v1), then "Remove from this browser": A's memory and data are gone.
  const v1 = await write(a, authA, concat(w.stream, utf8('E')), v0);
  expect((await openEnvelope(v1, w.active, PROFILE)).ok).toBe(true);
  // B, still inside its fresh window on v0, publishes: v2 is built on v0 and lacks E.
  const v2 = await write(b, authB, concat(w.stream, utf8('F')), v0);
  const memB = { last: await valueDigest(v2), seen: [await valueDigest(v0)] };
  expect(lineageOf(await of(v2), memB)).toBe('same');
  expect(lineageOf(await of(v2), { last: null, seen: [] })).toBe('first');
  // No browser holds v1's digest, so no read anywhere names the loss.
});

test('E4 the usage endpoint verifier accepts a head proof whose nonce commits to a session key', async () => {
  const w = await world();
  const epochZero = await epochZeroHash(w.chain);
  const fake = (n: number) => b64(new Uint8Array(32).fill(n));
  const head: Head = { v: 2, kind: 'head', publisherId: w.publisher.publisherId, publicationId: await publicationIdOf(w.publisher.publisherId, fake(1)), publicationHash: fake(2), revision: 1, size: 1, root: fake(3), createdAt: '2026-11-24T00:00:01.000Z' };
  const s = await sessionKey();
  const nonce = await sessionNonce(s.publicKey, new Uint8Array(16).fill(9));
  const request = await headSigningRequest(head, epochZero, w.keyId, nonce);
  const proof = (await w.passkey.prove('publication-head' as never, request.commitmentHash, w.keyId, { nonce })) as unknown as WebAuthnProof2;
  expect((await verifyHeadProof(head, proof, epochZero, w.verified, PROFILE)).keyId).toBe(w.keyId);
  const claim = await headClaim(epochZero, head);
  const out = await verifyHeadClaim(claim, { nonce: proof.nonce, clientDataJSON: proof.clientDataJSON, authenticatorData: proof.authenticatorData, signature: proof.signature }, w.passkey.publicKey, PROFILE);
  expect(out.keyId).toBe(w.keyId);
});

test('E5 envelope size with Chrome-style client data, and what fits under 2,048', async () => {
  const w = await world();
  const chromeExtra = ',"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"';
  const plain = (await (await readSession2(w, '')).writeOn(w.stream, null)).length - w.stream.length;
  const chrome = (await (await readSession2(w, chromeExtra)).writeOn(w.stream, null)).length - w.stream.length;
  const author = await makeAuthor();
  const rows: string[] = [`envelope: read form ${plain} plain client data, ${chrome} with Chrome's extra member; head form adds ~51`];
  for (const pubs of [1, 2, 3]) {
    const helds = [];
    for (let p = 1; p <= pubs; p++) helds.push(await author.held(await author.publication(p), 10, { start: Date.UTC(2026, 0, p) }));
    const state = await author.state(helds);
    for (const cap of [2047, 2048 - plain, 2048 - chrome, 2048 - chrome - 51]) {
      try {
        const packed = await packValue(state, cap);
        rows.push(`${pubs} publication(s) of 10, capacity ${cap}: ${packed.bytes.length} bytes, records ${packed.editions.records}, text ${packed.editions.text}, whole ${packed.editions.whole}, proofs ${packed.proofs}`);
      } catch (e) {
        rows.push(`${pubs} publication(s) of 10, capacity ${cap}: does not fit (${(e as Error).message.slice(0, 60)})`);
      }
    }
  }
  console.log(rows.join('\n'));
});
async function readSession2(w: W, extra: string) {
  const s = await sk();
  const authorization = encodeAuthorization({ form: 1, keyId: w.keyId, sessionKey: s.publicKey, ...(await assertOver(w.passkey, await sessionChallenge(s.publicKey), extra)) });
  return { writeOn: async (stream: Uint8Array, on: Uint8Array | null) => seal(authorization, await s.session(signingInput(authorization, stream, on ? await valueDigest(on) : NO_PREVIOUS)), stream, on ? await valueDigest(on) : NO_PREVIOUS) };
}

test('E6 add-then-retire: the new passkey’s value, written by a session the old passkey authorized, is refused once the old one is retired', async () => {
  const w = await world();
  const fresh = await softwareAuthenticator();
  const value = await (await readSession2(w, '')).writeOn(w.stream, null); // saveToNewPasskey: the session was unlocked with the old passkey
  const both = new Map<string, PublicKey>([...w.active, ['NEWKEY', fresh.publicKey]]);
  expect((await openEnvelope(value, both, PROFILE)).ok).toBe(true);
  const afterRetire = new Map<string, PublicKey>([['NEWKEY', fresh.publicKey]]);
  expect(await openEnvelope(value, afterRetire, PROFILE)).toEqual({ ok: false, refusal: 'authorization-key' });
});

test('E7 an authorization for a key the page script made itself, used from another machine, and pre-signed values', async () => {
  const w = await world();
  // Script in Studio's origin arms the person's next read with the form R challenge of ITS key (extractable).
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)).slice(1);
  const authorization = encodeAuthorization({ form: 1, keyId: w.keyId, sessionKey: pub, ...(await assertOver(w.passkey, await sessionChallenge(pub))) });
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey); // leaves the browser
  const elsewhere = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const planted = concat(w.stream, utf8('planted, months later'));
  // Any `previous` is accepted: a value signed now fits whatever the passkey holds when it is delivered.
  const prev = crypto.getRandomValues(new Uint8Array(32));
  const sig2 = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, elsewhere, signingInput(authorization, planted, prev)));
  expect((await openEnvelope(seal(authorization, sig2, planted, prev), w.active, PROFILE)).ok).toBe(true);
});
```
