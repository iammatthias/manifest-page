# Study: ENS, AT Protocol and Quilibrium, for data that follows an identity

Researched 2026-11-21 from primary sources. Quotes passed through a fetch tool that summarises pages. Labels in the original report: documented, inferred, unconfirmed. This is the condensed version.

## ENS

- One mutable pointer per name: the resolver's records (addresses, text, `contenthash`). Only the owner may change them. Contracts keep current values only; history is the event log.
- `contenthash` is a compact typed pointer: a variable-length protocol code, then a content address. 38 bytes for a SHA-256 pointer. Six bytes of self-description let a decoder know what the 32 bytes mean.
- Off-chain resolution (CCIP-Read): the gateway is only a transport. Trust sits in the verifier: a signer fixed in the resolver, or a proof against chain state. "A malicious actor can take a gateway offline, but it can never return false data." A gateway can withhold or replay an unexpired answer; it cannot forge one or move it to another question, because the request and target are signed. Freshness comes from an expiry checked against the chain's clock.
- In February 2026 ENS Labs dropped its planned second-layer chain partly because routing through it would have meant gateways for millions of names.
- Transfers: records under one identity with one writer; a typed, versioned binary pointer; signed answers bound to the question; a typed key-value profile. Does not: global names, a registry, anything resolved through a chain or gateway, expiry as freshness.

## AT Protocol and the PDS

- A repository commit is a signed record of the tree's root with a revision that "must increase monotonically". Its back pointer is "virtually always null". That is our head.
- The repository travels as one file (CAR). A one-record proof is a small bundle of blocks. Those are our file and our link.
- Identity (`did:plc`) is a self-certifying signed log of operations with 1 to 5 priority-ordered rotation keys. A 72-hour recovery window lets a higher-priority key rewrite recent history; it is enforced by the directory's clock, so it does not transfer to a system with no server.
- Migration between hosts needs a file from the old host, the media, a directory update and activation. If the old host is hostile and there is no backup, "old content is missing".
- The Merkle Search Tree buys one shape for many writers and proofs that a key is absent. We need neither. Its proof for one key is about four to five times a binary path at 50 keys (inferred from the node layout).
- Transfers: a signed commit over a root with a forward-only revision; one portable signed file; a signed key log; identity keys kept apart from the data host; gap detection. Does not: the directory and its clock, an always-online host, relays, email-gated signing, identity bound to a hostname.

## Quilibrium

- Code is at version 2.1.0.26; its consensus documentation still says detail is omitted until 2.1. Documentation trails the code and much is explainer prose. The whitepaper could not be read.
- Data model: RDF over a hypergraph; a 64-ary Verkle trie with KZG commitments (74-byte commitment, about 437 bytes of proof per key).
- Passkeys guard a secret; the network never verifies passkey signatures. Its founder removed 256-bit curve support in 2023, which passkeys need. Its JavaScript passkey package uses PRF in Chrome to derive an encryption key (ciphertext stays in one browser) and writes key material into largeBlob in Safari 17 and later. That is weak evidence largeBlob works in Safari; it does not settle sync.
- Transfers: nothing we do not already do better. We verify passkey signatures directly, so there is no secret to store.

## Recommendations for manifest.page

1. **Author head.** A signed record like an AT Protocol commit: publisher id, key-history hash, forward-only revision, the number of publications, and a Merkle root over entries in creation order (publication id, head hash, size, publication-record hash). About 100 bytes per entry in binary. A link then carries one entry and at most 6 hashes at 50 publications, and reveals only the count of the author's other publications.
2. **One prompt.** One signature over the author head authenticates the changed publication's head too, since the entry contains its hash. Cost: every edition link carries the author head and one entry with its path.
3. **Key history.** Keep the existing chain. Adopt an ordered key list, a cap, and a recovery passkey registered early. Do not adopt the rewrite window: with no clock, a stolen key could rewrite any amount of history.
4. **What follows the identity.** Pointers follow the passkey. Content follows only if a newest link, file or backup exists. Say plainly what signing in restored and what it cannot open.
5. **Domain risk.** Passkeys are bound to the site's domain. If the domain is lost, no new head can be signed, though old signatures still verify.
6. **Compact pointer.** One type code and one format version, then fixed fields with raw 32-byte hashes. No per-hash header and no borrowed registry codes.
7. **No KZG, Verkle or search tree.** A constant-size proof would save at most about 13% of a link, and costs a pairing library, a trusted setup file of 400 to 800 KB in Studio, and the extension proofs. Quilibrium's own proof is no smaller than our worst case.
8. **Bind every signed head to what it answers** (publication, publisher, purpose). No expiry field: links must not expire. A first-time reader cannot detect a replayed old head; the reader's remembered head and fork evidence are the defence afterwards.

Main sources: https://eips.ethereum.org/EIPS/eip-1577 , https://eips.ethereum.org/EIPS/eip-3668 , https://docs.ens.domains/resolvers/ccip-read , https://atproto.com/specs/repository , https://web.plc.directory/spec/v0.1/did-plc , https://atproto.com/guides/account-migration , https://atproto.com/specs/sync , https://github.com/QuilibriumNetwork/monorepo , https://docs.rs/crate/quilibrium-verkle/latest , https://cassieheart.substack.com/p/from-dawn-to-dusk .
