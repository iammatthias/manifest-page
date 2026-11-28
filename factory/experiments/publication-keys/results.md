# Publication keys: virtual-authenticator results

Written by `bun factory/experiments/publication-keys/run.ts` on 2026-11-22. VIRTUAL-AUTHENTICATOR EVIDENCE: headless Chromium (chromium_headless_shell-1243) with CDP virtual CTAP 2.1 authenticators (resident keys, user verification, largeBlob). Not a real passkey, provider, picker or sync; see README.md for what only the owner's devices settle.

| Test | Expected | Observed | As expected |
| --- | --- | --- | --- |
| client | Chromium exposes the WebAuthn signal methods | {"signalCurrentUserDetails":true,"signalUnknownCredential":true,"largeBlob":true} | yes |
| identity create | a discoverable credential with largeBlob | {"ok":true,"idBytes":32,"largeBlob":true,"rk":true} | yes |
| second create with the same user.id | replaces the first: one credential, the new one | {"created":true,"count":1,"kept":["Same handle (name)"],"newKept":true} | yes |
| create a publication key with excludeCredentials = [identity] | refused (InvalidStateError): exclusion is per authenticator, not per account | InvalidStateError | yes |
| a fourth resident credential by create() (virtual only) | Chromium's virtual authenticator holds three; a real provider's limit is device-only | NotAllowedError | yes |
| five publication keys, each its own user.id | six credentials on one authenticator for one RP | {"count":6,"names":["Field Notes","Same handle (name)","Recipes","Night Walks","Garden","Letters"]} | yes |
| identity: sign and write in one get() | one assertion by the identity, written true | {"id":true,"signature":true,"written":true,"kind":"I"} | yes |
| each publication key: sign and write with allowCredentials = [that key] | the named key answers (no choice), written true, user handle kind P | true | yes |
| read each publication value by its id | each key returns its own value | ["Field Notes","Recipes","Letters","Garden","Night Walks"] | yes |
| identity value unchanged by the publication writes | still the list of five | 5 | yes |
| a 1,200-character incompressible write to one key while five others hold values (virtual only) | not written, though the assertion succeeds | {"signature":true,"written":false} | yes |
| write with two allowed credentials | refused | NotSupportedError | yes |
| read and write in one call | refused | NotSupportedError | yes |
| write with an empty allow list | refused | NotSupportedError | yes |
| sign-in with no allow list (virtual: no picker) | some key answers; its user handle says which kind it is | {"kind":"P","isIdentity":false} | yes |
| new device: identity value names every publication key; each opens by id | one identity read, then one read per publication, each answered by the named key | {"listed":5,"opened":5,"largeBlobCopied":true} | yes |
| get() naming a deleted publication key | refused; the page cannot tell deleted from cancelled | NotAllowedError | yes |
| signalCurrentUserDetails (rename Field Notes) | resolves; whether a provider updates the name is device-only | {"result":"resolved","virtualNames":["Field Notes renamed","Night Walks","Garden","Same handle (name)","Letters","Recipes"]} | yes |
| signalUnknownCredential (Night Walks) | resolves; whether a provider hides the passkey is device-only | {"result":"resolved","countAfter":5} | yes |
| credential id length (virtual) | virtual ids; Apple and Google ids differ | 32 bytes | yes |
| control: 600 random characters to one key, then 600 to another, fresh authenticator (virtual only) | first written, second not: the virtual device has one array of about 1 KB for all its credentials | {"first":true,"second":false} | yes |
| owner page by its buttons: identity, publication, same handle, exclude, sign and write, read | two keys listed after the replace; exclude refused; both writes written; the read shows Field Notes | {"rows":["Field Notes (6v2csn6l, 32 B id) ","Identity (lABVp63e, 32 B id) "],"exclude":true} | yes |
| owner page, second browser with empty localStorage: Sign in (no list) | the key that answers names the other; reading the identity by its row then lists Field Notes | {"after":["I:Identity","P:Field Notes"],"answered":"identity"} | yes |

## Device: iPhone

Reported by the owner on 2026-11-23: iPhone, Safari on iOS 18.7, iCloud Keychain, driving the test page by its buttons. Real-device evidence, relayed by the coordinator; screenshots not in this folder.

