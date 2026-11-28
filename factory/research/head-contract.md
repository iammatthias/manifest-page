# Study: a small contract for the head pointer

Researched 2026-11-21 from the two repositories the owner named, chain and library documentation, and Cloudflare's limits pages. Quotes passed through a fetch tool that summarises pages. All gas and cost figures are estimates from the EVM fee schedule, not measurements. Constraints from the owner: the site makes every write; publishers never see the chain; no IPFS.

## What the two contracts are

- **IPCM** (PinataCloud/ipcm): about 20 lines. It is `Ownable`, stores one string (an IPFS content address), and has `updateMapping(string)` for the owner and `getMapping()`. Each update emits an event. No ordering rule, no signature check, no history in storage: history is the event log. One contract per site, any EVM chain.
- **OrbiterSite** (orbiterhost/orbiter-contracts): the same contract plus an initializer, with a factory on Base that makes one minimal clone per site. Who pays gas and how a visitor's request resolves could not be confirmed; orbiter.host did not resolve.

What carries over: one pointer per publication, writes by one owner key, an event log as public history. What does not: the IPFS content model, and trusting the owner key completely. Our pointer is a signed head that readers verify themselves.

## Passkeys on-chain

The P-256 verification precompile is live on Ethereum mainnet (EIP-7951, since 3 December 2025), Base, OP Mainnet and Arbitrum. Audited WebAuthn libraries exist (Base's webauthn-sol, Solady, Daimo). They check the challenge and flags but not origin, relying-party hash, or credential id, which our protocol requires, and they reject signatures our spec accepts. Verifying our head on-chain would need a bespoke parser for our canonical JSON, which would need its own audit.

## Three shapes, with the site as the only writer

| Shape | What the contract does | Cost per month at 100 / 1,000 / 10,000 publishes a day (Base, estimate) | Verdict |
| --- | --- | --- | --- |
| Relayer writes, contract requires size to increase | Stores root, size, revision | $1-5 / $11-54 / $108-540 | Rejected. A stolen relayer key could post a huge size and block a publication's pointer for good. It also conflicts with settings-only heads |
| Relayer writes, no ordering rule ("witness") | Stores the head's hash per publication, emits an event; readers judge | Same per write; about $2-9 at any volume if batched every ten minutes | Recommended if a chain is wanted |
| Anyone may relay, contract verifies the passkey | Stores keys and verifies WebAuthn | 3 to 5 times more | Rejected. Its only gain is that others could relay, which the owner's constraint rules out |
| One combined root on a timer | Stores one root | About flat | Rejected. A reader cannot tell from a bare root that a newer head exists |

## What a chain adds, and what it does not

Adds: one public, ordered value per publication, so the operator cannot show different readers different heads, and a rollback is publicly visible.

Does not add, when we are the only writer: protection against withholding a head (never posting it), or independent availability of the editions, which stay in our store.

Costs: gas; a funded key held by the Worker, which becomes the most sensitive secret; a paid RPC endpoint (Base's public endpoints are "not suitable for production apps"); a new binding to send transactions one at a time (a Durable Object or a queue with a timer); a permanent public record of every publication's activity that turning hosting off cannot erase; and an amendment to the project's "no blockchain" rule.

## The smallest contract that fits

- Storage: publication id to head hash (optionally revision and size), an owner, a relayer address.
- `setHeads(entries[])`, relayer only, no ordering rule, emits `HeadRecorded(publicationId, headHash, revision, size)`.
- `setRelayer(address)`, owner only. `getHead(publicationId)`.
- Everything else stays off-chain: the signed head, key history, records and proofs.

A reader gets the signed head from our store as now, and in the background compares its hash with the chain's. A match means "this is the head recorded publicly". The check never blocks opening an edition, and feed readers get no check since they run no code.

Version 2 needs no change to any record, hash or signature for this. It needs: the pointer defined as the head hash per publication; a distinct diagnostic for "store and chain disagree"; wording for the checked case; and the privacy and deletion sections updated.

## Recommendation

Keep the key-value store as where the head lives. If a public witness is wanted, add the witness contract on Base, written by one timed sender that batches entries, checked by readers in the background.

Strongest argument against: we are still the only writer, so the chain cannot stop us withholding a head. It only makes equivocation and rollback provable, which the reader's own remembered head already partly covers.

## Not confirmed

Orbiter's gas policy and request path; OP Mainnet's current precompile gas; L1 data fees; finality times; signing a transaction inside a Worker (inferred to take milliseconds, not measured).
