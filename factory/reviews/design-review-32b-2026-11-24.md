# Design review 32b: the amended session key, re-read before it is built (2026-11-24)

Reviewer: a non-author agent, model `claude-opus-5-5`. I wrote neither version of section 32, its tests, or design review 32.
Design read: `factory/protocol-v2/DESIGN.md` section 32 (32.1 to 32.17) at commit `e4fa628f`. HEAD at the time of review was `94a78473`, which changes only `factory/trail.md`. I also read design review 32, `session-model.ts`, `value-session.test.ts`, `packages/core/test/v2/vouched.test.ts`, `tests/unit/vouched-scan.test.ts`, `authority.ts`, `passkey.ts`, `capacity.ts` and MP2-193.

Evidence classes. **CONFIRMED** means I ran it in a clone at `94a78473` against the designer's model or against code that exists: software keys in Bun, with no passkey, browser, provider or device. **ARGUED** means read from the design and the code, not run. Section 32 is not built, so anything about what Studio or core would do is ARGUED, even when the bytes it would produce were run. The counterexamples are in one uncommitted scratch file, `packages/protocol/test/v2/review32b.test.ts`, reproduced in the appendix. Run `bun test packages/protocol/test/v2/review32b.test.ts` (5 pass). The design's own files still pass: `value-session.test.ts`, `vouched.test.ts` and `vouched-scan.test.ts` give 62 pass and 0 fail, with the `test.failing` marks counted as expected.

## Verdict

**Build with named changes.** F1 is still the owner's to rule on, and this review does not close it. Nothing here is High. The amendment closes F2, F4, F5, F7, F8 and F9 as written, F6 except on Chromium, and F3 in part. Its new parts have nine gaps. Three are Medium and one Medium-low:

- An armed write outlives the read it was built on.
- "Open this copy as a backup" hands the attacker that sign-out is for the show-before-sign door that 29.15 A says fails.
- The sign-out record travels only in the value, so any old-generation write erases it.
- `SessionPort` is three calls over a record that other tabs replace.

None of the nine changes the format of unit 1. N5 changes what step 6 calls "the same" key history, and unit 1 builds that, so N5 is settled before unit 1. N1, N4 and N6 shape the port and Studio's session module, so they are settled before unit 2. The rest are settled before unit 3.

## The first review's findings

| Finding | Closed? | Why |
| --- | --- | --- |
| F2, a write kept the read fresh | **Yes** | A write moves `digest` and never `readAt`. M16 runs review E2's tab: 2 reads in 8 hours, where it was 1. W5 pins the rule. A new gap sits beside it: freshness is judged when a write is armed, not when it is tapped (N1). |
| F3, the basis named no passkey | **Partly** | The basis is `{credentialId, digest, readAt}` and only the host's read sets it. W1 tests that `value.merge` does not, and W6 tests a save to a passkey the session did not read. One thing remains: the session is one record per browser that any tab can replace, while the port reads it in three separate calls and a write updates it without checking that it is still the same session (N4). |
| F4, a rotation ended on a refusal | **Yes** | A write to a passkey follows a read of that passkey, so the new passkey vouches for its own value (M8b; R1 is red until unit 3). Every read sets the basis, refused reads included (M12b; R2), so "Replace" cannot loop. The backup offer added for F4 is a new problem (N2). |
| F5, "never silently" | **Yes, as a statement** | The claim is corrected, limit 4 states the loss, and MP2-230 reads and warns before Remove and Delete account. M15 runs the loss. The loss itself remains, as the design says. |
| F6, form H | **Yes, except on Chromium** | One form (M5, T13). On Chromium a first entry whose value is over 2,048 bytes still writes nothing at the first publish (N9). |
| F7, malleable signature | **Yes** | The name leaves the signature out, and a high `s` is refused (M12, both halves). The low-`s` half's stated purpose rests on `capacity.ts` recognising its own write "by its length and a hash", and that hash is a 32-bit FNV (N6). |
| F8, Chrome's size | **Yes** | Restated with Chrome's member and measured on the model (M1b). Real Chrome is still not measured. |
| F9 | **Yes** | The old tab gets `older-format` with a line and a recovery. W8 leaves the basis alone when no write was asked. B1 runs the bridge today. R2 covers `nothing-held`. Limit 7 is restated. |

## New findings, most severe first

### N1. Medium. ARGUED; the reader's verdict CONFIRMED (X2). An armed write outlives the read it was built on

