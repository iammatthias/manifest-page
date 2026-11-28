# Prompts, measured (DESIGN 32.21)

Measured in `tests/e2e/prompt-table.ts` with the recorder of `tests/e2e/prompts.ts`, in headless Chromium against a Worker built from the checkout. VIRTUAL AUTHENTICATOR evidence: the synthetic large blob, the synthetic PRF where a credential is copied between browsers, the device's own PRF for the two first-visit rows. A count is the `navigator.credentials` calls the page makes, not what a real passkey sheet shows. Nothing here is evidence about Safari, iCloud Keychain or a real provider.

`create` is a `create()`, `get+read` a `get()` that reads the value, `get+write` a `get()` that writes it, `get` a `get()` that does neither (it signs). `(PRF)` marks a call that asked the PRF.

`Taps` counts the prompts a tap started (a prompt chained from the read before it, in the same tap, has none); a tap that made no prompt (opening a confirm) is not counted.

| Journey | Prompts, in order | Count | Taps | Note |
| --- | --- | --- | --- | --- |
| First visit through the first entry (Chromium PRF at creation) | create (PRF), get+write | 2 | 2 |  |
| Later entry after a page reload (device PRF) | get+read (PRF), get+write | 2 | 2 | two taps: "Check passkey" reads, "Sign and publish" writes |
| First visit through the first entry (creation returns no PRF result) | create (PRF), get+read (PRF), get+write | 3 | 3 | no key from the creation, so Publish opens on "Check passkey": the read, then "Sign and publish" |
| A later entry, the key in this tab | get+write | 1 | 1 |  |
| A later entry after a page reload | get+read (PRF), get+write | 2 | 2 | two taps: "Check passkey" reads, "Sign and publish" writes |
| A later entry after the read lapsed, no reload, Publish opened after the lapse | get+read (PRF), get+write | 2 | 2 | the page clock skewed by 9 hours: the read is older than 8 hours (READ_CAP_MS); the dialog opened on "Check passkey", so two taps |
| The entry after that (the lapsed read was read again) | get+write | 1 | 1 |  |
| A later entry after the read lapsed with the review open | get+read (PRF), get+write | 2 | 1 | the clock skewed 9 more hours after the review showed: one tap, the read and then the write chained from it |
| A new browser, to list every entry | get+read (PRF) | 1 | 1 | lists {"Zine":["Z1","Z2","Z3","Z4","Z5","Z6"]} |
| Share from the new browser: older entries | none | 0 | 0 | Copy link on two entries whose head carries a proof |
| Share from the new browser: the entry published last elsewhere, its first tap | get+write | 1 | 1 | signs the head and writes under the key the sign-in derived; the next tap copies with none |
| A new browser's first publish after its sign-in | get+write | 1 | 1 |  |
| Browser opened afresh, a returning browser: Sign in, then publish | get+read (PRF), get+write | 2 | 2 | the browser's session storage cleared and the page loaded again; "Sign in" reads any passkey, so Publish is one prompt |
| Browser opened afresh, a new browser with the passkey and no value (recovery), through its first entry | get+read (PRF), get, get, get+write | 4 | 4 | the sign-in (a read, then 2 confirm steps) and the publish |
| A second publication's first entry | get+write | 1 | 1 |  |
| Rename | get+read (PRF), get+write | 2 | 2 | two taps: "Save" reads, "Sign" signs and writes |
| Delete an entry, the key in this tab | get+write | 1 | 1 |  |
| Delete an entry after a page reload | get+read (PRF), get+write | 2 | 1 | one tap: the read, then the write chained from it |
| Delete a publication | get+write | 1 | 1 |  |
| "Save" on home | get+write | 1 | 1 | it shows after a publication is deleted |
| Log in to a held account: "Sign in" (DESIGN 33.10) | get+read (PRF) | 1 | 1 | one read with no allow list (R3) |
| The Passkeys dialog's "Save" beside a new passkey whose add was left before its save (the creation returned the key) | get+write | 1 | 1 | the dialog closed at "Save to new passkey" and opened again; this tab holds the new passkey's key from its creation |
| Adding a second passkey (the creation returned the key) | create (PRF), get, get, get+write | 4 | 4 | four taps, one prompt each: create, confirm, approve, then the "Save" beside the new passkey |
| Retiring a passkey this browser does not use | get+read (PRF), get | 2 | 2 | the confirm's "Remove", then "Approve" by the passkey that stays; a read of it comes first when this tab holds no key for it |
| Remove from this browser | none | 0 | 0 |  |
| A later entry while a second passkey waits for its save | get+read (PRF), get+write | 2 | 2 | published with the passkey this browser signs with; the new passkey's copy now lacks it |
| The Passkeys dialog's "Save" beside a passkey that went stale after publishing with another (the creation returned the key) | get+read (PRF), get+write | 2 | 1 | the add was left at "Save to new passkey", an entry was published with the passkey this browser signs with, and the dialog opened again |
| The Passkeys dialog's "Save" beside a new passkey whose add was left before its save (the creation returned no key) | get+read (PRF), get+write | 2 | 1 | the same tap as above; this tab holds no key for the new passkey, so the save reads it first |
| Adding a second passkey (the creation returned no key) | create (PRF), get, get, get+read (PRF), get+write | 5 | 4 | create, confirm, approve, then the save to the new passkey with its read |
| Retiring the passkey this browser uses | get | 1 | 1 | the confirm, then the approval by the passkey that stays |
| The next entry, with the passkey that stayed | get+write | 1 | 1 | this browser signs with the passkey that stayed |
| Delete account | get+read | 1 | 1 | one call that signs the close and reads the value, with no PRF |

