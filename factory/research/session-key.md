# Study: authenticating the passkey's value with a session key

Written 2026-11-24 at main 10203193. A design pass for the owner's decision on DESIGN 29.15 C. Nothing in the product was built or changed. The option is number 6 in that table (the brief called it 5; row 5 is the impossible one).

Labels on claims: **measured** (run for this study, with the evidence class named), **read** (from the code, DESIGN, a review or a cited document), **inferred** (reasoned, not run). Evidence classes used: software keys in Bun; Chromium headless shell 1243 (Chrome 153) with its virtual authenticator; Playwright WebKit 26.0. None of it is a real passkey, provider, sync or Safari. The owner's device facts are quoted from `factory/experiments/publication-keys/results.md`.

## Summary

1. The design works and needs no new device capability: an ordinary unlock assertion can authorize a browser-held signing key, and a value signed by that key is refused by any reader unless the authorization checks out (inferred from the WebAuthn mechanics; sizes and timings measured with software keys).
2. It costs about 362 bytes of the value (measured, software keys; a real browser's client data may be longer), 0.07% of the 524,288 cap. It does not fit a 900-byte security key beside the fixed part (inferred).
3. "Would stop appearing in honest use" is an overstatement. "Not signed here" goes from flows 1, 2, 3, 5 and 8 of 29.15 B. It stays for a retired passkey, a restored file, a link from a retired passkey, and the first write of a new passkey unless that is priced in (section 2).
4. No prompt is removed. Sharing the newest entry from a second browser still costs one prompt, because a link needs a passkey head proof. That prompt would now sign state the session key vouched for, without showing it.
5. So the session key becomes a silent delegate of the passkey for everything that travels by value. Code running in Studio's origin can already get more than that at the next real prompt, so the new exposure is narrow (section 3).
6. Rollback is unchanged. Whoever can write the value can still replay an older authentic one (section 4).
7. The session key alone deletes almost none of the show-before-sign machinery: lost forks, retired keys and restores also feed it (read, inventory in section 7). The deletion needs a second decision with two rules: accept restored, adopted and retired-key input once at its own dialog, and let entries republished after a lost fork keep the standing they had.
8. PRF is the weaker variant here: its key is a permanent secret that passes through page script, its behaviour across the owner's devices is undocumented in places and unmeasured, and a mismatch would silently stop sync. Its one advantage is 32 bytes and, where `create()` returns results, an authenticated first write with no extra prompt.
9. Building it after launch loses most of the benefit: a reader that must still accept format 6 can be handed a stripped value, so the old machinery could never be removed (inferred).
10. Recommendation: build the session-key variant now, before the first production deploy, as one package with the second decision of section 7, or do not build it. Not after launch.

## 1. The design

### 1.1 What both variants share

- **Format.** The value becomes format 7. Link format 4, the head preimage and the close preimage do not change. Old tabs already answer a first byte of 7 with "A newer Studio wrote to this passkey. Reload." (read, 29.9, `merge.ts:909`).
- **What an authenticated head is.** A head that arrives in an authenticated value with no passkey proof is *vouched*. It counts as signed state under MP2-198: it is ordered by its revisions, it wins or loses forks like a proven head, its deletions are applied and its settings are followed with no mark. It is not a head proof. `link.export` still needs `proven` and the base (read, `share.ts:75-99`), so both stay.
- **No laundering.** A writer can hold unsigned input from a file, a retired key's link or a lost fork. The value therefore carries one standing bit per publication: vouched, or not. A reader takes a head that has a counting passkey proof or is marked vouched in an authenticated value, and takes no other head.
- **A value that fails authentication** still gives up what proves itself: heads with counting proofs, verified bases, closes and the key history. Everything else in it is ignored. The copy is `ahead`, as for an unreadable value (MP2-202), so nothing writes over it without "Replace".
- **Authenticated is not committed.** Today a prompt that wrote and whose commit was then refused leaves a head other browsers hold unsigned, so "nothing is deleted anywhere" (read, 29.6). Under this design they would apply it. The rule needed: the writer takes that head back from its own value at the next read, and the tap's line changes from "Not deleted, but the passkey was written" to one that says the act will complete. The passkey did sign that head in the same call, so the person approved it (inferred).

### 1.2 Variant S: a session signing key authorized by an unlock assertion

**Generated where.** When Studio arms a read (unlock, sign-in, Refresh), it makes an ECDSA P-256 key pair in WebCrypto with `extractable: false` and keeps it in IndexedDB. Measured on Chromium 153 and Playwright WebKit 26.0: the key survives a reload and is usable from a second tab, signs 524,288 bytes in 0.3 to 1 ms, and `exportKey` is refused for `pkcs8` and `jwk`. On Chromium it also survived a browser restart; on WebKit the restart was not run.

**What the unlock challenge commits to.**

```
challenge = SHA-256("manifest:webauthn-session:1" NUL canonical { issuedAt, purpose: "value-session", sessionKey })
```

- It has no `keyId`. Today's preimage has one (31.3), but a sign-in is a discoverable read and an unlock allows several keys, so the answering key is unknown when the challenge is made (read, `passkey.ts:186-189`, `gate.ts:111-116`). The authorization names its key by index instead, and it is verified under that key only.
- The tag differs from `manifest:webauthn:1` before the first NUL, so an authorization is never a head, close or key-history proof, and a link verifier derives no challenge that matches one. 31.4's table gains one row.
- Today the read's challenge is 32 random bytes committed to nothing (read, `passkey.ts:187`). This replaces it and adds no prompt.

**What the value carries.**

```
7 || authorization || sessionSignature || DEFLATE(dictionary 1, CBOR body)
authorization   = [keyIndex, sessionKey, issuedAt, clientDataJSON, authenticatorData, signature]
sessionSignature = ECDSA(sessionKey, "manifest:value:7" NUL authorization || DEFLATE bytes)
```

| Part | Bytes | Basis |
| --- | --- | --- |
| `clientDataJSON` at `https://studio.manifest.page` | 141 | measured, software key; a real browser may add members |
| Authorization (key index, 33-byte compressed key, time, client data, 37-byte authenticator data, DER signature up to 72) | up to 290 | measured, software key |
| Session signature | 64 | measured |
| Whole envelope with framing | about 362 | measured, software key; longer if the browser adds client data members |

Against the limits: 0.07% of 524,288; 0.3% of the first offer of 131,072; 18% of Chromium's 2,048-byte write limit; 40% of the 900-byte `POINTER_BUDGET`, where it no longer fits beside the publisher record and key history (about 500) and one publication (117) (inferred from 27.3's measured sizes). The sync limits measured on iCloud Keychain (786,432 carried, 1,048,576 not) are untouched.