A ceremony's `write` is sealed before the button is enabled (24.12 item 4, MP2-224). 32.16 judges freshness when a surface arms a write, and the session ends "by the first activity after the read stopped counting". Nothing says the tap checks the session again, or that an armed ceremony is withdrawn when its session ends or is replaced. That leaves three sequences:

1. **A stale tap.** The person reads at 0:00 and opens Publish at 3:59, so the write is armed and sealed. They leave the phone for two hours, come back, and tap at once. That first pointerdown is the "first activity" that should end the session. The click on the same element fires before any re-render, with the sealed bytes already in memory. The write goes out on a read 6 hours old, after a 2-hour absence. That is the owner's rule broken, with no adversary involved.
2. **A sign-out in another tab undoes itself.** Tab 1 arms Publish under generation 0. Tab 2 runs "Sign out other sessions" to the end, so the passkey now holds the value that carries the record. The person then taps in tab 1. Its sealed value carries the key history without the record, under generation 0, and it replaces tab 2's value. The record is now only in this browser's local data. Every device that already took it refuses this browser's honest write as `signed-out` (X2: `authorization-generation` under the new generation, `ok` under the old). Every device that had not taken it never will, until this browser writes again. Under the skip rule this browser then reads its own last write back without judging it (MP2-228, first row).
3. **A replaced session.** Tab 1 arms for passkey P1, and tab 2 unlocks with P2. Tab 1's tap writes P1 with a value sealed by a key that no longer exists, on P1's basis. The bytes are valid. The afterWrite step then updates "the session", which is now P2's (N4).

