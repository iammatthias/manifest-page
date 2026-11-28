# Study: how Farcaster did identity, keys and sync

Researched 2026-11-21 from Farcaster's protocol specification, improvement proposals (FIPs), contracts and Snapchain documents. Quotes passed through a fetch tool that summarises pages, so wording is not checked character by character. Labels: documented (a fetched primary source says it), inferred, unconfirmed.

## Summary

1. **The protocol never verified passkeys** (documented by absence in the spec, FIP-7, FIP #204, FIP #266 and the Snapchain docs). Its only signature schemes were Ed25519 for message keys and EIP-712 for the Ethereum custody address.
2. **Passkeys appeared only in the client.** The Warpcast help page says the wallet's recovery phrase was stored with a passkey through `largeBlob` (unconfirmed: seen only as a search excerpt). The passkey held a secret; the protocol never saw it.
3. **Identity** was a number (fid) in an on-chain registry, owned by an Ethereum address, with an optional recovery address that could move it.
4. **Signing keys** were Ed25519 keys attached to the fid, registered on-chain from 2023 (FIP-7). A key goes null, added, removed, and can never be re-added.
5. **Removing a key deleted every message it had signed.** FIP-7 says this was needed because timestamps were self-asserted, so an attacker could backdate messages to before the removal.
6. **The Merkle structure was a sync tool between servers**: a trie over timestamp-prefixed message ids, used to find differences. No source shows a root used as a compact commitment that a third party stores or checks, and the user never signed a root.
7. **What broke**, in the authors' words: servers "practically become inconsistent" through lossy gossip, local rate limits, missed events and differing pruning (FIP "Introducing Ordering", 2024). They replaced it with Snapchain, an ordered chain where "a sequence jump will be detected".
8. **Friction**: a fee per key, a storage fee that "held back" growth (FIP #229), and sign-in that "assumes that the signing app is always Warpcast" (FIP #204).

## Lessons for manifest.page

| Area | Lesson | From |
| --- | --- | --- |
| Key history | Keep publisher identity, key authority and signing keys as separate layers, so the identity outlives any one passkey | FIP-7: keys hang off the fid and survive custody transfer |
| Key history | Key states go one way: added, then retired, never re-added | FIP-7 |
| Key history | Do not make retirement invalidate earlier editions. Order each edition against each retirement by the publisher's own chain, not by timestamps | FIP-7's backdating problem |
| Recovery | Register a second passkey up front, visible and revocable. Never default to an operator-held recovery key | Farcaster's vendor recovery proxy |
| Server-held head | A bare root is not enough. Store a signed head: publication id, tree size or sequence, root, signing key reference | RFC 9162 signed tree heads; Farcaster had no user-signed head |
| Server-held head | Accept a new head only if it is larger and proves it extends the stored one. Two different heads at one size prove a fork | RFC 9162 consistency proofs; FIP #193 |
| Server-held head | Keep one head per publication so no pruning policy is needed | Farcaster's pruning made servers diverge |
| Following | For a single-writer log, "give me everything after N" beats set diffing, and a gap is visible at once | FIP #193, Snapchain |
| Avoid | Eventual consistency without ordering; self-asserted timestamps as authority; fees as the spam control; flows that assume one signing client | FIP #193, FIP-7, FIP #229, FIP #204 |

Neighbours: AT Protocol signs each repository commit with a revision that "must increase monotonically". Nostr's replaceable events keep only the latest, with no rollback detection. Scuttlebutt feeds carry a sequence and the previous hash.

## Sources

- Specification: https://github.com/farcasterxyz/protocol/blob/main/docs/SPECIFICATION.md
- FIP-7 on-chain signers: https://github.com/farcasterxyz/protocol/discussions/103
- FIP "Introducing Ordering": https://github.com/farcasterxyz/protocol/discussions/193
- FIP #204 sign-in: https://github.com/farcasterxyz/protocol/discussions/204
- FIP #229 storage fee: https://github.com/farcasterxyz/protocol/discussions/229
- FIP #266 Snapchain signers: https://github.com/farcasterxyz/protocol/discussions/266
- Contracts: https://github.com/farcasterxyz/contracts/blob/main/docs/docs.md
- Snapchain whitepaper: https://docs.neynar.com/snapchain/whitepaper
- Varun Srinivasan, 2022 and 2024: https://www.varunsrinivasan.com/2022/01/11/sufficient-decentralization-for-social-networks and https://www.varunsrinivasan.com/2024/04/28/the-goldilocks-consensus-problem
- RFC 9162: https://www.rfc-editor.org/rfc/rfc9162.html

Not fetched: the Warpcast passkeys help page, the original hub source for the trie hashing, and several later FIPs.