**What a reader verifies, in order.**

1. First byte 7. The envelope splits, with bounds.
2. The session signature over the authorization and the DEFLATE bytes, under `sessionKey`. Pure arithmetic, before anything is inflated. This catches damage, not an adversary, who can make a key pair of their own.
3. The key history. A browser that holds the publisher, and whose history already names the key at `keyIndex`, uses the history it holds and has inflated nothing yet. In two cases the history is inside the body, so the stream is inflated and its frame parsed, under the existing bounds, before the authorization is judged: a sign-in, where the browser holds nothing, verifies the value's own history from epoch 0 and checks the fresh assertion against a key in it, as `signIn` does today (read, `gate.ts:251-274`); and a value whose history is longer than the one held is taken under 29.5's rules first. So the parser still meets unjudged bytes in those two cases, as it does for every value today.
4. The authorization: the key at `keyIndex` is active in the last epoch of that history; the assertion's client data has type `webauthn.get`, Studio's origin and the challenge rebuilt from `sessionKey` and `issuedAt`; the authenticator data has the relying party hash and the user-verified flag; the signature verifies under that key.
5. The body unpacks and merges. Heads marked vouched count as signed state.

**What it concludes.** These bytes were written by a browser session that a currently active passkey of this publisher authorized, with user verification, at Studio's origin. It does not conclude that the passkey signed any head in them, that the value is the newest one, or that the session's code was honest.

**Why a value writer cannot forge it.** The authorization is a WebAuthn assertion: a signature by the credential's private key over the authenticator data and the hash of client data that names the session key. Making one for a new session key needs the authenticator and user verification. Someone who can only write the blob can copy an existing authorization, but its session key's private half is non-extractable in the honest browser, so they cannot sign new bytes under it. They are left with whole values that were once written. The assertion signature covers the challenge; it does not cover the `largeBlob` write, which is a client extension output and unsigned (read, W3C WebAuthn Level 3 source: the signature is over `authenticatorData || hash`, and `CollectedClientData` has no extension member).

**Two shapes.**