| Check | Observed | Against the virtual authenticator |
| --- | --- | --- |
| Capabilities | `signalCurrentUserDetails`, `signalUnknownCredential` and `signalAllAcceptedCredentials` exist; largeBlob and PRF supported; every created passkey reported `largeBlob: true` | same |
| Values per passkey | the identity and three publication passkeys were each written and read back with their own content | same |
| Space per passkey or per site | per passkey: two passkeys on the site were each written 100,000 different bytes and each read back whole (`capacity.html`); one passkey held 131,072 earlier. `signalUnknownCredential` then removed both test passkeys | the virtual device shares about 1 KB across all its credentials |
| Sign and write, one allowed id | one call: `signature: true, written: true` | same |
| Read and write together | refused: NotAllowedError "Both read and write may not be present together in largeBlob." | Chromium: NotSupportedError. Handle both |
| Create with the identity's user handle | a new credential id (`uPCiG…` after `dJi9…`); whether the first left Passwords is not confirmed. Treated as replaced: a handle is never reused | replaced |
| Create with `excludeCredentials` = [identity] | **succeeded** | Chromium refused (InvalidStateError). Exclusion is no guard |
| Write with two allowed credentials | **succeeded**, written to the one the person chose | Chromium refused (NotSupportedError). A write never goes in a call that can resolve to more than one credential |
| Sign-in with no allow list | returned a publication passkey the person picked (kind `P`) with a null value, nothing having been written to it; one attempt gave NotAllowedError (a dismissal) | sign-in handles either kind and an empty value |
| `credProps.rk` | absent | present. Not depended on |

## Ceiling of one passkey's stored value (owner's iPhone, 2026-11-22)

Page: `/ceiling` (`ceiling.html`, `ceiling.js`). Safari on iOS 18.7, iCloud Keychain, one passkey the page created. Each size was written with incompressible bytes and read back whole.

| Bytes | Written | Read back | Write ms | Read ms |
| --- | --- | --- | --- | --- |
| 262,144 | yes | whole | 3,496 | 3,661 |
| 524,288 | yes | whole | 4,867 | 2,808 |
| 1,048,576 | yes | whole | 3,181 | 3,515 |
| 2,097,152 | yes | whole | 9,291 | 6,968 |
| 4,194,304 | yes | whole | 6,894 | 3,146 |
| 8,388,608 | yes | whole | 7,967 | 6,455 |

No size was refused, so the ceiling is above 8 MB and still unknown. The times include the owner's Face ID, so they bound the cost and do not measure it.

Not measured: whether a value this large reaches the owner's other Apple devices, how long that takes, and what any other passkey provider holds.

### Past 8 MB (same day, a second passkey)

| Bytes | Written | Read back |
| --- | --- | --- |
| 16,777,216 | yes | whole (write 7,141 ms, read 4,136 ms) |
| 33,554,432 | reported `written: true` | read refused: NotAllowedError |
| 67,108,864 | reported `written: true` | read refused: NotAllowedError |

The ceiling is between 16 MB and 32 MB. Past it the write still reports success and the passkey's value can then not be read at all. So `written: true` does not prove a value is stored, and a write over the ceiling loses what was there. Not yet known: whether a smaller write afterwards makes the passkey readable again.

Rule for the engine: never offer a size that has not been read back whole on that provider, and stay well under 16 MB.

### Recovery after an oversized write (same day, a third passkey)

In order: write 32 MB (reported written), read refused. Write 16 MB (reported written), read refused. Write 1 MB, read whole. Write 16 MB, read whole.

A passkey that took an oversized write is readable again after a small write, so it is not lost for storage. The 16 MB write that came straight after the 32 MB one could not be read, and the same size could be read after the 1 MB write. So 16 MB is not dependable on its own. The cause is not known (a guess: the earlier oversized value was still being handled). 8 MB and below have never failed.

### Reading the 8 MB value on a second device (same day)

- Same iPhone, private tab, from the link: 8,388,608 bytes whole (2,133 ms). Same keychain, so this shows nothing about travel.
- The owner's MacBook, Chrome 153, with the passkey answered through Apple Passwords: the passkey itself answered (the request named its credential id and succeeded in 2,035 ms), and the read returned no value (`bytes: 0`).

