# Publication keys: as built

Built as one identity passkey and one key per publication; see `factory/handoff/linked-passkeys.md` for the records, ceremonies and strings, and DESIGN 24.12 for the departures.

- The identity signs a delegation per publication and holds the list. The publication key signs that publication's heads and holds its entries.
- The publication passkey is created at its first publish. A publish is one prompt. A first visit to a first entry is four prompts.
- Handles: the identity's is time-coded (32 bytes); a publication's is `P` plus 16 random bytes. A handle is never reused.
- `identity.merge` and `publication.merge` read the two values. `edition.delete` is local; "Delete publication" is signed by the identity and closes the row.
- "Replace passkey" makes a new publication key and the identity approves it. The old key's later heads are refused as `retired-key`.
- Expiry prunes by each device's own clock at `expiresAt` + 24 h.

## Virtual-authenticator facts that shaped it

- A second `create()` with the same `user.id` replaces the first credential.
- `excludeCredentials` naming a sibling key refuses the create.
- A largeBlob write needs exactly one allowed id, and a read and write never go in one call.
- One assertion reads one credential's value, so a new device pays one prompt per publication it opens.
- A deleted key gives NotAllowedError, which a page cannot tell from a cancel; Studio offers "Replace passkey".
- Chromium's virtual authenticator holds three resident credentials and about 1 KB of large blob shared across them; journeys add credentials with `WebAuthn.addCredential` and use small values. Neither limit describes iCloud.
- A value cannot hold the signature of its own ceremony.