| | Shape A: one signature over the whole value (above) | Shape B: a session proof per head |
| --- | --- | --- |
| Where it sits | An envelope in front of the stream | A fourth form of each publication's proof slot, `[authorizationIndex, sessionSignature over the head commitment]`, with authorizations listed once in the frame |
| Bytes | About 362, flat | About 360 for the writer's own newest head, and about 360 more for each other browser whose newest head this one relays |
| Laundering | Needs the standing bit of 1.1 | None by construction: a head has a proof, a session proof or nothing |
| Flow 5 (two browsers in turn) | B's signature vouches for A's head it read. Trust is transitive | A's session proof travels verbatim through B. The reader checks A's authorization itself |
| Flow 8 (no base) | Yes | Yes |
| Flow 9 (a restored file's unsigned log) | Marked not vouched | Carries nothing, so it is not taken |
| Splicing | None. An attacker replays whole values only | Per publication: an old authentic head of one publication beside a new one of another |
| What stays unauthenticated | Nothing in the value | Which entries are carried and as which stub, so M7 (hiding a live entry) and M8 (blocking writes) keep their value-shaped forms |
| Stored state | One bit per log | Other sessions' authorizations and signatures, kept and forwarded |
| When the writer's key is later retired | The whole envelope stops counting; only self-proving parts survive | Only that writer's own heads stop counting |

**Shape A is chosen.** It is one check in one place, it leaves nothing in the value for a blob writer to rearrange, and each browser stores one bit. It is not a check that always runs before parsing (step 3). Shape B's real advantages are direct provenance and finer failure. They matter mostly to a writer with several passkeys.

### 1.3 Variant M: a MAC under a PRF output

- **Generated where.** Every `get()` asks `prf: { eval: { first: salt } }` with a fixed salt for this purpose. The authenticator returns 32 bytes bound to the credential. Studio imports them through HKDF as a non-extractable HMAC-SHA-256 key.
- **What the unlock challenge commits to.** Nothing new. The key comes from the extension, not the signature.
- **What the value carries.** `7 || DEFLATE(body) || HMAC(key, "manifest:value:7" NUL DEFLATE bytes)`: 32 bytes (measured, software key). It fits a 900-byte passkey.
- **What a reader verifies.** Its own read evaluates the PRF with the same salt, then checks the tag before inflating, then checks that the answering credential is active in the key history (already done by `verifyUnlock`). `prf` with `largeBlob` read, and with `largeBlob` write, each worked in one `get()` on Chromium's virtual authenticator, with the same output each time and at `create()` (measured, virtual only). The specification neither allows nor forbids the combination (read, researcher's pass over the Level 3 source).
- **What it concludes.** These bytes were written by someone who could evaluate this credential's PRF. That is symmetric: every reader can also forge. It names no key of the key history, so a value saved to a second passkey must be tagged under that passkey's own PRF.
- **Why a value writer cannot forge it.** The PRF output is computed by the authenticator from a secret held with the credential and is never in the blob. It is also unsigned: client extension outputs are outside the assertion signature (read, same source).
- **Its weak points.** The raw output is an `ArrayBuffer` in page script at every `get()`, so script in Studio's origin can copy it, and it never changes. Nothing revokes it short of retiring the passkey. Apple's own documentation says "Don't store or export these keys" (read, AuthenticationServices PRF output pages). And section 6: if two devices ever return different outputs, every value is refused elsewhere with no way to tell why.

## 2. Coverage

"Mark gone" asks whether the state arrives authenticated, so nothing is drawn as "Not signed here". "Prompt" is the share prompt of MP2-192, which this design never removes. All rows are inferred from the design above against the code paths the inventory found, except where noted.

| # | Flow (29.15 B) | Authenticated on arrival | Why | Prompt to share it from the reading browser |
| --- | --- | --- | --- | --- |
| 1 | A publish | Yes | The writer's session signed the value its publish wrote | 1, once, for an entry after the base, as today. It now signs without a line |
| 2 | A rename or settings "Sign" | Yes | Same. The settings are followed with no "Not signed here: Name" | 0 under the base, as today |
| 3 | An entry's delete | Yes | Same. The reader drops the entry when the value arrives, not when the proof does | 0 |
| 4 | First share from a new browser | Yes | The new browser signed in with a read, so it holds an authorization | 0 |
| 5 | Two browsers signing in turn | Yes | Each write is signed by its own session. The base still trails for link export only | 1, once per publication whose newest head has no proof here |
| 6 | A lost fork | Not an arrival | The loser republishes its entries with `authorization: null` (`merge.ts:691`), in Studio and in the command-line tool, which reaches this from a link with no value and no session (read, `cli.test.ts:678-700`). The session key does not touch it. The mark goes only with a separate rule: a republished entry keeps the standing it had before the fork, so one that was under a counting proof here is this browser's own (section 7) | 1 there, as today |
| 7 | Retiring a passkey | No | Heads the retired key signed last lose their proof in every browser (`identity.ts:67`). This is the one case where the mark protects something: the retired key is the party in doubt. Another browser's session could vouch for them, and that would launder exactly what the retirement was for | 1 per such publication, as today |
| 8 | A value with no base | Yes | The head is vouched whether or not the run reaches a base | 1, once, as today |
| 9 | A restore | No | A file is not a value. Its rules stay (29.8) | as today |
| 10 | Adopting a link | No change | A link carries its proof. One from a retired key is unsigned input, as today | as today |

Honest cases this design adds or leaves, beyond the ten:

| Case | What the other browser sees |
| --- | --- |
| The first write of a new passkey | Unauthenticated unless section 5's price is paid |
| A value last written by a session of a passkey since retired | Its envelope stops counting. A passkey kept as a spare can hold such a value. Only its self-proving parts are read, and the rest needs a save from a browser that holds the entries, or a choice to use it anyway |
| A session whose key is gone (site data cleared, a browser that blocks IndexedDB) | Its writes are unauthenticated until the next unlock makes a new key. One prompt |
| A prompt that wrote and did not commit | Applied elsewhere (1.1) |

One more change in what a browser lists. Today a browser that does not hold a publication takes an unproven head and lists it with the mark. Under "proof or vouched, else not taken" it lists nothing of it. So a new browser signing in after a retirement, or after a restore made in another browser, does not see those publications until a browser that holds them signs them.

**Verdict.** "Not signed here" would not disappear from honest use. It would shrink to named cases: a retired passkey (flow 7 and the spare-passkey case), a restored file (9), a link from a retired passkey (10), a lost fork (6), and a new passkey's first write if it is left unauthenticated. For a writer with one passkey who never restores a file, it would stop appearing, provided the first write is handled. That writer is the owner today, which may be why the stronger sentence was said.

## 3. Lifetime and revocation

**Where the key lives.**

| Place | Survives | Cost |
| --- | --- | --- |
| Memory only | Nothing. A reload loses it, while the unlock flag in `sessionStorage` survives a reload (read, `gate.ts:53-77`) | One more prompt after every reload, or unauthenticated writes |
| IndexedDB, non-extractable (chosen) | Reloads, other tabs, a browser restart (measured on Chromium; reload and second tab on WebKit) | The key outlives the session unless Studio deletes it |

There is one key per origin, shared by every tab, as the stores already are. A new key pair is made in memory when a read is armed and replaces the stored one only after its assertion verifies, so a cancelled or failed read leaves the working key in place. Studio deletes the key at Lock, at "Remove from this browser" and at Delete account. The unlock flag is per tab (`sessionStorage`), so cleanup cannot key on it: a new locked tab must not delete a key an unlocked tab is using. A tab that is simply closed therefore leaves its key in IndexedDB until the next Lock or the next unlock replaces it. That is how long script in the origin could use it. Locking one tab removes the key for all, and the others ask for an unlock at their next write.

**What script in Studio's origin could do with it.** An XSS or an extension with access to the page can use the key while it is there. It cannot take it away (measured: export refused).

| | Today | With the session key |
| --- | --- | --- |
| At the person's next real prompt | Replace the challenge and the write. The passkey signs a head of the attacker's choosing, and its link verifies for every reader for good (L1) | The same |
| Without a prompt | Nothing that leaves the browser | Sign any number of values. Delivering one still needs a write, which is a prompt or the provider's help |
| After the script is gone | The heads it got signed | Also the values it had signed in advance, usable by someone who can write the blob, for as long as the issuing passkey is active |
| What another device does with it | Shows it as "Not signed here" before signing | Takes it as signed state, and its next prompt for that publication signs a real head over it |

So the new power is the last two rows: a stock of pre-signed values, and a second device that countersigns them unseen. Both need the attacker to have run script in Studio's origin, which today already yields a real signature at the next tap.

**How long an authorization is honoured.** For as long as its passkey is active in the last epoch the reader holds. A reader cannot expire it by the clock: an honest value can sit on a passkey for a year, and the only times in it are set by the writer. `issuedAt` is for diagnosis, not enforcement.

**Retiring a passkey** ends every authorization it issued, in each browser once it reads the retirement, by the rule head proofs already follow (27.11). A browser that is behind still honours them, as it still honours that key's heads. The session that retires a key must not be one that key authorized: the retiring browser unlocks again with a remaining passkey first, which is one prompt in a rare flow (inferred).

**Delete account** removes the key with the databases. It signs no key-history record (read, 30.5), so nothing revokes the authorizations it issued. They sit in a value on a passkey the person has asked the provider to remove. A browser that later signs in with that passkey reads that value as authentic, which is what happens today.

## 4. Rollback and replay

Authentication narrows a blob writer from "write anything" to "choose among values that were once written". It does nothing about which one.

**What stops or detects a replay today** (read):

- A browser that holds a publication orders the arriving head against its own. An older head is not taken, the copy is `stale`, and the next write puts the newer state back (27.7).
- A close stays for ever once taken, so a stale value cannot bring a deleted publication back (27.16).
- Deletions only grow in a browser that knows them, and `made` signs one again when a taken head left it out (29.6).
- A fork is settled by revision and hash, and nothing signed is lost (27.7).
- A new browser holds nothing to compare against. It takes whatever it is handed. No server exists to name the newest value (AGENTS.md, no global latest-state authority).