The passkey reached the Mac. Either the 8 MB value did not, or Chrome does not pass a stored value through from Apple Passwords. Safari on the same Mac separates the two; not yet run.

### Sync test, 100 KB (page `/sync`, same day)

A fresh passkey made on the iPhone, 100,000 bytes written there. On the MacBook, from the link:

- Safari 27.0.1: the passkey answered (1,902 ms), the read returned no value.
- Chrome 153: the passkey answered (1,979 ms), the read returned no value.

So the earlier empty read in Chrome was not Chrome alone and not the 8 MB size. How long after the write the reads ran was not recorded. After the owner wrote 1 MB on the phone, the passkey disappeared from the Mac while it stayed on the phone.

Open: whether the value arrives later than the passkey does (a delay), or does not travel from iPhone to Mac at all. The owner's earlier Studio use had text entries arrive on the phone through the passkey, in the other direction and at a few kilobytes.

### Sync test, timed run (same day, a fresh passkey made at 20:40)

1. iPhone wrote 100,000 bytes. Safari on the Mac read them whole (3,405 ms). So a 100 KB value does travel from iPhone to Mac; the earlier empty reads were early reads or a damaged passkey.
2. iPhone wrote 1,048,576 bytes (reported written). The passkey then vanished from the Mac: Safari said "You don't have any passkeys saved for this website", and the owner confirmed in the Passwords app that it was gone. It stayed on the iPhone.

So what one device stores (8 MB and more) and what iCloud Keychain carries to another device are different limits. The limit that matters for carrying entries is the second. It lies between 100,000 and 1,048,576 bytes. A value over it does not arrive late: it removes the passkey from the other device. Not yet known: where the limit is, and whether writing a small value again brings the passkey back to the Mac.

The one-passkey plan of section 27 assumed 8 MB of carried room. That assumption is false.

### Sync limit narrowed (same day)

After the 1 MB write removed the passkey from the Mac, the owner wrote smaller sizes on the iPhone. Safari on the Mac then read 786,432 bytes (the page checked the length only, because the link in use still expected 1 MB). Going back to 1 MB failed again.

- The passkey returns to the other device after a smaller write, so an oversized write is recoverable.
- The carried limit is between 786,432 and 1,048,576 bytes on iCloud Keychain, iPhone to Mac.
- Rule for the engine: a hard cap under the carried limit on every device. 524,288 bytes leaves a margin of a third below the largest size seen to travel.

## Stored session key, iPhone Safari (owner, 2026-11-24)

Page `/session-key`. iPhone, Safari 27.3 (user agent reports iPhone OS 18_7). Not a home-screen app. A non-extractable ECDSA P-256 key pair stored in IndexedDB at 7:57:01 was found on five later loads over 44 seconds (reloads and reopening the page), with the same fingerprint each time; it signed and verified, and `exportKey` on the private key was refused. `navigator.storage.persist()` answered false, so the storage is not marked persistent. The owner then removed the key. Not measured: a full quit of Safari (not distinguishable in the log), a day later, a week later, a private window, Safari and Chrome on the Mac. So: a stored key works on the owner's phone over a short span; how long it lasts is unknown, and the storage can be evicted.

## Passkey prompts (page `/prompts`, built 2026-11-24, owner's results pending)

DESIGN.md section 32 adds a session key and its prompt counts rise (first visit 2 to 3, a read before a write, adding a passkey 4 to 5). Its limits were seen on Chromium's virtual authenticator or read in documentation. This page measures them on the owner's devices. It uses only a passkey it creates, named "manifest.page test, safe to delete".

**How to run it.** iPhone Safari: open `/prompts`, do steps 1 to 13 (about five minutes, about 15 Face ID prompts), then "Copy report". Step 13 copies a link. Open the link in Safari on the Mac, then in Chrome on the Mac, once the passkey has synced: five steps each, about two minutes, then "Copy report". The link's list covers what needs the synced passkey. For the rest on the Mac, open `/prompts` without the link in each Mac browser: it runs all 13 steps with a passkey made there (about five minutes each), and has its own "Remove the test passkey". Last, "Remove the test passkey" on the iPhone.