**Change.** The click handler checks the session synchronously before it calls `get()`: `readIsFresh`, and a session id (the key's fingerprint) equal to the one the ceremony was sealed under. It checks an in-memory mirror of the record, which a `BroadcastChannel` message keeps current, because reading IndexedDB at the tap risks losing user activation on Safari (recalled, not run). Any change to the record withdraws every armed ceremony in every tab: a replacement, an end, a new generation or a lapse. The surface then shows "Refresh". Core's commit refuses a ceremony whose sealed authorization is not the current session's. Add a journey with two tabs and a sign-out, and a unit test of the tap after a lapse.

### N2. Medium. ARGUED. "Open this copy as a backup" gives the attacker that sign-out is for a door the design says fails

MP2-231 states that `retired-writer` is reached only by bytes moved between passkeys, or by a build that broke the rule. No honest browser reaches it. Its honest `signed-out` case is a device that wrote before it read the record, and the design's own table says that device "loses nothing", because its next "Refresh" and "Save" put its entries back. So the content the backup door recovers honestly is either already coming back by itself, or a rollback of honest old content.

The content it recovers for an adversary is what "Sign out other sessions" exists to stop. That is a value the stolen key of limit 3 signed, written through a tap in a browser the script still runs in, or by the provider. The screen shows it in the same words as the honest late write: "This passkey's copy was saved by a session you signed out." The first offer is to open it. What comes out goes through 29.8's restore and the show-before-sign door of 29.3. 29.15 A, which is the reason section 32 exists, says that door cannot work when an honest head and a planted one arrive the same way. Here they do, and the design has just taught the person that the honest case is routine.

This is not R4-2 for a party with no key. `openAsBackup` checks the session signature, the assertion and the body, and T16 covers bytes nobody vouched for. It does reopen R4-2's dynamic for the F1 attacker after the very act meant to end it.

**Change.** Do not offer the backup door for `retired-writer`, or offer it only behind a line saying no passkey you keep wrote it. For `signed-out`, lead with "If your other device saved this, it puts its entries back when it next saves." Offer "Open this copy as a backup" last, with a line saying it may hold what the signed-out session wrote. Or keep the design and add to limit 3 that the lever does not protect a person who takes the first offer. R3 and T16 stay. Add a test that the screen orders the offers this way.

### N3. Medium. ARGUED. The sign-out record reaches other devices through the passkey's value, and any old-generation write erases it there

The record reaches another device only through a passkey's stored value. Links carry the key history too, but whether Studio takes a longer history from an adopted link is not stated here, and I did not trace it. Every write under generation 0 carries the old key history and replaces the value that held the record. Three things can make such a write:

- an honest device that had not yet read (32.5's table, row 3);
- an armed tab (N1);
- script in any browser where the person still taps.

Each time, the record leaves the passkey, and only the signing browser's next write puts it back. A device that has not read the record accepts generation-0 values **indefinitely**, the stolen key's included. Its ordinary publishes sign real heads over them (limit 3). Nothing bounds this but its next read of a value that carries the record. The same party that delivers the stolen key's values (the provider, or a tap in the compromised browser) decides whether that read ever happens.

Two more consequences:

- **Limit 3 says less than is true.** It says "Made in a browser where it still runs, the act ends nothing." That holds for **any** browser where the person still taps while the script runs, not only the signing one. The compromised browser reads the record, and its next read is a session under the new generation, whose challenge the script swaps for its own key. Signing out from a clean device does not help while the extension stays installed elsewhere.
- **Two passkeys.** Step 3 writes only the session's passkey. The other passkey's value keeps the old history until a Passkeys-dialog "Save" reaches it (2 prompts). Until then, a device that signs in with it takes the old history, and the signing browser reads it as `signed-out` with N2's offers. G1 is set up with two keys and never reads the second. 32.5's table has no row for it.

**Change.** Write all three into limit 3 and MP2-229. Name the true precondition: remove the hostile code from every browser first, then sign out from a clean one. Make the sign-out flow offer to save each passkey this browser holds, and count those prompts. Make sure the skip rule never marks the copy `current` while this browser holds a longer key history than the value it read (N6). Add G1's second passkey to the test.

### N4. Medium-low. ARGUED; the outcome CONFIRMED (X3). `SessionPort` is three calls over a record other tabs replace

`basis()`, `authorization()` and `sign()` are separate calls on a record that is "the browser's, not the tab's", and any tab's read replaces it. A read that completes in another tab between two of these calls tears the snapshot. There are two cases:

- `authorization()` comes from one session and `sign()` from the next. Every reader refuses the result as `session-signature` (X3). Honest code then writes a value that blocks the passkey for every device until "Replace".
- `basis()` is for P1 and `authorization()` is P2's. The value written to P1 is vouched by P2. That is F4's cause, reached by a race, and the reader accepts it (limit 6). P2's retirement then refuses P1's value as `retired-writer`, and N2 decides what is offered.

The afterWrite step (W5's `afterWrite`) also updates the record without checking that it is still the session that sealed the write. P2's basis can therefore name P1's value, and P2's next value carries a `previous` that P2's readers never saw, so they read `unknown`.

**Change.** Make it one call, `session(): { credentialId, keyId, generation, digest, authorization, sign } | null`, which returns an immutable snapshot bound to one key. Core checks that the authorization's `keyId` is the key of the ceremony's credential. It also opens its own sealed bytes with the envelope check before it arms them, which costs 0.15 ms (32.6). afterWrite compares and sets on the session id. Add the two-tab test that 32.12 owes, with a read landing between prepare's calls.

### N5. Low-medium. CONFIRMED (X5); the consequence ARGUED. One record can carry two generations

The generation hashes the record's hash and its approval's nonce. `verifyAuthorityChain` judges an approval by the body's hash (`authority.ts:166-169`). So a second approval of the same body, with another nonce, verifies, gives the same `authorityHash`, and names another generation (X5).

Today's code relates two key histories by their bodies' record hashes only (read, `relateHistories`, `packages/core/src/v2/merge.ts:778-784`), so two such chains are `same` to it. Exploiting this takes **two taps** after the record exists, both obtainable by script running as Studio riding prompts in a browser it runs in: one approval over the authority challenge for that body with its own nonce, and one read whose session challenge commits to the second generation, so that its values pass step 7. A device that is behind takes whichever certificate arrives first in a value whose envelope verifies (step 6: `theirs-newer`). A device that holds the honest certificate relates the script's as `same`, judges it under its own generation, and refuses it. A device that took the script's certificate does the reverse: it refuses the signing browser's honest values as `signed-out` and accepts the script's. Two taps split the devices between two generations.

Its power is close to what limit 3 already grants that party, which is to ride the next read under the new generation. What it adds is honest devices locked out by honest values.

**Change.** Step 6 compares key histories by certificate, approvals included. Two certificates with one body and different approvals are a divergence (29.5), not "the same". Add a `value7.json` vector for it in unit 1.

### N6. Low-medium. CONFIRMED (X1); the gain ARGUED. The skip rule's "byte for byte" is a 32-bit FNV

MP2-228's first row skips judging "a value this browser already took, byte for byte (the length and hash `capacity.ts` keeps)". That hash is `fingerprint`, which is FNV-1a over 32 bits plus the length (`capacity.ts:80-84`). X1 forges a different value of the same length and fingerprint as this browser's own sealed write, by meet-in-the-middle over the last five bytes, in about 0.1 s. The envelope check refuses the forgery. The skip would never ask it.

The gain is bounded, because a skipped value "brings nothing". A provider can serve junk to the one browser that would repair it, and that browser then sees "nothing to do" in place of `ahead` and "Replace": limit 2's blocked write, hidden from its fixer. In G1 step 2, junk passes as "the value A last took".

There is also a mismatch. `capacity.ts` `last` records only this browser's own **writes**, while the rule says "took", which includes reads. F7's argument for a low `s` leans on the same fingerprint.

**Change.** Store SHA-256 of all the bytes of the last value taken, whether read or written, and skip only on equality of that digest. A skipped read still recomputes the copy state against the key history this browser holds (N3). Add a unit test with a fingerprint collision.

### N7. Low-medium. ARGUED; link cost CONFIRMED (X4). Sign-out spends a key-history budget, and two sign-outs at once fork the history

- **The budget.** 32 transitions in all (`limits.ts:15`, enforced at `transition.ts:99` and `schema.ts:344`), shared with adding and retiring passkeys. Limit 8 states it. Two things make it bind sooner than it looks. N3 means a person fighting an extension that is still installed signs out again and again. And nothing tells them when sign-out is the wrong tool: after a borrowed computer, "Remove from this browser" already deletes the key, so a sign-out is needed only when hostile code is suspected. Once the budget is spent, they can never add or retire a passkey or sign out again. Link size is not the constraint: 31 sign-out records make a 3,904-byte link file and a 5,239-character URL, against a 32,768-character cap, and that link verifies as JSON and as a file (X4).
- **Two sign-outs at once.** The order is record, then read, then write. Two devices that sign out before either reads the other's record make two records at the same epoch. That is a diverged history (step 6). The person then sees 29.5's choice between two key lists that are identical, and "Use the passkey's" clears one browser. The same holds for a sign-out made at the same time as an add or a retire, which 29.5 already has.

**Change.** Reserve some transitions, for example refuse sign-out when fewer than 4 remain, and show the count in the Passkeys dialog. Say in the dialog when to use it. Reorder the act as read, then record, then write, with no extra prompt. The browser builds the record and draws the nonce before any prompt, so the read's challenge can already commit to the new generation, which only this browser knows. A cancelled approval leaves a session under a generation that never exists. The browser then keeps its old session, and the design says so. 29.5's screen names a no-change epoch as a sign-out.

### N8. Low. ARGUED. The "away" signal needs an exact event list

"No key, pointer or touch input" leaves several cases open:

- **Dictation and IME.** iOS dictation, and some IME input, fire `beforeinput` and `input` with no `keydown` (recalled, not run). With a key-only rule, 15 minutes of dictating counts as away.
- **Scroll-only reading.** Trackpad scrolling fires `wheel`, which is not a pointer event. VoiceOver navigation fires no input event at all until something is activated, which bears on the G4 accessibility gate.
- **A lock right after idle time.** "Away" is one continuous stretch of hidden or idle time. So 6 idle minutes before the screen auto-locks, plus 10 minutes locked, lapses the read. M16b's "phone locked for 10 minutes" holds only for a manual lock.
- **The reverse case.** Chromium dispatches synthetic mouse moves under a still cursor after scroll and layout changes (recalled, not verified). If `pointermove` counts, an animated page under a resting cursor stays "present".

Each of these costs one "Refresh" or keeps a read alive longer. None is a hole the 4-hour cap does not bound.

**Change.** Count only events with `isTrusted` true: `keydown`, `beforeinput`, `pointerdown`, `wheel` and `touchstart`, and not `pointermove`. W4 tests the list. Unit 4 measures dictation and VoiceOver on the owner's phone.

### N9. Low. ARGUED. On Chromium the first entry can still miss the passkey, and a Chrome-only writer's screen is not named

- **The first entry.** At a first offer of 131,072 bytes, a first value over 2,048 bytes gets the whole-request refusal. That is an entry of roughly 1 KB of text, not measured. The call is retried without the write, so nothing is written, and the browser learns its limit. That is F6's state again: the entry is on no passkey until the next write. MP2-225's "the first browser loses its storage: the entry is on the passkey" is false there, and FV runs no size limit.
- **A Chrome-only writer.** Such a writer falls under capacity rule 7 ("a passkey that never held more"), not rule 6. They get titles and the newest whole entries, with no `unsupported` copy and no "Keep a backup" line that the design names. 32.6 is honest about the bytes. The screen is not specified.

**Change.** After a whole refusal on the first write, home shows "Save" with the fitted value at once (1 prompt). Say in MP2-225 that the first entry on Chromium may be on the passkey only after that. Give rule 7 the same account-menu line as rule 6. Measure real Chrome's limit before the owner rules: at 2,048 bytes the envelope takes 30% of the store, and 32.14 takes none.

## The prompt table: forced, or foldable

| Change | Forced? | Why |
| --- | --- | --- |
| First visit, 2 to 3 | **Forced by ruling 3 (one form), not by the write rule** | A passkey made in this tab holds nothing, so the basis "nothing" needs no read. The extra prompt exists because the authorization must be its own assertion over the session challenge, and a value cannot carry an assertion its own call makes. Folding it back means a second authorization form, which is F6's cost. |
| Adding a passkey, 4 to 5 | **Forced by one form plus a self-vouched value** | The key-accept `get()` on the new passkey could carry `largeBlob.read` and give the basis. The authorization still needs its own assertion, for the same reason as the first visit. Writing the new passkey's value later only moves the prompt. |
| Passkeys dialog "Save", 1 to 2 | **Forced by MP2-227** | That passkey's value may hold another device's write, and it must authorize its own session. |
| A lapsed read adds "Refresh" | **Forced by the rule; how often is set by the two numbers** | `READ_AWAY_MS` and `READ_CAP_MS` are the owner's to move. N8 decides how often ordinary use trips it. |
| Retiring from the old passkey's session, 1 to 2 | **Forced in total** | Making the approval write nothing and deferring the write only moves the read to the next write. |
| "Sign out other sessions", 3 | **1 is forced now; 2 can ride the next write** | The record (the approval) is forced, and it cannot write itself (27.11). The read under the new generation and the write could wait for the next ordinary write, as "Refresh" plus the publish. That costs 1 more prompt there and leaves the lever unwritten until then. Taking all 3 at once is what makes the lever reach other devices now. Reorder it (N7). |
| Delete account, up to 2 | **Foldable to 1, with nothing weakened** | Delete account's `get()` writes nothing (30.1), so it can carry `largeBlob.read`. Studio compares what it read before deleting anything, and shows the warning with "Delete anyway" without a second prompt. A signed account close that is never sent is discarded, since it is stored nowhere. |
| "Remove from this browser", 0 or 1 | **Not forced by any rule** | Removal needs no prompt (27.5). The read only informs the warning, and it cannot see the sync race (MP2-230 says so). Make it an option beside "Back up", not the first button. |

## What I attacked and could not break

- **The record that changes no key** under the protocol's verifiers. Beyond M9 and M9b, a link with 31 such records verifies through `inspectLink` as JSON and as a file (X4). The reader package verifies through the same `inspectLink` (read, `packages/reader/src/verify-link.ts:2-9`). Its own page was not run with such a link.
- **Rolling a generation back** on a device that holds the record. Step 7 judges under the longer of the two histories.
- **A retired key or a value writer minting a generation.** The verifier requires exactly one authority approval by a key active in the previous epoch (`authority.ts:151-163`). A retired key can only build a diverged branch (29.5) or serve a browser with no anchor (limit 5). Without a tap, no party outside the signing browser can predict a generation (the nonce).
- **`openAsBackup` reached by bytes nobody vouched for.** It checks the session signature, the assertion and the body (T16's shape). N2 is about what it opens, not about forgery.
- **A sealed value landing on another passkey by the person's choice.** Every write `get()` allows one credential (`passkey.ts:76,149`).
- **A tab with the unlock flag and no session reaching a writing prompt.** Every prepare that writes answers `read-needed` (W1, W6). The prompts it can still reach write nothing: a key-accept, the sign-out record, a sign in a browser whose copy is `unsupported`. None of them needs a basis.
- **The first visit.** A cancelled read leaves no session and keeps the draft. A cancelled publish keeps the basis, and the next tap is 1 prompt. A large write is retried without its write, and the basis does not move (W8). N9 is the one gap.
- **The skip rule bringing content in.** A skipped value is one this browser already merged. Served again, it adds nothing. N6 is about what it hides.
- **Lowering heads at a sign-out.** It touches only heads held on a session's word (T19). Proven heads, entries and drafts stay.

## Section 32 against 32.14, on risk and prompts

Both close R4-2. Section 32 signs the whole body, so a provider can only put back a whole old value, and the newest act is on the passkey at once. The price is a signing key outside the passkey (F1), whose revocation lever this review finds reaches a device only through a value that any old-generation write erases (N3). Two extra taps can split that lever (N5), its backup door reopens show-before-sign for the party it targets (N2), and an armed tab can undo it (N1's second sequence). Of the findings of both reviews, F1, F4, F7, N1's sign-out sequence, N2 to N7 and the envelope's share of the 2,048-byte store (N9) exist only because of the session key. N1's stale tap and N8 belong to the write rule of 32.16, which can be built beside either design. Under 32.14 the body stays unsigned: a provider can still splice old proven heads (M7) and block writes undetected by content (M8). The newest act of every write lives in one browser until the next write, which is N9's first-entry state and limit 4's loss for every act, and a deleted entry's text stays on the passkey one write longer. On prompts, section 32 costs 3 at the first visit against 2, 5 to add a passkey against 4, 2 to retire from the old passkey's session against 1, 3 for a sign-out the fallback does not need, and up to 2 for Delete account (1 with the fold above). The fallback costs 2 for every act that should reach another device at once, against section 32's 1, and shows "Save" on home after every act. The read prompts of 32.16 fall on both alike, but without the session signature over `previous` a provider can forge the chain.

## Next action

The designer answers N1 to N9 in section 32 and adds a failing test for each where 32.12 has none. The owner rules on F1 against 32.14, with this comparison beside it. Unit 1 starts only after that ruling, and only with N5 settled.

## Appendix: the counterexamples

`packages/protocol/test/v2/review32b.test.ts`, placed beside `session-model.ts` in a clone at `94a78473` (design `e4fa628f`). Not committed. Run `bun test packages/protocol/test/v2/review32b.test.ts`: 5 pass.

- **X1**: a fingerprint collision against a sealed value.
- **X2**: a write armed before a sign-out is refused by a holder of the record and taken by a reader without it.
- **X3**: a torn session is refused.
- **X4**: link cost per sign-out record, and a 31-record link verifying as JSON and as a file.
- **X5**: one record body with two approvals, giving one `authorityHash` and two generations.

```ts
// Design review 32b counterexamples, against session-model.ts and code that exists. SOFTWARE KEYS. Not committed.
import { expect, test } from 'bun:test';
import { encodeBase64Url, foundPublisher, sha256, type AuthorityCertificate, type PublicKey } from '../../src';
// Copied verbatim from apps/web/src/studio/capacity.ts:80-84 (importing it pulls in Studio's workspace aliases).
function fingerprint(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return `${bytes.length}:${h.toString(16)}`;
}
import { encodeValue } from '../../src/v2/value';
import { PROFILE, rawSignatureToDer, softwareAuthenticator, type SoftwareAuthenticator } from '../software-authenticator';
import { FIRST_GENERATION, concat, encodeAuthorization, generationOf, openEnvelope, seal, sessionChallenge, sessionKey, signingInput, valueDigest } from './session-model';
import { makeAuthor } from './value-fixtures';

const utf8 = (t: string) => new TextEncoder().encode(t);
const b64 = (b: Uint8Array) => encodeBase64Url(b);

async function assertOver(passkey: SoftwareAuthenticator, challenge: Uint8Array) {
  const clientDataJSON = utf8(JSON.stringify({ type: 'webauthn.get', challenge: b64(challenge), origin: PROFILE.origin, crossOrigin: false }));
  const authenticatorData = new Uint8Array([...(await sha256(utf8(PROFILE.rpId))), 0x05, 0, 0, 0, 3]);
  const signature = rawSignatureToDer(await passkey.sign(concat(authenticatorData, await sha256(clientDataJSON))));
  return { clientDataJSON, authenticatorData, signature };
}
async function world() {
  const passkey = await softwareAuthenticator();
  const { publisher, authority } = await foundPublisher(passkey.publicKey, passkey.credentialId, '2026-11-24T00:00:00.000Z');
  const keyId = publisher.foundingKey.keyId;
  const active = new Map<string, PublicKey>([[keyId, passkey.publicKey]]);
  const author = await makeAuthor();
  const stream = new Uint8Array((await encodeValue({ ...(await author.state([])), content: [] })).subarray(1));
  return { passkey, publisher, authority, keyId, active, stream };
}
async function session(w: Awaited<ReturnType<typeof world>>, generation = FIRST_GENERATION) {
  const k = await sessionKey();
  const authorization = encodeAuthorization({ keyId: w.keyId, generation, sessionKey: k.publicKey, ...(await assertOver(w.passkey, await sessionChallenge(k.publicKey, generation))) });
  return { k, authorization, write: async (stream: Uint8Array, prev = new Uint8Array(32)) => seal(authorization, await k.sign(signingInput(authorization, stream, prev)), stream, prev) };
}

// FNV-1a 32-bit, as capacity.ts `fingerprint`: a second preimage by meet in the middle over the last 4 bytes.
const P = 0x01000193;
const PINV = Number(((): bigint => { const p = 0x01000193n, m = 1n << 32n; let x = 1n; for (let i = 0; i < 40; i++) x = (x * (2n - p * x)) % m; return (x + m) % m; })()); // P * PINV = 1 mod 2^32
const step = (h: number, b: number) => Math.imul(h ^ b, P) >>> 0;
function forgeSameFingerprint(v: Uint8Array): Uint8Array {
  const target = Number.parseInt(fingerprint(v).split(':')[1]!, 16);
  const n = v.length;
  let pre = 0x811c9dc5;
  for (let i = 0; i < n - 5; i++) pre = step(pre, v[i]!);
  // Backward from the target over the last two bytes: the state needed after byte n-3.
  const back = new Map<number, number>();
  for (let b4 = 0; b4 < 256; b4++)
    for (let b3 = 0; b3 < 256; b3++) {
      const h3 = (Math.imul(target, PINV) >>> 0) ^ b4;
      const h2 = (Math.imul(h3 >>> 0, PINV) >>> 0) ^ b3;
      back.set(h2 >>> 0, (b3 << 8) | b4);
    }
  for (let b0 = 0; b0 < 256; b0++) {
    if (b0 === v[n - 5]) continue; // must differ from the honest bytes
    const h0 = step(pre, b0);
    for (let b1 = 0; b1 < 256; b1++)
      for (let b2 = 0; b2 < 256; b2++) {
        const h = step(step(h0, b1), b2);
        const hit = back.get(h);
        if (hit !== undefined) {
          const out = v.slice();
          out.set([b0, b1, b2, hit >> 8, hit & 0xff], n - 5);
          return out;
        }
      }
  }
  throw new Error('no collision');
}

test('X1 the skip rule\'s "byte for byte" is capacity.ts fingerprint: a party that writes the value forges other bytes it calls the same', async () => {
  const w = await world();
  const s = await session(w);
  const mine = await s.write(w.stream);
  const forged = forgeSameFingerprint(mine);
  expect(Buffer.from(forged).equals(Buffer.from(mine))).toBe(false);
  expect(forged.length).toBe(mine.length);
  expect(fingerprint(forged)).toBe(fingerprint(mine)); // capacity.ts would call it "this browser's own write"
  expect((await openEnvelope(forged, w.active, PROFILE)).ok).toBe(false); // openValue would refuse it, if it were asked
});

test('X2 a write armed before "Sign out other sessions" and tapped after it is an honest value the signing browser refuses', async () => {
  const w = await world();
  const armed = await session(w); // tab 1 arms Publish: the value is sealed before the tap, under generation 0
  const sealed = await armed.write(concat(w.stream, utf8('tab 1')));
  // tab 2 signs sessions out: a record that changes no key; this browser now holds the new generation
  const nonce = b64(crypto.getRandomValues(new Uint8Array(32)));
  const generation = await generationOf(b64(crypto.getRandomValues(new Uint8Array(32))), nonce);
  // tab 1's person taps: the sealed bytes go out. Every reader that holds the record refuses them.
  expect((await openEnvelope(sealed, w.active, PROFILE, generation)).ok).toBe(false);
  expect(await openEnvelope(sealed, w.active, PROFILE, generation)).toEqual({ ok: false, refusal: 'authorization-generation' });
  // and a reader that does not hold it takes them, key history without the record included
  expect((await openEnvelope(sealed, w.active, PROFILE, FIRST_GENERATION)).ok).toBe(true);
});

test('X3 a torn SessionPort: an authorization from one read and a signature from the next session key is a value every reader refuses', async () => {
  const w = await world();
  const one = await session(w);
  const two = await session(w); // another tab's read replaced the record between `authorization()` and `sign()`
  const stream = concat(w.stream, utf8('torn'));
  const prev = new Uint8Array(32);
  const torn = seal(one.authorization, await two.k.sign(signingInput(one.authorization, stream, prev)), stream, prev);
  expect(await openEnvelope(torn, w.active, PROFILE)).toEqual({ ok: false, refusal: 'session-signature' });
  expect((await valueDigest(torn)).length).toBe(32);
});

test('X4 what each "Sign out other sessions" record costs every link, against the 32,768-character share URL', async () => {
  const { makeIdentityPress } = await import('./identity-press');
  const { modelSigner } = await import('./model');
  const { headOf, publicationLog } = await import('../../src/v2/build');
  const { linkOf } = await import('../../src/v2/link');
  const { encodeLinkFile, encodeLinkUrl } = await import('../../src/v2/codec');
  const { recordHash2 } = await import('../../src/v2/types');
  const press = await makeIdentityPress();
  const { prove } = await modelSigner();
  const founded = press.chains.founded[0]!;
  const record = await press.publication(7);
  const editions = await press.editions(record, 2);
  const log = await publicationLog(editions.map((e) => e.edition));
  const head = await headOf({ publication: record, revision: 2, log, createdAt: '2026-11-25T00:00:01.000Z' });
  const rows: string[] = [];
  let chain: AuthorityCertificate[] = [founded];
  for (let k = 0; k <= 31; k++) {
    if (k > 0) {
      const last = chain[chain.length - 1]!.body;
      const body = { ...last, epoch: k, previous: await recordHash2(last), createdAt: `2026-11-25T00:00:${String(k).padStart(2, '0')}.000Z` };
      chain = [...chain, { body, approvals: [await prove(press.founding.fixture, press.founding.keyId, 'authority', await recordHash2(body), `sign out ${k}`)] }];
    }
    if ([0, 1, 2, 8, 16, 31].includes(k)) {
      const link = await linkOf({ publisher: press.publisher, authorityChain: chain, head, authorization: await press.signHead(head, press.founding), publication: record }, log, editions[1]!);
      const file = await encodeLinkFile(link);
      let url = -1;
      try {
        url = (await encodeLinkUrl(link)).length;
      } catch (e) {
        rows.push(`url error at ${k}: ${(e as Error).message.slice(0, 80)}`);
      }
      rows.push(`${k} sign-out record(s): link file ${file.length} bytes, URL ${url} characters`);
      if (k === 31) {
        const { inspectJson, standInPolicy, NOW } = await import('./press');
        const { inspectLink } = await import('../../src/v2/link');
        const asJson = await inspectJson(link);
        const asFile = await inspectLink({ form: 'file', bytes: file }, { profile: PROFILE, contentPolicy: standInPolicy, now: NOW });
        expect(asJson.status === 'verified' && asJson.verified.authority.body.epoch).toBe(31);
        expect(asFile.status === 'verified' && asFile.verified.authority.body.epoch).toBe(31);
      }
    }
  }
  console.log(rows.join('\n'));
});

test('X5 one record, two generations: a second approval of the same body verifies, and names another generation', async () => {
  const { makeIdentityPress } = await import('./identity-press');
  const { modelSigner } = await import('./model');
  const { recordHash2 } = await import('../../src/v2/types');
  const { verifyAuthorityChain } = await import('../../src');
  const press = await makeIdentityPress();
  const { prove } = await modelSigner();
  const founded = press.chains.founded[0]!;
  const body = { ...founded.body, epoch: 1, previous: await recordHash2(founded.body), createdAt: '2026-11-25T00:00:00.000Z' };
  const hash = await recordHash2(body);
  const honest = await prove(press.founding.fixture, press.founding.keyId, 'authority', hash, 'the signing browser');
  const other = await prove(press.founding.fixture, press.founding.keyId, 'authority', hash, 'one more tap in another browser');
  expect(honest.nonce).not.toBe(other.nonce);
  const chainA: AuthorityCertificate[] = [founded, { body, approvals: [honest] }];
  const chainB: AuthorityCertificate[] = [founded, { body, approvals: [other] }];
  const va = await verifyAuthorityChain(press.publisher, chainA, PROFILE, '/a', '/p', { epochZeroApproval: 'optional' });
  const vb = await verifyAuthorityChain(press.publisher, chainB, PROFILE, '/a', '/p', { epochZeroApproval: 'optional' });
  // The verifier's result is the same record: same body, same hash, same keys.
  expect(va.authorityHash).toBe(vb.authorityHash);
  // And the generation of MP2-229 differs.
  const ga = await generationOf(hash, honest.nonce);
  const gb = await generationOf(hash, other.nonce);
  expect(Buffer.from(ga).equals(Buffer.from(gb))).toBe(false);
});
```