## Several accounts in one browser (DESIGN 33.10)

Measured by the accounts journeys (`tests/e2e/accounts-*.ts`), each passkey on a virtual device of its own, with the synthetic PRF and large blob. "In two taps" is a login, then the act.

| Path | Prompts, in order | Count | Taps | DESIGN 33.10 | Note |
| --- | --- | --- | --- | --- | --- |
| Create an account, nothing held | create (PRF) | 1 | 1 | 1 |  |
| A new account in a browser that holds one | create (PRF) | 1 | 1 | 1 |  |
| Log in to a held account | get+read (PRF) | 1 | 1 | 1, "Sign in" |  |
| Publish while the read counts | get+write | 1 | 1 | 1 |  |
| The owner's case: the Mac's passkey holds B's value | get+read (PRF) | 1 | 1 | 1, and A stays |  |
| The owner's case: the Mac's passkey holds nothing yet | get+read (PRF), get, get | 3 | 3 | 3, and A stays | recovery asks its second proof only when two signatures leave two candidate keys |
| Switch to another account held here | get+read (PRF) | 1 | 1 | 1 |  |
| Switch back, then the first write | get+read (PRF), get+write | 2 | 2 | 1, then 1 |  |
| Remove the open account, one of several | none | 0 | 0 | 0 |  |
| Delete account, one of several | get+read | 1 | 1 | 1 |  |
| A passkey another device added to a held account, holding nothing | get+read (PRF) | 1 | 1 | 1, by a passkey this browser knows; the new one is refused |  |
| A passkey another device added to a held account, holding the value | get+read (PRF) | 1 | 1 | 1 by either |  |
| Two tabs on two accounts, each write | get+write, get+write | 2 | 2 | 1 |  |
| Back after 30 minutes away, to look | get+read (PRF) | 1 | 1 | 1 |  |
| Back after 30 minutes away, to publish | get+read (PRF), get+write | 2 | 2 | 2, in two taps |  |
| A second tab on the account a Lock or a switch left, to look | get+read (PRF) | 1 | 1 | 1 |  |
| A second tab on the account a Lock or a switch left, to publish | get+read (PRF), get+write | 2 | 2 | 2, in two taps |  |