If Chrome on the Mac offers the phone by QR code and the phone answers, the report says the passkey answered "through another device". A different fingerprint on that path is the known hybrid mismatch and says nothing about the synced copy. Writes on the link's list put back the bytes they read, so the second Mac browser still finds the iPhone's value.

**Questions, and what the documentation predicts.** "Read" means the source was fetched and read on 2026-11-24. W3C is the WebAuthn Level 3 source, `https://raw.githubusercontent.com/w3c/webauthn/main/index.bs`.

| # | Question | Prediction | Source |
| --- | --- | --- | --- |
| 1 | `largeBlob` read and write in one `get()` | Refused by the client before any prompt. The specification: "If both read and write are present: Return a DOMException whose name is NotSupportedError". Chromium follows it. WebKit refuses with `NotAllowedError` ("Both read and write may not be present together in largeBlob.", checked in the source) | Read: W3C, large blob client processing; Chromium `authentication_credentials_container.cc`; WebKit `AuthenticatorCoordinator.cpp` |
| 2 | Two `get()` calls from one tap | Neither browser needs a tap for a same-origin `get()`. Safari dropped its user gesture rule in iOS 17.4 and macOS 14.4 for a rate limiter with "progressive backoff if too many requests come in close together", thresholds undocumented. WebKit refuses a call while "The document is not focused", which may be the case just after a sheet closes. Nothing documents a way to make the second prompt quieter | Read: Apple forum thread 747036 (an Apple engineer, not documentation); WebKit bug 264444; WebKit `AuthenticatorCoordinator.cpp`; Chromium `authentication_credentials_container.cc` |
| 3 | `create()` then `get()` from one tap | Same as 2. The specification asks for activation only for a cross-origin `create()` | Read: W3C; same sources as 2 |
| 4 | PRF at `create()`, and with a large blob read or write in one `get()` | At creation, results "may, or may not, be provided". WebKit and Chromium both pass the input to iCloud Keychain at creation and return a first result. The specification is silent on `prf` with `largeBlob` in one call | Read: W3C, PRF extension; WebKit `WebAuthenticatorCoordinatorProxy.mm`; Chromium `icloud_keychain_sys.mm`, `icloud_keychain.mm` |
| 5 | The same PRF output on iPhone and Mac for one synced passkey | Not documented. A known mismatch over the hybrid (QR code) path (`factory/research/session-key.md` section 6) | Not found; Apple forum thread 774112 |
| 6 | Can a write contain its own signature | No. "If the assertion operation is successful, attempt to store the contents of write on the authenticator": the write follows the assertion, so the bytes are fixed before the signature exists | Read: W3C, large blob client processing |
| 7 | `userVerification: 'discouraged'` | Both browsers pass the preference to Apple's API. What iCloud Keychain does with it (a sheet or none, the UV flag) is not documented. Where PRF runs over hmac-secret the client may override `discouraged` | Read: WebKit and Chromium sources above; W3C, PRF extension. Apple's behaviour: not found |
| 8 | Anything that removes the read's prompt | Nothing found: no provider cache, no read without UI. `mediation: 'silent'` has no documented handling for passkeys in either browser, so the page tries it (step 12). Chrome's immediate mode (`uiMode: 'immediate'`) refuses any request with `allowCredentials`, so it cannot address one passkey and is not tested; Safari has none. Conditional mediation is an autofill picker and is not tested. `getClientCapabilities()` is recorded in every report | Read: Credential Management; Chromium `credential_request_options.idl`, `authentication_credentials_container.cc`; WebKit sources above |

Also read: `signalUnknownCredential` shipped in Safari 26 and Chrome 132. Chrome's documentation names Google Password Manager only, so removal from Chrome on the Mac may do nothing and the passkey may have to be deleted in Passwords.

**Virtual authenticator** (`prompts-run.ts`, Chromium headless shell 1243, CTAP 2.1 virtual authenticator with large blob and PRF; not a real passkey, no sheet, always verifies). Read and write together: `NotSupportedError`, as the specification says. Create, read, write from one tap, and read then write from one tap: every chained call started with no new tap. PRF: enabled at creation with a result at creation, and the same fingerprint alone, with a read, and with a write. `discouraged`: the assertion came back with UV not set, and a `discouraged` write answered `written: false`, so there a write needs verification. `mediation: 'silent'`: answered as an ordinary read. The value read back was the value fixed before its write's signature existed. None of this says what a system sheet does.