**The session key changes none of that** (inferred). A counter in the envelope would need the same reference a new browser lacks.

**What a party with write access can still do after this lands.**

- Replay an older authentic value. A new browser then lists a deleted entry's text again, misses newer entries, renames and publications, and may take an older key history in which a retired key is still active.
- Delete the value, or write bytes that fail. Browsers that hold the entries lose nothing; a new browser gets nothing; copies go `ahead` until "Replace".
- Withhold or delay.

**What it can no longer do.** Plant an entry, a publication, settings, a deletion or a revision that any honest browser takes. Those are the inputs behind M3, F1, F3, R3-1 and R3-2. Today they are held off by showing them and by the revision bound. Under this design they are not taken at all.

## 5. The first visit

The session that makes a passkey has no read to authorize it. `create()` cannot stand in: Studio asks for no attestation and verifies no signature there (read, `passkey.ts:222-261`). And the `get()` that authorizes a key cannot carry its own authorization, which is 29.15 A again.

| Option | Prompts, first visit through the first entry | What a second device sees after that one publish | Cost |
| --- | --- | --- | --- |
| 1. One extra `get()` after `create()`, once per passkey | 3 (today 2) | The entry, authenticated. Sharing it there is 1 more | A prompt on the journey 27.5 cut from 4 to 2 |
| 2. Bind the session key into the first head ceremony | 2 | Nothing of the entry until the first device writes again. That write carries the first head's proof and is authenticated, so the entry then arrives proven and shares with 0 prompts | The first write is unauthenticated, or is not made. Home shows "Save" after the first publish; that Save is the third prompt, optional for a writer with one device |
| 3. Leave the first write unauthenticated and take it as shown | 2 | The whole publication as "Not signed here", as today | All of the show-before-sign machinery stays for every new writer's first cross-device visit |

- **How option 2 binds.** A head proof's `nonce` is 32 bytes the verifier treats as opaque. Set it to `SHA-256("manifest:session-nonce:1" NUL sessionKey || salt)`. The head preimage, the link and link verification are unchanged. A value reader given `sessionKey` and `salt` rebuilds the nonce and reads that head proof as an authorization. Today that nonce is 32 random bytes from `randomBase64Url` (read, `sign.ts:88-90`), the schema types it as a 32-byte hash, and the verifier checks only its length (read, `webauthn.ts:180`), so a SHA-256 output fits with no format change. This is a second form of authorization for the reader to check (the fit is read; the scheme is inferred).
- **The common path is the expensive one.** A new writer who publishes once on the phone and then opens the laptop is the first thing most people will do. Under option 2 the laptop's sign-in finds no usable value and takes the sign-in with no value, which is two more prompts (read, 27.5), and lists nothing until the phone saves.
- **Total prompts to share that first entry from the second device:** option 1 is 3 + 1 + 1 = 5. Option 2 is 2 + 1 (Save) + 1 + 0 = 4. Option 3 is 2 + 1 + 1 = 4 with the mark.
- **Recommended: option 2 with the Save offered as the last step of the first publish.** It is the only one that keeps 2 prompts for a one-device writer and deletes the mark.
- **Chromium's whole-request refusal.** Chromium refuses a `get()` whose write is over 2,048 bytes in under 1 ms with no prompt, and Studio makes the same request again without the write (measured on the virtual authenticator, read from `passkey.ts:111-124`). The challenge is the same in both, so a bound nonce survives the retry, and nothing unauthenticated is written because nothing is written. A read has no write, so the unlock authorization is unaffected. The envelope of about 362 bytes takes 18% of what such a browser can ever write.
- **PRF differs here.** If `create()` returns PRF results, the key exists after the first prompt and the first write is authenticated with 2 prompts. Chromium's virtual authenticator returned them (measured, virtual). WebKit's current source returns them when `eval` is given (read, source on main, no shipped version found). Unmeasured on the owner's devices.

## 6. PRF on the owner's platforms

From the researcher's pass over primary sources on 2026-11-24. The W3C text is the Level 3 Bikeshed source on main, because the published page was truncated in retrieval.