**The owner's results** (paste each report; one column per browser). Rows 1 to 12 on the Mac come from the full test opened there; the unnumbered rows about the synced passkey come from the link.

| # | Step | iPhone Safari | Mac Safari | Mac Chrome |
| --- | --- | --- | --- | --- |
| 1 | Create, read, write from one tap: ran without a new tap? Asked to confirm how many times? | | | |
| 1 | PRF at creation: enabled? Result at creation? | | | |
| 2 | One read: asked to confirm | | | |
| 2 | Bytes fixed before the signature and read back unchanged | | | |
| 3 | Read and write in one prompt: error, and asked to confirm | | | |
| 4 | Read then write from one tap: second call started by itself? Asked to confirm | | | |
| 5 | Read, `preferred`: asked to confirm, UV flag | | | |
| 6 | Read, `discouraged`: asked to confirm, UV flag | | | |
| 7 | Write, `discouraged`: asked to confirm, UV flag, stored? | | | |
| 8 | Read, then a `discouraged` write: asked to confirm, stored? | | | |
| 9 | PRF alone: fingerprint | | | |
| 10 | PRF with a read in one prompt | | | |
| 11 | PRF with a write in one prompt | | | |
| 12 | Read with `mediation: 'silent'`: outcome, asked to confirm | | | |
| | Link list: which authenticator answered (own copy, or another device) | the reference | | |
| | Fingerprint across devices: Same or Different | the reference | | |
| | The value written on the iPhone arrived | the reference | | |
| | Calls started without a tap of their own, of how many | | | |
| | `getClientCapabilities()` | | | |
| | Removal: did the passkey leave Passwords | | | |


## Passkey prompts: the owner's runs (2026-11-24)

Page `/prompts`. Two reports, one passkey. Scope: one passkey made in a Chromium browser on the Mac (Helium, user agent Chrome/153, platform authenticator, backup eligible and backed up) and read about two minutes later in Safari 27.3 on the iPhone through its own synced copy. Not measured: a passkey made on the phone, Safari on the Mac, the QR (hybrid) path, PRF at creation in Safari, writes larger than 70 bytes, whether authenticator data differs when PRF is evaluated.

Mac, Chromium (all 13 steps):

| Question | Result |
| --- | --- |
| Create, then read, then write, from one tap | All three ran with no new tap; asked to confirm 3 times; the write was stored |
| PRF at creation | Enabled, and a result came back at creation (fingerprint bcd5b2a983c3); the same value on every later call |
| Read and write in one `get()` | Refused before any prompt: `NotSupportedError`, "Only one of the 'largeBlob' extension's 'read' and 'write' parameters is allowed at a time" |
| Read, then write, from one tap | Ran with no new tap; asked to confirm twice. The second call started while the document was not focused and user activation was still active |
| `userVerification` preferred or discouraged, read or write | Asked to confirm once each time; UV set; a discouraged write was stored |
| PRF alone, with a read, with a write | Works in each; same fingerprint; one confirmation each |
| `mediation: 'silent'` read | Returned the value, but asked to confirm once; UV set |
| A write cannot hold its own signature | Confirmed: the bytes were fixed before the signature existed and read back unchanged |
| Calls started without a tap of their own | 4 of 4 |

iPhone, Safari (the five second-device steps):

| Question | Result |
| --- | --- |
| The passkey and its value | Answered by the phone's own copy; the 66-byte value written on the Mac had arrived |
| PRF across devices | Same: bcd5b2a983c3 on both |
| Read and write in one `get()` | Refused before any prompt: `NotAllowedError`, "Both read and write may not be present together in largeBlob." |
| Read, then write, from one tap | Ran with no new tap; asked to confirm twice; the document stayed focused |
| Read with verification discouraged | Asked to confirm once; UV set |

What this settles for these two devices: a second passkey call can follow the first from one tap; every call asks for confirmation whatever is requested; one call cannot read and write; PRF gives the same secret on both and is available when the passkey is made (Chromium), and rides in the same call as a read or a write.