| Question | What is known | Source and label |
| --- | --- | --- |
| iPhone Safari with iCloud Keychain | Safari 18.0 "Added support for the WebAuthn PRF extension". The API floor is iOS 18.0. The owner's iPhone (iOS 18.7) reported PRF as supported | read, [Safari 18 release notes](https://developer.apple.com/documentation/safari-release-notes/safari-18-release-notes), [AuthenticationServices PRF output](https://developer.apple.com/documentation/authenticationservices/asauthorizationpublickeycredentialprfassertionoutput-swift.struct); device fact from `results.md`, capability only, no output was read |
| Safari on Mac with Apple Passwords | The same release, with an API floor of macOS 15.0. Whether Safari 18 on macOS 13 or 14 has it: not found | read, same |
| Chrome on Mac with Apple Passwords | Chromium's current source passes PRF to iCloud Keychain at create and at get, on macOS 15 and later. The Chrome version that shipped it: not found. No documented gap was found | read, [`icloud_keychain_sys.mm`](https://raw.githubusercontent.com/chromium/chromium/main/device/fido/mac/icloud_keychain_sys.mm), source on main |
| Results at `create()` | The specification: "Not all authenticators support evaluating the PRFs during credential creation so outputs may, or may not, be provided." Apple's API has create-time inputs and a `first` output | read, Level 3 source; Apple registration output page |
| The same output on every device | Apple: the keys "are available anywhere the passkey is available for use". No Apple or W3C sentence says the secret syncs. The credential exchange format requires importers to keep it (`passkey-storage.md`, finding 8) | read |
| Known mismatch | An Apple engineer, February 2025: "PRF is available again in hybrid, but it's returning a different value over hybrid than when invoked on-device." Later posts report it still on Safari 18.3.1 and 18.4 beta. The fix version: not found | read, [Apple forum thread 774112](https://developer.apple.com/forums/thread/774112), a staff reply, not documentation |
| How inputs are hashed | `SHA-256("WebAuthn PRF" || 0x00 || input)`, evaluated by the authenticator with the user-verified PRF | read, Level 3 source |
| `prf` with `largeBlob` in one call | The specification is silent. Worked on Chromium's virtual authenticator, read and write | read; measured, virtual only |

**Unmeasured, all of it on real devices:** whether the iPhone and the Mac return the same output for one synced passkey; whether Safari and Chrome on the Mac do; whether `create()` returns results; whether `prf` rides in one call with a `largeBlob` read and with a write; whether the hybrid path (a phone answering for a laptop by QR code) still differs.

**How to measure.** One page beside `/sync` in `factory/experiments/publication-keys`, touching only a passkey it creates:

1. "Create" makes a passkey with `largeBlob: { support: 'preferred' }` and `prf: { eval: { first: salt } }`, and prints `prf.enabled` and the first 8 bytes of any result.
2. "Evaluate" calls `get()` on that passkey with the same salt and prints the first 8 bytes of the SHA-256 of the output, never the output.
3. "Evaluate and write" and "Evaluate and read" add a 600-byte `largeBlob` write and a read to the same call.
4. The owner runs 1 to 3 on the iPhone, then 2 and 3 in Safari and in Chrome on the Mac once the passkey has arrived, then 2 from the Mac through the phone by QR code. Five lines of digests decide every row above.
5. "Remove" signals the passkey as unknown, as the earlier pages do.

## 7. What gets deleted, and what is added

The inventory (read, a counted sweep at 10203193) found that the value is one of four sources of unsigned input. The others are a lost fork after a link adoption, a retired key, and a restore. So each name in the brief's list is tested against those.

| Item | With the session key alone | With the session key and both rules of the second decision | Why |
| --- | --- | --- | --- |
| "Not signed here" (`unsigned.ts:12`, three uses, one doc line) | Stays, drawn in fewer cases | Goes from home, except on entries republished after a fork that had no proof before it. The restore, adopt and retire dialogs name what they bring | Section 2 |
| `acceptUnsigned` (69 lines in source, schema and generator; 14 in tests) and `--accept-unsigned` (9 lines) | Stays | Goes if the fork rule leaves no unsigned entry to sign. A republished entry that had no proof before the fork is still unsigned, so either that case is dropped at the fork or the gate stays for it alone | Lost fork, retired key and restore reach `gateUnsigned` with no value |
| `prepareShown` and `apps/web/src/studio/unsigned.ts` (54 lines) | Stays | Goes with `acceptUnsigned`, on the same condition. Five call sites become plain calls | Same |
| The shown-set gate: `shown.ts` (48 lines), `shownFor` in `passkey.ts:116` | Stays | Shrinks, does not go. It also holds the publication's name and the settings changed here (R3-1, R3-7), which are not unsigned input | `Covers.svelte` and `covers.ts` draw both |
| `Unsigned`, `unsignedOf`, `gateUnsigned` (`core/src/v2/unsigned.ts`, 109 lines) | Stays | Goes on the same condition, except the settings and look member types (lines 25 to 35) that `covers.ts` and `shelf.ts` use | Same |
| `covers.unsigned`, `deletedTitles`, `log.unsigned`, `$defs.Unsigned` (110 schema lines) | Stays | Goes on the same condition. `covers.changed` and the name stay | Same |
| The unproven step: `UNPROVEN_STEP`, `trust-bound-step.test.ts` (158), `trust-step-walk.test.ts` (56) | Goes | Goes | The step exists because an honest value head always arrives unproven. An honest file or link carries its proof |
| The unproven bound `UNPROVEN_REVISION_MAX` and `takeable` | Stays | Stays | `backup/logs.ts:353` and link adoption ask it |
| `made`, `deletionsMade`, `deletesHere` | Stays | Stays | Its one wait is between two proven heads (29.6). It is a merge fact, not a trust fact |
| `deletesSigned` and the third source of `deletionsOf` | Stays | Goes | Only a file brings an unproven head with a known list |
| MP2-215's ordering (`merge.ts:620-637, 679-683`) | Stays, reached less | Stays for links and files | A held head is also unproven after a lost fork or a retirement |
| The log's `proven`, `provenSize`, the value's base (`value-base.test.ts` 174, `baseOf`, `baseFrom`) | Stays | Stays | Link export under the base (29.3 item 5) |
| MP2-192's share prompt | Stays | Stays | A link needs a head proof |
| "Not signed here. Change the look from home." (`SettingsDialog.svelte:352`) | Stays | Goes | A restored publication can be whole unsigned |
| Journeys `trust-M3.ts` (337), `look-planted.ts` (256) | Rewritten: the planted value is refused | Rewritten the same way | The subject becomes the refusal |
| Tests `trust-unsigned` (283), `trust-deletions` (111), `tests/unit/unsigned.test.ts` (165), part of `covers.test.ts` (223) and `trust-stubs` (194) | Stay, with the value cases rewritten as refusals | Go or shrink | Same |
| DESIGN 29.3 items 2, 3, 7 and 8, 29.7's step, 29.15 | Rewritten | Rewritten, and item 4 and most of 9 go | |

The second decision is not part of authenticating the value. It has two rules, and the owner has been asked about neither.

- **Accept at the door.** A restored file, an adopted link from a retired key and a retirement are acts the person makes on purpose. Each dialog lists what it brings, and the confirm there counts as the showing, once. This is only possible once the value stops delivering unsigned input silently at unlock.
- **A republished entry keeps its standing.** A lost fork passes through no dialog. The entries it republishes were either under a counting proof in this browser before the fork, and are then its own, or they were unsigned input already (29.3 item 8). The merge knows which, because it knows the proven head it held and the fork point. The second kind is rare, and it is the one place the gate would still be reached: it is either dropped at the fork or keeps the gate alive for itself.

**Honest count** (read from the inventory's line counts; sums of whole files and matched lines, not a diff).

| | Goes | Rewritten or shrinks | Stays |
| --- | --- | --- | --- |
| Session key alone | `UNPROVEN_STEP` and two test files, 214 lines | Two journeys (593 lines) and the value cases of three test files | Everything else in the table above |
| Both rules, and the unsigned fork case dropped | Also Studio `unsigned.ts` (54), most of core `unsigned.ts` (about 95 of 109), `acceptUnsigned` and `--accept-unsigned` (78 matched lines across source, schema and generator), `$defs.Unsigned` (110), `deletesSigned`; tests `trust-unsigned` (283) and `trust-deletions` (111). Roughly 300 to 350 source and schema lines and 400 test lines | `shown.ts`, `Covers.svelte`, `covers.ts`, `covers.test.ts`, `tests/unit/unsigned.test.ts`, `trust-stubs` | `proven`, the base, `made`, `takeable`, MP2-215, MP2-192 |
| Both rules, and the gate kept for the unsigned fork case | What the first row lists | The gate is reached from one place | The gate and its API |

**What is added** (inferred, rough):

| New code | Where | Size |
| --- | --- | --- |
| Format 7: the envelope, the authorization check, the standing bit, vectors and the model | `packages/protocol/src/v2/value.ts`, `factory/protocol-v2` | about 250 lines and 8 vectors rewritten, with new refusals |
| A session port: sign the packed value, attach the authorization; the merge rule "proof or vouched, else not taken"; the uncommitted-write rule | `packages/core/src/v2` | about 300 lines |
| The key in IndexedDB, the read challenge, deletion at Lock and removal, the screen for a value that is not authenticated, the first-visit Save | `apps/web/src/studio` | about 200 lines |
| A second authorization form bound in a head's nonce (section 5, option 2) | protocol and core | about 80 lines |

**New attack surface.**

- A long-lived delegate: a key that signs with no prompt and whose output another device countersigns (section 3).
- A new challenge form. A mistake in its domain separation would let one kind of assertion pass as another.
- A refusal path for honest values. Any bug in the envelope, or a lost session key, stops sync with no unsigned fallback. The screen must say so plainly.
- The retirement interactions: a value on a spare passkey that stops counting, and the retiring session's own authorization.
- A stricter head-nonce derivation if option 2 is taken, which every later head ceremony must follow.

## 8. Formats and cost

- **Formats.** The value goes from 6 to 7. The link stays format 4. The head and close preimages do not change. A new challenge tag and purpose are added. The API schema changes: `value.merge` gains an outcome for a value that is not authenticated, and with the second decision `Unsigned`, `acceptUnsigned` and `covers.unsigned` can leave it.
- **Readers of links are untouched.** The reader package verifies links and never reads a value. With option 2 a head proof's nonce is derived instead of random, which a link verifier cannot tell apart.
- **Vectors and fixtures that move.** `factory/protocol-v2/vectors/value.json` (8 vectors), and the nine packed values in `tests/api-fixtures/v2` (`edition.prepare` 4, `edition.prepareDelete`, `publication.prepareSign`, `value.prepareSave`, `value.merge` 2). `claim.json` and the link vectors do not move. New vectors: a bad session signature, an authorization by a retired key, by a key not in the history, with a head proof's challenge, and a head proof offered as an authorization.
- **Review.** AGENTS.md requires independent Codex review for protocol and signing changes, and the author cannot approve their own run. No Codex review has yet run on sections 27 to 31 (read, each section's "for independent review"; the trail says Codex is out until 2026-11-27). This adds to that queue and should be reviewed with it, as one conformance review of the value.

**Estimate, in this project's units** (inferred from how sections 29 and 31 went: one build, then three review and fix rounds):

| Work | Units |
| --- | --- |
| Protocol: format 7, the model, vectors | 1 worker run |
| Core: session port, merge rule, standing, uncommitted writes | 1 to 2 worker runs |
| Studio: key storage, challenges, screens, first-visit Save, journeys rewritten | 1 to 2 worker runs |
| The second decision and the deletions of section 7 | 1 worker run, after the owner rules |
| Non-author adversarial review, then fixes | 2 reviews and 1 to 2 fix runs |
| The Codex gate | 1 review, with sections 27 to 31 |
| Owner's devices | 1 session |

**What the owner must test on real devices before it can be trusted.**

1. iPhone publishes; the Mac's Safari unlocks and lists the entry with no mark.
2. The same with the Mac writing and the iPhone reading.
3. Chrome on the Mac unlocks and reads an authenticated value written by Safari. Whether Chrome returns the stored value from Apple Passwords at all is still open (`results.md`).
4. The session key survives a reload, a backgrounded tab and a closed and reopened Safari on the iPhone.
5. The first visit on the iPhone through the first Save, then sign-in on the Mac.
6. Retire a passkey on one device and read on the other.

## 9. Recommendation

**Build the session-key variant, shape A, now, with first-visit option 2, and take the second decision of section 7 with it. If the owner will not take it, or will not spend four to six runs and three reviews before launch, do not build it. Do not plan it for after launch.**

Reasons:

- The four findings of one class were failures of a rule that depends on every screen showing the right thing. MP2-217 put that behind one door, which is the best that showing can do. Refusing the input removes the class for the value, which is the only source that arrives without the person doing anything.
- The mark it removes is on the main two-device path. Today every publish shows as "Not signed here" on the other device until the writer's next write, with no time bound (29.15 A).
- It asks nothing new of any device. Every piece is an ordinary assertion and WebCrypto, and the two measured engines keep the key as designed.
- The window closes at launch. Nothing is live, so format 7 can simply replace format 6. Once real values exist, a reader must keep accepting format 6 or strand them, and a reader that accepts format 6 can be handed a value with its envelope stripped. A new browser has no memory of which passkeys were upgraded. The show-before-sign machinery would then have to stay for good, beside the new code (inferred).
- PRF is not recommended for this. Measure it with section 6's page anyway; its real use would be encrypting the value, which is a different decision.

**The strongest argument against this recommendation.** By the project's own device tests, nobody inside one iCloud Keychain account holds the value without also holding the key (29.1). The party this design defeats, someone who can write the blob and cannot sign, is close to empty on the owner's platforms. What remains is a cosmetic mark and a class of interface bugs that MP2-217 already closed structurally this week. Against that, the design adds a key that signs without a prompt, a path on which honest sync fails closed, a format change, and another round of review on a release candidate whose required Codex review has not run once. The deletion it promises is real only with a second decision that has not been put to the owner, and without it the product ships with both mechanisms. A reader could fairly conclude that the right move is to reword the mark, ship, and never build this.

## Evidence

Scripts for the measured claims are in the session scratchpad and are not committed: `measure.ts` (envelope sizes and signing times, Bun, software keys), `probe.ts` and `probe-webkit.ts` (a non-extractable key in IndexedDB on Chromium 153 and Playwright WebKit 26.0), `prf.ts` (PRF with `largeBlob` on Chromium's virtual authenticator). Timings are from this Mac and are not a phone's.
