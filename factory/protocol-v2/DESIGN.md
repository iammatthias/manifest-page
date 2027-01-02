# Manifest protocol version 2: the publication log

Status: design for wire version 2, not yet accepted by the owner. Section 22 (the author head) revises the Head, the Link, the proof purpose, the verification order and the pack; where it speaks, it governs. The protocol package implements sections 3 to 17 (`packages/protocol/src/v2/`, exported as `@manifest/protocol/v2`), and those sections state what that implementation does. Section 19 and the owner's priority are requirements for Studio; section 20 is designed and built as section 22. Where the first implementation had to choose a reading, the choice is written into the rule it concerns (`READINGS.md` keeps the pointer). The limits are in `policy.json` and the wire shapes in `protocol-v2.schema.json`, both in this folder. The owner's direction of 2026-11-22 (the section after section 17) removed every server store. The sections it overrides are marked **Withdrawn** and kept only as the record of what was measured. Section 18 added the sidecar (tree pages, and optionally earlier editions' content, carried inside a link) and is withdrawn (2026-11-22): a link is one entry. `spec/PROTOCOL.md` stays the version 1 contract, unchanged. Where this document and `spec/PROTOCOL.md` both speak, this document governs version 2 input (section 12 lists exactly what stops applying). Requirements use MUST, MUST NOT, SHOULD and MAY with their usual meanings. Rule numbers are `MP2-nnn`.

Evidence in this folder: `model.ts`, `v2.ts`, `tree.ts`, `sidecar.ts`, `sidecar-sizes.ts`, `alternatives.ts`, `es256.ts`, `vectors.ts` and `wire.ts` are a throwaway model run with `bun factory/protocol-v2/model.ts` (about 25 seconds). It writes `results.md` (every measured number below) and `vectors/*.json`. Two consecutive runs give identical vectors. Only the timing rows of `results.md` change. The model is looser than this document: it does not check chain approvals, record sorting or duplicates, and it orders some step 7 checks differently. An input with more than one defect can therefore get a different code from the model than from a conforming verifier. Differential checks against the model compare bytes and single-defect verdicts only, and the expected codes in `vectors/` follow this document. The fixture editions have varied titles, irregular dates, and bodies cut from consecutive windows of the spec's prose, so no two bodies share text. Every signature in the vectors is a deterministic software-key fixture with public private scalar 1, never a passkey ceremony. Its publisher ID and key ID equal the ones in `spec/conformance/vectors.json`, which is a cross-check on the identifier code.

## 0. As built in version 1

These facts come from the code at base `9b50d12` and from `spec/`.

| Question | Version 1 answer | Where |
| --- | --- | --- |
| What one snapshot covers | A **publisher**. One signed `Snapshot` commits to one `ManifestRecord` that lists up to 64 publications and 2,048 editions across them | `spec/PROTOCOL.md` 3.6 (lines 111-121), 5.2 (173-185); `packages/protocol/src/records.ts:121-156` |
| Tree leaves and order | Leaves are the record hashes of every record in the share selection (publisher, manifest, publication, edition, document, asset, source), deduplicated and **sorted by hash**. The tree is rebuilt for every snapshot, so a leaf's position changes as records arrive. There are no consistency proofs | `spec/PROTOCOL.md` 5.1 (163-169); `packages/protocol/src/snapshot.ts:52-62`; `packages/rss/src/head.ts:9-12` |
| Publication settings | `PublicationRecord` holds title, description, branding and an **optional** `rssEnabled`, where absence means off. It is signed only indirectly: the manifest's `publicationHash` names it and the snapshot names the manifest | `spec/PROTOCOL.md` 3.2 (line 62); `records.ts:56-69`; `spec/RSS-EXTENSION.md` MP-RSS-001, MP-RSS-002 |
| How editions chain | `EditionRecord.sequence` and `previous` are claims. A missing predecessor gives `CONTINUITY_UNVERIFIED`. Two editions can claim one predecessor (branches) | `spec/PROTOCOL.md` 3.5 (93-107), MP-PRO-020 |
| One-edition link | A sparse bundle. It carries the publisher record, the **whole manifest**, every listed publication's configuration, and the chosen edition's records, each with its own Merkle proof. The manifest is required because the snapshot hash commits to it, and the listing is the only signed statement that the edition belongs to the publication | `spec/PROTOCOL.md` 6 (211-215); `packages/core/src/bundles.ts:178-189`; `apps/web/src/studio/shelf.ts:124-131` |
| Publish-time bundle | Studio's publish selection lists existing editions with content (`contentEditionIds` = every listed edition when `includeContent`), so the stored snapshot carries every earlier edition's text | `packages/core/src/editions.ts:98`; `packages/core/src/freeze.ts:236-238` |
| "Not in this link" | A listed edition whose records are absent is unavailable. MP-PRO-006 forbids fetching it. The reader shows "This edition is not in this link" | `spec/PROTOCOL.md` line 17; `packages/reader/src/page/views.ts:146` |
| Authority binding | `Snapshot.authorityHash` names the newest `AuthorityRecord` body. The link carries the chain from epoch 0. Approvals are proofs over the body hash and sit outside it | `spec/PROTOCOL.md` 4.1 (129-139); `packages/protocol/src/authority.ts:91-146` |
| Limits | Link: 32,768 characters, 24,000 compressed bytes, 1 MiB decoded, 512 records, 65,536 leaves, 16 siblings. File: 2 MiB compressed. Record: 262,144 HTML bytes, 16,384 raster bytes, 3 assets per edition, 4,096 clientDataJSON bytes | `spec/PROTOCOL.md` 7; `packages/protocol/src/limits.ts:5-32` |
| Feed store | One KV head per publication (snapshot and proof) and immutable items: `rec:` records and certificates, `tree:` the sorted leaf list a server must keep in order to rebuild proofs | `packages/rss/src/walk.ts:8-23, 62-81`; `factory/amendments.md` (2026-11-22) |

Measured on this machine with `bun packages/rss/test/measure.ts`, for 250-word editions:

| | 1 | 10 | 50 | 200 |
| --- | --- | --- | --- | --- |
| Manifest | 666 B | 2,056 B | 8,296 B | 31,900 B |
| Leaf list | 299 B | 1,067 B | 4,480 B | 17,280 B |
| Largest feed item link | 4,193 chars | 5,426 chars | 8,391 chars | 18,478 chars |
| Cold feed page | 10 reads | 28 reads | 106 reads | 106 reads |
| Feed build median | 2.9 ms | 8.5 ms | 42.2 ms | 69 ms |

At the same edition length, the all-content publish bundle passes the 24,000-byte compressed link limit between 20 and 30 editions (22,557 B at 20, 33,059 B at 30; scratch measurement with the model's fixtures). Shorter editions put that point around 50, as the Studio worker found. Past 254 editions the full selection exceeds 512 records, and v1 cannot build it at all. At 2,000 editions the manifest alone is 304 KB and a one-edition link is 154,441 characters, about five times the URL limit (`results.md`).

## 1. Pass condition

This is the condition in the owner's terms, with what this design measures in `results.md`. Two of the brief's conditions are adjusted, and the reasons are given.

| # | Condition | Measured at 1 / 10 / 200 / 2,000 editions |
| --- | --- | --- |
| PC1 | A publication's only mutable value is a head: a root, a size, a revision and a signature, plus fixed identity fields | 1,120 / 1,123 / 1,126 / 1,128 B with the fixture credential. Head JSON is 445 B. The rest is the WebAuthn proof (649 B here), which is bounded by 4,096 B of clientDataJSON and 1,024 B of credential ID (about 7.5 KB at the extreme). A real passkey proof is about 1.2-1.4 KB |
| PC2 | **Withdrawn** with the store (owner direction). A publish sends a bounded number of records regardless of history | 7 keys on the first publish, then 5. The maximum is 10 at a page boundary (sweep 2..2,100, P=32). In general it is 5 + log2(n/32). Bytes are bounded by one page, not by history: mean 10.8 KB, max 18.6 KB. **Adjusted.** Bytes are not constant, because the last page is rewritten on every publish. The bound is P edition records (about 15 KB at P=32) |
| PC3 | A one-edition link carries a proof that grows with log2 of the history, not the catalog | 0 / 2-4 / 5-8 / 9-11 path hashes (43 chars each). Bytes besides the edition: 3,147 / 3,241-3,333 / 3,382-3,520 / 3,568-3,660 B. URL: 3,469 / 3,453-3,669 / 3,627-3,868 / 3,847-4,015 characters |
| PC4 | **Withdrawn** with the store; section 18 replaces it (the index travels in the link). Listing the newest 50 costs a handful of record reads | Head included: 2 / 3 / 6 / 6 reads (34-38 KB). Over every size up to 2,100, the mean is 6 and the worst is 11, at n = 2,049, just past a power of two. The bound is 1 head + 1 frontier + 1 last page + log2(n/32) node descents + 1 page, which is about 16 reads at 65,536 editions. A cold feed page is 57-59 reads, 50 of which are the bodies the excerpts need (v1: 106) |
| PC5 | A verifier holding an older head can check that a newer head extends it from what the newer link carries. **Amended by section 18**: a newer link whose sidecar starts at or before the older head's size proves it (MP2-087). A newer link without one cannot, and the outcome is then `unverified` (MP2-060) | RFC 9162 consistency proof of at most 430 B at 2,000. A reader builds it from stored records it verifies itself: 2 reads from n-1, 7 reads from n/2. The server computes nothing |
| PC6 | **Withdrawn**: no server holds anything (owner direction). A server holds no state it must compute beyond the records themselves | The store holds only items the publisher made, each checkable against its key, plus one head per publication. No leaf list. The server's push check is O(log n) hashing over what was sent |

## 2. Structures compared

Three candidates and v1 were measured with the same records (`results.md`, comparison table). Bytes are uncompressed canonical JSON.

| At 2,000 editions | (a) RFC 9162 log, pages P=32 | (b) page chain, P=32 | (c) prolly tree, F=32 | v1 |
| --- | --- | --- | --- | --- |
| Head | 1,128 B | 1,128 B | 1,128 B | 1,097 B |
| Publish: keys / bytes | 5 / 11.0 KB | 4 / 10.8 KB | 6 / 26.0 KB | 5 / 308 KB |
| Link extra, newest edition | 3,568 B | 10,002 B | 25,259 B | 308,534 B |
| Link extra, oldest edition | 3,660 B | 916,675 B | 8,920 B | 308,534 B |
| Newest 50: reads | 6 | 4 | 4 | 2 reads, 305 KB |
| List everything: reads / bytes | 122 / 919 KB | 64 / 915 KB | 61 / 916 KB | 2 / 305 KB (titles only) |
| Extension proof | 430 B | 7.4 KB, newest pages | 22.6 KB, a node path | none |
| Server holds | records only | records only | records only | a computed leaf list |

The discriminator was whether one structure gives stable digests for unchanged pages, short inclusion proofs and an extension proof. Only (a) gives all three.

- **(a) wins** because RFC 9162's shape aligns pages with the tree when P is a power of two. Page k, which covers leaves [32k, 32k+32), is a complete subtree, so its digest is a tree node and never changes once the page is full. The last, partial page is a node on the tree's right edge (checked for every size 1..2,100 and P in {16, 32, 64}). Pages, nodes, inclusion proofs and consistency proofs are therefore all one structure. Page size sets listing cost, while proofs stay binary. That is why its link is the smallest at every size and its extension proof is RFC 9162's own.
- **(b) loses** on proofs. A page is reachable only through every newer page, so an old edition's link carries the whole chain (930 KB at 2,000). The old head's newest page is rewritten once it fills, so extension means comparing page contents.
- **(c) loses** on link size and extension. A prolly tree's inclusion proof is the full byte content of each node on the path, a 32-entry leaf chunk included (9-25 KB at 2,000, depending on where chunk boundaries fall). It has no consistency proof. Extension is recomputed from the new tree's path, which works only because append-only keys make the tree history-independent. It also pays for features this log never uses: arbitrary inserts and deletes, and key-ordered maps. Chunk sizes are probabilistic, so cost bounds are too.
- **Pages and the tree are not separate structures** in (a). The brief asked why one structure could not do both jobs, and here it does.

Page size: P=16 gives 7.1 KB per publish and 9 reads for the newest 50 (worst 15). P=32 gives 10.7 KB and 6 (worst 11). P=64 gives 17.9 KB and 4.5 (worst 9). **P = 32** was chosen for the store, which is withdrawn. It stays the protocol constant because a sidecar carries whole pages: P sets the granularity at which a truncated index drops old entries (section 18), and 32 entries is about 1.8 KB compressed.

## 3. Records

### 3.1 Versions and unchanged records

**MP2-010.** Version 1's encoding rules MP-PRO-010 to MP-PRO-014 apply unchanged: RFC 8785 canonical JSON, strict UTF-8, duplicate-member rejection, the integer rule, unpadded Base64url with canonical trailing bits, complete 43-character digests, and the timestamp form. In addition, a timestamp MUST name a real calendar date and second 60 MUST be rejected. This is the TypeScript behavior. `reference.py` differs and must be corrected (Claude review F-list, Codex protocol review).

**MP2-011.** These record shapes are unchanged and keep `v: 1`: PublicKey, KeyDescriptor, PublisherRecord, AuthorityRecord, AuthorityCertificate, DocumentRecord, SourceRecord, AssetRecord and **EditionRecord**. Their record hashes (`manifest:record:1`) are unchanged, so every existing edition, document and asset keeps its identity. Version 2 adds constraints on EditionRecord (section 4). It does not change the shape.

**MP2-012.** `PublicationRecord` gains version 2. A version 2 head MUST name a version 2 PublicationRecord. An EditionRecord's `publicationHash` MAY name a version 1 or version 2 PublicationRecord, since it names the configuration used when that edition was frozen. A version 2 verifier ignores `rssEnabled` wherever it appears. The only setting a version 2 PublicationRecord adds is `sidecar` (MP2-081). There is no `hosting` field: the store it governed is withdrawn.

```json
{
  "$id": "PublicationRecord2",
  "type": "object",
  "additionalProperties": false,
  "required": ["v", "kind", "publisherId", "publicationId", "seed", "revision", "previous", "title", "description", "branding", "sidecar"],
  "properties": {
    "v": { "const": 2 },
    "kind": { "const": "publication" },
    "publisherId": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "publicationId": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "seed": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "revision": { "type": "integer", "minimum": 1, "maximum": 9007199254740991 },
    "previous": { "oneOf": [{ "type": "null" }, { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" }] },
    "title": { "type": "string", "minLength": 1, "maxLength": 160 },
    "description": { "type": "string", "maxLength": 1024 },
    "branding": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Branding" },
    "sidecar": { "oneOf": [{ "type": "null" }, { "type": "integer", "minimum": 0, "maximum": 65536 }], "description": "MP2-081. null: links carry no sidecar. n: links may carry the index, and by default the content of the newest n earlier editions" }
  },
  "allOf": [{ "if": { "properties": { "revision": { "const": 1 } }, "required": ["revision"] },
    "then": { "properties": { "previous": { "type": "null" } } },
    "else": { "properties": { "previous": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" } } } }]
}
```

The revision rules of version 1 section 3.2 apply across versions. `previous` is null exactly at revision 1, as in version 1 (step 3). `previous` MAY name a version 1 PublicationRecord with `revision - 1`, and the same publisher ID, publication ID and seed. Whenever a link holds both a PublicationRecord (version 1 or 2) and the record its `previous` names, in `records` or in `sidecar.content`, the held predecessor MUST be a PublicationRecord with the same publisher ID, publication ID and seed and with `revision - 1`. Otherwise the link is SCHEMA_INVALID (step 7). A predecessor the link does not hold is not checked. `publicationId` is recomputed from `publisherId` and `seed` (`manifest:publication:1`).

### 3.2 Head

**MP2-013. Revised by MP2-120 and MP2-121**: a Head is now unsigned and has no `publisherHash` or `authorityHash`; the author head is signed. As first written: a Head is the signed state of one publication. Its hash is SHA-256 of `manifest:head:2`, NUL, and the canonical Head. That hash is the `commitmentHash` of the head's proof.

```json
{
  "$id": "Head",
  "type": "object",
  "additionalProperties": false,
  "required": ["v", "kind", "publisherId", "publisherHash", "publicationId", "publicationHash", "authorityHash", "revision", "size", "root", "createdAt"],
  "properties": {
    "v": { "const": 2 },
    "kind": { "const": "head" },
    "publisherId": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "publisherHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "publicationId": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "publicationHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash", "description": "The current PublicationRecord2: title, description, branding, sidecar" },
    "authorityHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash", "description": "Record hash of the AuthorityRecord body the signing key belongs to" },
    "revision": { "type": "integer", "minimum": 1, "maximum": 9007199254740991, "description": "Increases by at least one with every head of this publication, settings-only heads included" },
    "size": { "type": "integer", "minimum": 0, "maximum": 65536, "description": "Number of editions; the tree's leaf count" },
    "root": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash", "description": "RFC 9162 MTH of the edition leaves; SHA-256 of the empty string when size is 0" },
    "createdAt": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Timestamp" }
  }
}
```

**MP2-014. Replaced by MP2-122** (the SignedAuthorHead and purpose `author-head`). As first written: a SignedHead is `{ "head": Head, "authorization": WebAuthnProof }`. The proof uses profile `webauthn-es256-v1` and every rule of MP-PRO-041, with purpose `head` added to the purpose enum. Its challenge is `manifest:webauthn:1` over `{purpose, commitmentHash, keyId, nonce}`, exactly as in version 1, so a version 1 snapshot proof can never satisfy a head and the reverse also holds. A head has no `previous` field. Ordering comes from `revision` and `size`, and extension is proven by section 7.

### 3.3 The log and its tree

**MP2-015.** Each publication has one log. Leaf i (zero-based) is the raw 32-byte record hash of the EditionRecord whose `sequence` is i + 1. The tree is RFC 9162 section 2.1 exactly, as version 1 already uses it: a leaf hashes 0x00 followed by the 32 bytes, a node hashes 0x01 followed by left and right, and the split is the largest power of two below n. The empty tree's root is SHA-256 of the empty string.

**MP2-016.** A page is an aligned run of P = 32 leaves. Page k covers leaves [32k, min(32k + 32, n)). P MUST be a power of two, because only then is every full page a complete subtree and the last page a node on the right edge. The model checks both claims for every n up to 2,100. Its digest is the MTH of its editions' record hashes, which is the tree node it occupies. Pages travel only inside a sidecar, as lists of page entries (MP2-084). **Withdrawn**: the stand-alone Page record, which listed whole EditionRecords for the store.

**MP2-017, MP2-018. Withdrawn** with the store. Node and Frontier records let a reader walk a stored tree. A sidecar needs neither: it carries whole pages, and the peaks before them as a plain list (MP2-084). The definitions below are kept as the record of what was measured.

**MP2-017 (withdrawn).** A Node record gives the two children of a complete subtree of at least 2P leaves. Its digest is SHA-256(0x01 ‖ left ‖ right). Node records let a reader descend from a peak to any page.

```json
{ "$id": "Node", "type": "object", "additionalProperties": false, "required": ["v", "kind", "left", "right"],
  "properties": { "v": { "const": 2 }, "kind": { "const": "node" }, "left": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" }, "right": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" } } }
```

**MP2-018 (withdrawn).** A Frontier record lists the tree's peaks: the complete subtrees of the binary decomposition of n, left to right. Its digest is the right fold H(p1, H(p2, … H(pk-1, pk))) with H(l, r) = SHA-256(0x01 ‖ l ‖ r), which equals the RFC 9162 root. A frontier is kept only when n is not a power of two. When n is a power of two, the root is the only peak. A verifier MUST check that the number of peaks equals the popcount of the head's size.

```json
{ "$id": "Frontier", "type": "object", "additionalProperties": false, "required": ["v", "kind", "peaks"],
  "properties": { "v": { "const": 2 }, "kind": { "const": "frontier" }, "peaks": { "type": "array", "minItems": 2, "maxItems": 16, "items": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" } } } }
```

Fragment conventions: the fragments in this document are assembled in `protocol-v2.schema.json` (`$id` `https://manifest.page/schemas/v2/protocol.schema.json`, JSON Schema 2020-12). That file also names the authority chain (`AuthorityChain`) and the consistency proof (`ConsistencyProof`). `packages/protocol/test/v2/json-schema.test.ts` validates every vector against it and keeps its array bounds equal to the package's. `$ref` values naming `https://manifest.page/schemas/v1/protocol.schema.json` point at `spec/schemas/protocol.schema.json` (its `$id`), whose definitions are `Hash`, `Timestamp`, `Branding`, `Publisher`, `Publication`, `Edition`, `Document`, `Asset`, `Source` and `AuthorityCertificate`. Local `#/$defs/...` names are the version 2 definitions in this document. `WebAuthnProof2` is version 1's `WebAuthnProof` with `purpose` widened to `["authority", "key-accept", "snapshot", "head"]`. Version 1's own definition admits only the first three, so a head proof cannot reuse it. In version 2 input, `head` is the only purpose an `authorization` accepts.

Pages carry no position. A sidecar's pages are the last k pages of the head's tree, so the head's size and k fix every page's range.

## 4. Lineage

**MP2-020.** The tree position governs lineage. A version 2 head asserts that its leaves are the publication's editions 1..size in order. There are no branches inside one head. Two signed heads that disagree are a fork (section 7).

**MP2-021.** A verifier takes a leaf's index from its EditionRecord: index = `sequence` - 1. It MUST verify the inclusion path with RFC 9162 section 2.1.3.2 against the head's `root` and `size`, and require exact consumption of at most 16 siblings. `size` MUST come from the signed head and never from the proof: an inclusion path for a leaf inside a complete left subtree also verifies against a larger size claim (vector `inclusion.json`). An entry whose index is not below `size` is INVALID_PROOF before the path is read. A head of size 0 parses (its schema allows it), but no link under it can be valid: an edition link's entry is outside it, and a publication link's sidecar has at least one page, which a size-0 tree does not have (MP2-084 step 1). Both are INVALID_PROOF.

**MP2-022.** Every leaf's EditionRecord MUST carry the head's `publisherId` and `publicationId`. A link's entry that does not is SCHEMA_INVALID (step 7). A page entry cannot fail this rule, since its rebuilt record takes both from the head (MP2-084).

**MP2-023.** `previous` is kept for record compatibility, and version 2 pins it. For leaf 0 it MUST be null. Version 1's Edition schema already requires null at sequence 1, so a violation is SCHEMA_INVALID at step 3, before this rule is reached. For leaf i > 0 it MUST equal the record hash of leaf i-1. A verifier checks it whenever leaf i-1 is known: always inside a page (MP2-016), and in a link when the index is odd, because the first sibling is then H(0x00 ‖ leaf i-1). A mismatch is INVALID_PROOF for the head, since the publisher signed a tree that contradicts its own records. For an even index a one-edition link cannot check `previous`. The page shows nothing about continuity beyond "edition i of n", which the signed tree already establishes.

**MP2-024.** There is no unpublishing. A log only grows. A head with a smaller size, or with different leaves at positions an older head had, is a rollback or a fork, never a removal. Nothing can remove an edition from the signed history, and old links keep opening.

**MP2-025.** A publication holds at most 65,536 editions, which is version 1's leaf limit and keeps inclusion paths within 16 siblings.

## 5. Authority

**MP2-030.** Version 1 section 4 applies unchanged: the records, the certificate rules, enrollment, transitions, at most 33 certificates and at most 8 active keys. A head's signing key MUST be active in the AuthorityRecord whose hash is `head.authorityHash`. The carried chain MUST run contiguously from epoch 0 to that record.

**MP2-031.** `head.publisherHash` MUST be the record hash of the carried PublisherRecord. `publisherId` is recomputed from its founding key. The epoch-0 AuthorityRecord MUST name the same publisherHash.

**MP2-032.** `head.publicationHash` MUST name a PublicationRecord2 with the head's publisherId and publicationId, and publicationId MUST be recomputed from publisherId and seed. Recomputing it is what binds the publication to its publisher.

**MP2-033.** A key transition binds through the next head. One head signed by a key of epoch e re-authorizes the whole log. Older editions are not re-signed one by one, because they are authenticated by their leaf under the newest head. A newer head's chain MUST extend the older head's chain (prefix rule, `packages/rss/src/head.ts:210`), or the pair is an authority fork (BRANCH_CONFLICT).

## 6. The link

### 6.1 Shape

**MP2-040. Revised by MP2-123**: a Link also carries `authorHead`, `authorIndex`, `authorPath`, and its `authorization` signs the author head. As first written: a Link carries one edition, its proof, and the records needed to show it, and optionally a sidecar (section 18). Records carry no per-record proofs. Each one is authenticated by a hash reference from the signed head or from the authenticated edition.

```json
{
  "$id": "Link",
  "type": "object",
  "additionalProperties": false,
  "required": ["v", "kind", "head", "authorization", "authorityChain", "records", "path", "sidecar"],
  "properties": {
    "v": { "const": 2 },
    "kind": { "const": "link" },
    "head": { "$ref": "#/$defs/Head" },
    "authorization": { "$ref": "#/$defs/WebAuthnProof2" },
    "authorityChain": { "type": "array", "minItems": 1, "maxItems": 33, "items": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/AuthorityCertificate" } },
    "records": { "type": "array", "minItems": 0, "maxItems": 9, "description": "Sorted by raw record-hash bytes, no duplicates", "items": { "oneOf": [
      { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Publisher" }, { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Publication" }, { "$ref": "#/$defs/PublicationRecord2" },
      { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Edition" }, { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Document" },
      { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Asset" }, { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Source" } ] } },
    "path": { "type": "array", "maxItems": 16, "items": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" } },
    "sidecar": { "oneOf": [ { "type": "null" }, { "$ref": "#/$defs/Sidecar" } ] }
  }
}
```

`records` has no lower bound in the schema. A valid link has 4 to 9 records, but a link missing one of them fails where its absence is found: the publisher at step 4, the head's PublicationRecord2 at step 6, the document, the entry's own PublicationRecord or an asset at step 7, each as MISSING_CONTENT. Vector: `link.json`, "document missing".

**MP2-041.** `records` MUST contain exactly one EditionRecord, the entry. Zero or several are SCHEMA_INVALID (step 7). `path` is its inclusion path (MP2-021).

**MP2-042.** Every record in `records` MUST be named by one of the following: `head.publisherHash`, `head.publicationHash`, the entry's own record hash, or the entry's `publicationHash`, `documentHash`, `assetHashes` and `sourceHash`. Anything else is SCHEMA_INVALID, as version 1 already rejects extra hidden assets. The document MUST be present. The entry's own PublicationRecord (version 1 or 2) MUST be present. It styles the edition body, so a later branding change leaves earlier editions as they were published (version 1 section 3.2). The masthead and the publication's current title come from the head's PublicationRecord2. When the two hashes are equal, one record serves both. Assets and source follow version 1 (section 3.5 and MP-PRO-081). The used-asset set of the HTML MUST equal `assetHashes` exactly (version 1 section 3.5, Codex review C1 residual); a mismatch is CONTENT_POLICY_VIOLATION at step 9.

Each record MUST also fill the role it is named in: a hash named as a document must hold a DocumentRecord, and so on. A hash named in two different roles, or a record of the wrong kind for its role, is SCHEMA_INVALID. When the entry's own PublicationRecord is not the head's, its `publicationId` MUST derive from its `publisherId` and `seed` (INVALID_HASH), and it MUST carry the head's publisher and publication IDs (SCHEMA_INVALID). A source is optional: when `sourceHash` is set and the SourceRecord is absent, the edition opens without its source.

**MP2-043.** A link's records are not fetched and need no store. A link opens with the network off.

**MP2-044. Withdrawn**, replaced by the sidecar (section 18). `recent` was the last page and its left siblings. Those siblings are exactly the peaks of the tree before the last page, so `recent` is the one-page sidecar, and the link has one field for both.

**MP2-045.** Transport. A link URL is `https://manifest.page/read#v=2&p=` followed by unpadded Base64url of the pack (section 21) of a Link or a PublicationLink (MP2-082). **Amended by section 21**: the pack replaced one gzip member of the canonical JSON before anything was deployed. The payload's `kind` says which; there is one decoder. The fragment has exactly the parameters `v` and `p`, each once, in that order. The URL is read in this order:

1. More than 32,768 characters: SIZE_LIMIT. Anything but printable ASCII, or another origin or path than the reader's `/read#`: INVALID_TRANSPORT.
2. Every parameter, split on `&`, MUST be `name=value` with a lower-case name and a non-empty value of Base64url characters. A parameter of any other form (empty, percent-encoded, upper case) is INVALID_TRANSPORT, before any parameter is interpreted. So `v=3&p=` is INVALID_TRANSPORT, not UNSUPPORTED_VERSION.
3. When the first parameter is `v`, its value MUST be a decimal version number without a leading zero (`v=02` and `v=two` are INVALID_TRANSPORT). A number other than 2 is UNSUPPORTED_VERSION, decided before the parameter set is checked (MP2-001), so `v=3&q=1` is UNSUPPORTED_VERSION. With `v=2`, the parameters MUST be exactly `v` then `p` (INVALID_TRANSPORT).
4. When the first parameter is not `v`: `p` once, `e` at most once and nothing else is a version 1 link, UNSUPPORTED_VERSION with MP2-002's message. Any other set is INVALID_TRANSPORT.
5. A payload of more than 32,000 characters is SIZE_LIMIT. A payload that is not canonical Base64url (MP-PRO-012: padding, the standard alphabet, a length of 1 mod 4, or a nonzero unused bit) is INVALID_TRANSPORT. More than 24,000 decoded bytes is SIZE_LIMIT.

**Superseded by section 21.1 and 21.7** (kept as the record of the earlier form): the gzip member is version 1's profile, unchanged: MP-PRO-050's single member, no trailing data, bounded streaming inflate, strict UTF-8, decompressed bytes equal to their canonical serialization, and a gzip header of at most 1,024 bytes. Optional header fields (FEXTRA, FNAME, FCOMMENT, FHCRC) are accepted within the 1,024 bytes, a header CRC MUST match, and any mtime or OS byte is accepted. A reserved flag, a method other than deflate, a second member, trailing bytes, truncation, or a CRC-32 or ISIZE trailer that does not match is INVALID_GZIP. A header past 1,024 bytes is SIZE_LIMIT. A file over 2 MiB compressed is SIZE_LIMIT before its header is read. Leading or trailing whitespace is not stripped (the corpus's `valid.url.txt` ends in LF and must be trimmed by the test, not the decoder). A `.manifest` file carries the same gzip bytes. Hash identity never depends on compression (MP-PRO-014). Tools may also pass the uncompressed canonical JSON, which is bounded at 1 MiB. Decoded bounds: a URL payload inflates to at most 1 MiB. A file inflates to at most 8 MiB (owner question Q7; the coordinator chose this bound pending the owner). The protocol package does not implement the 8 MiB yet and still stops a file at 1 MiB (`policy.json`, `pending`). Vectors: `transport.json`.

**MP2-046. Withdrawn** (owner direction: no publication address that resolves through a server). Publication address, for hosted publications only. `https://manifest.page/read#v=2&h=<publicationId>` opens the newest edition, and `&n=<sequence>` opens one edition. The reader fetches the stored head for that ID (section 7.2), MUST check that `head.publicationId` equals `h` and that MP2-032 holds, and then walks. Without a previously held head, a reader cannot tell a withheld or older stored head from the newest one. The page says "the newest edition this site has", never "the newest edition".

### 6.2 What a page shows

The page has the masthead from the head's PublicationRecord2, the edition, "Edition i of n" (signed: the leaf index and the head's size), and the one-line signature statement. Everything else comes from the sidecar and from other links the reader opened this session (section 18.6). The page makes no request for publication data, so MP-PRO-006 holds without exception. The page MUST NOT offer any edition as openable unless its records are held. "This edition is not in this link" never appears, because the page never offers what it cannot open. **Withdrawn**: the hosted page of the earlier draft.

### 6.3 Link size

From `results.md`. "Extra" means bytes besides the edition's EditionRecord and DocumentRecord.

| Editions | Extra, uncompressed | URL characters | With the last page as sidecar |
| --- | --- | --- | --- |
| 1 | 3,147 B | 3,469 | 3,515 |
| 10 | 3,241-3,333 B | 3,453-3,669 | 4,281-4,503 |
| 200 | 3,382-3,520 B | 3,627-3,868 | 4,356-4,775 |
| 2,000 | 3,568-3,660 B | 3,847-4,015 | 5,255-5,715 |
| v1 at 200 | 36,264 B | 21,155 | |
| v1 at 2,000 | 308,534 B | 154,441 (does not fit) | |

The extra is the head (about 1.1 KB), the authority chain (about 1.1 KB per certificate), the publisher and publication records (about 0.9 KB), and 43 bytes per path hash. It grows by one hash per doubling of the history. Rasters do not compress, so one 16 KB raster still fits under the 24,000-byte compressed limit and two do not. As in version 1, such an edition goes to the file export (MP-PRO section 7).

## 7. Extension

### 7.1 Extension rule

**MP2-060.** For two verified SignedHeads A (held) and B (candidate) of the same publicationId, the outcome is one of the following, decided in this order:

1. Different `publisherId`: `conflict`. A publicationId derives from its publisher, so this is a forgery attempt or a mistake. Between two verified links the rule is unreachable, because MP2-032 recomputes each publicationId from its publisherId. It stays as a guard for heads compared outside a link.
2. B's authority chain does not extend A's (MP2-033): `conflict`.
3. `B.revision < A.revision`: `older`. B does not replace A. Its entries join A's index only if rule 7, run with B and A swapped, gives `extends` (MP2-087).
4. `B.revision = A.revision`: `same` if the head hashes are equal, otherwise `conflict`.
5. `B.size < A.size`: `conflict`.
6. B's PublicationRecord2 revision is lower than A's: `conflict`. Equal revisions with different hashes: `conflict`.
7. Prefix check from what B's link carries (MP2-087): recompute MTH of the first A.size leaves from the subtree hashes verified under B's root. Equal to A.root means `extends`, which is what an RFC 9162 consistency proof establishes. Computable and different means `conflict`: two signed heads disagree about the log. Not computable from what B carries means `unverified`. There is no `invalid` outcome any more: everything used was verified under B's signed root before rule 7 runs.

Heads of different publicationIds are not compared. The package reports them as `unrelated`, which is not an MP2-060 outcome.

**MP2-061.** Outcomes map to the existing taxonomy. `conflict` is BRANCH_CONFLICT, an inspection diagnostic. The reader keeps showing the edition it holds and says that another version of the publication was signed. `unverified` is CONTINUITY_UNVERIFIED, a diagnostic that never stops the edition being read. The page shows the newer edition with "Not checked against the earlier edition you opened". `older` and `same` are not errors. The pair of conflicting SignedHeads is portable evidence of a fork. Two browsers publishing under one passkey without syncing produce one, as version 1's comment says (`packages/rss/src/head.ts:19-22`).

**MP2-062.** No link carries a consistency proof; MP2-087's prefix check replaces it. The RFC 9162 form stays defined for files and tools that compare two heads. A consistency proof is a JSON array of at most 32 digests. Its generation and verification follow RFC 9162 sections 2.1.4.1 and 2.1.4.2 exactly. A size-0 head is extended by any head with an empty proof.

Checking a proof between an older (m, root) and a newer (n, root) gives one of five tree-level outcomes (`checkConsistency`, vector `consistency.json`). `same`: m = n, the proof is empty and the roots are equal. `extends`: the proof reaches both roots. `older`: m > n, decided by size alone; the head-level comparison applies its own rules 3 and 5 first. `conflict`: m = n with different roots, or a proof that reaches the newer root while its first m leaves hash to another root than the older one. `invalid`: a malformed proof, or one that does not reach the newer root. When m is a power of two, RFC 9162's proof omits the older root and verification starts from the held root itself, so the older root is always reached. A fork's proof then fails to reach the newer root, and it shows as `invalid`, not `conflict`.

### 7.2 Hosted store (withdrawn)

**Withdrawn** by the owner's direction of 2026-11-22: no database, no key-value store, no record endpoint. MP2-050 to MP2-056 and section 7.3 are kept only as the record of what was measured.

**MP2-050.** The store is the RSS head store of `factory/amendments.md` (2026-11-22), generalized, and it keeps that store's key layout, expiry and rounds (`packages/rss/src/store.ts:1-22`, `packages/rss/src/push.ts:1-7`). One KV namespace holds:

| Key | Value | Check on read |
| --- | --- | --- |
| `head:<publicationId>` | SignedHead, the only mutable key | MP2-070 steps 4-6 |
| `rec:<digest>` | A record or AuthorityCertificate in canonical JSON | Record hash, or body hash for a certificate |
| `page:<digest>` | Page | MP2-016 |
| `node:<digest>` | Node | MP2-017 |
| `frontier:<root>` | Frontier | MP2-018 |

Every key names the shape of its value, so a page and a frontier that share a digest never collide. When the whole tree is a single page, the last page's digest equals the root. The model hit exactly this collision until the shapes got their own prefixes. Records are shared across publications by digest, as today. Every value carries an absolute expiry in KV metadata (the existing `RECORD_TTL`). A push renews any value its walk needs that is close to expiring, by resending the same bytes. Records are never deleted: KV has no transaction to count references, and a record may be shared. The previous head's partial last page and its frontier are different. A partial page's digest belongs to exactly one tree size of one log, and a frontier's key is one head's root, so no other stored head names them. On replacing a head, the Worker MUST delete both (2 KV deletes per publish). Without that, superseded last pages outweigh the live store about 2.5 to 1 (`results.md`, store size: 1.4 MB superseded against 0.58 MB referenced at 200 editions, and 14.9 MB against 5.8 MB at 2,000).

**MP2-051.** Push, in rounds as today. The first round sends the SignedHead, the consistency proof from the stored head (the publisher knows the stored head, or reads it first), and the new items. Those items are the new editions' records, the new last page, a node record for every complete subtree of at least 2P leaves that this publish completed, the new frontier, and on the first push the publisher record, certificates and publication records. The Worker answers with the digests it still lacks, and later rounds send only those. Each round is at most 1 MiB and at most the existing per-push write cap (`PUSH_WRITES`, 400). The Worker MUST:

1. Verify the head (MP2-070 steps 4-6) and its PublicationRecord2.
2. Refuse unless `hosting` is `records` or `records-and-feed`, except for the off transition in MP2-055.
3. Apply MP2-060 against the stored head using the pushed proof. Only `extends` is accepted. An `invalid` proof is refused as INVALID_PROOF.
4. Check every pushed item against its key before writing it.
5. Replace `head` only once the walk from the candidate head is complete. The frontier folds to the root. The last page is named by the head (MP2-044's fold). Every new leaf's EditionRecord sits in a stored or pushed page, and its own PublicationRecord, document and assets are stored or pushed.

A migrated publication with a long history has one signed head and reaches the store in several rounds. Items written before the head is replaced are unreferenced until then and expire if the push is abandoned. Everything the Worker checks is in the request, in stored items it reads by digest, or in the one stored head. It derives nothing it must keep.

**MP2-052.** The setting. `hosting` in the PublicationRecord2 that the current head names is the only switch. `none` means no store. `records` means the records are kept and the publication is walkable. `records-and-feed` adds the RSS feed. A feed requires records, because a feed is built from them, so the enum makes "feed without records" unrepresentable. MP-RSS-001 and MP-RSS-002 carry over to `hosting`: it defaults to `none`, it changes only through an explicit settings change signed into a new head, and nothing else enables it.

**MP2-053.** Walk. A reader verifies the head, reads the frontier (one read when n is not a power of two), and folds it. A page's node is a peak, a node on the right edge (a fold of trailing peaks), or a child named by a Node record, which the reader reads after verifying its parent. The reader checks every value against the digest it was looked up by, before using it.

**MP2-054.** Privacy. With hosting on, the Worker sees the publicationId, which pages, documents and assets a reader fetches (and so which edition is read), the reader's IP address, user agent and timing. It never sees the link fragment. With hosting `none` the reader page makes no request for publication data, so MP-PRO-006 holds.

**MP2-055.** Off. A head whose PublicationRecord2 has `hosting: none` and which `extends` the stored head makes the Worker delete `head:<publicationId>`. From then on, the publication address and the walk find nothing. Its records are referenced by no head and expire within the existing TTL, which is the amendment's "within 400 days after RSS is turned off". An older head with hosting on can never restore the store, because rule 3 of MP2-060 refuses it. This is the `supersedes` rule of `packages/rss/src/head.ts:87-92` kept as it is. Deleting at once would need a reference count KV cannot keep, and more than the 1,000 KV operations one invocation allows for a long publication (owner question Q8).

**MP2-056.** A newer head for an old link. The page derives the store key from `link.head.publicationId`, reads `head`, verifies it, and applies MP2-060. It builds the consistency proof itself from frontier, node and page records (2 to 7 reads at 2,000 editions). The proof is verified against the old root carried in the link, so the server's honesty is never assumed. The reader SHOULD remember the newest verified SignedHead per publication, in IndexedDB on the reader origin (allowed by MP-PRO-082). A later visit can then detect a store serving an older head. This is a verification cache, not the library the owner cut.

### 7.3 Cost per page view (hosted, withdrawn)

| Action | KV reads |
| --- | --- |
| Open a full link (edition embedded), check for a newer head | 1 (head) + 1 (frontier) + 0-7 (extension) |
| Show "More from" (newest 32-50) | 1-2 pages, plus node descents (mean 6 reads in total with the head, worst 11) |
| Open another listed edition | 1 (document) + 0-3 (assets) |
| Cold feed page, 50 items | 57-59 |

Every key except `head` is immutable, so the Worker SHOULD serve those keys through the Cache API keyed by digest, with a long TTL. A warm page view then costs one KV read, for the head.

## 8. Verification order

**MP2-070. Steps 3 to 7 revised by MP2-127** (the author head's bounds, the key history named by epoch 0, the author proof, the head as a leaf). As first written: a verifier of a link or a publication link performs these steps in order. It stops at the first failure and reports that step's code. This fixes the precedence the reviews found unspecified, where TypeScript and `reference.py` gave different codes for 160 of 5,790 multi-defect mutations. Every bound is checked before the work it bounds.

1. Transport, in MP2-045's order: URL ≤ 32,768 characters, the prefix, the form of every parameter, `v` (another version is UNSUPPORTED_VERSION), `v=2` and `p` exactly once and in order, payload ≤ 32,000 characters, Base64url canonical, compressed bytes ≤ 24,000 (URL) or ≤ 2 MiB (file). Codes: INVALID_TRANSPORT, UNSUPPORTED_VERSION, SIZE_LIMIT.
2. Unpack (section 21.1 and 21.7): the format byte, then inflate with an output bound of 1 MiB for a URL and 8 MiB for a file, then the frame and its derivations, then the canonical JSON within the same bound. Codes: UNSUPPORTED_VERSION, INVALID_GZIP, SIZE_LIMIT, INVALID_JSON, INVALID_UTF8.
3. Bounded JSON (depth 32, duplicate members rejected), canonical re-serialization equal to the input, `v` = 2 on the Link and the Head, then the exact schemas. Array bounds from the schemas are checked here, before any hashing: records ≤ 9 (exactly 2 in a publication link), path ≤ 16, chain ≤ 33, approvals ≤ 9, `sidecar.before` ≤ 16, `sidecar.pages` 1-2,048 with 1-32 entries each, `sidecar.content` ≤ 16,384, clientDataJSON ≤ 4,096 B, authenticatorData = 37 B, DER 8-72 B, HTML ≤ 262,144 B, raster ≤ 16,384 B. Codes: INVALID_JSON, UNSUPPORTED_VERSION, SCHEMA_INVALID, SIZE_LIMIT.
   - JSON nested past 32 levels and an HTML document over 262,144 UTF-8 bytes are SIZE_LIMIT. Every other bound in the list, the array bounds included, is a schema bound and fails as SCHEMA_INVALID. The cumulative pixel bound is not checked here (step 8).
   - Within the step, members are checked in the order the schema lists them under `required`, with unknown members before missing ones, arrays in index order, depth first. An object's `kind` is checked before its `v`.
   - A `v` that is another integer is UNSUPPORTED_VERSION, on the Link, the Head, or a record in an edition link's `records` or in `sidecar.content`. In a publication link's `records`, a PublicationRecord whose `v` is not 2 is SCHEMA_INVALID. A version 1 Bundle inside version 2 transport is UNSUPPORTED_VERSION. A draft or any other `kind` is SCHEMA_INVALID. A ManifestRecord or Snapshot among `records` is SCHEMA_INVALID (MP2-003).
   - `assetHashes` MUST be sorted by raw digest bytes, in an EditionRecord and in a PageEntry, as version 1 requires (SCHEMA_INVALID). The sort order of `records` and `sidecar.content` needs record hashes, so it is checked at step 7.
4. Publisher and key fingerprints, then the authority chain (version 1 section 4, MP2-030, MP2-031), in this order: the PublisherRecord that `head.publisherHash` names (MISSING_CONTENT when absent); `head.publisherId` derived from its founding key (INVALID_HASH); the chain's last certificate body hashing to `head.authorityHash` (INVALID_AUTHORITY), checked before any chain signature; the chain from epoch 0 (version 1 section 4); then the head's signing key active in the last epoch (INVALID_AUTHORITY). Codes: MISSING_CONTENT, INVALID_HASH, INVALID_AUTHORITY, INVALID_SIGNATURE, INVALID_PROOF (an approval's assertion flags or purpose), INVALID_JSON (an approval's malformed clientDataJSON), WRONG_ORIGIN.
5. Head hash and its `head` proof (MP2-014, MP-PRO-041). Codes: INVALID_PROOF (wrong purpose or commitment, or the assertion flags), INVALID_JSON (malformed clientDataJSON, section 13), INVALID_SIGNATURE, WRONG_ORIGIN.
6. Head publication record (MP2-032): absent or not version 2 is MISSING_CONTENT; a publisher or publication ID other than the head's, or a publicationId that does not derive from the head's publisherId and the record's seed, is INVALID_HASH. Then the sidecar setting: a sidecar under `sidecar: null` is SCHEMA_INVALID (MP2-081). Codes: MISSING_CONTENT, INVALID_HASH, SCHEMA_INVALID.
7. In this order: `records` sorted by raw record hash without duplicates (SCHEMA_INVALID). For an edition link: the single entry (MP2-041) and MP2-022 (SCHEMA_INVALID); the reference closure and roles (MP2-042, SCHEMA_INVALID); the presence of the document, the entry's own PublicationRecord and its assets (MISSING_CONTENT); the entry's own PublicationRecord when it is not the head's (MP2-042); inclusion (MP2-021); `previous` where checkable (MP2-023). For a publication link: no record other than the two the head names (MP2-082, SCHEMA_INVALID). Then revision continuity among the held PublicationRecords (MP2-012). Then the sidecar: its pages against the root (MP2-084), its content's closure (MP2-085), the carried PublicationRecords (as MP2-042 checks the entry's), and revision continuity again with the carried ones included. Codes: SCHEMA_INVALID, MISSING_CONTENT, INVALID_HASH, INVALID_PROOF.
8. Raster checks over the entry's and every carried edition's assets: signatures, dimensions and cumulative pixels ≤ 12 million, before any decode. Code: INVALID_ASSET. Version 1 reported the pixel total as SIZE_LIMIT at its schema step; version 2 counts it here, over every edition the link can show.
9. Inert HTML validation and the used-asset rule, over the entry's document and every carried document. Code: CONTENT_POLICY_VIOLATION, for the whole link. A valid signature never exempts content (MP-PRO-003). Vector: `link.json`, "valid signature over prohibited HTML".
10. Return the result: signature validity, content-policy validity, edition i of n, the index entries, which of them are openable, and continuity. Render only after success.

The 10-second ceiling of version 1 section 7 applies to steps 1-9, and it MUST include cryptographic waits and the content policy (Codex recovery review C3, still open in v1). Exceeding it, or a cancelled inspection, is PROCESSING_LIMIT, whatever step was running. A failure at steps 1-7 refuses the link with nothing shown or kept. A failure at step 8 or 9 is reported with the verified structure, but the link is still refused as a whole.

## 9. Errors

Version 2 uses version 1's taxonomy (section 9) and adds no code. Fork evidence is BRANCH_CONFLICT. An edition carried in part (a document without one of its assets) is MISSING_CONTENT. The mismatch between this taxonomy and `api.schema.json`'s `Error.code` stays a core mapping (`packages/core/src/boundary.ts`). It is not a wire concern.

## 10. Limits

`policy.json` in this folder holds these values in `spec/policy.json`'s style, with the version 1 limits version 2 inherits and the values still pending the owner. `packages/protocol/test/v2/policy.test.ts` keeps it equal to the package's `LIMITS2` and `LIMITS`.

| Resource | Bound |
| --- | --- |
| Editions per publication (head size) | 65,536 |
| Page size P | 32 (a protocol constant, a power of two) |
| Inclusion path | 16 digests |
| Consistency proof | 32 digests |
| Records in a link | at most 9 (publisher, head publication, edition, the edition's own publication if different, document, up to 3 assets, optional source); no lower bound in the schema, since a missing record is MISSING_CONTENT (MP2-040); exactly 2 in a publication link |
| Sidecar | `before` ≤ 16 peaks; 1-2,048 pages of 1-32 entries; content ≤ 16,384 records (a document and up to 3 assets for each of 4,096 editions); all inside the URL and decoded bounds below |
| URL, compressed URL payload, decoded URL payload | 32,768 chars; 24,000 B; 1 MiB (unchanged) |
| File, compressed and decoded | 2 MiB packed (unchanged); 8 MiB decoded, pending the owner (Q7), implemented (section 21.7) |
| Authority certificates, active keys, approvals | 33; 8; 9 (unchanged) |
| Record limits (HTML, raster, assets per edition, pixels, clientData, credential ID) | unchanged from version 1 section 7 |
| Sidecar setting (MP2-081) | null or 0..65,536. Pending the owner: starts `null`; when a writer turns it on, it starts at 3 |

The withdrawn page path (MP2-044) and frontier (MP2-018) had bounds of 16 digests and 2-16 peaks. Neither is version 2 input.

## 11. Version interaction

**MP2-001.** The version marker is the fragment parameter `v=2`. It is visible before inflating, and every object inside also carries `v: 2`.

**MP2-002.** A version 1 reader given a version 2 link rejects it as INVALID_TRANSPORT, because `v` is an unknown parameter (MP-PRO-050). A version 2 reader given `#p=` with no `v` sees a version 1 link. Recommended handling (owner question Q1): UNSUPPORTED_VERSION with the message "This link uses an older format. Ask the publisher for a new link." Nothing is rendered.

**MP2-003.** Records are versioned per kind (MP2-011, MP2-012). A version 2 verifier accepts `v: 1` records only for the kinds listed in MP2-011, and `v: 1` PublicationRecords only through an EditionRecord's `publicationHash` or a PublicationRecord2's `previous`. ManifestRecord, Snapshot and Bundle are not accepted in version 2 input.

**MP2-004.** DraftShare is untouched. Drafts, their links and their files keep version 1's `spec/schemas/draft.schema.json`. Draft links live at `/draft#d=` with the single parameter `d` (`packages/protocol/src/draft.ts:188, 201`), so they share no path or parameter with `/read#v=2&p=`, `h` or `n`. A draft carries its own assets and names no ManifestRecord, Snapshot or Bundle, so nothing version 2 removes is referenced by a draft. A bundle never decodes as a draft, and a link never does either.

## 12. What stops applying from `spec/`, and where checks need a counterpart

`spec/` cannot change, so these rules stop applying to version 2 input. They keep governing version 1 artifacts.

| `spec/` text | Status in version 2 | Replaced by |
| --- | --- | --- |
| PROTOCOL.md 3.6 ManifestRecord, catalog cursor | Not used | Pages (MP2-016), and the walk |
| PROTOCOL.md 5.1 sorted-leaf tree, per-record proofs | Not used | Log tree (MP2-015), reference closure (MP2-042), sidecar (section 18) |
| PROTOCOL.md 5.2 Snapshot | Not used | Head (MP2-013) |
| PROTOCOL.md 6 Bundle, `p`/`e` transport, sparse export | Not used | Link (MP2-040, MP2-045) |
| PROTOCOL.md 3.5 branches as distinct readable histories | Narrowed | One log per head. A fork is BRANCH_CONFLICT (MP2-060) |
| PROTOCOL.md 3.2 optional `rssEnabled` | Ignored in v2 | `sidecar` (MP2-081); a feed is a snapshot of a link (MP2-089) |
| MP-PRO-004 share selection | Not used | A head always covers the whole log (owner question Q3). What a link reveals of the rest is the sidecar setting (MP2-081) |
| MP-PRO-006 no network lookup | Holds unchanged | No store (owner direction) |
| RSS-EXTENSION.md: "does not opt into a hosted current-head service" | Holds; the 2026-11-22 store amendment is superseded by the owner's direction | MP2-089 |
| AGENTS.md "no ... global latest-state authority" | Holds | Heads travel in links (section 18.6) |
| Everything else in PROTOCOL.md (sections 2, 3.1, 3.3-3.4, 4, 5.3, 7 record limits, 8, 9, 10) | Applies unchanged | |

The checks that consume `spec/` are these.

- `bun run check` runs `shasum -c spec/SHA256SUMS`, then each package's `tsc --noEmit` and `astro check`. No version 2 counterpart is needed. `spec/` is untouched and the new contract lives in `factory/protocol-v2/`.
- `bun run test` runs `tests/unit`, then every package's `bun test`. These tests read `spec/`:

| Test | Reads | Version 2 counterpart |
| --- | --- | --- |
| `packages/protocol/test/conformance.test.ts`, `inspect.test.ts`, `codec.test.ts` | `spec/conformance/fixtures/*.bundle.json`, `valid.manifest`, `valid.url.txt`, `vectors.json` `validBundle`, `invalidBundles`, `sparseBundle`, `signedUnsafeHtml` | `vectors/link.json` (valid, invalid and unsafe content), `vectors/transport.json` (the fragment, Base64url, the gzip profile, the decoded bounds) and `vectors/client-data.json`, reproduced by `test/v2/link.test.ts` and `test/v2/wire.test.ts` |
| `packages/protocol/test/merkle.test.ts` | `vectors.json` `merkle` | The v1 vectors still hold, since the hashing is the same. **Add** `vectors/trees.json`, `inclusion.json`, `consistency.json` |
| `vectors.json` `canonicalJson`, `identifiers`, `assertion`, DER, authority cases | | Still apply unchanged (MP2-011). `vectors/records.json` adds Head, Page, Node, Frontier and PublicationRecord2 |
| `packages/protocol/test/schema.test.ts` "match spec/policy.json" | `spec/policy.json` limits | `factory/protocol-v2/policy.json`, checked by `test/v2/policy.test.ts` against `LIMITS2`, `LIMITS` and `spec/policy.json` |
| `packages/adapters-browser/test/schema-parity.test.ts` | `spec/schemas/protocol.schema.json`, `local-data.schema.json` | `factory/protocol-v2/protocol-v2.schema.json` (built from the fragments above), checked by `packages/protocol/test/v2/json-schema.test.ts`. **Still needed**: a local-data version 2 schema (heads instead of snapshots) |
| `packages/reader/test/support/dom.ts` | `spec/conformance/fixtures` | **Needed**: the reader's fixtures move to `vectors/link.json` |
| `packages/core/test/schema.ts`, `packages/cli`, `apps/web` docs | `spec/operations.json`, `api.schema.json` | `bundle.*` operations become `link.*` and `head.*`. These are declared deviations until a version 2 API schema exists |
| `spec/conformance/reference.py` | | **Needed**: an independent version 2 implementation reproducing `vectors/` (section 11 of PROTOCOL.md requires one) |

## 13. Ride-along fixes

Only one wire break is planned, so every protocol wart found by the reviews (`factory/reviews/`, `factory/audit/notes-*.md`) and the workers is listed here, in or out.

| Finding | Decision | Why |
| --- | --- | --- |
| Whole catalog in every link; tree rebuilt per snapshot; no consistency proofs; server keeps a leaf list (feed and Studio workers) | **In** (the purpose of version 2) | Sections 3-7 |
| `rssEnabled` optional, absence meaning off | **In** | A required `sidecar` setting, `null` meaning off (MP2-081) |
| No version marker visible before inflating | **In** | `v=2` (MP2-001) |
| Proof purposes are shared between snapshot and head | **In** | New purpose `head` (MP2-014) |
| Error precedence unspecified; TypeScript and the reference disagree on 160 of 5,790 mutations (Codex protocol review) | **In** | MP2-070 fixes the order and the vectors carry codes |
| Size bounds checked after cryptography (Codex C6, partly open) | **In** | MP2-070 step 3 lists every bound before hashing |
| Deadline not covering cryptographic waits (Codex C3) | **In** | MP2-070 last paragraph |
| Used-asset set must equal `assetHashes` (Codex C1 residual) | **In**, restated | MP2-042 |
| Real calendar dates, and the leap second (`reference.py` leniency, Claude review) | **In**, text only | MP2-010 |
| Numbers and BOM inside clientDataJSON (amendment wording wrong per Claude F8: the reference accepts `-0`, TypeScript rejects it; TypeScript accepts a BOM, the reference rejects it) | **In**, text only | Version 2 states that clientDataJSON parses with the protocol number rule, so `-0` is rejected and a BOM is rejected. TypeScript changes for the BOM, and the reference is corrected for `-0`. Whitespace and member order stay the browser's: client data is not canonical. Vectors: `vectors/client-data.json` |
| Gzip profile differs from plain zlib | **In**, text only | MP2-045 pins version 1's profile |
| `valid.url.txt` ends in LF | **In**, fixture rule | MP2-045: no whitespace stripping |
| Authority-certificate approvals outside the certificate hash | **Out** | Approvals are evidence over the body. Swapping one valid approval set for another cannot change what was authorized, and an invalid set fails verification. Pinning approvals would mean hashing them into `AuthorityRecord.previous`, which re-signs every historical epoch, and retired keys cannot do that, so existing publishers could not migrate. A store treats any certificate whose body matches the key and whose approvals verify as the same item |
| EditionRecord `previous` redundant with the tree | **Out** (kept and pinned) | Keeping the shape keeps every existing edition hash, so migration needs no rewrite (MP2-023) |
| PublisherRecord redundant with the epoch-0 authority | **Out** | About 350 B per link. Dropping it changes the authority rules for no product gain |
| WebAuthn profile carries `commitmentHash` and `keyId`, which can be recomputed | **Out** | About 90 B per proof, against a new profile and a second verifier |
| User handle layout (amendment, not 32 random bytes) | **Out** | Local and WebAuthn only. It never appears in a link or a head |
| Heading-id fixture `zine-title` | **Out** | Compiler fixture, not wire |
| API `Error.code` vs section 9 codes; invented recovery identifiers; blocked-preparation shape; pagination default; nullable `draft.create` publicationId | **Out** | API schema, not protocol wire. Fix with the API version 2 schema in the core step of section 15 |
| DraftShare format | **Out** | Untouched (MP2-004) |

## 14. Migration

- **Drafts survive untouched.** They are local records and DraftShare links with their own schema (MP2-004).
- **A version 1 publication continues; it does not start again.** Studio follows `previous` back from the publication's selected head edition to sequence 1, using its local store, which holds every published record. It requires a contiguous chain 1..n, which local data satisfies. It writes a PublicationRecord2 (`revision` + 1, `previous` = the v1 record's hash) with `sidecar: null`. `rssEnabled: true` does not carry over as consent to a sidecar: a feed of every edition is not the same disclosure as titles in every link, so the writer turns the sidecar on explicitly. Studio then signs one head over the existing edition hashes, which takes one passkey prompt. That head is revision 1 of the version 2 log; the head's revision counts heads, not PublicationRecord revisions. Edition hashes do not change, so documents, assets and authority keep their identities. Editions on a side branch (two editions claiming one predecessor) are not leaves. Studio lists them as "not in this publication's history" and keeps them locally.
- **Version 1 links.** Production has never been deployed (`factory/trail.md`, Release: pending), so version 1 links exist only on the owner's tailnet preview. Recommendation Q1: the reader shows MP2-002's message and keeps no version 1 path. Studio shows a version 1 snapshot's link as replaced, with the new link beside it.
- **Feed store.** Removed with the version 1 code (owner direction). It never reached production.
- **Backups.** The local-data schema gains signed heads, one per publication revision. Pages, nodes and frontiers are not stored locally, because Studio derives them from its editions. Version 1 backups stay importable. Records are checked by hash and migrated as above on the next publish. Version 1 snapshots are kept as inert local history and are never shared again.

## 15. Implementation plan

Each step ends with a check that must pass before the next starts. Protocol, signing, the reader's untrusted rendering and the sidecar's merge need an independent Codex review (AGENTS.md). Updated for the owner's direction and section 18: the store steps are gone, and the sidecar is built with the link, not after it.

1. **`protocol`** (built, `packages/protocol/src/v2/`): `tree.ts` (MP2-015, MP2-016, peaks, the subtree computation of MP2-084 and the prefix check of MP2-087), `head.ts` (Head, signing input), `compare.ts` (MP2-060 outcomes and MP2-087's merge), `schema.ts`, `sidecar.ts` and `inspect.ts` (Link and PublicationLink shapes, closure, the sidecar's page and content rules, `inspectLink` with MP2-070's order), `codec.ts`, `build.ts`, `migrate.ts`, `version.ts` and `limits.ts`. Leave version 1 code in place. *Check:* tests that read `factory/protocol-v2/vectors/*.json` reproduce every vector and every expected code, `sidecar.json` included (valid, invalid, truncated, and the four merges). The existing protocol tests still pass. Codex conformance review of the package.
2. **Independent reference**: a second implementation built from this document alone. *Check:* it reproduces `vectors/` byte for byte.
3. **`adapters-browser`**: IndexedDB version bump that stores SignedHeads per publication (Studio) and the reader's remembered head per publication (MP2-088), plus the local-data version 2 schema. *Check:* schema parity against the version 2 schema. A version 1 database opens, upgrades and keeps every draft and record.
4. **`core`**: `edition.prepare` freezes the edition and builds the next head. `edition.publish` commits the head instead of a snapshot. `bundle.export` becomes `link.export` with the sidecar choice (MP2-083: edition only, with the index, with the index and earlier content) and `publication.link` for the publication link. Add `publication.migrate` (section 14) and the `sidecar` setting with MP-RSS-002's revision checks. *Check:* core tests, including migration of a 3-edition version 1 project, the MP2-083 fit order at the sizes of section 18.7, and a link that falls back to a truncated sidecar.
5. **`reader`**: open version 2 links and publication links (MP2-070), show "Edition i of n", the index (MP2-086), the session merge and the remembered head (MP2-087, MP2-088), and refuse version 1 per MP2-002. Drop catalog and cursor code. *Check:* reader tests over `vectors/link.json` and `vectors/sidecar.json`, the unsafe-content vector refused, a person opening an older and a newer link of one publication in one tab, and the 320/390/768/1280 layout checks in Chromium and Ladybird.
6. **`rss`**: a feed built from one link or file, as a snapshot (MP2-089). Remove the KV head store. *Check:* rss tests over a publication link vector.
7. **Studio call sites** (`apps/web/src/studio/shelf.ts` and the publish flow): share the version 2 link with the sidecar choice, "Copy link" for the publication (MP2-082), the sidecar setting, the whole-publication file, and the migration prompt. *Check:* `bun run test:e2e` journeys, and a person going through `factory/testing-a-publication.md`.
8. **`cli`**: sign heads with its software credential, still reported as unverified (amendment 2026-11-22). *Check:* cli tests.
9. **`print-browser`**: takes the verified edition from `inspectLink` instead of a VerifiedBundle. *Check:* print tests and the print e2e.
10. **Delete version 1**: Snapshot, Bundle, ManifestRecord, sorted-leaf assembly, sparse export, the feed store and `walk.ts`, and the protocol tests over `spec/conformance` bundles (record-level vector tests stay). *Check:* `bun run check`, `bun run test`, `bun run test:e2e` on the integrated revision.

## 16. Cloudflare limits (withdrawn)

**Withdrawn** with the store. No version 2 path reads or writes KV. A link opens in the reader's browser, so no Worker CPU limit applies to it. The figures below are kept only as the record of what was measured for the hosted design.

From Cloudflare's documentation, fetched 2026-11-21 (`developers.cloudflare.com/workers/platform/limits/`, `/kv/platform/limits/`, `/kv/platform/pricing/`):

- CPU time per HTTP request: Free "10 ms". Paid "5 min (default: 30 seconds)".
- Subrequests: Free 50 per request, Paid 10,000. Memory: 128 MB per isolate.
- KV Free: "100,000 reads per day", "1,000 writes per day" to different keys, 1 write per second to the same key, 1,000 operations per invocation. Paid: unlimited reads and writes, with the same per-key and per-invocation limits.
- "Bulk read operations are billed by the amount of keys read in a bulk read operation". A bulk get of 50 documents costs 50 reads.

- Subrequests: "A subrequest is any request a Worker makes using the Fetch API or to Cloudflare services like R2, KV, or D1". The limits are "Subrequests per invocation | 50 | 10,000", with "Subrequests to internal services | 1,000" on Free. The page does not say which limit KV falls under. A bulk request "counts for 1 request to an external service". So the walk MUST fetch documents with one bulk get per page of keys (up to 100 keys), which puts a cold feed page at about 8 subrequests under either reading, rather than 57-59. Billing stays per key.

Feed CPU, measured as Bun wall clock on this Mac. It is not Workers CPU time, so the Free plan verdict below is inferred. The version 2 figures are a **lower bound**. The model's build verifies signatures, pages, document hashes and the content policy, but skips schema parsing, the canonical re-serialization check, excerpt extraction and XML serialization, which the v1 figure includes.

| Feed page, 50 items | v1 (`measure.ts`) | v2, publication-address links | v2, full links |
| --- | --- | --- | --- |
| 50 editions | 42.2 ms | 8.7 ms | 15.9 ms |
| 200 editions | 69 ms | 8.8-9.1 ms | 17.3-17.5 ms |
| 2,000 editions | does not fit a link | 9.1-10.3 ms | 17.8-17.9 ms |

The v2 time is almost all HTML validation of 50 bodies (7.3-8.3 ms). Signatures take 0.3 ms and pages 1-1.6 ms. An index page without excerpts costs about 2 ms and 6 to 9 reads.

- **As built today**, a cold feed page takes 42-69 ms, four to seven times the Free plan's 10 ms. Feeds cannot run reliably on the Free plan (inferred).
- **Under version 2**, a cold feed page with publication-address links is at least 9-10 ms, at or past the Free limit. It needs Paid. A cold index ("More from") page measures about 2 ms before parsing. That probably fits Free, but it is unproven until measured in `wrangler dev` with the full pipeline.
- **KV on Free**: a cold feed page uses 57-59 of the 100,000 daily reads. A publish writes 5 keys and deletes 2, so about 200 publishes a day site-wide against 1,000 writes and 1,000 deletes. A hosted publication stores about 2.9 KB per edition (0.58 MB at 200, 5.8 MB at 2,000). Turning hosting on for a 200-edition publication writes about 420 keys, close to half the daily write allowance.
- **Recommendation**: hosting or feeds at any scale need the Paid plan, mainly for writes. Reads and CPU follow once feeds have real traffic.

## 17. Owner questions

Each has a recommendation. Everything else in this document follows from the pass condition and the owner's direction. Q2, Q6 and Q8 are withdrawn with the store.

- **Q1. Should version 2 keep opening version 1 links?** Recommendation: no. Production never shipped, so the links exist only on the preview. Keeping them means keeping the whole v1 bundle verifier alive beside v2.
- **Q2. Withdrawn** (hosting per publication).
- **Q3. Share selection is gone.** A head covers the whole publication (MP-PRO-004 no longer applies). With the sidecar off, a link reveals only the head's size and its own edition. With it on, every link reveals the titles and dates of the editions before it, up to what fits. Recommendation: accept, because an edition the writer does not want listed should stay a draft.
- **Q4. `featuredEdition`, the publisher-selected head, presentation order, and the cross-publication catalog are gone.** The newest edition is the head, and order is sequence. Recommendation: accept for this release. A publisher profile listing publications can later be its own signed record, outside this log.
- **Q5. Replaced by Q9 and Q10.** (`recent` is now the one-page sidecar.)
- **Q6. Withdrawn** (feeds on the Free plan).
- **Q7. A whole publication as a file.** Section 18.9: under the 1 MiB decoded bound a file holds every edition's content up to 479 editions of 250 words, or 224 of 600 words (measured, each file verified with every edition openable), and the index alone up to about 4,400 editions (extrapolated from 476 KB at 2,000). The compressed bound (2 MiB) is not what binds. Recommendation: raise the decoded bound for `.manifest` files only to 8 MiB and keep 2 MiB compressed. The compressed bound then binds, at about 3,200 editions of 250 words or 1,480 of 600 words with all content (extrapolated from the 2,000-edition measurement: 643 and 1,410 compressed bytes per edition). Past that a file falls back exactly as a link does (MP2-083). This is a deviation from MP-PRO section 7, so it needs the owner's word. Links keep 1 MiB. Chosen by the coordinator pending the owner, and recorded in `policy.json`; implemented with the pack (section 21.7). With the pack, a whole publication file holds every body up to 2,806 editions of 250 words and 1,318 of 600, bound by the 2 MiB packed size (section 21.9).
- **Q8. Withdrawn** (stored records expire).
- **Q9. Does the signed setting bind what a reader shows, or only Studio's default?** Anyone holding pages (from a file, or from a link with the index) can build a link that carries them. Recommendation: it binds. A reader refuses a sidecar under `sidecar: null` (MP2-081), so "my links do not list my earlier editions" holds on manifest.page whatever tool built the link. It cannot stop someone sharing a file they were given, and the setting's help text should say so.
- **Q10. The default, and the amount of earlier content when the writer turns it on.** Recommendation: off by default (`null`), because the owner said opt in and because the index discloses every earlier title to whoever holds any later link. When turned on, start at 3 earlier editions: the measured link holds the whole index and 3 bodies up to 337 editions of 250 words (266 of 600), 383 (289) with the pack (section 21.9), and falls back cleanly past that. 0 (titles only) is the cautious alternative. Chosen by the coordinator pending the owner, with Q9's recommendation (a reader refuses a sidecar on a publication set to off), and recorded in `policy.json`.
- **Q11. A truncated index says how many earlier editions exist but cannot list them.** At 2,000 editions an edition link lists the newest 336-368 (section 18.9), 368-432 with the pack (section 21.9). Recommendation: accept; the full list is the file (Q7).

## Owner direction after the design (2026-11-22)

This section overrides the hosting and store sections above. The implementation follows it.

The owner considered a contract as the store, then decided against it and restated the principle: "This breaks the 'ephemeral' structure. The whole idea is that a publication becomes its own merkle tree without a db or blockchain, with a pointer in the top level hash that lets the whole chain be rebuilt in any direction." And: "So, no blockchains, no db, but we can likely take some learnings."

**Decided**

- No blockchain. No contract, no witness.
- No database. No key-value store of heads or records, no hosting setting, no publication address that resolves through a server, no record endpoint. The `hosting` field is not added to PublicationRecord. The `FEED_HEADS` store built for version 1 feeds is removed with the version 1 code.
- No IPFS.
- A publication is its own tree. Every link is self-contained: the edition, the signed head, the key history, and the inclusion proof. Anything a reader holds can be checked against anything else they hold and put in order, starting from any piece.

**What we keep from the contract and Farcaster studies, as rules inside the tree**

- The head is the single pointer: root, size, revision, signed by the publisher's key. Nothing else names "the latest".
- Size and revision only move forward. A reader refuses a head that goes backward relative to one it has verified.
- A reader remembers, on its own device, the newest head it has verified for each publication, and uses it to notice an older or forked head arriving later. This is local memory, not a database of content.
- Two heads of the same publication can always be compared: one extends the other (provable with the records in hand), or they fork, and a fork is evidence a reader can show.
- Any link may carry a newer head than the one a reader has. Opening it moves that reader forward. Heads travel with links; there is no place to ask.
- Editions keep their `previous` reference, so a run of editions can be joined in either direction from whichever one a reader starts with.
- History is the tree itself, as the event log is the history for those contracts.

**Consequences to build for**

- A link opens and proves its own edition, and shows its place: "Edition 3 of 12".
- A link can carry more than one edition, up to the link limit, and a file can carry a whole publication. The publisher chooses: this edition, the newest few, or all in a file.
- The index lists what the reader holds, joined across every link and file of that publication they have opened in this session. It offers nothing it cannot open.
- A feed is built from what a link or file carries. A feed address is a snapshot, and a publisher who wants an updating feed hosts the exported file themselves.

## 18. The sidecar: the publication's history inside its links

> **Withdrawn, 2026-11-22.** The owner cut the index and the link to the publication's list of entries ("since the store is gone, i think we need to cut the remainder of the pagination / link to the publication list, unless we can figure out how to get that hash to safely travel alongside"). A link is one entry. The current format has no sidecar, no tree pages, no publication link, no truncated index, no whole-publication file and no `sidecar` setting on the publication record; a link that carries a `sidecar` member, or the kind `publication-link`, is refused as malformed (SCHEMA_INVALID). The text below stays as the record of what was designed and measured, and describes nothing the protocol package implements. Rules MP2-080 to MP2-087 for the sidecar and the publication link no longer apply; MP2-060 and MP2-087's head comparison from a link's inclusion path does. `factory/amendments.md` has the row.

Added 2026-11-21 at the owner's request. It builds on the owner's direction above and changes no record shape, hash or signature.

### 18.1 What the owner asked, in this tree's terms

| Owner | Meaning here |
| --- | --- |
| "how Mirror handled this on arweave with a digest" | Each Mirror version was found from its own digest through a query service, and Mirror's database built the publication's list (`factory/research/mirror.md`). Here the one digest is the head's `root`, and the list travels in the link |
| "each link can package a pagination sidecar off a digest" | A link MAY carry the tree's own pages (aligned runs of 32 leaves, MP2-016). Each page is a node under `root`, so all of them are checked against that one digest |
| "used to reconstruct anything published previously" | The index of every earlier edition always, and the text of the earlier editions whose content the link also carries (18.4). Nothing is fetched |
| "an old post wont know a new post but a new post can link back across anything and the homepage can" | A head's size fixes what its link can list. A newer link lists everything before it, and a publication link (18.5) is the home page |
| "opt in for posts and publications" | A signed setting per publication, and a choice per link at publish time (18.6) |
| "since its all part of the hash tree it should be able to travel with the links" | No new structure. The sidecar is pages of the same tree, plus the peaks that stand in for pages left out |

The owner also said "The links are the 'editions'. content can't be edited." So there is no revision mechanism. An edition is immutable, and new writing is a new edition, a new leaf. Mirror's `originalDigest`, which named a post across edits, is deliberately not carried over.

### 18.2 Shape

**MP2-080.** A Sidecar is a field of a Link (`sidecar`, null when absent) and the required body of a PublicationLink (MP2-082). It holds the last k pages of the head's tree, oldest first. With s the first carried page's start, `before` is the peaks of the tree of the first s leaves (left to right, empty when s = 0), and `previous` is the record hash of leaf s-1 (null exactly when s = 0). `content` holds earlier editions' records (MP2-085). A version 2 verifier that ignored the sidecar would still verify the edition, because nothing in steps 1-7 of MP2-070 for the entry depends on it (checked for every valid sidecar vector). No conforming verifier ignores it, though: its bounds are checked in step 3 and its proof in step 7, and a bad sidecar fails the whole link.

```json
{ "$id": "Sidecar", "type": "object", "additionalProperties": false, "required": ["before", "previous", "pages", "content"],
  "properties": {
    "before": { "type": "array", "maxItems": 16, "items": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" } },
    "previous": { "oneOf": [{ "type": "null" }, { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" }] },
    "pages": { "type": "array", "minItems": 1, "maxItems": 2048,
      "items": { "type": "array", "minItems": 1, "maxItems": 32, "items": { "$ref": "#/$defs/PageEntry" } } },
    "content": { "type": "array", "maxItems": 16384, "description": "Sorted by raw record-hash bytes, no duplicates. The decoded-byte bound is what limits it in practice", "items": { "oneOf": [
      { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Document" }, { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Asset" },
      { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Publication" }, { "$ref": "#/$defs/PublicationRecord2" } ] } } } }
```

**A page entry** holds the EditionRecord fields that the head and the entry's position do not determine. Its schema is the Edition schema's `title`, `createdAt`, `publicationHash`, `documentHash`, `assetHashes` and `sourceHash` properties, all required, no others.

```json
{ "$id": "PageEntry", "type": "object", "additionalProperties": false,
  "required": ["title", "createdAt", "publicationHash", "documentHash", "assetHashes", "sourceHash"],
  "properties": {
    "title": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Edition/properties/title" },
    "createdAt": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Timestamp" },
    "publicationHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "documentHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "assetHashes": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Edition/properties/assetHashes" },
    "sourceHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Edition/properties/sourceHash" } } }
```

An entry is 240 B of canonical JSON against 414 B for the whole EditionRecord, and 56 B per entry after gzip against 97 B (measured over a 200-entry index, 42% less). The saving is `previous`, which is 32 random bytes per record that gzip cannot remove and that the verifier can rebuild. What remains is mostly `documentHash`. The fixtures have no assets and no source, as Studio publishes today (`includeSource: false`). One asset hash on every entry adds 35 B per entry (measured), which would lower the thresholds in 18.9 by about 40% (estimated from bytes per entry, not measured). Carrying whole EditionRecords was measured and rejected: it lowers the largest whole index that fits a link from 387 to 219 editions.

### 18.3 The walk off one digest

**MP2-084.** A verifier checks a sidecar after the head (MP2-070 step 7), in this order. Any failure is INVALID_PROOF for the whole link.

1. k = `pages` length MUST be at most ceil(size / 32). The carried ranges are the last k pages of `pageRanges(size, 32)`, and s is the first one's start. Every page's length MUST equal its range's.
2. `before` MUST have popcount(s) hashes. `previous` MUST be null exactly when s = 0.
3. Rebuild entry j of the page at start r as the EditionRecord `{v: 1, kind: "edition", publisherId: head.publisherId, publicationId: head.publicationId, sequence: r + j + 1, previous: p, …entry}`, where p is `sidecar.previous` for leaf s and the record hash of the rebuilt record before it otherwise. Leaf i is its record hash (`manifest:record:1`).
4. Recompute MTH of the whole tree from the known subtrees: the peaks of s from `before` and the leaves s..size-1. Recursion is RFC 9162's: a range that is a known peak takes its hash, any other range splits at the largest power of two below its size. The result MUST equal `head.root`.

The model checks that step 4 always completes, for every size up to 2,100 and every page start (69,960 cases), and by hashing at ten sizes. Because previous is rebuilt, MP2-023 holds inside a sidecar by construction. The entry edition MAY also appear in a page. Its rebuilt record then hashes to the same leaf.

The walk, for a head of size 100 carrying its last two pages: s = 64 and `before` = [MTH(1-64)]. Pages 65-96 and 97-100 rebuild leaves 64..99. The root is H(MTH(1-64), H(MTH(65-96), MTH(97-100))), where H(l, r) = SHA-256(0x01 ‖ l ‖ r). With every page carried, s = 0, `before` is empty, and the root is recomputed from the leaves alone. So the link names one digest, `root`, and every page is reached from it. No other root, index record or name is needed.

### 18.4 Earlier content, and what "reconstruct" means

**MP2-085.** `content` carries earlier editions whole or not at all.

- Every record in it MUST be a DocumentRecord, AssetRecord or PublicationRecord (version 1 or 2) named by the `documentHash`, an `assetHashes` entry or the `publicationHash` of an entry in the carried pages. It MUST NOT repeat a record in the link's `records`. Source records are never carried; an earlier edition opens without its Markdown source. Otherwise SCHEMA_INVALID.
- `content` MUST be sorted by raw record hash without duplicates, and each record MUST fill the role an entry names it in (a hash named as a document holds a DocumentRecord). Otherwise SCHEMA_INVALID.
- An entry is **carried** when `content` holds its document or at least one of its assets. A carried entry MUST have its document, every asset it names and its own PublicationRecord, each from `content` or from the link's `records`; one with some but not all of those is MISSING_CONTENT. An entry is **openable** when all of those are held. An entry whose parts are all among the link's `records` (a document shared with the link's own edition, which `content` may not repeat) is openable without being carried. A PublicationRecord in `content` MUST be named by an openable entry (SCHEMA_INVALID), and it is checked as MP2-042 checks the entry's (INVALID_HASH, SCHEMA_INVALID).
- Each carried record is checked by its record hash. Steps 8 and 9 of MP2-070 apply to every openable edition's document and assets: a raster failure is INVALID_ASSET (step 8), an HTML or used-asset failure is CONTENT_POLICY_VIOLATION (step 9), and either refuses the whole link. Studio never builds such a link, and one rule keeps the reader from having a partly trusted page.
- The link's own entry keeps its records in `records` (MP2-041, MP2-042, unchanged).

What a reader can reconstruct from one link:

| The link carries | The index | The text |
| --- | --- | --- |
| No sidecar | "Edition i of n" only | This edition |
| Index | Every edition up to the head: number, title, date, each verified | This edition |
| Index and the newest N earlier editions' content | The same | This edition and those N, each verified against its entry |
| A truncated index (the whole did not fit) | The newest entries, and "s earlier editions" as a signed count | This edition and the carried ones |

Anything else is reconstructed only if the reader already holds it from another link this session (18.6). There is no place to fetch from.

### 18.5 The publication link

**MP2-082.** A PublicationLink is the home page. Its subject is the publication, not one edition. It uses the same transport as an edition link (MP2-045), `https://manifest.page/read#v=2&p=…`, and its `kind` distinguishes it.

```json
{ "$id": "PublicationLink", "type": "object", "additionalProperties": false,
  "required": ["v", "kind", "head", "authorization", "authorityChain", "records", "sidecar"],
  "properties": {
    "v": { "const": 2 }, "kind": { "const": "publication-link" },
    "head": { "$ref": "#/$defs/Head" }, "authorization": { "$ref": "#/$defs/WebAuthnProof2" },
    "authorityChain": { "type": "array", "minItems": 1, "maxItems": 33, "items": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/AuthorityCertificate" } },
    "records": { "type": "array", "minItems": 2, "maxItems": 2, "description": "The PublisherRecord and the head's PublicationRecord2, sorted by raw record-hash bytes",
      "items": { "oneOf": [{ "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Publisher" }, { "$ref": "#/$defs/PublicationRecord2" }] } },
    "sidecar": { "$ref": "#/$defs/Sidecar" } } }
```

It is verified by MP2-070 with no entry, no path and no inclusion step. It opens on the index, with the masthead from the head's PublicationRecord2 and "n editions". Its newest edition is openable when its content is carried, which the default does (MP2-083). Studio's "Copy link" for a publication offers this link, built by MP2-083 with the publication's default content, and is not offered when the setting is `null`. For a publication with the setting off, Studio offers the newest edition's link instead.

### 18.6 Opt in, and what a link carries

**MP2-081.** `sidecar` in the PublicationRecord2 that the head names is the publication's setting. `null`: no link of this head may carry a sidecar, and a reader MUST reject one as SCHEMA_INVALID (MP2-070 step 6). An integer n: links may carry the index, and Studio by default adds the content of the newest n earlier editions. The default is `null` (pending the owner, Q10). When a writer turns it on, Studio starts it at 3. It changes only through an explicit settings change signed into a new head (MP-RSS-001 and MP-RSS-002 carried over). One value expresses "never", "titles only" (0) and "titles and n bodies", and no illegal combination can be written. An edition published with the setting off still proves its place: its path gives "Edition 3 of 12". A publication link always carries a sidecar, so under `null` every publication link is SCHEMA_INVALID at step 6.

**MP2-083.** The per-link choice is made at publish time and when copying a link, and it is not signed. It is one of: this edition only; with the index; with the index and earlier content (n, defaulting to the setting). The builder carries the largest set that fits the URL bounds, in this order: the entry, the newest page, the requested content newest first (each bringing its own page, since content must be named by a carried entry), then older pages newest first. Whatever is left out is covered by `before`. A link with a truncated sidecar is still a complete link. If even the entry does not fit (two 16 KB rasters), the file is offered as today. A `.manifest` file uses the same builder with the file bounds.

### 18.7 Direction and merging

**MP2-086.** The page lists the index newest first: "No. i", title and date. Openable entries open in place. The others are plain text, never controls. A truncated index ends with the count of earlier editions not listed, which is s and signed. The page offers nothing it cannot open.

**MP2-087.** An old link cannot know newer editions: its head's size fixes what it can list. A newer link can carry everything before it. A reader who opens several links of one publication in one session (one tab, in memory) holds all of them, and the page merges them by MP2-060.

- The **current head** is the verified head with the highest revision. It sets the masthead and "n editions". Two different heads with the same revision are a `conflict` (rule 4); the one opened first stays current.
- For every other held head A, apply MP2-060 rules 1-6, then rule 7: recompute MTH(D[0:A.size]) from the subtree hashes verified under the current head's root, pooled over every held link that carries that same head. That pool is the sidecar's peaks and leaves, and each link's inclusion path. Equal to A.root: `extends`. A's entries and content join the index, since they are the current tree's leaves at the same positions, and A's verified subtrees join the pool. Computable but different: `conflict` (BRANCH_CONFLICT). The page reports that two different versions of the publication were signed, keeps showing the link that was opened, and merges nothing. Not computable: `unverified` (CONTINUITY_UNVERIFIED). A's entries are listed in their own group as not checked against the newest link. They stay openable, because each is verified under its own head.
- The model shows when rule 7 is computable. It always is when the current link's sidecar starts at or before A.size. When it starts after A.size, rule 7 is computable only if A.size is a sum of leading peaks of the start (616 of 138,900 such cases up to 300 editions, all checked). A link to the newest edition with no sidecar proves A = size - 1 through its path (checked for every size up to 2,100).
- The outcome does not depend on the order the links were opened in. The page re-evaluates every pair whenever a link is added.

**MP2-088.** The reader remembers, in IndexedDB on the reader origin (MP-PRO-082), the newest verified SignedHead per publication, with what comparing it needs and nothing else: the head, its authorization, its authority chain, its PublisherRecord and its PublicationRecord2. Rules 1, 2 and 6 of MP2-060 read the chain and the publication record, and the five together re-verify on their own as fork evidence (MP2-061). No pages, no content, no library. On opening a link with head B, it applies MP2-087 with the remembered head R in place of A. If B is newer and the result is not `conflict`, B replaces R. If B is older than R, the page MAY say that a newer state of this publication with R.size editions has been seen, and it offers nothing to open. On `conflict`, R is kept, the fork is reported, and the two SignedHeads are kept as evidence.

### 18.8 Feeds

**MP2-089.** A feed built from a link or file is a snapshot of exactly the entries and content that link or file carries. It never updates itself.

### 18.9 Sizes

**Superseded by section 21.9**, which measures the pack over the real compiler's output; these gzip numbers, on the model's fixtures, are kept as the record of the earlier form.

With the pack (section 21.9, `factory/protocol-v2/pack/fit.md`; real compiler output, every edition a distinct document), the limits that depend on these sizes are:

| Words | Whole index in an edition link | + 1 body | + 3 bodies | + 10 bodies | Whole index in a publication link | At 2,000 editions an edition link lists | with 3 bodies | with 10 bodies | a publication link lists |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 250 | 454 | 427 | 383 | 241 | 478 | 432 | 368 | 240 | 464 |
| 600 | 425 | 375 | 289 | 60 | 478 | 400 | 272 | 48 | 464 |

A whole publication with every body fits one `.manifest` file up to 2,806 editions of 250 words and 1,318 of 600 (2 MiB packed binds before 8 MiB decoded). The tables below are the gzip form's. Measured by `bun factory/protocol-v2/model.ts` (`results.md`, sidecar sections), with gzip from `CompressionStream` over the real canonical bytes, for a link to the newest edition. Cells give compressed bytes and URL characters. A link fits at 24,000 compressed bytes, which binds before 32,768 characters: 24,000 bytes is 32,000 Base64url characters plus the 33-character prefix. **Bold** does not fit.

| Words | Editions | Edition only | Index | Index + 1 | Index + 3 | Index + 10 | Publication link |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 250 | 1 | 2,577 / 3,469 | 2,611 / 3,515 | | | | 1,531 / 2,075 |
| 250 | 10 | 2,565 / 3,453 | 3,186 / 4,281 | 3,987 / 5,349 | 5,543 / 7,424 | | 2,113 / 2,851 |
| 250 | 50 | 2,784 / 3,745 | 5,777 / 7,736 | 6,679 / 8,939 | 8,248 / 11,031 | 13,299 / 17,765 | 4,427 / 5,936 |
| 250 | 200 | 2,695 / 3,627 | 13,940 / 18,620 | 14,843 / 19,824 | 16,432 / 21,943 | 20,827 / 27,803 | 12,588 / 16,817 |
| 250 | 2,000 | 2,860 / 3,847 | **110,472 / 147,329** | **111,295** | **112,661** | **117,497** | **108,963 / 145,317** |
| 600 | 1 | 3,566 / 4,788 | 3,602 / 4,836 | | | | 1,529 / 2,072 |
| 600 | 10 | 3,594 / 4,825 | 4,240 / 5,687 | 6,011 / 8,048 | 9,060 / 12,113 | | 2,119 / 2,859 |
| 600 | 50 | 3,865 / 5,187 | 6,894 / 9,225 | 8,706 / 11,641 | 11,982 / 16,009 | 22,432 / 29,943 | 4,426 / 5,935 |
| 600 | 200 | 3,920 / 5,260 | 15,259 / 20,379 | 17,058 / 22,777 | 20,294 / 27,092 | **30,916 / 41,255** | 12,583 / 16,811 |
| 600 | 2,000 | 4,163 / 5,584 | **111,923 / 149,264** | **113,928** | **117,314** | **127,759** | **109,017 / 145,389** |

The largest publication whose whole index fits one link:

| Words | Edition link + index | + 1 | + 3 | + 10 | Publication link |
| --- | --- | --- | --- | --- | --- |
| 250 | 387 | 369 | 337 | 251 | 411 |
| 600 | 359 | 332 | 266 | 62 | 411 |

Past that the builder falls back by MP2-083. At 2,000 editions of 250 words, an edition link lists the newest 368 editions with 4 peaks in `before` (23,241 B). With 3 bodies it lists 336 (23,691 B), and with 10 bodies it lists 240 (23,454 B). A publication link lists 400 (23,464 B). At 600 words the same links list 336, 240, 48 and 400. At 200 editions of 600 words with 10 bodies, 40 are listed. Every case states the count it omits.

A whole publication as a file (a publication link with every page and every body):

| Words | Editions | Decoded | Compressed | Fits 1 MiB decoded and 2 MiB compressed | Index only, decoded / compressed |
| --- | --- | --- | --- | --- | --- |
| 250 | 200 | 438,625 | 136,586 | yes | 50,556 / 12,588 |
| 250 | 400 | 872,889 | 264,408 | yes | 97,809 / 23,367 |
| 250 | 2,000 | 4,363,768 | 1,285,366 | no, decoded | 476,420 / 108,963 |
| 600 | 200 | 937,274 | 285,452 | yes | 50,555 / 12,583 |
| 600 | 400 | 1,871,508 | 567,149 | no, decoded | 97,809 / 23,374 |
| 600 | 2,000 | 9,344,213 | 2,820,347 | no, both | 476,419 / 109,017 |

The largest file under the 1 MiB decoded bound is 479 editions at 250 words and 224 at 600 words. Every file in this table was run through the verifier with every edition openable. See owner question Q7.

### 18.10 Verification cost

The cost is the whole reader pipeline over the bytes: inflate, the bounded parse, the canonical re-serialization check, the signatures, the path, the sidecar and the content policy over every carried document. It was measured as Bun wall clock on this Mac, median of 5 after a warm-up. It is a lower bound for a phone.

| Editions (250 words) | Link | Entries | Bodies | SHA-256 calls (about) | ms |
| --- | --- | --- | --- | --- | --- |
| 10 | edition link, index | 10 | 0 | 26 | 1.0 |
| 50 | edition link, index + 10 | 50 | 10 | 116 | 4.2 |
| 200 | edition link, index | 200 | 0 | 406 | 6.7 |
| 200 | edition link, index + 10 | 200 | 10 | 416 | 9.0 |
| 2,000 | edition link, index (truncated to 368) | 368 | 0 | 742 | 12.0 |
| 2,000 | publication link (truncated to 400) | 400 | 0 | 806 | 13.4 |

A link's size bounds the work, so a link at the limit costs about 13 ms here. A phone several times slower stays far inside the 10-second ceiling, all within the existing verification Worker. A sidecar adds about three SHA-256 calls per entry: the record hash, the leaf hash (0x00 and the record hash) and about one node hash.

The protocol package measures the same pipeline with `bun packages/protocol/test/v2/measure.ts` (median of 7 after 2 warm-up runs, Bun on this Mac). A whole index of 200 entries takes 629 SHA-256 calls against 30 without a sidecar, about 3 per entry, and 9.8 ms. A whole index of 2,000 entries, a 453 KB file, takes 6,033 calls and 79 ms (72-83 ms) with a stand-in content policy, and 91 ms with the reader's manifest-html/1 validator. The time is mostly awaited WebCrypto SHA-256, one call at a time.

### 18.11 What does not change, and what is added

- **Unchanged**: every record shape and hash (EditionRecord, DocumentRecord, AssetRecord, PublisherRecord, AuthorityRecord, certificates), the Head and its hash, the `head` proof and its signature, the tree (MP2-015), inclusion proofs (MP2-021), the link's `records`, `path` and their rules (MP2-041, MP2-042), and the transport (MP2-045).
- **Added to Link**: `sidecar` (null or a Sidecar), in place of `recent`.
- **Added to PublicationRecord2**: `sidecar` (null or an integer 0..65,536), in place of `hosting`.
- **Added**: the PublicationLink kind, and the Sidecar and PageEntry definitions.

### 18.12 Vectors

`vectors/sidecar.json` holds the following, all reproduced by the model and self-checked before they are written:

- Valid: an edition link with the whole index and two bodies. A truncated sidecar, the last page and one peak. A publication link with three bodies.
- Invalid: a page not under the root (an edited title), and a page spliced in from a forked tree, both INVALID_PROOF. A carried document that no entry names (SCHEMA_INVALID). `previous` not null at s = 0, and a truncated sidecar missing its peak (INVALID_PROOF). A sidecar under `sidecar: null` (SCHEMA_INVALID).
- Merges against a held edition-40 link: `extends` from a full newer index, and from one starting at edition 33. `unverified` from one starting at edition 65. `conflict` from a validly signed fork whose edition 37 differs.

`link.json` keeps its one-page-sidecar link in place of the `recent` link.

`transport.json` and `client-data.json` (written by `wire.ts`) hold the wire cases: the fragment, Base64url, gzip-profile and decoded-byte cases of MP2-045 and MP2-070 steps 1-3, and the clientDataJSON parse of section 13, each with its code. Before writing a case the model checks it. The fragment rules and the clientDataJSON parse are the model's own code, written from this document. Base64url and the gzip profile use version 1's decoders, which the protocol package also uses, so those cases are not an independent check of that code. Two cases stay in the package tests only, because their bytes are too large for a vector file or need a parser limit the model lacks: a file over 2 MiB compressed, and JSON nested past 32 levels.

## 19. Continuing a publication in another browser (owner report, 2026-11-22)

The owner signed in with the same passkey in a second browser and a private tab and found: "acts like its a new publisher". The publisher identity is the same, but publications and editions live only in the browser that made them, and nothing says so or offers a way forward.

Requirement for the version 2 Studio step: a publisher can adopt one of their own publications from any link or file of it. Studio verifies the link, checks the publication belongs to the unlocked publisher, and stores the head, the carried pages and editions, and the tree's right edge from the newest edition's inclusion path, which is what appending the next edition needs. The newest link a publisher holds is therefore enough to keep publishing from a new browser with no backup and no server. An older link adopts an older head; publishing from it would fork, so Studio says the link is not the newest it could be only when it can prove that (a newer head already held), and otherwise warns once that editions published elsewhere after this link would be left out. Drafts never travel this way; they are in backups only.

The screen after signing in on a browser with no publications offers: open one of your links, or restore a backup.

## 20. Everything lives with the author identity (owner direction, 2026-11-22)

The owner, on finding that publications live only in the browser that made them: "That is fine for drafts, but this cuts to the core of what I keep describing. A walkable merkle tree + digests." And: "Essentially the publications, the compressed hash keys, etc, all need to live with the author identity."

**Requirement.** The author identity (the publisher, held by a passkey) is the top of the tree. From it, everything the author has published is reachable by walking digests: the author's key history, the list of their publications, each publication's head, and through each head its editions. A browser's storage is a convenience copy and never the only place a publication exists. Drafts are the exception: they are local until published.

**The author head.** One small signed record per publisher, above the publication heads:

- the publisher id and the hash of the current key history (authority);
- for each publication: its id, the hash of its current signed head, its size, and the hash of its publication record;
- a revision that only moves forward, and a signature by an active key, with its own proof purpose.

Publishing an edition, creating a publication or changing a publication's settings produces a new publication head and a new author head. Design how to keep that to one passkey prompt (one assertion whose commitment covers both heads, for example the author head committing to the publication head's hash) and state the cost.

**Carriers. None is a server.**

1. **The passkey.** Where the credential supports it, the author head and what is needed to keep publishing (each publication's unsigned head fields and its tree's right edge) are written to the passkey's own storage on each publish, so signing in on any browser restores the author's publications as pointers. Research on support and limits is in progress (`factory/research/` will hold it); the design must degrade cleanly where it is unsupported.
2. **Links and files.** Any link may carry the author head beside the publication head, so a reader can see the author's other publications by name and count, and an author can adopt everything from one of their own links. Opt in, like the sidecar. An author link (the author's own front page: their publications, each openable as far as the link carries it) follows the same form as a publication link.
3. **Backups**, as today.

**Rules carried over.** Forward-only revisions; a reader's remembered author head; fork evidence; nothing is ever fetched; every record is checked against a digest reachable from a signed head.

**To settle in the design before building:** the exact record and proof purpose; whether publication heads keep their own signatures or are authenticated only through the author head; sizes at 1, 5 and 50 publications; what a link to one edition carries by default (nothing of the author's other publications unless opted in); and migration from the per-publication heads already built in `packages/protocol/src/v2/`.

## Priority (owner, 2026-11-22)

"Lets focus on this identity + storage piece. We can revisit pagination and all that down the line. But in general the packable blobs are the right direction for all of this."

Build now: the author identity as the top of the tree (section 20), the compact packing (section 21, built), the pointer carried by the passkey, adoption from a link or file, and migration. Deferred, kept in the design and in the protocol package but not wired into the product: the sidecar, publication links, truncated indexes and the fit loop (section 18). A link carries one edition and its proof.

## 21. The pack: version 2's transport form

Added 2026-11-22 at the owner's request: "There should be a way for us to not only hash the urls but heavily compress in the process, and then unpack in the browser with our shim, letting us store whatever we want in the large blob". It replaces MP2-045's gzip of canonical JSON. Nothing has been deployed and no version 2 link exists outside tests, so the form changes once, here, and the gzip-JSON form is not kept (a gzip member is refused as an older format, 21.1). **The pack is transport only.** Unpacking yields exactly the canonical JSON bytes of the Link or PublicationLink, and MP2-070 verifies those bytes from step 3 on as before. No record shape, hash, signature or identity changes. Measurements: `factory/protocol-v2/pack/` (21.9). Vectors: `vectors/pack.json`, and every `url` in `link.json`, `sidecar.json` and `transport.json` is now a pack.

**What it achieves**, at 250 words and 200 editions, against today's gzip of canonical JSON over the same links: an edition link 2,917 B to 1,880 B (3,923 to 2,540 URL characters, 36% fewer); with the whole index 14,887 B to 12,736 B (14%); a publication link 13,427 B to 11,640 B (13%). A whole index fits one link up to 454 editions (356 today) and a publication link up to 478 (381). An author pointer holding the publisher, the key history and one 200-edition publication is 551 B (21.8).

### 21.1 The container

**MP2-100.** A pack is one format byte followed by one raw DEFLATE stream (RFC 1951). Format 1, the only one defined, means: the stream is DEFLATE of the frame (21.2 to 21.5) with preset dictionary 1 (21.6). A link URL is `https://manifest.page/read#v=2&p=` followed by unpadded Base64url of the pack; MP2-045's fragment rules (steps 1 to 5 there) are unchanged. A `.manifest` file is the same pack bytes. Hash identity never depends on the pack (MP-PRO-014).

**MP2-101.** A reader decodes a pack in this order, and stops at the first failure:

1. An empty pack: INVALID_TRANSPORT. A file over 2 MiB: SIZE_LIMIT (MP2-070 step 1, before anything is read).
2. A first byte 0x1F followed by 0x8B is a gzip member, the form this section replaces: UNSUPPORTED_VERSION with MP2-002's message ("This link uses an older format. Ask the publisher for a new link."). Any other first byte than 1: UNSUPPORTED_VERSION.
3. Inflate the stream with the dictionary preset. The output bound is 1 MiB for a URL and 8 MiB for a file (`policy.json` fileDecodedBytes, owner question Q7), enforced while inflating, never by a size the input states. A malformed stream, a truncated one, or any byte after the final block: INVALID_GZIP (the code keeps its version 1 name; no code is added). Past the bound: SIZE_LIMIT.
4. Decode the frame (21.2): INVALID_JSON for any malformed or noncanonical CBOR, INVALID_UTF8 for a text string that is not strict UTF-8, SIZE_LIMIT past the item bound.
5. Resolve the frame's holes (21.5): INVALID_JSON for a hole that cannot be resolved there.
6. Check the frame is canonical (21.5): INVALID_JSON otherwise.
7. Serialize the resolved value as canonical JSON (RFC 8785, MP2-010). More than the bound of step 3: SIZE_LIMIT. These bytes are the input to MP2-070 step 3, which parses them again under its own rules.

A preset dictionary is the dictionary placed in the decoder's window before the stream. With an inflater that takes no dictionary, the same output comes from prefixing the stream with one non-final stored block holding the dictionary, `00 LL LL NN NN` and the dictionary bytes (LL the length, little-endian, NN its complement), and discarding that many leading output bytes. This is how `packages/protocol/src/v2/pack.ts` uses version 1's bounded inflater unchanged. DecompressionStream cannot be used: it takes no dictionary (compression.spec.whatwg.org).

### 21.2 The frame: a CBOR subset

**MP2-102.** The frame is exactly one CBOR data item (RFC 8949) in deterministic encoding (section 4.2.1): every argument in its shortest form, no indefinite lengths, map keys in the bytewise order of their encodings with no repeats. Only these items occur: unsigned integers up to 2^53 - 1 (major type 0); byte strings (2); text strings (3), strict UTF-8; arrays (4); maps (5) whose keys are unsigned integers or text strings; tags 6 to 10 (21.4); and the simple values false (0xF4), true (0xF5), null (0xF6) and undefined (0xF7). Negative integers, floats, other simple values, other tags and anything after the item are INVALID_JSON. Nesting is bounded at 64 levels (twice MP2-070's JSON depth, since a shaped object is a tag around an array). The decoder MUST check every length against the remaining input before reading or allocating, and MUST count items against the frame's length.

### 21.3 From JSON to CBOR and back

**MP2-103.** The frame of a JSON value is built member by member:

- null, true, false and integers are themselves.
- A string that is a protocol timestamp (`YYYY-MM-DDTHH:mm:ss.sssZ`) naming a real instant at or after 1970-01-01T00:00:00.000Z, and that `new Date(ms).toISOString()` reproduces exactly, is tag 10 around its milliseconds since 1970. Earlier or unreal times stay text.
- Any other string of at least 22 characters that is canonical unpadded Base64url (MP-PRO-012) is a byte string of its decoded bytes, at least 16. Every other string is a text string. A byte string shorter than 16 bytes outside a tag is INVALID_JSON.
- An array is an array of its items.
- An object whose member names, sorted, are exactly one of the shapes below is tag 9 around `[shape number, value of each member in sorted order]`. Any other object is a map from member numbers (below) or, for names not in the table, the name as a text string.

Member numbers (0 to 23 take one byte): 0 v, 1 kind, 2 title, 3 createdAt, 4 publicationHash, 5 documentHash, 6 assetHashes, 7 sourceHash, 8 publisherId, 9 publicationId, 10 previous, 11 keyId, 12 credentialId, 13 publicKey, 14 alg, 15 crv, 16 x, 17 y, 18 profile, 19 purpose, 20 commitmentHash, 21 nonce, 22 clientDataJSON, 23 authenticatorData, 24 signature, 25 publisherHash, 26 authorityHash, 27 revision, 28 size, 29 root, 30 head, 31 authorization, 32 authorityChain, 33 records, 34 path, 35 sidecar, 36 before, 37 pages, 38 content, 39 body, 40 approvals, 41 epoch, 42 activeKeys, 43 foundingKey, 44 seed, 45 description, 46 branding, 47 version, 48 palette, 49 typeface, 50 layout, 51 accent, 52 publisherMark, 53 rssEnabled, 54 mediaType, 55 policy, 56 html, 57 dialect, 58 text, 59 width, 60 height, 61 byteLength, 62 data, 63 sequence.

Shapes, members in sorted order, for pack format 1. **Pack format 2 (MP2-131) replaces shapes 15 to 17 and adds shape 19 and members 64 to 66.**

| No. | Shape | Members |
| --- | --- | --- |
| 0 | PageEntry | assetHashes, createdAt, documentHash, publicationHash, sourceHash, title |
| 1 | EditionRecord | assetHashes, createdAt, documentHash, kind, previous, publicationHash, publicationId, publisherId, sequence, sourceHash, title, v |
| 2 | WebAuthnProof2 | authenticatorData, clientDataJSON, commitmentHash, credentialId, keyId, nonce, profile, purpose, signature |
| 3 | PublicKey | alg, crv, x, y |
| 4 | KeyDescriptor | credentialId, keyId, publicKey |
| 5 | AuthorityCertificate | approvals, body |
| 6 | AuthorityRecord | activeKeys, createdAt, epoch, kind, previous, publisherHash, publisherId, v |
| 7 | PublisherRecord | createdAt, foundingKey, kind, publisherId, v |
| 8 | PublicationRecord2 | branding, description, kind, previous, publicationId, publisherId, revision, seed, sidecar, title, v |
| 9 | PublicationRecord, version 1 | branding, description, kind, previous, publicationId, publisherId, revision, seed, title, v |
| 10 | PublicationRecord, version 1, with rssEnabled | branding, description, kind, previous, publicationId, publisherId, revision, rssEnabled, seed, title, v |
| 11 | Branding | accent, layout, palette, publisherMark, typeface, version |
| 12 | DocumentRecord | html, kind, mediaType, policy, v |
| 13 | AssetRecord | byteLength, data, height, kind, mediaType, v, width |
| 14 | SourceRecord | dialect, kind, mediaType, text, v |
| 15 | Head | authorityHash, createdAt, kind, publicationHash, publicationId, publisherHash, publisherId, revision, root, size, v |
| 16 | Link | authorityChain, authorization, head, kind, path, records, sidecar, v |
| 17 | PublicationLink | authorityChain, authorization, head, kind, records, sidecar, v |
| 18 | Sidecar | before, content, pages, previous |

Unpacking reverses each rule: a byte string becomes its Base64url, tag 10 its timestamp, tag 9 its object, a map its object (an unknown member number is INVALID_JSON). The mapping is total over protocol JSON: every value `parseAnyLink` accepts, and every other JSON value of non-negative safe integers, packs and unpacks unchanged. That is what lets invalid links travel as packs and be refused with the same code as their JSON (tested over every mutation in `mutation.test.ts`).

### 21.4 Tagged forms

**MP2-104.** A member's value MAY be one of these instead of its JSON value. The packer uses a form only when unpacking it reproduces the member exactly (21.5).

- **undefined (0xF7)**: derive this member (21.5).
- **Tag 6, `[form, origin]`, for `clientDataJSON`.** The bytes are `{"type":"webauthn.get","challenge":"` + Base64url(challenge) + `"` + tail, where challenge is `manifest:webauthn:1` over the proof's own purpose, commitmentHash, keyId and nonce (MP2-014), and the tail by form, with O the origin as a JSON string (`JSON.stringify`): 0 `,"origin":O,"crossOrigin":false}`, which Chromium writes; 1 `,"origin":O}`, the form without crossOrigin; 2 `,"origin":O,"crossOrigin":false,"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"}`, the member Chromium adds at random to discourage templates (11 of 60 assertions in our capture, 21.9). Any other serialisation is carried whole, as bytes.
- **Tag 7, `[rpId, flags, counter]`, for `authenticatorData`.** The 37 bytes SHA-256(rpId as UTF-8) ‖ flags ‖ counter as 4 bytes big-endian. Flags is 0 to 255, counter 0 to 2^32 - 1. The packer takes rpId as the host of the origin in the proof's clientDataJSON. Authenticator data of another length (extensions or attested data present) or another relying-party hash is carried whole.
- **Tag 8, 64 bytes, for `signature`.** r ‖ s, each 32 bytes big-endian. The DER is SEQUENCE { INTEGER r, INTEGER s } in minimal form: leading zero bytes removed, then one zero byte added when the high bit is set. A DER signature that is not exactly that form is carried whole.
- **Tag 9** is a shaped object and **tag 10** a timestamp (21.3).

### 21.5 Derivation and the canonical frame

**MP2-105.** A member whose value the rest of the link determines is written as undefined, or as a tagged form, when and only when the packer recomputed it and found it equal. Comparison is of canonical JSON. A recomputation that fails (a missing or malformed input) means the member is carried whole. The members, in the order a decoder resolves them; each reads only members resolved before it or never derived. P is the one record in `records` of kind `publisher` (none of the rules that name P applies when there is not exactly one), C the authority chain, H the head, E the one record in `records` of kind `edition`, D the one of kind `document`, Q the one of kind `publication` with `v` 2.

1. P.foundingKey.keyId = keyIdOf(P.foundingKey.publicKey). P.publisherId = publisherIdOf(P.foundingKey.publicKey).
2. For each certificate C[i] in order: if i = 0, C[0].body.activeKeys[0], whole, = P.foundingKey. Each other active key's keyId = keyIdOf(its publicKey). body.publisherId = P.publisherId. body.publisherHash = record hash of P. For i > 0, body.previous = record hash of C[i-1].body. Then each approval, by 6 below, with commitment = record hash of C[i].body and keys = P.foundingKey and the active keys of C[0] to C[i].
3. Each record of kind `publication` in `records`, then in `sidecar.content`: publisherId = P.publisherId; publicationId = publicationIdOf(its publisherId, its seed).
4. H.publisherId = P.publisherId. H.publisherHash = record hash of P. H.authorityHash = record hash of the last C body. H.publicationHash = record hash of Q. H.publicationId = Q.publicationId. (Format 2: see MP2-131.)
5. E.publisherId = H.publisherId, E.publicationId = H.publicationId, E.publicationHash = H.publicationHash, E.documentHash = record hash of D. Each page entry's publicationHash = H.publicationHash. With a sidecar and E present: each `path[j]` = MTH of `inclusionRanges(H.size, E.sequence - 1)[j]` computed from the sidecar's subtrees (MP2-084 steps 1 to 3: the peaks in `before` and the leaves rebuilt from the pages, without checking a root). Then H.root = MTH of the whole tree from the sidecar's subtrees when they determine it, otherwise from E's leaf and `path` (RFC 9162 section 2.1.3.2).
6. A proof (each approval in 2, then `authorization` with commitment = head hash of H (format 2: the author head hash, MP2-131) and keys = P.foundingKey and every active key of every body): keyId = the keyId of the keys whose credentialId equals the proof's, when they all have one keyId; commitmentHash = the commitment; then clientDataJSON, authenticatorData and signature by their forms (21.4).

**Bounds before derivation.** A frame derives nothing at all, every member carried whole and every hole INVALID_JSON, when any of these counts exceeds MP2-070 step 3's bound: `records` more than 9 (1,024 in an author pointer's frame, 21.8), `authorityChain` more than 33, a certificate's approvals more than 9 or its body's `activeKeys` more than 8, `path` more than 16, `sidecar.before` more than 16, `sidecar.pages` more than 2,048 or a page more than 32 entries, `sidecar.content` more than 16,384, `head.size` or a record's `sequence` more than 65,536. Step 3 then refuses such a link with its usual code, having hashed nothing (`limits.test.ts` counts the calls through the pack). Within the bounds, the record hash of P and of each body is computed once, so unpacking is linear in the frame. String-length bounds (a 262,144-byte document, a 4,096-byte clientDataJSON) are not counted here: a frame within the counts may hash one oversized string while it unpacks, once, before step 3 refuses it.

**MP2-106.** Each link has exactly one frame. A decoder MUST refuse as INVALID_JSON: a hole a rule does not resolve (no rule for that place, or its inputs missing); a member carried whole that its rule would have derived; a tagged form other than the one the packer writes for the resolved member (for example tag 7 naming a relying party other than the host of the proof's origin, whose bytes the packer would carry whole; vector in `transport.json`); and a frame that, written again from the resolved value with the same holes in the same places, differs from the input in any byte. The last check covers the CBOR mapping (a byte string where a text string belongs, a map where a shape belongs, member order). Because the packer derives every derivable member, a valid link is hashed once while unpacking and its carried members are only those no rule covers.

What stays in a frame after derivation, the bytes no rule removes, are the nonces, signatures, the public key, credential ids, the publication seed, `previous` of the entry and of the sidecar, inclusion paths without a sidecar, `before`, and every page entry's `documentHash` (21.9).

### 21.6 The DEFLATE stream and dictionary 1

**MP2-107.** Dictionary 1 is 4,094 bytes of printable ASCII with SHA-256 `f9cdc563f81165e7c5fccb709029663b1630def4522a2d75ea87c1864e804736`. Its bytes are `factory/protocol-v2/pack/dictionary-1.bin`, and the same bytes are the string in `packages/protocol/src/v2/dictionary.ts`; `pack.test.ts` checks both against the hash. It was made once by `factory/protocol-v2/pack/train.ts` from material the measurements never evaluate on: common English phrases (1 to 4 words, each found in at least 3 of 7 general-English Wikipedia articles: Gardening, Printing press, Jazz, Lighthouse, Typewriter, Punk rock, Bread, fetched 2026-11-21; only phrase counts enter the dictionary, no sentence), the tag runs the real compiler emits for that text, and the frame's constants (`webauthn-es256-v1`, `manifest-html/1`, `text/html`, the kinds, the branding names, `https://studio.manifest.page`). It holds no hash, key or signature. It is never regenerated. A different dictionary is a different pack format byte, and a reader keeps every dictionary of every format it opens.

**MP2-108.** A decoder MUST accept any valid DEFLATE stream of the frame. The vectors' `pack` bytes come from the package's own encoder (`deflate.ts`), which is deterministic, so a second implementation can reproduce them by following it: LZ77 over the dictionary followed by the frame, 3-byte hash `((b0 << 10) ^ (b1 << 5) ^ b2) & 0x7FFF` into chains of every earlier position, at most 4,096 candidates within 32,768 bytes, the longest match (the first found on ties, stopping at 258); zlib's lazy evaluation (a match shorter than 258 is deferred when the next position has a strictly longer one, searching only 1,024 candidates after a match of 32 or more); blocks of 16,384 symbols, each the cheapest of stored, fixed and dynamic Huffman by exact bit count (stored only when the block covers at most 65,535 bytes; a tie between fixed and dynamic takes fixed); Huffman lengths by the two-queue method with ties broken by symbol order and then creation order, limited to 15 bits (7 for the code-length code) by halving every nonzero count until they fit; code lengths run-length coded with 16 for repeats of a nonzero length (3 to 6 after the first), 17 for 3 to 10 zeros and 18 for 11 to 138. It matches zlib level 9 within 0.1% on the spec's prose (`pack.test.ts` checks every output against zlib's inflater).

### 21.7 Bounds and codes

| Check | Bound | Code |
| --- | --- | --- |
| URL characters, URL payload | 32,768; 24,000 packed bytes | SIZE_LIMIT |
| File | 2 MiB packed | SIZE_LIMIT |
| Format byte | 1; a gzip member is the older format | UNSUPPORTED_VERSION |
| DEFLATE | valid, exactly consumed | INVALID_GZIP |
| Inflated frame | 1 MiB (URL), 8 MiB (file), while inflating | SIZE_LIMIT |
| CBOR | the subset of 21.2, depth 64, items within the frame | INVALID_JSON, INVALID_UTF8 |
| Holes and canonical frame | 21.5 | INVALID_JSON |
| Canonical JSON rebuilt | 1 MiB (URL), 8 MiB (file) | SIZE_LIMIT |
| Then MP2-070 step 3 on those bytes | as there, with the 8 MiB file bound | |

MP2-070 steps 1 and 2 read as this table for version 2 input; steps 3 to 10 are unchanged. `transport.json` covers every row, at the bound and one byte past it for both decoded bounds (`policy.test.ts` does too).

### 21.8 The author pointer: what a passkey's large blob holds

**MP2-110. Replaced by MP2-129** (pointer format 2, with the author head). As first written: the author pointer is the value written to the passkey's large blob (section 20, carrier 1). It is unsigned, because a large-blob write follows the assertion it travels with and cannot contain it (`factory/research/passkey-storage.md`). Everything in it is checked when used: the publisher record and key history by their own signatures, each publication by the next head its author signs over it, and each right edge by the root of any held link. It is one format byte, 1, then raw DEFLATE with dictionary 1 of a CBOR array (the subset of 21.2), inflated to at most 64 KiB:

`[revision, frame, edges, omitted]`

- `revision`: the author's pointer revision, at least 1, raised on every write.
- `frame`: a byte string holding the frame (21.2 to 21.5) of `{ records: [P, Q1, Q2, …], authorityChain: C }`: the publisher record, each publication's current PublicationRecord2 in pointer order, and the key history, with every rule of 21.5 that applies. When the budget cannot hold P and C, the frame is `{ records: [Q1, …], publisherId, authorityHash }` instead: the identity and the key history's hash.
- `edges`: one `[revision, size, last, oddLeaf, peaks]` per publication, in the same order. `revision` and `size` are the current head's; the next head takes revision + 1 and size + 1. `last` is the record hash of edition `size`, the next edition's `previous` (32 bytes, null at size 0). `peaks` are the tree's right edge, the peaks of `size` left to right (32 bytes each). When `size` is odd the last peak is the newest leaf, SHA-256(0x00 ‖ last), and is not carried: `oddLeaf` MUST be true exactly when `size` is odd and the last peak MUST then be left out.
- `omitted`: how many publications did not fit.

The head's root is not stored: it is the fold of the peaks (MP2-018's rule), and a pointer whose peaks fold to the wrong root is caught by the first held link. The publication id is not stored either: it derives from the publisher id and the seed (rule 3). The CBOR MUST be the one the packer writes for itself (INVALID_JSON otherwise); the DEFLATE stream may differ.

**MP2-111. Replaced by MP2-129.** As first written: `packAuthorPointer(pointer, budget)` keeps, in this priority, the identity and key-history hash (87 B alone), then the publisher record and key history, then publications in the order given, which Studio gives most recently published first, each whole or absent, and returns the ids it left out. `unpackAuthorPointer(bytes, held)` never overwrites anything: it returns the pointer with `freshness` against the device's held author revision (`older` means the blob is stale, since another device may have overwritten it with older state; there is no compare-and-swap) and, per publication, `newer`, `same`, `older`, `new` or `conflict` (same head revision, different size).

**Sufficiency.** `author.test.ts` holds only an unpacked pointer and the fixture signer, builds edition size + 1 with its inclusion path and the next head, signs it, and the link verifies. Nothing else is needed. The CTAP or platform passkey assertion contributes only the signature; a passkey assertion does not return the public key, so the publisher record (which holds it) has to be in the pointer or in a held link.

Measured (`factory/protocol-v2/pack/pointer.md`, fixture credential id of 16 bytes; hashes are random, so a size moves by about 3 B between runs):

| Editions each | One publication | Publisher record and key history | Publications in 960 B | 1 KB | 2 KB | 4 KB |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 185 B | 294 B | 3 | 4 | 10 | 24 |
| 200 | 260 B | 294 B | 2 | 2 | 7 | 16 |
| 2,000 | 369 B | 294 B | 1 | 2 | 5 | 11 |

What cannot be made smaller: per publication, the seed (32 bytes), `last` (32), one 32-byte peak per set bit of the size (minus one when odd: 0 at size 1, 2 at 200, 5 at 2,000), `previous` of the PublicationRecord2 once it has a revision 2 (32), and the title and description; per author, the public key (64), the credential id, and the key history's approval (a nonce of 32 and a signature of 64). All of it is random to a compressor. One author-level root over all publications would not remove any of it: appending to a publication needs that publication's own right edge.

**Compress or not.** The platform compresses a large blob before encrypting it (CTAP 2.1 section 6.10: "Let plaintext equal origData after compression with DEFLATE"). Measured over the same pointers (`pointer.md`, 1 to 8 publications), the platform's DEFLATE of our pack adds 5 bytes, and the result is 78 to 97 bytes smaller than the platform's DEFLATE of the plain CBOR, because dictionary 1 holds the constants. So the pointer compresses itself: smaller where the platform compresses, much smaller where it does not. The budget a caller passes is the platform's usable size minus about 5 bytes for its own pass; on a CTAP security key that is about 960 bytes less 5, and the synced passkeys' limit is unknown until the owner's probe measures it.

### 21.9 Measurements and choices

All in `factory/protocol-v2/pack/`: `measure.ts` (`results.md`), `fit.ts` (`fit.md`, and `fit-baseline.md` for today's form over the same links), `pointer.ts` (`pointer.md`), `size.ts` (`size.md`), `browser.ts` with `bench.ts` (`browser.md`). Editions are cut from `spec/*.md` at 250, 600 and 2,000 words, compiled by the real compiler, titled with the documents' real headings, at 1, 10, 50, 200 and 2,000 editions, every edition a distinct document, signed by the fixture signer (software key, not a passkey). Every number is of bytes that round-trip: each technique's output is decoded and compared before it is counted.

Each technique in turn, bytes, 250 words (`results.md` has every size and length):

| Link | gzip JSON (today) | raw DEFLATE | CBOR frame | + hashes derived | + WebAuthn forms | + dictionary (the pack) |
| --- | --- | --- | --- | --- | --- | --- |
| edition, 1 edition | 2,690 | 2,663 | 2,309 | 1,968 | 1,802 | 1,651 |
| edition, 200 | 2,917 | 2,889 | 2,538 | 2,197 | 2,033 | 1,880 |
| index, 200 | 14,887 | 14,898 | 13,854 | 13,197 | 13,028 | 12,736 |
| index + 3, 200 | 17,513 | 17,511 | 16,446 | 15,751 | 15,582 | 15,249 |
| publication link, 200 | 13,427 | 13,441 | 12,509 | 12,041 | 11,863 | 11,640 |

At 600 words an edition link at 200 is 4,284 to 3,208 B (25%); at 2,000 words 8,490 to 7,323 B (14%). The longer the prose, the smaller the share the structure was.

**What limits each number** (`results.md`, "What the pack is made of"). An edition link is prose-bound: of the 1,880 B at 250 words, 1,025 B (55%) is the deflated document, 528 B (28%) random bytes, 327 B the rest. An index link is hash-bound: at 200 entries, 6,768 B of 12,736 B (53%) is random, almost all of it one 32-byte `documentHash` per entry, which no rule can derive because the document is not carried; the rest is about 25 B per entry of title, date and structure. So an index entry costs about 54 B ((12,736 - 1,880) / 200), of which 32 are irreducible, and the largest whole index in 24,000 B is about (24,000 - 1,900) / 54: 454 measured.

What fits (`fit.md` against `fit-baseline.md`, same links):

| Words | Edition link + index | + 1 body | + 3 | + 10 | Publication link |
| --- | --- | --- | --- | --- | --- |
| 250, today | 356 | 340 | 304 | 210 | 381 |
| 250, pack | 454 | 427 | 383 | 241 | 478 |
| 600, today | 337 | 299 | 233 | 25 | 381 |
| 600, pack | 425 | 375 | 289 | 60 | 478 |

At 2,000 editions of 250 words an edition link lists the newest 432 (today 336), with 3 bodies 368 (272), with 10 bodies 240 (176), and a publication link 464 (368). At 600 words: 400, 272, 48 and 464. A whole publication in one `.manifest` file, every body carried, under 2 MiB packed and 8 MiB decoded: 2,806 editions of 250 words and 1,318 of 600, both bound by the 2 MiB packed size.

**The decoder's cost** (`size.md`): version 2's `inspectLink` bundled, minified and gzipped as `packages/reader/harness/size.ts` does, is 24,579 B with the pack and 17,126 B with gzip JSON in its place: the pack costs the reader **7,453 B** of its 102,400 B budget, of which dictionary 1 is 1,791 B. The DEFLATE encoder is not in the reader. Studio's side (`encodeLinkUrl` and `packAuthorPointer`) is 12,232 B.

**Time** (`browser.md`, median of 9 interleaved runs after 2 warm-ups, on this Mac with a load average near 6; a phone is several times slower). Headless Chromium 153: an edition link unpacks in 0.3-0.5 ms against 0.2 ms for today's gunzip and parse, and verifies whole in 0.7-0.9 ms. A whole index of 200 unpacks in 5.5 ms (today 1.6 ms) and verifies in 8.1 ms; the 416-entry index that fits at 2,000 editions unpacks in 9.7 ms and verifies in 14.3 ms. Bun is about twice as slow on the index links (10.8 ms and 17.8 ms at 200). The limiter is awaited WebCrypto SHA-256, one call at a time: rebuilding an index costs two hashes per entry (the record and its leaf), and inspectLink repeats them when it verifies the pages. Far inside the 10-second ceiling.

**clientDataJSON in Chromium** (VIRTUAL AUTHENTICATOR, CDP `WebAuthn.addVirtualAuthenticator`, 60 assertions, HeadlessChrome 153): 49 were form 0 and 11 form 2; all 60 take a tagged form. authenticatorData was 37 bytes, flags 0x05, the counter rising by one each time. A real synced passkey is expected to give flags 0x1D and a counter of 0, which tag 7 covers; that is inferred, not observed. **Safari's serialisation has not been captured.** If it differs from forms 0 to 2 its links still work, carried whole, about 100 bytes larger; the owner should capture one assertion from Safari on macOS and on iPhone (the probe page can show `clientDataJSON` and `authenticatorData`) so a form can be added before links are shared widely.

**Choices, each measured over the same frames:**

- **CBOR against a hand-specified layout.** A layout with positions instead of shapes, LEB128 lengths and implied hash lengths is 2% smaller (1,618 B against 1,651 B for the 250-word edition link; 12,560 B against 12,736 B for the 200-entry index). The owner prefers a standard encoding when the difference is small: CBOR (RFC 8949) with deterministic encoding has a specification, generic tools (cbor.me) and test vectors, so the frame is CBOR. Positional shapes are kept, since member keys cost 5% of an edition link before they were added.
- **Brotli** (quality 11, its built-in 122,784-byte dictionary, RFC 7932) is 10 to 15% smaller than the pack on edition and index links (1,412 B against 1,651 B; 11,479 B against 12,736 B), and larger on a small publication link. It loses because no reader can decode it within budget: `DecompressionStream('brotli')` is in Firefox 147 and Safari 18.4 but not Chromium (browser-compat-data, crbug 463397980), and a JavaScript decoder must carry the static dictionary, larger than the reader's whole remaining budget.
- **Zstandard** (level 19) is up to 9% larger than the pack on edition links without a dictionary and equal on indexes; with dictionary 1 as raw content it is equal to 2% smaller. No browser ships `DecompressionStream('zstd')` (Firefox 138 behind a preference only), so it would need its own decoder for no gain.
- **Dictionary size.** On held-out text (editions cut from the Zine, Photography and Bicycle articles) a 1 KB dictionary saves 135 B of a 1,839 B edition link, 2 KB 167 B, 4 KB 205 B, 8 KB 236 B, at 552, 968, 1,791 and 3,449 B of reader script. 4 KB is past the knee for small links and keeps the reader's cost under 2 KB. On the spec's own prose the 4 KB dictionary saves 154 B of 2,033 B.
- **Denser URL alphabets.** With Base64url the 24,000-byte bound binds at 32,033 characters, under the 32,768-character bound, so a denser alphabet cannot carry more, only shorten a link. RFC 3986 allows 81 fragment characters (log2 81 = 6.34 bits against 6), at most 5% shorter, and the characters it adds (`!$&'()*+,;=:@/?.~`) are the ones chat apps and Markdown autolinkers trim from a link's end (GFM trims `?`, `!`, `.`, `,`, `:`, `*`, `_`, `~`). Base45 (RFC 9285) is for QR alphanumeric mode and longer in a URL. Kept Base64url. Note that chat apps cap messages near 4,000 characters (itty.bitty's measurements: Slack, Discord, iMessage), which an edition link (about 2,500 characters) and an index of a few dozen editions stay under.
- **Not taken, with their estimate:** delta-coding page-entry dates (about 3 B per entry, 5% of an index); deriving a carried earlier body's `documentHash` (32 B per carried body); and naming the Head's `createdAt` relative to the newest edition's. Each adds a rule for a few percent.

**Prior art, and what was reused:**

- **CTAP 2.1 large blobs** (fidoalliance.org/specs/fido-v2.1-ps-20210615, section 6.10): a CBOR array of per-credential maps, each the AES-256-GCM ciphertext of the DEFLATE-compressed data under the credential's `largeBlobKey`, a 12-byte nonce and `origSize`, about 37 to 39 bytes of overhead each, with a 16-byte truncated SHA-256 after the array, and `maxSerializedLargeBlobArray` at least 1,024. Reused: the knowledge that the platform compresses (Chromium does it in the browser, `device/fido/fido_device_authenticator.cc`), which set the pointer's budget and the decision to compress anyway (21.8). The WebAuthn Level 3 `largeBlob` extension hands the site its original bytes.
- **EU Digital COVID Certificate** (eu-dcc-hcert-spec `hcert_spec.md`: CBOR in a CWT, a COSE signature, zlib, Base45, the `HC1:` prefix): a deployed, audited case of signed records packed for a tight carrier. Reused: CBOR as the container, a version prefix inside the payload, and DEFLATE. Not reused: COSE_Sign1 (RFC 9052), because our signatures are WebAuthn assertions over our own domain-separated hashes and re-wrapping them would change nothing a verifier checks; Base45, which is for QR alphanumeric mode.
- **SMART Health Cards** (spec.smarthealth.cards: an ES256 JWS with `"zip":"DEF"`, raw DEFLATE with no zlib or gzip header, numeric-mode QR): reused raw DEFLATE without a wrapper, which saves gzip's 18 bytes.
- **RFC 8949 section 4.2.1** deterministic encoding: reused as written.
- **Compression Dictionary Transport** (RFC 9842, the `dcb` and `dcz` formats with a 36- or 40-byte header naming the dictionary by SHA-256), **shared Brotli** (RFC 9841) and **Zstandard dictionaries** (RFC 8878): reused the idea of naming a dictionary by its hash and versioning it; not the containers, whose headers alone are 2% of an edition link and whose decoders a reader cannot use for fragments.
- **lz-string** (`compressToEncodedURIComponent`, a 64-character URI-safe alphabet, 6 bits per character) and **itty.bitty** (LZMA or gzip, then Base64 in the fragment): the same idea as this link, with general-purpose compression. The pack is smaller because it knows the records: derivation removes 17% of an edition link (2,538 B to 2,033 B against 2,917 B today), bytes no general compressor can find, since they are hash outputs.
- **libfido2 and Yubico's SSH certificates in large blobs** (`fido2-token -S -b`, developers.yubico.com/SSH/Storing_SSH_Certificates.html): raw bytes per credential, no format of their own. Confirms a security key's blob takes what it is given; nothing to reuse.

### 21.10 What changes elsewhere in this document

- MP2-045's gzip paragraph is replaced by 21.1 and 21.7; its fragment rules stay.
- MP2-070 steps 1 and 2 read as 21.7, and the file bound of 8 MiB is implemented (`policy.json` `fileDecodedBytes.implemented`).
- Section 18.9's sizes are superseded by 21.9's for every link and file; its gzip tables are kept as the record of the earlier form and its own (different) fixtures.
- Section 20's author head travels in the same frame, as pack format 2 (section 22.10).

## 22. The author head: one signed record per author (2026-11-22)

Added at the owner's direction in section 20: "the publications, the compressed hash keys, etc, all need to live with the author identity". Before this section a publication's head was the top of its tree, so a passkey signing in on another browser found no publications. Now the author head is the top. It names the key history, and through an RFC 9162 tree it names every publication's head; each head names its editions. The passkey signs only the author head. The package implements this section (`packages/protocol/src/v2/`: `author-tree.ts`, `head.ts`, `author-compare.ts`, `author.ts`, and the changes to `types.ts`, `schema.ts`, `inspect.ts`, `frame.ts`, `build.ts`, `compare.ts`, `migrate.ts`). It changes the Head, the Link, the PublicationLink, the proof purpose, the pack format byte (2) and the author pointer format byte (2). Nothing had been deployed, so each changes once, here. Evidence: `factory/protocol-v2/author/measure.ts` (`author/results.md`) and the model (`v2.ts`, `vectors.ts`), which writes the vectors.

### 22.1 What was decided, and what changed from the brief

| Brief | Decided | Why |
| --- | --- | --- |
| One signature per publish, over the author head | Kept | One assertion, one prompt; the author head commits to the changed head by hash. Section 22.12 states the case against it |
| Entries `{ publicationId, headHash, size, publicationHash }` in creation order | The leaf is the head hash alone, and leaves are ordered by raw publicationId | The head already holds the publication id, size and record hash, so an entry would carry only derivable fields. Creation order differs between two offline browsers, so two merged lists could not converge; publicationId order is the same everywhere (the coordinator's own correction) |
| Positions never move | Positions may move when a publication is inserted | Sorted order. Nothing depends on a stable index: each link carries `authorIndex` and `authorPath` for its own author head |
| Prefix extension at the author level | Extension is publication by publication (MP2-125) | Leaves change in place, so the author tree is not a log: no consistency or prefix proof holds between two author trees |
| A publication head keeps `publisherHash` and `authorityHash` | Both removed | A key rotation that touches no publication would leave every untouched head naming a stale authority. The author head carries the authority; epoch 0 of the chain names the PublisherRecord |
| Same revision, different author heads is a fork | It is `concurrent`, a diagnostic | Two browsers of one author publishing from one base is ordinary. Only a key-history fork or a fork inside one publication is evidence (MP2-125) |
| The pointer carries per publication its entry and right edge | It carries publications whole, then leaves, then a cover | Replacing a leaf needs its siblings, not the author tree's right edge. Under a small budget a cover of complete subtrees stands for what is left out (MP2-129) |

### 22.2 Records

**MP2-120. Head, revised.** A Head is the unsigned state of one publication. It is authenticated only as a leaf of a verified author head. Its hash is SHA-256 of `manifest:head:2`, NUL and the canonical Head, unchanged. The members `publisherHash` and `authorityHash` of MP2-013 are removed.

```json
{ "$id": "Head", "type": "object", "additionalProperties": false,
  "required": ["v", "kind", "publisherId", "publicationId", "publicationHash", "revision", "size", "root", "createdAt"],
  "properties": {
    "v": { "const": 2 }, "kind": { "const": "head" },
    "publisherId": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "publicationId": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "publicationHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "revision": { "type": "integer", "minimum": 1, "maximum": 9007199254740991 },
    "size": { "type": "integer", "minimum": 0, "maximum": 65536 },
    "root": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "createdAt": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Timestamp" } } }
```

**MP2-121. AuthorHead.** The signed state of one author. Its hash is SHA-256 of `manifest:author-head:2`, NUL and the canonical AuthorHead. `root` is the RFC 9162 MTH (MP2-015's hashing) over leaves that are the raw 32-byte head hashes of the author's publications, one per publication, ordered by raw publicationId bytes strictly ascending; SHA-256 of the empty string when `size` is 0. An author holds at most 65,536 publications, so an author path is at most 16 hashes. A verifier holding a whole entry list (an author link, a pointer, a backup) MUST check that it is strictly ascending: a publication named twice, or out of order, is INVALID_PROOF in an author link (22.11) and INVALID_JSON in a pointer (MP2-129), which is not a link and uses the pack's codes.

```json
{ "$id": "AuthorHead", "type": "object", "additionalProperties": false,
  "required": ["v", "kind", "publisherId", "authorityHash", "revision", "size", "root", "createdAt"],
  "properties": {
    "v": { "const": 2 }, "kind": { "const": "author-head" },
    "publisherId": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "authorityHash": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "revision": { "type": "integer", "minimum": 1, "maximum": 9007199254740991 },
    "size": { "type": "integer", "minimum": 0, "maximum": 65536 },
    "root": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" },
    "createdAt": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Timestamp" } } }
```

There is no `publisherHash`: `authorityHash` names the newest AuthorityRecord, whose `previous` chain reaches epoch 0, which names the PublisherRecord (MP2-031). There is no expiry field, and no field names another author head: ordering comes from `revision` and the publications themselves (MP2-125).

The tree from one head down, every step a digest: AuthorHead.authorityHash → AuthorityRecord chain → PublisherRecord; AuthorHead.root → head hash → Head; Head.root → edition record hash → EditionRecord; EditionRecord → DocumentRecord, AssetRecords, PublicationRecord. Domain strings in use: `manifest:record:1`, `manifest:head:2`, `manifest:author-head:2`, `manifest:webauthn:1`, and version 1's key, publisher and publication domains.

### 22.3 Signing

**MP2-122.** A SignedAuthorHead is `{ authorHead, authorization }`. The proof is `webauthn-es256-v1` under every rule of MP-PRO-041 with purpose `author-head`, which replaces `head` in the WebAuthnProof2 enum: `["authority", "key-accept", "snapshot", "author-head"]`. In version 2 input `author-head` is the only purpose an `authorization` accepts. The challenge is `manifest:webauthn:1` over `{purpose, commitmentHash, keyId, nonce}` with `commitmentHash` the author head hash, as in version 1, so no snapshot, authority or key-accept proof can satisfy an author head, and the reverse. `authorSigningRequest(authorHead, keyId, nonce)` returns that input and the challenge.

A publish is one ceremony. The publisher builds the next Head, puts its hash in the author tree, builds the next AuthorHead, and asks the passkey for one assertion over it. Where the credential supports `largeBlob`, the same ceremony writes the new author pointer (MP2-129); the blob cannot hold that ceremony's own signature, and if the write fails the signature is still valid and the blob is stale.

**Revision.** `revision` MUST be greater than that of every author head this signer has signed or adopted. Studio SHOULD take `max(every revision seen + 1, seconds since 1970 at signing)` (`nextAuthorRevision`), so the number reveals no count of the author's changes elsewhere (22.8). A publication head's revision still counts that publication's heads.

### 22.4 The link

**MP2-123.** A Link and a PublicationLink carry the signed author head, the key history, the publication's leaf index and audit path in the author tree, and the unsigned head; then, as before, the records, the edition's inclusion path and the sidecar. A reader learns the count of the author's publications (`authorHead.size`) and nothing else about the others (22.8).

```json
{ "$id": "Link", "type": "object", "additionalProperties": false,
  "required": ["v", "kind", "authorHead", "authorization", "authorityChain", "authorIndex", "authorPath", "head", "records", "path", "sidecar"],
  "properties": {
    "v": { "const": 2 }, "kind": { "const": "link" },
    "authorHead": { "$ref": "#/$defs/AuthorHead" },
    "authorization": { "$ref": "#/$defs/WebAuthnProof2" },
    "authorityChain": { "$ref": "#/$defs/AuthorityChain" },
    "authorIndex": { "type": "integer", "minimum": 0, "maximum": 65535 },
    "authorPath": { "type": "array", "maxItems": 16, "items": { "$ref": "https://manifest.page/schemas/v1/protocol.schema.json#/$defs/Hash" } },
    "head": { "$ref": "#/$defs/Head" },
    "records": "as MP2-040", "path": "as MP2-040", "sidecar": "as MP2-040" } }
```

A PublicationLink has the same members without `path`, with `sidecar` required (MP2-082). Studio builds a publication's links with the author head from that publication's own last publish, not a later one: a link then says nothing about what the author did elsewhere afterwards (22.8). Builders: `authorTree(heads)`, `authorHeadOf`, `authorSigningRequest`, `authorMaterialOf(signed, tree, head, publication)`, `linkOf(material, log, entry, sidecar)`.

### 22.5 Verification order

**MP2-127.** MP2-070 is revised. Steps 1 to 3 are unchanged except for these bounds, checked in step 3 before any hashing: `authorPath` at most 16, `authorIndex` at most 65,535, `authorHead.size` at most 65,536 (SCHEMA_INVALID). The pack derives nothing past them (MP2-105). Within step 3, members are checked in the order of `required` above.

4. The key history. The PublisherRecord whose record hash is `authorityChain[0].body.publisherHash` (MISSING_CONTENT when no record in `records` has it); `authorHead.publisherId` derived from its founding key (INVALID_HASH); the chain's last body hashing to `authorHead.authorityHash` (INVALID_AUTHORITY), before any signature; the chain from epoch 0 (version 1 section 4); the signer active in the last epoch (INVALID_AUTHORITY).
5. The author head hash and its `author-head` proof (INVALID_PROOF for the purpose, the commitment or the assertion flags; INVALID_JSON for malformed clientDataJSON; INVALID_SIGNATURE; WRONG_ORIGIN).
6. The head under the author head, then its publication record. `head.publisherId` equal to `authorHead.publisherId` (INVALID_HASH); `authorIndex` below `authorHead.size` (INVALID_PROOF; so no link is valid under a size-0 author head); the head hash's inclusion at `authorIndex` against `authorHead.root` and `authorHead.size`, RFC 9162 section 2.1.3.2 with exact consumption (INVALID_PROOF). Then MP2-070 step 6 as before: the head's PublicationRecord2 (MISSING_CONTENT, INVALID_HASH) and the sidecar setting (SCHEMA_INVALID).
7. to 10. As MP2-070, with one change in step 7's closure (MP2-042): the PublisherRecord is named by `authorityChain[0].body.publisherHash` instead of `head.publisherHash`.

The 10-second ceiling covers every step, as before. The result (`VerifiedLink`) gains `author` (the verified signed author head, its key history and signer), `head` becomes `{ head, headHash, index }`, and `authorSubtrees` holds the author-tree hashes the link proved (its leaf and path). Vectors: `link.json` (a link under five publications; author path, index, size and publisher mutations), `head.json` (the author head and its invalid proofs), `client-data.json`, `transport.json`. Every mutation of every valid link is refused with a documented code (`mutation.test.ts`, the five-publication link included).

### 22.6 Relations

**MP2-124. Two heads of one publication.** MP2-060 applies to two verified publication heads with rule 2 (the key history) moved to MP2-125. Its evidence for `conflict` is now the two heads with what proves each: the signed author head, the key history, the PublisherRecord, `authorIndex` and `authorPath` (`HeadEvidence`). Each side re-verifies on its own.

**MP2-125. Two author heads.** For a held author head A and a candidate B of one publisherId, each pooled over every link the reader holds of it (`authorView`), decided in this order:

1. The key histories: one MUST be a prefix of the other, by body hash. Otherwise `conflict`, rule `authority`.
2. Every publication whose head both hold: MP2-124 in the direction of their revisions. A `conflict` there is `conflict`, rule `publication`, carrying that evidence.
3. Equal author head hashes: `same`.
4. `B.revision < A.revision`: `older`.
5. Equal revisions, or `B.size < A.size`, or a publication both hold whose head is older in B: `concurrent`. Neither is ahead, and the two are mergeable (MP2-126).
6. Otherwise B is newer. `extends` when A.size equals B.size and every index of A is shown unchanged (a subtree known in both with equal hashes) or holds the same publication with a head that is the same or extends A's. Otherwise `unverified`.

Another publisherId is `unrelated`. Fork evidence at the author level is exactly: (a) two signed author heads whose key histories do not share a prefix; (b) two signed author heads that include, by their own paths, two heads of one publication that conflict under MP2-060; (c) one signed author head whose whole entry list is unsorted or names a publication twice (MP2-121). Two author heads at one revision are not by themselves evidence.

**What two links alone prove.** A reader holding a link of publication P under A and a link of publication Q under B knows P's head and its siblings in A, and Q's head and its siblings in B. It can always order A and B by revision and check the key histories. It can relate P only if B's link is also of P, or if P's leaf is a sibling it holds in both (an author of two publications: then the path is the other publication's leaf). Proving that B extends A needs every one of A's publications in B: the whole entry list, from an author link, the pointer or a backup. So between links of different publications the outcome is normally `unverified`, never `conflict`. That is enough for a reader, because each edition's continuity is a publication-level question (MP2-124).

**Old links after the author publishes elsewhere.** A link to edition 5 of P carries the author head A1 from P's last publish. The author then publishes to Q, signing A2. The old link still verifies on its own: A1 is validly signed, P's head is its leaf, the edition is P's leaf. Nothing in it refers to A2. A reader holding both learns that A2 is newer (revision), that the author has A2.size publications, and Q's new head; it learns nothing about P from A2 unless P's leaf is among A2's path, in which case it sees P unchanged. Vector-style check in `author-compare.test.ts`.

**MP2-088, revised: what a reader remembers.** Per author: the newest verified signed author head with its key history and PublisherRecord (the one with the highest revision that is not in `conflict`; on a tie, the one held first). Per publication: the newest verified head, with the signed author head it came under, its `authorIndex`, `authorPath` and PublicationRecord2, so it re-verifies as evidence on its own. One author head says nothing about publications whose heads the reader has not seen, so rollback of a publication is detected against its own remembered head, never against the author head. A remembered author head is replaced by a newer one that is `extends`, `unverified` or `concurrent` with a higher revision; it is kept on `older`, `same` and `conflict`. A publication head is replaced only by MP2-087's rules.

### 22.7 Two devices

**MP2-126.** The passkey's blob has no compare-and-swap, so a browser may start from a stale state. Each browser keeps a base: the last author state it synced (the author head it signed, or the one it read from the pointer or adopted from a link). It publishes from a local state L built on that base. Before signing it compares L with any remote state R it holds that it did not start from (a pointer read at sign-in, an adopted link), and merges publication by publication (`mergeAuthorStates(local, remote, relate, seen)`):

1. A publication only one side has is taken. Equal leaves are taken.
2. Both heads held: MP2-060 decides, whatever the base. The head that extends the other is taken; `same` or `older` keeps the local one. When neither extends the other (both appended edition k+1), the head with the lower raw head hash is kept, and the other browser's editions after the fork point are republished on top of it as new editions (next sequence, `previous` the kept tip, same document and assets). Deciding by heads first is what keeps a stale remote from rolling a publication back: when this browser had already moved past where the remote started, the remote's head for that publication is `older` and is not taken.
3. A head missing: a leaf this browser once held and has since replaced (`seen`) is recognised as stale, and the other side's leaf is taken. Otherwise the local leaf is kept and the publication is reported in `needs`: the browser needs that publication's newest link to be current. A leaf alone never replaces a head, because a leaf cannot say whether it is older or newer.
4. Leaves are sorted by raw publicationId. Two publications created offline both enter at their sorted places; neither moves the other's identity, since a Head holds no position.

The pointer keeps the most recently published publications whole (MP2-129), so the publication another browser just changed normally arrives with its head, and rule 3 is the exception.

The merged state is an ordinary author head, with no special record or field. Its revision follows MP2-122. It is signed by that browser's next signature of any kind, so merging costs no extra prompt; until then the unsigned merged view is used locally. The merge is deterministic: the same three states give the same leaves whichever browser runs it (property test over 300 random histories in `author-compare.test.ts`, half of them with this browser already ahead of where the remote started: no publication either side had is lost; every side's editions survive except at a reported fork; a fork is reported exactly when neither side's history of a publication extends the other's; the result is the same from either side).

A signed author head is stale once its base has moved on that browser (anything else committed in between): it is discarded and the publish signs again, one more prompt. If the base has not moved, committing the same signed head again is idempotent. A stale head never handed out is evidence of nothing; one that was handed out stays valid and is only `concurrent`.

What the screen says. At sign-in or adoption, when R differs: "This passkey also published from another browser. Your next publish includes both." On a publication fork: "Edition N of <title> was published from two browsers. The other browser's edition stays N and yours becomes N+1. Links you already shared still open." When a head is needed: "Open the newest link of <title> from your other browser to continue it here." A reader sees nothing of `concurrent`: each link verifies on its own.

### 22.8 Privacy

A link reveals: the author's publication count (`size`); the author head's revision and `createdAt`; and the sibling hashes on its path. A Studio revision taken from the clock (MP2-122) reveals the time of signing, which `createdAt` already shows, and no count. Because a link carries the author head of its own publication's last publish, it reveals nothing the author did later. Two links of different times reveal, to a holder of both, whether sibling hashes changed between them: that some publication changed, never which or how. One publication alone reveals nothing beyond its own head. Opting in to more is the author link (22.11): every head, and optionally every PublicationRecord2, so a holder can list the publications by name. It is the author's front page and its own choice, like the sidecar.

### 22.9 The author pointer, format 2

**MP2-129.** The value written to the passkey's large blob is one format byte, 2, then raw DEFLATE with dictionary 1 of a CBOR array (section 21.2's subset), inflated to at most 64 KiB:

`[[revision, size, createdAtMs], frame, kept, leaves, cover]`

- The first member is the current author head's own fields. With the publisherId and authorityHash from the frame, and the root computed from what follows, it rebuilds the unsigned author head byte for byte, so its hash can be compared with any held signed author head (`pointerAuthorHead`).
- `frame` as section 21.8: `{records: [P, Q…], authorityChain}` or the identity form `{records: [Q…], publisherId, authorityHash}`, with each kept publication's PublicationRecord2 in `kept` order.
- `kept`: per publication kept whole, `[index, revision, size, createdAtMs, last, oddLeaf, peaks]`: its leaf index, its head's revision, size and createdAt, the last edition's record hash and the right edge of its edition tree (section 21.8's rules for `last`, `oddLeaf` and `peaks`). Its Head, and so its leaf, rebuilds from these and its record (`pointerHead`). Kept publications MUST be in publicationId order by index.
- `leaves`: `[index, leaf]` for publications not kept whole.
- `cover`: the hashes of the fewest complete, power-of-two-aligned subtrees covering every other index, left to right; their ranges follow from `size` and the indexes already listed (`AuthorTree.coverRanges`). A cover that does not match is INVALID_JSON.

`packAuthorPointer(state, budget)` fills the budget in this priority: the identity, the author head's fields and the cover (always); the PublisherRecord and key history; publications whole in the order given (most recently published first); then leaves of the rest. `unpackAuthorPointer` returns the pointer, the author head and its hash, and freshness against the held author head (`new`, `newer`, `older`, `same`, `concurrent`), and per kept publication against its held head. What a browser can do from the pointer alone: rebuild the author root; publish to any kept publication (tested: each of three publications, the last or not, gives a link that verifies). A leaf-only publication is taken up from its newest link: its head must hash to the leaf (`AuthorTree.identify`, which also checks the publicationId fits that place in the order), and from then on it can be published to (tested). A publication inside the cover cannot be continued from the pointer. Creating a publication inserts a leaf at its sorted place, so it needs every leaf with its publication named: a pointer with leaves or a cover refuses it with a typed error ("this browser holds only part of this author's publications") until the browser has taken up every leaf-only publication from its link. The pointer does not carry publicationIds with leaves: that would cost 32 more bytes per leaf for a step (creating a publication on a new browser) that the newest link of each publication already allows. Two entries for one index, or a cover the known leaves do not call for, is INVALID_JSON.

### 22.10 Pack format 2

**MP2-131.** Pack format 2 is section 21 with these changes; format 1 is refused as UNSUPPORTED_VERSION. Members 64 `authorHead`, 65 `authorIndex`, 66 `authorPath` are added. Shapes 15 (Head), 16 (Link) and 17 (PublicationLink) are replaced by the revised member sets: 15 `createdAt, kind, publicationHash, publicationId, publisherId, revision, root, size, v`; 16 `authorHead, authorIndex, authorPath, authorityChain, authorization, head, kind, path, records, sidecar, v`; 17 the same without `path`. Shape 19 is AuthorHead: `authorityHash, createdAt, kind, publisherId, revision, root, size, v`. Derivations (MP2-105) change: rule 4 becomes `authorHead.publisherId = P.publisherId`, `authorHead.authorityHash` = record hash of the last C body, `H.publisherId = P.publisherId`, `H.publicationHash` = record hash of Q, `H.publicationId = Q.publicationId`; after `H.root` (rule 5), `authorHead.root` = the root from H's head hash at `authorIndex` with `authorPath`; rule 6's commitment for `authorization` is the author head hash. Dictionary 1 is unchanged: the new kind and member names are a few bytes once each. So a link's author material costs its revision, size, createdAt, index and path hashes, about 14 bytes plus 32 per path hash.

### 22.11 The author link (designed, not built)

An AuthorLink (`kind: "author-link"`) would carry the signed author head, the key history, `heads` (every Head in leaf order, so the root is recomputed and derived) and `records` (the PublisherRecord, and any PublicationRecord2s the author chooses to name). It lists the publications by count and, with records, by name, and lets the author adopt every publication's leaf and head from one link. Verification: steps 1 to 5 of MP2-127, then the heads strictly ascending by publicationId (INVALID_PROOF otherwise), the root recomputed equal to `authorHead.root` (INVALID_PROOF), and each carried record named by a head (SCHEMA_INVALID). It is not built in this step: the owner's priority defers publication links and indexes, and adoption works from the pointer and from edition links. Its measured size is in 22.12.

### 22.12 Sizes and time

Measured by `bun factory/protocol-v2/author/measure.ts` (`author/results.md`; seeded, so runs repeat exactly) with software-key fixture proofs through pack format 2, and the author head's revision a clock value as MP2-122 recommends; a real credential id is 16 to 64 bytes, so a real link is up to 48 bytes larger. Today's form is base 54ebf43 over the same corpus (it reproduces section 21.9).

| Edition link, 250 words | Today | 1 publication | 5 publications | 50 publications |
| --- | --- | --- | --- | --- |
| 1 edition: packed B / URL characters | 1,651 / 2,235 | 1,671 / 2,261 | 1,788 / 2,417 | 1,901 / 2,568 |
| 200 editions | 1,880 / 2,540 | 1,900 / 2,567 | 2,016 / 2,721 | 2,131 / 2,875 |
| Author path hashes | | 0 | 3 | 6 |

The author material costs 20 bytes at one publication (with a clock revision; 14 with a small one) and about 38 bytes per path hash after packing.

| Author pointer | Every publication whole | In 960 B | In 2 KB | In 4 KB |
| --- | --- | --- | --- | --- |
| 1 publication, 1 / 200 / 2,000 editions | 501 / 576 / 686 B | all | all | all |
| 5 publications, 1 edition each | 1,203 B | 3 whole, 2 leaves | all | all |
| 5 publications, 200 each | 1,560 B | 2 whole, 3 leaves | all | all |
| 5 publications, 2,000 each | 2,079 B | 1 whole, 4 leaves | 4 whole, 1 leaf | all |
| 50 publications, 1 each | 8,303 B | 1 whole, 1 leaf, cover | 6 whole, cover | 19 whole, 2 leaves, cover |
| 50 publications, 200 each | 11,723 B | 1 whole, cover | 4 whole, 3 leaves, cover | 13 whole, 2 leaves, cover |
| 50 publications, 2,000 each | 16,852 B | 1 whole, cover | 3 whole, 2 leaves, cover | 8 whole, 8 leaves, cover |

Every publication's leaf alone is 33 B packed, so 50 leaves are about 1.65 KB plus about 300 B of identity: they fit 4 KB with whole publications to spare, and 2 KB only without any publication whole. The priority keeps whole publications first, since they continue directly.

| Author link (generic frame) | Heads only | With names | With names, after 22.11's derivations (estimated) |
| --- | --- | --- | --- |
| 1 publication | 848 B | 959 B | 863 B |
| 5 publications | 1,322 B | 1,701 B | 1,349 B |
| 50 publications | 6,271 B | 9,300 B | 6,068 B |

Verification of an edition link, inspectLink over the URL form (unpacking with every derivation, parsing, both signatures, both paths), Bun on this Mac, median of 9 runs after 2 warm-ups: 1.2 to 1.7 ms at 1, 5 and 50 publications, at 1 and 200 editions, with no trend in the number of publications. The author path adds at most 16 SHA-256 calls when verifying and 16 when deriving the author root; the time is the two signatures (the authority approval and the author head) and the unpack.

### 22.13 The cost of decision 1, and reversing it

Every edition link now depends on author-level structure: the author head, the author path, and the author's whole key history. The strongest argument against one signature is scope. A signature over the author head asserts the state of every publication at once, so no key can be limited to one publication. An agent credential that may publish only publication X (HUMAN-AGENTS.md) would, with this design, sign author heads that also restate every other publication's head, and a compromised or careless one can put a rolled-back or forked head of another publication into a signed author head. With per-publication signatures, a key scoped to X could sign only X's heads. Second: benign concurrency becomes visible at the author level (`concurrent`), and readers holding links of two publications learn, through sibling hashes, that something changed.

To reverse it later: a Link would carry a signed publication head again (`authorization` over the Head, purpose `head`), with the author head made optional (`authorHead: null`), and a scoped key would be an AuthorityRecord key carrying the publicationIds it may sign. That is a new Link shape and pack format 3; existing links keep verifying under format 2. Keys scoped per publication could also be added without reversing, as a rule in MP2-127 step 6: the author head's signer must be allowed to sign every leaf that changed, which a verifier can check only with both trees, so it would bind only publishers and pointers, not readers.

### 22.14 Migration

**MP2-128.** `migrateAuthor` builds the first author head over every publication the browser holds, deterministically from the records alone, signed with one prompt:

- Version 1 publications migrate as section 14, each head taking one shared `createdAt`: the newest edition's across all of them, or the PublisherRecord's when there is none.
- Version 2 publications from the per-publication signed heads built before this section keep their head's fields, minus `publisherHash` and `authorityHash`; the old head signature is dropped, and the first author head authenticates them.
- Leaves are ordered by raw publicationId; the author head's revision is 1, its `createdAt` the newest of the heads', its `authorityHash` the current chain's last body.

Two browsers holding the same records therefore build byte-identical unsigned author heads, so if both sign, the two are `same` (tested: three publications given in either order). With different subsets, each signs a different first author head; they are `concurrent` and merge by MP2-126.

### 22.15 Limits, codes and vectors

New limits (`policy.json`, `LIMITS2`): `authorSize` 65,536 publications, `authorPathHashes` 16. No error code is added. An independent verifier needs this section, sections 3 to 21 as revised here, `protocol-v2.schema.json` (Head, AuthorHead, Link and PublicationLink revised), `policy.json`, and `vectors/` (all regenerated: `head.json` holds the author head and its invalid proofs; `records.json` its hash; `link.json` a link under five publications and the author mutations; `pack.json` and every `url` in pack format 2). The protocol package's tests consume every vector, reproduce every URL byte for byte, and reach the model's verdict on every link (`link.test.ts`, differential). Not built: the author link (22.11), and the merge's republishing of a losing fork's editions, which is the publisher's (core's) work over `mergeAuthorStates`' `forks`.

### 22.16 One passkey in two browsers, as built (2026-11-22)

Four rules the Studio screens found missing (`factory/handoff/v2-screens.md`, engine findings), fixed in the engine where the state first went wrong. Tests: `packages/core/test/v2/two-browsers.test.ts` (software-key signer, simulated passkey), `tests/e2e/v2-studio.ts` (Chromium's virtual authenticator).

1. **Held editions survive a newer head.** Taking another browser's head (MP2-126, a pointer or a link) or a fork's kept head keeps what this browser holds of the leaves the two heads are proven to share: all of the older head's when the newer one extends it, those up to the fork point after a fork. A log's `held` is now: rows for every sequence from `from + 1` to `size` that no held piece stands for, and pieces (aligned complete subtrees) for the rest, before `from` or after it. So an edition this browser published stays shareable: its inclusion path under the new head is derived from its own rows, the pieces and the new head's right edge, and link.export self-inspects it as before. This needs no new stored trust: every row is this browser's own, every piece is derived from the new head's edge, the newest edition's leaf and the rows the relation proved shared, and nothing outlives a fork. Exporting under the author head an edition was last published under was rejected: after a fork that head can be the losing branch, and a reader holding both would see a conflict. Backups carry exactly the held rows.
2. **A covered publication waits for its place.** A link of a publication the author tree holds only inside a covered range (MP2-129) is stored and waits (`AuthorRow.unknown.waiting`) instead of being refused. It is placed when what the browser holds proves it: its head equals an unnamed leaf its order allows, or a run of unknown places between two known publications holds exactly as many waiting publications, in publicationId order, and every unnamed leaf and covered range of the run hashes to what they give. Nothing is placed on order alone. A waiting publication cannot be published to (`author-tree-partial`); one whose head does not match its place is listed in `needs`. Once every place is known the tree is whole and publications can be created again. `AuthorTree.partial` accepts any node of the RFC 9162 split, so a link's audit path at an author size that is not a power of two is a partial tree (a browser holding nothing could not take up such a link before). A value cannot carry such an incomplete node (MP2-129 covers are complete subtrees), so a browser holding one offers no value with its signatures and reports its copy `unsupported` until it learns the leaves under it.
3. **No write over a passkey copy this browser is behind.** The author row's passkey state gains `ahead`: the last value read held something this browser could not take (refused, damaged, too large to hand over, a publication that needs its newest link, places it cannot name) and the tree this browser holds is not the one it describes. While `ahead`, no signature offers a pointer, and publisher.sign is not offered for the copy. The next read taken whole settles it to `current` or `stale` as before. A browser that took a partial value as it is (its unknown places kept) holds that value's tree, so its copy is `current`. A browser that holds nothing has nothing to sign and reports `current`. A permanently unreadable value is never rewritten from that browser; another browser's signature, or a restored backup, replaces it.
4. **A settings change waits for one Sign.** `needsSignature` is true for a held publication whose local settings differ from its head (a rename), and false while this browser cannot sign it (a remote leaf only, or waiting for its place). publisher.sign signs every such change and anything else waiting in one prompt. A publication with no edition is not in the author tree: its settings go into its first edition's head, and other browsers learn of it then.

Relating two heads (MP2-060 as far as one browser proves it) gains one case: a newer remote head extends the held one when the held tree followed by the remote's own leaves after it (its newest edition, the edition that edition names as `previous`, its rows and pieces that start there) gives the remote root. A link two editions ahead is therefore provable from the link alone. A value two editions ahead is provable only when its peaks after the held size determine them (for example 4 to 6); otherwise the publication needs its newest link.

## 23. Editions carried by the passkey (2026-11-22)

The owner, after testing on two real devices: "Publications carried over but not posts". Before this section the passkey's value (MP2-129) held pointers only: heads, hashes and counts under a fixed 900-byte budget, so a second device listed "No. 1–2 · in links already shared" with no title and no text. Now the value also carries the editions themselves, newest first, as far as the passkey's capacity allows, and a second device shows them and, after one signature, shares them. Nothing else changed: no server, no store, no chain. Code: `packages/protocol/src/v2/author.ts` (format 3), `packages/core/src/v2/pointer.ts` and `merge.ts`, `apps/web/src/studio/capacity.ts`, `passkey-value.ts`, `shelf.ts`. Numbers: `bun factory/protocol-v2/measure-carry.ts` (`carry-capacity.md`, `carry-capacity.json`).

### 23.1 The value, format 3

**MP2-140.** The value is one format byte, 3, then raw DEFLATE with dictionary 1 of the CBOR array (section 21.2's subset), inflated to at most 8 MiB (MP2-101's file bound):

`[[revision, size, createdAtMs], frame, kept, leaves, cover, editions, content]`

The first five members are MP2-129's, unchanged. Format 2 is refused as UNSUPPORTED_VERSION, which section 23.4 treats as a value that is not ours (MP2-144).

- `editions`: one entry per entry of `kept`, in the same order: null, or `[from, previous, peaks, entries]` for that publication's editions `from + 1` to its size, oldest first. `previous` is the record hash of edition `from` (null when `from` is 0); `peaks` are the peaks of the first `from` leaves, and when `from` is odd the last of them is the leaf of `previous` and is not carried (MP2-110's rule for `last`). Each entry is `[createdAtMs, title, documentHash, assetHashes, sourceHash, publicationHash]`, with `publicationHash` null when it is the hash of the publication record `kept` names. Everything else of the EditionRecord derives from its place: `v`, `kind`, `publisherId` (the frame's), `publicationId` (the record's), `sequence` (`from` + its position), `previous` (the record before it, or `previous`).
- `content`: the records the carried editions name, each once, in packing order: `[0, html]` a DocumentRecord (`text/html`, `manifest-html/1`), `[1, text]` a SourceRecord (`text/markdown`, `manifest-markdown/1`), `[2, media, width, height, byteLength, data]` an AssetRecord (media 0 `image/png`, 1 `image/jpeg`, 2 `image/webp`), `[3, frame]` an older PublicationRecord2 as its own frame. A document or image two editions name is written once; the publisher record, key history and each publication record are written once for all editions, in the frame.

**Reading** (`unpackAuthorPointer`), after MP2-129's checks: each carried EditionRecord is rebuilt and parsed (SCHEMA_INVALID); appending their record hashes to `peaks` must give exactly the publication's carried right edge, and the last must be its `last` (INVALID_HASH otherwise, so no title, date or hash can change without changing the head the value names); each content record is parsed and hashed and must be named by a carried edition, once (INVALID_JSON otherwise); the CBOR must be the one the packer writes for the value it holds (compared before DEFLATE). Vectors: `packages/protocol/test/v2/carry.test.ts`.

### 23.2 What is kept when space runs out

**MP2-141.** `packAuthorPointer(state, capacity)` keeps, in this order: MP2-129's priority (identity, author head and cover; publisher record and key history; publications whole, most recently published first; leaves); then **every carried publication's edition records**, newest first across publications (each publication's newest run, merged by `createdAt`); then **their texts** (document, source, an older publication record), newest first; then **their images**, newest first. An edition is whole when every record a link of it needs is in the value. The largest prefix that fits is found by trying everything first and then bisecting, about twenty encodings at 1 MB (250 ms in Bun, 23.6). Titles come before any text because a title costs about 55 bytes (its 32-byte document hash does not compress) and a 250-word text about 820: at 128 KB the value lists 2,337 editions by title or carries 147 whole.

A browser offers what it holds: for each publication the newest run of editions whose rows and records it stores, cut from the front until the peaks before it are known, with the documents, sources, images and older publication records it stores. Publishing reads at most capacity / 32 rows, since a carried edition costs at least its document hash; so the cost of a publish is bounded by the passkey, not the history.

### 23.3 Capacity, learned per passkey

**MP2-142.** Studio keeps per credential id (`capacity.ts`, public like the id): `proven`, the largest value known to fit (one read back exactly as this browser wrote it, by length and FNV-1a hash, or any value of ours read from the passkey); `refused`, the smallest value refused (`largeBlob.written === false`) or cut short (read back shorter than written, the same bytes from the start, and no longer a value: amended 2027-01-01, since shorter bytes that were not this browser's write lowered the offer and left "Save" disabled after "Replace"); and `last`, what this browser wrote. No prompt is spent to learn any of it: every number comes from a write a signature made anyway, or a read at sign-in or unlock.

The next write is offered: with no refusal, the tier above `proven`, at least 128 KB (written and read back on the owner's iPhone, Safari 18.7 with iCloud Keychain); after a refusal, the largest tier below it but never less than `proven`, and less than `proven` only once this browser was itself refused at that size. Tiers: 512, 768, 896 bytes, then 1 KB doubling to 4 MB. A refusal at 960 bytes or less on a passkey of unknown support marks it as storing nothing, as before. After a refusal, eight writes read back intact offer the refused size once more, so one passing refusal does not pin a passkey small.

Chromium refuses the whole `get()` with NotSupportedError when a write is larger than the authenticator says it holds (its virtual authenticator from about 4 KB). Studio then asks once more without the write, so the signature the writer asked for completes, and offers at most 2 KB next. That is the one case of a second prompt, once per such refusal; it was measured only with the virtual authenticator.

**Two devices, one synced value, different capacities.** A browser never offers less than the largest value of ours it has read from that passkey, so a device whose platform writes less does not cut down what a larger device wrote, until its own write at that size is refused. Then it writes the largest value it can: it is the successor (the `ahead` rule of 22.16 still forbids any write while it holds less than the value), and otherwise its signatures would never reach the passkey. The larger device writes its larger value again at its next signature. A value of ours read larger than a refused size clears the refusal, since the passkey has just shown it holds more.

The virtual authenticator in the journeys holds about 1 KB for every credential together; the journey sees a 128 KB offer refused and the next signature write 844 bytes (23.6).

### 23.4 Taking the value in

**MP2-143.** `publisher.merge` stores a carried edition only after the protocol has checked it against the head the value names (23.1), and only as a whole edition when its document passes the same content policy a link's document does (inert HTML, exactly the images the edition names) and every record a link needs was carried. The newest run of whole editions becomes the log's held rows (`held.from` before it, with the peaks there, so `link.export` derives each one's path). Carried editions before that run are stored as rows below `held.from` with their records only: listed by title and date, never shared from here. The peaks before them are kept among the log's pieces, so this browser's own next value carries them on: a browser that read a value passes on every edition it listed (`carry.test.ts`, "B passes on what it took"). An offered run must name each edition before it and rebuild the head's right edge, or it is cut. Rows from a value are never written over a stored row of another edition.

What this check proves, and what it does not. The value is unsigned (MP2-129): the check proves each carried edition is consistent with the head the value names, which an author head signed in that same ceremony covers, but a value forged by someone able to write the author's passkey on the Studio origin would be self-consistent. Nothing from a value is shareable until this browser's next signature covers its head (`link.export` refuses `head-unsigned`), and a backup refuses an unsigned head restored from a value (`backup-log-unsigned`), as for a pointer-only head before. This is listed for independent review.

**MP2-144. A value that is not ours.** A value that does not read as a pointer at all (damaged, cut short by the passkey, an older format, another tool's bytes such as the probe's) holds nothing this browser could lose: the passkey's copy is `stale`, so the next signature writes over it (`current` in a browser that holds nothing). Only a value that reads as ours and holds something this browser cannot prove it supersedes leaves the copy `ahead` (22.16 rule 3). Tests: `two-browsers.test.ts` ("a passkey value that is not a pointer at all").

### 23.5 Screens

Home lists every edition the browser holds a record of, newest first, with its title and date. One whose text and images are held offers Copy link, Open and Download file once its head is signed; before that, home's one "Sign" signs it (one prompt). One known by title and date only shows no actions, and its number joins the existing line "No. 1–2 · in links already shared". "Write a new edition from this" still follows a draft that says what the edition says; on a second device there is none, since Studio publishes without the source record. No new sentence was added.

### 23.6 Measurements

`bun factory/protocol-v2/measure-carry.ts`: real records (the vectors' software-key publisher, 16-byte credential id), prose from this repository's Markdown compiled by the real compiler (each post distinct; dictionary 1 was trained on other text), packed by `packAuthorPointer` and read back by `unpackAuthorPointer` in the same run; in every cell a changed title was refused and the newest whole post opened as a link that verified. Whole: an author with exactly that many posts, spread over the publications, has every one carried with its text.

| | 1 KB | 4 KB | 16 KB | 64 KB | 128 KB | 256 KB | 1 MB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 250-word posts whole, 1 publication | 0 | 3 | 20 | 73 | 147 | 281 | 1,195 |
| 100 words | 0 | 7 | 36 | 130 | 263 | 507 | 2,259 |
| 1,000 words | 0 | 0 | 5 | 22 | 46 | 89 | 368 |
| 3,000 words | 0 | 0 | 2 | 8 | 17 | 31 | 129 |
| 250 words and one 3.3 KB image | 0 | 0 | 3 | 17 | 33 | 68 | 270 |
| titles and dates only | 9 | 67 | 285 | 1,165 | 2,337 | 4,681 | 18,741 |

512 KB: 603 whole 250-word posts. 50 publications cost a fixed part of 6,188 bytes (1 publication: 464) and then hold within 1% of the same number of posts once 50 posts fit. **Bytes per 250-word post after the first: 876** (463 at 100 words, 2,847 at 1,000, 8,087 at 3,000, 3,871 with an image), title and date included. The texts compress 3.08 times against their compiled HTML. **Images:** an encoded image does not compress, so a 3.3 KB photograph costs its own size; images come last, and an edition whose image did not fit is listed by title and date and opens from its link.

What the packing buys, 1 publication, 250 words: the value holds 147 whole posts at 128 KB and 1,195 at 1 MB; the same posts as separate edition links (each repeating the publisher record, key history, publication record, author head and its signature) hold 54 and 440. Dictionary 1 adds one post at 16 KB and nothing from 64 KB up, because DEFLATE's 32 KB window loses the preset dictionary after the first 28 KB of the stream; per post the cost rises from 786 bytes at 16 KB to 876 at 1 MB for the same reason. Packing takes at most 250 ms and unpacking 176 ms at 1 MB (Bun on this Mac; a phone is several times slower).

**Not taken:** deriving a carried edition's `documentHash` from the carried document (32 bytes per whole post, 4%), at the cost of a second rule for every entry.

### 23.7 What real devices must still settle

- The largest value an iCloud Keychain passkey takes: 131,072 bytes was written and read back on the owner's iPhone with no refusal; the probe now searches to 4 MiB.
- Whether a large value syncs to the owner's other Apple devices, and how quickly; the 900-byte pointer did.
- Google Password Manager's limit, and what happens when an Android or Windows device signs with an iCloud passkey over hybrid transport.
- Packing and unpacking time on a phone at 1 MB, and the IndexedDB reads before the prompt: at 128 KB a publish reads up to 4,096 rows and their records before `credentials.get()`, and Safari may refuse a prompt that has lost the tap's activation.
- What Safari and iCloud Keychain do with a write over their limit: report `written: false`, fail the whole `get()`, or cut the value. Each is handled; none has been seen on a real device.

## 24. Publication keys: one passkey for the identity, one per publication (2026-11-22)

The owner asked: "Can we create linked passkeys? So one for 'identity' and then sub keys for publications? Then each publication could get its own store". Then: "So identity, stores the list of all publications. Each publication stores its entries." Then, on expiry: "the expiry clock the same. For the link and for the storage. No need to complicate things with multiple expirations."

This section is a design. Nothing in the engine or the screens changes with it. Evidence:

- `factory/experiments/publication-keys/results.md`: 23 WebAuthn checks in headless Chromium with CDP virtual authenticators, written by `run.ts`. This is virtual-authenticator evidence. It is not a real passkey, provider, picker or sync.
- `factory/experiments/publication-keys/sizes.md`: sizes measured with software-key fixtures, written by `bun factory/protocol-v2/publication-keys.ts`.
- `factory/experiments/publication-keys/README.md`: the owner's device checklist (24.6).

### 24.1 The shape, and the one it beat

**Chosen (A): delegated publication keys.** The identity passkey holds the publisher's key history, as today. Each publication has its own passkey. The identity signs one **delegation** per publication. A delegation names that publication and its key, and its scope is that one publication. The publication key signs that publication's heads, and its stored value holds that publication's entries. The identity's stored value holds the list of publications. Publishing is one prompt with the publication's key, which signs and writes together. The identity is prompted only to add a publication, close one, re-key one, or hand one to someone else.

**Rejected (B): one author head, with publication passkeys used only for storage.** Section 22 stays as it is. The identity signs the author head on every publish, and each publication passkey holds only that publication's entries. A write needs exactly one allowed credential, and the assertion is the identity's, so the identity cannot also write a publication's value. Every publish therefore takes two prompts: identity sign, then publication write. No key is limited to one publication. B keeps today's links and gains only storage.

**Also rejected (C): publication keys as active keys in the identity's key history, each with a scope list.** Version 1 section 4 caps `activeKeys` at 8 and the chain at 32 transitions. That caps an author at about 7 publications and 32 additions ever. Every link would also carry every key the author ever added.

| | Today (section 22) | A, delegated keys | B, storage-only keys |
| --- | --- | --- | --- |
| Prompts to publish | 1 | 1 | 2 |
| What one stolen or lent key can do | everything | sign and overwrite one publication | everything (the identity signs); a publication key alone can overwrite one store |
| What a link carries above the edition | author head, author path (0 to 16 hashes), key history | delegation chain (normally 1), key history | as today |
| Link, 1 edition, 1 / 5 / 50 publications (24.7) | 1,671 / 1,787 / 1,901 B | about 1,934 / 1,939 / 1,939 B | as today |
| What a link reveals about other publications | their count and sibling hashes | nothing | as today |
| Revocation | retire the identity key | re-key or close one publication, from a chosen head | retire the identity key |
| Two devices | author-level merge (MP2-126) and publication forks | publication forks only, per publication; the list is a union | as today |
| Losing one passkey | loses everything | a publication key: re-key with the identity. The identity: publications keep publishing, but none can be added or re-keyed until a second identity key exists | as today, plus that publication's store |

A wins on what the owner asked for: one prompt per publish, a key that can do harm only inside its own publication, and a store per publication. It also produces a link that stays the same size as the author's publications grow. What it costs is in 24.10.

### 24.2 Records

**MP2-150. Delegation.** The identity's grant of one publication to one key. Its hash is SHA-256 of `manifest:delegation:1`, NUL and the canonical Delegation.

```json
{ "$id": "Delegation", "type": "object", "additionalProperties": false,
  "required": ["v", "kind", "publisherId", "publicationId", "authorityHash", "epoch", "previous", "key", "from", "createdAt"],
  "properties": {
    "v": { "const": 2 }, "kind": { "const": "delegation" },
    "publisherId": { "$ref": "…/Hash" }, "publicationId": { "$ref": "…/Hash" },
    "authorityHash": { "$ref": "…/Hash", "description": "The identity AuthorityRecord the approving key is active in" },
    "epoch": { "type": "integer", "minimum": 0, "maximum": 32 },
    "previous": { "oneOf": [{ "type": "null" }, { "$ref": "…/Hash" }], "description": "Hash of epoch - 1; null exactly at epoch 0" },
    "key": { "oneOf": [{ "type": "null" }, { "$ref": "…/KeyDescriptor" }], "description": "null closes the publication" },
    "from": { "oneOf": [{ "type": "null" }, { "type": "object", "required": ["revision", "headHash"], "properties": { "revision": { "type": "integer", "minimum": 1 }, "headHash": { "$ref": "…/Hash" } } }],
              "description": "null exactly at epoch 0: the last head signed under epoch - 1 that stays valid" },
    "createdAt": { "$ref": "…/Timestamp" } } }
```

A **SignedDelegation** is `{ body, approval }`. `approval` is a WebAuthnProof2 with purpose `delegation`, made by a key active in `body.authorityHash`, with `commitmentHash` set to the delegation hash. A publication's **delegation chain** runs from epoch 0 to its newest epoch, each epoch naming the one before by hash. A chain holds at most 33 delegations, the same bound as the key history.

**MP2-151. Proof purposes.** WebAuthnProof2's purposes become `["authority", "key-accept", "snapshot", "delegation", "publication-head"]`. `author-head` is withdrawn. A `publication-head` proof's commitment is the Head hash (MP2-120's Head, unchanged), and its key MUST be the newest held delegation's `key` for that publication. A head proof can never satisfy a delegation, and a delegation proof can never satisfy a head.

**MP2-152. Link, format 3.** `{ v, kind: "link", delegations, authorization, authorityChain, head, records, path, sidecar }`. `delegations` holds the chain from epoch 0 to the epoch whose key signed `authorization`. `authorityChain` runs from epoch 0 to the newest `authorityHash` any of those delegations names. A PublicationLink is the same without `path`. The author head, `authorIndex` and `authorPath` are gone, and so are `AuthorHead`, MP2-121, MP2-122, MP2-125 and MP2-129. Nothing has been deployed, so the old forms are deleted rather than kept beside the new ones.

**MP2-153. Entry expiry.** An entry is an edition. The EditionRecord gains `expiresAt`: null (never expires) or a Timestamp later than its `createdAt`, so the record's `v` becomes 2. PublicationRecord2 gains `expiry`: null (forever) or a duration in seconds, one of 86,400, 604,800, 2,592,000 or 31,536,000. Studio fills each new edition's `expiresAt` from the publication's `expiry`, unless the writer chose otherwise in the publish dialog. The value is fixed once signed, because it is part of the leaf. Only `expiresAt` binds. `expiry` is only Studio's default.

### 24.3 The walk from a link to the identity

Each step is a digest or a signature:

1. The edition record hashes to a leaf, and the leaf is in `head.root` through `path` (digest; MP2-021).
2. `head` hashes to the `publication-head` proof's commitment, and the proof verifies under `delegations[k].key` (signature).
3. Each delegation has `publicationId` equal to `head.publicationId` and `publisherId` equal to `head.publisherId`. Each epoch i > 0 names epoch i - 1 by hash (digest). Each `approval` verifies under a key active in the AuthorityRecord its `authorityHash` names (signature).
4. Every `authorityHash` named is the hash of a body in `authorityChain` (digest). The chain verifies from epoch 0 (signatures; version 1 section 4).
5. Epoch 0 names the PublisherRecord, and its founding key gives `publisherId` (digest; MP2-031).
6. The head's PublicationRecord2 recomputes `publicationId` from `publisherId` and its seed (digest; MP2-032).

What the reader proves: this entry is in a head that was signed by a key the publisher with this fingerprint delegated for this publication. Two links of different publications show the same fingerprint, which is how a reader sees that both belong to one author. A link says nothing else about the author's other publications. The verification order (MP2-127) becomes: bounds, key history, delegations (step 3, before the head proof), head proof, head and publication record, entry, then expiry (24.8). Codes: a delegation for another publication or publisher, a broken chain, or a `from` violation is INVALID_PROOF. An approving key that is not active is INVALID_AUTHORITY.

**MP2-154. Re-key and close.** Epoch k + 1 names the last head, `from`, that the epoch-k key signed and that stays valid. A verifier holding epoch k + 1 accepts a head signed by the epoch-k key only when its revision is below `from.revision`, or equal to it with the same hash. It accepts a head signed by the epoch-(k + 1) key only when its revision is above `from.revision`. A `null` key closes the publication: no later head is valid for a verifier holding that epoch. This orders a retired key's heads by the publication's own revisions, not by timestamps (the FIP-7 lesson in `factory/research/farcaster.md`). Revocation reaches only readers that receive the newer delegation, either in a later link of that publication or in a file. A reader holding only older links keeps accepting heads up to whatever it holds. Studio puts the newest chain into every link it makes.

### 24.4 The stores

**Identity value** (format byte 4; CBOR then raw DEFLATE with dictionary 1, as section 21):
`[frame, publications]`
- `frame`: the PublisherRecord and key history.
- `publications`: per publication, `[publicationId, credentialId, delegationHash, title, holder, pending]`, ordered by publicationId.
  - `holder` is 0 when the author's own devices hold the key, and 1 when a helper holds it (24.5).
  - `pending` is null, or the unsigned Delegation body and PublicationRecord2 of a publication whose newest delegation has not yet reached its own value (24.4, below). This is about 400 B, and only until that publication's next publish.

The value is not signed. Every entry is checked when it is used: the credential answers, its value holds the chain, and the newest delegation hashes to `delegationHash`. A tampered list can hide a publication but cannot forge one. The value cannot hold the signature made in its own ceremony, so the signed delegations live in each publication's value and in that publication's links, not in the identity value.

**Publication value** (format byte 5): section 23's pointer for one publication, plus:
- that publication's delegation chain;
- the key history;
- the identity's credential id;
- a sorted list of the sequences of expired entries.

Section 23's ordering applies inside it. A pick of any passkey at sign-in leads to everything. A publication value names the identity's credential, and the identity value names every publication's credential.

**When a new publication has no value yet.** Creating a publication writes the identity value in the ceremony that signs the delegation. That value cannot hold the signature, so it holds the delegation body and the PublicationRecord2 as `pending`. The signed delegation reaches the publication's value only at the first publish. Until then, another device sees the publication in the list. It can publish to it after one identity prompt, which signs the `pending` body again. A re-key leaves `pending` the same way. A publication with no edition is not visible to readers, as today (22.16 rule 4).

**MP2-155. User handles and names.** `user.id` is one kind byte (`I` or `P`) followed by 16 random bytes. The kind is how a sign-in knows what it picked. Each key MUST have its own handle: a second create with the same `user.id` replaces the first. This was proven on the virtual authenticator and is on the owner's checklist for iCloud.

| Passkey | `user.name` | `user.displayName` |
| --- | --- | --- |
| Identity | Publisher | Publisher |
| Publication | its title, for example Field Notes | its title |

A rename calls `PublicKeyCredential.signalCurrentUserDetails` at the moment the change is signed, which costs no prompt. Closing a publication calls `signalUnknownCredential`. `excludeCredentials` MUST NOT name sibling keys: it excludes the whole authenticator, so naming the identity refuses the create (proven, InvalidStateError). After five publications, the device's passkey list under the site reads: Publisher, Field Notes, Recipes, Letters, Garden, Night Walks. That is acceptable. It reads as one site with six accounts, and every entry is something the author made and named. The cost is the first sign-in on a new device: its list offers all six. Any choice works, because each value leads to the rest.

### 24.5 What a person does

| Action | Today | A | B |
| --- | --- | --- | --- |
| First visit, through the first published entry | 3: create, confirm, publish | 5: create identity, sign key history, create publication key, identity signs delegation and writes the list, publish (sign and write) | 5: create identity, sign key history, create publication key, then 2 to publish |
| Start another publication | 0, then publish | 2: create its key, identity signs and writes the list; then 1 to publish | 1: create its key; then 2 to publish |
| Publish an entry | 1 | 1 | 2 |
| Rename a publication, or change its expiry default | 1 (publisher.sign) | 1 with the publication key, or 0 if it waits for the next publish | 1 |
| An entry expires | 0 | 0. Each device prunes its own copy at its next unlock or read after the expiry (24.8). The passkey value is rewritten at that publication's next publish, which writes anyway | 0, written at the next publish |
| New device: sign in | 1, and every publication arrives | 1, and the list arrives with titles | 1 |
| New device: open each publication | 0 | 1 per publication, the first time it is opened. All at once is the same count, one after another: one assertion reads one credential's value (proven) | 1 per publication |
| Lose a publication key | (not possible: one key) | 3: create a new key, identity signs the re-key delegation, the next publish writes the new value. Entries come back from this browser's copy, from links or from a backup | as today |
| Hand a publication to an agent or a collaborator | adding a key to the key history signs for everything (2 to 3 prompts) | the helper creates a key on its own device (1 there) and sends its public key and credential id. The identity signs the delegation (1). The helper then publishes with 1 per entry. Taking it back is 1 identity prompt (re-key) | not scoped |
| Sign in by picking a publication key | | 1, and that publication works. The list costs 1 identity prompt when needed | |

Option, not in the first build: the identity's epoch-0 authority proof and the first delegation could share one assertion over the hash of both bodies. That would make the first visit 4 prompts. It changes version 1's epoch-0 rule, so it waits for the owner.

A collaborator's publication value lives in the collaborator's keychain. The owner's devices list it from the identity value and verify it from its links, but cannot read its store.

### 24.6 WebAuthn mechanics

The virtual-authenticator column is virtual-authenticator evidence only (`results.md`, 23 of 23 as expected, including the owner page driven by its own buttons in two browsers). The owner column lists what only the owner's devices can settle; the steps are in `README.md`.

| Question | Virtual authenticator | Owner's iPhone and Mac must settle |
| --- | --- | --- |
| Same `user.id` twice | replaces: one credential remains, the newer | the same in iCloud Keychain? (step 3) |
| Six keys, six handles, one site | six credentials | does Passwords list six, and does it show `name` or `displayName`? (step 2) |
| `excludeCredentials = [identity]` | InvalidStateError | the same? (step 4) |
| `allowCredentials` with one id | that key answers and its handle says `P`. Sign and write in one get() | no list shown, only Face ID? (step 5) |
| A write with two ids, an empty list, or read and write together | NotSupportedError | whether iOS shows a sheet first |
| Values are separate per key | each key reads back its own value; the identity's is untouched | is 128 KB per passkey or per site? (step 6) |
| New device, ids from the identity value | 1 identity read, then each publication opened by id | the same across iCloud sync? (step 8) |
| Sign-in with no list | some key answers; its handle says which kind | what the list looks like with six (step 8) |
| A deleted key | NotAllowedError, which a page cannot tell from a cancel | the error and the delay (step 11) |
| `signalCurrentUserDetails` | present; renames the virtual credential | does Passwords rename it? (step 9) |
| `signalUnknownCredential` | present; removes the virtual credential | does Passwords drop it? (step 10) |
| How many keys per site | the virtual device holds 3 made by create(); 3 more were added over CDP | any limit up to 20 more? (step 12) |
| Value space | the virtual device shares one CTAP array of about 1 KB across credentials. The control: on a fresh authenticator, 600 random characters were written to one key, and 600 more to a second were not. The assertion still succeeded | per passkey or per site (step 6) |

Studio treats "the value was not written" as a normal outcome, as today (22.16 rule 3). The design assumes the space is per passkey. If step 6 shows it is shared per site, the identity value and every publication value share 128 KB, and section 23's fit runs over all of them together. The shape does not change.

### 24.7 Capacity

All numbers come from `sizes.md`, measured with software-key fixtures.

- **Edition link** (pack format today, against A estimated): 1 edition, 16-byte credential id. At 1, 5 and 50 publications today's link is 1,671, 1,787 and 1,901 B; A's is about 1,934, 1,939 and 1,939 B (2,612 to 2,619 URL characters). With a 64-byte credential id, add about 58 B. A's link does not grow with the number of publications. It costs 263 B more than today at one publication, 152 B more at five, and 38 B more at fifty. The estimate packs both forms through the generic frame with the derivable proof members removed, and also removes the delegation's derivable ids, as a pack shape for it would.
- **One publication's value at 131,072 B:** about 1,590 B is fixed (the delegation with its approval at 490 B, the head and right edge, and the key history). The rest holds 139 entries of 250 words at 930 B each, or 161 at 800 B, or 2,354 titles and dates at 55 B each. Expired entries leave first, then section 23's newest-first fit applies.
- **Identity value**, without the 500 B of key history:

| Publications | 16 B ids | 20 B ids | 64 B ids |
| --- | --- | --- | --- |
| 5 | 523 B | 543 B | 783 B |
| 50 | 5,113 B | 5,313 B | 7,580 B |
| 500 | 46,481 B | 48,516 B | 74,509 B |

500 publications fit in 128 KB with titles at any credential id length. Without titles they save about 9%.

### 24.8 Expiry: one time for the link and the store

**MP2-156.** An entry with `expiresAt` stops being shown, and leaves the author's stores, at that one time.

**The reader.** After every other check passes, a verifier given the time `now` returns `expired` (a status, not a fault) when `now > expiresAt + 300 s`. The page shows one line, "This entry expired on 3 May 2027.", with the date in the reader's locale, and nothing of the entry. Before expiry, the entry's date line also shows "Until 3 May 2027". Print, file download and RSS follow the same rule: no print job, no download and no feed item for an expired entry. In a publication's index (sidecar or publication link), an expired entry is not listed and not counted on screen. It still counts in the tree. This rests on the reader's own clock and on the published reader code. Nobody can extend or strip `expiresAt` without the leaf hash changing, which breaks the head signature.

**The store.** At expiry, the entry's records (edition record, document, source and images, which includes its title and date) leave the publication's passkey value and Studio's local stores in every browser of this author. Drafts are separate and untouched. What stays is what later entries need to verify: the right edge, and for each run of expired entries the hash of the aligned complete subtrees that cover it (22.16 rule 1's pieces), or the single leaf hash when only one is needed. Its sequence goes into the value's expired list. The freed space is reused at the next write.

**When, with no server.** A device prunes at unlock, at every read of that publication's value, and before every write. The pruned value reaches the passkey only in a ceremony that writes it anyway (the next publish of that publication), so expiry never costs a prompt.

**Clock rule.** Expiry must never delete early on a device whose clock is right. So each device decides by its own clock alone:

- It prunes entry e from its own stores once its clock reads at least `e.expiresAt + 24 h`. The 24 hours absorb an ordinary clock error.
- When it writes the publication's value, it lists e as expired, and leaves out e's content.
- A device that reads a value listing e as expired, while its own clock reads earlier than `e.expiresAt`, keeps its own copy. At its next write it puts e back and removes it from the list.
- Once its clock passes `e.expiresAt`, it accepts the list and prunes.

A device whose clock runs fast therefore deletes only its own copy early. It cannot make the others delete early. Its early write is undone by the next write from a device with the right clock. Signed times (`createdAt`) are not used, because each is only the clock of whichever device signed it. A device offline past expiry prunes at its next unlock. All devices converge, because each derives the same instant from the same signed field and the expired list only moves forward once a clock passes it.

**Studio.** There is one control, labelled "Expires", with the choices Forever, 1 day, 1 week, 1 month and 1 year. It appears in publication settings, where it sets `expiry`, and in the publish dialog, where it overrides that default for one entry and is preset from it. The default is Forever.

**Vectors** (`vectors/expiry.json`, with `now` passed to inspectLink):
- the same link, with `expiresAt` T: verified at T - 1 h, verified at T + 299 s, expired at T + 301 s;
- `expiresAt` changed or removed: INVALID_PROOF (the leaf is not in the tree);
- `expiresAt` not after `createdAt`: SCHEMA_INVALID;
- a sidecar entry past expiry: not listed, while the link's own entry is still verified;
- a pack that would derive `expiresAt`: none. It is carried.

**As built (task/expiry, 2026-11-23), on today's author head, without section 24's publication keys.**
- The EditionRecord keeps `v: 1` and gains an optional `expiresAt`; absent means never and `null` is SCHEMA_INVALID, so an edition without expiry keeps its hash and every earlier vector is unchanged (this replaces MP2-153's `v: 2` with `expiresAt: null`). PublicationRecord2's `expiry` is optional the same way. The coordinator's brief asked for "one optional `expiresAt`".
- Pack: members 74 `expiresAt` and 75 `expiry`; shapes 24 (an EditionRecord with `expiresAt`), 25 (a PageEntry with it), 26 (a PublicationRecord2 with `expiry`), 27 (with `expiry` and `externalImages`), appended after section 25's.
- `inspectLink(transport, { now })`, `now` in epoch ms and required; `{ status: 'expired', expiresAt }` carries nothing of the entry. Publishing self-inspects at the head's `createdAt`.
- Pointer format 3: a carried entry has a seventh member `expiresAtMs` when set, and a pruned entry inside a carried run is a bare 32-byte record hash (an expired stub) instead of an expired list; a leading stub folds into `from`. Vectors: `vectors/expiry.json`.
- Clock rule as in 24.8, by each device's own clock: prune at `expiresAt` + 24 h; a stub read before the device's own `expiresAt` deletes nothing and its next value carries the entry again; a stub read after `expiresAt` prunes. Studio hides an entry from home from `expiresAt` + 300 s. Tests: `packages/core/test/v2/expiry-store.test.ts`, `tests/e2e/expiry.ts`.

### 24.9 Two devices and recovery

- **The list** merges as a union by publicationId. Per publication, the newer delegation epoch wins. If two devices re-key one publication offline to the same epoch, the lower delegation hash is kept, and the other key's heads after `from` are republished under the kept key, as MP2-126 does for editions. This is rare and reported.
- **A publication's value** follows MP2-124 and MP2-126 restricted to that publication. Two devices appending entry k + 1 is the same fork rule as today. There is no author-level merge and no `concurrent` author state.
- **A lost publication key:** re-key from the last head this browser holds (`from`), then publish. A thief's later heads under the old key are refused by every reader that receives the new chain.
- **A lost identity:** publications keep publishing, because their delegations do not expire. Adding, closing and re-keying wait for a second identity key, so Studio offers one after the first publication, as the research advised (`farcaster.md`: register a second passkey early). Synced passkeys usually fail together, with the keychain. Separate keys do not add independent recovery.

### 24.10 Costs, and what we would not do

What gets worse than the single-passkey shape:

- More prompts: 5 to the first entry instead of 3, 2 more per new publication, and on a new device 1 more for each publication opened.
- No single signature attests the author's whole current state. A reader cannot learn the number of publications, and an author link (22.11) would need its own identity-signed index. That index would be signed at add or close time, when the identity is prompted anyway.
- Links of authors with few publications are 150 to 270 B larger.
- The passkey list grows with the number of publications, and a new device's first sign-in offers all of them.
- A publication key deleted by mistake in Passwords loses that store's entries, unless a browser, a link or a backup holds them.
- Revocation is only as wide as the newer delegation travels.
- A provider limit on passkeys per site is unknown (owner step 12).

What we would not do:

- Put publication keys in `activeKeys` (C).
- Sign a list on every publish (B).
- Read every publication value at sign-in.
- Rely on `excludeCredentials` between sibling keys.
- Put a publicationId in the user handle: the value says which publication a key holds, and a random handle reveals nothing.
- Ask a delegated key for a possession proof: its first signed head is that proof, and delegating to a key one does not control harms only that identity.

### 24.11 Build plan

The record shapes come first; each step lands on its own.

1. **Protocol records and verification.**
   - Add Delegation, SignedDelegation, Link format 3, EditionRecord v2 with `expiresAt`, and PublicationRecord2 `expiry` to `protocol-v2.schema.json` and `types.ts`.
   - Purposes per MP2-151.
   - Verification per 24.3, MP2-154 and MP2-156, with `now` as an input.
   - Delete `author-tree.ts`, `author-compare.ts`, the author parts of `build.ts` and `inspect.ts`, and the author pointer in `author.ts`.
   - Pack format 3: shapes for Delegation and SignedDelegation, with the derivations of 24.7 (publisherId, publicationId and authorityHash from the link, keyId from the key, the approval's commitment).
   - Sidecar page entries rebuild edition records (MP2-084), so the page entry and the pack's edition shape carry `expiresAt`. Check MP2-105's derivations for it.
   - Regenerate every vector, add `expiry.json` and a delegation-chain vector set (re-key with `from`, close, wrong publication, wrong publisher), and run the mutation test over the new link.
   - The model (`v2.ts`, `vectors.ts`) changes first.
2. **Protocol stores.**
   - `packIdentityValue` and `unpackIdentityValue`.
   - `packPublicationValue` and `unpackPublicationValue` (section 23's pointer, narrowed to one publication).
   - `prune(value, now, signedTimes)` per MP2-156, then the capacity fit.
   - Property tests: pruning is idempotent; two devices converge; nothing unexpired is lost.
3. **Core.**
   - The publisher state becomes the identity plus publications, each with its own key and state.
   - Operations: `publication.create` (create, then delegate), `edition.publish` (publication key, sign and write), `publication.rekey`, `publication.close`, `publication.delegate` (an outside key, for agents and collaborators, per HUMAN-AGENTS.md), and sign-in from either kind of value.
   - The per-publication merge.
   - Expiry: a default and a per-entry override.
   - Tests with the software signer, `two-browsers.test.ts` rewritten per publication.
4. **Studio credentials** (`apps/web/src/studio/credentials.ts`, `passkey.ts`).
   - Many credentials, with handles and names per MP2-155.
   - `allowCredentials` with one id for every publication ceremony.
   - Signals on rename and close.
   - The kind byte at sign-in.
   - A deleted key detected as NotAllowedError on a key the list names, offering "Replace passkey" (the re-key). Only when `holder` is 0: a helper's publication never offers it.
5. **Studio screens.**
   - The "Expires" control in publication settings and in the publish dialog.
   - The list after sign-in, where each publication opens with its own prompt.
   - "Replace passkey" and "Hand over" on a publication.
   - No explanatory sentences.
6. **Reader.** The `expired` status line, "Until" in the date line, the index rule, and print, download and RSS refusing expired entries. The reader's library keeps an expired entry's row with the expired line and deletes its stored content by the clock rule of 24.8.
7. **End to end** (`tests/e2e/`).
   - Two publications, two browsers and a re-key, with virtual authenticators.
   - The virtual device holds three created credentials, so add further keys with `WebAuthn.addCredential` after their `create()` is tested, or use one authenticator per browser and three or fewer keys.
8. **Owner.** Run `factory/experiments/publication-keys/README.md` on the iPhone and the Mac. Step 6 decides whether values share space.

Amendments outside this task's paths, for the coordinator:
- `factory/amendments.md`: delegated publication keys replace the author head, and entries can expire.
- A note against version 1 section 4 that delegations are not authority keys.
- A note against HUMAN-AGENTS.md MP-ACT-004 and MP-ACT-007 that an agent's scope is a delegation to one publication.

### 24.12 As built (2026-11-23)

Each departure from 24.1 to 24.11, with its reason. The build plan and record shapes are in `factory/handoff/linked-passkeys.md`.

1. **Epoch 0 needs no approval of its own in a link of format 3** (accepted by the coordinator). An epoch-0 AuthorityCertificate may carry `approvals: []`. Every later epoch still needs one authority approval and a key-accept per new key. Reason: the founding key is the only key active at epoch 0. So every delegation approved at epoch 0, and every epoch-1 transition, is a founding-key signature over a record that names epoch 0 by hash (`authorityHash`, `previous`). That signature is the proof of possession the epoch-0 approval was. The gate then costs one prompt, the create(), instead of two. A PublisherRecord with no delegation yet proves nothing: no link of it exists, and no verifier accepts a chain except through a verified delegation or transition. `verifyAuthorityChain(…, { epochZeroApproval: 'optional' })` is the only path that allows it. Version 2 readers pass it: `link.ts`, core's value and identity checks, and backup import. So do the key transitions (`beginKeyAddition`, `beginKeyRetirement`, `completeAuthorityTransition` in `transition.ts`), which core's `publisher.addCredential` and `publisher.retireCredential` call on a format 2 service. Without that, adding a second identity passkey to a publisher Studio's gate founded failed with `expected 1 to 9 items` at `/authorityChain/0/approvals` (2026-11-22). The epoch-1 transition still carries one authority approval by the founding key and the new key's key-accept. That approval is what proves the founding key. Version 1 and format 1 services keep the approval required. Listed first for independent review.
2. **The identity's user handle stays time-coded** (accepted by the coordinator): 8 bytes of creation time and 24 random bytes, as before section 24. Sign-in with no stored value rebuilds the PublisherRecord from that time and two assertions (public-key recovery). A publication passkey's handle is `P` and 16 random bytes. The kind is told apart by length and first byte, not by MP2-155's kind byte.
3. **Pack.** Members 76 to 80 (`delegations`, `key`, `from`, `headHash`, `approval`). Shapes 28 to 31 (Delegation, SignedDelegation, `from`, Link format 3), appended. Derived, when equal: each delegation's `publisherId`, `publicationId` (the one version 2 publication record's), `authorityHash` (the last key-history epoch's), `previous`, its key's `keyId`, and its approval's members with commitment = the delegation hash. The head proof derives with commitment = the head hash, over the delegated keys. A one-edition link of the test press measures 660 B against today's 554 B (software-key fixtures, 16-byte credential ids). That is 106 B more, less than 24.7's 263 B estimate, because epoch 0 carries no approval.

4. **Every signature is a ceremony the caller performs.** Core prepares the challenge and the value to write before the person taps, and commits the assertion afterwards (`factory/handoff/linked-passkeys.md`, "Ceremonies"). It never calls a signer on version 2. Reason: the tap must reach `navigator.credentials.get()` with nothing slow in between, or iOS may refuse a prompt that has lost its activation.
5. **The publication passkey is created at its first publish, not when the publication is made.** First visit to first entry is 4 prompts, each its own tap: create the identity (gate), create the publication passkey, the identity approves, the publication key signs and writes. 24.5 counted 5.
6. **A deleted entry** is a row with `content: 'deleted'`. The publication value lists it twice over. Its seventh member, `deleted`, holds the record hash of every entry the writer holds as deleted: 32 bytes each, in sequence order, no repeats. It is part of the fixed part, so it travels whatever the capacity. Inside the carried run a deleted entry is also a one-item stub `[hash]`. A device that reads the value drops every held entry the list names, whatever its clock says. An expired stub keeps 24.8's clock rule. The stub is unsigned: someone able to write the passkey's value could hide an entry from the author's other devices. It cannot hide it from a reader holding a link. Listed for independent review.
   - The list exists because a run never starts with a stub. A deleted oldest carried entry folds into `from`, and the capacity can cut a deleted entry out of the run. The stub alone lost both (2026-11-22, found walking Studio: browser A deleted No. 1 of 2 and signed, and browser B kept No. 1).
   - A reader checks what it can. Each hash is 32 bytes, none repeats, and the run's deleted stubs are the list's tail, in run order. No listed hash is an entry the run carries live or expired. The order of hashes below the run is the writer's to keep, since a reader holding only hashes cannot see their sequences.
   - A copy whose value does not list every entry deleted here stays `stale`, even when that value is read back, so the next signature writes the deletion.
   - The store keeps the list beside each log (`ProjectLogPort.deletedEditions`), and every commit and prune maintains it, so a publish reads no row for it. (Replaced on 2026-11-23 by `deletionsMade`, a list only this browser's own delete writes: 29.6, MP2-213. The row-derived list let a mark from a value or a backup be signed as a deletion made here.) Each deletion costs 32 incompressible bytes of the fixed part. Measured with the software fixtures (16-byte credential ids, one delegation, a bare epoch 0), the fixed part is 517 B at one entry and 625 B at fifty. So 11 deletions, then 8, fit under the 900 B default, and past that no value is written and the copy becomes `unsupported`. Real credential ids and longer key histories leave fewer. Studio offers a passkey at least 128 KB (23.3), where a deletion costs 32 B of it, so the 900 B fallback binds only before a passkey's capacity is learned and on Chromium's virtual device (about 1 KB). A cap on the list, oldest first, would need a rule for what a device that missed the cut keeps; not built. A value written before the list has six members and is refused as malformed. The next signature of the publication's key writes the new form.
7. **Closing** keeps the row in the identity value with a closed flag, so the union merge of 24.9 cannot bring it back. A closed row wins over an open one, a newer epoch over an older, and at one epoch the lower delegation hash wins.
8. **`publication.merge` accepts a chain older than the one this browser holds**, then holds the value's head to MP2-154 against this browser's chain (`retired-key`). Reason: a link from before a re-key, or a value read before the list, must still merge.
9. **`pending`** stays in the identity value only until the newest delegation's key has signed a head. A log adopted from a link starts with its copy `ahead` until the value is read. A deletion makes the copy stale, so home's Sign (one prompt) or the next publish writes it.
10. **Storage** is a new IndexedDB database, `manifest-studio-publications`. A browser holding the author-head database shows the first-visit gate. Nothing migrates, because nothing was deployed (owner).
11. **Pack format 3.** A pack whose first byte is 2 is UNSUPPORTED_VERSION. A head that names another publisher is INVALID_PROOF, refused at the delegations, as 24.3's order puts them first.
12. **A re-key reaches another browser as "Unlock", never as a delegation to sign** (2026-11-22). The identity value written at a re-key's approval carries it as `pending` (item 9). `identity.merge` takes a pending delegation only at epoch 0, a first delegation before any head. A later one is a re-key another device made from the head it held, so the entry keeps the new credential id with no public key (`listed`). `edition.prepare` answers `key: 'unlock'`, and `publication.addKey` and `publication.prepareDelegation` refuse with `key-listed`. The new passkey's own value carries the chain, and one read of it ("Unlock") lets this browser publish with the new key. Before this, browser B (which held the old key) took the pending re-key and offered "Approve with manifest.page". That signed A's delegation again for a passkey B may not hold. After a plain list it offered "Create passkey", a delegation of a third key from B's older head that would undo A's re-key. Found walking Studio; `retired-key` browser C and `linked.test.ts` ("a re-key reaches the other browser") hold it.
13. **Adding an identity passkey writes the identity value to it, in a fourth prompt** (2026-11-22). An identity passkey added in Studio held no value. A browser that signed in with it alone had no list, and the gate sent it to a backup. The value must carry the key history that names the new key, so it cannot be written by the add's second prompt (the key-accept, the only get() on the new key alone). That history exists only once the third prompt, the approval by a key this browser uses, completes the epoch, and the protocol requires the key-accept inside it. So "Add a passkey" has four prompts: create, confirm, approve, then "Save to new passkey", a get() that allows only the new passkey and writes `identity.value`. Nothing in it is signed or kept. A value too large for the passkey, or a cancelled fourth prompt, leaves the passkey added with the line "Passkey added. Your publications were not saved to it."

## 25. Image treatments and external images (2026-11-23)

Owner, 2026-11-23: "get creative with image optimization, push that further with dithering or something. Or halftone using the theme accent and background. Or support external images. Or all the above", then "That all works for me, make it so", and after the comparison: "Honestly I like all those treatments and we should present options with clear size boundaries and estimates". The study and its measurements are `factory/research/image-treatments.md`. Amendment row 2026-11-23 in `factory/amendments.md`.

**MP2-170. Where the treatment lives.** On the asset. An AssetRecord of version 2 carries `treatment` and `external`; it is signed exactly as every asset is, through the edition's `assetHashes`. The HTML (`<img data-asset>`), the Markdown (`![alt](asset:<hash>)`), the content policy and the EditionRecord do not change. The bytes and the instruction to draw them travel together, so a tone map can never be shown as a photo. Changing an image's treatment makes a different asset, which the Markdown then names. Rejected: a `data-treatment` attribute in the signed HTML, which would widen the content policy and let the HTML and the bytes disagree. A version 1 asset stays valid and is a photo.

```json
{ "$id": "AssetRecord2", "type": "object", "additionalProperties": false,
  "required": ["v", "kind", "treatment", "mediaType", "width", "height", "byteLength", "data", "external"],
  "properties": { "v": { "const": 2 }, "kind": { "const": "asset" }, "treatment": { "$ref": "#/$defs/Treatment" },
    "mediaType": { "enum": ["image/png", "image/jpeg", "image/webp"] }, "width": { "maximum": 1024 }, "height": { "maximum": 1024 },
    "byteLength": { "maximum": 16384 }, "data": { "description": "the stored raster, as version 1" },
    "external": { "oneOf": [{ "type": "null" }, { "$ref": "#/$defs/ExternalImage" }] } } }
```

**MP2-171. Treatment.** A tagged union of four kinds the reader draws. Every other difference is a parameter, so a new dither is one entry in `DITHER_METHODS` (`packages/protocol/src/treatment.ts`) and one encoder, not a new branch in any renderer.

| kind | members | `data` | drawn as |
| --- | --- | --- | --- |
| `dots` | none | grayscale tone map, at most 384 px on its longer edge | a 45 degree dot screen computed at display size: 120 dot rows across the image, cell size rounded to whole device pixels |
| `dither` | `method`: threshold, bayer-4, bayer-8, floyd-steinberg, atkinson, blue-noise, screen-3, screen-4, screen-6; `tones`: 2 or 4 | a bitmap of `tones` gray levels at the stored width | nearest neighbour; the reader quantizes again to `tones` levels, so a smoothed or lossy file still draws as levels |
| `duotone` | none | grayscale | black to the mark colour, white to the ground, linearly |
| `photo` | none | the image | as it is |

The map width or bitmap width is the record's `width`. A `dither` bitmap is PNG or WebP, never JPEG, so its levels stay exact. A tone map (`dots`, `duotone`) may be JPEG: Safari cannot write WebP from a canvas, and a gray JPEG tone map a quality step lower costs about 13% more than WebP for a photo (factory/research/image-treatments.md, As shipped). **Colours.** The mark colour is the publication's accent when its contrast against the ground is at least 3:1 (WCAG 1.4.11), and ink otherwise. With `prefers-contrast: more` it is ink. Studio's writing page draws ink on the plain ground; Preview, the card and the reader draw in the publication's colours and draw again when the reader's light or dark display changes.

**MP2-172. External images.** `external` is null or `{ url, sha256, mediaType, width, height, byteLength }`: an absolute `https` address with a host and no user, password or fragment, in the form URL parsing gives it, at most 2,048 characters; the SHA-256 of the exact bytes as a 43-character unpadded Base64url digest with no domain prefix; and the image's own media type, size (at most 50 megapixels) and byte length (at most 20 MiB). An asset with `external` MUST have treatment `dots`, and its `data` is the in-link placeholder: a tone map at most 128 px on its longer edge (Studio makes 64 px).

**MP2-173. What a reader does with an external image.**
1. Draws the placeholder as dots. Nothing is fetched yet.
2. Fetches when the reader taps the image, or at once when the publication's PublicationRecord2 has `externalImages: "open"`. The member is optional; absent means tap, and absence is kept, never filled in. It is the only publication setting this section adds.
3. Fetches on the page thread with `credentials: "omit"`, `referrerPolicy: "no-referrer"`, `redirect: "error"` and `mode: "cors"`. A redirect is a failure: the signed address is the only one contacted.
4. Computes SHA-256 of the bytes before decoding them. A mismatch, a missing image (any status other than 200), a network error, a timeout or a body over `byteLength` keeps the placeholder. A mismatch says "Changed since publishing".
5. Draws the verified bytes as a photo from a `blob:` URL.

The host learns each reader's address, time and browser when the image loads; that is why the default is a tap. Print and the plotter use the verified bytes only when the same page verified them; otherwise they use the placeholder.

**Private addresses (2026-11-23, widened 2026-11-24).** On staging and production no page requests an external image whose address, as the URL parser writes it, is not a public host. The page draws "Not loaded · private address" over the placeholder, and Studio's editor answers "This address is private. Use a public address." The local profile writes `<meta name="manifest-image-hosts" content="any">` and loads them. This is a rule of the page, not of the format: the schema, the verifier and the vectors are unchanged, and a link verifies the same everywhere. One function decides, `imageHostScope` in `packages/content/src/image-host.ts`, from three tables there, each row with its reason:
- **Names.** A name is public only when its last label is a top-level domain of the root zone (fix review 4, R4-3; before 2026-11-24 this was a list of private suffixes, which review 3 and review 4 each found short: `.lan`, then `.alt` and `.mail`). Nothing on the public internet answers a name under any other label, so only a resolver on the reader's machine or network can. That refuses `localhost`, `.local`, `.test`, `.invalid`, `.example`, `.onion`, `.alt` (RFC 6761, 6762, 7686, 9476), `.internal`, `.home`, `.corp`, `.mail` (ICANN), `.lan`, `.intranet`, `.private`, `.localdomain` and every name like them, with no list of them kept. All of `.arpa` is refused too: it is in the root zone, holds no web host, and its special-use names (`home.arpa`, `service.arpa`, the private reverse zones) are answered locally. A top-level domain alone is refused. `example.com`, `example.net` and `example.org` are not refused: RFC 6761 reserves them, but they resolve publicly.
  - *The table.* `packages/content/src/root-zone.ts`, generated from IANA's `tlds-alpha-by-domain.txt` (version 2026112302, 1,435 names) by `packages/content/test/iana/make-root-zone.ts`. It adds 8,304 bytes to the module minified and 4,593 gzipped (measured with `bun build --minify` and `gzip -9` on a bundle of `mayRequestImage` alone: 5,202 to 13,506 bytes, 2,094 to 6,687 gzipped).
  - *Upkeep and which way it fails.* A top-level domain delegated after the table was made is refused until the table is refreshed: an honest image there shows "Not loaded · private address" on staging and production, and the link still verifies. A list of private names fails the other way: a name nobody listed is requested from the reader's network, silently. The refresh is one fetch and one command, and a test fails while the table and the kept file differ. How often the root zone changes was not measured; the table should be refreshed before each release.
- **Addresses.** Every block of the IANA IPv4 and IPv6 special-purpose registries whose "Globally Reachable" column is not True, the most specific block deciding; multicast (224.0.0.0/4, ff00::/8); deprecated site-local fec0::/10; and every IPv6 address outside 2000::/3. IPv4-mapped, IPv4-compatible, NAT64 (64:ff9b::/96) and 6to4 (2002::/16) addresses are judged by the IPv4 address they carry. Judged by hand: Teredo refused; the PCP, TURN and DNS-SD service anycasts (192.0.0.9, 192.0.0.10, 2001:1::1 to ::3) refused although the registry marks them reachable, since the nearest server, often the reader's own router, answers them.
- **Proof.** `packages/content/test/iana/` keeps the snapshot of 2026-11-24 of the root zone's list of top-level domains and of the special-use domain names registry: `image-host-names.test.ts` holds that the table is that list name for name, that a host under every one of them is public (except under `arpa`), and that every special-use name is refused but the three delegated ones. The folder also keeps the snapshot of both special-purpose address registries and of the IPv6 address space registry, and `image-host-registry.test.ts` runs the first, middle and last address of every special-purpose row, and an address of every address-space row, through the function; a refreshed snapshot with a new verdict fails it until the row is judged. The table of written forms runs in Bun and in Chromium.

Not caught: a public name that resolves to a private address. Nothing here resolves a name.

**MP2-174. Content security policy.** `connect-src` gains `https:` on the reader's page (`/read`) and on the Studio host, and nowhere else: the reader's page fetches signed addresses, Studio fetches the address a writer typed once to hash it. Studio is one page that moves between its addresses without loading again, so the whole Studio host carries it; the reader host's other pages (home, print, docs) keep `connect-src 'self'`. `img-src` is unchanged (`'self' blob:`): every image, external ones included, is drawn from a verified `blob:` URL or a canvas.

**MP2-175. Pack and passkey value.** Pack frame members 67 to 73 are `treatment`, `external`, `method`, `tones`, `url`, `sha256`, `externalImages`. Shapes 20 to 23 are AssetRecord2, the dither treatment, ExternalImage, and PublicationRecord2 with `externalImages`; shape 27 is PublicationRecord2 with both `expiry` (MP2-153) and `externalImages`. The author pointer's content list gains kind 4: a version 2 asset as its pack frame, as kind 3 carries a publication. No format number changes; nothing is deployed.

## 26. Long entries as a serial of parts (2026-11-22, proposal, not built)

**Proposal, not built.** Nothing in the engine, the reader or Studio changes with this section. The owner: "If we serialize and each file contains a pointer to its next piece we're golden. Pagination is an issue because it's a continual thing, for this it's a one time definition at publish". The study, the shapes compared and the carrier limits are `factory/research/long-form.md`. Numbers: `bun factory/protocol-v2/long-form.ts` (`long-form.md`, real link format 3 builder, packer and verifier, software-key fixtures) and `bun factory/protocol-v2/packing-ceiling.ts --corpus DIR` (`packing-ceiling.md`).

### 26.1 Shape

A long entry is one edition: one sequence number, one title, one `expiresAt`, one head signature. Studio splits it once at publish, at paragraph and image boundaries, into 2 to 64 ordered parts. Each part is a DocumentRecord and at most 3 AssetRecords. The split never changes after signing.

**MP2-180. PartRecord.** `{ v: 2, kind: "part", documentHash, assetHashes }`, `assetHashes` at most 3, sorted as an edition's are. Its hash is the record hash (`manifest:record:1`). In a link it is derived from the carried document and assets, so it costs no bytes.

**MP2-181. EditionRecord `parts`.** Optional: absent for a one-part entry, so every existing hash stays the same. When present, 2 to 64 PartRecord hashes in reading order, and the record has no `documentHash` and an empty `assetHashes`: the parts name the documents and images. So `documentHash` becomes optional, absent exactly when `parts` is present (SCHEMA_INVALID otherwise). This keeps a part link from carrying part 1's hashes, which it could not derive. The entry's id is the EditionRecord's record hash, its leaf. A part belongs to an entry exactly when its PartRecord hash is in that entry's `parts`.

The list is the owner's pointer: part k's next part is `parts[k + 1]`. Every part names every other, so a reader can accept parts in any order and name the missing ones. A pure chain (each part naming only the next, built from the last part backwards, signature on part 1 only) was measured and rejected: a middle part could never be shown as verified alone. A root over the parts with a path per part was measured and kept for later: it saves bytes only past about 8 parts.

**MP2-182. A part link.** A Link of format 3 whose `records` hold the entry's EditionRecord, one part's DocumentRecord and that part's assets. Every part link of an entry carries the same head, authorization, delegations, key history and EditionRecord. One signature covers every part.

### 26.2 Verification

**MP2-183.** MP2-070 and 24.3 apply unchanged up to the entry. For a record with `parts`, MP2-042's closure gives way: the record names no document, and the link's `records` MUST hold exactly the EditionRecord, its publication and publisher records, one DocumentRecord and the assets that document names (MISSING_CONTENT for a missing one, SCHEMA_INVALID for an extra). Then: the carried document and assets MUST form a PartRecord whose hash is in `parts` (INVALID_HASH otherwise), and it MUST be found once (SCHEMA_INVALID for a duplicate in `parts`). The result gains `part: { index, count }`. Expiry (MP2-156) applies to the entry, so every part of an expired entry is `expired`. The content policy applies to each part's document on its own, with exactly that part's images.

A reader shows a part as verified only after this check. A part without the proof is never shown.

### 26.3 Carriers

The pointer identifies and verifies a part. It does not locate one. Three ways reach a reader, all within the owner's constraints:

1. **Handed over.** Studio's "Copy links" copies every part link in order. The reader's library (MP-PRO-082, reader origin) keeps verified parts keyed by entry id and joins them when every hash in `parts` is held. It accepts parts opened one after another, pasted together, or dropped as files.
2. **Files.** A part file is the same pack as its link. A bundle file holding every part with one proof is a later format change (records above 9).
3. **Addresses, optional.** **MP2-184.** EditionRecord `partAddresses`: absent, or one entry per part, each null or an `https` address under MP2-172's rules. Signed with the entry. The reader fetches a missing part only on a tap, under MP2-173 steps 3 and 4, and treats the bytes as a part file.

Split target, provisional: a link of at most 32,768 characters, so every part is also a link. No source shows that a link of 32,000 characters survives a chat app, and the split is signed once. Before building, the owner sends one link of about 8,000 and one of about 32,000 characters through iMessage, WhatsApp, Signal and Mail. If only the 8,000 one arrives tappable, the target becomes 8,192; if neither does, long entries travel as files and the target is the file's. Measured at 32 KB: 20,000 words take 3 parts with no images, 4 with 5 dots images, 6 with 15 (5 as files, set by 3 images a part).

### 26.4 Stores, print, Studio

- **Passkey store.** The publication's value carries a long entry whole (every part) or by title and date, as section 23 carries any entry. Modelled: 20,000 words take about 55 KB, and with 15 dots images about 101 KB (WebP tone maps) or 115 KB (Safari JPEG tone maps).
- **Delete and expiry.** Every part leaves every store at once.
- **Print.** The entry's page prints what it shows: the joined entry, or the parts held with each gap as one line.
- **Studio.** The writer writes one piece. The publish dialog shows the part count ("3 links") when a split happens. One prompt. Sharing offers "Copy links" (all, in order) and "Download" (one file per part).
- **Reader.** All parts: the joined entry. Some parts: those held, in order, each gap one line labelled "Part 3", and "2 of 5" in the date line.

### 26.5 Packing does not close the gap

Measured on held-out English prose, the document alone (images and the proof do not compress): Brotli 11 is 17 to 21% smaller than the pack, Zstandard 19 with a 110 KB trained dictionary 14 to 21%, and a primed order-3 PPM model 19 to 33%, but none of them has a decoder every browser can run within the reader's budget. The one the reader can afford, DEFLATE with a 32 KB dictionary, gains 13% at 327 words and 1% at 20,000, because DEFLATE's window drops the dictionary after 32 KB. Denser URL-safe alphabets save 5% (base-81) to 8% (base-94, lost again to percent-encoding on copy). So packing reaches about 20% at best and almost nothing at long-form lengths with what browsers decode, not multiples. The passkey store (100 KB or more) and a link through chat apps (about 4,000 characters) stay separate problems, and the parts close the gap.

### 26.6 Build order, if accepted

1. Protocol: MP2-180 to MP2-183, pack shapes for PartRecord and `parts`, vectors (a part of another entry, a reordered list, a duplicate, a missing part, expiry across parts), and the model first.
2. Reader: collect, join, show "2 of 5", print what is shown.
3. Studio: the split at 32 KB, the count in the publish dialog, "Copy links" and "Download".
4. Later: the bundle file, MP2-184 addresses, the tree form.

## 27. One passkey signs and stores everything (2026-11-22, accepted)

**Accepted.** The owner, 2026-11-22: "Yes build it, one key for all is fine". This section is the build's design.

**Corrected after the sync tests (2026-11-22).** The section was written when one iPhone had stored 8,388,608 bytes. The tests that followed (`results.md`, "Sync test" and "Sync limit narrowed") showed that what one device stores is not what iCloud Keychain carries to another: 786,432 bytes travelled from the iPhone to the Mac, and 1,048,576 bytes removed the passkey from the Mac until a smaller value was written. So the hard cap is 524,288 bytes on every device, not 8 MB. 27.3, 27.6, 27.8, 27.9, 27.10, 27.12, 27.13 and 27.14 are rewritten for that cap; the multi-megabyte packing work and the large-value journeys are dropped. Nothing is live: there is one format, no migration, and existing passkeys and Studio browser data become void.

The owner: "The 'too many clicks' issue comes up when using a passkey in a new browser, you need to resign for each publication and that takes 2 signatures each time. Maybe linked passkeys is the wrong approach".

Section 24 gave every publication its own passkey because the engine assumed 128 KB per passkey. One iCloud Keychain passkey carries at least 786,432 bytes from the owner's iPhone to the Mac (`factory/experiments/publication-keys/results.md`, "Sync limit narrowed"). So one passkey can hold every publication, within 524,288 bytes. This section replaces section 24's keys and stores. It goes forward from the current code. It does not revert commit 65732d1.

Evidence used here, by class:

- Real device: the owner's iPhone (Safari on iOS 18.7) and MacBook (Safari 27.0.1, Chrome 153), iCloud Keychain (`results.md`, the ceiling and sync subsections).
- Virtual authenticator: Chromium headless shell 1243 with CDP, on this Mac. Never a real passkey.
- Software-key fixtures: `packages/protocol/test/v2/press3.ts`. Never a passkey ceremony.

### 27.1 Why a new browser asks twice per publication today

Reproduced against the preview serving 9adf533 with the virtual authenticator and the synthetic large blob (the steps of `tests/e2e/linked.ts` parts 1 and 3, then a look at home on browser B):

| Step on browser B | Prompts so far | Home shows |
| --- | --- | --- |
| "Use a passkey you already have" | `get+read/0` | the publication, "Unlock", no entries |
| "Unlock" | plus `get+read/1` | the entry, `data-signed="false"`, a "Sign" button, no link actions (4 buttons on the row), no "Needs its newest link" chip |
| "Sign" | plus `get+write/1` | `data-signed="true"`, link actions (6 buttons) |

The cause is not the merge's `needs` flag. `needs` is true only for an `unverified` relation (`packages/core/src/v2/merge.ts:609`) and shows the "Needs its newest link" chip (`apps/web/src/studio/Home.svelte:516`). It was false in this run. The chain is:

1. `remoteOfValue` gives every head read from a value `authorization: null` (`packages/core/src/v2/merge.ts:160`). The publication value (format 5) holds no head proof at all.
2. `take` stores that null in the log's continuation (`merge.ts:526`).
3. `summary` reports `needsSignature: !signed` (`packages/core/src/v2/publication.ts:81`).
4. `actionOf` returns `'sign'` for a delegated publication whose log needs a signature (`apps/web/src/studio/notices.ts:41`), and `link.export` refuses with `head-unsigned` (`packages/core/src/v2/share.ts:72`).

So each publication costs a read ("Unlock") and then a signature ("Sign"). That is the owner's "2 signatures each time".

The reason under it is a WebAuthn fact, not a bug in the merge. A publish signs and writes in one `get()`. The bytes to write are handed over before the signature exists. A value can therefore never hold the proof of the head its own ceremony signs (24.4 says the same of delegations).

**This survives into one value unless the design answers it.** 27.4 does: the value carries every head proof its writer held, so only a head signed by a ceremony whose browser has not written since arrives without its proof.

### 27.2 The shape

**MP2-190.** There is one kind of passkey. An identity passkey signs every publication's heads, and its stored value holds every publication. There are no publication passkeys and no delegations.

- A head proof has purpose `publication-head` and commits to the Head hash (MP2-120's Head, unchanged). Its key MUST be active in the last AuthorityRecord of the link's `authorityChain`.
- Purposes become `["authority", "key-accept", "snapshot", "publication-head"]`. `delegation` is withdrawn.
- **Link, format 4:** `{ v, kind: "link", authorization, authorityChain, head, records, path }`. It is format 3 without `delegations`. The pack's first byte is 4. A pack whose first byte is 3 is UNSUPPORTED_VERSION. Nothing is live, so there is one format and no migration (owner).
- The walk from a link to the identity is 24.3 with step 3 removed: the entry is in the head's tree, the head proof verifies under an active identity key, the key history verifies from epoch 0, and epoch 0 names the publisher.
- A reader learns: this entry is in a head signed by a key of the publisher with this fingerprint. The reader's line "Signed by a key this publisher gave this publication" goes. The line that the signature is valid for the publisher with this fingerprint stays.
- The author head and author tree of section 22 do not come back. Each publication keeps its own tree and head, as in section 24. No browser ever places a publication inside a shared tree, so the two-browser tree-placement defect of the engine before 65732d1 has nowhere to occur (inferred from the shape, not tested).

What a stolen or lent key can do goes back to section 22's answer: everything. Per-publication scope is the cost of this section (27.11).

### 27.3 The value

**MP2-191. The value, format 6.** (Section 32, designed and not yet built, replaces this with format 7: an envelope in front of the same stream.) One format byte, 6, then one stream:

`6 || DEFLATE(dictionary 1, CBOR body)`

The CBOR body (section 21.2's subset):

`[frame, publications, closed, content]`

- `frame`: the PublisherRecord and the key history, once.
- `publications`: one entry per open publication, ordered by publicationId: `[[revision, size, createdAtMs], record, [last, oddLeaf, peaks], proof, editions, deleted]`.
  - `record` is the PublicationRecord2 as its pack frame.
  - `[last, oddLeaf, peaks]` is the right edge, as format 5 writes it.
  - `proof` is null, or the WebAuthnProof2 over this head with its derivable members left out (commitment, purpose, and the key id as an index into the key history).
  - `editions` is section 23's run for this publication, with expired and deleted stubs as 24.8 and 24.12 item 6 define them.
  - `deleted` is 24.12 item 6's list for this publication.
- `closed`: every publication the author deleted, in publicationId order, each as `[publicationId, [keyIndex, nonce, clientDataJSON, authenticatorData, signature]]`: its id and the `publication-close` proof over it (MP2-196, 27.16; since section 31 the proof is over the publication's identity, which a reader of the value derives from the id, the publisher and epoch 0). `keyIndex` counts the keys the key history ever named active, in the order the epochs first name them, so a close by a key retired since keeps its key. No close is carried without its proof.
- `content`: the records the carried entries name, each once across every publication, as format 5 wrote them, image bytes included. A separate uncompressed `images` part was designed for multi-megabyte values; under the 524,288-byte cap it is not needed (27.8).

Reading checks, on top of format 5's: a `proof` that is present verifies under a key active in the frame's key history, against the head the entry rebuilds; `closed` names no publication in `publications`, and each close's proof verifies under a key the key history ever named (27.16). The CBOR must be the one the packer writes.

The value is unsigned, as before (23.4). A proof inside it, a head's or a close's, is a real signature and is checked. A head with no proof is taken as section 23.4 takes it: listed, and not shareable until signed (27.4).

**Bounds.** A value is at most 524,288 bytes (27.6). Its CBOR body inflates to at most 8,388,608 bytes (`VALUE_DECODED_BYTES`, the file bound). The packer MUST stop at whichever comes first. The format 5 packer checked only the packed size. Under the cap that can still bite: 524,288 packed bytes reach 8,388,608 inflated at a ratio of 16, and entries that repeat each other pack far tighter than prose (3.08). Build step 2 makes the packer check both, with a property test over repetitive entries.

**Sizes.** Measured with the software-key fixtures in Bun (`packages/protocol/test/v2/value-measure.ts`), packed, 16-byte credential ids. Never a passkey.

| What | Bytes |
| --- | --- |
| Publisher record and key history, once | about 500 |
| One publication without its proof (head fields, record, right edge) | about 117 (50 publications cost 6,183 against 444 for one) |
| Its head proof | 248 for the first, 152 each across fifty (13,787 against 6,183) |
| One entry of 250 words, whole | 696 |
| One entry by title and date only | 55 |
| One image | its own length and about 180 (16,562 for 16,384) |
| One deleted entry | 32 |
| One deleted publication, with its close proof (27.16) | 197 for the first, 183 each across fifty (9,907 against 780) |

At 524,288 bytes that is about 30 entries with one full-size image each, or about 590 text entries of 250 words, or any mix (computed from the rows above, not measured). Older entries leave by the newest-first fit and stay in each browser that holds them, in their links and in backups. Fifty publications cost about 13 KB before their entries.

### 27.4 Head proofs, and what a new browser does

A writer packs every head proof it holds. The publish ceremony signs one head, and that head's proof cannot be in the value the ceremony writes (27.1). It is in the next value this browser writes, whatever that write is for.

So with one browser writing, a browser that reads the value gets every publication signed, except at most one: the publication whose head the newest ceremony signed.

With two browsers writing in turn there can be one such head per writer. Browser B signs Notes and writes; B's value has no proof for that head. Browser A reads it, then signs Zine and writes; A never held B's proof, so A's value has no proof for Notes and none for Zine's new head. A third browser then finds two publications that ask once. It converges: when B next writes, its value carries the Notes proof, and each browser keeps every proof it reads. A proof is also dropped when its key was retired (27.11). The count is bounded by the number of browsers that signed since they last wrote again, not by the number of publications.

**MP2-192. A head without its proof.** The reading browser lists that publication and its entries like any other. It does not show a waiting "Sign" on home. The head is signed when the browser first needs it:

- a publish to that publication signs a newer head, which covers it; or
- the first "Copy link", "Open" or "Download file" on one of that publication's entries here makes one prompt, prepared before the button is enabled. The prompt signs the same tree at revision + 1 and writes the value. The entry's row then offers its link actions. The prompt comes first in the tap; the copy is a second tap, because a clipboard write after a passkey sheet is not reliable.

Options weighed:

| Option | New browser, to list everything | To share the newest entry of the last-published publication from the new browser | Cost |
| --- | --- | --- | --- |
| Chosen: proofs in the value, a missing one signed on demand | 1 | 1, once | one publication can ask once (one per browser that signed last, when several publish in turn) |
| Also carry that publication's previous signed head | 1 | 1, once (older entries: 0) | two heads per publication in the log and the value, for older entries only |
| One signature over every head (section 22's author head) | 1 | 1, once | the author tree, and its two-browser placement defect |
| Today (section 24) | 1 + 1 per publication | 1 more per publication | the owner's complaint |

No option removes the last prompt: the proof of the newest head exists only after the write that could have carried it. The owner decides whether the chosen cost is acceptable (27.12).

### 27.5 What a person does

Counts are calls the page makes, as `tests/e2e/prompts.ts` records them.

| Action | Section 24 as built | This section |
| --- | --- | --- |
| First visit, through the first published entry | 4 | **2**: create the passkey, "Sign and publish" |
| A later entry | 1 | **1** |
| A second publication, through its first entry | 3 | **1** |
| New browser, any number of publications, to list every entry | 1 + 1 per publication, then 1 "Sign" each | **1** |
| Share from the new browser | after its "Sign" | 0, or 1 once for the last-published publication (27.4) |
| Rename a publication, or change its expiry default | 1 ("Sign") | **2**: "Save" reads the passkey, "Sign" signs (27.16) |
| Delete an entry | 0, then 1 "Sign" | **1**: "Delete" in the confirm signs the head that names the deletion and writes the passkey (29.6, MP2-216; owner, 2026-11-23). A cancelled or refused prompt deletes nothing. 0 for an entry no signature here covers, which is dropped and writes nothing at the action (29.3 item 6). As first built: 0, then the passkey was written at the next publish, or by "Save" (1) |
| Delete a draft | 0 | **0**. A draft is in this browser only and never in the value, so nothing is written to the passkey and the copy state does not change |
| Delete a publication | 1 identity prompt | **1**: "Delete" signs its closing and writes the passkey (27.16) |
| Delete account | not built | **1**: "Delete account" signs the passkey's own deletion for the usage counts and writes nothing (30.1, 30.5). 0 when the prompt is refused or the passkey is gone: nothing is deleted, and "Remove from this browser" clears the browser with no prompt |
| Unlock a browser session | 1 | 1 |

- **Starting a publication** is name and look only, as before section 24. Its first publish signs its first head and writes the value. There is no "Create passkey", no "Approve with manifest.page" and no "Step 1 of 3".
- (Section 32.5, when built: the first visit is 3 prompts, because a new passkey is read before it is written, and the first entry is on the passkey at once.)
- **Sign-in** is one discoverable `get()` that reads. Its value brings the publisher, the key history, every publication and every carried entry. The sign-in with no value (rebuild from the time-coded handle and two more prompts) stays as it is.
- **"Save"** is one line at the top of home when this browser holds something the passkey's copy does not (entries another browser's write dropped, a close, or a deletion signed here that another browser's later head left out, 29.6). A head proof the value lacks is not a reason on its own. It is one `get()` on the identity passkey. It signs a head when a rename waits, and writes the whole value. Without it, the next publish writes the same bytes.
- **Refresh** in the account menu is one read of the identity passkey. The publication menus lose their own "Refresh".
- **Deleting a publication** is one prompt that signs its closing (27.16, which replaces the unsigned `closed` note this bullet first described). A deleted entry was an unsigned hash when this was written (24.12 item 6); 29.6 signs it, at the delete (MP2-216). A reader never learns of a close, since nothing carries it to one.

### 27.6 Capacity

`apps/web/src/studio/capacity.ts` survived the switch whole (`proven`, `refused`, `last`, the tiers, `afterRead`), and so did the newest-first fit across publications (`offersOf` and `withEditions` in `packages/protocol/src/v2/carry.ts` take a list of publications and merge them by time; format 5 passes a list of one). The `ahead` rule survived as a per-publication copy state. This section builds on all three.

What the iPhone showed (`results.md`): 8,388,608 bytes and below never failed. 16,777,216 was read back whole twice and could not be read once. At 33,554,432 and 67,108,864 the write reported `written: true` and every later read was refused. After that, a 1 MB write made the passkey readable again. So `written: true` does not prove storage, and a write past a provider's ceiling can make the whole value unreadable until a smaller write replaces it.

What the Mac then showed (`results.md`, sync tests): 100,000 and 786,432 bytes written on the iPhone were read on the Mac. 1,048,576 bytes removed the passkey from the Mac, twice, and a smaller write brought it back. The limit that matters is the carried one, between 786,432 and 1,048,576 bytes.

**MP2-193. Capacity rules.**

1. **Hard cap.** No value is ever offered above 524,288 bytes, on any device, whatever was learned. That leaves a third below the largest size seen to travel. `TIERS` ends at 512 KiB. Studio's `VALUE_BYTES` (the most it hands a merge) becomes the same number, so a larger value is refused before it is read as ours.
2. **Only a read proves a size.** `proven` moves only when a value is read back whole: this browser's own write, matched by length and hash, or a value of ours another browser wrote. `written: true` moves nothing but `last`. This is already how `capacity.ts` computes `proven`.
3. **Growth in steps.** A write is offered at most the larger of 131,072 bytes and twice `proven`, under the hard cap. Today's rule offers the tier above `proven`, which is the same step; the change is that no offer skips a step. A passkey of an unknown provider therefore reaches 512 KB only through 128 KB and 256 KB, each read back whole first. Every unlock is a read, so a step costs no prompt.
4. **The first offer stays 131,072 bytes.** The cap is measured on one provider. A browser cannot reliably tell which provider holds a passkey, so the first offer is the size that was safe before, and a value of ours read at sign-in raises `proven` at once. An author's value passes 128 KB only after about 140 text entries or 8 full-size images, so the steps rarely bind.
5. **A refusal** (`written: false`, a failed `get()`, a value read back cut short) lowers the offer as 23.3 says.
6. **Never shrink another browser's store.** A browser whose offer is smaller than the value it last read from that passkey does not write. It signs without writing, its copy is `unsupported`, and the account menu says "This browser cannot save to your passkey. Keep a backup." This reverses 23.3's "then it writes the largest value it can": with one value that rule would let one small browser (Chrome's 2 KB, below) erase every publication from the passkey for every device. The rule binds only on the offer. At equal offers the newest-first fit decides: with a 512 KB cap a full value is ordinary, a new entry evicts the oldest ones that no longer fit, and that is a normal write. An entry the fit left out is not a reason for "Save" either (27.7).
7. **A small passkey carries the newest entries that fit.** Rule 6 is about what was read. A passkey that never held more (a security key with 960 bytes) gets the fixed part, then titles, then the newest whole entries, by MP2-141's order across all publications.
8. **Recovery from an unreadable value.** When a read that names this browser's own passkey is refused and this browser's last write to it was larger than `proven`, Studio treats the value as unreadable, not the prompt as cancelled. The gate offers "Unlock without reading" (a `get()` with no large blob), then home offers "Save" with a value of at most `proven` (131,072 bytes when nothing is proven). The entries are still in this browser, so nothing is lost. `refused` becomes the size that failed. A browser that never wrote to the passkey (a new browser whose sign-in read is refused) cannot tell this from a cancelled prompt and holds nothing to write; it shows the gate's usual line, and the passkey is recovered from a browser that holds the entries, or from a backup. With rules 1 to 3 none of this should happen on a provider that behaves like the iPhone; the path exists because other providers are unmeasured.

**Chromium.** Chromium refuses the whole `get()` when `largeBlob.write` is larger than 2,048 bytes: "The 'largeBlob' extension's 'write' parameter exceeds the maximum allowed size (2kb)" (measured on the virtual authenticator, build 1243; a write of 2,048 bytes passes, 2,049 fails, random or zeros). The message is the browser's own check on the request, so it is likely the same with a real provider in Chrome. That is an inference until a real Chrome is tested (27.12). If it holds, Chrome can sign and can read, and falls under rule 6 for any author whose value is over 2 KB: it publishes, its links work, and its entries reach the passkey only when a browser that can write more reads them from a link or a backup.

### 27.7 Two browsers and one value

A write replaces the whole value. Read and write cannot share a `get()`, so a browser cannot check that it is current at the moment it writes. A stale write can therefore replace another browser's newer value. The design accepts that and makes it lose nothing. (Section 32.16, when built: no write to a passkey without a read of it that still counts, and each value names the one it was built on, so a replaced write is shown and repaired wherever a browser that saw it reads again.)

**MP2-194. Merge.** Reading a value merges it per publication:

- The list is a union by publicationId. A close in `closed` whose proof verifies removes that publication here and stays for ever, so a stale value cannot bring it back; a close whose proof fails is dropped (27.16).
- Each publication merges by MP2-124 and MP2-126 restricted to it, which is today's `mergePublication` without its delegation checks: the same head is nothing new; a head that extends this browser's is taken; an older head leaves this browser ahead of the passkey; a fork keeps the head with the higher revision, at equal revisions the lower head hash, and republishes this browser's entries on top (as built, 27.15 item 21). Two heads over the same tree are ordered by their settings first, and settings a taken head does not carry stay in the browser that signed them (27.16).
- A publication the value does not list, and that is not in `closed`, stays here.
- A deleted entry's hash drops the entry here. An expired stub follows 24.8's clock rule.

**Copy state.** There is one copy state for the value, per identity passkey: `current`, `stale` (this browser holds something the value lacks), `ahead` (the value holds something this browser could not take), `unsupported`. After a merge the copy is `stale` exactly when a publication, a newer head, a deleted entry or a closed id here is missing from the value. An entry the fit left out of the value does not make it stale: at the cap that is the ordinary state, and the entry stays in this browser.

**`ahead` blocks the write, not the signature.** While any publication in the value could not be taken (an `unverified` relation, a damaged entry), this browser signs and makes links, and writes nothing, so it cannot erase what it could not read. The publication shows "Needs its newest link" as today. A value that cannot be related should be rare: it needs a publication whose carried run does not reach the head this browser holds, after about 590 text entries or 30 images were published elsewhere since this browser last read. Carrying such a publication through untouched would lift the block; it needs each publication packed as its own stream, and is not in the first build.

**The journey that proves it** (`tests/e2e/one-value.ts`, virtual authenticator, the script copying the value between browsers as the provider's sync):

1. Browser A publishes "A1" to Zine and "A2" to Notes. B signs in with one prompt and lists both.
2. A publishes "A3" to Zine. The script does not copy the value to B yet.
3. B, without reading, publishes "B1" to Notes. The script copies B's value over A's. The passkey now lacks "A3".
4. A unlocks (one read). A lists "A1", "A3" in Zine and "A2", "B1" in Notes. Home shows "Save". A publishes "A4": one prompt.
5. The script copies A's value to B. B unlocks. B lists all five entries in the same publications. No entry is missing in either browser, and no fork chip shows.
6. The same again with both browsers publishing to Zine: the fork rule keeps one order, both entries survive, and the republished one shows its "Edition 3 is now 4" chip.

`packages/core/test/v2/one-value.test.ts` holds the same orders with the software signer, plus: a closed id against a stale value; a third browser that signs in between steps 3 and 4 and later converges; the two-writer case of 27.4 (a third browser finds two heads without proofs after step 4, and one after B writes again); a retired key's proofs dropped (27.11).

**Two identity passkeys are two copies.** Each passkey has its own stored value. A publish writes the passkey that signed. The other goes stale. A sign-in with the stale one brings an older state, and the merge is a union, so nothing held is lost; a browser that has only ever seen the stale passkey sees the older state. The Passkeys dialog shows "Save" beside a passkey whose copy is stale here (one `get()` on that passkey, write only). Losing a passkey loses nothing another copy, a browser, a link or a backup holds.

### 27.8 The cost of writing the whole value

Tap to prompt does not grow with the value. Every ceremony is prepared before its button is enabled (24.12 item 4), and `tests/e2e/prompt-timing.ts` measured 1.3 ms median at 128 KB with the CPU slowed 6 times. What grows is the preparation, which is the time the button stays disabled.

The first draft of this section measured the format 5 packer up to 8 MB and planned for it: images outside DEFLATE, packing in a worker, a packed value kept per state, bytes instead of Base64url across the ceremony, and rows read by need. Under the 524,288-byte cap those are dropped. What the measurements still say at this size (headless Chromium 1243 on this Mac, CPU slowed 6 times, software-key fixtures, read to one figure): a value that fits is one encoding, about 0.3 s for 55 image entries in 931,091 bytes and 3.4 s for 2,200 text entries in 831,006 bytes, so about half that at the cap. A value that does not fit was encoded about eleven times to bisect the cut: 2.5 s for images and 59 s for text at 1 MB.

**MP2-195. Keeping preparation short.**

1. **Bytes are prepared before the tap.** Unchanged from 24.12 item 4. The ceremony holds the packed value before its button is enabled.
2. **No bisect.** The packer estimates what each entry adds, picks the cut from the estimates, and encodes the whole value a bounded number of times, not once per bisect step. Build step 2 measures the format 5 bisect at the cap first and replaces it only if it shows; the measurement and the outcome are in 27.15.

Target, measured by `tests/e2e/prompt-timing.ts` at a full 524,288-byte value with the CPU slowed 6 times: tap to prompt under 50 ms.

The write itself took 3.2 to 9.3 seconds on the iPhone at every size from 256 KB to 8 MB, Face ID included (`results.md`). That time is the provider's and is the same for a small value.

### 27.9 The virtual authenticator and large values

"The passkey refused the size. Try again." has one source: a `get()` that fails with NotSupportedError while a write was asked (`apps/web/src/studio/passkey.ts:93` and `:131`). The synthetic large blob (`tests/e2e/large-blob.ts`) never raises it: it takes the extension out of the request, and over its cap it answers `written: false`. So a three-image entry that got that line was published in a run without the synthetic blob (`tests/e2e/hands-on.ts` and `refusals.ts` part 5 install none), and met Chromium's own limit. This is deduced from the code and the measured limit; the run that printed the line was not found. Measured (27.6): Chromium fails the whole `get()` for any write over 2,048 bytes, and its virtual device stores a write of at most 963 random bytes (`written: false` from 1,024). Three images are about 48 KB.

The synthetic blob has two limits of its own:

- its cap, 131,072 bytes by default (a parameter);
- it keeps each value as Base64 text in `localStorage`. One item holds at most 5,241,856 characters in this Chromium (measured), which is 3,931,392 bytes of value, and every value shares the origin's quota with Studio's own keys. A 524,288-byte value is 699,052 characters, so the blob stays in `localStorage`; the move to IndexedDB planned for 8 MB is dropped.

How the journeys cover the cap:

1. `one-value.ts` runs at the default 131,072.
2. `prompt-timing.ts` passes a cap of 524,288 and reaches a full value the way a browser does: a write at 131,072, then at twice what was read back, until the offer is 524,288 (four writes as built, 27.15). It asserts the written length before it measures.
3. `refusals.ts` part 5 stays on Chromium's own 2 KB limit, and gains the check for MP2-193 rule 6: a browser that read a larger value signs without writing.
4. MP2-193 rule 8 (recovery from an unreadable value) should not arise under the cap on a provider that behaves like iCloud Keychain. Whether the build includes it is in 27.15.
5. All of this is synthetic. The device checks are in 27.12.

### 27.10 Expiry, images and long entries

- **Expiry (24.8)** holds as written, with "the publication's passkey value" read as "the value". Each device prunes by its own clock at unlock, at every read and before every write. A pruned entry leaves the value at the next write, which any publish to any publication now is, so expired entries leave sooner than with one store per publication. The stubs and the clock rule do not change. MP2-193 rule 6 does not count expired entries.
- **Image treatments and external images (25)** hold. AssetRecord2, the treatments and MP2-172 to MP2-174 do not change. MP2-175's content kind 4 carries over, with the image bytes in `images`. Treatments still matter for links: a dots image of 2 KB fits a link that a 16 KB photo does not. They matter for the store too: 512 KB holds about 30 full-size photos, and about 250 dots images of 2 KB.
- **Long entries (26)** hold. 26.4 modelled a 20,000-word entry at 55 KB and at 101 to 115 KB with 15 images. That nearly filled a 128 KB passkey and is about a fifth of 512 KB. So the newest four or five such entries are carried whole, and older ones leave by the newest-first fit. A link is still bounded by what a chat app passes (26.3), so the split into parts stays as section 26 defines it.

### 27.11 What is deleted, what stays

Deleted in the same wave, with nothing kept beside the new form:

- **Protocol:** Delegation, SignedDelegation and `delegation.ts`; purpose `delegation`; MP2-150, MP2-152's `delegations`, MP2-154 (re-key and close by `from`), MP2-155's publication handles; pack shapes 28 to 31 and members 76 to 80; value formats 4 and 5; the delegation vectors and `delegated-link.test.ts`.
- **Core:** the identity row's per-publication `key`, `chain`, `pending`, `holder` and `delegationHash`; `publication.addKey`, `publication.prepareDelegation`, `publication.prepareClose`; `identity.merge` and `publication.merge` as two operations (one `value.merge` replaces them); `relateChains`, `retiredHere`, `unionEntry`; the refusals `delegation-mismatch`, `retired-key`, `key-listed`; the per-publication copy state.
- **Studio:** the publish dialog's "Create passkey", "Approve with manifest.page" and "Unlock" stages and "Step n of 3"; "Replace passkey"; each publication's "Unlock" and "Refresh"; the "Other publications" line after a publication passkey signed in; the Publications group in the account menu and the Passkeys dialog; publication passkey names and the rename signal; "Delete with passkey" and "Also remove its passkey from this device"; `armPublicationKey`, `isPublicationHandle`, `canReplace`.
- **Reader and CLI:** the line "Signed by a key this publisher gave this publication" (`packages/reader/src/page/messages.ts:39`, `packages/cli/src/cli.ts:668`); the CLI's `holds: 'publication'` mode and its commands that take a handed-over publication.
- **Journeys:** `replace-passkey.ts`, `retired-key.ts`, the publication-key parts of `custody.ts`, `linked.ts` and `linked-screens.ts`. `one-value.ts` replaces `linked.ts`.
- **Amendments:** the 2026-11-23 row for linked passkeys is superseded. HUMAN-AGENTS.md MP-ACT-004 and MP-ACT-007 lose "an agent's scope is a delegation to one publication".

What stays, and how it works with one value:

- **Kept from the switch:** delete controls for entries, publications and drafts; the identity passkey's name ("manifest.page · date, time"); every ceremony prepared before its tap and committed after; the first sign-in with one `create()` and an epoch 0 that carries no approval (24.12 item 1), now proven by the first head proof instead of the first delegation; expiry; treatments; the deleted list; forks and republishing; `capacity.ts`.
- **Adding a second identity passkey** stays four prompts (five once section 32 is built: the new passkey is read before it is written, 32.5): create, confirm (the new key's key-accept), approve (a key this browser uses), "Save to new passkey". The fourth cannot be folded in: the value must hold the key history that names the new key, and that history exists only after the third. The value it writes is now the whole value, not a list.
- **Retiring a passkey** is the same key-history transition as today. Its approval is one `get()` on a remaining passkey, and that `get()` writes the value. The value cannot hold the approval made in its own ceremony, so the retirement reaches the passkey with the next write; home shows "Save" until then.
  - **What happens to heads the retired key signed.** Until now publication keys signed heads, so retiring an identity passkey touched none. Now it does. The verifier's rule is MP2-190's: the proof's key is active in the last record of the link's chain. A link made before the retirement ends its chain before it, so it keeps verifying. That is the reach revocation has always had here: only readers that receive the newer chain learn of it.
  - **Studio never makes a link under a shortened chain.** Every link it makes carries the whole key history it holds. So after a retirement, a head whose proof is by a key no longer active counts as a head without its proof (MP2-192), in this browser and in any browser that reads the value: the packer leaves that proof out, and a reader of the value drops one it finds. Each such publication is signed again by a remaining key at its next publish, or with one prompt the first time one of its entries is shared. Retiring therefore costs up to one prompt per publication the retired key signed last, spread over first use. The other choice, cutting the chain at the last epoch where the key was active, costs no prompt and would let a stolen retired key keep making links that Studio itself would treat as current; not taken.
  - Listed for independent review.
- **The CLI key** is an identity key: a software credential in the operating system's key store, active in the key history, reported as unverified and never called a passkey (amendment 2026-11-22). A CLI that founded its publisher signs heads with the founding key, as its `identity` mode does today. A CLI added to a Studio publisher is added like a second passkey, with its public key and credential id pasted in place of the `create()`. It has no stored value: its project directory is its store, and it exchanges with Studio through links, files and backups. It can sign for every publication. That is the scope question in 27.12.

### 27.12 Open questions

For the owner, all answered:

1. One prompt can remain on a new browser: sharing an entry of the publication that was published last elsewhere (27.4). **Accepted as designed** (owner, through the coordinator, 2026-11-22).
2. Scope. With no delegations, an agent's or collaborator's key signs for every publication. **Accepted**: "Yes build it, one key for all is fine".
3. A deleted publication is an unsigned entry in the value (27.5). **Rejected** by the owner, 2026-11-23: "Uh no? Deletion should require a confirmation". Deleting a publication is a signed act (27.16).

For a real device (none blocks the design; each can change a number in it):

1. Answered: iCloud Keychain carried 786,432 bytes from iPhone to Mac and not 1,048,576 (`results.md`). Still open: Mac to iPhone at the cap, and how long a 524,288-byte value takes to arrive.
2. Does a real Chrome with a real provider refuse writes over 2,048 bytes, and can it read a 512 KB value? This decides whether Chrome is a full Studio browser or one that publishes without storing (27.6).
3. What Google Password Manager, a hardware key and a Windows passkey hold, and whether any reports `written: true` falsely at a small size.
4. Packing and unpacking time on the iPhone at 512 KB.
5. Whether a clipboard write straight after a passkey sheet works in Safari (27.4 assumes it does not).

### 27.13 Definition of done

Counts from `tests/e2e/prompts.ts` in `tests/e2e/one-value.ts`, each prompt within 50 ms of its tap:

| Journey | Prompts | Shape |
| --- | --- | --- |
| New browser, three publications with entries, to home listing every entry and sharing them | 1 | `get+read/0` |
| The same browser sharing an entry of the publication published last elsewhere (27.4), counted apart | 1, once | `get+write/1` |
| First visit, through the first published entry | 2 | `create`, `get+write/1` |
| A later entry | 1 | `get+write/1` |
| A second publication, through its first entry | 1 | `get+write/1` |
| Deleting a published entry (29.6, MP2-216) | 1, after the confirm | `get+write/1` |

And: no "Sign" waits on home after a sign-in; no `get()` allows more than one credential with a write, and none reads and writes together; the two-browser journey of 27.7 loses no entry; tap to prompt stays under 50 ms with the CPU slowed 6 times at a full 524,288-byte value; no value over 524,288 bytes is ever offered; deleting an entry, a publication and a draft still work; the reader verifies links and does not show "Signed by a key this publisher gave this publication"; a search of `packages`, `apps` and `tests` finds no Delegation record, operation, refusal or screen.

### 27.14 Build plan

Each step lands on main on its own and leaves the site working. Steps 1 to 3 add code nothing calls yet. Step 4 is the switch.

| Step | What | Check |
| --- | --- | --- |
| 1 | Protocol: Link format 4 (build, inspect, pack shapes), the `publication-head` proof by an identity key, the model in `factory/protocol-v2` first | new vectors; the mutation test over the new link; a head proof by a retired key, by another publisher's key, and a format 3 pack refused |
| 2 | Protocol: value format 6, pack and unpack, both bounds, the fit without a bisect if the bisect shows at the cap | `values.test.ts` rewritten; property tests (unpack of pack is the same state; the packer never writes what the reader refuses, repetitive entries included; the fit against the bisect); measured sizes replace 27.3's estimates |
| 3 | Core: `value.merge` (union, closed ids, per-publication merge), one copy state, publish and sign ceremonies on the identity key, proofs carried, `publication.delete`, MP2-192, MP2-193 rule 6 | `one-value.test.ts` with the software signer: the orders of 27.7; `expiry-store.test.ts` still passes |
| 4 | The switch, one commit: Studio (gate, publish dialog, home, Passkeys, settings), `capacity.ts` rules, the CLI, the reader's line; everything in 27.11 deleted | `bun run check`, `bun run test`; `one-value.ts` with 27.13's counts; `refusals.ts`, `signin.ts`, `gate-quiet.ts`, `expiry.ts`, `images.ts`, `custody.ts`; screens looked at 320, 390, 768 and 1280 in Chromium and Ladybird |
| 5 | The cap: `prompt-timing.ts` at a full 524,288-byte value | 27.8's target |
| 6 | Review and device: Codex on protocol, signing and the unsigned parts of the value (`closed`, `deleted`, a head with no proof, a retired key); the owner's device list in 27.12 | findings closed; device results recorded in `results.md` |

The risk is step 4: a switch this wide found thirteen departures last time (24.12). Departures of this build are recorded in 27.15 when the switch lands.

### 27.15 As built (2026-11-23)

Built as 27.1 to 27.14 say, except as listed here. All browser evidence is Chromium's virtual authenticator with the synthetic large blob (`tests/e2e/large-blob.ts`). None of it is a real passkey, provider or sync.

**Measured.** `tests/e2e/one-value.ts`, counted by `tests/e2e/prompts.ts`, every prompt within 0.4 ms of its tap:

| Journey | Prompts | Shape |
| --- | --- | --- |
| First visit, through the first published entry | 2 | `create/0`, `get+write/1` |
| A later entry | 1 | `get+write/1` |
| A second publication, through its first entry | 1 | `get+write/1` |
| New browser, three publications, to home listing every entry | 1 | `get+read/0` |
| Copying the links of the two publications that have their proofs | 0 | |
| First share tap on the publication published last elsewhere (27.4) | 1, once | `get+write/1` |

`tests/e2e/prompt-timing.ts` at the cap, CPU slowed 6 times (a fixed loop ran 6.3 times slower), three runs of five publishes on this Mac at a load average of 2 to 3.5, which agreed: the value written was 512,496 to 523,932 bytes, never over 524,288, with 54 of 64 entries carried whole. Tap to prompt was 0.6 to 2.0 ms for "Sign and publish" (medians 1.3 to 1.8), 3.6 to 5.2 ms for home's "Sign" after a rename and 0.7 to 2.3 ms for "Save" (one sample a run each). "Sign and publish" stayed disabled 1.3 to 1.8 s while the value was prepared, and 0.3 s unslowed. The offer grew 131,072, 248,988, 492,100, 524,288, each step only after the value before it was read back whole. Not a phone and not a real provider: the provider's own write time (3 to 9 s on the iPhone) is not in these numbers.

A one-edition link is 430 bytes in format 4 against 660 in format 3 (software-key fixtures).

**Departures.**

1. **The value is one DEFLATE stream.** No separate `images` part, no length prefix (27.3 as corrected). The cap made them unnecessary.
2. **A head proof in the value** is `[keyIndex, nonce, clientDataJSON, authenticatorData, signature]`, with `profile` and `credentialId` also left out. It costs 152 to 248 bytes, not the 110 to 150 estimated. The frame's compact proof forms would save about 35 bytes each; not done.
3. **The fit is not a bisect.** At the cap the format 5 bisect cost 174 ms for images and 1,659 ms for text when the value overflowed (Bun, unslowed), 9 and 19 times the case that fits. The packer now weighs each step from its CBOR, takes the largest step the estimate admits and makes at most four whole encodings: 25 ms and 228 ms. Its cut is slightly smaller than the bisect's (647 whole text entries against 651). The 2% bound of 27.8 does not hold for values of a few kilobytes whose documents are shared across publications (up to a quarter fewer entries) or for 250 KB documents that repeat each other; there the test only requires a value the reader takes. Both bounds (524,288 packed, 8,388,608 inflated) are checked, with repetitive entries in the property test.
4. **Dropped with the cap (27.8, 27.9):** the packing worker, the packed value kept per state, bytes instead of Base64url in the ceremony, rows read by need, the synthetic blob in IndexedDB, `falseSuccessOver`, `large-value.ts`.
5. **MP2-193 rule 8 (recovery from an unreadable value) is not built.** Under the cap it should not arise on a provider that behaves like iCloud Keychain. Other providers are unmeasured; if one loses a value at or under 524,288 bytes, a browser that holds the entries has no "Unlock without reading" path yet.
6. **Rule 3's step is twice the value read back**, so the offers are 131,072, then twice what was read, not the fixed tiers. The tier rule stalled: the fit always stops a little short of its bound, so a value read back at 129,085 bytes offered 131,072 again and the cap was never reached. It takes four writes to reach the cap, not three.
7. **Rule 6 compares the offer with `proven`**, the largest value of ours this passkey was seen to hold. A browser that fails the whole `get()` over a write (Chromium's 2 KB check) keeps that refusal across reads; otherwise it would offer 128 KB and be refused in every session. Such a browser, after reading a value over 2 KB, gets one refused prompt once and then signs without writing.
8. **One copy state, not one per identity passkey.** It is for the passkey this browser signs with. The Passkeys dialog has no "Save" beside a second passkey (27.7). A sign-in with the other passkey still merges by union.
9. **`value.merge` takes a newer key history from the value**, after verifying every epoch from epoch 0, and a diverged one makes the copy `ahead`. Without it a browser would stay `ahead` for ever or write an older key history back. The value is unsigned, so this is authority state taken from unsigned bytes on the strength of the signatures inside it. Listed for independent review.
10. **A proof in a value that fails verification is dropped and its head is taken without it**, as a head with no proof. Refusing the publication would leave every reader `ahead` with no write able to replace the value.
11. **Deleting a publication that was never published closes nothing**: it was in no value. Expired entries are not a reason for "Save".
12. **"Save" signs one waiting rename per prompt** (the first by publicationId) and writes the value. Adding or retiring a key makes the copy stale.
13. **"Save" is a button with no sentence.** Backing up while a head lacks its proof shows "Share or publish to “{title}” first, then back up." and makes no prompt, since "Back up" does not name one.
14. **Build order.** Steps 1 and 2 landed on main beside the old code. Step 3 (core) was built with the switch, not before it: its state shapes replace the ones the old engine used, so a copy beside them would have been thrown away.
15. **The CLI** signs with its identity key and has no command yet for adding a CLI key to a Studio publisher (27.11). `publication adopt` needs an existing publisher.
16. **Link checks.** The key-active check runs before the purpose check, in version 1's order, so a head proof by a key that is not active and has the wrong purpose is INVALID_AUTHORITY. A key not active in the last epoch of the link's chain (retired, never in the history, another publisher's) is INVALID_AUTHORITY at `/authorization/keyId`; a wrong commitment or credential is INVALID_PROOF; a pack whose first byte is 3 is UNSUPPORTED_VERSION. The packer derives the head proof's `keyId` from the last epoch's active keys only.
17. **The value carries each publicationId** (its record frame derives nothing), and the reader checks it against the one the record's seed gives. `packValue` leaves out a proof by a key not active in the last epoch and counts the proofs it wrote. A value over 524,288 bytes or inflating past 8,388,608 is SIZE_LIMIT.
18. **Proofs are judged against this browser's own key history**, not the value's: a proof counts only while its key is active in the last epoch this browser holds.
19. **`unsupported` survives a read.** Only a successful write clears it. A ceremony refused as out of date whose `get()` still reported `written: true` marks the copy stale, since the passkey now holds a value this browser did not commit.
20. **The software signer (CLI, tests) signs head ceremonies only.** A "Save" ceremony signs nothing and the CLI has no stored value.
21. **Three merge rules changed** (`packages/core/src/v2/merge.ts`), found by tests of two browsers signing the same tree. They change MP2-126 as core applies it and are listed for independent review.
    - **Same tree, equal revision.** Two new browsers that each make the on-demand sign of 27.4, or each sign a rename, produce two heads with one size and root at one revision. Each called the other's head older and kept its own, so each stayed stale and every "Save" made the other stale again. Now the lower raw head hash wins on every browser. As first built, a rename that lost was dropped without notice and could lose to a re-sign that changed nothing; 27.16 replaces both.
    - **A fork keeps the higher revision, and only at equal revisions the lower head hash.** A republished head is the winner's revision + 1, so it is above both sides of the fork it settled. Before, a browser that read its own pre-fork value could see a fork again, compare unrelated hashes, and republish entries a second time (the fork test failed 6 of 60 runs).
    - **The fork point is at least the highest sequence where both sides hold the same edition**, since an edition names the one before it. Before, a smaller head losing to a larger one could prove only a fork point of 0 and republished the shared first entry. This trusts the value's whole rows to be a valid chain; a hand-made unsigned value with a malformed chain could raise the fork point and make the loser skip a republish.
    - A backup or link at an equal revision over the same tree with a lower hash is now taken, where it was refused as not newer. A three-way fork is untested.
22. **Old passkeys at the gate.** As first built, the gate recognized a passkey of the linked scheme and refused it with a sentence. Removed on the owner's word (27.16 item 1). Such a passkey is now treated like any other: one with bytes that are not a value goes to the sign-in with no value.
23. **Shape numbers.** 27.11 named pack shapes 28 to 31 and members 76 to 80. The delegation shapes were 23 to 26 and the members 72 to 76. Format 4 has 24 shapes and 72 members, and its link is shape 23.

**For independent review** (none has run; Codex was unavailable): the format 4 walk and its codes; that a link whose trailing key-history epochs are cut off still verifies when its signer is active in the last epoch that remains (27.2 and 27.11 intend it for old links; it also lets anyone shorten a chain); that with a bare epoch 0 nothing commits to that record's `createdAt`; item 9; the unsigned parts of the value (`closed`, `deleted`, a head with no proof, a retired key's proofs); epoch 0 without an approval, now proven by the first head proof.

**Owner:** answered on 2026-11-23; see 27.16. Device checks are in 27.12.

### 27.16 The owner's answers after testing (2026-11-23)

The owner tested the build of 27.15 and answered three questions. Each answer changes the design above; where this section and an earlier one differ, this one holds. All browser evidence is Chromium's virtual authenticator with the synthetic large blob, never a real passkey. All core and protocol evidence is software keys.

**1. Old passkeys.** On the gate refusing a passkey of the linked scheme: "Thats fine, and again, i am the only user right now so this isn't a concern". No compatibility handling is wanted, so the recognition and its sentence are gone (27.15 item 22). "Remove everything from this browser" also deletes the `manifest-studio-publications` database, with no wording.

**2. Deleting a publication is signed.** On deleting with no passkey prompt: "Uh no? Deletion should require a confirmation".

**MP2-196. A close.** A publication is closed by a `publication-close` proof: a `webauthn-es256-v1` assertion whose commitment is the publicationId, by an identity key. The id is the hash of the publisher and the publication's seed, so the proof names both. (Section 31, MP2-212: the commitment is now the publication's identity, the digest of the publisherId, the publicationId and epoch 0.) Purposes become `["authority", "key-accept", "snapshot", "publication-head", "publication-close"]`. A close appears only in the identity passkey's value, a browser's identity row and a backup. It is never in a link, and a reader never learns of it.

- **In the value.** `closed` holds `[publicationId, proof]` (27.3). A close with no proof is not a value this build reads.
- **Who may close.** A close counts when its key is one the verified key history ever named active. A key retired later still counts. With the head rule (active in the last epoch) retiring a passkey would bring back every publication it had closed, in each browser that had not read the close. The cost: someone holding a retired key can sign a close. To reach the author's browsers it must be written to a passkey they read, which needs an active passkey. Listed for independent review.
- **Merge and restore.** `value.merge` verifies each close under the key history this browser holds, after taking a newer history. A close that verifies removes the publication here, and this browser keeps the close and carries it in every value it writes. A close that fails (another publication's proof, another key, a changed signature) is dropped and the rest of the value merges, as a head proof that fails is (27.15 item 10). The publication stays, this browser's copy is stale, and its next write puts the publication back. A restore verifies each close in the backup under the backup's key history and refuses a backup with one that fails. So a stale or forged value deletes nothing.
- **The ceremony.** `publication.prepareClose` returns a `close` ceremony for the identity key this browser signs with. Its get() signs the close and writes the value as it stands, the publication still in it: the value cannot hold the proof its own get() makes (27.1). `ceremony.commit` verifies the proof and removes the publication, its log, rows, drafts and settings here. The copy is then stale whatever `written` says, and home shows "Save"; the close reaches the passkey with that Save or the next publish. Other browsers keep the publication until they read a value that carries the close.
- **Never published.** A publication with nothing published was in no value. `publication.prepareClose` returns no ceremony for it and `publication.delete` removes it with no prompt. `publication.delete` refuses a published one with `close-needs-signature`.
- **Studio.** The confirm ("Delete “Name”?", its entry count, "Cancel", "Delete") is unchanged. For a published publication "Delete" carries the passkey icon, is enabled once its prompt is prepared, and its tap is that one prompt. A cancelled prompt says "The passkey request was cancelled. Nothing was deleted." and keeps the button.
- **The CLI.** `manifest publication delete` signs the close with its identity key under that key's policy, and its approval names the publication.
- **Entries and drafts stay as they were.** Deleting an entry makes no prompt and travels as an unsigned hash (24.12 item 6); deleting a draft is local. The owner's sentence answered the question about publications. What this leaves open: a stale or forged value can still delete every entry of a publication one by one, though not the publication. Signing entry deletions would cost a prompt per entry, or a signed list per publication. Not built; the owner decides. (Decided and built since: 29.6 signs the list in the head, and MP2-216 makes the delete its one prompt.)
- **A row or backup from before this.** A browser that deleted a published publication under the build of 27.15 holds its id with no proof. That entry is left out when the row is read, since an unsigned close counts for nothing: the publication is already gone from that browser, and a value that still lists it brings it back. A backup or a command-line project file holding such a row is refused as malformed.

Measured in `tests/e2e/one-value.ts`: deleting a publication is 1 prompt, `get+write/1`.

**3. A settings change is never dropped silently.** On a rename lost when two browsers rename without reading each other: "Thats a problem, are we able to soft poll for changes?"

Nothing can be polled. There is no server and no store besides the passkey, and every read of a passkey is a user-verified prompt. Two things are built instead.

**MP2-197. Settings in a merge.**

- **Order of two heads over one tree.** The head naming the later PublicationRecord2 (`revision`) wins; then the higher head revision; then the lower raw head hash. So a head that changes settings beats one that does not, at any head revision, and every browser orders the same two heads the same way. This replaces 27.15 item 21's first rule. A head can now replace one with a higher head revision over the same tree; forks between different trees keep 27.15's rule.
- **Settings a head does not carry.** When this browser takes a head (same tree, a longer tree, or a fork) and its own settings matched the head it held, it checks whether the taken head's record carries them: the same record, or the record right after it (it names this one as `previous`). If so the settings follow the head, as before. If not, another browser signed without reading them: this browser keeps its settings, which now differ from the head and wait for a signature, and `value.merge` lists the publication in `resign`.
- **What cannot be told.** A record two or more revisions past this browser's cannot be checked from what a value carries, and is taken as carrying them. So a browser that changed settings twice without reading replaces another browser's single change without a word. Reading before each change (below) makes that need two unread changes on one side.
- **Home.** `publication.list` reports `settingsWait` when local settings differ from the head. Home shows "Sign" for it, whether or not the head has its proof here (before, a head taken without its proof hid the button). In the session whose read kept the settings, the button reads "Sign again". One tap is one prompt: it signs this browser's settings at the next revision and writes the value. Every other browser then follows it. Nothing else is said on the screen.
- **Any signature applies them.** Kept settings are ordinary unsigned settings. A publish to that publication, or a "Save" that signs a waiting rename, signs them too.

**Read before signing a settings change.** In a published publication's settings, "Save" first reads the passkey (one prompt, prepared when the dialog opens) and merges, then saves the fields the person changed over what the merge left, and the dialog's button becomes "Sign" (one prompt, prepared before it is enabled). Fields the person did not touch keep what the other browser signed. If the read shows the publication was closed elsewhere, the dialog closes and the publication is gone. Closing the dialog before "Sign" leaves the change on home's "Sign". A publication with nothing published saves with no prompt. Publishing an entry stays 1 prompt.

Measured in `tests/e2e/one-value.ts`: a rename is 2 prompts, `get+read/1` then `get+write/1`, each within 1 ms of its own tap. Two browsers that rename one publication without reading each other: after each reads the other's value, exactly one shows "Sign again" and keeps its own name; its tap is 1 prompt, and the other browser then shows that name.

**Two tabs of one browser.** They share one IndexedDB, so their data cannot diverge, and a ceremony is bound to the identity serial, so a tab cannot commit a prompt prepared before another tab's change (it says "This changed. Try again." and prepares again). What was stale was the screen. Home now listens on the store's BroadcastChannel (`manifest-studio-changes`) and lists the project again when another tab commits, after any prompt in flight.

**On-screen strings added:** "Sign again"; "The passkey request was cancelled. Nothing was deleted." **Removed:** "Studio no longer uses this passkey. Nothing was saved."

**For independent review** (none has run): MP2-196's rule that a retired key's close counts; a close accepted from an unsigned value on the strength of its signature; the order of heads over one tree, which lets a lower head revision replace a higher one; `carries` taking a record two revisions on as carrying this browser's settings.

### 27.17 Passkeys that cannot carry issues (as built, 2026-11-30)

The owner's device tests (https://iammatthias.com/posts/1795982955915-passkeys-and-largeblobs): Apple Passwords synced a 1,020 KB value Mac to iPhone and not 1 MB; a write over that reports success, reads back on the writing device and never syncs. In Helium (Chromium) every `largeBlob` write over 2 KB threw "NotSupportedError: The 'largeBlob' extension's 'write' parameter exceeds the maximum allowed size (2kb)", and the post attributes the cap to Chromium; a failed write did not harm the passkey. The owner: "we need to detect non-mac / non-ios environments and make it clear that they can publish freely with a consistent identity but their content will not travel with the passkey". The 512 KB cap (MP2-193 rule 1) stays under the measured sync limit.

1. **A size refusal never costs a signature.** Before this, `refusedWholeForItsWrite` (platform.ts) took a failed `get()` for Chromium's size refusal only when it came within 400 ms, with focus, and over every size seen; otherwise the act ended "Cancelled" and learned nothing (reproduced in `tests/unit/size-refusal.test.ts`: unfocused, slow, and under a value read earlier). `NotSupportedError` on a write over 2 KB is now certain (`sizeRefused`): a person's cancel is `NotAllowedError`. The limit is learned before the call is made again. A signature (publish, rename, delete, close) is 2 `get()` calls and 1 sheet the first time, then 1 call; a Save is 1 call, no sheet, and ends `too-large` with the limit learned: it still shows "The passkey could not store this. Back up, then try again." once, and the next listing prepares a Save that fits, or none under rule 6. The timing rule stays for engines that say otherwise. The name-based path and these counts are proven by a stubbed `get()` in Bun; the virtual authenticator's refusal is quick and focused, which the timing rule already caught.
2. **One state per passkey, derived** (`carryOf`, passkey-value.ts, from the capacity record and the support record): `cannot` when creation said no large blob, a refusal came at or under 960 bytes, or writes are held to 2 KB (a learned whole refusal, for every passkey in that browser, or a security key) and no value of ours over 2 KB was read from it; `carries` when such a larger value was read (another browser stored the issues there, MP2-193 rule 6), or large blob is supported and a value of ours was read back whole at 768 bytes or more; `unknown` otherwise. The smallest useful value (the publisher, one publication with its head proof, one issue's title) measures 731 bytes with the software-key fixtures, so the brief's rule "refused at or under the smallest useful value" alone would call a 2 KB Chromium passkey one that carries. It holds a few titles and no issue a reader can open, so the 2 KB limit counts as `cannot`.
3. **Before any passkey exists, a guess** (`mayCarry`, platform.ts): a user agent naming iPhone, iPad or Macintosh, with no `Chrome/` and no `navigator.userAgentData` (only Chromium engines expose it, and Chromium caps every write at 2 KB on every system, so its `platform` adds nothing). Every other browser is guessed not to carry. A user agent can lie, and a Mac's passkey may be in another password manager; what the passkey then does decides.
4. **Words.** "Any device with this passkey publishes as the same publisher." and "Your issues and drafts stay in this browser. Back up to move them." Both under the publisher name while a passkey is made where the guess says no, and in Passkeys once this browser's passkey is `cannot`, so never for a passkey another browser filled. The second, alone, replaces "This passkey cannot store publications. Keep a backup." in the account menu, which now also shows for `cannot`. "This browser cannot save to your passkey. Keep a backup." stays for rule 6 (a larger value read than this browser may write), where the issues are on the passkey.
5. **Docs.** `/docs/passkeys#where-your-issues-travel` lists Safari with Apple Passwords (up to 512 KB), Chromium browsers with their own password manager (2 KB), and others (varies); a backup always moves everything.

Not measured on a device: Chrome on a Mac with an Apple Passwords passkey (guessed `cannot` from the post's attribution), Firefox, Windows Hello, Android, other password managers.

## 28. The widened branding record (2026-11-23, accepted)

The owner approved the theme prototype (`factory/research/themes.md`, option B of "What it signs"). This section widens MP-CNT-006's catalog. The record keeps exactly six members, `version`, `palette`, `typeface`, `layout`, `accent` and `publisherMark`, and `version` stays `1`. Nothing is deployed, so this is the one format.

### 28.1 The catalog

| member | holds |
| --- | --- |
| `palette` | one of the ten ground names `paper`, `night`, `newsprint`, `wheat`, `sage`, `mist`, `clay`, `dusk`, `deep`, `ember`, or the ground's own colour matching `^#[0-9A-F]{6}$` |
| `typeface` | `serif`, `sans`, `mono`, `display`, `book`, `gazette` |
| `layout` | `column`, `folio`, `broadsheet`, `margin`, `cover`, `chapbook`, `card`, `letter` |
| `accent` | `^#[0-9A-F]{6}$`, unchanged |
| `publisherMark` | a boolean, unchanged |

The spec's values are the first of each list, in the spec's order. A colour is uppercase only, so one colour has one spelling and one record hash. `slim` and `plate` from the research round are not in the catalog. A record with any other value, a lowercase colour, or a seventh member is SCHEMA_INVALID at the member.

### 28.2 Why the ground colour is signed

The writer picks the accent freely. Studio suggests a ground for it (the Tint rule in `factory/research/themes.md`), and the writer can override that ground. The record signs the ground colour itself in `palette`. No rule that derives a ground from an accent is part of the format, so Studio can retune its suggestion at any time and every existing link keeps its look. Deriving the ground in the reader (option A) would make every reader on every platform carry every version of that rule for as long as old links exist.

### 28.3 What each reader computes

A reader shows a signed ground colour exactly as signed, with the ink that reads best on it. From the signed colours each reader computes the ink, the small text, the border, the counterpart ground for the other colour scheme, and the accent as adjusted for the ground in front of the reader. These are contrast arithmetic with a pass or fail answer. `packages/content/test/fixtures/colour.json` freezes their output for 64 colours, and a port on any platform reproduces every value. A named ground carries its own tokens and counterpart in `packages/content/src/branding.ts`.

### 28.4 The link

The pack frame is unchanged. Shape 9, the member numbers and dictionary 1 stay byte for byte, so no existing vector moves. A ground colour or a new name travels as a string in its existing member. A name outside dictionary 1 costs roughly its length less a few bytes.

Measured with `packJson` on one PublicationRecord v2, against the same record in today's default look (`paper`, `serif`, `column`), over 20 records (5 titles by 4 accents). The encoder is deterministic, so the spread comes from DEFLATE's bit boundaries, not from run to run variation.

| look | bytes over today, median | range |
| --- | --- | --- |
| `palette: "#F8EEEB"` | +5 | +4 to +5 |
| `palette: "#F8EEEB"`, `layout: "broadsheet"`, `typeface: "display"` | +15 | +15 |

`tests/unit/branding-catalog.test.ts` asserts both, to within 3 bytes of the research note's 5 and 16.

### 28.5 Evidence

- `vectors/records.json` `branding` holds the fixture PublicationRecord v2 with a ground colour, each new ground name, typeface and layout, and the widest look, each with its digest, and four refusals: a lowercase colour, `slim`, `plate` and a seventh member.
- `vectors/pack.json` `branding` holds two signed one-entry links in the widened look, with their frames and packs.
- The model in `v2.ts` spells out the catalog from this section and checks a publication's branding at the schema step. It imports none of the product's lists.
- `protocol-v2.schema.json` defines its own `Branding`; the spec's is narrower and is not referenced.

**For independent review** (none has run): the widened parsers in `packages/protocol/src/schema.ts`, `packages/adapters-browser/src/storage/local-data.ts` and `packages/content/src/branding.ts`; that every reader treats `palette` as either a name or a colour and never as CSS text; that the computed colours match `colour.json`.

## 29. Trust rules for the stored value and backups (2026-11-23, design before the build)

The release review (`factory/reviews/release-review-2026-11-23.md`) confirmed ten high findings at 6e5aeb2. Most have one cause: the value and a backup file are unsigned, and the merge and the restore let what they carry replace what this browser holds signed. This section states who can write such input, one rule for it, and what the rule means case by case. It changes two signing preimages and one slot of the value, so it lands before the first deploy. Where this section and section 27 differ, this one holds.

Evidence behind the findings is software keys and Chromium's virtual authenticator with the synthetic large blob. The device facts are the owner's iPhone and MacBook (`results.md`).

### 29.1 Who can write a value without holding an active key

**What the device tests show.** A passkey and its value travel together. 100,000 and 786,432 bytes written on the iPhone were read whole on the Mac, and a 1,048,576-byte write removed the passkey itself from the Mac until a smaller write (`results.md`, "Sync test, timed run" and "Sync limit narrowed"). So inside one provider account nobody holds the value without the key: a device that can read or write the value can also sign. Two caveats from the same tests. The passkey answered on the Mac before its value had arrived (two reads returned no value), so an empty read does not prove an empty passkey. And only iCloud Keychain was measured.

The parties below are the ones who can hand a browser a value, or a file, without being able to sign with an active key. For each: what the review showed it can do at 6e5aeb2.

| Party | How its bytes reach a browser | What it can do today |
| --- | --- | --- |
| The passkey provider, or whoever controls the provider account without the device | It stores the value and can replace it | Plant an entry, a publication or settings that the person's next ordinary tap signs, with a link that then verifies (M3). Delete held entries for good (M6). Cut older entries out of the tree (M4). Wedge a publication in every browser with one number (M5, V1). Hide a live entry in a new browser (M7). Block every write (M8). It cannot close a publication or change the key history: both need a signature |
| A bug on another device: an older or newer build, a cut-short sync, a tab left open across an update | It writes with a real passkey | A value this build cannot read is treated as nothing, and the next write erases every other publication from the passkey (V2). A tab running an old build keeps writing after a newer build took the database (S4). A merge that throws midway leaves some publications merged and the copy marked current (M5) |
| The holder of a retired key | It can sign with a key the history once named. Its value reaches the author when the retired passkey is still in the author's keychain and is picked at sign-in, through a file, or with the provider's help | Close any publication for good in every browser (M1). Sign a competing key history that a browser which is behind adopts, making the retired key active again there, after which that browser can never write (M2). Make links that verify for readers (L1; no fix exists, 29.10) |
| A restored file | Anyone can build a backup for a publisher from its public links and hand it to the author | Replace a signed log with an unsigned one that holds an extra entry, which the next publish signs; store a document that fails the content policy (B1). Bring a deleted publication back and drop its close from the passkey (B2). Change a publication's settings and mark the copy current (B3) |

An active key's holder is not in the table. One key signs everything (27.2), so that party can do anything, and nothing here changes that.

### 29.2 The rule

**MP2-198. Unsigned input never replaces signed state.**

- **Signed state** is what this browser holds under a signature that counts here: a head with a proof by a key active in the last epoch of the key history this browser holds (a *proven* head), the entries, settings and deleted entries that head names, a close whose proof counts, and the key history itself.
- **Unsigned input** is anything a value or a file carries that no counting signature covers: a head with no proof or with a proof that does not count, and everything only that head names; a close whose proof does not count; a file's settings and copy state.
- **Replace** means: stand in its place, remove it, reorder it, or become what the next prompt signs without the person being shown it.

Unsigned input may still be *added beside* signed state and shown as unsigned. Format 6 forces that: the head a ceremony signs can never be in the value that ceremony writes (27.1), so the newest honest head always arrives without its proof. The rule therefore has two halves. Unsigned input never wins against signed state. And nothing unsigned is signed by a prompt before the screen has shown it as unsigned.

The rule closes M1, M2 (the part that can be closed), M3, M4, M6, B1, B2 and B3, and the merge half of M5. V1, V2, S4 and L3 are separate rules (29.7, 29.9, 29.10).

### 29.3 A head with no proof (M3)

Today a head that arrives without its proof replaces whatever this browser held, signed or not, and the next tap signs it. That one prompt is the saving of 27.4, and it is the hole.

**MP2-199. A proven head and an unproven one.**

1. **The log keeps the last proven head.** A publication's log holds its head as today, and beside it `proven`: the last head with a counting proof, with that proof and its publication record. They are the same head when the head has its proof. An unproven head is held only as an extension of `proven`: the same tree, or a longer one whose first leaves are `proven`'s tree, shown by this browser's own subtrees.
2. **Taking an unproven head from a value.** After the value's proven parts merge by the existing rules (MP2-194, MP2-197):
   - A browser that holds nothing of the publication takes it, unproven.
   - A head that extends the head held here is taken as the head, and `proven` stays. "Extends" for one tree is MP2-197's order.
   - A head that is older, or forks from the head held here, is not taken. It never wins a fork, whatever its revision. The copy is `stale`, so this browser can still write. The other browser merges when it reads this browser's proven head, as it does today whenever this browser's head wins.
   - A head that cannot be related is `needs`, as today.
   - An unproven head above the unproven revision bound (29.7, MP2-214), in its own revision or in the revision of the publication record it names, is not taken: too little could be signed over it. A publication this browser holds stays as it is and the copy is `stale`. One it does not hold is listed in `needs`, so the copy is `ahead` and this browser does not write over a value it took nothing from. (This bullet first named only the largest revision, 4,294,967,295, and only the head's. The fix review of 2026-11-23, F3, took a head at 4,294,967,294 and a record at 4,294,967,295 through it.)
3. **The value carries the proven base.** The `proof` slot of a publication (27.3) holds one of three things: the proof of this head; null; or a *base*, `[[revision, size, createdAtMs], publicationHash, deleted, proof]`, an earlier head of the same publication and its proof. `publicationHash` is null when the base names the publication record the entry carries. `deleted` is null when the base named no deleted entry, true when it named the list the entry carries, else the 32-byte digest it named (29.6). The base's root is rebuilt from the carried run at the base's size, so a base is by construction a prefix of the tree, and it is written only when the run reaches back to it. A writer packs the proof when it holds one, else the base it holds, else null. So a browser never writes less proof than it read, and a reader several heads behind learns which of the new entries a signature covers: all but those after the base. This is the row "also carry that publication's previous signed head" of 27.4's table, weighed and not taken then. It costs 257 bytes for the first base and 153 for each across fifty publications (measured with software keys, `packages/protocol/test/v2/base-measure.ts`), for each publication whose newest head is unproven, which is at most one per browser that signed last.
4. **Unsigned is shown before it is signed, and core enforces it.** For a head that would cover unsigned input, `edition.prepare`, `publication.prepareSign` and `value.prepareSave` return no ceremony. They return `unsigned`: what the signature would cover that no proven head here covers (the entries after `proven`, the settings that differ from `proven`'s record, the deleted entries `proven` does not name, or the whole publication when there is no `proven`), and `accept`, the hash of the unproven head. The caller shows it and prepares again with `acceptUnsigned` set to that hash; a hash that no longer matches the head is refused. This holds for every caller: Studio, the bridge, the command-line tool. Studio marks those entries and that publication on home before any prompt, and every button that signs draws what its prompt covers beside it. As first built, each screen drew the list and then handed back `acceptUnsigned`, so each new screen had to remember to. Item 9 replaces that: Studio hands `accept` back at once, in one module, and its one door to a prompt refuses a ceremony whose covers are not on the screen. Both prepares happen before the button is enabled, so the tap count does not change. The words are in 29.11.
5. **Links inside `proven` need no prompt.** `link.export` of an entry inside `proven` uses `proven` and its proof whenever this browser's subtrees give the entry's path in that smaller tree. So an unproven head does not stand in for the proven one when an entry it already covered is shared, and a share never signs unsigned input the person did not tap on. The on-demand sign of MP2-192 remains for an entry after `proven`, which carries the mark.
6. **Unsigned can be dropped.** Deleting an entry that no proven head covers drops it and every unsigned entry after it, with no prompt, and the head falls back toward `proven`. Deleting a publication that has no proven head removes it with no prompt and signs nothing. Both make the copy `stale`.
7. **Settings.** The settings of an unproven head are followed and shown, as today, and MP2-197's `carries` is asked of it as of any head. They are part of `unsigned` (item 4), with the look judged member by member (item 9), so no prompt signs them unseen, and the proven record is kept with `proven`, so dropping the unsigned part restores them and a link inside `proven` names the proven settings. The first draft of this item asked `carries` only of proven heads. That broke 27.16's rename journeys when built: the head a "Sign" makes always arrives unproven (27.1), so every other browser kept its old settings and asked to sign again, and they never converged.
8. **MP2-215. A proven head is ordered against the proven head held here, never against an unproven head held over it** (coordinator ruling, 2026-11-23, on fix review F4: "proven state wins over unproven state regardless of revision"; not yet put to the owner). A revision in a head or a record that no counting proof covers is unsigned input, and by MP2-198 it decides nothing against a signature. The case: a head arrives with a counting proof, the head held here has none, and by the rules above the held head would win, either because it is the same tree and later by MP2-197's order (its head or record revision is higher), or because the two fork and its head revision is higher. Then the arriving head is related to `proven`, by the same tree and order rules, and the unproven head's revisions are not consulted:
   - **Later than `proven`**: it extends `proven` (a longer tree whose first leaves are `proven`'s tree, or the same tree and later by MP2-197's order), or this browser holds no `proven`.
     - It is the same tree as the head held: it becomes the head and `proven`, and the unproven head is dropped. Local settings that had followed the dropped head follow the proven record (item 7).
     - It is a shorter tree that the head held extends: the head stays, and `proven` becomes the arriving head, so more of the tree is covered.
     - It forks from the head held: it wins the fork. The entries after the fork point whose records this browser holds are republished on top of it with no proof, as after any lost fork (27.7), so they stay listed as unsigned and nothing is lost.
   - **Forks from `proven`**: two proven heads fork. The fork order (higher head revision, then lower head hash) is taken between `proven` and the arriving head.
   - **Not later**: the same head as `proven`, an older one, or one that cannot be related to it. Nothing changes. So reading again the value that carried `proven` never drops an unproven head held over it.

   An unproven head dropped this way is taken again when it arrives again and extends the new `proven` (item 2), so two honest browsers still converge. A head that arrives with a proof that does not count here (a link signed by a key this browser's history has retired) is unproven for this item and for the bound. When the head held here has its own counting proof, it is `proven`, and the rules are as before. A restore applies the first two cases (29.8).

9. **MP2-217. One signing path: what a head signature covers is carried by its ceremony and drawn from it before the prompt** (2026-11-24, fix review 3, R3-1, R3-2 and R3-7). No signing preimage, link format or value format changes. The version 2 API fixtures move (`tests/api-fixtures/v2`): a head ceremony gains `covers`, `Unsigned` gains `look`, and a listed log gains `unsigned`.

   *The premise that failed.* M3, the fix reviews' "Sign" and delete paths, and R3-1 and R3-2 are one failure through four doors: a path signs a head without the person being shown what else the signature covers. Item 4's rule was right. It was applied by each screen separately, so each new way to a prompt had to remember it. "Look" from the writing page did not: it passed no list of unsigned settings, titled its dialog "Choose a look", and signed a publication it never named. The dependence on memory is removed.

   *The data* (`packages/core/src/v2/covers.ts`, `unsigned.ts`). Every head ceremony (`kind` `publish` or `sign`, a delete included) has a member `covers`, built by core beside the head from the same records:

   | Member | What it is |
   | --- | --- |
   | `publicationId`, `title`, `size`, `expiry` | The publication, by the name and default expiry the record under the signed head carries, and the entries under that head |
   | `unsigned` | The `Unsigned` the caller accepted at the prepare (item 4), or null. It is the answer of the same `unsignedOf` call that the gate compared with `acceptUnsigned` |
   | `deletedTitles` | The titles of `unsigned.deleted`, in its order, null where this browser holds no record |
   | `changed`, `changedLook` | The settings members, and the members of the look, where the record the head signs differs from the record of the head held: changes made in this browser that this signature signs for the first time. Empty for a publication's first head |

   `Unsigned` gains `look`: the members of `branding` (`palette`, `typeface`, `layout`, `accent`, `publisherMark`) where the head's record differs from the proven record and the signature would carry the head's value. Each member is judged alone. `branding` is in `settings` exactly when `look` is not empty. Before, the whole `branding` member left the list as soon as this browser's look differed from the head's in any part, so a writer who changed the typeface signed a planted ground, layout, accent and mark unseen (R3-2). A member is in `unsigned` or in `changed`, never both: an unsigned member is one the signed record carries as the held head has it.

   `publication.list` reports `log.unsigned`: what a signature made now would cover unsigned, with this browser's settings as they are. Reading it prepares nothing and holds no ceremony, so a screen names unsigned settings without taking a ceremony's slot.

   *The words* (`coverLines(ceremony, surface)`, in core, used by Studio's screens, Studio's review of a script's request and the command-line approvals). `surface` is data about the screen, never a claim that something was shown: `named`, the text of the element that names the publication, or null; `marked`, the numbers of the entries the screen lists, each with its own mark when unsigned, or null.
   - `name`: "Signs “Title”", or "From “Title”" for a delete. Null only when `named` is the title, with or without quotation marks.
   - `also`: "Also signs: …", listing in a fixed order the whole publication with its entry numbers, the unsigned entries, the unsigned settings, the unsigned deletions, and for a publish or a delete the settings in `changed`. A look is "Look" when all five members are meant, else "Look (ground, type, layout, accent, mark)" with the members meant. For a publish or a delete, one "Look" item names the members that arrived unsigned and the members changed here together. Unsigned entries are left out of the line only when `marked` holds every one of them, or the publication is one marked entry with no signature here (item 5's share tap). Settings, deletions and a whole publication of more entries are never shown by marks. A publish does not count the entry it adds.
   - A plain "Sign" is itself the act of signing the settings changed here, so `changed` is not in its `also`; `coverLines` returns it as `changed` for a caller that states the act in words (the command line).
   - `coveredKeys(ceremony)` is one key for each of these: the publication, `whole`, each unsigned entry, setting, look member and deletion, and for a publish or a delete each changed setting and look member.

   *The one path in Studio.*
   - **Prepare.** `prepareShown` in `apps/web/src/studio/unsigned.ts` is the only code in Studio that sends `acceptUnsigned`. It hands back the `accept` of the answer that listed unsigned input, and takes the new answer when the head moved. Accepting signs nothing.
   - **Draw.** `Covers.svelte` takes the ceremony a button holds and draws `coverLines` for it, once the screen's own elements are in the page. It records the elements it drew in `shown.ts`, which nothing else writes.
   - **The door.** `passkey.ts` is the only file in Studio that calls `navigator.credentials.get`, and the only one that turns a ceremony's challenge into a request. Of its three callers, `sign` is the one a signed ceremony reaches: `armCeremony` builds the request and marks a head ceremony's with the ceremony (`head`). `writeOnly` takes a save, which signs nothing, and `read` makes its own random challenge. Before the browser is asked, `shownFor(ceremony)` must hold: `Covers.svelte` has an entry for this ceremony id; `coverLines` computed again, from the ceremony being signed and the surface as it is at the tap, gives lines that are the exact text of the elements recorded; those elements are connected and visible (`checkVisibility`, else a non-empty box); and the keys those lines account for include every covered key. Otherwise no prompt is made and the tap says "This changed. Try again."
   - So a screen that forgets the component has a button that makes no prompt, a line drawn for an earlier ceremony does not pass for a later one that covers more, and a surface that names another publication draws the name.
   - **Outside the door:** a close and a save sign no head. The version 1 challenges (`armProof`: adding or retiring a passkey, Delete account) are not ceremonies of this section.

   | Surface | What names the publication | Marks |
   | --- | --- | --- |
   | Publish | The card's masthead; without a card, the "Signs" line | none |
   | Settings, and the look from the writing page or from "Change look" | The dialog's title, which is always the publication's name | none |
   | Home's "Sign", and a share button's first tap | The publication's name on its row | The rows listed, for a share tap only |
   | Home's "Save" when it signs | The "Signs" line beside "Save" | none |
   | An entry's delete confirm | The "From" line in the confirm | none |
   | The review of a script's request | The title for a sign, the Publication row otherwise | none |
   | `manifest` approvals | The Publication line; the approval declines when the name this project holds differs from `covers.title` | none |

   *Look* (R3-1). A draft with no publication still opens the look of the publication Publish would send it to (`usualPublication`). Two things changed. The dialog is titled with that publication's name. And when no signature here covers any of the publication (`provenSize` null), the look opened from the writing page or from "Change look" offers nothing: it says "Not signed here. Change the look from home." and has one button, "Close". A value can bring such a publication, and the person has not acted on it in this browser; home marks it "Not signed here" by its name, and its settings there sign it with "Also signs: This publication, No. …". A second device honestly holds a publication of one entry this way until the writer's next write, so that line is seen there too. Naming alone would not be enough: a provider can copy the name of the person's own publication.

   *What it does not do.* `head` is a member `armCeremony` sets; code inside `passkey.ts` that built a request by hand from a ceremony would not carry it, and only the source scan in `tests/unit/unsigned.test.ts` (a ceremony's challenge is read in that file alone) and review stand against that. The door checks that the lines are in the page, visible and current. It cannot check that the person read them, and it does not detect another element drawn over them. The keys are accounted by the function that makes the words, so the equality the door adds is between the ceremony signed and what is on the screen, not a second derivation of what the signature covers. That second derivation is in the tests. Core still signs for any caller that hands back `accept`: the command line prints the list, with the look's members, and takes `--accept-unsigned`. Publish was not narrowed as Look is: a draft with no publication was offered the usual publication and assigned to it when Publish opened, so a planted publication under the person's own name could become a draft's publication with no choice made. Item 10 closes that. What remains: a draft the person assigned to such a publication by choosing it in "Publish to" has no chooser on a later Publish; the card is headed with the name and the line reads "Also signs: This publication, No. 1".

   *Evidence* (software keys and Chromium's virtual authenticator with the synthetic large blob; no real passkey). `packages/core/test/v2/covers.test.ts` derives the covered set without `covers`, by comparing the committed head's record and deletions with the proven ones member by member, for each settings member, each look member, an entry, a deletion, a whole publication, and a delete and a publish that also sign a rename. `tests/unit/unsigned.test.ts` holds the door (a ceremony not drawn, drawn short, drawn for another ceremony, off the screen, or named by another publication's heading makes no call to the browser) and scans the source: one file in Studio calls `navigator.credentials.get`, one sends `acceptUnsigned`, one records what was drawn, and every file that arms a ceremony mounts `Covers`. `tests/e2e/look-planted.ts` runs R3-1 with the planted publication under the writer's own name, and R3-2.

   *The door's exact rules, and Safari* (2026-11-24). `shownFor(ceremony)` in `apps/web/src/studio/shown.ts` holds when all of these do, and uses nothing else:
   - `Covers.svelte` recorded an entry for this `ceremonyId`, and has not left the page or drawn another ceremony since.
   - `coverLines(ceremony, surface)` is computed again at the tap, with `surface.named` the `textContent` of the surface's naming element as it is then and `surface.marked` the rows listed then. Every key of `coveredKeys(ceremony)` is among its `shown`.
   - For each line it gives ("Signs", "Also signs"): the recorded element has `isConnected`; `element.checkVisibility()` with no argument is true, or, in a browser without that method, `element.getClientRects().length > 0`; and `element.textContent.trim()` equals the line, code unit for code unit. A line it does not give needs no element.

   It reads no `innerText`, no rectangle's position, no computed style and no viewport. So wrapping, hyphenation, `text-wrap`, an ellipsis, clipping, the scroll position, what is drawn on top, opacity, `visibility`, zoom, the text size, the font and the writing direction cannot change its answer in any engine; `textContent` is the DOM's own string, with no normalisation, so a name with an emoji, combining marks, direction marks or quotation marks compares as it was written. The one engine-dependent call is `checkVisibility()`, which Safari has had since 17.4 (MDN's compatibility data; WebKit's 17.4 notes) and which without options asks only whether the element has a box and no ancestor hides its contents (CSSOM View). It is feature-detected, so an older Safari takes the `getClientRects` branch. `tests/e2e/shown.ts` runs the real predicate and `sign` against the real `Covers.svelte` on each surface's markup with the brand's stylesheets, in Chromium 153 and Playwright's WebKit 26.0 build (macOS; not an iPhone, and one major version behind the current Safari), on both branches, at 320, 390 and 1280 px, at a 195 px layout (200% zoom) and at 200% text, with ordinary, 160-character, unbroken, emoji, combining, right-to-left, direction-marked and quoted names: 6,304 honest cases, every one answered true with the lines seen (boxes, glyph rectangles and hit-testing, none of which the door uses), before the first frame and after; 1,284 cases that must be refused, every one refused (another ceremony's id, the component unmounted, the dialog closed, a line edited, detached or `display: none`, an ancestor `display: none`, a closed `<details>` on the `checkVisibility` branch, the naming element changed or removed, a marked row gone). The ceremony is constructed and the browser's `get()` is a counter: nothing is signed.

   What the door does not look at, the same in both engines (480 cases): a line with `opacity: 0` or `visibility: hidden`, scrolled out of its dialog, or covered, is answered true. On the `getClientRects` branch alone, a line inside a closed `<details>` is answered true in both engines, because they keep its boxes; no surface draws its lines in one. And when the surface's own element names the publication and nothing else is covered, no line is drawn, so the door asks nothing of the screen: it reads that element's text and not whether it can be seen (192 cases). No surface does any of these; a button in a closed dialog cannot be tapped. Adding geometry to the door would make it depend on layout, which is where engines differ, so it was not added.

   *After a refusal.* The tap says "This changed. Try again." on the surface's own line. Home's "Sign", "Save" and an entry's delete prepare again after any failed tap, and settings prepares "Sign" again, so the next tap meets a new ceremony drawn afresh. The script review closes and answers the script `INTERACTION_REQUIRED`. Publish kept the same prepared prompt and the same lines; it now prepares again too (`PublishDialog.svelte`, `refused`), so no surface retries against the lines that were refused (`tests/e2e/second-device.ts`: the line taken off the screen, no prompt, the line drawn again, one prompt). A surface whose lines can never be drawn (a forgotten `Covers`) stays refusing, which is the door's purpose.

   *A name with no place to break.* The harness found one layout fault: a long unbroken name widened a notice, a dialog title or a publication's notes past the dialog, so the rest of an "Also signs" line could sit out of sight until scrolled sideways. `.mp-notice`, `.mp-dialog-title` and the publication notes now wrap anywhere (`@manifest/brand`), and the harness fails on sideways overflow.

10. **MP2-218. A new draft never goes by default to a publication no signature here covers** (2026-11-24). No core, format or fixture change; Studio only (`start.ts`, `shelf.ts`, `PublishDialog.svelte`).

   *The case.* A draft with no publication went to `usualPublication`: the one published to last in this browser, else the last in list order. A value can bring a whole publication with no signature this browser holds, under the person's own name and with an id ground to sort last (R3-1). Publish then opened on it, assigned the draft to it at once, and on a browser with one publication showed no chooser.

   *The rule.* "No signature here covers it" is `log !== null && log.provenSize === null` (`unsignedHere`): it has entries and this browser holds no proven head of it. A publication made here with no entry yet is the person's own act and stays eligible.
   - `usualPublication` picks only among publications a signature here covers: the one used last when it is one, else the last of them. Look from the writing page follows the same pick; when none is covered it opens on the usual one as before, where it offers nothing and says to change the look from home (item 9).
   - Every named publication is still listed in "Publish to". One no signature here covers reads "Name · Not signed here", in the list and in the field once chosen, and choosing it draws its card and "Also signs: This publication, No. …" as before.
   - When no named publication is covered, Publish asks: `routePublish` answers `choose`, and the dialog opens with "Publish to" on "Not chosen", no card, no line, nothing assigned to the draft, nothing prepared, and "Sign and publish" disabled. Choosing one assigns the draft and prepares the prompt.
   - A draft already assigned to a publication is not asked again, whether or not a signature covers it: it was chosen by name.

   *What an honest second device sees* (`tests/e2e/second-device.ts`, virtual authenticator). A prompt signs a head and writes the value in one `get()`, so the value never holds the signature made beside it (27.1); it carries the one before, as the base. So:
   - A publication with two or more entries arrives with its base when the value's run reaches back to it (item 3; observed for two short entries, and 29.7 names the value whose newest entry was too large to carry one). Then nothing changes: Publish opens on it, names the entry the other device signed last ("Also signs: “Z2”"), and signs. Two taps, one prompt, as on the first device.
   - A publication whose only entry was the other device's last write, or one whose value carries no base, arrives with no signature at all, until that device writes again. Home already marks it "Not signed here". When it is the only publication, Publish asks: the person opens "Publish to" and picks "Zine · Not signed here", then "Sign and publish". Two taps more, once; one prompt. That publish signs the publication here, and the next draft goes straight to it.
   - When other publications are covered, the draft goes to one of them, and the uncovered one is picked by name, as any second choice is.

   Nothing is refused: every publication can still be published to. The cost is that a writer who signs in on a second device right after a first-ever publish makes one choice that names their own publication as "Not signed here". That is true of it in that browser, and it is the same word home shows.

   *Every honest flow that meets the question* (2026-11-24; Chromium's virtual authenticator with the synthetic large blob, never a real passkey). The question is asked only when no named publication has a signature that counts here. A writer with another publication that is covered is not asked: the draft goes there, and the uncovered one is listed with its mark. In each flow below the dialog opens with "Publish to" on "Not chosen", the status "Choose a publication" and "Sign and publish" disabled. The choice is two taps on a phone (the field, then the name), once for that publication in that browser; the publish that follows signs it, and the next draft goes straight there.

   | Flow | "Publish to" lists | Once chosen | Journey |
   | --- | --- | --- | --- |
   | A second browser signs in (or "Sign in" after "Remove from this browser") when the publication's only entry was the other browser's last write | "Zine · Not signed here" | "Also signs: This publication, No. 1" | `second-device.ts`, `trust-S1.ts` |
   | "Use the passkey's" after a diverged key history: Remove, then "Sign in", which is the row above | "Zine · Not signed here" | "Also signs: This publication, No. 1" | `trust-M2.ts` |
   | A passkey is removed, in the browser that removed it and in every other: each publication whose last head that passkey signed (27.11; 29.15 B, flow 7) | "Field Notes · Not signed here" | "Also signs: This publication, No. 1–2" | `custody.ts`, browser B |
   | A browser signs in after a removal, when the remaining passkey has written once since: that write carries its own head with no signature (27.1) over a base the removed passkey signed | "Field Notes · Not signed here" | "Also signs: This publication, No. 1–3" | `custody.ts`, browser C |

   Not asked: a restore of the writer's own backup, on the same browser or a new one, with the passkey that signed it or with another passkey that the file's key history lists as active (`custody.ts`: browsers A, B and D publish straight after a restore). A backup's heads carry their proofs (29.15 B, flow 9), the restore keeps them, and `provenSize` reads them. Not asked either: a second browser whose publication arrives with its base (two or more entries). Not run: a value whose run does not reach its base (29.7), and a backup whose signing key this browser's key history has since retired; by the rule both are asked.

   The removal is the flow where the words fit the writer's own experience least. They published to "Field Notes" in that browser minutes before, and after removing a passkey the same browser calls it "Not signed here". It is true by 27.11: the signatures held were made by a passkey that no longer counts, which is the case the removal exists for. Whether the words should differ there is the owner's to decide.

   *Home after a passkey change.* Home did not list again after the Passkeys dialog added or removed a passkey. After a removal it kept showing the publication with no mark while Publish, which reads afresh, asked and listed it as "Not signed here". The dialog now tells home (`PasskeysDialog.svelte`, `onChanged`), which lists and prepares again, so the mark, and "Also signs: This publication, No. 1–2" beside home's "Save", are on the screen before Publish asks (`custody.ts`).

11. **MP2-219. Studio never takes over a publication no signature here covers: one rule at every write that names one or gives it a draft** (2026-11-24, fix review 4, R4-1). No core, format or fixture change; Studio only (`assign.ts`, `start.ts`, `shelf.ts`, `write.ts`, `PublishDialog.svelte`, `SettingsDialog.svelte`).

   *The case.* Item 10 closed the default in Publish and left three other ways to the same end. The first run, when no publication has a name, named whichever publication was listed first (`listPublications[0]`) and opened the first draft in it. Publish's two "start" branches named the first placeholder they found. None asked whether a signature here covers it. So a value holding only a planted "Untitled publication" (the first build's placeholder title) was named by the writer as their first publication, held their first draft, went through Publish with no chooser, and one prompt signed the planted entry (`tests/e2e/planted-untitled.ts` reproduces it at afd0178e: "No. 2", "Also signs: This publication, No. 1, Name “Field Notes”").

   *The premise that failed.* The same as item 9's, one layer up: each place that picked a publication had to remember item 10's rule. The dependence on memory is removed the same way.

   *The rule, and the one function.* `apps/web/src/studio/assign.ts` is the only file in Studio that calls `publication.update`, or calls `draft.create` or `draft.write` with a publication. Each of its three writes (`updatePublication`, `assignDraft`, `firstDraft`) first asks `take(author, publicationId, by)`:
   - `by` is who picked the publication. `writer`: the person, by its name, on a screen that marks it. Two places claim it: the choice in "Publish to" (`PublishDialog.svelte`, `choose`), and settings opened from home (`SettingsDialog.svelte`, `showing === 'all'`). `studio`: everything else, which is the usual publication, the first run, a start from Publish, and a look opened from the writing page.
   - For `studio`, `take` reads the publication's listing at that moment and refuses when `unsignedHere` holds, or when this browser does not list it. Whether a signature covers it is never an argument.
   - The refusal is a thrown fault, not a message: the pickers below never offer such a publication, so no screen reaches it.

   *The pickers.* `nameable(publications, notSigned)` in `start.ts` is the one answer to "which placeholder does a new name go to": the first unnamed publication that is not in `notSigned`, else none. The first run and both of Publish's start branches use it. A draft found in an unnamed publication no signature here covers is treated as a draft with no publication (an earlier build's first run put it there, not the writer), so Publish assigns it afresh instead of asking to name that publication, and cannot loop.

   *What the writer sees* (`tests/e2e/planted-untitled.ts`, virtual authenticator). With only an arrived "Untitled publication" in the value, the browser still lands on "Name your publication". The name makes a new publication. The first draft is in it, Publish shows its card, "No. 1" and no "Also signs" line, and one prompt signs it. Home lists both: the new one, and "Untitled publication" marked "Not signed here" with its entry. It can still be named or published to from home, by its name, with "Also signs: This publication, No. …" before the prompt.

   *The cost.* An honest first-build placeholder that arrives on a second browser with no signature (item 10's first row) is no longer named at the first run. The writer names a new publication and finds "Untitled publication · Not signed here" on home. Only first-build publications carry that title, and nothing is deployed with one.

   *A publication with no entry.* The value format allows a publication of size 0. One that arrives that way has a log here with no proven head, so `unsignedHere` holds and the rule covers it (`PLANTED=empty bun tests/e2e/planted-untitled.ts`). `unsignedHere` is false only for a publication with no log at all, which is one made in this browser and not yet published.

   *What it does not do.* A script on the Studio page reaches `draft.write` and `publication.update` through the operations bridge, which is core's surface and does not pass through `assign.ts`; its signature still goes through Studio's review and the door. `by: 'writer'` is the caller's word, held to two call sites by the source scan and by review. A draft the writer assigned by name to a publication no signature covers is still not asked again (item 10). And the rule does nothing for the choice itself: see 29.14, R4-2.

   *Evidence* (software fakes and Chromium's virtual authenticator with the synthetic large blob; no real passkey). `tests/unit/assign.test.ts`: each write refuses Studio's pick of an uncovered or unlisted publication and makes no call, takes the writer's, and takes a covered or newly made one as before; and the source scan: `publication.update` appears in `assign.ts` alone, every other `draft.create` or `draft.write` passes no publication, each write in `assign.ts` asks `take` first, `'writer'` appears in two files at one site each, and no `rename:` is picked by position. `tests/unit/studio-start.test.ts`: the three routes. `tests/e2e/planted-untitled.ts`: fails at afd0178e, passes from 9f305035.

**What this does to 27.4 and its counts.** No prompt is added and none is removed.

| Journey (27.13) | Prompts before | Prompts now |
| --- | --- | --- |
| New browser, three publications, to home listing every entry | 1 | 1 |
| Copying links of the publications that have their proofs | 0 | 0 |
| First share tap on the publication published last elsewhere | 1, once, for any of its entries | 1, once, for an entry after the base, which carries the mark until that tap. 0 for its other entries |
| A later entry published here after another browser published | 1 | 1. The dialog names the other browser's entry as not yet signed |

The cost is words on the screen, and one round of reading in a fork: when two browsers publish to one publication without reading each other, the browser that reads first now always keeps its own head, and the fork is settled when the other browser reads. Before, the higher revision decided at once, even unproven.

**What it does not do.** A new browser cannot tell an honest newest entry from a planted one: both arrive unsigned. The fix is that the person is shown which entries are unsigned before signing, and that nothing signed is lost if they are not signed. It is a confirmation, not a proof. A proof needs the value itself to be authenticated, for example with a key from the passkey's PRF extension. That is unmeasured on any device and would be a later value format, which 29.9 makes possible to add. 29.15 says why honest state arrives unproven, lists every flow that leaves it so, and prices the ways out.

### 29.4 A close (M1)

A close signs the publicationId (MP2-196). That stays. (Section 31 changes what stands for the publication: the close signs its identity under epoch 0, MP2-212. The rules below are unchanged.) Putting an epoch in what a close signs does not help: the signer picks the epoch, so the holder of a retired key would name an epoch where the key was active.

**MP2-200. Which closes count.**

- A close is taken from a value or a file only when its key is active in the last epoch of the key history this browser holds, after a newer history was taken. This is the head rule (27.11). A close by a retired key, or one that fails, is unsigned input: it removes nothing.
- The identity row records where each close came from: `made` (the person deleted the publication in this browser) or `taken` (read from a value or a file).
- A close made here stays for ever. The person did it here, and nothing can bring the publication back in this browser.
- A close that was taken counts only while its key is active, like a head proof. When this browser reads a key history that retires its key, the close is dropped from the row. It is never signed again here: this browser cannot know whether it was made before the retirement, and signing it again would turn a retired key's close into an active key's. The publication's data is already gone from this browser; it comes back if a value or a file still lists it.
- 27.16 chose "a retired key's close still counts" so that retiring a passkey would not bring back what it closed. That is kept only for the browser that made the close. There, a close whose key is no longer active *waits*: `value.prepareSave` returns a `close` ceremony for the first waiting close made here, signed by the key this browser signs with, and its commit replaces the proof. Until then the value carries the old proof, which other browsers do not count.
- **Cost.** After a passkey is retired, each publication that passkey had deleted costs one "Save" prompt, once, in the browser where it was deleted. If that browser is gone, the publication stays in the browsers that still hold it, and is deleted again with one prompt.
- **What remains.** A browser that has not yet read a retirement treats the retired key as active, for closes as for heads, and removes the publication's data when it takes such a close. Once it reads the retirement the close stops counting, and the publication returns from any value, file or link that still holds it. Nothing in a format changes the first half (29.10).

### 29.5 Key history (M2)

The key history is signed, epoch by epoch, so a longer history that verifies is signed input. M2 is the case where two signed histories disagree, and the case where a history removes this browser's own key.

- A longer history is taken only when the key this browser signs with is still active in its last epoch. Otherwise it is not taken, the copy is `ahead`, and the merge reports `keyHistory: 'retires-this-key'`.
- A diverged history is never taken and never written over without the person choosing. The merge reports `keyHistory: 'diverged'` with both key lists. Studio shows both and offers two choices: keep this browser's list (the copy becomes `stale`, and "Save" writes it), or use the passkey's (remove Studio's data from this browser and sign in again, which reads the passkey's history fresh). The second choice deletes this browser's drafts, and the screen says so and offers a backup first.
- **What remains.** A browser that is behind cannot tell an honest new epoch from one signed by a key retired in an epoch it has not read. Adopting the forged epoch gives the retired key nothing it did not already have in that browser. The repair is the choice above, when the honest history arrives.

### 29.6 Deleted entries (M6)

Owner, 2026-11-23: "Deletion should require a prompt. If we're writing to the passkey we need to prompt." Deletions are signed (MP2-201), and since that answer they are signed at the delete, by its own prompt (MP2-216, at the end of this section). Where MP2-216 and the text before it differ, MP2-216 holds.

**MP2-201. The head names the deleted entries.** `Head` gains an optional member `deleted`: the digest, under the domain `manifest:deleted:1`, of the publication's deleted edition hashes in ascending order. It is left out when no entry is deleted, so a head without deletions keeps its hash. In a link it is one more member of the head and costs about 43 characters, only for a publication that has deleted an entry. A reader of links does nothing with it. In a value it is not stored: the reader derives it from the `deleted` list the publication already carries, so the list must be the one the head names.

- **Deleting** a published entry is one prompt that signs the head naming it (MP2-216). As first built it made no prompt: the entry was dropped here at once and the deletion waited for the next signature for that publication, a publish or "Save". That waiting state is gone.
- **What a value carries.** The `deleted` list is the list the head names, whole, in the fixed part of the value on every passkey, since the head's hash depends on it. Its existing checks stay (27.3: a deleted stub in the run is in the list, and no carried entry is). A deletion signed here that the held head does not name (the one wait left, MP2-216) is not in that list. This browser writes that entry as a stub with no body, the kind an expired entry already uses, so its text stays off the passkey in every value this browser writes.
- **Prompts.** 1 at the delete, and nothing waits after it (MP2-216). As first built: 0 at the delete, then 0 if the next act was a publish to that publication, else 1 "Save" per publication with a waiting deletion.
- **Merging.** A deleted entry named by a proven head is dropped here. One named only by an unproven head is unsigned input: the entry stays, listed in `covers`, until the head's proof arrives or a prompt here signs it. The set only grows: a deletion signed here that a taken head does not name is kept in `made` and waits to be signed again, as kept settings do (MP2-197). MP2-216 says when that can happen.

**MP2-213. A deletion this browser signs comes from this browser's own record or from a proven head, never from a row's mark** (2026-11-23, fix review F1 and F2).

*The premise that failed.* M6, then F1 and F2, are one defect through three doors. Each fix guarded a door and kept the premise: that a row marked `deleted` means "deleted here". The store derived its list of deletions made here from the rows' marks, and rows are written from values, files and merges. An honest backup marks a deletion that still waits for its signature exactly as a forged file marks a planted one. A mark cannot say who deleted the entry, so the premise is removed.

*The shape.* Three things that were one:

| What | Where it lives | Who writes it | What it decides |
| --- | --- | --- | --- |
| A row's mark, `content: 'pruned'` or `'deleted'` | The row | `pruneEditions`, by cause | Only what this browser shows and holds: both mean the entry's content is gone here. `pruned` may be held live again (M7); `deleted` is listed as deleted and is not. It names nothing a signature covers |
| `made`: the entries the person deleted in this browser, each under a head this browser signed at the delete (MP2-216) | Beside the log in the store (`StoredLog.made`; read by `ProjectLogPort.deletionsMade`), never inside `PublicationLogState` | The store, with the cause `deleted-here`, inside the commit that stores the signed head: a commit's `deletesHere`, which only `ceremony.commit` passes, for a delete ceremony (fix review 3, R3-5; before that, a `pruneEditions` call after the commit; as first built, `edition.delete` passed it with no signature) | The deletions made here that every later head signed here names again |
| The list a proven head names | `proven.deleted`, with the head and its proof | A signature made here; a value's proof or base, whose list the value reader binds to the head's digest; a file's proven head, whose list is checked against the head's digest | The deletions already signed |

`pruneEditions` takes a cause in place of a mark: `expired` (the row becomes `pruned`), `signed-deletion` (a proven head names it: the row becomes `deleted`, and `made` is untouched), `deleted-here` (the row becomes `deleted`, and it joins `made`; applied only by a commit's `deletesHere`, in the transaction that stores the signed head naming the entry, MP2-216). The store never derives `made` from rows: a commit keeps the list and only drops the rows a lost fork removed (`dropRowsAfter`), a restore keeps the list held here, and a log with no list has none. No value, link, backup or merge can reach it, because none of them carries a `StoredLog`, and no row any of them writes is read for it.

*Rows from outside carry no deleted mark.* A deleted stub in a value's run is stored as a `pruned` row, on every path (a publication new here, a head that extends the one held, the same head bringing rows). A file's row marked `deleted` is stored `pruned` unless the file's own counting proven head, or the proven head held here, names its entry. After any merge, the rows a counting proven head names are marked `deleted` with the cause `signed-deletion`.

*What the next head names* (`deletionsOf`, `nextDeleted` in `packages/core/src/v2/value.ts`). Exactly three sources, and no other path adds to the list:

| Source | Why it may be signed | How it gets there |
| --- | --- | --- |
| `proven`: the list the proven head held here names, while its proof counts | It is signed already | A signature made here (`signedState`); a merge that takes a head with its verified proof, or a verified base; a restore of a file whose head proof counts |
| `made`: the list above | The person deleted the entry in this browser, and the passkey signed that deletion at the time | The commit of an `edition.prepareDelete` ceremony (MP2-216) |
| `unsigned`: what the held head names beyond those two, when no counting proof covers that head | Only after it was shown: it is `unsigned.deleted` (or the whole publication, when nothing is proven), and `edition.prepare`, `publication.prepareSign` and `value.prepareSave` return it in place of a ceremony until the caller hands back `acceptUnsigned` (29.3 item 4) | A value or a file that carried the head with its list |

When that signature commits, the entries of the third source are dropped here with the cause `signed-deletion`. A head whose list this browser does not know (taken from a link, which carries the digest only) names nothing this browser can repeat; that case is unchanged and is listed in 29.14.

*A backup.* A file carries rows and heads, never `made`. So a deletion that no head in the file names does not travel as a deletion. Since MP2-216 an honest file holds one only when it was made in the one wait left (a deletion signed here, then another browser's head taken that leaves it out). Restored in another browser, its row is `pruned` (the file holds none of the entry's content, since the export had dropped it), nothing waits for a signature there, and the restore preview says so: `"Zine": 1 entry deleted in this backup was not signed, so it is not deleted. It is not restored here.` The list on home does not show the entry in that browser. If the passkey still carries the entry, the next read holds it live again, and the person deletes it there. The browser where it was deleted still holds it in `made` and signs it again. A forged file that marks an entry deleted gets the same treatment, which is the point: the two cannot be told apart.
- **In between.** The delete and its signature are one act (MP2-216), so there is no window before the signature. After it and before this browser's next write, other browsers hold the deletion unsigned and still list the entry (29.15, flow 3). In that window the head is unproven in other browsers; they still share every entry with no prompt, under the proven base (29.3 item 5). The entry's text is already off the passkey: the delete's own write carries it as a stub.
- The 43 characters are computed from a 32-byte digest in Base64url, not measured.

**MP2-216. Deleting a published entry is one signed act** (owner, 2026-11-23, quoted at the top of this section). No link format, value format or signing preimage changes: the head is MP2-201's, and its proof is an ordinary `publication-head` proof. Evidence is software keys (`packages/core/test/v2/signed-delete.test.ts`, `one-value.test.ts`, `trust-stubs.test.ts`) and Chromium's virtual authenticator with the synthetic large blob (`tests/e2e/one-value.ts`, `refusals.ts`, `usage.ts`, `bridge-publish.ts`, `prompt-timing.ts`). None of it is a real passkey.

- **The ceremony.** `edition.prepareDelete({ projectId, publicationId, editionId, acceptUnsigned? })` returns a head ceremony: `kind: 'sign'`, with the member `deletes` set to the entry's id, so a caller that asks a person to approve can say what is deleted. The head is the held head over the same tree at revision + 1. It names `nextDeleted`'s list (the three sources of MP2-213) and the entry. It names the local settings when they wait, as any signature does (MP2-197). The value written with it is the whole value under that head: the entry is a deleted stub with no body, so its text leaves the passkey with this write, and the head travels without its proof beside the proven base (27.1, 29.3 item 3).
- **The same gates as a publish or a "Sign".** The ceremony is built by the function that builds "Sign" (`signCeremony`, `packages/core/src/v2/publication.ts`) and committed by the same branch of `ceremony.commit`. So: unsigned input the head would also cover is answered in place of a ceremony until `acceptUnsigned` hands back the head hash shown (29.3 item 4); the identity serial, the selected authority and the expected head are checked again at commit (STALE_PREPARATION); a copy that is `ahead`, or a passkey that cannot hold the value, signs and writes nothing (27.7, MP2-193 rule 6); a revision at its maximum is refused before any prompt (29.7); the `get()` allows one credential.
- **The commit.** `ceremony.commit` verifies the proof against the head and passes the entry as the commit's `deletesHere`: in one store transaction the signed head is stored, the row becomes `deleted`, the entry's content goes and it joins `made` (cause `deleted-here`). Nothing else passes `deletesHere`, and no `pruneEditions` call carries that cause. Before the signed head is stored nothing is dropped and nothing is recorded: a prepared ceremony that is never committed (a cancelled prompt), a proof that fails, and a ceremony gone stale each leave the entry, its row, `made`, the head and the copy state as they were.
- **A prompt that wrote and then failed to commit.** A `get()` can write the value and its commit can still be refused (a stale ceremony, release review S3). The passkey then names the deletion under a head no browser holds signed. This browser still lists the entry and marks its copy `stale` (`wroteUncommitted`), so its next write replaces that value. Another browser that reads in between holds the deletion as unsigned input and keeps the entry. Nothing is deleted anywhere. (Section 32.8 changes this when built: other browsers apply that head, because the passkey's session vouched for the value.)
- **One transaction** (fix review 3, R3-5). As first built, storing the head and dropping the entry were two store transactions. When the second failed, the commit answered `INTERNAL_ERROR` while the stored head was signed and named the deletion: the row stayed live, `made` lacked the entry, `link.export` still made its link, and the ceremony stayed held. Now `LogPublicationCommit.deletesHere` carries the entry into `commitLog`, and both stores (`adapters-browser/src/storage/logs.ts`, `cli/src/store.ts`) apply the prune inside that transaction. So either the head, the row's mark, the content and `made` all change, or none does. When the transaction fails the answer is the error, nothing is deleted or signed here, the copy is `stale` if the prompt wrote (S3), and the ceremony is released; deleting again is one new prompt. `made` is not rebuilt from a proven head: only this commit adds to it (MP2-213). The drop of entries that a head accepted from another device names was also a second transaction (`applyNamed`), after a sign and after a publish. It now goes in the same commit as `deletesSigned` (cause `signed-deletion`, never `made`), so no commit makes a separate prune. `packages/core/test/v2/delete-commit.test.ts`.
- **`edition.delete`** remains for one case: an entry no signature here covers, which is unsigned input and is dropped with every entry after it, with no prompt, as 29.3 item 6 says. It writes nothing at the action; the copy becomes `stale`. For an entry a signature covers (the head has its proof here, or the entry is inside the proven head) it is refused with `delete-needs-signature`, and `edition.prepareDelete` answers `{ ceremony: null }` for the uncovered case, as `publication.prepareClose` and `publication.delete` split a publication (MP2-196). An entry already deleted is `edition-deleted`.
- **No deletion made here waits unsigned.** `made` gains an entry only in the commit above. So every hash in `made` was named, when it joined, by a head this browser had just signed and stored, and no state holds a deletion made here that no signature named. `signed-delete.test.ts` holds this: `edition.delete` on a covered entry changes nothing; a prepared and uncommitted ceremony changes nothing; after each of three deletes `made` is a subset of the list the held head names and nothing waits.
- **The one wait that remains.** `made` is kept, because 29.6's "the set only grows" needs it. Measured with software keys: A deletes entry 2 (its prompt signs). B, which has not read, publishes entry 3 over the head from before the deletion and writes again, so its head travels with its proof. A reads: B's proven head replaces A's (a longer tree extends a shorter one), and it names no deletion. B never takes A's head, which is the older of the two there. Without `made` the deletion is lost in every browser but A, nothing says so, and the next value written carries the entry's text again. With it, A lists the publication as waiting (`settingsWait`), home shows "Sign" and "Save", and the next signature here for that publication (that "Sign", a "Save", a publish or another delete) names the deletion again. That signature is a prompt, and it signs a deletion the person already made with a prompt. This is the only way a deletion in `made` is not named by the held head. It parallels "Sign again" for settings (MP2-197). Dropping `made` to remove this wait would trade it for the silent loss; not taken (coordinator, 2026-11-23).
- **What an approval can check.** The ceremony's `deletes` member is set by core beside the head it built, and callers show it. Nothing recomputes it from the commitment: the command-line approval's Entry line and Studio's review title rest on core having prepared both, as the approval of a settings signature already rests on core for what "the settings" are. Listed for review.
- **Withdrawn when its ground moves (release review S3, S4).** Studio's prepared delete is dropped and prepared again when another tab commits a change, and dropped when a script's prepare replaces the ceremony core holds or this tab's prompts are withdrawn; the confirm's "Delete" stays disabled meanwhile. `tests/e2e/trust-S3-delete.ts` holds both cases. Before this was built that journey reproduced the finding: the tap wrote the passkey and said "Not deleted, but the passkey was written. Try again."
- **Callers.** Studio: the confirm ("Delete “Title”?", "Cancel", "Delete") is unchanged in words. For a covered entry "Delete" carries the passkey icon, is enabled once its prompt is prepared, and its tap is that one prompt; what the prompt signs besides is drawn on an "Also signs: …" line in the confirm before the button is enabled. A cancelled prompt says "Cancelled. Nothing was deleted." and keeps the button. The command-line tool: `manifest edition delete` signs under its key's policy, and its approval names the operation `edition.delete` and the entry. The page bridge: a script's `ceremony.commit` of a delete ceremony opens Studio's review titled "Delete “Title”?", with the publication named.
- **The held ceremony's slot.** A delete ceremony is held under its own slot per publication, so preparing one in the confirm does not replace the publication's waiting "Sign" on home. Committing either makes the other out of date, by the identity serial.
- **Usage counts (30.5).** The delete's head is reported like any signed head, with the entry in `gone` under its own expiry day. A later head that names it again does not count it again.

Measured in `tests/e2e/one-value.ts`: opening the confirm makes 0 prompts; "Delete" is 1 prompt, `get+write/1`, within the tap budget; a cancelled prompt leaves the entry listed and the synthetic passkey's bytes unchanged; after the delete home shows neither "Save" nor "Sign". In `tests/e2e/prompt-timing.ts` at a value of 513,086 and 513,199 bytes with the CPU slowed 6 times, tap to prompt for "Delete" was 1.9 and 5.6 ms (two runs of one sample each, on this Mac, virtual authenticator).

### 29.7 Fork points and bounds (M4, M5, V1)

- **Fork point.** The fork point is raised only where the other side's subtrees up to that sequence, rebuilt from its run, equal this browser's own. The rule "the same edition at one sequence proves the prefix" (27.15 item 21) is withdrawn: an even `from` binds nothing before it. With 29.3 an unproven head no longer reaches the fork rule at all.
- **Bounds.** A head's `revision` and a publication record's `revision` are at most 4,294,967,295 (`REVISION_MAX`). The value reader, the head schema and the link verifier refuse a larger one; none clamps. `size` keeps its bound of 65,536.
- **MP2-214. The unproven revision bound.** A head, and the publication record it names, are taken without a counting proof when both revisions are at most 2,147,483,647 (`UNPROVEN_REVISION_MAX`, 2^31 - 1), or when both are within 16 (`UNPROVEN_STEP`) of the revisions of one signed head of the same publication that the reader verified: the proven head it holds, the value's verified base (29.3 item 3), or a file's own proven head whose proof counts. Any other unproven input above the bound is refused, not taken and not clamped. A head with a counting proof, and the record it names, are bounded by `REVISION_MAX` alone. One function states the rule, `takeable(head, publication, proven, signed)` in `packages/core/src/v2/revision.ts`, and every place a head enters a log asks it: the merge of a value's publication and of a link (`mergeInto`), and the plan of a restored file (`planLogs`). "Proven" there means a proof that counts under the key history this browser holds; a link's own proof by a key retired here does not. The decoders are not changed, so the link and value vectors at the bound stand.
  - *Why half the range.* Each signature made here raises a head revision by one, and each rename a record revision by one. An unproven head arrives at most at 2^31 - 1, so 2^31 signed revisions always remain above anything unsigned input can set. A bound one or a few below the maximum would only move the wedge of F3: one planted number, then that many signatures, and the publication stops in every browser.
  - *The step* (second fix review, N1; run with software keys, `trust-bound-step.test.ts`). The first build refused every unproven head above the bound. A publication's newest head always arrives without its proof (27.1), so once a browser had signed over a planted head at the bound, a writer that only published was never followed: each value carried a new unproven head above the bound, the merge refused it before reading the base, the writer's copy was `current` so no "Save" was offered, and another browser's next write put its older head back on the passkey, with the text of any entry deleted since. The earlier text here said the publication "syncs one write late"; that was wrong, the delay lasted until a write that did not sign. The step closes it at the rule: a signature already reached the base's revision, so a head a few revisions above it is what an honest writer makes. The step asks for no relation between the trees, because it only bounds how far unsigned input moves the revisions; the tree is checked by the merge as before.
  - *Why 16.* An honest head is one revision above the head its writer signed over. The proven base a value carries trails it by one more for each browser that signed over a head it held without its proof, and by one for a fork it settled. 16 covers that many browsers taking turns with no "Save" between them. Past it, a head waits for a write that carries a proof, as every head above the bound did before.
  - *What an attacker gains.* Unsigned input sets a revision to at most the larger of 2^31 - 1 and 16 above a revision an active key signed. A planted head taken by the step is unproven, so a second planted number finds no signed head within the step until someone signs. Each real signature therefore gives up at most 16 revisions, and at least 2^31 / 17 (about 126 million) signatures remain above the bound.
  - *What it still costs.* A head at exactly the bound that changes nothing but its revision is taken, and a sign over it lists nothing as unsigned: a revision alone is not shown to the person. An unproven head above the bound and more than the step above every signed head is refused: a browser that holds the publication keeps its head and its copy is `stale`, so its next write replaces the refused head on the passkey, which is right for a planted number and loses nothing signed; a browser that does not hold the publication does not list it and its copy is `ahead`, so it writes nothing. A value carries its base only when its run reaches back to the base's size (29.3 item 3), so a value whose newest entry was too large to carry has none: a browser that holds a proven head within the step still takes the head, and one that is more than 16 revisions behind, or does not hold the publication, waits for a write that carries a proof, as before the step. A backup whose head is unproven above the bound is restored when the file's own proven head, or the one held, is within the step, and is left out otherwise.
  - *Before a prompt.* A head or record already at `REVISION_MAX` was signed there by an active key. `nextRevision` refuses to prepare a ceremony over it (`head-revision-exhausted`, `publication-revision-exhausted`), so no tap is spent on a signature that cannot be stored.
- **One publication at a time.** `value.merge` catches a failure inside one publication, lists that publication in `needs`, goes on to the next, and always settles the copy state. The key history is read once per merge, not once per publication (V6).

### 29.8 A restored backup (B1, B2, B3)

A backup file is a carrier like the value. The same rule applies. Today a restore verifies a file's proofs and closes under the file's own key history; that is the fault under B1 and B2.

- **Key history.** A file's key history follows 29.5: a longer one is taken only when this browser's signing key stays active in it, and a diverged one is the person's choice. Every proof and close in the file is then judged under the history this browser holds. A browser that holds no publisher has nothing signed to protect: it takes the file's publisher and history, and everything in the file whose proof counts under that history is signed state from then on.

- A log in a file whose head has no counting proof never replaces a log held here with a proven head. It is skipped, the preview lists it as a conflict, and the rest of the file restores.
- A log in a file whose head has no counting proof, with a head or record revision above the unproven bound (MP2-214), is left out with the note `"Title" in this backup cannot be signed. It was left out.`
- A file's head with a counting proof, over a head held here with none, follows 29.3 item 8: when it is later than the proven head held, it becomes the head and `proven` (the same tree), or `proven` alone (a shorter tree the held head extends). A fork is refused as before; a restore republishes nothing.
- A file's rows marked deleted, and its list of deleted entries, are unsigned unless a counting proven head names them (29.6, MP2-213). A list that is not the one its head's digest names is left out of the log. A row's deleted mark that no such head names is stored as an entry not held, brings no content, and joins no list a signature names; the preview says how many.
- Every document in a file passes the content policy a link's document passes, or the file is refused.
- A publication closed here is skipped with its log, rows and drafts. A close in the file that counts (29.4) removes the publication here, with its data. `packages/core/src/v2/value.ts` no longer leaves out a close because a log exists; a log for a closed id is a defect and is not written.
- Settings come from the signed publication record. A file's settings that differ are kept as unsigned settings waiting for a signature, the same as a rename made here.
- Every restore leaves the copy `stale`.

### 29.9 A value Studio cannot read (V2, S4)

27.15 item 22 says a passkey whose bytes are not a value goes to the sign-in with no value, and the merge marks the copy `stale`, so the next write replaces those bytes. That rule is withdrawn.

**MP2-202. Studio never writes over a value it could not read, unless the person chooses to.**

How it tells the cases apart, by the first byte and the unpack:

| What the passkey holds | How it is told | What Studio says |
| --- | --- | --- |
| Nothing | no bytes | nothing |
| A value of ours | first byte 6, and it unpacks | nothing |
| A newer format of ours | first byte 7 to 31. No Studio that could have written one is older than this rule | "A newer Studio wrote to this passkey. Reload." |
| A damaged value of ours | first byte 6, and it does not unpack | "Studio cannot read what this passkey holds." |
| Other bytes | any other first byte | the same line |

(Section 32, when built: format 7 is ours, the newer range is 8 to 31, a first byte of 6 is `older-format`, a value whose envelope does not verify is refused the same way with the reason `unvouched`, and "Replace" is not offered to a browser that holds no publication.)

In the last three cases the read ends with `outcome: 'refused'`, `reason: 'newer-format'` or `'unreadable'`, and the copy is `ahead`: this browser signs and makes links, and no write is offered. A copy that was `ahead` or `unsupported` is never reset by such a read. The gate does the same: a sign-in whose value is not readable still signs in (with no value, as before), and the copy starts `ahead`.

**An empty read.** No bytes from a passkey that this browser has read a value from, or written one to, is `unreadable`, not empty. Studio already keeps what each passkey was seen to hold (`capacity.ts`). No bytes from a passkey this browser has never seen hold anything is empty; that case cannot be told from a value that has not arrived (29.13).

**The choice.** `value.overwrite` moves the copy from `ahead` to `stale`. Studio offers it as "Replace" after a confirm that says what is replaced. It is the one way out of `ahead` besides a good read, so it also serves a diverged key history (29.5) and a publication that cannot be related. Capacity rule 6 (MP2-193) uses the length of an unreadable value like any other until the person chooses: a browser that cannot hold that much does not write. It does not withhold "Replace" (as first built it did, which left a new browser with no way out of an unreadable value over 131,072 bytes): choosing "Replace" forgets that length, and the write that follows is whatever this browser may write. Only a value of ours that this browser read whole and cannot write back still withholds it.

**Format numbers.** The value stays format 6 and the link stays format 4. Nothing is deployed, and the owner ruled out compatibility ("Version 1 version 2, this doesn't matter. Nothing is live yet"). A value written before this section unpacks only if its proof slots fit the new form, and its head proofs no longer verify (29.10), so its publications arrive unproven and are signed at first use. Local data and passkey values from before this section are void, and no migration is built (coordinator, 2026-11-23, on the owner's standing rule that nothing is live): the owner removes Studio's data from the browser and makes a new passkey, as after each earlier format change. A value from before this section may read as other bytes; that it is then written over only by choice is a side effect, not a compatibility path. The tab rule below lands before the new commitment.

**Tabs (S4).** When a newer build asks for the database (`versionchange`), every tab of the older build withdraws its prepared ceremonies, disables their buttons and shows "Studio was updated. Reload." It makes no passkey call after that.

### 29.10 What the final format signs (L3, L2, L1)

**L3. The head proof commits to epoch 0.** (Section 31 replaces the preimage in this paragraph; epoch 0 is still covered, inside the identity.) Today a head proof's commitment is the head's hash, and with a bare epoch 0 nothing signs the publisher record or epoch 0. The commitment becomes the digest, under the domain `manifest:head-proof:1`, of `{ authority, head }`: `authority` is the record hash of epoch 0's AuthorityRecord and `head` is the head's hash. A verifier computes `authority` from the first record of the chain it was given, so nothing is added to a link or a value.

Why this option of the review's four:

- Epoch 0's hash covers the publisher record, which epoch 0 names, and epoch 0's own `createdAt` and founding key. The publisher record's hash alone leaves epoch 0's `createdAt` unsigned.
- Epoch 0 never changes, so no head is signed again when a key is added or retired. The last epoch's hash would force that on every key change.
- It costs no prompt. Requiring epoch 0's approval would bring back the founding prompt that 24.12 item 1 removed.
- It costs no bytes, because the commitment is derived. A member in the Head would cost about 43 characters in every link.

A close keeps its commitment. It is only ever checked against a key history the browser already holds, never one a link supplies. (Changed by section 31, MP2-212: a close commits to the publication's identity, so that a verifier with no key history can check one without the id.)

**L2. One format.** The reader sends every link and file to the format 4 verifier. A version 1 bundle, as a link or a file, is UNSUPPORTED_VERSION, and so is a file whose pack byte is 3 (L6). The amendment row that said "The reader still opens older links" is corrected. The protocol package keeps its version 1 code for the specification's conformance corpus; no page reaches it. A format 4 link admits no version 1 PublicationRecord either: the link's record parser, the model and `protocol-v2.schema.json` (`Link.records`, `HashedRecord2`) drop it, so the parser and the schema cannot disagree about its branding (the parser's `branding()` is shared and widened by section 28, while the schema pointed that record at the specification's narrow `Branding`). A DraftShare stays, and the v2 schema points it at its own `Branding`.

**What a head proof now signs** (the members are unchanged by section 31; how they are hashed is 31.3). The challenge is over `{ purpose: publication-head, commitmentHash, keyId, nonce }`, where `commitmentHash` covers epoch 0 (and through it the publisher record and founding key) and the head: the publisher and publication ids, the publication record's hash, `revision`, `size`, the tree's root, `createdAt`, and the digest of the deleted entries when there are any.

**L1. Retiring is not revoking.** A retired key still makes links that verify, under a key history cut before the retirement or extended with its own keys, with any dates. A link carries its own key history and there is no shared record of the newest one (AGENTS.md: no global latest-state authority). No format change fixes this. The owner is asked to accept it in writing. Studio and the docs never call removing or retiring a passkey revoking, and say only what is true: this browser, and browsers that read the passkey afterwards, stop accepting that passkey's signatures; links it already made, and links it makes later, still open.

### 29.11 Words on the screen

Kept to the fewest that are true (`factory/reference/style.md`). Final wording is recorded when built.

- An entry or publication no proven head covers: a mark "Not signed" on its row.
- The publish dialog, when `covers` is not empty: one line naming them, for example "Also signs: “Title”, from another device."
- A value that cannot be read: the lines in 29.9, and "Replace".
- A diverged key history: both lists, "Keep these" and "Use the passkey's".
- A publication named beside a button that signs, where the screen does not already show its name: "Signs “Title”", or "From “Title”" in an entry's delete confirm (29.3 item 9).
- A look that arrived in part: "Also signs: Look (ground, layout, accent, mark)", with the members meant.
- The look of a publication with no signature here, opened from the writing page: "Not signed here. Change the look from home." and "Close".
- In Publish's "Publish to", a publication no signature here covers: "Name · Not signed here". With no choice made, the field reads "Not chosen" and the dialog's status is "Choose a publication" (29.3 item 10). The empty choice states a state; the house rule that a placeholder is an example is for text fields, where an example cannot be mistaken for a choice.
- A tap whose prompt was not made because what it signs is not on the screen: "This changed. Try again."
- An old tab: "Studio was updated. Reload."
- Removing a passkey: no word of revoking (29.10).

### 29.12 Prompt counts this section changes

| Action | Before | Now |
| --- | --- | --- |
| Every journey of 27.13 | as measured in 27.15 | unchanged |
| Delete an entry | 0, then 1 "Save" for all publications, or the next publish to any | 1, at the delete, and nothing waits (MP2-216). As this section was first built: 0, then 1 "Save" per publication with a waiting deletion, or 0 with the next publish to that publication |
| Share an entry from another browser after a deletion or a rename was signed elsewhere | 0 | 0, under the proven base (29.3 item 5). Without that rule it would be 1, once per browser |
| Share an entry of the publication published last elsewhere, other than its newest | 1, once | 0 |
| After retiring a passkey that had deleted publications | 0 | 1 prompt per such publication that signs its close again, then 1 "Save" to carry it, once, in the browser that deleted it (measured with software keys; this row first said 1) |
| A delete, then carrying its proof to other browsers | 1 "Save" | 1 for the delete. Its proof travels with this browser's next write of any kind; after a delete the copy is `current`, so no "Save" is offered for it (29.15) |
| A deletion signed here after another browser published without reading it | not a case | 1, once: home's "Sign" or "Save", or 0 with the next publish or delete in that publication (MP2-216) |
| A browser that refuses a whole request over a 2 KB write (Chromium's own check) | 2 taps, the first refused with "The passkey could not store this. Back up, then try again." | 1 tap: the same request is made again without the write, and 1 prompt reaches the device (virtual authenticator; whether a real provider shows a second sheet is unverified) |
| Sign over entries from another device (publish, "Sign", "Save") | 1 | 1. Core refuses until the caller hands back what it was shown; Studio does that before the button is enabled |
| Change the look, from the writing page, of a publication with no signature here | 2 ("Save", "Sign"), signing all of it unnamed | 0: nothing is offered there (29.3 item 9). From home's settings it is 2, with the publication named |
| A delete whose store write fails | 1, answered with an error over a head that was signed | 1, answered with an error and nothing signed or deleted here; deleting again is 1 more |
| Replace an unreadable value | no choice, the next write replaced it | a tap on "Replace" and its confirm, then the write that was due anyway |

### 29.13 As built (2026-11-23)

Built as 29.1 to 29.12 say, except as listed here. Evidence is software keys and Chromium's virtual authenticator with the synthetic large blob; nothing here is a real passkey, provider or device.

1. **Names.** The API calls `covers` `unsigned`, and the mark on home reads "Not signed here", which is true for an honest entry signed on another device. The publish dialog's line is "Also signs: …".
2. **The share tap.** Studio accepts unsigned input at a share tap without another line only when every unsigned entry carries its mark on home and nothing else is unsigned (no settings, no deletions, no whole publication of more than one entry). The signature covers the whole head, so it accepts when every unsigned entry is marked, even one after the entry tapped.
3. **The base** beside an older or forked head is not read; a value's base is used when its head is taken or is the head held here.
4. **A refused read moves `unsupported` to `ahead`.** 29.9 says a refused read never resets either. Moving `unsupported` to `ahead` moves it further from a write, so the rule that nothing writes holds.
5. **Sign-in over bytes that do not unpack, or whose key history does not verify,** signs in by the sign-in with no value and then merges those bytes, so the copy starts `ahead`. Before, a key history that failed to verify refused the sign-in. Listed for independent review.
6. **Replace and capacity rule 6.** Bytes Studio could not read do not withhold "Replace", and choosing it forgets their length; only a value of ours that this browser read whole and cannot write back withholds it (29.9).
7. **A key list that leaves this passkey out** (29.5's `retires-this-key`) offers "Keep this passkey" as well as "Use the passkey's", and says "The list on your passkey leaves this passkey out." The epoch that leaves it out is signed by a key of the list before it, which a retired key's holder also held, so Studio cannot tell an honest retirement from a forged one and must let the person refuse it.
8. **Deleting entry 1 of a publication with no proven head** removes the publication, with no prompt.
9. **A whole-request refusal over a 2 KB write** is retried in the same tap without the write (29.12), and the limit is kept for the whole browser, never cleared.
10. **Not built:** B5 (a restore brings back a draft deleted here) needs a deleted-draft record in both stores and the backup body.
11. **After the fix review of 2026-11-23** (`factory/reviews/fix-review-2026-11-23.md`): MP2-213 (29.6), MP2-214 (29.7) and MP2-215 (29.3 item 8) are built. The store's row-derived list of deletions (`ProjectLogPort.deletedEditions`, 24, As built) is gone; a log stored by an earlier build may still hold it, and it is accepted and never read. No signing preimage, link format or value format changed, and no vector or fixture moved. Evidence is software keys: `packages/core/test/v2/trust-deletions.test.ts`, `packages/core/test/restore-deleted-row.test.ts`, `packages/core/test/v2/trust-bound-and-order.test.ts`, and the store tests of `packages/adapters-browser` and `packages/cli`. The restore dialog's counts line still counts the file's publications, including ones it leaves out, because core's summary does not say which.
12. **After the second fix review of 2026-11-23** (`factory/reviews/fix-review-2-2026-11-23.md`).
    - *N1:* the unproven bound has a step (29.7). No signing preimage, link format or value format changed, and no vector or fixture moved. A file's own `proven` head is now read once in `judgeLogs`, for its revisions alone, when its proof counts; it is still not stored.
    - *N2, not changed:* MP2-215 orders an arriving proven head against the proven head held and gives an unproven head held no say. So an honest rename this browser holds without its proof, from a value that carried no base, is replaced by an older proven head of the same tree adopted from a link: the title goes back, the copy is `stale`, and a "Save" before the next read writes the old title. The next read of the passkey restores the rename, and the browser that signed it holds it signed. Adoption still answers `older` with its "already holds a newer version" line although the settings changed. The rule cannot tell this rename from the planted record of F4 (the same shape with a hostile writer), so keeping the rename would reopen F4. Saved as it stands in `trust-bound-and-order.test.ts` ("N2").

13. **After the third fix review of 2026-11-23** (`factory/reviews/fix-review-3-2026-11-23.md`). No signing preimage, link format or value format changed, and no protocol vector moved. The version 2 API schema and its fixtures changed (`factory/protocol-v2/api.schema.json`, `tests/api-fixtures/v2`).
    - *R3-1, R3-2:* MP2-217 (29.3 item 9).
    - *R3-3, R3-4, R3-6:* section 25, "Private addresses", and the service worker's activate step.
    - *R3-5:* the delete commit is one transaction (29.6).
    - *R3-7:* the command-line approvals draw `coverLines`. A delete's approval has an "Also signs" line when the same head signs settings changed here, and a sign's "Signs" line names those settings in place of "the settings above".
    - *Not changed:* core signs for any caller that hands back `accept`. A deletion in `made` that the next head names again (29.6, "The one wait that remains") is not listed in `covers`; it was signed by its own prompt.

14. **After the fourth fix review of 2026-11-24** (`factory/reviews/fix-review-4-2026-11-24.md`). No signing preimage, link, value or API format changed, and no vector or fixture moved.
    - *R4-1:* MP2-219 (29.3 item 11).
    - *R4-3:* an image host is public only under a top-level domain of the root zone (section 25, "Private addresses").
    - *R4-5:* the description of `edition.prepareDelete` says its commit is one transaction, and the command's reference describes `--accept-unsigned` and the "Also signs" line.
    - *R4-2, R4-4: not changed.* They wait for the owner (29.14).
    - *Found on the way, not changed:* `packages/core/test/v2/write-api-schema.ts` no longer regenerates `api.schema.json` as committed: its output lacks `Covers`, `Unsigned.look` and `log.unsigned`.

**Format options the first deploy closes, ruled on.** The review's item 9 lists optional tightenings that are permanent if wanted.

- **A covered newest leaf in a bare head (V4's format option): no.** Core treats a bare newest leaf as unbound and refuses to publish on it (`newest-unverified`), and 29.3 never lets a head with no proof replace a proven one. The format option would add a member to every value to close what the code already closes.
- **An item and publication count limit (L5, V5, V6): built as item bounds, no separate publication count.** Decoders hold a link, file or value frame to 16,384 items, a record to 256 and a value body to 524,288 (as built in e637697), and the merge reads the key history once per merge, so 2,000 fake publications no longer cost a quadratic merge. A publication count would bound nothing the item bound and the 524,288-byte cap do not.
- **The external image address form (R3): no change to the schema; the page refuses.** Narrowing the schema would refuse links already made, so the schema is unchanged and the page refuses instead (owner: "In staging or prod, yes"). Built: on staging and production no page requests an image at a local name, a private-use or special-use name, or an address that is not globally reachable, and Studio's editor refuses to add one. The names, the blocks and the proof are in section 25, "Private addresses". The local profile loads them. Not caught: a public name that resolves to a private address.

### 29.14 Open

For the owner: accept L1 in writing (29.10); accept that an unsigned entry is confirmed by being shown, not proven (29.3), or choose one of the ways out priced in 29.15. Answered: entry deletions are signed, and signed at the delete (29.6, MP2-216).

For the owner, from fix review 4: R4-2 and R4-4. On R4-2, the twin is not needed (`tests/e2e/planted-alone.ts`, run 2026-11-24 at afd0178e, virtual authenticator). A value that holds the publisher and one planted "Zine", with none of the writer's own, gives a second browser the screens of `second-device.ts` B (both run at 3a7028ba; the same options and the same line): home "Zine · Not signed here", "Publish to" listing "Not chosen" and "Zine · Not signed here", then "Also signs: This publication, No. 1". One choice and one tap sign the planted entry, and its link reads "Signature valid". Only the entry's title on home and in the collapsed Details differs, and a provider can copy it. So on a second device the choice by name (item 10) removed the default and closed nothing against a provider that swaps the publication. Telling two same-named options apart would not change that. (Ruled by the owner on 2026-11-24: the value is to be authenticated. Section 32 is the design.)

For independent review (none has run; the author of the fixes cannot certify them): every rule in this section; the base form in the value; that no path lets an unproven head, a non-counting close or a file's settings replace signed state; the new commitment in every signer and verifier; the three sources of MP2-213 and that nothing else reaches the list a head names; MP2-216 (that nothing is dropped or recorded before the signed head is stored, the one transaction of its commit in both stores, and that no path but that commit adds to `made`); MP2-217 (that no path in Studio reaches `navigator.credentials.get` for a head ceremony except through `sign`, that `shownFor` cannot hold for a ceremony whose lines are not on the screen, that `covers` is built from the records the head names, and the look rule); MP2-215's cases, in particular a fork that an arriving proven head wins over entries republished here.

For the owner or coordinator: the cost of MP2-214 after an attack (29.7) was narrowed by the step, which is built and needs independent review with the rest of this section. Also for a ruling: whether N2 (29.13 item 12) should be closed by showing the person the two titles instead of ordering them. Also for a ruling: whether a sign over a head that differs from the proven head only by its revision should be shown.

Known and not changed: a head taken from a link names its deleted entries by digest only, so this browser does not know the list. A signature made here over such a head names the deletions made here and none of those, so deletions signed elsewhere can leave the head (29.6). A restore does not mark a row deleted when the file's proven head names an entry the file's row still holds live; the next merge does.

For a real device: whether a passkey can answer before its value arrives on a second device often enough that a browser signs in with no value and later writes over the real one. MP2-202 covers a value that was read and not understood. It cannot cover a value that had not arrived.

### 29.15 Why honest state arrives unproven, and what would change it (2026-11-23)

The owner asked, about entries and deletions that Studio marks "Not signed here" and confirms only by showing them: "Is the provenance solved by the merkle tree in that case". This subsection answers from the code, lists every honest flow that leaves a browser holding unproven state, and prices the ways to end it. A's table is a run with software keys at 8718c711. B is read from the code and the sections it cites; flows 1 and 3 were run again here, and the rest rest on the tests those sections name. Nothing here is a real passkey.

**A. A prompt's own write never holds that prompt's proof.**

- *Cause.* Every signing prepare packs the value before the challenge is answered: `signCeremony` and `edition.prepare` call `writeFor`, then `headCeremony` (`packages/core/src/v2/publication.ts`, `edition.ts`), and `publicationOf` writes `proof: null` for the publication being signed (`packages/core/src/v2/value.ts`, `signing || known === null ? null : activeProof(...)`). Studio then puts those bytes in the same `get()` as the challenge (`apps/web/src/studio/passkey.ts`, `largeBlob: { write }` beside `challenge`). The bytes are a request input. The signature is an output of the same call and cannot be predicted (ECDSA). The page has no step between them. So this is WebAuthn, not an ordering that could be changed (27.1).
- *What does travel.* The last proven head, as the base (29.3 item 3), when the run reaches back to it.
- *What a second browser holds* (run):

| After | The value holds, for that publication | A second browser holds |
| --- | --- | --- |
| A publishes its first entry | head revision 1, no proof, no base | `signed: false`, `provenSize: null`. Nothing of the publication is covered; a prepare answers `whole: true` |
| A's next write is a publish to the same publication | head revision 2, no proof, base revision 1 with its proof | `signed: false`, `provenSize: 1`. Entry 1 is covered, entry 2 is not |
| A's next write is a publish to another publication, a "Save", a close or a delete elsewhere | head revision 2 with its proof | `signed: true`, `provenSize: 2`. The other publication's new head is now the one without its proof |

- *No time bound.* After a publish, a "Sign" or a delete the writer's copy is `current`, so no "Save" is offered. The proof stays in the writer's browser until its next prompt that writes, whatever that is for.
- *"Trails by one per browser."* A browser that signs over a head it holds without its proof writes, as the base, its own older proven head. So the base falls one revision further behind the head for each browser that does this in turn (29.7's step of 16 bounds it).

**B. Every honest flow that leaves unproven state.** On screen: the mark "Not signed here" on the entry's or publication's row, the settings named above the fields in Settings, and "Also signs: …" beside any button whose prompt would sign it.

| # | Flow | What is unproven, and where | Until | What clears it |
| --- | --- | --- | --- | --- |
| 1 | A publish | In other browsers: the newest entry, or the whole publication when it is its first entry | The writer's next write | That write (the proof, or the base when it is a publish to the same publication, which leaves the newer entry unproven in turn), or a signature made there after the entry was shown |
| 2 | A rename or other settings "Sign" | In other browsers: the settings, which they follow and name as not signed | The same | The same |
| 3 | An entry's delete (MP2-216) | In other browsers: the deletion. They keep the entry listed and name the deletion on "Also signs" | The same | The same. They drop the entry when the proof arrives |
| 4 | The first share from a new browser (MP2-192) | In other browsers: a head over the same tree at revision + 1. It covers nothing new, so nothing is marked, and shares go on under the base | The same | The same |
| 5 | Two browsers signing in turn | One head per browser that signed last (27.4), and a base that trails as in A | Each writer's next write | The same |
| 6 | A lost fork | In the browser that lost: its own entries, republished on top of the winner with no proof (27.7) | A prompt there | The next signature there for that publication |
| 7 | Retiring a passkey | In every browser that reads the retirement: every head that key signed last (27.11) | First use | Its next publish, or one prompt at its first share |
| 8 | A value whose run does not reach the base | In other browsers: everything after the proven head they already hold, with no base to narrow it | A write that carries a proof | The same |
| 9 | A restore | A file signed by a key retired here; a file's settings that differ, which wait as unsigned settings; a row marked deleted that no counting head names, which is not deleted (29.8). An honest file's heads have their proofs, since the export refuses one without ("Share or publish to “Title” first, then back up.") | A signature here | "Sign", a publish, or deleting again |
| 10 | Adopting a link | Nothing, unless its key is retired here: the link carries its head's proof. It carries the deleted entries as a digest, so the list is not known here (29.14) | | |

A close is not in the table. It travels only with its proof, in the write after the one that made it (27.16).

**C. What the tree proves, and what only the signature proves.**

- The tree proves position. A path shows that an entry is leaf *i* under a root, and a run shows that one tree is the first leaves of another. Anyone can build a tree, so a root by itself names nobody.
- The head's signature is what makes a root the publisher's. It covers the root, the size, the revision, the hash of the settings record, the time, and the digest of the deleted entries (31.3).
- **Entries.** Wherever a signed root covers a leaf, the tree does the work, and it already does: under an unsigned newer head, every entry up to the base's size is proven by the base and the run (29.3 item 3). The entries added after the last proof that travelled hang under a root nobody has signed for this reader, and the tree cannot help them.
- **Deletions and settings.** Neither is in the tree. The deleted set is a member of the head, and a deleted entry keeps its leaf, so the tree says the entry was published and never that it was deleted. A rename is the settings record's hash, another member of the head. Only the head's signature proves either.
- So the answer is yes for every entry but the newest per writer, and no for that entry, for a deletion and for a rename.

**What it would cost for the newest head always to arrive proven**, so that honest state is never unsigned and unsigned input could be refused instead of shown:

| Option | Prompts added | Format change | What a second browser sees, and when | Can unsigned input then be refused |
| --- | --- | --- | --- | --- |
| 1. A second `get()` that writes the value carrying the proof | 1 on every signing act: publish 2, delete 2, rename 3 | None | Everything with its proof, once the second prompt is answered | Only if the first `get()` writes nothing. Otherwise a cancelled second prompt leaves an honest unproven head on the passkey |
| 2. The proof in the next write (as built) | 0 | None | The newest entry, deletion or rename as "Not signed here" until the writer's next write, with no time bound | No. Refusing stalls honest sync, which was the second fix review's N1 |
| 3. The signing `get()` writes the value as it stood, as a close does | 0 | None | Nothing of the newest act until the writer's next write. The passkey never holds an unproven head, but it is always one act behind, and every act leaves the copy `stale` with "Save" showing | Yes, at the price of that lag: an act not followed by another write exists in one browser only |
| 4. The link as carrier | 0 | None | A link made after the act carries that head and its proof, and proves it where it is opened. Deletions arrive as a digest that the value's list is checked against | No. It needs the person to carry a link by hand; there is no server to carry it |
| 5. The signature inside its own prompt's write | | | Impossible (A) | |
| 6. Authenticate the value with a key from an earlier prompt: a MAC under the passkey's PRF output, or a session key that the unlock read's assertion authorizes (29.3 names the first) | 0 after the first prompt of a session. A new passkey's first publish has no earlier prompt | Yes: a new value format and a new check. PRF is unmeasured on the owner's devices and providers | Everything a holder of the passkey wrote, deletions and settings included, as authenticated at once. A share of the newest entry still needs its one signature (27.4), because a link needs a head proof | Yes, for a value. A backup and a link keep their own rules |

Option 6 is not built and is with the owner as a separate decision (coordinator, 2026-11-23). (Decided 2026-11-24; section 32 is its design, in the session-key form.) No option here is free: 1 costs a prompt on every act, 3 costs a write of delay, 6 costs a format.

## 30. Usage counts (2026-11-23, owner request)

The owner wants to know how much the site is used, not who visits: passkeys, publications and entries, created and deleted, and how many entries are still active. Nothing here is protocol. It is one endpoint and three tables, and Studio works the same when they are missing.

**Rebuilt the same day.** The first build took bare counts, and anyone could post false ones. The owner: "Has to be some way we can make that secure", then "this is where the merkle tree should be coming in? So a signature can't be re-used, and a valid branch can only be created with the passkey", then "Not sure we need those caps, instead we need some sort of atomic queue". So a count now needs a signature the product already makes, one signed head counts at most one entry, and the reports of one request are counted in one transaction. No prompt is added anywhere.

### 30.1 What a report is

A report is one thing a passkey signed. There are three kinds.

| Kind | The signature | What it proves |
| --- | --- | --- |
| `head` | The `publication-head` proof of a publish, a rename or a signed deletion (MP2-190) | This key signed a head of this publication with this `size` and this `deleted` digest |
| `close` | The `publication-close` proof of deleting a publication (MP2-196), which commits to the publication's identity (MP2-212) | This key closed this publication |
| `account` | A `publication-close` proof whose commitment is the signing key's own key id | This key's passkey is deleted |

`size` is the length of the publication's log. A publish appends exactly one leaf and nothing else ever does, so a head whose size is past the last one seen appended an entry. A rename, a new signature over the same tree and a signed deletion keep the size.

`deleted` is the digest of the sorted hashes of the deleted entries (MP2-201). It commits to the set, not to a count, so a report sends the list and the endpoint hashes it and compares.

The `account` form adds no purpose and no signing code. A key id and a publication's identity come from different hash domains (`manifest:key:1`, `manifest:publication-identity:1`), so this proof closes no publication anywhere in the product, and it is never written to a passkey's stored value. Delete account must make a passkey prompt (owner, 2026-11-23: "Yes, it should require auth with a passkey"); that prompt signs this.

Nothing signs an expiry day where the endpoint can read it: `expiresAt` is in the entry's record, and no record travels. The expiry buckets are Studio's claim, bounded by what the signatures prove: one day for the entry a head appended, and up to 4 lines for the entries a report counts as deleted.

### 30.2 The request

`POST /usage` on the Studio origin, in the same Worker (`apps/web/src/usage/record.ts`). The Worker's method gate lets POST through for this path alone.

```json
{ "reports": [{
  "kind": "head",
  "key": { "x": "…", "y": "…" },
  "proof": { "nonce": "…", "clientDataJSON": "…", "authenticatorData": "…", "signature": "…" },
  "claim": { "identity": "…", "publicationHash": "…", "revision": 4, "size": 3, "root": "…", "createdAt": "…", "deleted": "…" },
  "deleted": ["…"],
  "newest": "2026-12-01",
  "gone": [{ "expires": "2026-12-01", "n": 1 }]
}] }
```

`claim` is the head with its publisher id and publication id folded into `identity` (MP2-211). A `close` has `identity` in place of `claim`, `deleted` and `newest`. An `account` has neither. One request holds 1 to 3 reports, in the order their signatures were made.

What the endpoint receives, and what it does not (section 31 built the form that makes this possible):

- **Never the publication id, the publisher id or the first key history record's hash.** One digest, `identity`, stands for the three (MP2-210). It is the same in every head of a publication and in its close. Nobody can get an id back from it.
- **The claim's open members:** the size, the revision, the root, the signing time, the deleted digest, and `publicationHash`.
- **`publicationHash` must travel.** The head proof commits to it as its own member, so the endpoint cannot rebuild the commitment without it. It is the hash of the publication's record. It cannot be guessed, because the record holds the publication id and its random seed, and no title or setting can be read from it. It changes when the settings change, so it shows whether two heads of one publication had the same settings. Section 31.2 says why it is not folded into the identity.
- **The public key.** A founding passkey's public key hashes to the publisher id (31.6), so that id is derivable for a publisher's first passkey.
- **The hashes of deleted entries**, when a head names any.
- **Never** a title, a setting, an entry, an entry's record, a link or the credential id. The endpoint derives the key id from the public key; it holds nothing of the credential id.

**What a link holder can match.** Anyone who holds a link, a stored value or a backup of the publication holds the ids and can compute `identity`, and reads `publicationHash`, the root and the public key in the link's own head. So a party that held both a report and a link could tell they belong together. The endpoint keeps no report: it stores keyed hashes (30.3) and logs nothing. A close's signature and an account deletion's are in no link; they are in the passkey's stored value or nowhere.

**A deleted entry's hash is in every link of that entry.** The `deleted` list of a head report holds edition ids (MP2-201): each is the record hash of an entry's edition record, which is the tree leaf and which every link of that entry carries. So whoever holds a link of an entry that was later deleted can compute that hash and match it against a report's `deleted` list, and learns that the entry was deleted and when the head naming it was signed. A link of another entry of the publication carries the tree's root and a path, not the other entries' hashes, so its holder cannot. (Corrected on 2026-11-23, fix review F10: this paragraph first said the hashes of deleted entries are in no link.)

`verifyReport` is the one function that reads what arrived and says what it proves; the tables and statements take only its result.

| Request | Answer |
| --- | --- |
| Any method on the reader's origin | 405 for POST, 404 for GET |
| GET on Studio | 405, `Allow: POST` |
| `Origin` is not Studio's own | 403 |
| More than 10 requests a minute from one IP address | 429 |
| A body over 64 KB | 413 |
| A body outside the shape, the lengths or the ranges, bare counts included | 400 |
| Any report whose signature or deleted list does not verify | 401, and none of the request is counted |
| Verified, whatever the tables hold, also when the database, the secret or the limiter is missing or fails | 204 |

Every answer has an empty body and sets no cookie. The Worker logs nothing, and Workers Logs stay off.

**Verification** is the protocol's partial form: `verifyHeadClaim` for a head and `verifyCloseClaim` for the other two (MP2-211, MP2-212), with Studio's origin and relying party ID for the address the browser used. They take the claim, the proof and the public key, and need no credential id and no key history. The endpoint proves "this key signed this". It does not check that the key may sign for the head's publisher: the key history that says so holds every key's credential id inside hashed records, so it cannot travel.

**No answer about what is held.** A verified report runs the same statements and gets the same 204 whether its head is new, old, repeated or unknown (a test compares the statements). The endpoint returns nothing it holds, so it is not a latest-state authority and cannot be asked whether a head is current.

The rate limit is the Workers Rate Limiting binding `USAGE_LIMIT`, in `wrangler.jsonc` with the rest, so the build guard and the preflight see it and it runs under `wrangler dev`. The key is the connecting IP address. Cloudflare's limiter holds it for the window; the Worker passes it to `limit()` and nowhere else. The limit is per Cloudflare location and approximate.

### 30.3 What is stored

One D1 database per environment, bound as `USAGE`. The endpoint creates the tables on first use in each isolate, so there is no migration.

```sql
CREATE TABLE usage (day TEXT, kind TEXT, expiry TEXT, count INTEGER, PRIMARY KEY (day, kind, expiry)) WITHOUT ROWID
CREATE TABLE usage_key (key TEXT PRIMARY KEY, deleted INTEGER) WITHOUT ROWID
CREATE TABLE usage_publication (id TEXT PRIMARY KEY, key TEXT, size INTEGER, counted INTEGER, deleted INTEGER, closed INTEGER) WITHOUT ROWID
```

| Table | Rows | Columns |
| --- | --- | --- |
| `usage` | At most 6 kinds and about 370 buckets a day | The UTC day the report arrived, from the Worker's clock; the kind; the expiry bucket; the count |
| `usage_key` | One per passkey seen | The keyed hash of its public key; whether it reported its own deletion |
| `usage_publication` | One per publication and signing key | The keyed hash of the publication's identity and the key together; the key's hash; the largest size seen; entries counted; deletions counted; whether it is closed |

The kinds are `passkey_created`, `passkey_deleted`, `publication_created`, `publication_deleted`, `entry_created` and `entry_deleted`. The expiry bucket is the UTC day of the entry's `expiresAt`; `none` for an entry that never expires and for every other kind; `expired` for a day already past; `unknown` for a counted deletion whose day the report did not give. A day is accepted up to 367 days ahead: the longest choice is 365 days (MP2-153), plus a day for a fast clock and a day for the date line.

A keyed hash is HMAC-SHA-256 under the Worker secret `USAGE_HASH_KEY`. Without the secret a row cannot be matched to a public key or a publication, and the rows of one environment mean nothing in another. No table holds a public key, an identifier, a signature, an address or a time finer than the counters' day, and no row is added per report.

A publication's row is keyed with the signing key so that a head signed by someone else's key for the same publication gets a row of its own and cannot move the author's.

### 30.4 What is counted

| Count | When |
| --- | --- |
| `passkey_created` | The first verified report from a key. Never claimed by Studio. A passkey that never publishes is never seen |
| `publication_created` | The first verified head for a publication and key. So a publication counts at its first publish |
| `entry_created` | A verified head whose size is past the largest seen for that row. One, whatever the distance |
| `entry_deleted` | A verified deleted list longer than the deletions counted, never past the entries counted. So a deletion counts at the head that first names it, which since MP2-216 is the head the delete itself signs. Also every entry still counted when its publication is closed |
| `publication_deleted` | A verified close of an open row, and every open row of a key at its account deletion |
| `passkey_deleted` | A verified account deletion, once per key |

A closed publication and a deleted key count nothing more.

**One signature, one entry.** A head past the row's size counts one entry and moves the row to its size. Studio holds only the newest head and its proof for each publication, so the heads between cannot be sent later; a strict "last size plus one" rule would stop a publication's counts for good at the first lost report. This rule loses one entry for each lost report and nothing more.

**One transaction.** Each report becomes a fixed list of statements whose conditions read the rows inside the statement that acts on them, and all the statements of a request run as one D1 batch. Nothing is read and then written across a gap, so two requests at once cannot count one head twice, and a request is counted whole or not at all.

**Sent twice, late or by someone else.** A head at or below the row's size adds nothing. So it does not matter who sends a report, a link holder included: a signed head counts once. Of two devices or two forks at one size, one counts.

Active entries are `entry_created` minus `entry_deleted` over the buckets `none`, `unknown` and every day not yet past. `bun factory/usage-report.ts <local|staging|production>` prints that and the totals.

### 30.5 What Studio calls

`reportUsage(event)` in `apps/web/src/usage/report.ts`, once on the device that made the signature, when the ceremony is committed. Never on sync, merge, restore or import. The event is the engine's own values: the head, its proof, the key history, the deleted list, the appended entry's `expiresAt`, and the `expiresAt` of the entries counted as deleted. The function takes the public key from the key history and leaves the credential id out.

It is same-origin, `credentials: 'omit'`, `keepalive`, and never throws or rejects. One request is given 10 seconds (`SEND_TIMEOUT_MS`); after that it is aborted and counts as not answered, so a request that never settles cannot hold the reports after it. The content security policy already allows it (`connect-src 'self'`).

**The queue.** A report the endpoint does not answer (offline, 429, a server fault) stays in this browser's localStorage under `manifest.studio.usage-queue`, as the request body, and goes first with the next report or the next `flushUsage()`. At most 32 are kept, the oldest dropped. A report answered 204, or refused as malformed or unsigned, is forgotten. A refused request counts none of its reports, so they go again one at a time and only the refused one is dropped. This replaces the first build's "no queue": that rule kept a record of what the person did out of storage, and the queue holds only what Studio already stores beside it (the head, its signature, the public key), with no title, entry or link. Delete account and Remove from this browser remove the key for good: from that removal on, nothing in the page writes it again, and the answer to a send still running changes nothing in storage (`sealUsageQueue`).

A 204 does not say a report was counted, so Studio cannot know. It sends each signature once and keeps nothing after an answer.

**Where Studio calls it** (`apps/web/src/studio/usage.ts`). Each call follows a commit that answered, is never awaited, and adds no prompt.

| Signature | Screen | Report |
| --- | --- | --- |
| A publish | Publish, and a script's publish through Studio's review | `head`, with the `expiresAt` of the row at `head.size` |
| A rename or other settings change, an entry's deletion (MP2-216), the first share of a head without its proof, a "Save" that signs | Settings' "Sign" (also when the dialog is the look opened from the writing page or from Publish's "Change look"), home's "Sign", an entry's "Delete", a share button, home's "Save", and a script's `ceremony.commit` | `head`, with no expiry day |
| Deleting a published publication | Settings' "Delete" | `close` |
| Delete account | Its dialog's one prompt, which signs `closeSigningRequest(keyId, keyId, nonce)` and is stored nowhere: its report is sent once, alone, and never enters the queue (`sendUsageOnce`) | `account` |

Nothing is sent for a tap whose prompt was not made (29.3 item 9: what it would sign was not on the screen), a passkey creation, a "Save" that only writes, a read, a merge, a restore, an adoption, or home's "Sign again". "Sign again" does sign a head; it is left out because it puts back settings another device's head replaced, and a head of the same size counts nothing.

- **`gone` on a head** is the entries in the new head's deleted list that the list before the commit lacked, each with the `expiresAt` its row keeps after deletion. The list before is read while the prompt is open. An entry with no row here gets no line. The commit waits for that read for at most one second from the read's start (`READ_WAIT_MS`), which is the prompt's opening on Studio's own screens and the prompt's answer for a script's review; a read that fails or takes longer gives the report no deletion lines and never fails the commit or holds it longer.
- **`gone` on a close or an account deletion** is every row the held head does not name as deleted: one dropped after it expired is among them, and so is a deletion signed here that a head taken since left out (MP2-216). Studio then lists that entry a second time, here and in the `gone` of the head that names it again. The endpoint counts a deletion only when the verified list is longer than the deletions it has counted, and a close ends only the entries still counted (30.4), so by that rule the second listing adds nothing; this case was read, not run. It is read before the commit removes the rows.
- **The stored head must be the one the proof signed** (the commitments are compared), or nothing is sent.
- **The queue is flushed** when Studio opens after an unlock, a sign-in or a reload. Its key is one of the keys "Remove from this browser" and Delete account remove, and the gate clears it again on the page load after either, in case a send still running had put it back.
- **Delete account** sends its report once the databases are deleted and before the keys are, so a removal that fails reports nothing. It does not wait for the answer. The report goes in a request of its own, behind no other send. Reports still waiting are read at the same moment and sent from memory; none is written back, so one the endpoint does not answer is lost.

Measured in `tests/e2e/usage.ts` with Chromium's virtual authenticator: 14 reports from one journey, with every row of the table seen sending, each verified by the endpoint's code over SQLite in Bun, giving 1 passkey, 2 publications and 5 entries created and deleted. The endpoint's limit of 10 requests a minute is shared by every journey on one machine, so a journey can meet a 429; the browser logs it as a failed request, and `tests/e2e/cdp.ts` does not count that line as a problem.

### 30.6 Known gaps

The numbers are approximate, and nothing should be decided on a small difference.

- **Keys are free.** Anyone can make a software key and sign heads for publications of their own. What bounds them is one fresh signature and one share of a rate-limited request for each counted entry, publication or passkey: 3 reports to a request, 10 requests a minute from one address. The owner: "That multiple key creation concern is true to any system, its fine".
- **The expiry day is a claim.** The signature proves the entry; Studio says when it expires. A false day moves an entry between buckets and cannot add one.
- **A lost report loses one entry.** A report dropped from a full queue, sent to a Worker without its database or secret, or held in a browser that is cleared, is never counted. The next head still counts its own entry.
- **Two passkeys, one publication.** An author who signs one publication with two different passkeys has two rows, so the publication counts twice, and each passkey's first head there counts one entry. One synced passkey on two devices is one key and counts once.
- **A passkey deleted outside Studio** (in the system's Passwords app) is never seen. An account deletion counts the passkey that signed it; the publisher's other passkeys are unknown here.
- **More than 256 deleted entries** in one publication are not listed, and its deletions stop counting.
- **A never-published publication** and its deletion are not counted. Neither is signed.
- **A report can be matched to a link** by someone who holds both, through the identity, `publicationHash`, the root or the public key (30.2). The endpoint keeps none of them.
- A device with a clock more than a day fast is refused when it publishes with the longest expiry.

## 31. The head commitment in two levels (2026-11-23, owner direction)

The usage counts server (section 30) verifies a signed head and reads its size and root. Until this section a head proof committed to the hash of the whole head, so a verifier needed every member, the publisher id and the publication id among them. The owner: "Dont we just need the merkle root since each branch and leaf can be verified independently", and, offered the choice to change the head hashing so the server never sees a publication id: "Fix it".

This section changes two signing preimages: the head proof's and the close proof's. Nothing is live, so there is no migration and no second form. Every head proof, close proof, passkey value, backup and link made before it stops verifying. Where this section and sections 27 or 29 differ, this one holds.

Evidence is software keys and Chromium's virtual authenticator. Nothing here is a real passkey, provider or device.

### 31.1 What does not change

- The Head (MP2-120, MP2-201) keeps its members and its wire shape. A link, a value and a backup carry the same members as before, and the pack's member and shape tables are untouched.
- Format numbers stay: link and pack format 4, value format 6. This follows 29.10, which changed the same preimage without a new number. An older link is refused, not called an unsupported version: as canonical JSON it is INVALID_PROOF (the commitment is another), and as a packed URL or file it is INVALID_SIGNATURE, because the pack leaves the commitment out and the reader derives the new one (measured with the last `link.json` before this section).
- The challenge stays `SHA-256("manifest:webauthn:1" NUL canonical { commitmentHash, keyId, nonce, purpose })`, and the two purposes stay `publication-head` and `publication-close`.
- `SHA-256("manifest:head:2" NUL canonical Head)` stays as the head's hash. It names a head in stores, APIs and fork ordering (27.15 item 21). Since 29.10 nothing signs it alone, and now nothing signs it at all.
- The full check used by the reader, Studio, the merge and the restore covers every member of the head, as before (31.5).

### 31.2 Two shapes

**Shape A (chosen): epoch 0 inside the identity, one flat commitment.**

```
identity   = H("manifest:publication-identity:1", { authority, publicationId, publisherId })
commitment = H("manifest:head-proof:2", { createdAt, deleted?, identity, publicationHash, revision, root, size })
```

**Shape B: keep 29.10's outer pair and split the head's hash.**

```
identity   = H("manifest:head-identity:1", { publicationId, publisherId })
head       = H("manifest:head:3", { createdAt, deleted?, identity, publicationHash, revision, root, size })
commitment = H("manifest:head-proof:2", { authority, head })
```

| | Shape A | Shape B |
| --- | --- | --- |
| What a partial verifier must be given beside the open members | `identity` | `identity` and `authority` |
| What `authority` tells it | Nothing: it never arrives | Epoch 0's record hash is the same in every link of the publisher, for every passkey of the publisher. It is a publisher id in all but name |
| Hashes per head proof | 2 | 3 |
| The head's hash as a store name | Unchanged (`manifest:head:2`) | Changes, with every stored row |
| Code that derived the commitment from a head hash alone | Three places must hold the head: the software signer, the CLI review and one test helper. Each already had it | None |
| A close over the same value as a head's identity | Yes, and it binds epoch 0 | Yes, without epoch 0 |

Shape A is chosen because the goal is that the verifier receives one opaque value for the publication. In shape B it also receives a second value that names the publisher. The cost is the three call sites.

**`publicationHash` is not in the identity.** The request was to fold it in with the two ids. It is left open, for three reasons.

- It changes whenever the publication's settings change (a rename signs a new head with a new `publicationHash` and the same size). An identity that held it would change with it. The usage server counts a size once per publication and key (30.4), so it would count the whole tree again after every rename.
- A close must name the same thing as the head, and a close is for ever. It cannot depend on which settings were current.
- It identifies nothing by itself. It is the digest of a record that holds the publicationId, which holds a random 32-byte seed, so it cannot be guessed. Whoever holds the record can compute it, and that person can compute the identity too. What it does reveal to a verifier that sees two heads of one publication is whether the settings changed between them.

### 31.3 The commitment

`H(tag, value)` is the protocol's domain digest (MP2-010): Base64url, without padding, of `SHA-256(UTF-8(tag) || 0x00 || UTF-8(canonical JSON of value))`. Canonical JSON orders members by name.

**MP2-210. The publication's identity.**

```
identity = H("manifest:publication-identity:1", { "authority": A, "publicationId": P, "publisherId": U })
```

`A` is the record hash of epoch 0's AuthorityRecord in the publisher's key history: `H("manifest:record:1", body of authorityChain[0])`. `U` and `P` are the head's `publisherId` and `publicationId`. Exactly these three members, each a digest.

- It is the same for every head of a publication, whatever its settings, size or signer, and for its close.
- Epoch 0 names the publisher record's hash and the founding key, and carries its own `createdAt`. So the identity covers everything 29.10 (L3) put under the head proof. Epoch 0 never changes, so no proof is made again when a key is added or retired.
- `U` is under the digest twice over (epoch 0 names it, and `P` is derived from it). It is kept as a member so that the three inputs are the three a verifier compares, with no derivation to trust.

**MP2-211. The claim and the head commitment.** A HeadClaim is a Head with `v`, `kind`, `publisherId` and `publicationId` replaced by `identity`:

| Member | Value |
| --- | --- |
| `identity` | MP2-210 |
| `publicationHash` | The head's |
| `revision` | The head's, 1 to 4,294,967,295 |
| `size` | The head's, 0 to 65,536 |
| `root` | The head's |
| `createdAt` | The head's |
| `deleted` | The head's when it has one. Absent otherwise, never null |

```
commitmentHash = H("manifest:head-proof:2", HeadClaim)
```

Exactly these six or seven members. A `publication-head` proof's `commitmentHash` is this digest. `v` and `kind` are not members: the tag fixes both, and the full check compares them (`v` 2, `kind` `head`, else INVALID_PROOF). Before this section the whole Head object was hashed, so a member the Head does not have changed the digest. Now such a member is outside the digest and is refused where a head is parsed: `parseHead` for a link, a backup and the usage endpoint, the stored row's schema in the browser, and the value, which carries no head object at all (its heads are built from fields). The claim is never written to a link, a value or a backup. A full verifier derives it from the Head and the key history. `protocol-v2.schema.json` defines `HeadClaim`, and `vectors/claim.json` gives one with its canonical text.

**MP2-212. The close commitment.** A `publication-close` proof for a publication commits to that publication's identity (MP2-210): `commitmentHash = identity`. It no longer commits to the bare publicationId.

- The value's `closed` list still holds `[publicationId, proof]` (27.3). A reader of the value rebuilds the proof's commitment from that id, the publisher's id and epoch 0 of the value's key history, so a close cannot be moved to another publication or another publisher.
- MP2-196's and MP2-200's rules for which closes count are unchanged. A close made here whose key was retired is still signed again by an active key (29.4); the identity does not depend on the key, so the new proof is over the same value.
- The account deletion form of section 30 is a `publication-close` proof whose commitment is the signing key's own key id. It is unchanged. It is checked by the same function, which takes the commitment as given (31.5).

### 31.4 No two forms share a challenge

The purpose is a member of the challenge preimage, so proofs of two purposes never share a challenge. Within a purpose, every commitment is a domain digest, and each form has its own tag. A tag holds no NUL byte, so two preimages with different tags differ before the first NUL, and equal digests would need a SHA-256 collision.

| Purpose | Commitment | Tag |
| --- | --- | --- |
| `authority`, `key-accept` | An AuthorityRecord's hash | `manifest:record:1` |
| `snapshot` (version 1 only) | A snapshot's hash | `manifest:snapshot:1` |
| `publication-head`, this section | The claim's digest | `manifest:head-proof:2` |
| `publication-head`, 29.10, withdrawn | `{ authority, head }` | `manifest:head-proof:1` |
| `publication-head`, before 29.10, withdrawn | The head's hash | `manifest:head:2` |
| `publication-close`, this section | The publication's identity | `manifest:publication-identity:1` |
| `publication-close`, before, withdrawn | The publicationId | `manifest:publication:1` |
| `publication-close`, account deletion (section 30) | The signing key's key id | `manifest:key:1` |

- (Section 32.3, when built, adds one challenge form outside this table: a read's challenge under the tag `manifest:value-session:1`. No row here changes.)
- A proof made under a withdrawn form is refused: its commitment is not the one a verifier derives.
- Within `manifest:head-proof:2` the preimage is canonical JSON over a fixed member set, so two different claims never have the same preimage. A claim with `deleted` and one without have different member sets.
- The identity appears in two places: as a member of a head's claim and as a close's whole commitment. The purposes differ, so a head proof is never a close and a close is never a head proof (`claim.json` has both attempts).
- An account deletion can close no publication: a key id is never a publication's identity, and a value's close is checked against the identity of the publication it lists.
- A bare publicationId or publisherId offered where the identity belongs fails: the challenge differs (`claim.json`).

### 31.5 Two entry points over one check

There is one head commitment function and one proof check. `headCommitment(epochZero, head)` is `claimCommitment(headClaim(epochZero, head))`: the full path builds the claim and hashes it with the function the partial path uses. `verifyProof` and `verifyKeyProof` (`packages/protocol/src/webauthn.ts`) are one function; the second leaves out the two steps that read a credential id and changes no order.

| | Full | Partial |
| --- | --- | --- |
| Function | `verifyHeadProof(head, proof, epochZero, authority, profile)` | `verifyHeadClaim(claim, proof, publicKey, profile)` |
| Used by | The reader, Studio, the merge, the restore, the CLI | A verifier with no key history: the usage server |
| The identity | Derived from the head's `publisherId` and `publicationId` and epoch 0 of the verified key history | Taken as given |
| The key | Must be active in the last epoch of the verified key history (INVALID_AUTHORITY otherwise) | Any ES256 P-256 key the caller hands in |
| The credential id | The proof's must equal the key descriptor's | Not received |
| Close | `verifyCloseProof(commitment, proof, keys, profile)` | `verifyCloseClaim(commitment, proof, publicKey, profile)` |

**The partial check, in order.**

1. The claim is parsed: exactly the members of MP2-211 with the Head's bounds (SCHEMA_INVALID). A member named `publisherId` or `publicationId` is refused.
2. The proof is parsed: exactly `nonce`, `clientDataJSON`, `authenticatorData`, `signature`, with WebAuthnProof2's bounds (SCHEMA_INVALID). A `credentialId` is refused.
3. `commitmentHash` is computed from the claim (MP2-211), and `keyId` from the public key (`manifest:key:1`).
4. The proof is rebuilt as `{ profile: webauthn-es256-v1, purpose: publication-head, commitmentHash, keyId, nonce, clientDataJSON, authenticatorData, signature }` and checked by the one proof check: byte lengths, the key (ES256, P-256, 32-byte coordinates, importable; INVALID_AUTHORITY), the challenge, the client data's type, origin and `crossOrigin`, the relying party hash and the flags, then the signature.

A claim that differs from what was signed in any member gives another commitment, so another challenge: INVALID_PROOF. So does another key, because the key id is in the challenge. A changed signature is INVALID_SIGNATURE.

**What passing the partial check proves.** The holder of this public key answered, at Studio's origin with user verification, a `publication-head` challenge for a head whose identifiers hash to `identity` and whose other members are the claim's.

**What it does not prove.** That the key is or ever was active in any publisher's key history. That `identity` is the digest of a real publication. That `root` is the root of any tree, or `size` its length. Anyone can make a key and sign a claim that passes (30.6, "Keys are free"). The full check is the only one that ties a head to a publisher.

**Wire.** The partial form is `{ claim, proof, publicKey }` for a head and `{ commitment, proof, publicKey }` for a close. `publicKey` is `{ alg: "ES256", crv: "P-256", x, y }`. `protocol-v2.schema.json` defines `HeadClaim` and `ClaimProof`. How section 30 names these in its request is section 30's to say.

### 31.6 What the holder of an identity learns

A party given `identity`, the open members, the proof and the public key:

- **Cannot compute** the publicationId, the publisherId or epoch 0's hash from the identity. It is a SHA-256 digest of three 256-bit digests.
- **Cannot guess** them. A publicationId is the digest of the publisher's id and a random 32-byte seed. Knowing the publisher does not list its publications.
- **Can tell** that two reports are about one publication: the identity is the same for every head and for the close. That is what counting needs.
- **Cannot tell** from identities that two publications have one publisher. The identities are unrelated.
- **Can match, given a link.** Whoever holds any link, value or backup of the publication holds the three inputs and can compute its identity. So a party that holds both a report and a link can tell that they belong together. The same holds for `root` and `publicationHash`, which are in the link as they are in the claim. No commitment that a link's reader can verify can avoid this.
- **Learns from the open members** the size, the revision, the signing time (`createdAt`), whether the settings changed between two heads (`publicationHash`), and whether the set of deleted entries changed (`deleted`).

**The public key is not hidden, and it names the publisher's founding key.** Verifying a signature needs the public key, and an ECDSA signature gives the key back to anyone who tries the two candidates against the challenge. A publisherId is `H("manifest:publisher:1", founding public key)`. So a party that receives a proof by the **founding** key can compute the publisherId. For a publisher with one passkey that is every proof. A proof by a key added later gives its key id only, which is in the publisher's key history and in every link signed after it was added. This section therefore withholds the **publication** id from a partial verifier, and withholds the publisher id only as a received value. Section 30 keeps the key as a keyed hash for this reason (30.3).

### 31.7 As built

- `packages/protocol/src/v2/types.ts`: `publicationIdentity`, `HeadClaim`, `headClaim`, `claimCommitment`, `headCommitment(epochZero, head)` (it took the head's hash before), `closeCommitment(chain, publicationId)`.
- `packages/protocol/src/v2/link.ts`: `verifyHeadProof` and `verifyCloseProof` (the second now takes the commitment), `verifyHeadClaim`, `verifyCloseClaim`, `parseHeadClaim`, `parseClaimProof`.
- `packages/protocol/src/webauthn.ts`, `authority.ts`, `records.ts`: `verifyKeyProof`, `requireKeyProof`, `isValidPublicKey`. Version 1's `verifyProof` keeps its checks and their order; the specification's conformance corpus passes unchanged.
- `packages/protocol/src/v2/value.ts`, `frame.ts`: the value's head and close proofs and the pack's derived commitment.
- `packages/core`: every close is made and checked over `closeCommitment`; the software signer and the CLI review check the commitment against the head they hold, and that head against the bound head hash.
- The model (`v2.ts`, `vectors.ts`) computes the commitment its own way. `vectors/claim.json` is new: 17 head claims and 6 closes, valid and refused, each verdict reached by the model and by the package. Every other vector file with a proof was written again.

### 31.8 Open

For independent review (none has run; the author cannot certify this): MP2-210 to MP2-212 against the code; that the full check still refuses a change to any member of the head; 31.4; the split of the proof check in `webauthn.ts`; that no path accepts a close over a bare publicationId.

For section 30: the endpoint still takes the whole head until it is switched to the partial form.

## 32. A passkey vouches for the stored value (2026-11-24, design before the build)

**Status: design, not built, amended after design review 32.** Nothing in `packages` or `apps` changed. Sections 27 and 29 describe the product as it runs until the units of 32.13 land. The tests of 32.12 are committed and say what done is. `factory/reviews/design-review-32-2026-11-24.md` attacked the first version of this section before any code was written, and its verdict was "build with named changes". This version makes those changes; 32.17 lists each finding with its answer. F1 was the owner's to accept, and the owner accepted it. Design review 32b then found N1 to N9, and **32.18 answers them, records the owner's ruling and restates the prompts. Where 32.18 disagrees with 32.1 to 32.17, 32.18 holds**; its last table names each statement it replaces.

The owner, on fix review 4's R4-2: "Okay? Use the session key or something this is solvable". The mechanism was delegated. This section settles every choice `factory/research/session-key.md` left open.

**The party it defeats.** Someone who can write a passkey's stored value and cannot use the passkey: the provider, or whoever controls the provider account without the device (29.1). Four reviews found one class of high finding from that party (M3, F1 to F3, R3-1 and R3-2, R4-1 and R4-2). Each fix showed the person what was unsigned. R4-2 and `tests/e2e/planted-alone.ts` showed that showing cannot work on a second device, because an honest newest head and a planted one arrive the same way (29.15 A). The only way out is that a reader can tell who wrote the bytes.

**The idea.** A browser makes a signing key that never leaves it. A passkey read that the product already makes signs a challenge that names that key. The browser signs every value it writes with the key and puts the read's assertion in front. A reader takes a value only when the assertion verifies under a passkey of the publisher and the value's signature verifies under the key the assertion names. Otherwise it takes nothing.

**The party it does not defeat.** Script running as Studio. This design gives that party more than it has today, and 32.11 limit 3 says how much in plain words.

**Labels.** Every claim below is marked *proven* (by an argument given here, from stated assumptions), *measured* (run for this section, with its evidence class), *read* (from the code or a section) or *assumed*. Evidence classes: software keys in Bun; Chromium headless shell 1243 with its virtual authenticator and the synthetic large blob. None of it is a real passkey, provider, sync, Safari or phone.

### 32.1 Words

- **Session key.** An ECDSA P-256 key pair made in the browser with `extractable: false`.
- **Authorization.** A WebAuthn assertion by a passkey, made by a read of that passkey, whose challenge commits to a session key's public half and to a generation.
- **Generation.** 32 bytes that the key history gives (MP2-229). Every authorization commits to one. "Sign out other sessions" changes it.
- **Session.** What one passkey read leaves in a browser: the passkey that was read, the key and authorization that read made, the name of the value it found, and when. There is one per browser, and the next read replaces it (MP2-223).
- **Basis.** The part of the session a write is built on: the passkey, and the name of the value that passkey held at the read or was last given by this session (MP2-227).
- **Envelope.** The authorization and the session key's signature, in front of the value's stream.
- **Vouched value.** A value whose envelope a reader has verified (32.6). A value that is not vouched is **refused whole**.
- **Standing.** What a reader may do with one publication's head. *Proven*: the head's passkey proof is carried and counts (27.4). *Vouched*: no proof is carried, and a session a passkey authorized says the passkey signed this head. *Unsigned*: neither. Standing is per publication because a head covers a publication's entries, settings and deleted list together (31.3).

### 32.2 Two shapes, and one form

**The envelope.**

| | Shape A (chosen): one signature over the whole value | Shape B: a session proof on each head |
| --- | --- | --- |
| Where it sits | In front of the stream: `7, authorization, previous, signature, stream` | A fourth form of each publication's proof slot, with the authorizations listed once in the frame |
| What a provider can rearrange | Nothing. It can put back a whole value that was once written | Publications. An old authentic head of one beside a new head of another; which entries are carried; the frame, the closes and the content, which no session proof covers |
| Where the reader checks | One function, before the stream is inflated in the common case | In the merge, once per publication, after everything is parsed |
| Standing | Must travel in the body and be kept by every merge (32.4). This is state with a rule | By construction: a head has a proof, a session proof or nothing |
| Relaying another browser's head | The relay vouches, and the list of keys behind the vouch grows (32.4) | The original session proof travels verbatim |
| Bytes | 490, flat (measured, 32.6) | About as much for each browser whose newest head is carried |
| A writer's key is retired | The whole value stops counting. With MP2-227 a passkey's value is always written under that passkey's own authorization, so this happens only to the retired passkey's own copy | Only that writer's heads stop counting |

Shape A is chosen. The class of finding came from a provider rearranging an unsigned value, and shape A leaves nothing to rearrange. It has one check with one owner (`openValue`), and no caller of the merge needs to know about sessions. Its cost is the standing rule, which 32.4 states as a rule about one member with a test in each direction. Shape B's finer failure matters only to a writer with several passkeys, and it leaves M7 and M8 their value-shaped forms.

**The authorization has one form: a passkey read.** The first version carried a second form, in which the first head ceremony of a new passkey authorized the session through its nonce. It kept the first visit at 2 prompts. Design review 32 (F6) showed what it cost: the first publish wrote nothing to the passkey, a second device found the passkey empty, an entry published once from a browser that then lost its storage was on no passkey, and four special states existed only for it. On the owner's phone Safari evicts script-writable storage after seven days without a visit (read, webkit.org/blog/10218; not measured here), so that last case was ordinary. The coordinator ruled: one form. The head form is deleted from the format, so no reader ever has a rule for it. A new passkey's first visit is 3 prompts, once (32.5).

### 32.3 The format

**MP2-220. The value, format 7.**

```
value          = 0x07 || len || authorization || previous || signature || stream
len            = the authorization's length, 2 bytes, big-endian, 1 to 2,048
previous       = the name of the value this one was built on, 32 bytes; 32 zero bytes when the passkey held none (32.16)
authorization  = canonical CBOR [1, keyId, generation, sessionKey, clientDataJSON, authenticatorData, assertionSignature]
signature      = ECDSA P-256 with SHA-256 by sessionKey, r || s, 64 bytes, with s at most half the group order, over
                   UTF-8("manifest:value:7") || 0x00 || len || authorization || previous || stream
stream         = DEFLATE(dictionary 1, CBOR body), as format 6 wrote it after its format byte
body           = [frame, publications, closed, content], with one member added to each publication (32.4)

a value's name = SHA-256(0x01 || the value without its 64 signature bytes), when the bytes have this layout
                 SHA-256(0x00 || the bytes), for any other bytes; 32 zero bytes for no bytes
```

- `keyId` is the 32-byte key id of the passkey that made the assertion. `generation` is 32 bytes (MP2-229). `sessionKey` is the public half as `x || y`, 64 bytes.
- The authorization's first member is 1. Any other first member, or any other count of members, is `envelope-malformed`. There is no second form to check for.
- The length prefix makes the signed bytes one unambiguous string. The tag differs from every other tag in the product before the first NUL.
- There is one format. First byte 6 is not a value of ours, and no code that reads a bare stream is exported (rule 1, 32.7). An old tab of the format 6 build answers a first byte of 7 with "A newer Studio wrote to this passkey. Reload." (read, 29.9). For this build the newer-format range is 8 to 31.
- The link stays format 4. The head and close preimages, the reader package, the link vectors and `/usage` do not change (32.8).

**One value has one name and one signature** (design review 32, F7; both halves kept).

- *The fault.* For an ECDSA signature `(r, s)`, `(r, n − s)` verifies over the same bytes and needs no key to make. The first version named a value by the digest of all its bytes. So a provider could make a second authentic copy of any value under another name, and the chain of 32.16 then reported another device's write where there was none, or hid a value put back (measured on the first model, review E1).
- *The name leaves the signature out.* A value's name covers the authorization, `previous` and the stream, which are exactly the bytes the session key signed. The two signatures over one value name one value. This is the half that protects the chain, and it holds whatever a signature scheme allows (measured on the model, M12).
- *The signature is written with a low `s`, and a reader refuses a high one* as `session-signature`. WebCrypto returns either half, so the writer normalizes. This is the half that keeps the bytes unique: `capacity.ts` recognises this browser's own write when it is read back by its length and a hash of all its bytes (read, MP2-193 rule 2), and a flipped copy would not match. With a low `s` the flipped copy is not a value at all.
- *Neither makes the other pointless.* Without the name rule, safety would rest on every reader refusing a high `s` for ever. Without the low `s` rule, a provider could still make this browser fail to recognise its own write. A refused flipped copy is a blocked write (32.11, limit 2), and its name is the honest value's, so the chain says "nothing was written" (M12).
- The assertion's own DER signature is malleable too. It sits inside the authorization, which the session signature covers, so a third party cannot change it.

**MP2-221. What an authorization's challenge commits to.**

```
challenge = SHA-256(UTF-8("manifest:value-session:1") || 0x00 || canonical JSON { "generation": base64url, "sessionKey": base64url })
```

- The challenge names no key id and no publisher, because a sign-in is a discoverable read and does not know either when the challenge is made (read, `passkey.ts` `armRead`, `gate.ts` `signIn`). The authorization names its key, and it is verified under that key only.
- A read made by a browser that holds the publisher commits to the generation of the key history it holds. A sign-in that holds no publisher commits to the first generation, 32 zero bytes, which is the generation of every key history until its owner signs sessions out (MP2-229).
- The challenge carries no time. A value sits on a passkey for as long as nobody writes, so a reader cannot expire an authorization by a clock, and a field nothing enforces is a field to lie in. The generation is not a clock: the key history enforces it.

**Types and signatures** (the sketch the build is held to; `packages/protocol/test/v2/session-model.ts` is a running model of the first block).

```ts
// packages/protocol/src/v2/session.ts (new)
type Authorization = { keyId: Digest; generation: Bytes; sessionKey: Bytes; clientDataJSON: Bytes; authenticatorData: Bytes; signature: Bytes };
FIRST_GENERATION: Bytes                                                  // 32 zero bytes
sessionGeneration(authorityChain: AuthorityCertificate[]): Promise<Bytes>   // MP2-229
sessionChallenge(sessionKey: Bytes, generation: Bytes): Promise<Bytes>
encodeAuthorization(a: Authorization): Bytes
valueSigningInput(authorization: Bytes, previous: Bytes, stream: Bytes): Bytes   // what the session key signs
sealValue(authorization: Bytes, previous: Bytes, signature: Bytes, stream: Bytes): Bytes   // writes s low
valueDigest(value: Bytes | null): Promise<Bytes>                         // a value's name; total, so a refused read has one

// packages/protocol/src/v2/value.ts
VALUE_FORMAT = 7
type ValuePublication = { ...as format 6; vouchers: number[] | null }    // 32.4
packValue(state, capacity): Promise<PackedValue>                         // `bytes` is the stream; `capacity` is what the envelope leaves
encodeValueBody(value: Value): Promise<Bytes>                            // the stream of exactly this value
type VouchedValue = Value & { readonly authorizedBy: Digest; readonly generation: Bytes }   // only openValue makes one
type ValueRefusal = 'value-format' | 'envelope-malformed' | 'session-signature' | 'authorization-challenge' | 'authorization-client-data'
                  | 'key-history' | 'authorization-key' | 'authorization-signature' | 'authorization-generation' | 'body-malformed'
type Held = { publisher: PublisherRecord; authorityChain: AuthorityCertificate[] }
openValue(bytes: Uint8Array, context: { profile: VerifierProfile; held: Held | null })
  : Promise<{ ok: true; value: VouchedValue; authorizedBy: Digest; previous: Bytes; history: 'same' | 'older' | 'longer' } | { ok: false; refusal: ValueRefusal; histories?: both key lists }>
type BackupInput = { readonly publications: ...; readonly closed: ...; readonly content: ... }   // unsigned input for the restore; never a VouchedValue
openAsBackup(bytes: Uint8Array, context: { profile: VerifierProfile; held: Held })               // MP2-231
  : Promise<{ ok: true; input: BackupInput; writtenBy: Digest } | { ok: false; refusal: ValueRefusal | 'in-good-standing' }>
// unpackValue and encodeValue are removed. Nothing else decodes a body.

// packages/core/src/deps.ts: the host's session, the one new port. It has no setter.
type SessionPort = {
  basis(): { credentialId: string; digest: Uint8Array } | null;          // 32.16. null: read the passkey first
  authorization(): Uint8Array;                                           // the basis's passkey authorized it; asked only when basis() is not null
  sign(input: Uint8Array): Promise<Uint8Array>;                          // by the non-extractable key, s low
};
```

`VouchedValue` is the only type the merge takes, so the compiler holds the rule that nothing reads a value except through `openValue`. `BackupInput` is the only other thing that comes out of a value's bytes, and only the restore takes it. `tests/unit/vouched-scan.test.ts` holds that nothing outside the protocol package inflates or decodes CBOR except the backup file's own reader, and pins the value module's exports by name.

### 32.4 Standing travels in the value (rule 2)

**MP2-222.** Each publication in the body gains a seventh member, `vouchers`:

`[[revision, size, createdAtMs], record, [last, oddLeaf, peaks], proof, editions, deleted, vouchers]`

- `vouchers` is null, or a strictly ascending list of one or more indices into the active keys of the frame's last epoch.
- Null beside a head proof: the head is **proven**. A list beside a head proof is not a value the packer writes, and the reader refuses it (`body-malformed`).
- A list beside a base or beside no proof: the head is **vouched**, and the list names every passkey whose session stood behind that statement on its way here.
- Null beside a base or beside no proof: the head is **unsigned**. A base still proves the entries up to its size (29.3 item 3).

**What a writer writes.** For each log it holds:

| The head as this browser holds it | `proof` slot | `vouchers` |
| --- | --- | --- |
| Its proof is held and counts | the proof | null |
| This ceremony is about to sign it | null, or the base | the signing key. It is the session's passkey: a ceremony that writes is a `get()` on the passkey the session read (MP2-227) |
| Taken vouched from a vouched value, with every key in its list still active here and the generation it was taken under still the one this browser holds | null, or the base | that list |
| Anything else: restored from a file, opened as a backup (MP2-231), adopted from a link whose key is retired here, republished after a lost fork, a head whose proof or list stopped counting | null, or the base | null |

The packer copies the list the log holds and has no other source for one. No operation, parameter or screen sets it.

**What a reader stores.** For a vouched head taken from a vouched value, the log keeps `vouched: { keys, generation }`: the key ids of `vouchers` with the key id that authorized the value's envelope, and the generation of that envelope. The reader adds the envelope's key itself. A writer cannot leave its own key out.

**When it counts.** A head held with `vouched` is vouched while every key in the list is active in the last epoch of the key history this browser holds, and that history's generation is the one recorded. It is judged at each use, as `activeProof` judges a proof (27.15 item 18). So reading a retirement, or a record that signs sessions out, lowers it with no separate step.

**Why a list and not a bit** (proven, under the assumption that sessions of active keys are honest until their key is retired or their generation is passed). Take two passkeys, P1 and P2. A session authorized by P2 writes a head and claims P1 signed it. With a bit, or with only the claimed signer, the head stays vouched after P2 is retired, and retirement withdraws trust from a passkey (27.11, 29.15 B flow 7). With the list, every browser that took the head from P2's value holds P2 in the list. An honest browser that relays it writes the list it holds, and the next reader adds the relay's key. So P2 is in every copy of the list, and the head becomes unsigned in each browser when it reads P2's retirement.

**Why the generation is kept with the list.** "Sign out other sessions" exists for the case where a session key may be in the wrong hands (32.11, limit 3). A head that such a key vouched for, and that a device took before the sign-out, must not stay signed state there. Nothing tells an honest vouch from that one, so every head held only on a session's word under an older generation becomes unsigned when the device reads the record, and is shown before it is signed (29.3). Heads with a counting proof are not touched, and the value the signing browser saves after the record carries every proof it holds, so a device that reads that value takes those heads proven. What is left lowered on an honest device is a head it held vouched whose proof no value has brought it since: usually the newest head of a publication last written by a third device. Each is shown once before it is signed. That is what the person asked for when they signed sessions out.

**No laundering** (proven by cases; each case names its test in 32.12).

1. *A write never raises standing.* The writer's table above has one row that produces a list from nothing: the head its own ceremony signs. Every other row copies. A head that entered this browser unsigned leaves it unsigned.
2. *A merge never raises standing without new evidence.* When the same head arrives again, the log keeps the better of the two standings, and each comes from its own evidence: a proof that verifies, or a vouched value whose envelope verified. Unsigned input from a file, a link or a fork carries neither.
3. *A provider cannot edit the member.* It is inside the stream, and the stream is under the session signature.
4. *Signing over unsigned input still needs the showing.* `gateUnsigned`, `covers` and the door of 29.3 item 9 are untouched. A head a passkey signs after the showing is proven, and that is the one way unsigned input becomes signed.
5. *A head this browser rebuilt is unsigned.* When this browser's head loses a fork, it republishes its entries on top of the winner (`merge.ts`, `take({ ...p, head: republished.head, …, authorization: … ? null : p.authorization })`). The winner's row is spread into the new one. If the build adds `vouched` to that row beside `authorization`, the spread carries the winner's vouch onto a head no passkey signed. That is the one concrete laundering hazard design review 32 found in the code as it stands. The rule the build is held to: `vouched` is dropped whenever a log's head changes other than by taking a vouched head whole. T8 covers a winner that travelled with its proof. T17 covers a winner that arrived vouched, which is the case the spread would launder.

**What vouched lets a second device do without showing.** A vouched head is signed state under MP2-198 for everything except making a link:

- It is listed with no mark. `unsignedOf` answers null for it, so no prepare lists it, no "Also signs" line names it, and `unsignedHere` (29.3 item 10) is false, so Publish does not ask "Not chosen".
- Its settings are followed, and `carries` (MP2-197) is asked of it as of any head.
- The deleted entries it names are dropped here when the value arrives, with the cause `signed-deletion`, and the next head signed here names them again.
- It is ordered and forked as a proven head is: later record, then higher revision, then lower head hash for one tree; higher revision, then lower hash in a fork (27.16, 27.15 item 21). MP2-215's "proven" reads "proven or vouched". It is bounded by `REVISION_MAX` alone (MP2-214).
- A publish after it signs a head over it with nothing shown. The share prompt of MP2-192 signs the same tree at revision + 1 with nothing shown.

**What still requires showing.** Everything unsigned, by the rules of 29.3 as they stand: a restored file's unsigned log and settings, a value opened as a backup, a head whose signing key or whose vouching keys are retired here, a head vouched under a generation since passed, entries republished after a lost fork, a link adopted from a retired key. And a vouched head is never a head proof: `link.export` needs the proof or the base (read, `share.ts`), so MP2-192's one prompt stays.

**One cost.** The log keeps one `proven` head (MP2-199) and the standing of its current head. When an unsigned head replaces a vouched one (a lost fork republished on top of a vouched winner), coverage falls back to `proven`, so more entries are shown as unsigned than a finer record would show. It errs toward showing.

### 32.5 The session, the generation and the first visit (rules 3, 4 and 5)

**MP2-223. The session.**

```ts
// apps/web/src/studio/session.ts (new). One record per browser, in the database that holds Studio's own data.
type Session = {
  credentialId: string;        // the passkey that was read
  keyId: Digest;
  generation: Bytes;           // what the read's challenge committed to
  key: CryptoKeyPair;          // non-extractable, made for that read
  authorization: Bytes;        // that read's assertion, encoded
  digest: Bytes;               // the name of the value the read found, or of the value this session last wrote
  readAt: number;              // the read. No write moves it
  activeAt: number;            // the last moment the page was visible and took input
};
```

- **One read makes it, and nothing else does.** A key pair is made for every read that Studio arms: sign-in, unlock, "Refresh", the settings "Save" read, the read in front of a write to a passkey this session did not read, and the read in front of "Remove from this browser" and "Delete account". It is made before the button is enabled, as every challenge is (24.12 item 4). When the read returns, and its own assertion verifies under an active key of the key history this browser then holds, the session is replaced whole: the passkey, the key, the authorization, the name of the bytes that came back and the time. A cancelled read leaves the session as it was.
- **It is set whatever the read found.** The bytes may be empty, refused or unreadable. They still have a name (32.3), and the session still holds it. So "Replace" can write after a refusal without a second read, and no refusal can loop (design review 32, F4).
- **The session is the browser's, not the tab's.** Every tab reads the one record before it arms a write, and a tab holds no copy that outlives the record. A second tab that unlocks with another passkey replaces the session for both tabs, and both then write that passkey on a basis read from it.
- **It writes one passkey.** A session writes only the passkey it read, under the authorization that passkey made. So every passkey's stored value is vouched by that passkey itself (MP2-227).
- **When it ends.** A newer read replaces it. Lock, "Remove from this browser" and "Delete account" delete the record and its key. So does the first activity after the read stopped counting (32.16), a write whose result leaves this browser unsure what the passkey holds (32.16), and reading a key history in which its passkey is retired or its generation is passed. A session that has ended is not kept for anything.
- **The stored key is used only behind the gate.** Studio's code loads the record only in a tab whose unlock flag is set, and only to arm a write that the person then taps. The bridge has no operation that reaches it. 32.11 limit 3 says what this stops and what it does not.

**What storage is for.** The design works with a key per read. Storage has one job: a reload, or a tab the phone discarded and loaded again, finds the session and asks nothing.

- On the owner's iPhone (Safari 27.3) a non-extractable ECDSA P-256 key pair kept in IndexedDB was found on five later loads over 44 seconds with the same fingerprint, signed and verified, and `exportKey` on the private key was refused; `navigator.storage.persist()` answered false, so that storage can be evicted (measured, real device, `factory/experiments/publication-keys/results.md`, last section). Not measured: a full quit of Safari, a day, a week, a private window, the Mac browsers. On Chromium 153 and Playwright WebKit 26.0 the key survived a reload and a second tab (measured by the study, not rerun here).
- **When the stored session is gone** (evicted, cleared, a private window, a browser that will not store it), nothing is unsafe and nothing is lost. The next write tap shows "Refresh", which is one read and makes a new session. No value, entry or signature depends on a key surviving, because a value written under a key that is gone still verifies: a reader needs the key's public half, which is in the envelope.
- **The gate does not depend on the session.** The unlock flag is a `sessionStorage` item that survives a reload (read, `gate.ts`), as today. A tab with the flag and no session reads, lists and drafts, and its next write asks for the read. The first version locked such a tab; that cost a prompt to people who were not writing, and the write rule already asks for the read where it matters.
- The session shares the fate of Studio's data. If a browser evicts script-writable storage, the publisher is gone from that browser too, and the sign-in that brings it back is a read.

**MP2-229. The generation, and "Sign out other sessions"** (design review 32, F1).

Without this, the only way to end an authorization was to retire its passkey, and a writer with one passkey must add another first. The design lacked a revocation that needs no second passkey.

```
generation(key history) = 32 zero bytes, when no record after epoch 0 leaves the active keys unchanged
                        = SHA-256(UTF-8("manifest:session-generation:1") || 0x00 || canonical JSON { "authorityHash", "nonce" })
                          of the last record that leaves the active keys unchanged: its hash, and the nonce of its one approval
```

- **The record.** A key-history record whose active keys are the same as the record before it, approved by one active passkey, as any transition is. The verifier every reader has accepts it today with no change (measured on product code, software keys: M9 runs `verifyAuthorityChain`, and M9b verifies a link under such a history with the protocol's link verifier, as JSON and as the packed file). The reader package's own page and the link vectors were not run with one; unit 1 adds the vector. The writer does not: `beginAuthorityTransition` refuses a transition that adds and retires nothing (read, `transition.ts`), so unit 1 adds the one function that makes this record. Nothing else in the key history, the link or the reader package moves.
- **Why the nonce.** The generation must not be guessable before the record exists, or script running as Studio could have a passkey authorize its key for the next generation in advance. The approval's nonce is 32 random bytes drawn by the signing browser.
- **The rule.** A reader takes a value only when its authorization commits to the generation of the key history the reader ends up holding (32.6, step 7). A session whose generation is passed may not write.
- **The act.** "Sign out other sessions" in the Passkeys dialog. Three prompts, each with its tap:
  1. `get/1`, purpose `authority`: the passkey signs the record. It writes nothing, because a value cannot hold an approval made in its own call (27.11). This browser now holds the new generation, and its own session ends with every other.
  2. `get+read/1`: the read, whose challenge commits to the new generation. It makes this browser's new session. The passkey still holds the value from before the record. When that is, byte for byte, the value this browser last saw and took, it is not judged again (MP2-228, first row), so this read refuses nothing. When another device wrote in between, that value is `signed-out` like any other, with the two offers of MP2-231.
  3. `get+write/1`: "Save" writes the value with the new key history, under the new authorization.
  If the person stops after the first, nothing is lost and nothing is half done: this browser holds a key history the passkey lacks, home shows "Save", and its two prompts are the read and the write above.
- **What each device then has.**

| Device | What it sees | How it recovers |
| --- | --- | --- |
| The one that signed out | Nothing, after its three prompts | Nothing to do |
| An honest device that reads the passkey after the new value arrived | The read takes the longer key history. Its own session was authorized under the old generation, by this very read or an earlier one, so it ends. A head it held only as vouched, and whose proof this value does not carry, is marked "Not signed here" and is shown before it is signed (32.4). Proven heads, entries and drafts are untouched | **One read**: its next write shows "Refresh". That read commits to the new generation |
| An honest device that writes before it has read the new value | Its write is under the old generation and carries the old key history. A device that holds the record refuses that value as `signed-out`: "This passkey's copy was saved by a session you signed out." with "Open this copy as a backup" and "Replace" (MP2-231) | The writing device loses nothing: its entries are in its browser. Its next read brings the record, and its "Save" after one "Refresh" puts them on the passkey |
| A browser that signs in for the first time | Its sign-in read committed to the first generation, because it knew no publisher. The value opens, everything is listed, and it has no session | **One read** before its first write. This is the one place a new browser pays for the lever, and only for a publisher who has pulled it |
| A browser that has never seen the publisher, served the old key history by a party that can write the value | It takes the old value under the old key history. It has no anchor (32.11, limit 5) | Nothing here reaches it |

- **What it spends.** A key history holds at most 32 transitions (read, `limits.ts`), and each sign-out is one, as each added or retired passkey is. Every link carries the whole key history, so each sign-out adds one record and one approval to every link made after it. The size is assumed to be that of a retirement's record and is not measured.
- **What it does not reach** is listed in 32.11, limit 3.

**How long an authorization counts.** For as long as its passkey is active in the last epoch of the key history the reader holds, and that history's generation is the one it committed to. No clock is consulted.

| Act | What it does to authorizations |
| --- | --- |
| Lock | The session's record and key are deleted, for every tab of this browser. Nothing is revoked: a value this session wrote stays vouched for every reader |
| "Remove from this browser", Delete account | The record and key are deleted with the databases. Nothing is revoked (Delete account signs no key history record, 30.5) |
| "Use the passkey's" (29.5) | It is "Remove from this browser" and a sign-in. The sign-in's read makes a new session |
| "Sign out other sessions" | Every authorization made before it stops counting in each browser once it reads the record, and every `vouched` list taken under the old generation stops counting with it |
| Retiring a passkey | Every authorization that passkey made stops counting in each browser once it reads the retirement, and every `vouched` list that names it stops counting with it |
| The session's own passkey is retired on another device | The session ends when this browser reads the retirement. The gate asks for an unlock with a passkey that is still active, as it does today for a retired passkey |

**Rotating a passkey** (design review 32, F4: add a new passkey, then retire the old one).

The first version wrote the new passkey's value from the session the old passkey authorized. Retiring the old passkey then left the new passkey's value refused, and the only offer was "Replace" under a line meant for a hostile key (measured on the first model, review E6). MP2-227 removes the cause: a write to a passkey follows a read of that passkey, so the new passkey's value is vouched by the new passkey from its first save (measured on the model, M8b).

| Step | Calls | Count |
| --- | --- | --- |
| Add a passkey | `create/0`; `get/1` on the new one (its key-accept); `get/1` on the one in use (the approval); `get+read/1` on the new one, which finds nothing and makes the session; `get+write/1` on the new one, "Save to new passkey" | **5**, where 27.11 has 4. The read is the added one. The session is now the new passkey's |
| Retire the old one, from that session | `get+write/1` on the new passkey: its approval, which writes the new passkey's value as it stood | **1**, as today, while that session's read counts; "Refresh" first when it does not |
| Retire the old one, from a session the old passkey made | `get+read/1` on a passkey that stays, then the approval above. The Passkeys dialog asks for the read first and says why: "Unlock with a passkey you are keeping." | **2**, the count 32.8 gave |
| The retirement reaches the passkey | The next write, or "Save" | 1 or 0 more, as today (27.11) |

- No step ends on a refusal, and no line about a removed passkey is shown for the writer's own rotation, because the retiring session is never the retired passkey's.
- Heads the retired passkey signed or vouched for become unsigned and are signed again at first use, as 27.11 already has it.

**MP2-231. A value written under a passkey since retired, or a session since signed out.**

- **When it can happen.** With MP2-227 an honest browser never leaves one passkey's value vouched by another passkey. So `retired-writer` is reached only by bytes moved from one passkey to another by a party that can write, or by a build that broke the rule. `signed-out` is reached honestly: a device that had not read the record wrote (the table above).
- **What the reader does.** A browser that holds the retirement, or the record, refuses the value (`authorization-key` shown as `retired-writer`, `authorization-generation` shown as `signed-out`). Nothing in it is listed or signable. The copy is `ahead`.
- **What the screen offers, in this order.** The line names the cause: "This passkey's copy was last saved with a passkey you removed." or "This passkey's copy was saved by a session you signed out." Then:
  1. **"Open this copy as a backup".** `openAsBackup` checks everything `openValue` checks, except that the writer's passkey may be retired and its generation may be an earlier one of this key history. The session signature, the assertion and the body must all verify, so bytes that nobody of this publisher ever vouched for open as nothing. What comes out is `BackupInput`, and `value.openAsBackup` hands it to the restore of 29.8: every head in it is unsigned unless its own proof counts, everything is shown before a prompt signs it, and the copy is left `stale`. It is the person's explicit choice, exactly as choosing a file is.
  2. **"Replace"**, which writes what this browser holds over the passkey's copy (29.9). The read that was refused set the basis, so it is one prompt.
- **"Replace" is withheld from a browser that holds no publication** (design review 32, F9), for every refusal. Such a browser has nothing to put in the value's place, and "Replace" would write an empty value over the passkey. It is told "Open Studio on a device that has your publications." `value.overwrite` refuses it with `nothing-held`, so the rule holds for every caller.
- A browser that has never seen the publisher cannot know of the retirement or the record, and takes the value under its own key history (32.11, limit 5).

**MP2-224. Who may authorize, and what a public assertion can do** (rule 3).

*Claim.* No assertion obtainable from a link, a backup, a usage report or a value authorizes a session key whose private half its holder controls. *Proven*, assuming SHA-256 is preimage and collision resistant, ECDSA P-256 is unforgeable, and the browser's client data states the true origin. **The claim is about parties outside Studio's origin. It is false of script running as Studio** (32.11, limit 3).

1. An authorization is accepted only when its challenge is rebuilt from the `sessionKey` and the `generation` it names (32.6 step 4). So an assertion authorizes exactly the session keys its challenge commits to.
2. The challenge is a digest under the tag `manifest:value-session:1`. Every other challenge the product has a passkey sign is listed below. Each is either a digest under `manifest:webauthn:1`, which differs before the first NUL, or 32 bytes fixed before any session key exists. A match needs a SHA-256 collision.
3. *A head proof, a close, an account deletion, an authority approval, a key acceptance.* Each is a `manifest:webauthn:1` challenge. None is an authorization, and there is no form of authorization built on one (measured on the model, M5).
4. *A party that can also write the value* holds the whole authorization. It still cannot sign bytes under the session key. It can put back any value that session once signed. That is rollback (32.11, limit 1), and nothing more.

**Every `get()` made under Studio's relying party** (read; `tests/unit/vouched-scan.test.ts` holds that the browser's credential container is reached only in `passkey.ts`, `credentials.ts` and the probe page, and that `get()` is called only in the first and the last). The relying party id is the Studio hostname, so the reader's origin cannot ask for it at all, and the origin check of step 4 is a second line (measured on the model with an assertion made at the reader's origin).

| Call | Challenge | After this change |
| --- | --- | --- |
| A head ceremony: publish, "Sign", an entry's delete, a share's first tap, a "Save" that signs | `manifest:webauthn:1`, purpose `publication-head`, random nonce | Unchanged |
| A close | `manifest:webauthn:1`, purpose `publication-close` | Unchanged |
| Delete account (30.1) | `manifest:webauthn:1`, purpose `publication-close`, over a key id | Unchanged |
| Adding or retiring a passkey, recovery at the gate (`armProof`), and now "Sign out other sessions" | `manifest:webauthn:1`, purposes `authority` and `key-accept` | Unchanged. The new act is one more `authority` approval |
| A save that only writes | 32 random bytes, and nothing it returns is kept | Unchanged |
| A read: sign-in, unlock, Refresh, the settings "Save", and the reads this section adds | 32 random bytes | **The session challenge.** The recovery sign-in verifies the same assertion against the challenge it was made with (read, `readDiscoveryAssertion`), so it is unchanged |
| The probe page | The digest of a fixed string, or 32 random bytes | Unchanged. Neither is made from a session key |
| `/usage` (30.2) | Verifies `publication-head` and `publication-close` challenges only | Unchanged. A session assertion can never verify there |

**What an API caller cannot reach.**

- No operation takes a session key, a generation, an authorization, a basis or a challenge. `tests/unit/vouched-scan.test.ts` pins the whole member list of every operation that answers with a ceremony, and of `value.merge`, so a new member under any name fails until it is reviewed.
- `value.merge` does not set the basis. It is offered to a page's script over the bridge with no tap (read, `ops/v2/index.ts`, the `local` meta). A script that kept old bytes and merged them has not read the passkey (W1).
- **The bridge never hands out a sealed value.** After this change a ceremony's `write` is a vouched value made before any tap. The bridge answers every ceremony with `write: null` (read, `bridge.ts` `handOut`), and the scan test runs every operation that can answer with a ceremony through the bridge and finds no value in the answer.
- The command-line tool has no stored value and never seals or opens one (read, `packages/cli/src`).

**MP2-225. The first visit** (rule 4; design review 32, F6).

| | |
| --- | --- |
| Prompts, first visit through the first entry | **3**, once: `create/0`, `get+read/1`, `get+write/1` |
| When the read is made | At the first write tap, and not at the gate. The passkey was made in this tab, so the tab is unlocked. Publish shows "Refresh" with the line "Studio reads your passkey before it saves to it." A read made any earlier could stop counting during a first draft and be asked twice |
| What the read finds | Nothing. The basis is "this passkey, nothing held" |
| What the first publish writes | A vouched value that holds the entry |
| Home afterwards | Nothing to do |
| A second device that signs in | 1 prompt. The entry is listed with no mark. Sharing it is 1 more (MP2-192) |
| The first browser loses its storage | The entry is on the passkey |

- A session with no authorization writes nothing, so no honest value is ever unvouched for being first, and no screen describes one.
- *Chromium's whole-request refusal* (27.6). A `get()` whose write is over 2,048 bytes is refused before any prompt and made again without the write (read, `passkey.ts` `sign`). Nothing unvouched is written, because nothing is written, and the basis does not change, because no write was asked (32.16). A read carries no write, so it is untouched.

### 32.6 What a reader verifies, in order (rule 6)

**MP2-226.** `openValue` is the one reader. Each step names its refusal. Nothing of a value is stored, listed or signable before step 8 passes, the key history included. One thing is shown from a refused value: when step 6 finds two key histories that diverged, both key lists go to the choice of 29.5, by the names this browser gave each passkey and the dates of the epochs. They come from a key history that verified from epoch 0. Nothing is stored from them. If the person then picks "Use the passkey's", this browser removes its data and signs in, and that sign-in judges the value as a browser with no anchor does (32.11, limit 5). So the holder of a retired passkey with write access can put that choice in front of the person, as it can today (29.5, "What remains"), and gets through it only what the person chooses.

| # | Check | Refusal |
| --- | --- | --- |
| 1 | At most 524,288 bytes. First byte 7 | `value-format`. Shown as `newer-format` for 8 to 31, as `older-format` for 6, else `unreadable` |
| 2 | The envelope splits within its bounds. The authorization is canonical CBOR of the one form, with the stated lengths | `envelope-malformed` |
| 3 | The session signature has a low `s` and verifies over the authorization, `previous` and the stream, under the `sessionKey` the authorization names. Nothing is inflated yet | `session-signature` |
| 4 | The challenge is rebuilt from the authorization (MP2-221) and equals the client data's. The client data has type `webauthn.get`, Studio's origin and `crossOrigin` false. The authenticator data has the relying party hash, user presence and user verification | `authorization-challenge`, else `authorization-client-data` |
| 5 | *When the reader holds a key history that names `keyId` active in its last epoch:* the assertion's signature verifies under that key | `authorization-signature` |
| 6 | The stream inflates within 8,388,608 bytes and the frame parses. The publisher is the one held. The value's key history verifies from epoch 0 and is the same as the one held, older, or longer by epochs that verify. A reader that holds no publisher takes the value's own | `body-malformed`; `key-history`, with both key lists, when the two histories diverged (29.5) |
| 7 | `keyId` is active in the last epoch of the longer of the two histories, and the assertion's signature verifies under it (when step 5 did not run). The authorization's generation is that history's generation | `authorization-key`; `authorization-signature`; `authorization-generation` |
| 8 | The body parses strictly, as format 6's does, with `vouchers` checked (32.4), and re-encodes to the same bytes | `body-malformed` |

- Steps 3 and 4 need no key, so garbage is refused on arithmetic. A browser that already holds the passkey's key (every browser but a new one, and one reading a key history longer than its own) finishes the passkey's part at step 5 before it inflates anything. The others inflate and parse the frame first, under the bounds every value meets today.
- **What it concludes.** These bytes were written by a browser session that a passkey of this publisher authorized, at Studio's origin with user verification, under the generation the reader ends up holding, and that passkey is active in the key history the reader ends up holding. It does not conclude that the value is the newest, that the passkey signed any head in it, that the session key never left its browser, or that the session's code was honest.
- **Core's part.** `value.merge` calls `openValue` and nothing else decodes. A refusal ends `refused` with the copy `ahead`, as an unreadable value does today (MP2-202), with `reason`:
  - `retired-writer` when step 7 fails for a key the held history once named;
  - `signed-out` when step 7 fails for a generation the held history once had;
  - `older-format` for a first byte of 6 (32.13, "The rollout");
  - `unvouched` for every other failure of steps 2 to 8, and today's reasons otherwise.
  A `longer` history is taken under 29.5's rule only now that the envelope has verified under it. A diverged one keeps today's choice (29.5), and nothing else of the value is read. The answer names the passkey that vouched (`vouchedBy`) and the `lineage` (32.16).
- **Studio's part.** `gate.ts` `signIn` calls `openValue` with `held: null` and then checks the sign-in's own assertion against the key history it returned, as today. `shownHistories` takes the passkey's key dates from the merge's answer instead of decoding the value a second time.

**Cost.**

| | With plain client data | With Chrome's extra member | Basis |
| --- | --- | --- | --- |
| Bytes the envelope adds to the stream | 490 (486 to 494 allowed for) | 598 to 599 | measured, software keys, `value-session.test.ts` M1b. The DER signature varies by a byte or two. Chrome adds the member `"other_keys_can_be_added_here"` to the client data in about one call in five, 109 bytes (read by the reviewer in Chromium's `client_data_json.cc`; design review 32, F8). The bound on the authorization is 2,048 |
| Of the 524,288 cap | 0.09% | 0.11% | computed |
| Of the first offer, 131,072 | 0.37% | 0.46% | computed |
| Of Chromium's 2,048-byte write | 24% | 29% | computed. 1,558 and 1,449 bytes are left for the stream |
| Sealing a value | 0.03 ms at 2 KB, 0.24 ms at 524,288 | the same | measured on the first layout: Bun on this Mac, software keys, median of 25. One SHA-256 pass and one signature. Not a phone. Naming a value costs one more SHA-256 pass at each read and each write |
| The envelope check, steps 1 to 5 | 0.15 ms at 2 KB, 0.36 ms at 524,288 | the same | measured the same way. One SHA-256 pass and two verifications |

The first layout measured 456 bytes. The generation adds 34. This layout carries the key as 64 bytes so no reader needs point decompression, the key id in place of an index so step 5 can run before the frame is read, the 32-byte name of the value before (32.16), the 32-byte generation, and no timestamp. The Worker and the reader package are untouched: neither reads a value.

**What a browser limited to 2,048-byte writes can carry** (design review 32, F8; measured, `value-session.test.ts` M1b: `packValue` on the fixtures' short entries, one key in the key history, software keys).

| The writer's state | Today, 2,047 for the stream | Format 7, 1,558 | Format 7 with Chrome's member, 1,449 |
| --- | --- | --- | --- |
| 1 publication of 10 entries | 10 whole | 10 whole | 10 whole |
| 2 publications of 10 | 20 whole | 12 by title, no text | 10 by title, no text |
| 3 publications of 10 | 15 by title | 3 by title | 2 by title |

- A second passkey's epoch takes a few hundred bytes more of the fixed part (assumed, not measured: the fixtures have one epoch). A sign-out record takes as much again.
- **So such a browser saves one small publication, and little else.** At about two publications it carries titles only, where today it carries every entry. That is too little to call a store.
- **What Studio does there.** Nothing new: capacity rule 6 (MP2-193) already says a browser whose offer is smaller than the value it last read does not write. It signs, its links work, its copy is `unsupported`, and the account menu says "This browser cannot save to your passkey. Keep a backup." After this change a 2,048-byte browser reaches that state at about a third of the size it does today. Where the passkey never held more (rule 7), it writes the newest that fits.
- **One number for the packer.** Which client data a read returns is known only after the read, and it differs from one read to the next. If the packer used what the envelope actually leaves, the same writer's value would fit after one unlock and not after the next, and the copy would move between `current` and `unsupported` for no reason the person can see. So at a 2,048-byte offer the packer always leaves 608 bytes for the envelope, and the stream gets 1,440. The 1,558 column above is what the envelope leaves, not what Studio offers there.
- Chromium's limit is measured on the virtual authenticator only (27.6). A real Chrome with a real provider is not measured, here or there.

### 32.7 The rules, each with its hold and its test

| # | Rule | How the design holds it | Test (32.12) | Claim |
| --- | --- | --- | --- | --- |
| 1 | **No fallback.** A value that is not vouched is refused whole. Nothing from it is listed, shown as unsigned or signable. The old format is refused outright | One reader, `openValue`, with one result type the merge accepts. No code path treats a failed envelope as an unsigned value. Format 6 has no reader. A stripped envelope is a format 6 or a malformed format 7 value. The backup door (MP2-231) opens only a value that was vouched, and only by the person's choice | T1, T2, T3, T4, T10, T11, T16, S3, S3a, J1 | proven for the protocol on the model; the package and Studio are red until built |
| 2 | **No laundering.** Standing travels in the value and no write raises it | `vouchers`, inside the signed stream; the writer's table; the reader adds the envelope's key; `vouched` dropped when a head is rebuilt (32.4) | T5, T6, T7, T8, T17, T18, T19, J2 | proven by cases; T8 and T18 hold today |
| 3 | **No public assertion can authorize** | The challenge commits to the session key and the generation; one form; no operation takes any part of it (MP2-224) | M4, M5, M7, T9, T13, S1, S2, B1 | proven for parties outside Studio's origin; measured on the model. False of script running as Studio (limit 3) |
| 4 | **A safe first visit** | One form; a read before the first write; the first publish writes a vouched value (MP2-225) | M1, F6 in `vouched.test.ts`, the switch's journeys | proven by construction; the screens are not built |
| 5 | **Where the key lives and how long it counts** | One session per browser, made by a read, deleted when it ends; no clock in the format; retirement and the generation as the two ends (MP2-223, MP2-229) | M8, M8b, M9, M13, T15, unit 2's tests | proven for the reader; storage on the owner's iPhone measured for 44 seconds only |
| 6 | **What a reader verifies, in order** | The table of MP2-226 | M1 to M8, M12, M13, T1, T14, T15 | measured on the model |
| 7 | **What must not move** | 32.8 | M9 (holds today), the unchanged link and claim vectors | proven by the existing verifier accepting the record |
| 8 | **Out of this change** | 32.10 | none: nothing is deleted | read |
| 9 | **Limits** | 32.11 | M6 shows the replay, M14 the exposure, M15 the undetected loss | stated, not closed |

### 32.8 What does not move, and what does (rule 7)

**Does not move.**

- The link format, the pack, the head preimage, the close preimage and the challenge form of 31.1. No head ceremony's nonce is derived from anything any more: every one is 32 random bytes, as today.
- The reader package, `vectors/link.json`, `vectors/claim.json`, `/usage` and its verification.
- The key history's record format and its verifier. A record that changes no key is a record the verifier already accepts (M9).
- 31.4's table gains one row and no existing row changes: the session challenge, tag `manifest:value-session:1`.

**Moves, named.** Prompt counts are in 32.16's table; this table is everything else, and the counts that are not about a write.

| What | From | To |
| --- | --- | --- |
| The value's first byte and layout | format 6 | format 7 (MP2-220). `vectors/value.json` (8 vectors) is rewritten, with new vectors for each refusal of MP2-226 |
| First visit, through the first entry (27.5, 27.13) | 2: `create/0`, `get+write/1` | **3**: `create/0`, `get+read/1`, `get+write/1` (MP2-225) |
| Adding a second passkey (27.11) | 4 | **5**: the new passkey is read before it is written |
| The Passkeys dialog's "Save" beside a stale passkey (27.7) | 1, write only | **2**: that passkey is read, then written |
| Retiring a passkey from a session that passkey made | 1 | **2**: a read of a passkey that stays, then the approval |
| "Sign out other sessions" | not offered | **3**: the record, the read, the write (MP2-229) |
| "Remove from this browser" | 0 | **0** when the read still counts and this browser holds nothing the passkey lacks; else **1**, the read. 0 when the passkey is gone or the prompt is refused, behind a warning (MP2-230) |
| Delete account | 1 | **1** under the same condition; else **2**: the read, then the signature (MP2-230) |
| A new browser's first write, for a publisher who has signed sessions out | 1 | **2**, once: the sign-in could not commit to a generation it did not know |
| A reload, where the session was not kept | 0 prompts | 0. The tab stays unlocked, and its next write asks for the read |
| A read's challenge | 32 random bytes | the session challenge |
| The key-history writer | refuses a transition that changes no key | makes one, for the sign-out record only |
| The version 2 API | `value.merge` reasons `another-publisher`, `unreadable`, `newer-format` | adds `unvouched`, `retired-writer`, `signed-out` and `older-format`; the answer gains `lineage` and `vouchedBy`. A listed log gains `standing` (`proven`, `vouched`, `unsigned`) and `coveredSize`, which Studio's marks read in place of `provenSize`. Every prepare can answer `read-needed`. `value.overwrite` can answer `nothing-held`. New: `value.openAsBackup`, `publisher.signOutSessions`. The nine packed values in `tests/api-fixtures/v2` are written again |
| What a browser with a 2,048-byte write limit can store | about 2,047 bytes of stream | 1,440 (32.6) |
| 29.6, "Nothing is deleted anywhere" | A prompt that wrote and did not commit leaves a head other browsers hold unsigned | Other browsers apply it. The passkey wrote the value under user verification in the call that signed that head. The case to close: a publish writes, its commit is refused, and the person taps again. A second head for the same entry would fork from the first, which another device may already hold as signed state, and both copies of the entry would survive with no mark. So a refused commit after a write ends the session (32.16): the next tap is "Refresh", the read brings this browser's own head back as vouched state, the entry is listed, and nothing is published twice. The tap's line becomes "Not published here yet, but the passkey was written. Refresh." |

### 32.9 Rulings

Each open choice of the study, settled, then the coordinator's rulings on design review 32. Ruling 21 is the owner's to make.

1. **Variant.** The session key, not a MAC under the passkey's PRF output. The PRF output is a permanent secret in page script and is unmeasured across the owner's devices (study, section 6).
2. **Envelope.** Shape A, one signature over the whole value (32.2).
3. **Authorization.** One form, a passkey read (coordinator, on F6). The head form is deleted from the format.
4. **No time in the authorization.** Nothing could enforce it. The generation is enforced by the key history.
5. **The key as 64 bytes, and the key id in place of an index.** One less algorithm in every reader, and the envelope is judged before the frame is read. It costs 62 bytes.
6. **Standing is a list of keys with the generation it was taken under, and the reader adds the envelope's key.** A bit, or a claimed signer, survives the wrong retirement (32.4).
7. **Refused whole means the key history too.** A longer key history is taken only from a value whose envelope verifies under it.
8. **One reader.** `unpackValue` goes. Studio's sign-in and core's merge both call `openValue`. The backup door of MP2-231 is the one other thing that reads a value's bytes, and it gives the restore unsigned input.
9. **A key per read, and one session per browser, kept in IndexedDB.** The gate does not depend on it (changed from the first version: decided here, to charge nobody who is not writing).
10. **A session with no authorization writes nothing.** There is no unvouched honest value and no screen for one.
11. **A vouched head is signed state, and is never a head proof.** MP2-192's prompt stays.
12. **A head the passkey wrote and this browser did not commit is applied elsewhere** (32.8).
13. **A value last written under a retired passkey, or a signed-out session, is refused by a browser that knows it,** with its own line. It can be opened as a backup, and then replaced (coordinator, on F4).
14. **The step of MP2-214, the show-before-sign code and Publish's "Not chosen" stay** (32.10).
15. **The first visit is 3 prompts** (coordinator, on F6). The first entry is on the passkey at once. This departs from the 2 the owner set in 27.5, for the reason 32.2 gives.
16. **No write without a read of that passkey that still counts, and every value names the one it was built on** (32.16, the owner's requirement; coordinator, on F2 and F3). The basis is set only by the host's own passkey read. A write does not make the read newer.
17. **How long a read counts** (decided here; the owner's to move). 4 hours from the read, and until the person has been away from the page for 15 minutes in a row. "Away" is hidden, or no key, pointer or touch input. The first version's 30 minutes of use and 5 minutes hidden put "Refresh" in front of nearly every publish on a phone. 32.16 says what is traded.
18. **Low `s`, and a name without the signature** (coordinator, on F7). Both are kept, for the reasons in 32.3.
19. **A write goes to the passkey the session read, under that passkey's authorization** (decided here, from F3 and F4). It is what makes a rotation end on a readable value.
20. **The generation** (coordinator, on F1): a record in the key history that changes no key, an unguessable 32 bytes derived from it, and every authorization commits to one (MP2-229). Decided here: the generation is derived from the record and its approval's nonce so the record format does not change; a sign-in with no publisher commits to the first generation; a `vouched` list falls with the generation it was taken under.
21. **For the owner: the exposure to script running as Studio** (32.11, limit 3), against the fallback of 32.14, which has none of it. This is F1, the one High finding, and the design is not accepted until the owner rules on it.

### 32.10 Out of this change, and what could go later (rule 8)

Nothing is deleted by this change. A restored file, a value opened as a backup, a retired key, a passed generation, a lost fork and an adopted link still bring unsigned input, so the show-before-sign code is still reached.

| Could be removed | When |
| --- | --- |
| `UNPROVEN_STEP` and its two test files (MP2-214's step) | Once no honest input arrives unproven above the bound. After unit 3 an honest value's head arrives vouched, and an honest file or link carries its proof. It needs its own review, because `takeable` is also asked by the restore and by link adoption |
| Publish's "Not chosen" ask and the `unsignedHere` rule (MP2-218, MP2-219) | Only if the owner rules on how a restore, a retirement and a lost fork are accepted. After this change an honest second device no longer meets the ask. A browser after a passkey removal, a sign-out or a restore of an unsigned log still does |
| `acceptUnsigned`, `gateUnsigned`, `prepareShown`, the unsigned half of `covers` and of the door, `log.unsigned`, `deletesSigned` | The same condition: the study's "second decision" (accept a restore, an adoption and a retirement once at its own dialog; let a republished entry keep the standing it had). Neither rule has been put to the owner |
| "Not signed here" on home | It stays as a word. After this change it is drawn only for the named cases above |
| The base in the value (29.3 item 3) | Not removable. `link.export` under the base is why a second device shares older entries with 0 prompts |

### 32.11 Limits, for the owner to confirm (rule 9)

Each is what an attacker can still do after this lands.

1. **Rollback.** A party that can write the value can put back any value that was ever written to that passkey. A browser that holds newer state is not moved by it: the older heads are not taken, closes stay, and its next write puts the newer state back (27.7). A browser that has never seen the publisher takes it as it is. It then lists entries since deleted, with their text, misses newer entries and renames, and may hold an older key history in which a retired passkey is still active or sessions since signed out still count. No counter fixes this without something that names the newest value, and the product has none (AGENTS.md).
2. **Blocking writes.** The same party can delete the value, or write bytes that fail, a copy with the other signature among them (32.3). Browsers that hold the entries lose nothing. Each shows its copy as `ahead` and writes nothing until the person taps "Replace". It can do this again after every write. A new browser signs in with no value and lists nothing, and is not offered "Replace" (MP2-231).
3. **Script running as Studio. This is the High finding of design review 32 (F1), and the owner's to accept.** "Script running as Studio" is any code in Studio's origin that is not ours: a cross-site scripting hole, or a browser extension with access to the site. A hostile or compromised extension is an ordinary case, and the strict content security policy does not stand against an extension.
   - **What it can do today.** It needs the person's tap for every signature. On a tap it gets one head that verifies for every reader for good, and one write of the passkey's value, whose contents every other device shows as unsigned before it signs them. When the page closes, it has nothing it can use later.
   - **What it can do after this change.**
     - *With one tap, it gets a signing key it can take away.* Every passkey prompt's challenge is built in page script. The script swaps in the session challenge of a key it made itself, extractable. The person sees an ordinary prompt for a read, a save, a publish or a delete. The assertion that comes back authorizes the script's key, whether or not the act the person meant then fails (measured on the model, M14: a reader cannot tell a key that left its browser from one that did not).
     - *With no tap, it can use this browser's own key.* The stored session is in IndexedDB, which any page of Studio's origin can open: a locked tab, a tab opened later, the probe page. It cannot export that key. It can sign with it for as long as the record exists.
     - *What the key signs.* Any number of values, with any content and any `previous`, made now and delivered later. Every device that reads one takes it as signed state: its entries are listed with no mark, its renames are followed, and its deletions are applied on arrival. That device's next ordinary publish signs a real head over that state with nothing shown, and the head goes into links that verify for every reader.
     - *Delivering a value still needs a write to the passkey:* a tap in a browser the script runs in, or the provider's help, or control of the provider account.
   - **For how long.** A key the script took away signs values that are accepted until the passkey that authorized it is retired, or until the writer signs sessions out, and then only on devices that have read that record. Nothing else ends it: not closing the page, not Lock, not "Remove from this browser", not "Delete account", not time. This browser's own stored key ends sooner, with its session (MP2-223).
   - **What ends it.** "Sign out other sessions" (MP2-229), or retiring the passkey, made in a browser the script is not running in. Made in a browser where it still runs, the act ends nothing: the script sees the new generation and rides the next tap.
   - **What nothing ends.**
     - A head an honest device already signed over the script's state, and every link made from it.
     - An entry an honest device dropped because the script's value named it deleted. It is back only if another browser, a link or a backup holds it.
     - A browser that has never seen the publisher, served the old key history with the old value (limit 5).
   - **What the lever does reach** on a device that reads the record: values the old key signs are refused whenever they arrive, and heads that device held only on a session's word are shown again before they are signed (32.4).
   - **What "used only behind the gate" stops, and what it does not.** It stops Studio's own code from signing in a locked tab, and it stops a caller of the API, through the bridge, from reaching the key or a sealed value at all (MP2-224). It does not stop script running as Studio, which does not go through Studio's code.
   - **What deleting the key at Lock, "Remove" and "Delete account" stops, and what it does not.** It ends this browser's own key at that moment, so a profile copied afterwards holds none. It does not touch a key the script already took away.
   - **A key at rest.** Today a browser profile holds nothing that signs. After this change it holds the session's key until the session ends. WebKit wraps a stored key under a master key in the Keychain (read by the reviewer in WebKit's source). Whether Chromium stores the key material unwrapped is recalled by the reviewer and not verified. If it does, a copy of a Chrome profile made while a session exists yields a key that counts until the passkey is retired or sessions are signed out. Not measured.
   - **What stands against all of it** is what stands today: the content security policy and the inert content rule. This design adds nothing to them. The fallback of 32.14 has none of this exposure, because it has no session key.
4. **Withholding, and a write nobody saw.** A provider can keep a value from a device, or deliver it late. An empty read cannot be told from a value that has not arrived (29.14). A device that then writes replaces the value it never saw. The replaced write is detected and repaired only if a browser that saw it reads the passkey again. **If the browser that made the write is gone** (removed, its site data cleared, its storage evicted), no browser holds the name of the replaced value, no read anywhere reports it, and what only that browser held is lost from the passkey and from every Studio. It survives in a link or a backup, if either was kept (measured on the model, M15; design review 32, F5). MP2-230 is what Studio does about the part it can see.
5. **A browser that has never seen the publisher has no anchor.** It judges the value under the value's own key history.
   - *A party with its own key and write access gets nothing* (proven, read from `authority.ts`): epoch 0 names exactly the founding key, the publisher id is that key's digest, and every later epoch needs a key-accept proof by each key it adds. So the writer's passkey is active only in key histories it founded or signed its way into.
   - *The holder of a retired passkey, or of a signed-out session key, with write access* can present the key history from before the retirement or the record, and write what it likes under it. The new browser lists that content with no mark under the writer's real publisher, and the writer's next publish signs over it. For a retired passkey the same party gets the same result today by carrying head proofs signed by it, which verify under the same cut history (read from `merge.ts` and `gate.ts`, not run). This is L1 (29.10). For a session key it is new, and it is part of limit 3.
   - *A browser that is behind* still takes a longer key history whose new epochs verify, as today (29.5, "What remains"). It now does so only from a value whose envelope verifies under that history.
6. **A second passkey of the same publisher is trusted as the first is.** A session any active passkey authorized can vouch for anything. One key signs everything already (27.2).
7. **A write that happened without its signature.** If an authenticator stores the value and the call then fails, the passkey holds a head marked vouched that no passkey signed. Its content is what honest Studio prepared for a tap the person made. Before this change other browsers showed that head as unsigned. After it they apply it, its deletions included (32.8). Assumed rare; unmeasured on any device.
8. **The sign-out is spent.** A key history holds 32 transitions. A writer who has used them cannot sign sessions out, add a passkey or retire one.

**MP2-230. Leaving a browser** (design review 32, F5).

"Remove from this browser" and "Delete account" are how limit 4's loss happens by the person's own hand: the usual end of a borrowed computer is a publish, then "Remove".

- **Both read first.** When the session's read no longer counts, the dialog's first button is the read (one prompt). When it still counts, what this browser holds against the passkey is already known and no prompt is made.
- **Both warn when this browser holds something the passkey does not** (the copy is `stale`, `ahead` or `unsupported`): "This browser holds entries your passkey does not." with "Save" where a save is possible, "Back up", and "Remove anyway" or "Delete anyway".
- **Both still work with no passkey.** When the read is cancelled or refused, or the passkey is gone, the dialog says "Studio could not read your passkey. Anything only this browser holds will be gone." with "Back up" and "Remove anyway". 27.5's rule stands: removal needs no prompt.
- **What it cannot see.** A write made here in the last few minutes may not have reached another device, and that device's next write can still replace it. The read here cannot know. So both dialogs point to "Back up" whenever this browser wrote since its last read, whatever the copy says.
- The rule is one pure function in Studio's session module, `beforeLeaving`, with a unit test (LV).

### 32.12 The tests that define done

All are committed. Unit tests marked `test.failing` are red today and pass the suite as expected failures. Each was run once as a plain test to record why it is red, and the reason is under its title. Plain tests pass today and must keep passing. Journeys are not in `test:e2e`. "Unit" is the unit of 32.13 whose commit removes the mark.

Files: `packages/protocol/test/v2/session-model.ts` (the model) and `value-session.test.ts` (M and T1 to T16); `packages/core/test/v2/vouched.test.ts` (T6 to T12, T17 to T19, W1 to W3, W6, R1 to R3, FV, L2, G1); `tests/unit/vouched-scan.test.ts` (S, B1, T4, W4, W5, W7, W8, LV); `tests/e2e/vouched-planted.ts` (J1), `vouched-second-device.ts` (J2), `provider.ts`.

**On the model, and on code that exists. All pass today.**

| # | Test | Rule or finding |
| --- | --- | --- |
| M1 | A value a passkey read authorized opens, and names the passkey and the generation | 6 |
| M1b | The envelope's size with plain client data and with Chrome's member, and what a 2,048-byte write then carries | 6, F8 (review E5) |
| M2 | An authentic value with its envelope stripped, under byte 6 and byte 7 | 1 |
| M3 | A real authorization over a swapped, extended or cut body | 1 |
| M4 | Another party's session key under a copied authorization, and its key put in the authorization | 3 |
| M5 | A link's head assertion authorizes nothing; the deleted head form and two other shapes are not authorizations | 3, F6 |
| M6 | A holder of a whole value signs no other bytes; putting the old value back is accepted | 3, 9 |
| M7 | An assertion made at the reader's origin, or without user verification | 3 |
| M8 | An authorization by a passkey not active in the key history held | 5 |
| M8b | A value written for a new passkey by the old passkey's session dies with the old passkey; one the new passkey's own read authorized does not | F4 (review E6) |
| M9 | A key-history record that changes no key verifies under the existing `verifyAuthorityChain`, and sets a generation | 7, F1 |
| M9b | A link under such a key history verifies with the existing link verifier, as JSON and as the packed file | 7, F1 |
| M10 | The name of the value before is under the session signature | 32.16 |
| M11 | From the chain a browser tells a successor, a lost update and a value put back; a browser with no memory tells nothing | 32.16, 9 |
| M12 | The other signature over a value is refused, and names the same value, so the chain does not misread it | F7 (review E1) |
| M12b | Any bytes, and no bytes, have a name | F4 |
| M13 | After the generation is raised, an authorization from before is refused and one that commits to the new generation opens; relabelling the old one fails | F1 |
| M14 | The exposure: one tap under hostile script authorizes a key that leaves the device; a raised generation or a retirement ends it | F1 (review E7), limit 3 |
| M15 | A replaced write whose only browser is gone is detected by nobody | F5 (review E3), limit 4 |
| M16 | A write does not make the read newer: a tab that writes every 25 minutes for 8 hours reads again at the cap | F2 (review E2) |
| M16b | The hour-long draft on a phone, under the chosen numbers and under the first version's | F2 |

Review E4 (the usage endpoint's verifier accepts a head proof with a derived nonce) is not folded in: no nonce is derived from anything now.

**The end state. Red today.**

| # | Test | Rule or finding | Unit | Red today because |
| --- | --- | --- | --- | --- |
| T1 | Package: opens what the model seals and names the passkey that vouched | 6 | 1 | `openValue` does not exist |
| T2 | Package: format 6 is not read, and no reader of a bare stream is exported | 1 | 3 | same |
| T3 | Package: the stripped envelope, and the body swapped under an honest envelope in both directions | 1 | 1 | same |
| T4 | Scan: the format is 7, `unpackValue` is gone, and the value module exports exactly five functions | 1 | 3 | the format is 6 |
| T5 | Package: `vouchers` is held to its grammar even when the session itself signs the body: a list beside a proof, an index outside the keys, an empty list, a repeated index | 2 | 1 | `openValue` does not exist. The first version's T5 was a body swap, which T3 already is (review, attack 9) |
| T6 | Core: a publish made on the other device arrives as signed state, and the publish after it covers nothing unsigned | 2 | 3 | `log.unsigned` lists "Z2" |
| T7 | Core: a rename and a delete made on the other device are followed with nothing shown | 2 | 3 | `log.unsigned` lists the title |
| T9 | Package: a link's head assertion, another origin's assertion, **and a retired passkey's**, from the `retired-writer` vector unit 1 writes | 3 | 1 | `openValue` does not exist. The first version's title named the retired case and its body tested none |
| T10 | Core: planted-alone and the R4-2 twin are refused whole and nothing is listed | 1 | 3 | `value.merge` answers `merged` and lists them |
| T11 | Core: an honest body under the format 6 byte is not read, and is named `older-format` | 1, F9 | 3 | it merges |
| T12 | Core: a head the passkey wrote and the writer did not commit is applied by the other device | 32.8 | 3 | `deleted` is 0 |
| T13 | Package: the head form is not an envelope | F6 | 1 | `openValue` does not exist |
| T14 | Package: the other signature over a value is refused, and `valueDigest` names a value without its signature | F7 | 1 | same |
| T15 | Package: a value authorized before the sessions were signed out is refused by a reader that holds the record, and taken by one that does not | F1 | 1 | same |
| T16 | Package: a value refused only for its writer's standing opens as a backup; a value nobody vouched for, and a value in good standing, do not | F4 | 1 | same |
| T17 | Core: entries republished on top of a **vouched** winner reach a third browser unsigned, and only they do. The laundering hazard at `merge.ts`'s `take({ ...p, authorization: null })` | 2 | 3 | a head with no proof never wins a fork today, so the second browser keeps its own head |
| T19 | Core: the standing function. A head vouched by two passkeys is unsigned once either is retired, and once the generation it was taken under is passed | 2, F1 | 2 | `packages/core/src/v2/standing.ts` does not exist |
| W1 | Core: every write is refused `read-needed` until the host reads the passkey; `value.merge` is not that read; a lapse refuses again | 32.16, F3, F2 | 3 | `edition.prepare` answers ready |
| W2 | Core: a value that replaced an unseen value is detected at the next read, and a third browser then holds every entry | 32.16 | 3 | `value.merge` reports no `lineage` |
| W4 | Scan: a read counts for 4 hours and lapses after 15 minutes away | F2 | 2 | Studio has no session module |
| W5 | Scan: a write moves the name the next write is built on and never the time of the read | F2 | 2 | same |
| W6 | Core: a save to a passkey the session did not read is refused, in both directions | F3 | 3 | the save is prepared at once |
| W7 | Scan: only a read sets the passkey a session may write, whatever the read found | F3 | 2 | no session module |
| W8 | Scan: the basis after a write that was not asked (unchanged), not confirmed, or not committed (ended) | F9 | 2 | same |
| R1 | Core: after a rotation the new passkey's value opens here and in a fresh browser, and names the new passkey as its voucher | F4 | 3 | nothing reports who vouched |
| R2 | Core: a refused read still sets the basis, so "Replace" writes with one prompt; a browser that holds no publication is refused `nothing-held` | F4, F9 | 3 | `value.overwrite` succeeds in an empty browser |
| R3 | Core: a value on one passkey written under another, since retired, is refused `retired-writer` and opens as a backup with everything unsigned | F4 | 3 | the value merges |
| FV | Core: a new passkey's first publish writes the value after a read that found nothing, and a second device lists the entry with no mark | F6 | 3 | the entry arrives unsigned |
| L2 | Core: the other signature over the passkey's value is refused with `lineage: 'same'` | F7 | 3 | the value is format 6 |
| G1 | Core: after "Sign out other sessions" the signing browser must read before it writes, its own last value is not refused, an older value put back is `signed-out`, and a second device may not write until it reads again. That a vouched head falls with its generation is T19 | F1 | 3 | the operation does not exist |
| LV | Scan: "Remove from this browser" and "Delete account" read first, warn, and still work with no passkey | F5 | 2 | no session module |
| S3 | Scan: nothing outside the protocol package names a value decoder; `openAsBackup` is called from one file in core | 1, 6 | 3 | `gate.ts` and `merge.ts` call `unpackValue` |
| J1 | `tests/e2e/vouched-planted.ts`, and with `PLANTED=twin`: `planted-alone.ts` and the twin, given assertions; no "Replace" for a browser that holds nothing | 1, F9 | 3 | run on the first version, red: home lists "Zine" with the planted entry |
| J2 | `tests/e2e/vouched-second-device.ts`: after a publish, a rename and a delete on the other device, a fresh browser shows no mark, and Publish opens straight with no "Also signs" line and one prompt | 2 | 3 | run on the first version, red at the first mark |

**Hold today, and must keep holding.**

| # | Test | Rule or finding |
| --- | --- | --- |
| T8 | Core: entries republished after a lost fork to a **proven** winner reach a third browser unsigned | 2 |
| T18 | Core: what a since-retired passkey signed reaches the next browser unsigned through an honest browser's write | 2 (review, attack 9) |
| W3 | Core: two browsers writing in turn without reading in between converge with every entry and the deletion kept | 32.16 |
| S1 | Scan: the whole member list of every operation that answers with a ceremony, and of `value.merge` | 3, F3 |
| S2 | Scan: the credential container is reached in three files, by `get` and `create` as direct calls only, and `navigator` is never handed on | 3 |
| S3a | Scan: outside the protocol package only the backup file's reader inflates or decodes CBOR | 1, 6 |
| B1 | Scan: every operation that can answer with a ceremony, run through the bridge, answers `write: null`, and no answer holds a ceremony anywhere but its top-level `ceremony` | F9 |

The first version's S1 to S3 matched names and regular expressions, so a renamed member, a decoder under another name or `navigator.credentials['get']` passed them (review, attack 9). Each now pins a whole list.

The review asked for a sequence in which an unsigned item is restored into one browser and reaches the next unsigned. It cannot be built today: a backup refuses to carry a log that waits for its signature (run in the clone: `project.export` answers "a backup cannot carry it yet"). R3 is the restore-shaped case this section adds, and T18 is the retired-key case.

The provider in T6 to T12, J1 and J2 (`provider` in `vouched.test.ts`, `tests/e2e/provider.ts`) reads an honest value with the package's reader, changes the body, writes it with the package's writer and keeps every byte in front of the body. It works on format 6 today and on format 7 once built. The passkey read in `vouched.test.ts` (`unlock`, `readEmpty`) is a bare `value.merge` today and the software session's `read` once `support.ts` has one. So each test body is the red and the green.

Not written, and owed by unit 3:

- a publish that wrote and did not commit, then "Refresh", lists the entry once in both browsers;
- the first visit with its three prompt shapes, in `one-value.ts`;
- "Refresh" in place of each arming button after a lapse, with its prompt shapes, and the rows of 32.16's table in `one-value.ts`;
- the lines on home for each `lineage`;
- the rotation as a journey: add, retire, unlock, with the counts of 32.5 and no line about a removed passkey;
- "Sign out other sessions" as a journey, with what the second device shows;
- "Remove from this browser" and "Delete account" with their read and their warning, and with the virtual authenticator removed;
- a fork between a vouched head and a proven one, and convergence of two honest browsers, in `one-value.test.ts`, whose orders must keep passing;
- two tabs of one browser, the second unlocked with another passkey, and a publish from the first.

### 32.13 Build plan

**Nothing here starts before the owner rules on limit 3** (32.9, ruling 21). If the owner picks 32.14, units 1 to 3 are not built and the tests of 32.12 are rewritten as 32.14 says.

Format 7 cannot arrive in the reader and the writer separately: a core that writes it needs a Studio that holds the session, and a core that refuses format 6 breaks every journey until Studio writes format 7. Section 27 met the same wall (27.15 item 14). So the plan is two units that add code nothing calls, each checkable alone, then one switch.

A test marked `.failing` fails the suite the moment it passes. So each unit's commit removes the mark from exactly the tests it turns green, and a missed one is caught by the suite.

| Unit | What | Files | Check, and the tests whose mark it removes |
| --- | --- | --- | --- |
| 1. Protocol, beside format 6 | `session.ts`: the one authorization form, `sessionChallenge`, `sessionGeneration`, the low `s` rule, `valueDigest`; `openValue`; `openAsBackup`; `encodeValueBody`; `vouchers` in the format 7 body; the one function that makes a key-history record that changes no key. The model in `factory/protocol-v2` first, and `vectors/value7.json` with a vector for each refusal of MP2-226, a high-`s` copy, the deleted head form, `retired-writer` (a key added and retired) and `signed-out`. `unpackValue`, `encodeValue` and `VALUE_FORMAT = 6` stay until the switch, and nothing in core or Studio calls the new functions yet. The package's `exports` map does not change | `packages/protocol/src/v2/session.ts` (new), `value.ts`, `index.ts`; `packages/protocol/src/transition.ts`; `factory/protocol-v2/v2.ts`, `vectors.ts`, `vectors/value7.json`, `protocol-v2.schema.json`; `packages/protocol/test/v2/value-fixtures.ts` | **T1, T3, T5, T9, T13, T14, T15, T16.** The M tests unchanged. The package's verdict equals the model's on every vector. The mutation test over the envelope. `bun run check`, `bun run test` |
| 2. Core and Studio, parts nothing calls | Core: the `SessionPort` type; the standing of a log (`proven`, `vouched`, `unsigned`) as one function over the log and the key history, generation included; `lineageOf` and the memory of values seen; the packer's `vouchers` from a log. Studio: `session.ts` with the record, its storage, the session challenge, and the pure rules `readIsFresh`, `afterRead`, `afterWrite`, `beforeLeaving`. None of it is wired: Studio and core still run format 6 | `packages/core/src/deps.ts`, `v2/standing.ts` (new), `v2/lineage.ts` (new); `apps/web/src/studio/session.ts` (new); their unit tests | **T19, W4, W5, W7, W8, LV.** New unit tests: the standing function over every row of 32.4's writer table; `lineageOf` against the model; the stored session found, missing, replaced and ended. The whole suite and `test:e2e` unchanged |
| 3. The switch, one commit | Core: `writeFor` seals or writes nothing; no write without a basis for the ceremony's passkey; `value.merge` over `openValue`, with `lineage` and `vouchedBy`; `value.openAsBackup` over the restore; `value.overwrite` refuses `nothing-held`; `publisher.signOutSessions`; `vouched` stored in the log and dropped when a head is rebuilt; `unsignedOf`, `deletionsOf`, `takeable`, MP2-215 and the fork order read "proven or vouched"; the key history taken only after the envelope verifies; `standing` and `coveredSize` in the API. Studio: `armRead` with the session challenge; the session set by every read and by nothing else; "Refresh" before a write whose passkey was not read or whose read stopped counting; the first visit's read at the first write; the Passkeys dialog's read before "Save to new passkey", before "Save" and before a retirement, and "Sign out other sessions"; the lines of 32.16, `retired-writer`, `signed-out` and `older-format` with "Open this copy as a backup"; "Replace" withheld where nothing is held; the read and the warning in "Remove from this browser" and "Delete account"; marks from `coveredSize`; Lock, Remove and Delete account delete the session. Protocol: format 6, `unpackValue` and `encodeValue` removed; `vectors/value.json` replaced. Tests: the software session in `support.ts`, with `read`, `basis` and `lapse`; the API fixtures; the journeys | `packages/core/src/v2/value.ts`, `merge.ts`, `identity.ts`, `unsigned.ts`, `covers.ts`, `revision.ts`, `sign.ts`, `publication.ts`, `ports/log.ts`, the publisher operations; both stores' log schema (`adapters-browser/src/storage/logs.ts`, `cli/src/store.ts`); `apps/web/src/studio/passkey.ts`, `gate.ts`, `credentials.ts`, `capacity.ts`, `shelf.ts`, `local-keys.ts`, `forget.ts`, `delete-account.ts`, `Gate.svelte`, `Home.svelte`, `PublishDialog.svelte`, `PasskeyChoice.svelte`, `PasskeysDialog.svelte`, `RemoveDialog.svelte`, `DeleteAccountDialog.svelte`; `packages/protocol/src/v2/value.ts`; `factory/protocol-v2/api.schema.json`, `vectors/value.json`; `tests/api-fixtures/v2`; `packages/core/test/v2/support.ts`, `trust-support.ts`; `tests/e2e/*`, `package.json` | **T2, T4, T6, T7, T10, T11, T12, T17, W1, W2, W6, R1, R2, R3, FV, L2, G1, S3**, and J1 and J2 join `test:e2e`. T8, T18, W3, S1, S2, S3a and B1 unchanged, except that S1's pinned lists move with the reviewed API change. `one-value.test.ts`, `trust-*.test.ts` and `covers.test.ts` pass with their value cases rewritten as refusals. `planted-alone.ts`, `trust-M3.ts` and `look-planted.ts` rewritten so the planted value is refused. `second-device.ts`, `one-value.ts`, `trust-S1.ts`, `trust-M2.ts`, `custody.ts` and `prompts.ts` take the first visit's new shape, the missing marks and the rows of 32.16. The owed tests of 32.12. Screens at 320, 390, 768 and 1280 in Chromium and Ladybird |
| 4. Review and device | A non-author adversarial review of units 1 to 3, then the Codex pass with sections 27 to 31 (it gates production, not staging). The owner's devices: the study's six checks; the stored key over a quit, a day and a week; how long a write takes to reach the other device; how often an hour of writing on the phone meets "Refresh"; Chromium's stored key at rest | `factory/reviews`, `results.md` | findings closed; device results recorded |

**Every helper that decodes a value today** (design review 32, attack 2; the first plan named some). Each calls `openValue` with `held: null`, which opens every honest value, and none keeps a bare decoder "for tests":

- `tests/e2e/`: `expiry.ts`, `look-planted.ts`, `planted-alone.ts`, `planted-untitled.ts`, `prompt-timing.ts`, `provider.ts`, `trust-M2.ts`, `trust-M3.ts`, `trust-V2.ts`, `trust-support.ts`;
- `factory/protocol-v2/pack/vectors.ts`;
- `packages/core/test/v2/support.ts` (`opened`) and `trust-support.ts` (`bodyOf`, `bytesOf`, `bytesOfBody`), which today inflate and decode by hand.

A helper that needs to write a changed body does what `provider.ts` does: it keeps every byte in front of the stream. A test that needs a value a passkey vouched for makes one with the software session.

**The rollout** (design review 32, F9). `versionchange` withdraws the old build's tabs in one browser only. An old tab on another device still writes format 6 after the switch, with no read, because format 6 needs none. So during a rollout an honest value that nobody vouched for can exist, which ruling 10 says cannot.

- *What the person sees* on a browser of the new build: the read is refused `older-format`, the copy is `ahead`, and home says "An older Studio saved to this passkey. Reload Studio on your other devices, then Refresh." with "Replace" where this browser holds publications. Nothing in the value is read.
- *How they recover.* Reloading the old tab loads the new build over the same browser data. Its next write asks for a read, the merge is a union, and its "Save" puts its entries on the passkey in format 7. Nothing that browser held is lost. What it wrote to the passkey in format 6 is replaced, by its own save or by "Replace" elsewhere.
- *Before launch* this is the owner's standing rule: nothing is live, and values and browser data from before a format change are void. The rule above is for the first format change after launch, and is recorded here so that change ships with it.

The risk is unit 3. It is as wide as 27.14's step 4, which found thirteen departures, and it changes what "signed" means in the merge, where three of the four reviews found their highs. Units 1 and 2 exist to take everything out of it that can be checked alone.

### 32.14 The fallback, and how it compares

The fallback is 29.15 C's third row: **the signing `get()` writes the value as it stood before the act, as a close does.** It needs no key and no new format. Design review 32 compared the two: the fallback closes R4-2 with fewer new risks, at the cost of every act lagging one write. It is the safer build and the worse product for a writer with two devices. The choice between them is the question of limit 3, and it is the owner's.

- *What it is.* A publish, a "Sign" and a delete each write the value from before the act. The value then never holds a head without its proof, so a reader can take a head only with a counting proof and refuse every other. A planted head has no proof, so R4-2 closes. The reader's challenge set stays as 31.4 has it.

| | Section 32, the session key | 32.14, the value from before the act |
| --- | --- | --- |
| R4-2, the planted head | Closed | Closed |
| A signing key outside the passkey | Yes: in page script's reach, in IndexedDB, and off the device after one tap under hostile script (limit 3) | None |
| Revocation needed | Yes: "Sign out other sessions", or a retirement, and it reaches only devices that read it | None needed |
| The body | Signed whole. A provider can only put a whole old value back | Unsigned. A provider can still splice old heads that carry their proofs, hide a live entry (M7) and block writes (M8) |
| A malleable envelope (F7), a rotation that ends refused (F4), a second authorization form (F6) | Each needed a rule here | Do not exist |
| The newest act on a second device | At once | One write behind, always. "Save" shows on home after every act |
| Where the newest act lives until the next write | On the passkey | In one browser. A write nobody saw (limit 4) is true of every newest act |
| A deleted entry's text | Leaves the passkey with the delete's own write (29.6) | Stays on the passkey until the next write |
| Putting an act on another device at once | 1 prompt | 2: the act, then "Save" |
| The write rule of 32.16, the per-passkey basis and the chain | Built in | Can be built beside it, without the session signature over `previous`: a provider could then forge the chain |
| New format | Format 7 | None |
| First visit | 3 prompts | 2 |

- *Work.* About one worker run in core and Studio and the journeys rewritten. T10 and J1 would pass under it. T6, T7, T12, FV and J2 would not, and would be rewritten to expect the lag. The M tests, T1 to T5, T9, T13 to T19, R1, R3, L2 and G1 would be deleted with the envelope.

### 32.15 For the reviewer

Design review 32 has run (`factory/reviews/design-review-32-2026-11-24.md`), by a non-author. This version is the author's answer to it, and the author cannot certify it. The next review is a non-author re-read of the changes, before unit 1: the generation and its derivation (MP2-229); whether `openAsBackup` can be reached by bytes nobody vouched for (MP2-231); whether any path sets the session other than the host's read (MP2-223); whether any write reaches a prompt without a basis for the passkey it writes (MP2-227); whether `vouched` survives any change of head other than taking a vouched head (32.4, item 5); the plain words of limit 3 against the code.

Least sure, in order:

- the two numbers of 32.16, which rest on a guess about how people move between devices, and the "away" signal, which no browser was run to check;
- that a blind sign-in committing to the first generation, and paying one read where sessions were signed out, is the right price for the lever;
- that lowering every vouched head at a sign-out is wanted, and not too much showing for an honest second device;
- that a vouched head applied before its writer committed it (32.8) has no worse case than the one named;
- how long iOS Safari keeps a stored key (found after 44 seconds on the owner's phone, unmeasured beyond that), which changes only how often "Refresh" is asked;
- whether Chromium keeps the stored key's material unwrapped on disk (limit 3).

### 32.16 The write discipline (owner requirement, 2026-11-24)

The owner: "Option 3 it is", which the coordinator records as confirming the session key ("the session key that signs every write, so a proof is inside the write", trail, 2026-11-24). In 29.15 C's own table the session key is row 6, and row 3 is the fallback of 32.14, so which list the owner's "3" indexed is the coordinator's to confirm; this section follows the coordinator's record. And a new requirement: "And we should then introduce some sort of atomic store, so if you go to write on a device it looks to make sure it has everything in the passkey first". This is a requirement of the design, not an option. Where it conflicts with a prompt count, it wins (coordinator, 2026-11-24).

**What is true today** (read from the code; `tests/e2e/one-value.ts` runs it).

- A write is refused for one reason only: the copy is `ahead` (`writeFor`, `packages/core/src/v2/value.ts`). `current` and `stale` both write. Nothing asks when this browser last read.
- A tab reads once, at its unlock or sign-in. The unlock flag is per tab and lasts as long as the tab, across reloads (`gate.ts`). A new tab is locked, so a browser opened afresh reads before it can publish. A tab left open reads never again: it can publish for days on what it read at its unlock. A rename is the one write that reads first (27.16). The session that creates a passkey never reads.
- So 27.7's journey is ordinary use: "B, without reading, publishes". B's write replaces the whole value with B's state.
- **What that overwrites.** Everything another browser wrote since B's read: its entries, its renames, its deletions and its closes are gone from the passkey. A deleted entry's text can come back onto the passkey, because B still holds it (29.6).
- **What heals it.** Nothing is lost from the browser that wrote it. When that browser next reads, the merge finds it holds more, its copy is `stale`, home shows "Save", and its next write puts everything back (27.7). Until then a third browser sees B's state only, and nothing on any screen says a write was replaced. If the first browser never comes back, its act is in that browser only.

**What the platform allows.** A true compare-and-swap is impossible. A `largeBlob` read and a `largeBlob` write cannot be asked in one `get()`. Measured for this section on Chromium headless shell 1243 with its virtual authenticator: a `get()` with `write` alone answers `written`, with `read` alone answers `blob`, and with both is refused with "NotSupportedError: Only one of the 'largeBlob' extension's 'read' and 'write' parameters is allowed at a time". That is the browser's check of the request, as the extension's client processing defines it, so every engine is expected to refuse it. The error's name differs by engine (WebKit's source answers `NotAllowedError`), so nothing may depend on the name (32.18). Safari was not run. There is no conditional write and no version the authenticator checks. Every read is a user-verified prompt, so nothing can poll. So between any read and the write that follows it there is a gap in which another device can write, and no design closes it. What follows is the closest thing: bound the gap by where the person has been, and make a replaced write visible and repaired wherever a browser is left to see it.

**MP2-227. No write to a passkey without a read of that passkey that still counts.**

- *What a read can know.* A read returns this device's copy of the passkey. The provider's sync brings another device's write some time later, and that time is unmeasured: the Mac once answered before its value had arrived (29.1, 29.14). So "has everything in the passkey" can only mean everything this device's copy holds at the read. No rule in a browser can do better.
- *The basis* is `{ credentialId, digest, readAt }`: the passkey that was read, the name of the value it held, and when. It is part of the session (MP2-223).
- *Only the host's own passkey read sets it* (design review 32, F3). `passkey.ts` sets it from the result of its own `get()`. `value.merge` does not, and no operation, parameter or bridge call can. The first version let "a `value.merge` or a write" set it, so a script that kept old bytes could satisfy the rule with no passkey call.
- *Every read sets it,* a read whose value is refused included (MP2-223).
- *It names one passkey.* Each passkey has its own stored value (27.7). A write to a passkey the session did not read is not prepared. So each of these reads the passkey it is about to write, first:
  - a new passkey's first save (MP2-225), and "Save to new passkey" after one is added (32.5);
  - the Passkeys dialog's "Save" beside a stale passkey;
  - any write after another tab of this browser unlocked with another passkey. The session is the browser's, so both tabs write the passkey that was read last, on a basis read from it.
- *The rule, in core.* A ceremony that writes is prepared only when the host's session gives a basis for the passkey the ceremony is for. Otherwise the prepare answers `STALE_PREPARATION` with `read-needed`, no ceremony exists, and so no prompt can be made. This holds for every caller: Studio, a script through the bridge, the command line (which has no value and never writes one).
- *A host with no session.* The rule applies to a host that has a `SessionPort`. A host with none (the command-line tool, whose project directory is its store) is offered no write at all: its ceremonies sign and carry `write: null`, as today. So "no session" never means "may write unread".
- *One prompt does both.* A read sets the basis and authorizes the session key (32.5). No session begins with a prompt it did not already have.
- *A write moves the name and not the time* (design review 32, F2). After a write that answered `written: true` and was committed, the basis's `digest` is the name of the value just written, so the next write is built on it. `readAt` does not move. The first version restarted its window at every write, so a tab that wrote every 25 minutes read once in 8 hours (review E2; M16).
- *When the read stops counting.* The session ends (MP2-223), and the next write must read first, when any of these holds:
  - 4 hours have passed since the read (`READ_CAP_MS`);
  - the person was away from the page for 15 minutes in a row since the read (`READ_AWAY_MS`). Away means the page was hidden, or it took no key, pointer or touch input. The session's `activeAt` is moved at most once a minute while there is input, by any tab of this browser, and the gap is measured against it, so it survives a reload and a discarded tab;
  - a write was sent and the authenticator answered `written: false` or did not say, so this browser does not know what the passkey holds. A call made again without its write, after Chromium refused the whole request for the write's size, sent no write: the basis is unchanged (design review 32, F9);
  - a write whose commit was then refused (32.8), so the next tap reads the passkey back before it tries again;
  - the clock went backwards;
  - the key history this browser holds retires the session's passkey or passes its generation (32.5).
- *What a lapse looks like.* Nothing locks, and drafts stay open. Every surface that arms a write (Publish, home's "Sign" and "Save", an entry's delete, settings, a share's first tap, the Passkeys dialog) shows "Refresh" in place of its button, with the line "Studio reads your passkey before it saves to it." One tap is one read. The value is merged, and the surface then shows its usual button. A lapse asks nothing by itself, because a prompt needs a tap: however many times the read stopped counting, the cost is one read at the next write.

**The numbers, and what is traded** (design review 32, F2; ruling 17).

*Why time at all.* Elapsed time proves nothing about another device. It stands for "the person may have used another device since". The owner's sentence is about the moment of a write: "if you go to write on a device it looks … first". Read strictly, that is a read at every write: 2 prompts for every publish, sign, delete and save, for ever. No number honours it more.

*What the first version's numbers did.* 30 minutes since the last passkey call, or 5 minutes hidden. A writer who unlocks on a phone, drafts for an hour and publishes once meets "Refresh" every time, because the draft is longer than the window: 3 prompts where today there are 2. It measured the read against the typing.

*What these numbers measure instead.* Whether the person could have been at another device since the read. While they are typing here they are not writing there. So the read counts for as long as they stay, up to a cap.

| A writer who unlocks, drafts for an hour on a phone and publishes once | "Refresh" prompts before "Sign and publish" | Total prompts |
| --- | --- | --- |
| Today | 0 | 2 |
| A read at every write (the strict reading) | 1, always | 3 |
| The first version: 30 minutes, 5 hidden | 1, always: the draft is longer than 30 minutes | 3 |
| **This version: 4 hours, 15 minutes away.** Never away for 15 minutes in a row. Looking at another app six times for 1 to 5 minutes, and the phone locked for 10 minutes while thinking, are all inside it | **0** | **2** |
| This version. Away once or many times for 15 minutes or more: a call, a meal | **1** | **3** |

(Computed from the rule, `value-session.test.ts` M16b. How long real absences are is assumed, not measured; unit 4 measures it on the owner's phone.)

*Why 15 minutes.* It is long enough that looking something up, answering a message or a phone that locked itself does not count as leaving. It is short enough that going to another device, unlocking Studio there, writing and coming back usually takes longer. "Usually" is a guess.

*Why 4 hours.* It never charges someone who is writing: nobody types for 4 hours without a 15-minute break. It bounds what the away signal misses: a second person or an agent on the same passkey, a page that takes input from something other than the person, a clock that was changed.

*What is traded, plainly.*

- The read is **not** made at the moment of the write. It can be up to 4 hours old. The owner's sentence is honoured as "it has looked since you were last away", not as "it looks now".
- A person who goes to another device and comes back **inside 15 minutes** writes on a read that does not include what they did there, if they wrote there. That write replaces the other device's. The other device finds out at its next read and repairs it with "Save", if that browser still exists (limit 4).
- Two people, or a person and an agent, who share one passkey are not seen by the away signal at all. For them the gap is up to 4 hours wide.
- None of this narrows the larger part of the gap, the provider's sync delay, which is unmeasured and which no number shortens. A read made one second before the write can still miss a write made ten minutes ago on another device.
- Tighter numbers charge more writers a prompt and close none of that. A read at every write is one constant away (`READ_AWAY_MS = 0`), and is the owner's to choose.

**MP2-228. Each value names the one it was built on.** The envelope carries `previous` (32.3), under the session signature. A browser remembers, for each passkey, the name of the value it last saw (`capacity.ts` already keeps its length and hash) and the names of up to 64 values it saw before that. At each read it compares:

| The value read | Means | What happens |
| --- | --- | --- |
| Is the one last seen | Nothing was written | Nothing. When the bytes are, byte for byte, a value this browser already took (the length and hash `capacity.ts` keeps), it is not judged again: it brings nothing, and the read sets the basis. So a record read since (a retirement, a sign-out) never turns this browser's own last value into a refusal (G1). The same name over other bytes is the copy with the other signature: it is judged, refused, and reported as `lineage: 'same'` (L2). A value last seen and refused is refused again |
| Names the one last seen as `previous` | The writer had seen this browser's last state | The merge, as today |
| Is one this browser saw before, and saw replaced | An older value was put back | `lineage: 'rolled-back'`. Nothing in it is newer than what is held. The copy is `stale`, and home says "This passkey holds an older copy. Save puts the newest back." |
| Names an older value this browser knows as `previous` | **A lost update, for certain.** The writer had not seen this browser's last write | `lineage: 'replaced'`. The merge takes what the other device added. The copy is `stale`, and home says "Another device saved without the changes made here. Save puts them back." |
| Names a value this browser never saw | Several writes happened elsewhere. The chain cannot say whether one of them skipped this browser's | `lineage: 'unknown'`. What the value holds decides, as today: if this browser holds more, the copy is `stale` with the same line |

- *A replaced write is detected and repaired if a browser that saw the replaced value reads again* (design review 32, F5; the first version said "never silently"). Today a replaced write shows as a bare "Save". After this it carries its reason, in a browser that is there to show it. When the only browser that held the replaced value is gone, nobody detects it (limit 4; M15). MP2-230 is what Studio does before a browser is removed.
- *A provider cannot make the chain cry wolf.* The name leaves the signature out, so the other signature over a value is the same value (32.3; M12).
- *Healing costs a prompt.* The repair is a write, and a write is a prompt. It is the "Save" (1), or it rides the next publish, sign or delete in that browser (0 more). The read that found it still counts, so no second read is needed.
- *The merge is unchanged.* It is a union per publication (MP2-194), so the repair loses nothing signed whichever line is shown.

**The race that remains.** Two devices both hold a basis `V0` that still counts. A writes `V1`. B writes `V2`, built on `V0`. `V1` is gone from the passkey.

- *What the person sees.* On B, nothing. On A, nothing until A's next read (its next unlock, or the "Refresh" after its read stops counting). Then: the line above, and "Save".
- *What is lost.* Nothing signed, while A's browser exists. A still holds its entries, renames and deletions, and A's "Save" or next write puts them back. When both published to one publication the fork rule keeps one order, and the entry that moved shows "Edition 3 is now 4" (27.7).
- *What is exposed meanwhile.* A third device that reads in the window sees B's state only. If A had deleted an entry, B's value carries that entry's text again until A writes (29.6, "The one wait that remains"). If A never opens Studio again, A's act is in A's browser, its links and its backups only, and if A's browser is removed it is in the links and backups only.
- *How wide.* As long as B's read counts, plus however long the provider takes to carry A's write to B's device. Today the first part is the life of the tab.

**Prompts, before and after** (counts as `prompts.ts` records them; the before column is 27.5, 27.11 and 27.13). "Counts" means the session's read still counts for the passkey being written.

| Journey | Before | After |
| --- | --- | --- |
| First visit, through the first entry | 2 | **3**: create, the read, "Sign and publish" (MP2-225) |
| A later entry, the read counts | 1 | **1** |
| A later entry, the read stopped counting (away 15 minutes, 4 hours, a tab left open) | 1 | **2**: "Refresh", then "Sign and publish". Once: the next write is 1 again |
| A browser opened afresh, its first publish | 2: unlock, publish | **2** when the writer was never away 15 minutes during the draft and it took under 4 hours. **3** otherwise |
| A reload, or a tab the phone discarded, then a publish | 1 | 1 where the session was kept and still counts. **2** where the browser did not keep it, or it stopped counting |
| A second publication, through its first entry | 1 | 1, or 2 |
| A new browser, to list every entry | 1 | 1 |
| A new browser's first write | 1 | 1. **2**, once, for a publisher who has signed sessions out (MP2-229) |
| Share from the new browser | 0, or 1 once | The same, with the row above when the share signs |
| Rename | 2: "Save" reads, "Sign" signs | 2. Its read is a read that counts. Not shortened to 1 when one already counts, to keep the set of changes smallest |
| Delete an entry, delete a publication, "Save" | 1 | 1, or 2 |
| Unlock | 1 | 1 |
| Adding a second passkey | 4 | **5** (32.5) |
| The Passkeys dialog's "Save" beside a stale passkey | 1 | **2** |
| Retiring a passkey | 1 | 1 from a session a passkey that stays made; **2** from a session the retired passkey made (32.5) |
| "Sign out other sessions" | not offered | **3** (MP2-229) |
| "Remove from this browser" | 0 | 0, or **1** for its read; 0 with a warning when the passkey cannot be read (MP2-230) |
| Delete account | 1 | 1, or **2** for its read (MP2-230) |

**Rollback** (32.11, limit 1, restated with the chain).

- *A browser that had seen a newer value* detects a put-back value when it is one this browser saw: the third row of the table, shown and repaired by "Save". A put-back value this browser never saw (another device wrote it and it was replaced before this browser read) reads as `unknown`; its older heads are not taken and the copy is `stale`, as today.
- *A fresh browser cannot detect it.* It has no memory to compare. The chain gives it one value's predecessor, and no way to know a successor exists. No chain fixes this without something that names the newest value.
- *A provider cannot forge the chain.* `previous` is under the session signature (measured on the model, M10), and a value's name does not depend on which of its two signatures it carries (M12).

**Tests** are W1 to W8, M10 to M12, M15, M16, R2 and LV in 32.12, with the owed journeys listed there.

### 32.17 Design review 32: each finding and its answer

| Finding | Severity | Answer | Where | Test |
| --- | --- | --- | --- | --- |
| F1. Script running as Studio gets a key it can take away, and nothing short of a retirement ends it | High | **Open: the owner's to accept, against 32.14.** Designed so the format does not change again: a generation every authorization commits to, raised by "Sign out other sessions" with no second passkey; `vouched` lists fall with it; the stored key is deleted at Lock, Remove, Delete account and when its read stops counting, and is used only behind the gate; the exposure in plain words | MP2-229, MP2-223, limit 3, ruling 21 | M9, M13, M14, T15, T19, G1 |
| F2. A write kept the read fresh, so a busy tab never read again | Medium | A write moves the name and never the time. 4 hours from the read; 15 minutes away. The hour-long phone draft is 2 prompts unless the writer left for 15 minutes | MP2-227, ruling 17 | M16, M16b, W4, W5 |
| F3. The basis named no passkey, and `value.merge` could set it | Medium | The basis is `{ credentialId, digest, readAt }`, set only by the host's own read, and by every read. A write to a passkey not read reads it first | MP2-227, MP2-223 | W1, W6, W7, S1 |
| F4. A rotation ended on a refused value, and "Replace" could loop | Medium | A passkey's value is written under that passkey's own authorization, so a rotation ends readable, in the counts 32.8 gave, with no line about a removed passkey. Every read sets the basis. "Open this copy as a backup" before "Replace" | 32.5, MP2-231 | M8b, M12b, T16, R1, R2, R3 |
| F5. "Never silently" was false when the replaced writer's browser is gone | Medium | The claim is corrected, the loss is a stated limit, and "Remove from this browser" and "Delete account" read and warn first | MP2-228, limit 4, MP2-230 | M15, LV |
| F6. The default first visit was the riskier one | Medium | One form of authorization. The head form is deleted from the format. First visit 3 prompts, the first entry on the passkey at once | 32.2, MP2-221, MP2-225 | M5, T13, FV |
| F7. The session signature was malleable | Low to medium | Low `s` written and required, and a value's name leaves the signature out. Both kept | 32.3 | M12, T14, L2 |
| F8. Chrome's limit costs more than stated | Low | Restated with Chrome's member: 490 and 599 bytes, 1,558 and 1,449 left. Such a browser saves about one small publication, then is `unsupported` under rule 6. The packer reserves 608 bytes | 32.6 | M1b |
| F9. An old tab on another device; the basis after a refused large write; the bridge and a sealed value; "Replace" in an empty browser; a write without its signature now applied | Low | `older-format` with its line and recovery; the basis moves only when a write was sent; the bridge scan; `nothing-held`; limit 7 restated | 32.13, MP2-227, MP2-224, MP2-231, limit 7 | T11, W8, B1, R2, J1 |
| Tests: T5 repeated T3; T9's title; S1 to S3 matched names; helpers missing from the plan | | T5 rewritten; T9 tests the retired passkey; S1, S2, S3a pin whole lists; every decoder helper named | 32.12, 32.13 | |

### 32.18 Design review 32b, the owner's ruling on F1, and the prompts (2026-11-24, before unit 1)

`factory/reviews/design-review-32b-2026-11-24.md` re-read 32.1 to 32.17 and found N1 to N9. Its verdict was "build with named changes". The owner then ruled on F1 and on the prompts. This subsection is the design's answer. **Where it disagrees with 32.1 to 32.17, this subsection holds.** The last table lists every earlier statement it replaces, by place, so no reader has to choose between two rules.

**The owner's rulings.**

- *F1 is accepted.* "just build it", after both reviews. Script running as Studio can use the session key (32.11, limit 3). The lever is "Sign out other sessions". Limit 3 stands as written, with the additions of N3 below. Ruling 21 of 32.9 is closed, and 32.13's "nothing here starts before the owner rules" no longer holds anything back.
- *The prompts.* "I think we can figure out how to handle these prompts gracefully. treat what you know about passkeys as an assumption". So a fold is made wherever nothing is weakened, a pair of prompts that must both happen runs from one tap, and every belief about the platform sits behind one function (below).

**N1. Nothing is sealed ahead of the tap.**

- *The shapes.*

```ts
// packages/core: what a ceremony carries in place of finished bytes. Null as before when nothing is written.
type ValueWrite = {
  session: string;    // the id of the session this write was prepared under: base64url SHA-256 of its authorization
  previous: string;   // the name of the value the write is built on (the snapshot's digest)
  stream: string;     // the packed body, base64url
  name: string;       // the name the sealed value will have. It leaves the signature out, so it is known before the tap
};
// apps/web/src/studio/session.ts: the copy a click handler may read without waiting.
type Mirror = { id: string; credentialId: string; readAt: number; activeAt: number } | null;
```

- *A prepare seals nothing.* Core packs the body and names the session it packed under. No signature by the session key exists until a tap.
- *The tap.* The click handler checks, with no await, against the in-memory mirror: a session exists, its id is the write's `session`, its passkey is the ceremony's, and `readIsFresh` holds now. If any fails the browser is not asked, the ceremony is withdrawn, and the surface prepares again (which runs the read, below). If all hold, the handler signs the write with the session key, seals it, and calls `get()`.
- *The mirror is kept current across tabs.* Every change to the stored session (a read, an end, a lapse, a write that moved its digest) is posted on a `BroadcastChannel`, and each tab reloads its mirror from the record. A tab that hears a change of session id, or an end, withdraws every ceremony it has armed.
- *Core refuses a commit that is not under the current session.* Core keeps the session id with each ceremony it prepares. At commit it asks the port again. When the answer is null or has another id, a ceremony that carried a write is refused `STALE_PREPARATION` with `session-changed`. If the passkey was written, that is the written-and-not-committed case of 32.8: the session ends and the next tap reads the passkey back.
- *What this closes.* The stale tap (the freshness check is at the tap), the sign-out in another tab (that tab's change ends the session, so the armed write is withdrawn and the check fails), and the replaced session (the id differs).
- *The bridge.* It still answers every ceremony with `write: null` (B1). An unsealed write is not a vouched value, and it is still not handed to a script.
- *Assumed:* that the awaited signature between the tap and `get()` costs nothing on any engine. Neither engine asks for a tap before a same-origin `get()` (read, `factory/experiments/publication-keys/results.md`, "Passkey prompts"; not measured on a device). The assumption is `sealsAtTheTap` in `platform.ts`.

**N4. The port is one call.**

```ts
// packages/core/src/deps.ts. Replaces the three-call sketch of 32.3. Core holds no signing function at all.
type SessionSnapshot = {
  readonly id: string;             // base64url SHA-256 of `authorization`
  readonly credentialId: string;   // the passkey that was read
  readonly keyId: Digest;
  readonly generation: Uint8Array;
  readonly digest: Uint8Array;     // the basis: the name of the value that passkey held at the read, or this session last wrote
  readonly authorization: Uint8Array;
};
type SessionPort = { session(): SessionSnapshot | null };   // null: no session, or its read no longer counts
```

- A prepare calls `session()` once and uses that one snapshot for everything. It answers `read-needed` unless the snapshot's `credentialId` is the ceremony's credential, its `keyId` is that credential's key and is active in the last epoch of the key history held, and its `generation` is that history's generation.
- The session key never crosses the port. The host seals at the tap with the key of the session whose id the write names.
- *A write checks before it updates.* After a write the host moves the stored session's digest in one transaction that first compares the stored id with the id the write was sealed under. When they differ nothing is updated.
- The review also asked core to open its own sealed bytes before arming them. With sealing at the tap there are no sealed bytes to open before the tap, and a check after the signature would be one more await in front of the prompt. Not done. A torn snapshot cannot arise, because one id names the authorization and the key.

**N5. Key histories are compared by whole certificate.**

- One comparator, `relateHistories(held, theirs)`, in the protocol package: `same`, `older`, `longer` or `diverged`. `openValue` uses it at step 6, and core's merge uses the same function in place of its own.
- Two certificates are the same when their bodies and their approvals are the same. Epoch 0 is compared by its body alone: its approval is optional (27.2) and it sets no generation.
- So a second approval of one record's body, which names a second generation, is a divergence and reaches the choice of 29.5. It can no longer be `same` to one device and `longer` to another. `vectors/value7.json` carries it.

**N6. The skip rule compares a SHA-256 and checks the signature.**

- MP2-228's first row is restated. A value is "the one this browser already took" when its name is the name last taken for that passkey, and `openAsBackup`'s checks pass: the session signature with a low `s`, the assertion, and the body. Its name is a SHA-256 over every byte but the signature. Only the holder of the session key can make a second low-`s` signature over those bytes, and that is the same value.
- Only then is the writer's standing not judged again. A value last seen and refused is judged again. Bytes that fail the signature are refused, with `lineage: 'same'` when the name is the one last seen (L2).
- A skipped value brings nothing, and the copy state is still computed against the key history this browser holds. So a browser that holds a longer key history than the value it read is `stale`, never `current`.
- The 32-bit fingerprint leaves the rule. `capacity.ts` recognises this browser's own write by a SHA-256 of all its bytes.
- *Where the memory lives.* Core keeps, for each passkey of the publisher, the name last seen, whether it was taken, and up to 64 names seen before. A read moves it (`value.merge`) and a committed write moves it. The passkey is the one the envelope names. Bytes with no readable envelope are compared with nothing and report `unknown`.
- *The memory is advisory.* `value.merge` is offered over the bridge, so a script can move it with bytes it kept. It decides which line home shows and whether a standing-only refusal is skipped. It never decides whether a value is taken.

**N2. The backup door.**

- *`retired-writer`: no backup offer.* No honest browser writes such a value (MP2-231). The screen says "This passkey's copy was last saved with a passkey you removed." and offers "Replace" where this browser holds publications.
- *`signed-out`:* the line is "A session you signed out saved this passkey's copy. If that was your other device, it restores its entries the next time it saves." Then "Replace". Last, "Open as a backup", under "It may hold what the signed-out session wrote."
- `openAsBackup` and `value.openAsBackup` still open both kinds (T16, R3). The change is what the screen offers.

**N3. What a sign-out reaches, in plain words.** These go into limit 3 and MP2-229.

- A sign-out reaches another device only through a passkey's stored value. Links carry the key history, and Studio takes no key history from a link.
- Any write under the old generation replaces the value that held the record. An honest device that had not read yet can make one. So can script, in any browser where the person still taps.
- A device that has not read the record takes old-generation values for as long as it has not read it.
- **A sign-out ends nothing while hostile script still runs in any browser the person taps in.** Not only the signing one. The order that works: remove the hostile code from every browser, then sign out from a clean one.
- *The signing browser re-asserts the record.* Every value it writes carries the key history it holds. While a passkey's last read value held a shorter history, that passkey's copy is `stale` and home shows "Save". So the record goes back at this browser's next write to that passkey, each time another device's write removed it.
- *Two passkeys.* The write after a sign-out reaches the session's passkey only. Each other passkey keeps the old history until it is saved from the Passkeys dialog: one tap, a read then a write. Until then a device that signs in with that passkey takes the old history. The dialog shows "Save" beside each such passkey.

**N7. The budget, and the order.**

- A key history holds 32 transitions. A sign-out is refused while fewer than `SIGN_OUT_RESERVE = 4` would remain after it, so adding and retiring passkeys always have four left. The refusal is `sign-out-spent`.
- The Passkeys dialog shows the count where the act is offered: "Sign out other sessions (12 left)".
- *The order is read, record, write.* The record is prepared only under a read that counts. So a browser that is behind on the key history reads it before it signs a record on top, and two devices fork the history only when both sign inside the sync delay. A no-change epoch on 29.5's screen is named "Signed out other sessions".

**N8. What counts as activity.** The listener is on the document, in the capture phase, and takes only events with `isTrusted` true while the page is visible:

`keydown`, `input`, `compositionupdate`, `pointerdown`, `touchstart`, `touchmove`, `wheel`, `scroll`, `focusin`.

- `input` and `compositionupdate` cover dictation and an input method, which may send no `keydown`. `wheel` and `scroll` cover reading with a trackpad. `focusin` covers a screen reader moving through the page.
- `pointermove` is left out: an engine may send it under a resting cursor.
- Becoming visible is not activity. The gap is measured from the last activity to the next one.
- `activeAt` moves at most once a minute. The list is one exported constant, `ACTIVITY_EVENTS`, and a test pins it.
- Unmeasured on any device. Unit 4 measures dictation and VoiceOver on the owner's phone.

**N9. A browser that refuses a first large write, and the Chrome-only writer.**

- *The refusal.* Chromium refuses the whole `get()` over a write larger than its limit, before any prompt. The call is made again without the write, so the tap signs. Nothing was written, the basis does not move (W8), and the copy is `stale`. Home shows "Save" at once with the line "Not on your passkey yet." Its tap writes the value fitted to the limit just learned: 1 prompt.
- MP2-225's "the first browser loses its storage: the entry is on the passkey" holds on such a browser only after that "Save".
- *The named screen.* A browser whose writes are held to that limit, on a passkey that never held more (capacity rule 7), saves the newest that fits. The account menu says "This browser saves only your newest entries to your passkey. Keep a backup.", beside rule 6's line for a browser that does not write at all.

**How long a read counts** (replaces ruling 17).

| Constant | Was | Is | Why |
| --- | --- | --- | --- |
| `READ_AWAY_MS` | 15 minutes | **30 minutes** | A meal, a call or a commute stop inside one draft does not read as leaving |
| `READ_CAP_MS` | 4 hours | **8 hours** | A working day in one tab reads once. A tab left overnight reads again |

- *What is traded.* A person who writes on another device and is back here inside 30 minutes writes on a read that lacks what they did there. The other device finds out at its next read and repairs it with "Save", if that browser still exists (limit 4). The window was 15 minutes. Two people, or a person and an agent, on one passkey are not seen by the away signal, and for them the gap is up to 8 hours where it was 4.
- *Why this is the calmer product at little cost.* A lapse no longer shows a chore: it adds one system prompt inside the tap the person already made. The numbers now decide how often a tap shows two prompts in place of one.
- Both are the owner's to move, and each is one named constant in `session.ts`.

**One tap, two prompts.**

- *The rule.* When a write needs a read first, the tap on the act's own button runs both: the read, the merge, the prepare, then the write. "Refresh" is never a button the person must find. It applies to a lapsed read, a new passkey's first write, a passkey the session did not read, and a session that ended.
- *What the person sees.* The button keeps its label. Under it one line of status: "Reading your passkey…", then the act's own line ("Publishing…", "Saving…", "Deleting…").
- *When the read changes what the act would sign.* If the merge brings unsigned input the act must show first (29.3), or a fork, or a refusal, the chain stops after the read. The surface shows what it now has to show, and its button is an ordinary one-prompt act. Nothing is signed that was not on the screen.
- *A cancel at the read* leaves no session change and no merge. The line is "Cancelled. Nothing was saved." The next tap starts again.
- *A cancel at the write* leaves the session the read made, which counts. The next tap is one prompt.
- *When the second prompt does not start.* An engine may refuse a call while the document is not focused, which can be true just after a system sheet closes. The chain waits for focus and tries once more. If that is refused too, the surface shows "Continue", and its tap makes the second prompt. It is never a dead end.
- No logic depends on the name of an error. The engines differ: for a read and a write in one call the specification and Chromium say `NotSupportedError`, and WebKit says `NotAllowedError`.

**Platform assumptions, each behind one function** (`apps/web/src/studio/platform.ts`). Each has a comment that names it as an assumption and says what changes if a device shows otherwise. The device page `/prompts` measures them.

| Function | Assumes | If a device shows otherwise |
| --- | --- | --- |
| `readAndWriteShareOnePrompt()` is false | A large blob read and write cannot go in one `get()` (the specification refuses it) | The read of a pair rides the write's own call: every pair becomes one prompt, and the first visit 2 |
| `nextPromptNeedsNoTap()` is true | A second `get()` may follow the first with no new tap, once focus is back | Every pair shows "Continue" between its prompts |
| `createAuthorizesASession()` is false | `create()` signs no challenge a reader can verify under the new key's own assertion form, so it cannot authorize a session key | The first visit's read goes: create, then write |
| `sealsAtTheTap()` is true | An awaited signature may stand between the tap and `get()` | Writes are sealed when armed, and the tap's checks stay as they are |

**The folds.**

- *Delete account: 1 prompt.* Its `get()` signs the account close and writes nothing (30.1), so it carries the large blob read. Studio merges what came back before it deletes anything. When this browser then holds something the passkey lacks, it stops and warns, with "Delete anyway", and no second prompt is made. A signed close that is not sent is discarded: it is stored nowhere. **This read authorizes nothing.** Its challenge is the close's, so it sets no session and no basis (W7 stays true).
- *"Remove from this browser": 0 prompts, and no read is forced.* The dialog says what this browser knows from its last read. Where that read no longer counts, or this browser wrote since, it offers "Check your passkey" (one read) beside "Back up" and "Remove". The offer does not gate the act.
- *"Sign out other sessions": the record's prompt only.* When the session's read counts, the act is 1 prompt. When it does not, the one tap runs the read and then the record. The record ends this browser's own session with every other. The read under the new generation and the write are not asked in the dialog: this browser's copy is `stale`, home shows "Save", and its tap, or the next publish, sign or delete, runs the read and the write from one tap. Until that write the record is in this browser only, and the dialog says so: "Signed out. Save to tell your other devices."

**What `beforeLeaving` answers** (replaces LV's first lines).

| This browser | "Remove from this browser" | Delete account |
| --- | --- | --- |
| Holds what the passkey lacks, as far as it knows (`stale`, `ahead`, `unsupported`), or the read failed | `warn` | `warn`, after its one prompt |
| Wrote since its last read | `note` | `note` |
| Its read no longer counts, or it never read | `offer-read` | not asked: its prompt is the read |
| Otherwise | `go` | `go` |

**What this subsection replaces.**

| Place | Said | Now |
| --- | --- | --- |
| 32, status; 32.9 ruling 21; 32.13 first line; 32.17 F1 | F1 is the owner's to accept, and unit 1 waits | Accepted. The build runs |
| 32.3, `SessionPort` | `basis()`, `authorization()`, `sign()` | One call, no signing function (N4) |
| 32.3, `sealValue`; MP2-224 "a ceremony's `write` is a vouched value made before any tap" | Sealed when prepared | Sealed at the tap; a ceremony carries a `ValueWrite` (N1) |
| MP2-223, "made before the button is enabled"; "every tab reads the one record before it arms a write" | The check is at arming | The check is at the tap, against the mirror (N1) |
| MP2-226 step 6, "the same as the one held" | By record hash | By whole certificate (N5) |
| MP2-228 first row, "the length and hash `capacity.ts` keeps" | A 32-bit fingerprint | The name, with the signature checked (N6) |
| MP2-229, "The act. Three prompts"; its device table's first row | Record, read, write in the dialog | The record's prompt in the dialog; the read and the write ride the next write (the folds); a reserve of 4 (N7) |
| MP2-231, the offers | "Open this copy as a backup" first, for both | None for `retired-writer`; last and warned for `signed-out` (N2) |
| MP2-230 | Both acts read first | Delete account's one prompt is its read; Remove offers a read (the folds) |
| MP2-227 "What a lapse looks like"; MP2-225 "Publish shows 'Refresh'"; 32.16's table, every "Refresh" | A "Refresh" button in place of the act's | One tap runs the read and the write |
| MP2-227, 4 hours and 15 minutes; ruling 17; "Away means…" | 4 hours, 15 minutes, "no key, pointer or touch input" | 8 hours, 30 minutes, the event list of N8 |
| 32.16, "NotSupportedError … expected of every engine" | One error name | The name differs by engine, and nothing depends on it |
| 32.8 and 32.16, the prompt tables | Computed | Restated as measured in a journey when unit 4 lands (32.19) |
| 32.12: W4, W5, M16, M16b | 4 hours, 15 minutes | The new constants |
| 32.12: LV | `read` as a gate | `offer-read` |
| 32.12: T12, W3, B1's comment | `ceremony.write` is finished bytes | The test's software session seals it, as the host does at the tap |

**Tests this subsection adds** (each lands with the unit that builds its subject).

| # | Test | Finding | Unit |
| --- | --- | --- | --- |
| N1a | Studio: a tap after the read lapsed asks the browser nothing and withdraws the ceremony | N1 | 2 |
| N1b | Core: a commit under another session, or none, is refused `session-changed` | N1 | 3 |
| N1c | Journey: two tabs, a sign-out in the second, a tap in the first writes nothing | N1 | 3 |
| N4a | Core: a snapshot for another passkey, another key or another generation answers `read-needed` | N4 | 3 |
| N4b | Studio: a write sealed under a session since replaced does not move the stored session | N4 | 2 |
| N5a | Protocol: a second approval of one record body is `key-history`, with the vector | N5 | 1 |
| N6a | Core: bytes of the same length as the value last taken, and other content, are refused and not skipped | N6 | 3 |
| N6b | Core: after a sign-out the signing browser's read of its own last value is `stale`, not `current` | N3, N6 | 3 |
| N7a | Protocol: a sign-out is refused while fewer than 4 transitions would remain | N7 | 1 |
| N8a | Studio: the activity list, pinned | N8 | 2 |
| G1b | Core: G1 with the second passkey read: it is `stale` until saved | N3 | 3 |
| N2a | Journey: the offers for `signed-out` in their order, and none to open for `retired-writer` | N2 | 3 |
| N9a | Journey: a first write refused whole, then "Save" with one prompt | N9 | 3 |

### 32.19 A key from the passkey's PRF: the delta (2026-11-24, proposal before the switch)

**Status: accepted by the owner ("go for it, lmk when i can test on staging"), amended by 32.20, and BUILT: 32.21 says what was built, where the build departs, and the prompts as measured.** `factory/reviews/design-review-32c-2026-11-24.md` attacked it and found D1 to D11. **32.20 answers them, and where 32.20 disagrees with this subsection, 32.20 holds.** The text below is the proposal as it was reviewed. It was written by one author run. Units 1 and 2 of 32.13 are on main and wired to nothing, and the build is paused before the switch. If the owner accepts this subsection, it holds over 32.1 to 32.18 for the statements in its last table, and nothing else in section 32 changes. If not, section 32 stands as 32.18 left it. 32.18's last table already points at "32.19" for the prompt tables restated as measured journeys. Those move to 32.21.

**The question.** Should a stored value be authenticated by a key derived from the passkey's PRF output, in place of a browser-held session key that a passkey read authorizes? Ruling 1 of 32.9 said no, for two reasons: no evidence that the PRF output is the same on every synced device, and a permanent secret in page script. The owner measured the first today on one pair of devices. The second stands, and part 6 states it.

**Labels.** *Measured (owner)*: the owner's two reports of 2026-11-24, one passkey made in a Chromium browser on the Mac (Chrome/153, platform authenticator) and read two minutes later in Safari 27.3 on the iPhone from the phone's own synced copy (`factory/experiments/publication-keys/results.md`, last section). *Measured (virtual)*: run for this subsection on Chromium headless shell 1243 with its CTAP 2.1 virtual authenticator, which shows no sheet and is no provider. *Measured (model)*: `packages/protocol/test/v2/value-key.test.ts`, software secrets in Bun. *Read*: from the named file or section. *Recalled*: from the author's memory, checked against nothing today. *Argued*: reasoned here from stated assumptions.

**Not measured on any device:** PRF at creation in Safari, a passkey made on the phone, Safari on the Mac, the QR (hybrid) path, a write larger than 70 bytes beside PRF, a discoverable read with PRF, and whether authenticator data differs when PRF is evaluated on a real provider.

#### 1. The mechanism

```
prf input      = SHA-256(UTF-8("manifest:prf:value-key:1"))          one input for every passkey, sent as prf.eval.first
mac key        = HKDF-SHA-256(PRF output, salt 32 zero bytes, info "manifest:value-mac:1")        an HMAC-SHA-256 key, imported not extractable
key check      = HKDF-SHA-256(PRF output, salt 32 zero bytes, info "manifest:value-key-check:1")  16 bytes

value          = 0x08 || key check (16) || previous (32) || tag (32) || stream
tag            = HMAC-SHA-256(mac key, UTF-8("manifest:value:8") || 0x00 || key check || previous || stream)
a value's name = SHA-256(0x01 || the value without its 32 tag bytes), for bytes of this layout; as 32.3 for any other bytes
```

- **One input per purpose.** The browser hashes the input under its own tag before the authenticator sees it (read, study section 6). Any other use of PRF in this product takes another string. The probe page already uses one (read, `apps/web/src/probe/probe.ts`).
- **HKDF to a MAC key, not to a signing key pair.** Three reasons.
  - *Every verifier holds the passkey* (argued). A value is read only by a `get()` on the passkey that holds it. The link, the reader package and `/usage` never read one (32.8). So there is no party that must verify and must not be able to write, which is the one thing a signature gives and a MAC does not. The session key's signature was verified under a public key only because the key lived outside the passkey and had to be introduced by an assertion.
  - *WebCrypto cannot derive an ECDSA key pair from a seed.* It would take P-256 scalar multiplication in script, with the private scalar in script memory, and bring back the low `s` rule of F7. HKDF and HMAC are native and Baseline, and the key can be imported not extractable.
  - *A public key would have to be vouched for by something.* That is an authorization again, with its bytes and its prompt.
  - What is lost: a device that derives a different key cannot read at all. Under a signing key with its public half in a signed record, it could read and not write. Part 2 says why the signed record is not taken.
- **What the value carries.** 81 bytes in front of the stream, whatever the browser returns (measured, model, K1b). The session key's envelope is 490 bytes, or 599 with Chrome's extra client data member (32.6).

| Browser held to 2,048-byte writes, 10 short entries per publication | Today, 2,047 for the stream | Session key, 1,440 offered | This envelope, 1,967 |
| --- | --- | --- | --- |
| 1 publication | 10 whole | 10 whole | 10 whole |
| 2 publications | 20 whole | 10 by title | 20 whole, with 6 bytes to spare |
| 3 publications | 15 by title | 2 by title | 12 by title |

(Measured, model, K1b: `packValue` on the fixtures, one key in the key history. The packer needs no reserve for a client data member, because the envelope holds no assertion.)

- **What a reader does, in order.** `openValue(bytes, { profile, held, key, readBy })` is still the one reader. `key` is the host's handle on the key this read derived: its key check and a `verify` function over the non-extractable key. `readBy` is the key id of the passkey that answered, which the host found by verifying the read's own assertion against the key history, as `gate.ts` does today.

| # | Check | Refusal |
| --- | --- | --- |
| 0 | The host: the read returned a PRF result, and this browser's pin for the passkey, if it has one, equals the derived key check (part 2) | not `openValue`'s: `no-key`, `key-changed`. Nothing is opened |
| 1 | At most 524,288 bytes. First byte 8 | `value-format`. Shown as `newer-format` for 9 to 31, `older-format` for 6 and 7, else `unreadable` |
| 2 | Longer than 81 bytes | `envelope-malformed` |
| 3 | The value's key check is the reader's. No tag is computed | `value-key` |
| 4 | The tag verifies over the key check, `previous` and the stream. Nothing is inflated yet | `value-mac` |
| 5 | The stream inflates within 8,388,608 bytes and the frame parses. The publisher is the one held. The key history verifies from epoch 0 and relates to the one held as `same`, `older` or `longer` (`relateHistories`, 32.18 N5) | `body-malformed`; `another-publisher`; `key-history` with both key lists |
| 6 | `readBy` is active in the last epoch of the longer history | `passkey-retired` |
| 7 | The body parses strictly, with `vouchers` checked (32.4), and re-encodes to the same bytes | `body-malformed` |

- **What it concludes.** These bytes were written by a party that could evaluate this passkey's PRF with user verification at Studio's relying party, or by a party that holds what such an evaluation returned (part 6). It names no session and no generation. `vouchers` and the standing rule of 32.4 stand, with "the key id that authorized the value's envelope" read as "the key id of the passkey that was read". A `vouched` record keeps its key list and loses its generation.
- **One prompt gives the key and the value** (measured, owner). On the Mac, PRF with a large blob read in one `get()` returned both with one confirmation. On the iPhone the second-device step is that same call, and it returned the Mac's 66-byte value and the same fingerprint, bcd5b2a983c3 (measured, owner). The report records no confirmation count for that one call. One confirmation is inferred from the report's summary, in which every call on both devices asked once. On the virtual authenticator a discoverable read (no allow list) with PRF and a blob read returned both (measured, virtual). A real sign-in with no allow list and PRF is not measured.
- **Every refusal is refused whole.** Rule 1 of 32.7 stands: nothing from a value is stored, listed or signable before step 7, the key history included.
- **Why format 8 and not a second format 7.** No format 7 value was ever written to a passkey, because the switch did not land. But unit 1's layout starts `0x07, length, CBOR`, and under this layout those bytes would parse as a key check that is not the reader's. That is the one verdict part 2 must never give for junk. So first byte 7 joins 6 as `older-format`, and the tag in the MAC input is `manifest:value:8` (measured, model, K6).

#### 2. A wrong key fails safe

**The hazard.** A device that derives a different key for the same passkey sees the writer's honest value fail its tag. If Studio called that "not written by your passkey", the person could be led to "Replace" an honest value. Three ways a device can come to derive a different key: a provider whose PRF differs between devices, the QR path (a known mismatch on Apple's side, read, study section 6), and a platform change.

**Three things decide.**

- **The key check in the value** (16 bytes, under the tag). It says which key the writer used. A blob writer can read it and can write any 16 bytes there.
- **The pin.** For each passkey, this browser keeps the key check it first established, beside its other local keys. It is set once, by exactly three events:
  - a creation in this browser that returned a PRF result from the device's own authenticator. This pin is **provisional** until a read verifies a value under it;
  - a read whose value verified;
  - this browser's first committed write to an empty passkey.

  It moves in one case only, `rekey`, below. "Remove from this browser" removes it. A blob writer cannot touch it.
- **How the passkey answered.** `authenticatorAttachment` on the credential the browser returns: `platform`, or `cross-platform` (another device by QR code, or a roaming key). The `/prompts` page already records it.

**The rule** is one pure function, `judge`, in Studio's session module. The model holds it (`value-key-model.ts`).

| The read | Verdict | May write this passkey | "Replace" |
| --- | --- | --- | --- |
| No PRF result | `no-key` | no | withheld |
| A pin exists and the derived key check differs from it | `key-changed` | no | withheld |
| The same, and the pin is provisional, the answer is from the device's own authenticator, and the passkey holds nothing or exactly this browser's own last write (by name, under the pinned key check) | `rekey` | yes, under the key this read derived. The pin moves to it | this browser's own write is written again |
| The tag verifies | `vouched` (sets the pin if none) | yes | as today |
| No bytes, and a pin exists | `empty` | yes | nothing to replace |
| No bytes, no pin, answered by the device's own authenticator | `empty` | yes, and the write sets the pin | nothing to replace |
| No bytes, no pin, answered through another device | `empty` | **no** | nothing to replace |
| The value's key check is this reader's and the tag fails (`value-mac`) | `unvouched` | no | offered, where this browser holds publications |
| The value's key check is another's (`value-key`), and a pin exists | `unvouched` | no | behind a second step that names the other possibility |
| The value's key check is another's, and no pin | `other-key` | no | **withheld** |
| Not a format 8 value, and a pin exists | `unvouched` (or `older-format`, `newer-format`) | no | as today |
| Not a format 8 value, and no pin | the same | no | withheld |

**A creation whose key no read returns again.** Whether the result `create()` returns is the result later reads return is measured on the owner's Mac in Chromium only ("the same value on every later call"). If an engine differs, the first publish seals the first value under a key nobody derives again: the creating browser would read `key-changed` and every other browser `other-key`, and that passkey could never be saved to. Two things close it.

- *The creation's key is used only where it is measured to be the read key.* `creationKeyIsTheReadKey()` in `platform.ts` is true for Chromium and false elsewhere until a device shows it (part 5). Where it is false the first write runs a read first.
- *`rekey`, for the case where that belief is wrong.* The pin a creation sets is provisional. If the creating browser's next read derives another key, and the passkey holds nothing or exactly what this browser last wrote, the browser holds everything that value holds. It writes the same state again under the read key, moves its pin, and records that this engine's creation result is not to be used. Nothing can be lost and nothing is taken from the bytes. A blob writer gains nothing by serving this browser its own write back. A pin that a read once confirmed never moves (measured, model, K4c).
- *What is left.* If the creating browser is gone before its next read, the first value stays under a key nobody derives, every device reads `other-key`, and that passkey's copy is blocked until a new passkey is added. It needs an engine where the belief is wrong and a browser lost in between.

**What the person sees.** Nothing in the browser is lost in any of these, and each says so. `rekey` shows nothing: the write rides the act the person tapped.

- `key-changed`: "This device now gets a different key from your passkey than it did before. Studio cannot check or save your passkey's copy here. Keep a backup, and use a device that still opens it."
- `other-key`: "Studio cannot check this passkey's saved copy on this device. Open Studio on a device you have used before." It does not say which side is wrong, because this browser cannot know.
- The value's key check is another's and a pin exists: "This passkey's copy was not saved with the key this device gets from your passkey." Then "If you saved it on another device, that device and this one cannot share this passkey. Do not replace it." Then "Replace anyway".
- `no-key`: "This passkey gave Studio no key in this browser, so this browser cannot save to it. Keep a backup."
- No bytes, no pin, through another device: "This browser reached your passkey through another device. It can sign, and it cannot save to the passkey. Open Studio on the device that holds the passkey."

**Why a wrong-key device is not led to replace an honest value** (argued, by cases; measured on the model, K4, K4b and K5 e).

1. *A browser with no pin* is offered "Replace" only over a value that carries its own key check. An honest value written under another key carries that key's check. A blob writer who wants this browser to replace an honest value must put this browser's key check on the bytes it serves. It learns a key check only from a value written under that key. A browser with no pin that never wrote has left none anywhere. A browser's first write sets its pin, so a browser with no pin has never written this passkey from its present storage.
2. *A browser whose key changed* is stopped by its own pin before any byte is judged.
3. *A browser with a pin that equals its derived key* trusts a key that did, at least once, verify a value or write the first one. It reaches an honest value under another key only when two honest devices derive different keys and each wrote while the other's value was absent (an empty read before the value had arrived, 29.14). **Here "Replace" is not withheld, which the task asked for. It is put behind a second step, "Replace anyway", that says the other device may be honest.** Withholding it here would leave no browser able to recover a passkey from one junk write under a random key check. This case is not closed. See the limits below.

**Why the check lets no forged value pass** (argued; measured on the model, K5 a to e). `vouched` is reached only when the tag verifies under the key this read derived, and that key is the pinned one where a pin exists. The key check is compared before the tag and never in its place. A blob writer can:

- copy the honest key check over its own bytes: `value-mac`, refused;
- write a key check of its own choosing: `value-key`, refused;
- swap the key check on an honest value: the key check is under the tag, so the value now verifies under no key;
- seal a value under a key of its own: no reader of this passkey derives that key.

In none does anything pass. What the key check and the pin change is only which refusal is shown and whether "Replace" is offered.

**Why the commitment is not in the signed key history.** The task named that home for it. It is not taken, for five reasons.

- *It moves what must not move.* The key history's record format is in every link (32.8, rule 7). A new member changes the reader package, the schema and the link vectors.
- *It publishes a value derived from the PRF in every link.* Part 3 keeps PRF and everything derived from it out of links.
- *Epoch 0 is unsigned.* Its approval is optional (read, `authority.ts`) and the publisher id is the founding key's digest (read, 32.11 limit 5), so a commitment in epoch 0 is authenticated only by later signatures over it.
- *The record would need the key before it is signed.* A key-accept call cannot carry PRF (part 3). Where creation returns no result, adding a passkey would need a read before the record.
- *It guards a decision the pin already guards.* "Replace" is offered only to a browser that holds publications. Such a browser holds a pin unless it was restored from a file or lost its storage, and then the "no pin" rows withhold.

What the signed commitment would add is a tie-break for case 3: the key at creation would be the reference, and the device that differs would know it is the odd one. That is the reviewer's to weigh.

**Limits of this part, stated.**

- **A fresh browser cannot tell the two cases apart.** A blob writer can make every browser with no pin show `other-key`, by serving any bytes under a random key check. Today the same party can block a fresh browser with any junk (32.11, limit 2), and a fresh browser is offered no "Replace" either way (MP2-231). What is new is the wording, which is why `other-key` does not say this device is at fault.
- **A browser restored from a file, with no pin, cannot "Replace" junk under a random key check.** A browser that has ever verified a read can. If no such browser exists, that passkey's copy stays blocked until one does, or until the person adds a new passkey. A blob writer who writes once and leaves can cause this. Under 32.18 "Replace" recovered from a one-time block.
- **Two honest keys** (case 3). Neither device loses what its browser holds. The passkey holds whichever wrote last, and the two cannot share that passkey. Nothing in the product repairs this.
- **A roaming security key** always answers `cross-platform`. Under this rule it can never make the first save, though its PRF is the same wherever it is plugged in (recalled). It is one function in `platform.ts` (part 5) and unmeasured.
- **A passkey whose first key came through a path that differs** is caught only where the path is visible. A creation through another device sets no pin and writes nothing. A creation result that differs from later results is repaired by `rekey` in the creating browser, and is a dead end if that browser is gone first (above).

#### 3. PRF stays out of every ceremony whose assertion leaves the device

**The rule.** PRF is evaluated in `create()` and in reads. It is never asked in a `get()` whose assertion is kept: a head ceremony, a close, the account close, an authority approval or a key acceptance. It is not asked in a save that only writes either, because the bytes are fixed before the call, so the key the call returns could not have made them (32.18's question 6, measured, owner).

| Call (the table of MP2-224) | `prf` | Its assertion goes |
| --- | --- | --- |
| `create()` | **yes**, `eval.first` | nowhere: Studio keeps the public key and no attestation (read, `passkey.ts`, `Created`) |
| A read: sign-in, unlock, the read in front of a write, the settings "Save" read, "Check your passkey" | **yes**, with `largeBlob.read` | nowhere. It is verified in the browser and dropped. Under 32.18 it was stored in the value as the authorization. Now no read's assertion is stored anywhere |
| A head ceremony: publish, "Sign", an entry's delete, a share's first tap, a "Save" that signs | no | every share link |
| A close; Delete account | no | links; `/usage` |
| Adding or retiring a passkey, recovery at the gate | no | the key history, so every link |
| A save that only writes | no | nowhere |
| The probe page | its own input | nowhere |

- **Why, when the measurement is missing.** In CTAP 2 the `hmac-secret` output travels inside the signed authenticator data, encrypted, with the extension flag set (recalled, CTAP 2.1; not read today). A link would then carry different authenticator data for the same act. On Chromium's virtual authenticator the authenticator data was the same 37 bytes with flags `0x05`, with and without PRF, for the `internal` and the `usb` transport, and the client data had the same members (measured, virtual; the script is not committed, `prf-authdata.ts` in the run's scratch folder). That says nothing about iCloud Keychain or a hardware key. The rule holds whatever a device later shows, because nothing is gained by lifting it.
- **The link vectors and the head preimage do not move** (argued from 32.8, which this delta leaves as it is, and less). The head and close preimages, the challenge form of 31.1, `vectors/link.json` and `vectors/claim.json` are untouched. The request of every signing call is byte for byte today's. 31.4's table loses the row 32.8 added: the session challenge goes, and a read's challenge is 32 random bytes again. The key history loses the no-change record's writer; its verifier is as it was.
- **The model's check** (K9): a head ceremony's request has no `prf` member, nor has any other call of the third column that leaves the device, nor any write; the creation and the reads carry the one input; no request reads and writes. The extensions are built in `apps/web/src/studio/passkey-value.ts` (`createExtensions`, `readExtensions`) and attached in `passkey.ts` (`armCreate`, `armRead`, `armed`, `armWrite`). T-K3 pins both files when the delta is built: `prf` appears in `createExtensions` and `readExtensions` and in no other extensions object, as `vouched-scan` pins where `get()` is called.

**Can the PRF output, or anything derived from it, be learned from a link, a backup, a usage report or the stored value?**

- *A link, a usage report:* nothing. They hold assertions from calls that did not evaluate PRF, and the PRF result is a client extension output, outside everything an authenticator signs (read, study section 1.3).
- *A backup file:* nothing. It holds no value bytes, no key and no pin (read, `packages/core/src/backup/format.ts`; part 4).
- *The stored value:* the key check and one tag per value. Both are outputs of HMAC-SHA-256 under keys derived with different `info` strings, so neither helps find the MAC key or the PRF output unless HMAC-SHA-256 is broken (argued, the standard HKDF assumption). The party that can read the stored value sees both.
- *Local storage:* the pin, which is the key check again.
- *`toJSON()`*: a credential's `toJSON()` includes the PRF result in base64url (measured, virtual). Studio never calls it on a creation's or a read's credential, and never logs one (T-K4).
- *The provider itself.* The party of 29.1 can write the value and cannot use the passkey. This delta assumes that party cannot evaluate the PRF either. Whether a provider keeps the PRF secret under the same protection as the private key is read for Apple only ("available anywhere the passkey is available", study section 6) and measured nowhere.

#### 4. Readers with no passkey

| Reader | Today, on main | Under this delta |
| --- | --- | --- |
| Studio's sign-in (`gate.ts` `signIn`) | `unpackValue`, format 6 | `openValue` with the key the sign-in's own read derived. `held` is null, and `readBy` is found after step 5 from the key history the value carries |
| Core's merge (`merge.ts`, `value.merge`) | `unpackValue` | `openValue` through the host's key handle on the `SessionPort`. The key never crosses the port: the port gains `verify(input, tag)` beside `session()`, and the snapshot gains `keyCheck` and loses `generation` and `authorization`. **The memory of names** (32.18 N6) was kept for "the passkey the envelope names". This envelope names none, so it is kept for the passkey that was read: the snapshot's `credentialId`. Bytes that fail the tag move no memory and report `unknown` |
| The command-line tool | Reads no passkey value. It has no credential container and its store is the project directory (read: no `largeBlob`, `openValue` or `unpackValue` in `packages/cli/src`) | The same. Its host has no key handle, so `value.merge` answers `no-key` for any bytes, and its ceremonies carry `write: null` as today. The builder's brief sent it through `openValue`. It needs nothing |
| The operations bridge | Offers `value.merge` to page script with no tap, and strips `write` from every ceremony (read, `bridge.ts` `handOut`) | The same. A merge over the bridge verifies under the key of the passkey the tab last read, so a script can merge only bytes that passkey's holder wrote. That is rollback (limit 1). It sets no basis (W1). It moves the memory of names for that one passkey, which is advisory as before: it picks the line home shows and never whether a value is taken. An unsealed write is still not handed out (B1) |
| A backup file | Authenticated by nothing as a whole. A checksum detects damage, and signed objects inside are verified on their own (read, `backup/format.ts`) | **Unchanged, and not authenticated by this key.** A file must restore on any device, and a device that has the passkey may derive nothing useful before its first read. A restore still brings unsigned input that is shown before it is signed (29.8), with `vouchers` null (32.4, the writer's last row). So a file launders nothing. The file carries no pin |
| `openAsBackup`, the value read as a backup (MP2-231) | Built in unit 1 | **Removed.** Its two cases cannot arise: no value is refused only for its writer's standing (parts 7 and 8, N2) |
| The usage endpoint | Verifies head and close proofs only | Untouched. No call it verifies carries PRF |
| The link reader, the reader package | Never read a value | Untouched |
| `tests/e2e` helpers that decode a value (the ten of 32.13) | `unpackValue` | Each gets the key as Studio does: one `get()` with PRF in the page, on the virtual authenticator with `hasPrf`, then `openValue`. A helper that plants bytes keeps the envelope, as `provider.ts` does, or writes junk and expects the refusal |
| Core's test support (`support.ts`, `trust-support.ts`), `pack/vectors.ts` | Decode by hand | A software PRF secret per software credential, fixed in the fixtures, through the same derivation. `vectors/value8.json` records the synthetic PRF output of each vector and says it is synthetic |
| `tests/unit/vouched-scan.test.ts` | Pins the value module's exports and where `get()` is called | Also pins: no export reads a value without a key, and `prf` appears in `armCreate` and `armRead` only (T-K3) |

No helper keeps a decoder that skips the tag. A test that needs to look inside a planted value builds the body itself.

#### 5. The first visit and every prompt

**The first visit.** Where `create()` returns a PRF result and that result is known to be what reads return (part 2), the key exists after the first prompt. The passkey was made in this tab and holds nothing, so the basis is "this passkey, nothing held" with no read (design review 32b said as much of the basis). The first "Sign and publish" writes a vouched value. That is 2 prompts, with the first entry on the passkey at once, which is what F6 asked for and what 27.5 had. Creation returned a result on the owner's Mac in Chromium (measured, owner) and on the virtual authenticator (measured, virtual). Safari is not measured, so in Safari one read comes first until it is. So it does wherever creation is enabled and returns no result. The read and the write run from one tap: 3, as 32.18 has it.

**The key is kept in memory and nowhere else** (part 6). A reload, or a tab the phone discarded, keeps the unlock flag and the session record and loses the key. The next write runs a read first, from the same tap.

| Journey | Today (27) | Session key (32.18) | This delta |
| --- | --- | --- | --- |
| First visit, through the first entry | 2 | 3 | **2** where the creation's key is measured to be the read key (Chromium, owner's Mac); **3** elsewhere, Safari included until it is measured |
| A later entry: the read counts and this tab holds the key | 1 | 1 | 1 |
| A later entry: the read stopped counting | 1 | 2, one tap | 2, one tap |
| A reload or a discarded tab, then a publish | 1 | 1 where the stored session was kept; else 2 | **2, one tap, always** |
| A browser opened afresh, its first publish | 2 | 2, or 3 | 2, or 3 |
| A new browser, to list every entry | 1 | 1 | 1 |
| A new browser's first write | 1 | 1; 2 once after a sign-out | 1 |
| Share from the new browser | 0, or 1 once | the same, with the row above when the share signs | 0, or 1 once. The share's first tap signs with no PRF and writes under the key the sign-in's read derived |
| A second publication, through its first entry | 1 | 1, or 2 | 1, or 2 |
| Rename | 2 | 2 | 2 |
| Delete an entry, delete a publication, "Save" | 1 | 1, or 2 | 1, or 2 |
| Unlock | 1 | 1 | 1 |
| Adding a second passkey | 4 | 5 | **4** where the creation's key is used; 5 elsewhere |
| The Passkeys dialog's "Save" beside a stale passkey | 1 | 2, one tap | 2, one tap |
| Retiring a passkey | 1 | 1, or 2 from the retired passkey's session | 1 when this tab holds a key for a passkey that stays; else 2 |
| "Sign out other sessions" | none | 1, then a read and a write at the next save | **not offered** (part 6) |
| "Remove from this browser" | 0 | 0, with "Check your passkey" offered | the same |
| Delete account | 1 | 1 | 1 |

- **Rows that change against 32.18:** the first visit and adding a passkey fall by one where the creation's key is used; the reload row rises to 2 always; the sign-out row goes.
- **A call that signs and reads.** 32.18 folds Delete account into one prompt whose `get()` signs the close and reads the value. That call carries no PRF (part 3). When this tab holds the key for that passkey, the bytes are opened with it, as 32.18 has it. When it does not (a reloaded tab), the bytes cannot be judged. Studio then compares their name with the name it last took for that passkey. The same name: go. Any other: the warning, with the line "Your passkey holds a copy this browser has not checked.", "Check your passkey" (one read) and "Delete anyway". No second prompt is forced, and W7 stays true: this read sets no session.
- **Adding a passkey.** The key acceptance on the new passkey carries no PRF. The new passkey's key comes from its creation. Where that returned none, the read of 32.5 stays.
- **The tap check of 32.18 N1** gains one clause: this tab holds the key of the session the write names. A session's id is 16 random bytes the host draws at the read. It was the digest of the authorization.

**Platform beliefs, each behind one function** (`apps/web/src/studio/platform.ts`). Two are results the page reads, not beliefs, and they sit in the same file so no other file repeats them.

| Function | Answers | What follows |
| --- | --- | --- |
| `keyAtCreation(results)` replaces `createAuthorizesASession()` | The PRF result `create()` returned, or null | Null with `prf.enabled` true: the first write runs a read first. Null with `prf.enabled` false or absent: the passkey has no PRF |
| `creationKeyIsTheReadKey()` (new) is true for Chromium, false elsewhere | The result at creation is the result of every later read (measured, owner, Chromium on the Mac only) | False: the creation's result is not used, and the first write runs a read first. A `rekey` in this browser sets it false for this browser |
| `prfSupported(capabilities)` (new) | `getClientCapabilities()['extension:prf']`, asked before the "Create passkey" button is enabled | False: the unsupported line below, before any passkey is made |
| `keyThroughAnotherDeviceIsTheSame()` (new) is false | A key derived while the answer is `cross-platform` may differ from the on-device key | True, once measured for a path: that path may make the first write |
| `readAndWriteShareOnePrompt()`, `nextPromptNeedsNoTap()`, `sealsAtTheTap()` | As 32.18. The first two are now measured on both of the owner's devices | Unchanged |

**A provider with no PRF.** A passkey that returns no PRF result can sign, and its links work. It cannot hold a value Studio will read, because no tag can be made. Studio treats the copy as `unsupported`, exactly as it does a passkey with no large blob (27.6): it signs, it does not write, and the account menu says "This browser cannot save to your passkey. Keep a backup." A sign-in on a second device with such a passkey lists nothing. This does not narrow the set of providers by much: the large blob extension is the rarer of the two (recalled, not read today). The one known case of large blob without PRF is Safari 17 on iOS 17 and macOS 14, which has large blob and gained PRF in Safari 18 (read for PRF, study section 6; recalled for large blob). The owner's devices are past it.

#### 6. Theft by script running as Studio

**What changes against F1, exactly.** "Script running as Studio" is 32.11 limit 3's party: a cross-site scripting hole, or an extension with access to the site.

| | Session key (32.11 limit 3, 32.18 N3) | PRF-derived key, in memory, never stored |
| --- | --- | --- |
| With one tap | It swaps a prompt's challenge for the session challenge of its own key, and takes that key away | It reads the PRF result a read or a creation returns, and takes it away. It need change nothing: the result passes through page script on every read. It can also start its own read, which the person must confirm |
| With no tap, in a tab opened later, a locked tab, the probe page | It signs with the stored key for as long as the session record exists | **Nothing.** No key is stored, and every evaluation needs the person's confirmation (measured, owner: every call asked) |
| With no tap, in the tab that holds the key | Signs | Signs, if it can reach the key object. It cannot export it |
| A key at rest in the browser profile | Yes, until the session ends. Chromium's storage of it unverified | **None** |
| What the key signs | Any value, for any passkey of the publisher, while the authorizing passkey is active (limit 6) | Any value **on that one passkey**. A value under passkey X's key verifies only in a read of X (measured, model, K7, K12) |
| For how long | Until the passkey is retired, or sessions are signed out, on devices that read the record | **For as long as that passkey exists.** The key never changes |
| What ends it | "Sign out other sessions", which reaches a device only through a value any old write erases (N3), or retiring the passkey | Retiring that passkey, or deleting it at the provider. A value under its key is read only through that passkey, so once no device can use the passkey, no device reads such a value. No record has to reach anyone for that |
| What does not end it | Lock, Remove, Delete account, time | The same, and "Sign out other sessions", which does not exist |
| Delivering a forged value | A tap in a browser the script runs in, or the provider's help | The same |

**Rotating the salt through a signed record: not taken.** A record in the key history could name a new PRF input, and so a new key. Four reasons against.

- It inherits N3 whole: the record reaches a device only in the value, and a device that has not read it accepts the old key for ever.
- A device that is behind derives the old key and cannot open the value that carries the record. The new input would have to ride outside the tag, where a blob writer sets it, and that device would need a second prompt.
- It brings back the generation, N5's split, N7's budget and the unpredictable nonce.
- It ends nothing while the script still runs in a browser the person taps in (N3's own conclusion).

**Importing the key not extractable, and dropping the 32 bytes.** Done, because it is free.

- *It stops* script that arrives after the read from carrying the key away without a tap.
- *It does not stop* script that is present at a read, which sees the 32 bytes before Studio does.
- *It does not stop* use of the key in that tab by script that can reach the object.
- *It is not a defence against an extension*, which can wrap `navigator.credentials.get` before Studio loads.

**Keeping the key in memory only: recommended.** Storing the non-extractable key in IndexedDB, as unit 2 stores the session key, would make the reload row 1 again. It would also put a key that never expires at rest in the profile and in reach of any Studio-origin page with no tap. That is F1's parts 4 and 6 with no end short of removing the passkey. The cost of not storing is one more system prompt, inside a tap already made, after a reload. The owner can move this: it is one decision, and nothing in the format depends on it.

**The limit, in words the owner can accept or reject.** It replaces limit 3's session-key bullets.

> If hostile code runs in Studio while you confirm any passkey prompt that reads, it can copy a secret that belongs to that passkey and never changes. With that secret, and a way to write the passkey's saved copy (your provider's help, control of your provider account, or one more tap in a browser where the code runs), it can save anything as you. Every device that reads that passkey will take it as yours: entries appear, names change, deletions are applied, and your next publish signs over it. Lock, "Remove from this browser", Delete account and time do not end this. There is no "Sign out other sessions". The only end is to stop using that passkey: add a new one from a clean browser, retire the old one, and delete the old one from your password manager. Until you do, the secret works. It reaches that one passkey's copy and no other passkey's. What it had already caused an honest device to sign stays signed.

Against what the owner accepted in 32.18: the tap that loses the secret is the same kind of tap. The lever is gone, and the second review found that lever weak. Nothing is stored, nothing works without a tap in a later tab, and the damage is held to one passkey.

#### 7. More than one passkey

- **Each passkey's value is authenticated by that passkey's own key.** MP2-227 already had a passkey's value written only after a read of that passkey. Now it cannot be otherwise: a tab that holds X's key cannot make a tag Y's readers accept (measured, model, K7).
- **Adding a passkey: 4 prompts where the creation's key is used** (part 5): `create/0`, the key acceptance on the new one, the approval on the one in use, "Save to new passkey" under the new passkey's key on the basis "nothing held". 5 elsewhere.
- **Retiring a passkey.** Its value is on it and nowhere else. Devices that know the retirement do not unlock with it (27.11). Heads it signed or vouched for become unsigned, as today (32.4).
  - *F4 cannot recur.* A rotation cannot end on a refused value, because no other passkey's standing is in the new passkey's value.
  - *N2 cannot recur.* `retired-writer` was reached only by bytes moved between passkeys. Such bytes now fail the tag and are `unvouched`. `signed-out` does not exist. So there is no backup door to offer, and `openAsBackup` goes.
- **Limit 6 narrows.** "A session any active passkey authorized can vouch for anything" becomes: a value on passkey Y is written by a holder of Y. A second passkey is still trusted as the first is, for what it signs and for the `vouchers` its values carry.
- **A stolen key of a retired passkey** opens nothing on the passkeys that stay. It still serves a browser that has never seen the publisher, through the old passkey and the old key history (32.11, limit 5), for as long as that passkey can be used.

#### 8. Every finding, scored again

| Finding | Now | Why |
| --- | --- | --- |
| F1 script running as Studio | **Changed** | No stored key, no use without a tap in a later tab, nothing at rest, held to one passkey. Worse in one way: the secret is permanent and there is no lever short of removing the passkey (part 6). Still the owner's to accept |
| F2 a write kept the read fresh | Unchanged | The write discipline does not depend on how a value is authenticated. `readIsFresh` and `afterWrite` stand as built |
| F3 the basis named no passkey | Unchanged, and now also held by the key | The basis is still per passkey and set only by the host's read. A write on another passkey's key also fails every reader |
| F4 a rotation ended on a refusal | **Gone** | No value carries another passkey's standing (part 7). "Every read sets a basis" stays for the refusals that remain |
| F5 a replaced write whose browser is gone | Unchanged | Limit 4. Nothing here names the newest value |
| F6 the first visit | **Changed** | 2 prompts with the first entry on the passkey, where the creation's key is used (Chromium today). 3 elsewhere. No second form of anything |
| F7 a malleable signature | **Gone** | HMAC gives one tag for one input. The low `s` code goes. The name still leaves the tag out, so core names a write before the tap and any 32 bytes in the tag's place name the same value (K8) |
| F8 Chrome's write limit | **Changed** | 81 bytes, constant. 1,967 left of 2,048, against 1,440 offered (part 1). Real Chrome still unmeasured |
| F9 smaller gaps | Unchanged | The old tab on another device (`older-format`, now for 6 and 7), the refused large write, the bridge, "Replace" in an empty browser and limit 7 are as they were |
| N1 an armed write outlives its read | Changed in one sequence | Sealing at the tap, the mirror and the commit check stand. The sign-out in another tab cannot happen. The tap also checks that this tab holds the key |
| N2 the backup door | **Gone** | Neither refusal exists (part 7) |
| N3 the sign-out record travels only in the value | **Gone as a finding, kept as a fact** | There is no sign-out. A retirement record still travels only in the value, as before section 32. Part 6's end does not depend on it |
| N4 the port is one call | Unchanged | One snapshot, plus a `verify` that takes no key across the port |
| N5 one record, two generations | **Gone** | No generation. `relateHistories` by whole certificate is built and stays: it is stricter than record hashes and costs nothing |
| N6 the skip rule | **Gone** | It existed so that a record read since could not turn this browser's own value into a refusal. No record changes a tag's verdict. The memory of names stays, for the lines of MP2-228 only |
| N7 the sign-out budget | **Gone** | No no-change record is written. `SIGN_OUT_RESERVE` and `beginSessionSignOut` go |
| N8 what counts as activity | Unchanged | `ACTIVITY_EVENTS` as built |
| N9 the first large write on Chromium | Changed | The same refusal and the same "Save". The envelope leaves 1,967 bytes, so a first value fits more often |

**New with this delta**, for the reviewer to score: the wrong-key cases of part 2 and their four limits; the provider with no PRF (part 5); the reload row (part 5); the permanent secret (part 6).

#### 9. The code on main, file by file, and the plan for the switch

Nothing of section 32 is wired, so what is not used is removed and no second form is kept. F6's lesson applies: a form in the format is a form every reader checks for ever.

| File on main | Keeps | Changes or goes |
| --- | --- | --- |
| `packages/protocol/src/v2/session.ts` | `valueDigest` and `valueNameOf` (new layout), `relateHistories`, `sameBytes`, `NO_VALUE` | Goes: `Authorization`, `sessionChallenge`, `sessionGenerations`, `sessionGeneration`, `FIRST_GENERATION`, `encodeAuthorization`, `sessionIdOf`, `sealValue`'s low `s`, `readEnvelope`, `assertionVerifies`. New: `macInput`, `sealValue(keyCheck, previous, tag, stream)`, `readEnvelope(value, key)`. The file is renamed `value-key.ts` |
| `packages/protocol/src/v2/value.ts` | `encodeValueBody`, the format 7 body with `vouchers` (it becomes format 8's body), `VouchedValue.authorizedBy`, `Held`, `packValue`'s third argument | `openValue` takes `key` and `readBy` and runs part 1's table. Goes: `openAsBackup`, `BackupInput`, the refusals `authorization-*` and `session-signature`, `VouchedValue.generation`. `ENVELOPE_FORMAT` is 8 |
| `packages/protocol/src/transition.ts`, `packages/protocol/src/index.ts` | Everything from before unit 1 | Goes: `beginSessionSignOut`, `SIGN_OUT_RESERVE`, `signOutsLeft`, and their three exports |
| `packages/protocol/src/v2/index.ts` | The exports of `openValue`, `encodeValueBody`, `relateHistories`, `valueDigest`, `valueNameOf`, `NO_VALUE`, `sealValue`, and the value types | Goes: the exports of `openAsBackup`, `BackupInput`, `AUTHORIZATION_BYTES_MAX`, `FIRST_GENERATION`, `encodeAuthorization`, `sessionChallenge`, `sessionGeneration`, `sessionIdOf`, `valueSigningInput`, `Authorization`. `envelopeBytes` becomes the constant 81 |
| `factory/protocol-v2/es256.ts` | It as it was before unit 1 | `signRaw` and `der` were exported for `pack/value7.ts` only. The exports go with it |
| `packages/protocol/test/v2/json-schema.test.ts` | | Its `value7.json` line names `value8.json` |
| `packages/core/test/v2/vouched.test.ts` | T19's first half: a head vouched through two passkeys is unsigned once either is retired | T19's second half, the passed generation, goes. G1 (the sign-out) and R3 (`openAsBackup`) go, still marked failing. R1 is rewritten: a rotation ends on a value the new passkey's key opens. The rest stand |
| `factory/protocol-v2/pack/value7.ts`, `vectors/value7.json`, `test/v2/value7.test.ts` | Nothing | **Deleted.** `pack/value8.ts` writes `vectors/value8.json`: one vector for each refusal of part 1, a moved value, a swapped key check, a format 6 and a format 7 value, each with its synthetic PRF output |
| `packages/protocol/test/v2/session-model.ts`, `value-session.test.ts` | `lineageOf`, `readIsFresh` and their tests (M11, M15, M16, M16b) move to the new model's test file | The envelope tests are replaced by `value-key-model.ts` and `value-key.test.ts`, which this change adds |
| `packages/core/src/deps.ts` | `SessionPort` as one call | `SessionSnapshot` loses `generation` and `authorization`, gains `keyCheck`. The port gains `verify(input, tag): Promise<boolean>` |
| `packages/core/src/v2/standing.ts` | `standingOf`, `vouchersFor`, `vouchedFrom`, the writer's table | `History` and `Vouched` lose `generation` |
| `packages/core/src/v2/lineage.ts` | All of it | `taken` in the memory is no longer read by a skip rule |
| `apps/web/src/studio/session.ts` | `readIsFresh`, the constants, `ACTIVITY_EVENTS`, `afterRead`, `afterWrite`, `beforeLeaving`, the mirror, the channel, the store, the tap check | The record loses `key`, `authorization` and `generation`. The key lives in a module variable of the tab. New: the pin, `judge`, `pinAfter`. `PendingRead` goes: a read needs nothing made before it |
| `apps/web/src/studio/platform.ts` | `chained`, the focus handling, three functions | `createAuthorizesASession` is replaced as part 5 says; three functions are new |
| `apps/web/src/studio/passkey-value.ts` (not part of units 1 and 2) | | At the switch: `createExtensions` and `readExtensions` gain `prf`; its header comment "No key, no secret" is corrected |
| `tests/unit/session.test.ts`, `platform.test.ts`, `packages/core/test/v2/standing.test.ts`, `vouched-scan.test.ts` | Their cases for what is kept | Cases for the key pair, the generation and the authorization go; the pin, `judge` and the `prf` scan are added |

**The revised plan.**

| Unit | What | Check |
| --- | --- | --- |
| 1b. Protocol | The table's protocol rows. The package's verdict equals the model's on every vector | T-K1, T-K2. `bun run check`, `bun run test` |
| 2b. Core and Studio, parts nothing calls | The table's core and Studio rows | T-K3, T-K4, T-K5, and the unit tests kept |
| 3. The switch, one commit | 32.13's unit 3 with these differences. Out: `publisher.signOutSessions`, `value.openAsBackup`, the lines for `retired-writer` and `signed-out`, the Passkeys dialog's sign-out, the session challenge in `armRead`. In: `prf` in `armCreate` and `armRead`; the key from a creation and from each read; the pin and part 2's lines; the `no-key` copy; the name comparison in Delete account; `prfSupported` in front of "Create passkey" | 32.13's list without T15, T16 (both in `value-session.test.ts`), T19's generation half, G1, G1b, N2a, N5a, N6a, N6b, N7a, R3. With T-K6 and T-K7. The journeys run on a virtual authenticator with `hasPrf` |
| 4. Review and device | A non-author review of this subsection before unit 1b, then of the units. The owner's run of part 10 | Findings closed; results recorded |

A non-author attacks this subsection before unit 1b starts. The author cannot certify it.

#### 10. Recommendation

**Build the PRF-derived key**, as parts 1 to 7 describe, in place of the session key. Not the session key as designed, and not the fallback of 32.14.

- It removes the stored key, 409 to 518 bytes of every value, the first visit's third prompt on the one browser measured, and every part of the design the second review found fragile: the generation, the sign-out, the backup door and the skip rule.
- It closes the same planting that section 32 closes, by the same test: a party that can write the value and cannot use the passkey makes nothing pass.
- Against 32.14, it keeps what section 32 was chosen for: the newest act is on the passkey at once and the body cannot be rearranged.

**The strongest argument against it.** The session key rests on nothing a provider must get right beyond what the product already uses: a signature and a large blob. This rests on every provider returning one PRF output for one passkey on every device and every path, for ever. That is documented by nobody, known to fail on one path, and measured once, in one direction, on one pair of devices, with one passkey. Where it fails the product is safe and unusable: that device cannot open the passkey's copy at all, and part 2's rules are new, intricate and unreviewed. And the secret a hostile tap loses is permanent, where the owner accepted F1 with a lever.

**The one device measurement that would most change it:** the same fingerprint for a passkey **made on the iPhone** and read in Safari on the Mac. It is the opposite direction to today's run, it is the direction a person who starts on a phone takes, and it is the direction in which the value once failed to arrive (29.14).

**The optional owner run:** the full `/prompts` list in Safari on the iPhone, then its link in Safari on the Mac.

| Outcome | What it changes |
| --- | --- |
| Creation in Safari returns a result equal to its later reads, and the Mac shows the same fingerprint | `creationKeyIsTheReadKey()` becomes true for Safari, and the first visit is 2 prompts on the owner's phone. The recommendation is as firm as two directions can make it |
| Creation in Safari is enabled and returns no result | The first visit on the phone is 3, as under the session key. The bytes, the missing stored key and the removed machinery still decide for this delta |
| Creation in Safari returns a result that differs from the same passkey's later reads | `creationKeyIsTheReadKey()` stays false for Safari, and every passkey made there reads once before its first write: 3. Nothing else changes |
| The Mac shows a different fingerprint through its own copy | **The recommendation reverses.** The session key as designed is built, from units 1 and 2 as they stand |
| The Mac answers only through the phone, and the fingerprint differs | The known QR mismatch. Nothing changes. Part 2's `cross-platform` rows are the answer |
| PRF is not enabled at creation in Safari | The recommendation reverses for Safari, and so for the product |

#### Checked against the web guidance guides

The owner asked that this delta be checked against the `modern-web-guidance` guides (skill version `2026_11_16-268fb9ea`, retrieved 2026-11-24). They assume a server that stores accounts, issues options and verifies responses. This product has none: the browser builds its own options and verifies its own assertions against a key history it holds. None of the guides mentions an extension, PRF or the large blob, so the mechanism itself is checked against nothing there.

| Guide | What applies | What it changed |
| --- | --- | --- |
| `passkeys` | "DO NOT derive `rpId` from `window.location.hostname` on the client"; "applications MUST NOT use AAGUID for cryptographic security or access decisions". The server-side library list does not apply | Nothing. Studio's RP id is `profile.rpId`. Part 2 uses no provider identity. It uses `authenticatorAttachment` only to withhold, never to grant |
| `passkey-registration` | "call `PublicKeyCredential.getClientCapabilities()` and disable the \"Create passkey\" button if … not available"; "`NotAllowedError`: The user cancelled or timed out"; "Specify `userVerification: \"preferred\"` or `userVerification: \"required\"`" | **Added `prfSupported()`** in front of "Create passkey" (part 5). `excludeCredentials`, the server verification and `signalUnknownCredential` after a failed server check do not apply: there is no account to duplicate and no server to fail. Exclusion is no guard on iOS in any case (measured, owner, 2026-11-23) |
| `passkey-authentication` | "Specify an empty array `[]` for `allowCredentials`. This requests discoverable credentials"; cancel and abort handled quietly | Nothing. The sign-in is discoverable, and PRF's `eval` needs no allow list (measured, virtual). The conditional (autofill) flow and the 404 signal do not apply. The guide's `userVerification: "preferred"` loses to this product's `required`: PRF and the large blob write both need verification |
| `passkey-reauthentication` | "Populate the `allowCredentials` options array with … all registered credential IDs for the signed-in user"; "If a valid passkey of a different user is returned, authentication MUST be rejected" | Nothing. Unlock and every read in front of a write name the publisher's credential ids (`armRead`), and the read's assertion is verified against the key history. This is where `readBy` comes from (part 1) |
| `passkey-management` | "Always feature-detect Signal API methods before invoking them"; ids "MUST be valid unpadded Base64URL-encoded strings"; a deleted credential is reported so the password manager can drop it | **Sharpened part 6's end.** "Delete it from your password manager" is something Studio can ask for: after a retirement is saved, `signalUnknownCredential` for the retired credential, as `delete-account.ts` already does. Whether a provider acts on it is theirs. `signalAllAcceptedCredentials` is per user id, and here each passkey has its own user handle, so it adds nothing |
| The JSON parsers and `toJSON()` (all four) | `parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON`, `toJSON()` exist to carry options from and responses to a server | **Added a rule** (part 3, T-K4): never `toJSON()` a creation's or a read's credential. It serialises the PRF result (measured, virtual). Studio builds binary options and has nowhere to send a response |
| The guides' `err.name` switches | Cancel and abort by name | They stand for a cancel. They lose to 32.18's rule wherever an engine's refusal is told from a cancel: no logic there depends on an error's name. A missing PRF result is not an error at all. It is an absent member, and is `no-key` |
| `digital-signatures` | Would bear on a signing key pair against a MAC | **Not retrieved.** The tool gates it as a volatile feature that needs the owner's opt-in (`npx modern-web-guidance@latest set-allow-volatile-features`), and this run did not opt in. Part 1 chooses HKDF and HMAC-SHA-256, which are Baseline and need no guide. If the reviewer wants a derived signing key weighed against this guide, the owner runs that command first |

#### What this subsection replaces, if accepted

| Place | Said | Now |
| --- | --- | --- |
| 32.9 ruling 1 | The session key, not a MAC under the PRF output | The MAC under a key derived from the PRF output |
| 32.1 | Session key, authorization, generation, envelope | A key per passkey, derived at each read; no authorization; no generation; the envelope is the key check, `previous` and the tag |
| 32.3, MP2-220, MP2-221 | Format 7, the authorization, the session challenge | Format 8 (part 1). A read's challenge is 32 random bytes |
| 32.4 | `vouched: { keys, generation }`; the reader adds the envelope's key | `vouched: { keys }`; the reader adds the key of the passkey it read |
| MP2-223 | A stored session with a key pair and an authorization | A stored record of the read, and a key in the tab's memory |
| MP2-229, 32.18 N3, N5, N7 | The generation and "Sign out other sessions" | Removed |
| MP2-231, 32.18 N2 | `retired-writer`, `signed-out`, "Open as a backup" | Removed. Part 2's verdicts and offers |
| MP2-226 | Eight steps over the authorization | Part 1's table |
| MP2-228 first row, 32.18 N6 | The skip rule | Removed |
| MP2-225; 32.18's `createAuthorizesASession` | First visit 3 | 2 or 3 (part 5) |
| 32.11 limit 3, the session-key bullets; limit 6; limit 8 | The session key's exposure; any passkey's session vouches for anything; the sign-out is spent | Part 6's limit; part 7; removed |
| 32.6, the cost tables | 490 to 599 bytes | 81 bytes |
| 32.8 and 32.16's prompt tables as 32.18 restated them | | Part 5's table |
| 32.13 | Units 1 to 3 | Part 9 |
| 32.14's comparison table, the session-key column | | Read with parts 5 and 6: no key outside the passkey at rest, no revocation lever, first visit 2 or 3 |

**Least sure, in order.**

- That one PRF output per passkey holds on the owner's own devices in the other direction, and on any provider at all beyond today's pair.
- Part 2's case 3 and the restored browser that cannot "Replace": whether leaving them as stated limits is better than a signed commitment that moves the key history.
- The `cross-platform` rule, which shuts a roaming key out of the first save on a guess about the QR path.
- `rekey`, added after the first draft: that "exactly this browser's own last write, by name" leaves no way to move a pin that should stay.
- That the owner will take a permanent secret with no lever for the lever the second review found weak.
- That memory only is the right home for the key, at 2 prompts after every reload on a phone.
- Whether a real provider's authenticator data changes under PRF. The rule of part 3 makes the answer not matter, and it is still not known.

### 32.20 Design review 32c and the owner's rulings (2026-11-24, before unit 1b)

The owner accepted 32.19 after the device runs and the third review. This subsection applies the review's changes C1 to C11 with the coordinator's rulings. **Where it disagrees with 32.19, this subsection holds.** Its last table lists each statement it replaces. The model (`packages/protocol/test/v2/value-key-model.ts`) carries the rule as amended, and its tests include the review's counterexamples.

**Staging is the first real measurement.** The owner's two devices have shown one key in one direction, for one passkey. So the wrong-key screens are built to be safe on a real phone: each names the problem, leads with a backup, and none erases anything in one tap.

#### The pin has a lifecycle (C8, C1, C3)

```ts
type Pin = { check: Uint8Array; provisional: boolean };   // per passkey, beside the other local keys; a blob writer cannot touch it
```

- *Provisional* means: no read in this browser has yet verified a value under this key. It is evidence of one result only.
- *Confirmed* means: a read here verified a value under it. A confirmed pin never moves.

| Event | Pin before | Pin after |
| --- | --- | --- |
| A creation here returned a result, from the device's own authenticator or a roaming key (below) | none | this key, provisional |
| A read's value verified (`vouched`) | none, or this key | this key, confirmed |
| A read's value verified, and a provisional pin held another key, and the answer is the passkey's own authenticator | another key, provisional | the read key, confirmed |
| `rekey`: the same disagreement, over nothing or over this browser's own last write | another key, provisional | the read key, provisional |
| The same disagreement, over any other bytes | another key, provisional | the read key, provisional. The read is then judged under it |
| This browser's first committed write to a passkey with no pin (an empty passkey, or a "Replace" under C2) | none | this key, provisional |
| Anything else | any | unchanged |
| "Remove from this browser", Delete account | any | removed |

`pinAfter` is the one function that moves it. A test pins every row (T-K5).

#### The rule, as amended

`judge` takes one more fact, `holds`: this browser holds a publication of this publisher. `opened` tells an older format (first byte 6 or 7, or any other byte that is not 8 to 31) from a newer one (9 to 31).

| The read | Verdict | May write this passkey | "Replace" |
| --- | --- | --- | --- |
| No PRF result, or the read's assertion lacks user verification (C7) | `no-key` | no | withheld |
| A **confirmed** pin, and the derived key differs | `key-changed` | no | withheld |
| A provisional pin, the derived key differs, and the answer came through another device | `key-changed` | no | withheld |
| A provisional pin, the derived key differs, the passkey's own authenticator answered, and the passkey holds nothing or exactly this browser's last write | `rekey` | yes, under the read key | this browser's own write is written again |
| The same, and the tag verifies under the read key (C1) | `vouched` | yes | as today |
| The same, over any other bytes (C1) | judged by the rows below, under the read key as a provisional pin | | |
| The tag verifies | `vouched` | yes | as today |
| No bytes, and a pin | `empty` | yes | nothing to replace |
| No bytes, no pin, the passkey's own authenticator | `empty` | yes | nothing to replace |
| No bytes, no pin, through another device | `empty` | no | nothing to replace |
| Another key's check (`value-key`), under a **confirmed** pin | `unvouched` | no | "Replace anyway", behind a second step |
| Another key's check, under a provisional pin or none (C3) | `other-key` | no | **withheld** |
| This reader's key check and a failed tag (`value-mac`) | `unvouched` | no | offered, where publications are held |
| An older format or malformed bytes, and a pin | `unvouched`, shown as `older-format` or `unreadable` | no | offered, where publications are held |
| An older format or malformed bytes, no pin, the passkey's own authenticator, publications held (C2) | the same | no | **offered** |
| The same, through another device, or with no publication held | the same | no | withheld |
| A newer format (9 to 31) | `unvouched`, shown as `newer-format` | no | withheld: a newer Studio wrote it |

- **What C1 closes.** A creation's key that reads do not return no longer ends in a false `key-changed`. A value that verifies under the read key is taken, whatever a provisional pin said. Authenticity never depended on the pin.
- **What C3 closes, and what it costs.** One empty read no longer moves a wrong-key device to "Replace anyway" over an honest value. The cost: a first writer whose pin is still provisional is not offered "Replace anyway" over junk under a foreign key check, until one of its reads verifies. A longer sequence still reaches "Replace anyway": the party must serve the device its own value once, then the honest one. That is stated, not closed.
- **What C2 closes: the rollout.** Nothing is live, and a tab or a staging passkey may still hold format 6 or format 7 bytes. A browser of this build that holds publications reads `older-format` with the line "An older Studio saved to this passkey. Reload Studio on your other devices." and "Replace". Its write sets a provisional pin. A browser that holds nothing is told "Open Studio on a device that has your publications." (MP2-231's rule stands: `value.overwrite` refuses `nothing-held`.)
- **No "Replace" is one tap.** "Replace" always opens the confirmation it has today (29.9). "Replace anyway" adds a step in front of that.

#### Who answered (C11)

`judge` asks whether the passkey's own authenticator answered. That is true when the credential the browser returned says `platform`. It is also true for a roaming key this browser made: a credential whose creation here reported only `usb`, `nfc` or `ble` transports can never be reached through another device. So a security key added in the Passkeys dialog sets a provisional pin at its creation and can hold a copy. A `cross-platform` answer for any other credential is "through another device". The mapping is one function in `platform.ts`, `ownAuthenticatorAnswered(attachment, madeHereAsRoamingKey)`. Unmeasured: the transports a real security key reports, and whether its PRF is the same in every port.

#### What the person sees

Every line below says nothing here is lost, because nothing is. Words are in the house style and are listed again when built.

| Verdict | Line | Offers, in order |
| --- | --- | --- |
| `key-changed` | "This device no longer gets the key it used for your passkey's saved copy. Nothing in this browser is lost." | "Back up", "Add a new passkey" |
| `other-key`, publications held | "Studio cannot check this passkey's saved copy on this device. Nothing in this browser is lost." | "Back up", "Add a new passkey" |
| `other-key`, nothing held | "Studio cannot check this passkey's saved copy on this device. Open Studio on a device you have used before." | none |
| Another key's check under a confirmed pin | "This passkey's saved copy was made with another key." | "Back up", then "Replace anyway". Its step says: "Open Studio on another device first. If it cannot open this copy either, replace it." |
| `no-key` | "This passkey gave Studio no key in this browser, so this browser cannot save to it. Keep a backup." | "Back up" |
| No bytes, no pin, through another device | "This browser reached your passkey through another device. It can sign, and it cannot save to the passkey." | none |

- `key-changed` is shown only under a confirmed pin, or a provisional one reached through another device. So a screen never tells a person their device's key changed on the strength of a creation result alone.
- "Add a new passkey" is the way out when no device opens the copy (D1): the new passkey's value is written under its own key from this browser's state.

#### Limits added or restated

- **D1. A key that changes for every device.** If a passkey's PRF output changes everywhere (a provider change, a moved passkey, a restored keychain), its saved copy can be opened by no device and replaced by none. Pinned browsers read `key-changed` and others `other-key`. What the browsers hold is kept. What only the passkey held is lost. The way out is "Add a new passkey". Whether any provider does this is not measured. Stability over time and across a system update joins the measurements that would reverse the recommendation.
- **D5. The end of a stolen key is deletion at the provider.** 32.19 part 6's limit ends: "The only end is to delete that passkey from your password manager on every device. Retiring it in Studio is a step toward that and not the end: a browser that has never seen you can still sign in with the old passkey and take what the stolen key wrote. Studio asks your password manager to drop the passkey and cannot confirm that it did. First remove the hostile code from every browser you tap in, or the new passkey's secret leaks at its first read." After a retirement is saved, Studio calls `signalUnknownCredential` for the retired credential where the browser has it, and shows: "Delete the old passkey from your password manager on each device. Studio cannot check that it is gone." N3 is therefore moved into this limit, not gone.
- **D6. The key is in memory only.** It is not stored. A reload, or a tab the phone discarded, costs one read before the next write, run from the same tap. The owner can move this later; nothing in the format depends on it.
- **The signed commitment stays out** of the key history. It is to be revisited after the device measurements: if any own-copy path shows a second key, each passkey's key check goes into its key-accept record.

#### A backup carries a head held vouched, and no vouch

The wrong-key screens lead with "Back up". Before this change a backup refused a publication whose head came from the passkey with no proof (`backup-log-unsigned`: "waits for its next signature"). On a second device every head is like that, so "Back up" would have failed exactly where it is offered first.

- **The rule.** A backup carries a publication whose head is proven or vouched. The refusal stays for a head that is neither.
- **The file carries no vouch.** `vouched` is stripped when the file is written, and the file's reader sets it to null whatever the file says. The file carries no pin and no memory of a passkey's values either.
- **So a restore never raises standing.** A head that was vouched in the browser that made the file arrives unsigned in the browser that restores it, unless its own proof is in the file and counts. It is listed as unsigned input and shown before anything signs it (29.8). A test holds this: export from a browser whose heads are vouched, restore into another, and no head there is vouched.
- **A host that may not write a passkey answers a budget of 0 for it** (`no-key`, `key-changed`, `other-key`, an empty passkey reached through another device). Core then signs without a write and the copy is `unsupported`, exactly as for a passkey with no large blob. Without this every prepare would answer `read-needed`, and such a device could not sign or share at all.

#### Smaller changes

- **C4 (D7). Delete account's keyless comparison is over whole bytes.** A name leaves the tag out, so a copy with a broken tag has the honest value's name. When the tab holds no key, the bytes the account close's call read are compared, by a SHA-256 of all of them, with the value this browser last took or wrote for that passkey. Equal: go. Otherwise the warning of 32.19 part 5.
- **C6 (D8). No Studio subdomain, and no related-origins file.** A PRF result carries no origin. Any origin allowed to use Studio's relying party id could ask for the key. So while values are keyed by PRF: nothing is served from a subdomain of the Studio hostname, and no `/.well-known/webauthn` file is published. A unit test scans the app's routes and static files for such a file and the deploy configuration for a subdomain of the Studio host (T-K8). The reader's origin is the parent domain and cannot claim the id.
- **C7 (D9). The key is derived only from an assertion with user verification.** A PRF result from a call whose authenticator data lacks the UV flag is dropped, and the read is `no-key`. It is never `key-changed`.
- **C9. The tap check runs after the chained read.** After a reload the tab holds no key at the tap. The tap runs the read, which supplies the key, then the check of 32.18 N1 with the clause "this tab holds the key", then the seal.
- **C10.** The model's comment is corrected: the PRF input separates purposes at the authenticator, and the HKDF `info` separates the MAC key from the key check. The salt separates nothing.
- **T-K7 is corrected.** It asserts what the rule gives: a second authenticator whose PRF differs lists nothing, is offered no "Replace" while its pin is provisional or absent, and leaves the first device's value unchanged.

#### The port, and who reads

```ts
// packages/core/src/deps.ts. The key never crosses the port.
type SessionSnapshot = {
  readonly id: string;             // 16 random bytes the host drew at the read, base64url
  readonly credentialId: string;   // the passkey that was read
  readonly keyId: Digest;
  readonly keyCheck: Uint8Array;   // which key this tab holds for that passkey
  readonly digest: Uint8Array;     // the basis
};
type SessionPort = {
  session(): SessionSnapshot | null;                               // null: no session, no key in this tab, or the read no longer counts
  verify(input: Uint8Array, tag: Uint8Array): Promise<boolean>;    // under the key of the current session
};
// packages/protocol: the one reader.
type ValueKey = { keyCheck: Uint8Array; verify(input: Uint8Array, tag: Uint8Array): Promise<boolean> };
openValue(bytes, { profile, held, key, readBy })
//   readBy(activeKeys): the key id of the passkey that was read, or null when it is not among the keys given.
//   Core answers from its snapshot. Sign-in answers by verifying its own assertion against those keys.
```

- A prepared write is `{ session, previous, stream, name }`, as 32.18 N1 has it. The host adds the key check and the tag at the tap. The name covers the key check, so core computes it from the snapshot's `keyCheck`.
- `judge` and the pin are the host's. Core's `value.merge` is told nothing of them: the host calls it only for a read whose verdict lets bytes be opened, and reports the other verdicts itself.

#### What this subsection replaces

| Place | Said | Now |
| --- | --- | --- |
| 32.19 status | A proposal | Accepted, amended here |
| 32.19 part 2, the pin | A key check, "provisional" only for a creation, set once | `{ check, provisional }` with the lifecycle above; a first write's pin is provisional too |
| 32.19 part 2, the rule's table and `judge` | As reviewed | The table above (C1, C2, C3) |
| 32.19 part 2, "What the person sees" | Five lines | The table above; `key-changed` and `other-key` lead with "Back up" and "Add a new passkey" |
| 32.19 part 2, "A roaming security key … can never make the first save" | A stated limit | A roaming key made here sets its pin (C11) |
| 32.19 part 5, "Studio then compares their name" | By name | By all bytes (C4) |
| 32.19 part 5, the tap check | "this tab holds the key" | The same, run after the chained read (C9) |
| 32.19 part 6, the limit's last sentences; "No record has to reach anyone" | Retirement or deletion ends it | Deletion at the provider ends it; Studio cannot confirm it (C5) |
| 32.19 part 8, F9 "Unchanged"; N3 "Gone as a finding" | | F9: the older format is replaceable under C2. N3: moved into part 6's end |
| 32.19 part 1, `openValue(bytes, { profile, held, key, readBy })` with `readBy` a key id | A key id | A function over the active keys, so sign-in and core use one reader |
| 32.19, T-K7 | "Replace" is absent | As corrected above |
| 32.18's last table, "restated as measured (32.19)"; 32.19's "32.20" | | The measured prompt table is 32.21 |

**Tests this subsection adds.** T-K5 pins every row of the pin's lifecycle and the rule's table against the model. T-K8 is the scan of C6. The model's tests gain the review's counterexamples X1 to X6 as closed cases, and its invariant over every input.

### 32.21 As built: the PRF-derived key (2026-11-24)

**Status: built and switched in one commit; not reviewed by a non-author; not run on any device.** Every claim below is one of: *run* (unit and integration tests, software keys and synthetic PRF outputs, in Bun), *journey* (headless Chromium 1243 with its virtual authenticator, the synthetic large blob, and a synthetic PRF where a credential is copied between browsers), or *read*. None of it is a real passkey, provider, sync, Safari or phone. Staging is the first device evidence.

#### What is built

- **Protocol.** Value format 8 (`packages/protocol/src/v2/value-key.ts`, `value.ts`). `openValue(bytes, { profile, held, key, readBy })` is the one reader and reads nothing without a key. Format 6, `unpackValue` and `encodeValue` are gone. `vectors/value8.json` holds 33 vectors under synthetic PRF outputs: every refusal, the moved value, the swapped key check, formats 6, 7 and 9, and the eight base cases the old `value.json` held. The model and the package agree on each (*run*). No link, head preimage, reader package or `/usage` code changed, and no other vector file moved (*run*: the generators were rerun and `git status` showed none).
- **Core.** `value.merge` goes through `openValue` under the key of the host's session (`v2/merge-value.ts`). A head a vouched value lists `vouchers` for is taken vouched. A vouch is stored with the head it is about and counts only for that head (`ports/log.ts`, `v2/identity.ts` `standingOfState`), so any path that changes a head drops it by construction. A write is prepared, never sealed: `{ session, previous, stream, name }`. No write is prepared without the host's session for that passkey (`read-needed`), and a commit under another session is `session-changed`. No save is offered to a passkey other than the one this browser signs with when the copy is `ahead` and the session's basis (what the read of that passkey found) is bytes this browser neither took whole nor wrote (`untaken` in `v2/value.ts`, build review 32 M1). The copy state is one value for every passkey, so the basis and the per-passkey memory of names decide which passkey's read left it `ahead`. A passkey that held nothing is never refused, and "Keep these" (`value.overwrite`) clears `ahead`, so the person's choice still opens the save (*run*, `trust-save-other.test.ts`).
- **Studio.** `read.ts` is every passkey read from start to finish: the key from the read's PRF result, the pin, `judge`, the session, then the merge. `pin.ts` holds `judge` and `pinAfter`, equal to the model on every input (*run*, T-K5). `session.ts` keeps the key in memory only. `act.ts` runs a needed read and its act from one tap. The Passkeys dialog's "Save" applies `stops` (read.ts, as an act does) to its read, and makes no write when core then offers none (build review 32 M1). A merge that throws ends the session and reports `refused`, so neither that tap nor a later one writes over bytes it never took (L1, *run*, `tests/unit/merge-failure.test.ts`). `platform.ts` holds every platform belief. PRF is asked only in `create()` and in reads (*run*, a scan).

#### Where the build departs from 32.18 to 32.20

**Rows 1 and 2 go against rulings the coordinator gave for this build, and both are accepted for staging.** Row 1: the ruling was "a reload costs a read before the next write, run from the same tap as one act". The one-tap alternative, a review drawn from a local compile before the read so that one tap can read and then sign, is not built; it is an open decision for the owner after the phone is measured. On the owner's iPhone, where the creation's key is not yet trusted, row 1 means three taps for the first entry and two after every discarded tab. Row 2: the ruling was N1's "every armed ceremony is withdrawn when the session changes". What N1 closes is now held by three checks: the tap check before any prompt, the seal (which refuses a write prepared under another session), and core's commit (`session-changed`). It is a named item for the independent review.

| # | The design said | Built | Why |
| --- | --- | --- | --- |
| 1 | A reload, then a publish: 2 prompts from one tap (32.19 part 5) | **Two taps** in Publish: "Check passkey", the review, then "Sign and publish". One tap only when the review on the screen before the tap is exactly what the new preparation would sign. Home's "Sign" and "Save", an entry's delete and settings' save stay one tap | MP-PUB-007: the entry list is on the screen before authorization. After a page load no review exists until the read |
| 2 | "A tab that hears a change of session id, or an end, withdraws every ceremony it has armed" (32.18 N1) | A session change withdraws nothing. Each tap checks the session first and reads when it is gone, lapsed or changed. Another tab's commit still withdraws | The tap's own `pointerdown` is activity, activity ends a lapsed session, and the button under the pointer changed before its `click`: the tap made no prompt. What N1 closes still holds, because the check runs before any write. **This touches the session boundary and needs the independent review** |
| 3 | T17: a third browser lists only "B1" as unsigned after a fork a vouched winner won | It lists the winner's newest entry and "B1" | The format carries standing for a head only. 32.4's "One cost" |
| 4 | `judge` and the pin "in Studio's session module" | `apps/web/src/studio/pin.ts` | File size, and one test file against the model |
| 5 | A read's assertion is checked as every assertion is | Reads use `checkReadAssertion`, which allows the extension-data flag and bytes after the 37 | An authenticator that answers PRF over CTAP's hmac-secret sets that flag on a read (*journey*, flags 0x85). Under the strict check such a passkey could not unlock. Proofs that are kept or sent stay under `checkAssertion` |
| 6 | MP2-228: a value put back reports `rolled-back` and the merge is "as today" | Nothing is taken from a `rolled-back` value, and the copy is `stale` | Its heads were ordered against heads made since. A head rebuilt after a lost fork lost to the value it was rebuilt over, and an entry was listed twice (*run*) |
| 7 | A refused read leaves the copy `ahead` | Only when the passkey that was read is active in the key history held. A retired passkey's value, or another publisher's, leaves the copy state as it was | The copy state is about a passkey this browser may save to. A refused read of a retired passkey blocked saving to the one that stays (*run*) |
| 8 | The bridge's review runs the read and then the act | When a script's prepare answers `read-needed`, the review opens on "Check passkey". The person's tap reads, and the script's prepare is answered again, with `write: null` | Nothing had been shown to sign (row 1's rule) |
| 9 | "Keep a backup." ends the `no-key` line; "Nothing in this browser is lost." ends two lines (32.20) | "Keep a backup." is cut: "Back up" is the button beside it. "Nothing in this browser is lost." is its own line | House style: the first fix is to cut |
| 10 | After a retirement is saved, Studio asks the password manager to drop the passkey | It asks when the retirement commits | The save of the passkey that stays may come later, from home |
| 11 | A save refused whole for its size is learned from the refusal | The same call is made once more without the write, and only an answer to that call records the limit: one more prompt that writes nothing | A person's cancel must never be read as a refusal, and no logic may read an error's name |
| 12 | `protocol-v2.schema.json` gains the value | It does not | A value has no JSON form |
| 13 | A backup refuses a head with no proof | It carries a head held vouched, and the file carries no vouch (32.20) | "Back up" leads the wrong-key screens |
| 14 | The first bytes 0 to 5 and 32 and above are an "older format" (32.20's table) | Core names them `unreadable`; Studio's `judge` treats them as it treats 6 and 7 | Core's reason names what the bytes are; the rule about "Replace" is the same |

#### Platform beliefs, each behind one function (`apps/web/src/studio/platform.ts`)

| Function | Believes | Evidence | If a device shows otherwise |
| --- | --- | --- | --- |
| `readAndWriteShareOnePrompt()` false | One `get()` cannot read and write the large blob | Measured on the owner's Mac (Chromium) and iPhone (Safari), one passkey | Every pair becomes one prompt |
| `nextPromptNeedsNoTap()` true | A second `get()` may follow the first with no new tap, once focus is back | The same measurement | Every pair shows "Continue" between its prompts. The code for that exists and is journeyed |
| `sealsAtTheTap()` true | An awaited HMAC may stand between the tap and `get()` | Not measured. Neither engine asks for a tap before a same-origin `get()` (read) | Writes are sealed when armed; the tap's checks stay |
| `prfSupported(capabilities)` | `getClientCapabilities()['extension:prf']`; unknown is not unsupported | Read from the page. The virtual authenticator answers true even without PRF | The creation's own result decides |
| `keyAtCreation(results)` | The PRF result `create()` returned, or `read-first`, or `no-prf` | Read from the page | |
| `creationKeyIsTheReadKey(userAgent, learnedOtherwise)` true for Chromium | The creation's result is every later read's | Measured on the owner's Mac in Chromium only | False: the first write reads first (3 prompts). A `rekey` in a browser sets it false there |
| `keyThroughAnotherDeviceIsTheSame()` false | A key derived through another device may differ | Read (a known mismatch on the QR path) | That path may make the first write |
| `ownAuthenticatorAnswered(attachment, madeHereAsRoamingKey)` | `platform`, or a roaming key this browser made | Not measured | |
| `refusedByElapsedTime`, `refusedWholeForItsWrite` | A failure under 400 ms with focus is the engine refusing before any sheet | The threshold is a guess | A refusal is taken for a cancel, or a cancel for a refusal: one repeat prompt |

#### The prompts, as measured in a journey

Measured by `tests/e2e/prompt-table.ts` on the final build and written to `tests/e2e/out/prompt-table.md`. *Journey* evidence only. `Taps` counts the prompts a tap started; a prompt chained from the read before it has none.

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
| Browser opened afresh, a returning browser: Unlock, then publish | get+read (PRF), get+write | 2 | 2 | the browser's session storage cleared and the page loaded again; "Unlock" reads, so Publish is one prompt |
| Browser opened afresh, a new browser with the passkey and no value (recovery), through its first entry | get+read (PRF), get, get+write | 3 | 3 | the sign-in (a read, then 1 confirm step) and the publish |
| A second publication's first entry | get+write | 1 | 1 |  |
| Rename | get+read (PRF), get+write | 2 | 2 | two taps: "Save" reads, "Sign" signs and writes |
| Delete an entry, the key in this tab | get+write | 1 | 1 |  |
| Delete an entry after a page reload | get+read (PRF), get+write | 2 | 1 | one tap: the read, then the write chained from it |
| Delete a publication | get+write | 1 | 1 |  |
| "Save" on home | get+write | 1 | 1 | it shows after a publication is deleted |
| Unlock | get+read (PRF) | 1 | 1 |  |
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

Against 32.19 part 5's table: the first visit is 2 where the creation's key is used and 3 where the creation returns none; a later entry is 1; a reload costs a read (2 prompts, and in Publish 2 taps); adding a passkey is 4, or 5 where the creation returns no key; Delete account is 1; "Remove from this browser" is 0; "Sign out other sessions" does not exist.

#### On-screen text added or changed

Home, for a passkey this browser cannot check or save to:

- "This device no longer gets the key it used for your passkey’s saved copy."
- "Studio cannot check this passkey’s saved copy on this device."
- "Studio cannot check this passkey’s saved copy on this device. Open Studio on a device you have used before."
- "This passkey’s saved copy was made with another key."
- "This passkey gave Studio no key in this browser, so this browser cannot save to it."
- "This browser reached your passkey through another device. It can sign, and it cannot save to the passkey."
- "An older Studio saved to this passkey. Reload Studio on your other devices."
- "An older Studio saved to this passkey. Open Studio on a device that has your publications."
- "Studio cannot check this passkey’s saved copy."
- "This passkey was removed. Use another of your passkeys."
- "Nothing in this browser is lost."
- Offers: "Back up", "Add a new passkey", "Replace anyway". The step: "Replace anyway?", "Open Studio on another device first. If it cannot open this copy either, replace it.", "Cancel", "Continue".

Between prompts and before a write: "Reading your passkey…", "Publishing…", "Signing…", "Saving…", "Deleting…", "Continue", "Check passkey", "Studio reads your passkey before it saves to it."

Publish: "Signed, but not saved in this browser. Try again."; "Not signed here. Copy link on home signs it first."

Passkeys dialog: "Save", "Continue", "Saved", "Not saved. Try again.", "Not saved. This passkey holds what this browser does not." (build review 32 M1: the read before "Save" stopped it and no save is offered now), "Cancelled. Nothing was removed.", "Delete the old passkey from your password manager on each device. Studio cannot check that it is gone."

Remove and Delete account: "Check your passkey", "Your passkey holds a copy this browser has not checked.", "Delete anyway", "This browser holds what the passkey does not. Back up first.", "This browser holds entries your passkey does not.", "A change made here may not have reached your other devices.", "Studio could not read your passkey. Anything only this browser holds will be gone."

Gate and account menu: "This browser cannot save to your passkey. Keep a backup." (existing line, now also for a passkey with no PRF and for a verdict that withholds writes).

#### Journeys that changed, and why

- **Planted through the value, now refused whole** (the party has no key): `planted-alone`, `trust-M3`, `look-planted`, `planted-untitled`, `vouched-planted` in both modes. Each keeps what it plants and now expects that nothing is listed, marked or signable and that no "Replace" is offered to a browser that holds nothing.
- **An honest second device, now vouched** (32.4): `second-device`, `vouched-second-device`, `custody`, `trust-S1`, `trust-M2`, `one-value`. No "Not signed here", no "Also signs", and Publish does not ask which publication. `second-device` lost its "line taken off the screen" step, because no line is drawn; `trust-M3` and `look-planted` still cover that door.
- **`trust-M2` part 3 is weaker than it was.** A list sealed under a passkey's own key that retires that passkey now reads as `passkey-retired` with no choices and nothing written. It no longer asserts that a list is written back. `retires-this-key` for a save to the passkey that was read is covered in core instead (`packages/core/test/v2/trust-save-other.test.ts`, build review 32 L2): no save is offered after the read, and after "Keep" the save is offered and written. No journey reaches that state.
- **A page load drops the key:** `journey`, `prompt-timing`, `key-k6`, `bridge-publish`, `restore-notes`, `refusals`, `images` read first.
- **New:** `prf-none` (signs, writes nothing, a second browser lists nothing), `prf-read-first` (exactly 3 prompts), `key-k6` (T-K6), `key-k7` (T-K7: a device with another key lists nothing, is offered "Back up" and "Add a new passkey" and never "Replace", and leaves the first device's value byte for byte), `older-format` (format 6 bytes: "Replace" where publications are held, none where nothing is held), `chain-paths` (a lapse with the review open; a refused commit; settings' "Continue"; a rename while home shows "Save"), `prompt-table`.
- **Core's tests.** Every test that planted a body by hand expects `unvouched` and has a twin that still reaches its rule. Many twins reach it through `sealedBy`, a body sealed under the passkey's synthetic key: the party of 32.19 part 6, who holds the key. No honest path reaches those rules any more. A reviewer should weigh whether each twin is worth keeping on that footing.

#### Not verified

- Any real device, provider or sync. Safari and WebKit. Whether both of the owner's devices derive one key in both directions.
- Whether a real provider's read sets the extension-data flag, and whether real Chromium's whole-request refusal is what the virtual one shows.
- A real security key's transports and PRF.
- `sealsAtTheTap()` on a device.
- A real browser's IndexedDB eviction of the session record.
- The cause of the creating browser's failed "Save" after "Replace" (fixed between two builds; inferred from the diff, not isolated).

#### Standing gaps seen and left

- The reader's page script is about 164,000 bytes gzipped against `policy.json`'s `readerJsGzipBytes` of 102,400. No journey asserts that budget. It is smaller than before this change (168,017), which kept value code out of the reader's page.
- Studio's page script is 383,434 of 384,000 bytes.
- The API schema's generator (`write-api-schema.ts`) was already stale; the committed schema was edited by a script and by hand.
- Build review 32 L3, left as known limits:
  - The commit's session check comes after the passkey write: two tabs can race in the time a BroadcastChannel message takes, and the loser's commit is refused with its copy marked stale (as N1 had).
  - "Keep these" and "Keep this passkey" are not gated by the verdict, and the copy state is one row, so a "Keep" over one passkey's history can open writes to another whose own read said `withheld`.
- A save to another passkey whose read found no bytes, where a value was held before (`heldValue`), is refused only by Studio's `stops` (the read reports `refused`); core cannot tell that read from one of an empty passkey, since both leave the basis NO_VALUE.
- Debug ports 10271, 10531, 10536 and 10631 are held by browsers from earlier runs on this machine. The chain ran with `CDP_PORT_OFFSET=1811`.


## 33. Several accounts in one browser (2026-11-25, design before the build, revised after design review 33)

**Status: design, revised after design review 33 (`factory/reviews/design-review-33-2026-11-25.md`) and the owner's five rulings (`factory/trail.md`, 2026-11-25), then checked by design review 33b (`factory/reviews/design-review-33b-2026-11-25.md`), whose findings N1 to N7 and missing tests n15 and n16 this text now answers. Units 1 to 5 of 33.14 are built (9606de6d, 9bfc751f, 937e7cb5, 01fb4b84, 2e7fa957, with 7c5536dd making room in the page's budget); no screen has changed. Build review 33 (`factory/reviews/build-review-33-2026-11-25.md`, a non-author, not the Codex review of unit 8) found F1 to F3 and Notes A to D, and each is closed as 33.14 records. Units 6 and 7 (the screens and the journeys) are built under the owner's answers of 2026-11-25 and the vocabulary ruling (Publisher, Publication, Issue), and 33.16 records what each built and where it departs from the text above. Build review 33b (`factory/reviews/build-review-33b-2026-11-25.md`, a non-author, not the Codex review of unit 8) found F1 to F5 and eight notes on units 6 and 7; the end of 33.16 records how each is closed.** The model `packages/core/test/v2/accounts-model.ts` and its tests (`accounts-model.test.ts`, 53 pass) say what the rules are and which bad sequence each one closes. A change is marked with what it answers: a ruling (*R1* to *R5*), a finding of review 33 (*H1*, *M1* to *M3*, *L1* to *L9*) or of review 33b (*N1* to *N7*, its notes *I1* to *I5*), or the review's notes on the prompt counts (*P*), on the model (*model*) and on passkey names (*names*).

**Why.** The owner made a passkey on the Mac and could not use it on an iPhone that still held an earlier staging account. The locked gate asks only for that account's passkeys (`gate.ts`, `GateState` is `new` or `locked` with one publisher; `armRead` with `allowCredentials`), so the new passkey never appeared in the sheet. The way out was "Remove from this browser", which deletes that account's drafts and records here. Then the owner said: "hmm i think we still need to support multiple passkeys / accounts". Several passkeys for one account exist already (the Passkeys dialog). What is missing is several accounts in one browser, and a way to reach any passkey from a browser that holds something.

**The rulings.** R1: a switch locks the account left. R2: the gate shows no account's name or mark; logging in opens the passkey sheet, which lists every passkey of the site, so passkeys need names a person can tell apart. R3: one login, with no Unlock for each account; the passkey picked decides which account opens or is added. R4: inactivity, counted per account, forces a new login. R5: Replace over another publisher's value sits behind "Replace anyway". Earlier rulings bind too: far fewer prompts, screens that do not explain, far less copy.

**Labels.** *Read*: from the named file. *Model*: shown on the model, which has no cryptography, no passkey and no device. *Argued*: reasoned here. *Assumed*: a platform belief, named in 33.12. *Reported*: a third party's report, not checked. No claim here is measured on a device or a browser.

**What the review and the rulings changed.**

| Item | Where | In one line |
| --- | --- | --- |
| R1 | 33.6 | A switch is a Lock, then a login. A tab is logged into one account |
| R2 | 33.3, 33.5, 33.7 | The gate names no account. The person names each passkey. Remove acts on the open account |
| R3 | 33.3 | "Sign in" is the only login, and one rule decides by the passkey that answers |
| R4 | 33.6 | 30 minutes with no input in an account sends every tab showing it to the gate |
| R5 | 33.9 | "Replace anyway" comes before Replace over another publisher's value |
| H1 | 33.3, 33.4, 33.7 | Restore is on the gate only while it holds no account, and the file waits for a login that picks the account. A founding key must show its own user handle. Delete account asks about passkeys made here only |
| M1 | 33.3, 33.9 | A login counts an account only when the signature verifies under that account's key. S1 compares credential ids too |
| M2 | 33.6 | Every lock reloads the page. The bridge checks a ceremony's account before its prompt |
| M3 | 33.7 | Remove is in the account menu and removes the open account. The gate keeps "Remove everything from this browser" |
| L1 | 33.8 | The bridge's service sees a store that holds the open account only, `bundle.export` included |
| L2 | 33.2 | `end(projectId)`, with each caller named |
| L3 | 33.7 | The queue's seal, clear and flush each take the account |
| L4 | 33.9 | S1 counts each account's selected chain, and a founding stores its whole chain in one transaction |
| L5 | 33.9 | Kept as a limit, with a line that says where to go |
| L6 | 33.3 | The rule runs before the read writes anything |
| L7 | 33.12 | The fallback without a PRF result, corrected for an account not held |
| L8 | 33.8 | The bridge's claim is stated for a caller confined to `window.manifest` |
| L9 | 33.6 | A stored time per account, its check points, and a reload |
| P | 33.10 | The prompt table, read off the model, with the review's corrections |
| model | 33.13 | m9, m10, m11 and m13 tested; `cross-account` and `sent-after-removal` reached; 34 mutations run |
| names | 33.5, 33.12 | A name typed at the creation; `signalCurrentUserDetails` only after a rename typed here; the iOS 26 report on the device run |

**What review 33b changed.**

| Item | Where | In one line |
| --- | --- | --- |
| N1 | 33.3 | Step 4 adds a publisher not held only when its history names the passkey active, as the sign-in does today |
| N2 | 33.6 | A tab whose ceremony is in flight when its account locks elsewhere lets it end and shows the outcome, then reloads |
| N3 | 33.7, 33.8 | `project.delete` is taken off Studio's bridge, so a script cannot skip 33.7's removal |
| N4 | 33.5, 33.6 | The bridge checks the account before its approval too, and a passkey the bridge adds takes Studio's name, never the script's. As built that is Studio's minute name: the name a person types waits for unit 6's field |
| N5 | 33.1, 33.6 | The first tab that finds an account idle writes its last Lock, a count, and each tab compares its own login with it |
| N6 | 33.4 | At 30 minutes a waiting backup goes with a line; a refused login keeps it waiting; "Create a passkey" drops it |
| N7 | 33.8, 33.11 | The bridge's `project.import` never makes a project, and the staging browser a script gave two publishers is a stated limit |
| I1, I2 | 33.3 | Which key a login is checked under, and how a founding handle is compared |
| I3 | 33.5 | A name is recorded at the creation, before the commit |
| I5 | 33.11 | What a tab of the older build shows after the session database moves to version 2 |
| n15, n16 | 33.13 | Tests for a retirement under the made-here rule, and for the inactivity check before a ceremony's prompt |

### 33.1 The model

**An account is one local project that holds one publisher**, with its passkeys (the publisher's key history), its publications and its drafts. *Read*: the spec already has this shape. MP-LOC-001 says "A project contains one publisher identity. A user can maintain several projects for separate identities." So the accounts need no amendment. Two rows are owed: the bridge's scope narrows two operations as the spec states them (33.8), and R1 and R4 shorten the 2026-11-22 row's "one passkey prompt per browser session" (33.6). Both are drafted in 33.14.

**One publisher per browser is a gate fact, not a storage fact** (*read*).

- The store holds several projects. `publishers` is keyed by project with a unique `publisherId` index, so one publisher lives in one project. Records and key-history certificates are stored by hash and shared. `deleteProject` removes one project and keeps every record another project references (`packages/adapters-browser/src/storage/custody.ts`).
- The single account lives in four places: `storedPublisher` takes the first project with a publisher; `foundStudio` writes into the oldest project and refuses `occupied` ("This browser already has a different passkey for publishing."); `forget.ts` deletes whole databases and every prefixed key; and a handful of localStorage and sessionStorage keys are one per browser.

**How many a browser holds: no limit is set.** Nothing in the store or the rules grows with the count. A limit waits for a reason.

**What is per account and what is per browser.**

| What | Today | As designed |
| --- | --- | --- |
| Projects, publishers, publications, drafts, logs, snapshots, preparations, receipts | IndexedDB `manifest-studio-identity`, keyed by project | Per account. Unchanged |
| Records and certificates | The same database, by hash | Shared by hash. Unchanged |
| The session record | `manifest-studio-session`, one record `current` | **One record per account**, keyed by project id (33.2) |
| The PRF-derived key | Tab memory: one, for the session in memory | Tab memory: the keys of the one account the tab is logged into, found by session id (33.2). *R1* |
| The login flag | sessionStorage `manifest.studio.unlocked`: one publisher id | sessionStorage: one entry, the project id the tab is logged into and that account's last Lock count at the login. A reload stays in that account. *R1, N5* |
| The last activity | Nothing | localStorage, per project id: set by a login, and at most once a minute by trusted input in a tab showing the account (33.6). *R4* |
| The last Lock | Nothing | localStorage, per project id: a count that only rises, raised by Lock, by a switch and by the first tab that finds the account idle, so every tab showing the account sees it (33.6). A count, not a time, so a clock set back cannot move it. *R1, N5*. As built it has a key of its own (`manifest.studio.locks.<project id>`) that only a Lock writes, so a tab's write of the account's other note, made from a copy that has not seen another tab's Lock yet, cannot carry the older count back (build review 33b F5) |
| Which account this browser made a passkey for | `noteMadeHere` keeps only whether a passkey made here is a roaming key | localStorage, per credential id: the project id, set when a creation here commits. Nothing in a file sets it (33.7). *H1* |
| A passkey's name and user handle | The name goes into `LocalPublisher.credentials[].label`, which a backup carries | localStorage, per credential id: the name typed here, and the user handle learned at its creation or at a verified login here (33.5). *names* |
| The pin, capacity, large-blob support, roaming, last value, replaced bytes | localStorage, per credential id | Unchanged. Per account because a credential belongs to one account here (S1, 33.9) |
| Verdicts | sessionStorage, per credential id | Unchanged, for the same reason |
| The usage queue | localStorage `manifest.studio.usage-queue`: one, sealed per page | **One per account**, keyed by project id, and sealed per account (33.7). *L3* |
| Last draft, last publication | localStorage: one each | One each per account, keyed by project id |
| A publication being started | localStorage, per project | Unchanged |
| What came with the last read (`PASSKEY_VALUE`, `PASSKEY_VALUE_SHOWN`) | sessionStorage: one | Names its account. Home says it only in that account. As built the stored value carries the project id (build review 33b, Note 5) |
| A backup chosen on the gate | Restored at once into a new project | Page memory, on a gate that holds no account, until the next login in that page or for 30 minutes (33.4). *H1* |
| The blob write limit, "creation key differs", the persistence answer, "adopt warned" | localStorage: one each | Per browser. Each is a fact about the engine or the person, not an account |
| The service worker and its caches | Per origin | Per browser. They hold no account data (*read*, `apps/web/src/sw`) |
| The store's channel; the session channel | Store messages name a project and `write.ts` ignores it; session messages name nothing | Each message names its project. A tab acts on its own account's messages, and on that account's removal |

The first version's "when this browser last unlocked the account" is gone. Its one use was the gate's chooser, which R2 removes. *R2*

### 33.2 One session per account

**Decision.** MP2-223's "one record per browser" becomes one record per account. Inside an account nothing changes: the record is replaced whole by the next read of any of that account's passkeys, it writes only the passkey it read, and its read counts for 8 hours and until 30 minutes away (32.18, 32.21).

**Why.**

1. *Prompts.* With one record per browser, a read in one account evicts the other's session, and in a tab that held the other account's key the key goes with it. Two tabs on two accounts that publish in turn pay a read before every write: 2 prompts each, where one record per account pays 1 (*model*, "two tabs on two accounts publish in turn").
2. *Build review 32's L3 becomes ordinary.* A tab seals and prompts before it hears another tab's read. With one record per browser, any read in another account's tab during an open prompt leaves this passkey written and the commit refused `session-changed`, and the line is "Not published, but the passkey was written." With one record per account, only a read of the same account does that, which is L3 as it stands (*model*, "a read in another account's tab").
3. *The port names the project.* Core's prepare, merge and commit run for one project. A snapshot that cannot belong to another project is a type, not a check.

**What it needs: one key, one account** (S1, 33.9). Two sessions over one passkey each write on the basis of their own read. If two accounts here named the same passkey, one could replace the other's value on a basis read before that value existed. With one record per browser the eviction forces a fresh read, which sees the other value and refuses. So it is the session per account that makes S1 necessary (*model*, "a session one account's read made never prepares another account's write": it needs S1 off, one record per browser and keys found by account at once).

**The shapes.**

```ts
// packages/core/src/deps.ts. Every call names the project it is for; the key never crosses the port.
type SessionPort = {
  session(projectId: string): SessionSnapshot | null;
  verify(projectId: string, input: Uint8Array, tag: Uint8Array): Promise<boolean>;
};
// Studio's sessions (session.ts) add end(projectId) for its four callers (L2). Core ends no session, so the port has no end (as built).
// apps/web/src/studio/session.ts. SESSION_DATABASE version 2: one record per account, keyed by project id.
type Session = { ...as built; projectId: LocalId };
// A tab's keys: Map<sessionId, ValueSealKey>. Found by the session id the write names, never by the account.
// The channel: { projectId }. As built, a tab that hears one reads every account's record again (a browser holds a few),
// and one epoch guards those reads, since a tab holds the key of one account: a read drops the keys of every other (R1).
```

- **A tab's keys are found by session id.** Two tabs can each read a different passkey of one account. A key found by account would then seal a write prepared under the other tab's read with the wrong passkey's key, and every reader would refuse that value (*model*, "a tab finds a key by its session": `wrong-key` when keys are found by account). R1 leaves a tab one account, and the rule still matters inside it.
- **Activity moves the session of the account the tab shows**, and that account's last activity (33.6). Nothing else. R4 answers the first version's question 4, presence per account or per browser: per account. *R4*
- **Ending a session names its account.** *L2* Four callers end the one record today, and each names its project as designed: a merge that threw ends the session of the read's project (`read.ts:156`); "Remove from this browser" ends the removed account's (`RemoveDialog.svelte:88`); Delete account ends the deleted account's (`DeleteAccountDialog.svelte:163`); Lock and a switch end the account left (`Home.svelte:690`). The last account's removal deletes the session database with everything else (`forget.ts`). With no project, removing A or a failed merge in A would end B's session as well.
- **What stays as it is.** L3's second gap, "Keep these" over one copy row (32.21), is a gap inside one account. Sessions per account neither widen nor close it.

### 33.3 The gate and the login

**The gate has one shape, and names no account.** *R2, R3* No mark, no title, no count, no name.

- Nothing held: "Create a passkey", "Sign in", "Restore a backup", as today.
- One or more accounts held: "Sign in", "Create a passkey", and the quiet "Remove everything from this browser" (33.7). No "Restore a backup" (33.4). *H1*

**"Sign in" is the only login.** *R3* It is a discovery read with no allow list. The sheet lists every manifest.page passkey the device can offer, each under the name the person gave it (33.5). There is no Unlock for each account. The first version's reasons for one (an unchanged sheet in the common case, and a platform that ignores an allow list) fall with R2 and R3.

**The passkey that answers decides, by one rule** (`resolveRead`, new in Studio; *model*, `signIn`). The rule runs before the read writes anything: no pin, verdict, session or merge is written for an account it did not choose. *L6* Today `signInRead` runs `judgeRead` first (`read.ts:81-94`, `:222`), and `readOwn` completes the session before the merge (`read.ts:186`, `:208`).

0. **Which accounts count for this read.** *M1, H1* A held account, or a backup chosen on this gate while it held no account (33.4), counts only when both hold:
   - the assertion's signature verifies under the public key that account's selected chain gives this credential id, in the last epoch that names it. The credential id alone is not enough. A key history may give its own key another passkey's credential id, and `verifyAuthorityChain` binds nothing across publishers (*read*, `authority.ts:124`; review 33 ran it, and review 33b ran the later-epoch case). One chain can give one credential id two keys in two epochs, since uniqueness is checked per epoch only, and only the publisher's own keys can make such a chain; the last epoch's key is the one used. *I2*
   - when this credential is the account's founding key, the assertion's user handle is 32 bytes and its first 8, read as big-endian milliseconds, equal `Date.parse` of that account's publisher record's `createdAt`, or the passkey's value opens under this read's key and names that publisher. The handle is compared directly, not through `decodeUserHandle` (`recover.ts:176`), whose window of 2026-01-01 to a day ahead belongs to recovery and would refuse a founding passkey made on a clock more than a day fast. *I1*

   Both facts are sound only on a chain that verifies: epoch 0 must hold the founding key, and each later key carries its own key-accept proof (`verifyAuthorityChain`). So `resolveRead` verifies each claim's chain itself, held, read or chosen, and a chain that fails counts for nothing (build review 33, Note D).

   *Why the founding handle.* A publisher id is the digest of its founding key alone (`records.ts:200`). So a file can found a publisher on any passkey's public key, which every link of that passkey's account carries, and epoch 0 needs no approval (`authority.ts:145`). What no file can set is the user handle the passkey returns. A founding passkey's handle carries its publisher's `createdAt` (`recover.ts:158`). A passkey added later has 16 random bytes (`packages/core/src/credentials.ts:141`), which name no founding. A key added after the founding needs no handle, because its epoch carries its own key-accept proof, which a file cannot forge (`authority.ts:150-157`).
1. Counted, and active in the last epoch of exactly one held account: that account opens. Its value is judged under the held history (29.5). Another publisher's value leaves the copy `ahead`, with "Replace anyway" (33.9). *R5*
2. Counted and active in two held accounts: refused, and nothing opens. Only a credential in two publishers reaches it (L5, 33.9), and S1 refuses to hold such a pair.
3. Counted, but retired there: refused with "This passkey was removed. Use another of your passkeys."
4. Otherwise **the passkey's own value decides**. *H1* It opens under this read's key and names publisher Q.
   - Q is held: Q takes the longer history only when that history names this passkey active (29.5), and Q opens only when the passkey is active in the history held after the merge. Else refused.
   - Q is not held: Q is added beside the others, its whole chain in one transaction under S1 (33.9), only when that history names this passkey active, as `signInRead` asks today (`read.ts:231`). Else refused, and nothing is added. *N1*
5. No value: a backup chosen on this gate that this passkey counts for (step 0), and whose publisher no account here holds, is added and opens (33.4).
6. No value and no such backup: recovery from a founding handle, two more prompts, as today. Else refused. Also refused when the passkey is a held account's founding key that failed step 0 by its handle and its value, since recovery would only rebuild that account (as built in unit 4; the model's recovery reads the handle the device returned, so it refuses the same).

Then a backup chosen on the gate merges into the account that opened when it is that account's, and is dropped with "This backup is for another publisher." when it is not.

*Why the rule is needed* (*read*, then *model*). Today the sign-in path assumes nothing is held. `signInRead` opens the value with `held: null`, `commitFoundedPublisher` returns the existing project for a publisher it knows, the read completes the session before the merge, and `foundStudio` calls `markUnlocked` whatever the merge answered. Beside a held account, a passkey retired there, read through the value it held before its retirement, would open the account although core refuses its value as `passkey-retired` (*model*, "a passkey retired in a held account never opens it": `unlocked-by-inactive-key` without the rule).

**A login, case by case** (review 33's table, under this rule; *model*, one test for each row but the last, which no model can hold).

| The passkey the person picks | Step | Result | Prompts |
| --- | --- | --- | --- |
| Active in one held account it proves | 1 | That account opens | 1 |
| Retired in a held account | 3 | "This passkey was removed. Use another of your passkeys." | 1 |
| Not named here; its value is a held publisher's, with a longer history that names it | 4 | It joins that account | 1 |
| Not named here; its value is a held publisher's and does not name it | 4 | Refused | 1 |
| Its value is a publisher's this browser does not hold (the owner's case) | 4 | A new account beside the others | 1 |
| Its value is a publisher's this browser does not hold, and its history does not name it (N1) | 4 | Refused, and nothing is added | 1 |
| A founding passkey of an account not held, holding nothing (the owner's case before the Mac published) | 6 | A new account, by recovery | 3 |
| A passkey added later, holding nothing, of an account not held | 6 | Refused, and nothing is added | 1 |
| Named only by a backup founded on its public key (H1) | 0 | The backup does not count. The passkey goes on by its value, or is refused | 1 |
| Named by a held account, and by a file whose own key carries its credential id (M1) | 0 | The file does not count, and the held account opens | 1 |
| Any passkey, when the read gives no PRF result | 1 or 6 | 33.12, `discoveryReadCarriesPrf()` | 1, 2 or 3 |

**The login flag is keyed by project id** (*model*, "a login flag earned before a removal"). A tab can clear only its own sessionStorage. Keyed by publisher, a flag that tab 2 earned for A survives A's removal in tab 1, and opens with no read the account a backup brings back in tab 1 afterwards. A project id is drawn at random when an account is added and is never reused, so a stale flag can never match again. Under R1 a tab holds one flag. *R1*

**Words.** The gate and the login add four lines and drop the first version's chooser. New: "Sign in to restore this backup.", with "Cancel", while a chosen backup waits (33.4); "The backup was not restored. Choose it again." when it has waited 30 minutes (*N6*); "This backup is for another publisher."; and, for S1, "Another publisher here uses this passkey. Use another browser profile for it." Gone: each account's mark and Unlock, "Last unlocked 25 Nov", "Never unlocked here", the menu's list of accounts and "Add account". *R2*

### 33.4 Backups

**A backup never decides which account a login opens.** *H1*

- **"Restore a backup" is on the gate only while the browser holds no account, and it adds nothing by itself.** The file waits in the page, and the gate says "Sign in to restore this backup." with "Cancel". The next "Sign in" there that opens an account decides it by 33.3, and the file merges into it when it is that account's, or is dropped with "This backup is for another publisher." when it is not. Prompts: the restore 0, the login 1, as today's restore and Unlock.
  - *What else ends the wait.* *N6* A refused login leaves the file waiting, so the person can try another passkey. "Create a passkey" drops it, since the gate then holds an account. A reload and "Cancel" drop it. At 30 minutes the line and "Cancel" go, and the gate says "The backup was not restored. Choose it again.", so drafts the passkey does not hold are never lost without a word (*model*, "a backup chosen on the gate waits for 30 minutes at most", "a refused login leaves the chosen backup waiting").
- **"Restore" in an open account** merges that account's own backup, and refuses another's: "This backup is for another publisher." The person who chose the file there has just logged into that account.
- So a file never adds an account by itself, and it reaches an account only through a login made after it was chosen, in the same page.

**Why not on a gate that holds accounts.** Whoever holds a locked device could choose a file of a held account's own publisher, built from that account's links, with content of their choosing, at no prompt. The account's owner would then log in, and the file would merge, though the owner never chose it (*model*, "a file of the held account's own publisher, chosen at its locked gate": merged when the wait is offered on every gate). Main's locked gate offers no Restore, so that path would be new. An empty gate has the same reach on main today, where a restore commits at once; the wait, its line and its 30 minutes make it visible and bounded.

- *Kept as a limit.* An account not held here whose only usable passkey was added later and holds nothing (its Save left unfinished) can be brought into a browser that holds other accounts only by a backup, which the gate no longer offers. The way in is another passkey of that account that holds its value or founded it, or another browser profile.

**Review 33's sequence, now** (*model*, "the review's sequence is refused"). This browser holds A. Another device added passkey X to A, and A here does not name X yet. A file founds a phantom on X's public key.

- On A's locked gate there is no Restore. The login with X is refused at 1 prompt when X holds nothing, and joins A when X holds A's value. Nothing is added, written or signalled.
- On a gate that holds nothing, where A is not held and X syncs in, the file waits (*model*, "on a gate that holds nothing the same file waits, and never opens"). X holding nothing: the phantom does not count, because X's 16-byte handle names no founding, and X has no value and no founding handle, so the login is refused at 1 prompt. X holding A's value: the value names A, so A is added from it, and the file is dropped as another account's. On main today the file is restored at once and the phantom's own Unlock opens it.
- As first designed, the phantom opened on A's locked gate in both cases, its publish wrote its value onto an empty X, and its Delete account asked the device to delete X (*model*: `opened-by-foreign-passkey`, `wrote-foreign-passkey` and `signalled-foreign`).

**Each closure on its own** (*model*, "each closure on its own").

- Without the founding-handle check, an empty X opens the phantom on an empty gate.
- Without that check and without the value first, X holding A's value opens it too.
- With files committed at once on A's gate, the phantom never opens. It still claims X, so A cannot take the history that adds X: the copy stays `ahead`, and X opens nothing.
- Under the first version's resolution, asking about passkeys made here only keeps Delete account of the phantom from signalling X.

**What stays as on main.** A person restoring their own file is backup trust as it stands (29). A file of the open account's publisher merges under 29's rules.

### 33.5 Passkey names and the first visit

**A passkey is named for its publisher, by the person, in this browser.** *R2, names; owner, 2026-11-25: "A user can have more than 1 publication, so this doesn't work" about the publication's name, and "Publisher > Publication > Issue".* An account is a publisher, which may have several publications, so the name is the publisher's: a person's name or a pen name. It is the text the person types. It never comes from a file, a key history, a value, a link, a title or a script. A backup carries `credentials[].label` (`packages/core/src/backup/parse.ts:42`), so a planted file could otherwise choose what the sheet says. The name never reaches a server, a report, a link or a log: it is kept in this browser's localStorage and given to the passkey's provider. It also travels in a backup file this browser makes, since the passkey's record there carries it as its label (`credentials[].label`). That is kept: a backup is the person's own file, and no screen reads a name from one (build review 33b, Note 4).

- **The first visit, and every new account, asks the publisher's name before the passkey is made.** "Create a passkey" opens one field, "Publisher name", with "Continue" in its bar and a quiet "Cancel" under it; no hint text. "Continue" makes the passkey with that name, then the publication is named on the screen after it (0a), as today. Prompts: 1 to create and 1 to publish, as today. A cancelled creation keeps the name in the field and says "Cancelled. Nothing was saved." An empty name is refused at the field: "Enter a name."
- **What the provider stores.** `user.name` and `user.displayName` are both the name, with no "manifest.page ·" in front, since the sheet names the site. When this browser already gave that name to a passkey of another publisher, or to one whose creation never committed, " · 2" is added, or the next free number (`passkey-note.ts` `freeName`). Passkeys of one publisher share its name: they open the same account, so the sheet need not tell them apart. Two devices can still give two publishers one name. That is a limit.
- **The publisher's name here** is kept per account (`AccountNote.name`, 33.1), set by the creation that founded the account, by the name an add asks, or by Rename.
- **A passkey added later** (Passkeys, "Add a passkey") takes the publisher's name, with no field. Where this browser knows no name for the publisher (an account that came in by a passkey made elsewhere, by recovery or by a backup), the add asks it first, in the same field ("Publisher name", "Continue"), and it becomes the publisher's name here. Prompts: 4, as today. *I3*
- **A passkey the bridge adds.** *N4* `publisher.addCredential` takes a `label` from the script, which core passes to `create()` as `user.name`. Studio's bridge replaces it with the publisher's name here, so a script never chooses what the sheet says. Where this browser knows no name, the bridge's add takes Studio's minute name ("manifest.page · 25 Nov 2026, 10:28"): the bridge's approval is a browser dialog with no field, and a passkey named by neither the person nor a script is the honest fallback.
- **When the name is recorded.** *I3* At the creation, before the commit, beside the made-here record of 33.7's creation (`recordCreated`). A creation whose save then fails leaves a passkey at the provider under that name; the retry gives its own passkey the next free number, so the sheet never shows two of this browser's publishers under one name. A passkey's account is noted once its creation commits: the founding's commit, and an add's (in the Passkeys dialog and through the bridge).
- **Where names are read.** *I3* No screen and no sheet name is read from `credentials[].label`: the account menu lists the names this browser gave its passkeys (one publisher's passkeys show its name once), a diverged history shows this browser's name for each key, else the date of the epoch that added it.
- **A sign-in that founds an account by recovery** names the publication afterwards (0a), as today. The passkey keeps the name it was made with; Rename can give the publisher a name here.

**Rename.** `PublicKeyCredential.signalCurrentUserDetails({ rpId, userId, name, displayName })` renames one passkey, since each Studio passkey has its own user handle.

- The Passkeys dialog shows "Publisher name" with the name and "Rename" where the call exists (`platform.ts` `canRenamePasskey`). Rename sets the publisher's name here and calls the API once for every passkey of the publisher, active and retired, whose user handle this browser learned at its creation here or from a login here whose signature verified in this account (33.3, step 0). The calls start in the tap, none awaited before the next, since whether the API needs user activation is unverified. Never at a login, never on a timer, never with text from a file.
- Where it exists: Chrome and Edge 132 and later, and Safari 26 (*read*, review 33's sources). Where it does not (Firefox; Chrome and Edge before 132; Safari before 26), no Rename is offered. The provider keeps the name set at the creation, and Studio's own lists show this browser's name.
- Passkeys made before this build keep "manifest.page · 23 Nov 2026, 10:28" until renamed where the call exists. They are staging passkeys only (33.11).
- A resolved call proves only that the device was asked, as with `signalUnknownCredential`. The dialog shows the typed name and "Saved.", and claims nothing about the sheet.

### 33.6 Lock, switching and inactivity

**A tab is logged into one account.** *R1* It holds that account's keys only, so limit 3 is back to today's (33.9).

**Lock locks the account in every tab of this browser that shows it.** *R1*

- It ends that account's session record (`end(projectId)`) and raises that account's last Lock.
- Every tab showing the account sees the new count, by the `storage` event or at its next check, where it compares the count its own login saw with the one stored. It drops its flag and key, tries to save its open draft and reloads into the gate whatever the save answered, as the inactivity lock does. A tab that was asleep does the same when it wakes, so a missed message cannot leave an account open. *N2*
- **A ceremony in flight.** *N2* A tab whose passkey prompt is open when the Lock reaches it lets the ceremony end first. The session the Lock ended refuses its commit, so the tab shows that outcome (today's "Not published, but the passkey was written. Try again." when the passkey took the write), then reloads. *As built* (`watch.ts`): the check points start with the login, before Studio is mounted, so they cover the screen that names the first publication (build review 33b F1). From the Lock on, the account's check refuses every new prompt with "Locked." and every bridge call, and the bridge hands no ceremony to a review; the ceremony already open runs to its own line, which stays 4 seconds once no ceremony is in flight, then the page reloads. A ceremony is in flight from its prompt to its commit's answer (`passkey.ts` `holdCeremony`); a listing or an autosave holds nothing. A script's ceremony whose prompt ran goes on to core, as Studio's own does, and the script gets core's answer, never the locked one (build review 33b F4). The passkey keeps what it was written with, so the next login takes that entry (`accounts-lock-tabs`). A report its signature owes is not queued, since 33.7 queues a report with its commit; the same holds for a refused commit today. A Delete account caught this way may have signed its close but has sent no account report, since the report goes only after the removal succeeds (33.7, as built); it keeps the account held, and the person can delete it again after the login.
- Other accounts' tabs and records are untouched (*model*, "Lock locks the account in every tab").

**A switch is a Lock, then a login, from one tap.** *R1, R3; owner, 2026-11-25: "Switch account", a menu item that locks and opens the passkey picker in one step, beside Lock.* The account menu lists no other account; it has "Switch account" and "Lock". "Switch account" starts the discovery read as the first thing its tap does, then locks the account left (its session ends in every tab and its last Lock rises) and hands the read to the gate, which goes on as after "Sign in". "Lock" leads to the gate, where "Sign in" opens any account the person has a passkey for and "Create a passkey" adds one. A list in the menu would show one account's existence inside another (R2), and a pick from it would decide nothing, because the passkey does (R3). So the first version's list, its "Add account" and their accessible names go.

**Every lock but the switch's reloads the page.** *M2* Lock, an inactivity lock and a lock from another tab end in `location.replace('/')`. A switch cannot: a reload between its tap and its read would drop the read, and the tap with it, so the switch would cost two taps; and a reload after the read would drop the key the read derived, so the first write after a switch would cost two prompts, not 33.10's one. So the switch empties the page by hand, which is M2's concern: the bridge has no account from the tap until the login (every call but `system.describe` is refused), a ceremony handed out for the account left is refused before its prompt by unit 5's scope check (its project is not the one logged into), Home and everything it prepared are unmounted, the tab's key for the account left goes with `end(projectId)` (and `completeRead` drops every other key, Note A), and the account's check is stopped before its last Lock rises. The journey `accounts-switch` and `accounts-bridge` show the first write after a switch at one prompt, and a ceremony handed out before a Lock void after it.

- *Why a reload.* It empties every holder in page memory at once: the bridge's handed ceremonies (`bridge.ts:85`), `held.ts`'s slots, `shown.ts`, the author service and the key. An in-page reset would have to list them, and would miss the next one someone adds.
- *Why it costs no prompt.* The login after the reload runs on the gate, and Studio then mounts on its account in that same page. So the login's key is held, and the first write after it is 1 prompt.
- **The bridge checks before any prompt.** Each handed ceremony keeps its project. `bridgeCall` refuses a ceremony before `perform` when its project is not the one the tab is logged into, or is no longer held, with the missing-project answer. The review a ceremony shows is built from the ceremony's own project; today `reviewOf` reads the shown author (`write.ts:183-199`). As built, the check runs first, so the shown author is the ceremony's project whenever a review is built. A commit that names a project other than its ceremony's is answered the same way before `perform`, so no review or prompt is made for a commit core would refuse (build review 33, F3). After the reload the first case cannot arise. The second covers a removal in another tab (*model*, "a ceremony for an account another tab removed prompts nothing").
- **And before its approval.** *N4* A signer-policy request sent with no ceremony (`publisher.addCredential`, `publisher.retireCredential`) goes through the host's `approve` before it is dispatched, and Studio's `approve` is a browser dialog. The same check runs before `approve`: a request naming a project other than the open one is answered as missing, and no dialog is shown.

**The open draft.** Lock and a switch save the open draft first, as leaving the editor does (MP-EDT-001: switching modes or closing a draft flushes pending edits). If the save fails, they stop, and the failed state stays on the screen. Back in that account, its own last draft opens, because the last-draft key is per account.

**Inactivity.** *R4, L9* An account locks after 30 minutes with no trusted input in any tab that shows it, and no login.

- The time is per account: the last activity in localStorage, set by a login, and at most once a minute by trusted input in a tab showing the account. Input in another account's tab does not move it (*model*, "inactivity is counted per account").
- **The first tab that finds the account idle raises its last Lock.** *N5* Every tab then compares its own login with that count, as after a Lock. Without it, a hidden tab that slept through the limit would find a fresh last activity after another tab's new login and stay open on its older login (*model*, "a tab that slept through the limit leaves the account at its next check").
- Each tab showing the account checks the time at every trusted input, on `visibilitychange` and `pageshow`, on a timer once a minute while visible, and before every bridge call and every prompt. A bridge call on an idle account answers "locked" before it reads anything (*model*). Today a lapse is noticed only at the next trusted input (`session.ts:286-300`), the flag holds no time (`gate.ts:52-64`), and the bridge checks only `author !== null` (`write.ts:130-133`).
- Past the limit the tab tries to save the open draft, then reloads into the gate whatever the save answered, since the account must not stay open. Drafts save as the person types, so only the keystrokes since the last save are at risk.
- *Why 30 minutes.* It is the read's away limit (32.21). A login after inactivity makes a fresh read, so the first write after it costs 1, and there is one clock, not two. The number is the owner's (33.15).
- The 8-hour cap is unchanged. It makes the next write read first and locks nothing, so a person who works for 8 hours is not sent to the gate.

### 33.7 Removal and Delete account

**"Remove from this browser" is in the account menu and removes the open account: 0 prompts**, behind 32.18's `beforeLeaving` for that account (its "Check your passkey" is one read). *M3* The gate keeps one removal, "Remove everything from this browser", which is today's `forgetEverything`.

- *Not over the bridge.* *N3* `project.delete` is on the `studio` surface with no gesture and no passkey (`packages/core/src/ops/project.ts:46-54`), and Studio's bridge offers it today. It runs core's `deleteProject` alone: no `beforeLeaving`, no `end(projectId)`, no sweep of the per-credential keys and no clear of the account's queue, last activity or last Lock, so the queue it leaves is the model's `stray-queue`. Studio's bridge no longer offers it, and answers it as an operation this page does not offer. A script that wants an account gone asks the person to remove it from the menu. The SDK and the command-line client keep it.

- *What goes.* The account's project in one transaction (`deleteProject`), which keeps every record another project references and drops its pending credential. Then **every per-credential key whose credential no remaining account names**, found by listing the prefixes as `forget.ts` lists them, the made-here records, names and handles of 33.1 among them. That takes the account's passkeys of every epoch, active and retired, and the records a creation writes before any commit (`recordCreated`, `noteCreated`) for a passkey whose account was never saved. A creation in progress in another tab at that moment loses those records too, and relearns them at its next read. Then its project-keyed keys: last draft, last publication, pending start, its last activity and last Lock, and its usage queue. Its session record (`end(projectId)`). Its verdicts and its flag in this tab.
- *The usage queue.* *L3* The seal, the clear and the flush each take the account's queue key. Today `sealUsageQueue` seals the page's whole localStorage through a WeakSet of storages (`report.ts:101-118`), `reportUsage` flushes the whole queue after every signature (`report.ts:199-203`), and `leftJustNow` clears it only on a `new` gate (`write.ts:66-76`). So a removal in one account would stop every later report in that page. As designed a report is queued with its write's commit, for an account the store holds, so a tab that has not heard of a removal adds nothing to the removed account's queue (*model*, "L3").
- *What stays.* Every other account's project, session record, keys in memory, per-credential records and queue, byte for byte (*model*, "removing the open account leaves the other's session, records and queue").
- *Other tabs.* They keep their sessionStorage. They hear the store's change for that project and reload into the gate. A write one of them had armed for the removed account never commits: the tap check finds no session, and a tap that had not heard yet writes the passkey and is refused at commit, as 32.8's refused commit (*model*, "a write another tab armed for the removed account never commits"). So this removal needs no "Close other Studio tabs" step.
- *The last account.* Today's `forgetEverything` runs as it is: every Studio database (the older builds' too) and every Studio key. It still asks other tabs to close first.
- *An account no login can open*, because its every passkey was deleted or lost, can be removed only with everything. Its drafts are behind the gate either way, and the person can first log into each account they can open and back it up. Kept as a limit. M3's other two options fail on the rulings: a chooser after a login lists accounts inside another account (R2), and "Remove accounts you cannot open" cannot know which those are, since a passkey deleted on another device looks like one not used yet.

**Delete account deletes the open account: 1 prompt**, as today. Its prompt signs the account close and reads the value (32.18, "The folds"). Then, in order (as built, 33.16): the account's waiting reports are read into memory; the account is removed as above; its account report is sent alone (`sendUsageOnce`), and its own queue from memory, never another account's; and `signalUnknownCredential` is called **only for the passkeys this browser made for that account**, active and retired (the made-here record). *H1* Every other passkey of the account is left to the settings line.

- The gate's line is "Account deleted here. Your device was asked to delete the passkey." only when every passkey of the account was asked and every call resolved. Otherwise it is "Account deleted here. Delete the passkey in your device's passwords settings."
- *Why.* The record is local, and no file or value can set it. So whatever else is planted, Delete account cannot ask a device to delete a passkey this browser did not make for that account (H1 a). It also makes fewer calls to an API that is reported to delete other passkeys on iOS and macOS 26 (33.12).
- *The cost.* Deleting on the iPhone an account made on the Mac shows the settings line. Today the dialog signals every passkey the browser knows (`DeleteAccountDialog.svelte:97-101`).
- A retirement asks the device about the retired passkey under the same rule (`credentials.ts:500`; *model*, "a retirement asks the device about the retired passkey only when this browser made it for that account", review 33b's n15).

### 33.8 Privacy

**On the device.** *R2* The gate shows nothing of any account, and the account menu lists no other account. A person holding the unlocked device in account A sees nothing of B until B's passkey is used. After a tap on "Sign in", the sheet lists every manifest.page passkey under the names people gave them, which R2 accepts. The gate is an interface gate, as `gate.ts` says today. All accounts share one origin's storage, so script running as Studio, an extension, or the device's owner with developer tools reads every account. This is today's limit for one account, now for several.

**On the wire, nothing links two accounts** (*argued*, from the code as read and the rules below; *model* for the queue and the bridge).

- *Usage reports.* A report carries the signing key's public key, which names its publisher (30.2). Today one queue serves the browser, and a request holds up to `MAX_REPORTS` reports in signing order, so a request could carry two accounts' keys. As designed, the queue is per account, a request is built from one account's queue only, and only the open account's queue is sent after its login. No request ever holds two accounts' reports (*model*, "no usage request carries two accounts' reports": `mixed-request` with one queue per browser).
- *What is not closed.* Two accounts' reports leave one browser from one address, minutes apart. Cloudflare's edge sees the address. The Worker logs nothing and its limiter holds the address only for its window (30.2), so nothing stores the pair. A person with two browsers on one network is in the same position.
- *Links.* A link is built from one project's state and carries that publisher's key history and records only (*read*, `packages/core/src/v2/share.ts` takes one `projectId`). No link field names a project, a browser or another account.
- *Backups.* A backup is one project (`readArchive(projectId)`). It never holds two accounts.
- *The bridge* (*read*: `bridge/studio.ts` dispatches every request to `service.call`; `project.list`, `project.open`, `project.export`, `project.import` and `project.delete` are on the `studio` surface and take any project id). *L1* With several accounts, a page script in A's view could list, export or delete B. As designed, the bridge's service runs over a view of the store that holds only the project the tab is logged into. `project.list` lists that project. Every operation that reads the store looks another project up in that view and finds nothing, by the same path as a project that does not exist. That covers `bundle.export`, which takes no project id and searches every project (`packages/core/src/bundles.ts:142-148`), and any operation added later. Records and certificates are shared by hash across accounts, so the view finds a record only while the open project references it (the reachability a removal keeps) and a certificate only when it is of the open project's publisher. A hash another account holds, which every public link of that account carries, answers as one no record has, in every operation (build review 33, F1). `project.import` merges into the open project and never adds one: its `strategy: 'new'`, which today imports a file into a new project and skips the check Home's Restore makes (`RestoreDialog.svelte:53-54`), is refused (*N7*; *model*, "the bridge answers another account's project exactly as it answers a project that does not exist"). `project.delete` is not offered (33.7, *N3*).
  - *Limit.* *L8* This holds for a caller confined to `window.manifest`. A script running as Studio can open IndexedDB, list localStorage keys, which carry project ids, and call the Signal API. The first paragraph's limit is that one.
- *The passkey sheet.* The provider lists every manifest.page passkey on the device. That list is the provider's, and it now shows the names people typed (33.5). The provider stores a name in clear and syncs it to every device of that provider account, and it shows in the sheet, the passwords app, shared password groups and exports. Since the first visit takes the publication's name, that name goes to the provider. Whether that is acceptable is the owner's call (33.15).

### 33.9 Security

**S1. One key, one account.** *M1, L4* The store refuses to hold an account whose selected chain names, in any epoch, a key id **or a credential id** that another held account's selected chain names.

- It counts each held account's selected chain. A restore also stores side branches by hash (`import.ts:166-183`), and they count once selected. So S1 is checked inside the transaction of every commit that moves `selectedAuthorityHash`: `commitFoundedPublisher`, `commitImport` and `commitAuthority`.
- `commitFoundedPublisher` takes the whole chain and stores every epoch in its one transaction. Today a sign-in stores epoch 0 there and each later epoch alone (`gate.ts:164-178`), so a refusal at a later epoch would leave an account with epoch 0 only, and two tabs could interleave between the transactions.
- The refusal is a conflict `shared-key`, and its line is "Another publisher here uses this passkey. Use another browser profile for it." *L5*
- *A missing certificate.* A selected chain is walked from its last epoch back to epoch 0. A walk that meets a missing certificate cannot count the keys before it, so beside another account it answers `shared-key` too: S1 does not rest on every writer keeping chains whole (build review 33, Note B).
- *Why credential ids.* Per-credential records are keyed by credential id. With S1 by key id only, a file whose own key carries a held credential id would make two accounts claim one passkey's records, and a login matching by credential id would open neither (M1). The login's signature check (33.3, step 0) stops such a file from counting. S1 keeps the store from ever holding one (*model*, "M1").
- *Which side loses a clash.* As designed, every account here was made here or counted by a passkey (33.3, 33.4). So a clash is between two accounts that each passed a login, which is L5's case. The account held stays, and the newcomer is refused with the line above.
- *L5, kept as a limit.* MP-ACT-004 lets a command-line client add an agent credential to another publisher. Studio's flows never do, since each add is a `create()`. A person whose one passkey is in two publishers can hold only one of them in a browser. Retiring the key from one does not help, because S1 counts every epoch.
- *What it guarantees.* Every per-credential record (the pin, capacity, verdicts, last value, replaced bytes, roaming, made-here, name) belongs to exactly one account. A passkey that answers a login counts for at most one account (33.3, step 2). And with sessions per account, one passkey has one basis in the browser (33.2).
- *A longer history that clashes.* If an account's longer history names a passkey another account here holds, the history is not taken and the copy is `ahead` with the line above. Removing the other account resolves it (*model*, "a longer history that names a passkey another account here holds").
  - *As built.* `value.merge` takes a longer history in one commit: `AuthorityCommit.between` carries the epochs between the held one and the last, stored in the same transaction, and S1 runs over the whole selected chain. So a clash at any new epoch takes none of them, and the account never selects an epoch the merge did not judge under 29.5, such as one that retires the key it signs with (build review 33, F2).

**Limit 3, restated.** *R1* A tab holds the keys of one account, as today. Script running as Studio in that tab after a read can use them on that account's passkeys while the tab holds them. Script present at a read already sees that read's PRF result (32.19 part 6), so this adds nothing for it.

**Can one account's data, value, pin or key be read, sealed or written under another's passkey?** No, by these holds (*model*, the invariants `wrong-key`, `cross-account`, `overwrote-another-account`, `wrote-foreign-passkey`, `shared-key` and `shared-credential`, over 400 seeded runs of 80 steps). Each is reached once its rules are taken away, so none is cited in vain: the walk reaches `cross-account` as built, and its own test reaches it with S1 off, one record per browser and keys found by account at once (33.13).

- A value on passkey X is opened and sealed only with the key a read of X derived (32.19). That is unchanged.
- A write is prepared only under the session of its own project, for a passkey active in that project's history (core's prepare, as built, with the port now taking the project).
- A key is used only for the session it was derived for (33.2).
- A pin is a credential's, and S1 makes a credential one account's.
- A read is merged only into the account the rule chose, and judged under that account's history.

**The R4-2 refusal holds per account.** `openValue` runs with `held` set to the account the read resolved to. A value of another publisher is `another-publisher`, refused whole, and the copy is `ahead`.

**S4. A planted account cannot pass for an existing one.** *R2, H1* The gate shows no account, so there is nothing to imitate. And a file never adds an account by itself (33.4), so an account exists here only if a passkey counted for it, which a planted file's account cannot get.

**Replace over another publisher's value goes behind "Replace anyway".** *R5* `unread.ts` offers Replace over `another-publisher` behind its one confirmation today (`choicesOf`). As designed, "Replace anyway" comes first: a step that says "Replace anyway?" and "This passkey holds another publisher.", with "Cancel" and "Continue", then today's confirmation. Prompts: 1, as today, with one step more. Under 33.3 a login never opens an account through a passkey whose value names another publisher unless that account holds the passkey itself, so this case needs L5's double membership or a value written on another device.

**What is left.** The first version's two open cases are gone: a planted account restored first cannot exist (33.4), and Replace over another publisher is behind R5.

### 33.10 Prompts, today and as designed

Read off the model (*model*, "33.10, the prompt table"). "In two taps" means a login on the gate, then the act. *P*

| Path | Today | Designed | Why it changed |
| --- | --- | --- | --- |
| Create an account, nothing held | 1 | 1 | |
| Log in to a held account | 1, its Unlock | 1, "Sign in" | R3 |
| Sign in, nothing held, the passkey holds a value | 1 | 1 | |
| Sign in, nothing held, a founding passkey that holds nothing | 3 | 3 | |
| The owner's case: the Mac's passkey holds B's value | Remove (0, and A's drafts are gone), then 1 | **1**, and A stays | |
| The owner's case: the Mac's passkey holds nothing yet | Remove (0), then 3 | **3**, and A stays | P: the first version said 1 |
| A new account in a browser that holds one | Remove (0), then 1 | **1** | |
| A passkey another device added to a held account, holding the value | 1 by a passkey this browser knows; the new one is not offered | 1 by either | |
| The same passkey, holding nothing | 1 by a passkey this browser knows | 1 by a passkey this browser knows. The new one is now in the sheet and is refused, so picking it spends 1 | P; R3 lists every passkey |
| Restore a backup with nothing held, then in | 0, then 1 | 0, then 1 | |
| Switch to another account held here | Not possible | **1** | R1: the first version said 0 |
| Switch back, then the first write | Not possible | **1, then 1** | R1 |
| Two tabs on two accounts, each write | Not possible | 1 | |
| Back after 30 minutes away, to look | **0** | **1** | R4 |
| Back after 30 minutes away, to publish | 2 from one tap | 2, in two taps | R4 |
| The first write after a reload | 2 from one tap | 2 from one tap | |
| The first write after 8 hours of work | 2 from one tap | 2 from one tap | |
| A second tab on the account a Lock or a switch left, to look | **0** | **1** | R1, and 33.15 question 3: the Lock reaches every tab |
| A second tab on the account a Lock or a switch left, to publish | 2 from one tap | 2, in two taps | R1 |
| Publish while the read counts | 1 | 1 | |
| Replace over another publisher's value | 1 | 1, with one step more | R5 (not in the model) |
| Lock | 0 | 0 | |
| Remove the open account, one of several | Not possible | 0, or 1 when the person takes `beforeLeaving`'s offered read | |
| Remove everything | 0 | 0 | |
| Delete account, one of several | Not possible | 1 | |
| Delete account, the only one | 1 | 1 | |

Two rows cost more than today, both a look: an account after 30 minutes away, from 0 to 1, which R4 asks for; and a second tab on an account a Lock left, from 0 to 1, which follows from Lock reaching every tab (33.15, question 3). Two keep their count and need a second tap (R1, R4). The switch rows are new paths; against the first version they rise from 0 to 1, which R1 asks for.

### 33.11 Migration

**None is needed: nothing is live.** The first load of this build on a staging browser meets one project with one publisher. That is one account, and nothing in IndexedDB moves.

- The session record `current` is deleted unread by the session database's upgrade to version 2. The next write runs a read first, from one tap.
- The flag `manifest.studio.unlocked` is not read. Each tab shows its gate once: 1 prompt.
- The browser-wide keys that become per account (the usage queue, last draft, last publication) go to that one account when the browser holds exactly one, and are dropped otherwise. The second-passkey dismissal is dropped (33.16).
- The per-credential keys stay as they are. No made-here record exists for a passkey made before this build (today's record is for roaming keys only), so Delete account of a staging account shows the settings line. Staging passkeys keep their minute names (33.5).
- *Kept as a limit.* *N7* On main a page script can add another publisher's project through the bridge's `project.import` with `strategy: 'new'`, which Home's Restore would refuse. A staging browser where a script did so holds two publishers, and this build would show them as two accounts that S1 never checked, since S1 runs at commits, and that no passkey counted. Nothing is live and only a script could have done it, so no check runs at the first load; the bridge no longer allows it (33.8).
- *Tabs of the older build.* *I5* A reload loads the newest build, since the service worker answers a navigation from the network first (`apps/web/src/sw/policy.ts:51`). When the new build upgrades the session database to version 2, a tab of the older build closes its connection on `versionchange` (`session.ts:144`); its next session call opens version 1, is refused, and that tab carries on with a session in memory, as a private window does. It keeps working alone until it reloads, and other tabs no longer hear its reads.

### 33.12 Unverified on real devices, and what each claim rests on

Nothing in this section has run in a browser. These are the platform beliefs it adds or leans on. Each goes into `platform.ts` as an assumption with a comment, beside the existing ones (32.21).

| Function | Assumes | If a device shows otherwise |
| --- | --- | --- |
| `discoveryReadCarriesPrf()` true (new) | A `get()` with no allow list evaluates PRF for whichever passkey the person picks. Today's "Sign in" already rests on it, and it is measured on the virtual authenticator only (32.19 part 1). Under R3 every login is such a read | *L7* A held account opens, and its first write reads again with the allow list: 2 from one tap. An account not held goes to recovery when its passkey founded it (3 prompts, and the copy starts `ahead`), and is refused when the passkey was added later (`read.ts:225-237`, `:256-263`) |
| `discoverySheetListsEveryPasskey()` true (new) | With no allow list, the sheet offers every manifest.page passkey the device holds, synced ones included, and the path to another device. The owner's case and R2's sheet rest on it. Inferred from the owner's sign-in after "Remove", not recorded | The owner's case is not reachable on that platform. "Sign in" offers another device, and the account stays held |
| `userHandleIsTheOneCreated()` true (new) | A discoverable passkey's assertion returns the `user.id` set at its creation. Step 0 of 33.3 rests on it for founding keys | A founding passkey fails its handle check. It opens its account only through its value, and one that holds nothing is refused |
| `canRenamePasskey()` (new): `signalCurrentUserDetails` exists | Chrome and Edge 132 and later, Safari 26. Unverified: whether it needs user activation, and whether Google Password Manager shows the new name (Chrome's guide says both). On Apple 26 it is reported to touch only that user id (*reported*) | Rename is not offered, or the sheet keeps the old name |
| `nextPromptNeedsNoTap()`, `creationKeyIsTheReadKey()`, `ownAuthenticatorAnswered()`, `sealsAtTheTap()` | As 32.21. Unchanged | As 32.21 |

The first version's row "Not needed: an allow list narrows the sheet" is gone with Unlock. *R3*

**For the owner's device run, on the iPhone and the Mac.**

1. *The Signal API report.* *names* On iOS and macOS 26, `signalUnknownCredential` and `signalAllAcceptedCredentials` are reported to delete passkeys of other accounts on the same RP id when those accounts are stored as combined password and passkey entries (*reported*: Corbado; WebKit bugs 302624 and 322267; deleted items said to stay 30 days in the Passwords app's Deleted section). Today's Delete account and retirement call `signalUnknownCredential`. Studio's entries hold a passkey alone, so the condition may not apply. Run it with two accounts held, each with its own passkey: Delete account of one, then check that the other passkey is still in the sheet and in Passwords.
2. *The sheet.* Every passkey is listed with no allow list, under the name typed, synced ones and the path to another device included.
3. *A rename.* On Safari 26 and Chrome, `signalCurrentUserDetails` changes the name in the sheet and in the passwords app, and no other passkey changes.
4. *The prompt table.* Each row of 33.10.
5. *The untracked login.* In Safari's private browsing, and on a phone with its storage nearly full, a login whose account note this browser would not keep is marked untracked and stays open: no other tab can lock it and idle is not counted (33.16). Check that a login in a private window keeps its note (Lock in another private tab sends it to the gate), and what a full storage does (build review 33b, Note 1).

Also unmeasured: one session record per account in IndexedDB and one flag in sessionStorage, which are evicted as today's one record is; the last-activity check on a phone that discards tabs; and how a person tells passkeys apart in the sheet by the names they typed.

### 33.13 The model and its tests

`packages/core/test/v2/accounts-model.ts` is a pure-TypeScript state machine: accounts, session records, tabs (the account shown, the login flags, the keys in memory, the page's handed ceremonies and chosen backup), the passkeys (credential id, public key, user handle, the publisher each was made for, what each holds), armed writes, usage queues and requests, the last activity of each account, and a prompt counter. `Variant` turns each rule on or off. `DESIGN` is this section, `FIRST` is the first version as review 33 attacked it, read under R3, and `AS_BUILT` is main. `violations()` names every invariant broken in a state.

**What changed in the model.** *model*

- The gate is `signIn` alone. The per-account Unlock is left only as built.
- A passkey's credential id and its public key are separate, so M1 can be written. A passkey has a user handle, and the publisher it was made for, a fact of the world that no browser holds. So H1's harms are invariants: `opened-by-foreign-passkey`, `wrote-foreign-passkey` and `signalled-foreign`. The open-account invariant reads the world, not the rule it checks, so a mutation of the rule cannot blind it.
- Handed ceremonies and the page they live in, the inactivity check, Lock in every tab and per-account usage are modelled.
- New invariants: those three, `prompt-for-hidden-account` (M2), `two-open-in-a-tab` (R1), `open-while-idle` (R4), `shared-credential` (M1), and `report-lost` and `stray-queue` (L3).
- The walk taps after another tab's change whether or not the tab still shows the account. The first version's walk tapped only when it did, so a switch during a ceremony never ran.
- The model does not hold key-accept proofs. A planted file names a real passkey only as its founding key, or gives its credential id another key, since a file cannot forge a real passkey's proof.

**What review 33b changed in the model.** *N1, N5, N6, n15, n16*

- Step 4 asks that a new publisher's history name the passkey before it adds it, and the invariant `held-unopened` names an account a login added and did not open.
- `lastLock`, a new rule: the first idle check raises the account's last Lock, a count, and every check compares the count the tab's login saw. A tab that slept through the limit then leaves at its next check.
- A refused login leaves a chosen backup waiting, "Create a passkey" drops it, and a login after 30 minutes answers `file: 'expired'`.
- Recovery reads the user handle the device returned, not the world's fact of which publisher the passkey founded, so a device that returns another handle is modelled (33.12's `userHandleIsTheOneCreated()` false).
- New tests: N1's value whose history does not name the passkey; a founding passkey whose device returns another handle (review 33b's n3); N5's sleeping tab; N6's wait and what ends it; a retirement under the made-here rule (n15); a ceremony handed out before the limit and tapped after it (n16).

Run in a clone of 69de0700 with this section's model: `bun test test/v2/accounts-model.test.ts` in `packages/core` ran 53 tests and none failed; `tsc --noEmit -p test` in `packages/core` is clean.

**Each bad sequence, and the rule that closes it.** Each test runs under `DESIGN`, where the sequence holds, and without the rule, where it breaks.

| Test | Breaks without |
| --- | --- |
| The owner's case, the Mac's passkey holding a value, and holding nothing | As built: the only way out removes the account held |
| A retired passkey; a value that does not name the passkey read | `resolveHeldFirst` (`unlocked-by-inactive-key`) |
| Review 33's H1 sequence, phone-key empty and holding A's value | `FIRST` (`opened-by-foreign-passkey`, `wrote-foreign-passkey`, `signalled-foreign`) |
| H1, each closure on its own | The founding handle; the value first; the wait; made-here |
| M1, a file founded on the spoofed id, and one that adds it in a later epoch | The signature check (`opened-by-foreign-passkey`); S1 by credential id (`shared-credential`) |
| On a gate that holds nothing, H1's file waits and never opens | As built (`opened-by-foreign-passkey`) |
| A file of a held account's own publisher, chosen at its locked gate | The wait on an empty gate only (`restore: 'login-any-gate'` merges it) |
| A chosen backup waits 30 minutes at most; a restore adds nothing by itself; in an account, its own backup merges (m11) | The time limit; the wait; the merge into the account's own project |
| A login flag earned before a removal | `unlockBy: 'project'` (`unlock-not-earned`) |
| Two tabs on two accounts; the L3 race | `session: 'account'` |
| A session one account's read made | S1, sessions per account and keys by session, all three (`cross-account`) |
| A key found by its session | `keyBy: 'session'` (`wrong-key`) |
| A write armed before a retirement (m9); a session whose passkey a merged history retired | The retirement's end of that session; prepare's active-key check |
| Lock in every tab (m10) | Lock's end of the session; Lock in every tab |
| A switch is a login | `lock: 'account'` (`two-open-in-a-tab`) |
| M2: a switch voids ceremonies, with and without a write; a removal in another tab | The reload; the check before the prompt (`prompt-for-hidden-account`) |
| Inactivity per account; a bridge call when idle; a ceremony tapped after the limit (n16) | `idleLocks` (`open-while-idle`) |
| A tab that slept through the limit (N5) | `lastLock` (`open-while-idle`) |
| A value of a publisher not held whose history does not name the passkey (N1) | `resolveHeldFirst` (`unlocked-by-inactive-key`) |
| A founding passkey whose device returns another handle opens by its value only | (pins step 0's value arm) |
| A chosen backup at 30 minutes; a refused login and "Create a passkey" (N6) | (pins the wait's ends) |
| Remove only the open account (M3); Delete account and made-here, retired keys included (m13); a retirement of a passkey made elsewhere (n15) | `removeOne`; made-here |
| L3, per-account usage | `usage: 'account'` (`sent-after-removal`, `report-lost`, `stray-queue`) |
| The prompt table of 33.10 | (each row against today) |

**The walk.** 400 seeded runs of 80 steps over 21 operations, handed ceremonies and planted and spoofed files among them. `DESIGN` breaks none. With a rule taken away, it finds these (*model*):

| Taken away | Found |
| --- | --- |
| The queue per account | `mixed-request` |
| `resolveHeldFirst` | `unlocked-by-inactive-key` |
| Keys by session | `wrong-key` |
| Flags by project | `unlock-not-earned` |
| The founding-handle check | `opened-by-foreign-passkey` |
| The bridge check before the prompt | `prompt-for-hidden-account` |
| Lock and the switch per account | `two-open-in-a-tab` |
| The inactivity lock | `open-while-idle` |
| The last Lock an idle check raises (N5) | `open-while-idle` |
| S1, with files committed at the gate | `shared-credential`, `shared-key` |
| All of the first version (`FIRST`) | `open-while-idle`, `opened-by-foreign-passkey`, `prompt-for-hidden-account`, `report-lost`, `shared-credential`, `signalled-foreign`, `two-open-in-a-tab`, `wrote-foreign-passkey` |
| All of it (`AS_BUILT`) | among others `cross-account`, `mixed-request`, `shared-key`, `unlock-not-earned`, `unlocked-by-inactive-key` |

Eight rule changes reach nothing in the walk alone: sessions per account, usage per account, S1, the value first, files committed at once, the wait offered on every gate, made-here and removing one account. Each closes a sequence another rule also closes, so each has its own test above. `sent-after-removal` is reached by its own test (L3), not by the walk.

**Mutations** (*model*). `accounts-model.ts` was changed one line or block at a time, the 53 tests run, and the file restored each time. 55 mutations, run again after review 33b's changes: the author's 34 (m24's and m34's anchors moved to the new text), review 33b's 16 (n4 restated as a refused login that drops the file, n13 as the N1 check removed) and 5 for this revision (p1 to p5). 48 caught, 7 survived, each equivalent, none missed.

| Mutation | Result |
| --- | --- |
| m1: S1 removed from the longer-history read only | Caught |
| m2: the tap check ignores the account's removal | Equivalent: the removal deletes that account's session first |
| m3: the commit ignores the account's removal | Equivalent, for the same reason |
| m4: prepare ignores `ahead` | Caught |
| m5: prepare ignores whether the session's passkey is active | Caught, by a new test: a merged history retires that passkey |
| m6: another publisher's value does not set `ahead` | Caught |
| m7: removal keeps this tab's flag | Equivalent: project ids are never reused |
| m8: removal sweeps no per-passkey record | Caught |
| m9: retirement leaves the retired key's session | Caught, by a new test |
| m10: Lock ends no session | Caught, by a new test |
| m11: a backup of the open account adds a second account | Caught, by a new test |
| m12: an ambiguous passkey picks the first account | Caught |
| m13: Delete account does not signal retired keys | Caught, by a new test |
| m14: no founding-handle check | Caught |
| m15: no signature check | Caught |
| m16: the backup before the passkey's value | Caught |
| m17: a restore commits an account at once | Caught |
| m18: Delete account asks about every passkey named | Caught |
| m19: S1 by key id only | Caught |
| m20: a switch does not lock the account left | Caught |
| m21: a login keeps the tab's other logins | Caught |
| m22: the bridge checks after the prompt | Caught |
| m23: a reload keeps handed ceremonies | Caught |
| m24: no inactivity lock | Caught |
| m25: Lock locks only this tab | Caught |
| m26: a backup merges into another publisher's account | Caught |
| m27: in an account, another account's backup is added beside | Caught |
| m28: a login opens through a passkey not active after the merge | Caught |
| m29: Remove takes an account the tab does not show | Caught |
| m30: a report is queued at the signature | Caught, by the new invariant `stray-queue` |
| m31: a bridge call skips the inactivity check | Caught |
| m32: step 5 counts a backup of a publisher held here | Equivalent: a publisher can be held only if another tab added it after the restore, and S1 then refuses the second account at the same step |
| m33: the waiting restore offered on a gate that holds accounts | Caught |
| m34: a chosen backup waits with no time limit | Caught |
| n1: step 0's value arm accepts any value | Caught |
| n2: the handle arm accepts any founding handle | Caught |
| n3: the value arm removed | Caught, by a new test: a device that returns another handle |
| n4: a refused login drops the waiting file | Caught, by a new test |
| n5: no founding check for a waiting file | Caught |
| n6: no founding check for held accounts | Caught |
| n7: last activity moves every account | Caught |
| n8: the phantom invariant reads `foundedFor` | Caught |
| n9: Lock ends no session in other tabs | Caught |
| n10: a reload keeps the waiting file | Equivalent: a reload empties page memory |
| n11: the bridge check ignores a removed project | Equivalent: `remove` clears every tab's shown account at once |
| n12: Delete account flushes its queue after the removal | Caught |
| n13: step 4 adds a publisher whose history does not name the passkey (N1) | Caught, by a new test |
| n14: S1 skipped when a login adds an account from a value | Caught |
| n15: a retirement asks about every passkey | Caught, by a new test |
| n16: no inactivity check before a ceremony's commit | Caught, by a new test |
| p1: the idle lock raises no last Lock (N5) | Caught, by a new test and the walk |
| p2: a tab's check ignores the age of its login (N5) | Caught, by a new test and the walk |
| p3: "Create a passkey" keeps the waiting file (N6) | Caught, by a new test |
| p4: an expired file still waits for the login (N6) | Caught, by a new test |
| p5: `held-unopened` is never recorded | Equivalent alone: with N1's check no login adds an account it does not open; with n13 the N1 test catches it |

The model does not hold the editor, the publish review, a passkey's capacity, forks, the copy states beyond `ahead`, or the names themselves. Those are unchanged by this section or tested elsewhere.

### 33.14 Build plan

Each unit ends in its own check and leaves main working. Units 1 to 5 change no screen. **Units 3 and 4 must not land before unit 1**: sessions per account without S1 let a planted account write over a held account's value (33.2), and the login's new account relies on S1 in its commit. Design language 3 has landed (6f67e9ce), so unit 6 waits on nothing.

**Until unit 6, one account behaves as today.** A browser with one account keeps today's screens and today's prompts after every unit. So units 1 to 5 switch on only what no person can see, and build the rest switched off or leave it to unit 6. The rules that would change a prompt or a screen wait for unit 6, which switches them on with the screens: the one login in place of Unlock, the waiting restore, the inactivity reload, Lock in every tab, and made-here signalling in Delete account and a retirement (33.15, question 5).

*As built, unit by unit.*

| | Switched on | Built and switched off | Not built: unit 6 |
| --- | --- | --- | --- |
| 1 | S1 in the three commits; the founding chain in one transaction | | |
| 2 | The session port by project; `value.merge`'s `shared-key` | | |
| 3 | Session records per account; keys by session; `end(projectId)` | | |
| 4 | `passkey-note.ts`: each creation here keeps the passkey's name and handle at the creation and its account at the commit; "Remove everything" takes them | `accounts.ts`: `resolveRead`, the login flag by project id (`markLogin`, `loginOf`), the last activity and last Lock with `checkAccount`, `sweepAccount`; `passkey-note.ts`'s `mayAsk` | The waiting backup with its 30 minutes and its lines (N6); `foundStudio` adding a project; the handle learned at a verified login; the check points of 33.6 and their reload; `forgetAccount` (`deleteProject`, `sweepAccount`, `end`); the per-account keys and usage queue, with seal, clear and flush by key; 33.11's first load |
| 5 | The bridge's own service over `oneProjectStore`; the `scope` check before `approve` and `perform`; `project.delete` off the bridge; the bridge's added passkey named by Studio | | The name typed by a person for that passkey (N4's other half): until unit 6's field it takes Studio's minute name, never the script's |

Nothing about a passkey is lost by waiting for the unit 6 column: a per-account key or the queue can be moved at its first load as 33.11 says, while a passkey's name, handle and account can be learned only at its creation, which is why those are on now.

*Build review 33, closed.* Each finding's run is a committed test that failed before its change and passes after it.

| Finding | Change | Test |
| --- | --- | --- |
| F1: through the view, another account's record hash answered unlike an unknown one | `oneProjectStore` puts the store's `projectRecord` and `projectAuthority` in place of `getRecord` and `getAuthority`: a record the open project references, a certificate of its publisher (33.8) | `packages/core/test/v2/accounts.test.ts`, 33.8 F1; `tests/unit/bridge-scope.test.ts`, every recorded operation that takes a hash, under the open account, with each of B's hashes and an unknown one |
| F2: a clash at a later epoch left the epochs before it selected | One `commitAuthority` for the whole extension, with `between` (33.9) | `accounts.test.ts`, the two F2 sequences |
| F3: a commit naming another project reached its prompt | `bridgeCall` refuses it before `perform` (33.6) | `bridge-scope.test.ts`, F3 |
| Note A: the one epoch rested on a tab reading one account | `completeRead` drops the tab's other keys (33.2) | `tests/unit/session.test.ts`, Note A |
| Note B: the S1 walk passed a missing certificate | `sharedKey` fails closed (33.9) | `packages/adapters-browser/test/one-key.test.ts`, Note B |
| Note C: two services in a tab, and no lease | The store port's comment says what orders them (`ports/store.ts`, `ceremony`) | None: no behaviour changed |
| Note D: `resolveRead` trusted its claims' chains | `resolveRead` verifies each chain (33.3, step 0) | `tests/unit/accounts.test.ts`, Note D; the file's histories now carry real approvals |

`publication.adopt` and an image a draft shows are not second oracles: adopt refuses another publisher's link before it looks anything up by hash (`remoteOfLink`), and the compiler refuses an `asset:` hash the draft does not hold before `edition.prepare` loads one. Each has an equality test beside F1's.

| Unit | What | Tests it adds |
| --- | --- | --- |
| 1. Store | S1 by key id and credential id over each held account's selected chain, inside the transaction of `commitFoundedPublisher`, `commitImport` and `commitAuthority` *M1, L4*. `commitFoundedPublisher` takes and stores the whole chain *L4* | adapters-browser, with fake-indexeddb: a second account sharing a key id is refused; one sharing a credential id under another key id is refused; a longer history that names another account's credential is refused; a side branch does not count until selected; a refusal at a later epoch leaves no project; honest accounts pass; a removed account frees its keys |
| 2. Core | `SessionPort.session`, `verify` and `end`, each taking the project *L2*; the service over a one-project store view for the bridge *L1*; `value.merge` reports `shared-key`, so the API schema and the packed fixtures in `tests/api-fixtures/v2` move (as built: the schema's two enums take `shared-key`; no recorded fixture reaches it, so none moved) | core: a snapshot of project A never reaches a prepare, merge or commit of project B; through the view, `bundle.export` finds no snapshot of another project *L1*; `tests/unit/vouched-scan.test.ts` pins the port's new members (as built: `packages/core/test/v2/accounts.test.ts` pins the project each call names; vouched-scan pins Studio's session rules and is unchanged) |
| 3. Studio session | `session.ts`: records per account (database version 2, `current` deleted), the key map by session id, the channel naming its project, `end(projectId)` with its four callers *L2* (as built: with no project, as from the gate's removal, it ends every record), activity on the shown account | `tests/unit`: the model's session sequences replayed against `createSessions` (two accounts, two tabs, the L3 race, keys by session id, Lock of one account) |
| 4. Studio login and accounts | `resolveRead` with step 0's proof *M1, H1*, run before `judgeRead` *L6*; one flag per tab, by project id *R1*; Restore on the gate only while it holds no account, the chosen backup in page memory for 30 minutes at most, with its line and "Cancel" *H1*; `foundStudio` adds a project; the made-here record *H1*; names and handles per credential *names*; the last activity and last Lock, their check points and the reload *R1, R4, L9*; Delete account and retirement signal made-here passkeys only *H1*; per-account keys and queue, with seal, clear and flush by key *L3*; `forgetAccount` and the last account's `forgetEverything`; the first load of 33.11; step 4's condition *N1*; the last Lock as a count raised by the first idle check *N5*; what ends a chosen backup's wait *N6*; the handle compared directly and the last epoch's key *I1, I2*; the name recorded at the creation *I3* | `tests/unit`: `resolveRead` against the model's `signIn` on every row of 33.3's table, with real ES256 keys (synthetic, software): an assertion by X does not count an account whose key for X's credential id is another; a founding claim with a 16-byte handle, or a 32-byte handle of another `createdAt`, is refused; the right handle, or a value naming the account, is accepted *M1, H1*; review 33's H1 sequence and M1 file are refused, and a held account's gate offers no Restore; removal leaves another account's keys byte for byte; the inactivity check at each check point |
| 5. Bridge scope | `bridgeCall` refuses a ceremony of another or a removed project before `perform`, and builds the review from the ceremony's project *M2*; the bridge's service over the one-project view; `project.import` merges into the open project only, and `project.create` is refused *N7*; the same check before `approve` *N4*; `publisher.addCredential` named by Studio, never by the script *N4*; `project.delete` taken off the bridge *N3* (as built: the bridge has its own author service over `oneProjectStore`, and a `scope` hook asked before `approve` and `perform`; a refusal answers as core does for a project that does not exist; until unit 6's name field, a passkey the bridge adds takes Studio's minute name. The bridge's service keeps its own ceremony lanes, so a script's ceremony and Studio's own on one project are ordered by the store's revisions rather than by one lane) | `tests/unit`: for every operation that reads the store, the answers for another project and a missing one are equal *L1*; a ceremony handed out before a Lock is void after it |
| 6. Screens | The gate's one shape *R2, R3*; a tab whose prompt is open when its account locks elsewhere shows the outcome, then reloads *N2*; the first visit with the name first *names*; the menu with "Lock" and no list of accounts *R1*; Passkeys, with the name field on add and Rename where the call exists *names*; "Replace anyway" over another publisher *R5*; Remove of the open account and the gate's "Remove everything" *M3*; Delete account per account. `factory/reference/flow.md` screens 0, 0a, 5 and 5a change with them | Layout at 320, 390, 768 and 1280 in Chromium, Ladybird and Playwright WebKit, looked at |
| 7. Journeys | Below, and their rows in `tests/e2e/prompt-table.ts` | Below |
| 8. Review and device | An independent Codex review of units 1, 2, 4 and 5 (storage, the session boundary, the login rule, the bridge), as AGENTS.md requires for those areas; then the owner's device run (33.12) | Findings closed; results recorded |

**The protocol-level test plan for M1.** *M1*

- `packages/protocol` pins the fact the design rests on. A founding descriptor whose credential id is another passkey's verifies under `verifyAuthorityChain`, with the same credential id and a different key id (review 33's `review33-spoof.test.ts`, run again here at 51953209). A later epoch that adds an attacker key labelled with another passkey's credential id verifies too, with the attacker's own key-accept proof, since the proof's `credentialId` member is not under its signature (review 33b's `review33b-spoof-later.test.ts`, run: 1 pass). Both are unit 1's first tests.
- `packages/adapters-browser` holds S1 by both ids, as unit 1 lists.
- Studio's `tests/unit` holds the login's proof, as unit 4 lists.

**Journeys** (Chromium's virtual authenticator with a synthetic PRF, credentials copied between browsers as `second-device` does):

- `accounts-two`: create A, named on its first screen, and publish; Lock; "Create a passkey" makes B, named the same way, and B publishes. Each passkey's value holds its own publisher. The gate shows no account. Each act is 1 prompt. Where CDP's credential list carries the user name, each passkey carries the name typed.
- `accounts-other-device`: the owner's case, twice. Browser 2 creates B, once publishing there and once not. Browser 1 holds A, locked. "Sign in" picks B: 1 prompt, or 3 when B's passkey holds nothing. A's drafts are unchanged afterwards.
- `accounts-switch`: A, then B, then A in one tab. Each switch is Lock and "Sign in", 1 prompt, and the next publish 1. A second tab on B publishes at 1 prompt until a Lock of B in the first tab sends it to the gate. A draft open in the editor is saved before the switch and opens again in its own account.
- `accounts-idle`: with the clock moved 31 minutes, the next input sends the tab to the gate, and another account's active tab stays.
- `accounts-remove-one`: remove A from its menu. B's drafts, per-credential keys and session record are unchanged. A's keys are gone. A tab left on A shows the gate.
- `accounts-delete-one`: Delete account of A, 1 prompt. The signal stub records only the passkeys this browser made for A. `/usage` gets A's account report alone, and no request carries B's key. B is unchanged.
- `accounts-planted`: review 33's H1 sequence with a real file, a backup founded on a passkey added to A elsewhere. A's locked gate offers no Restore. On a gate that holds nothing, the file waits, and signing in with that passkey adds nothing when it holds nothing, and adds A from its value when it holds A's. Nothing is signalled.
- `accounts-bridge`: from A's page, `project.list` lists A only; `draft.list` and `bundle.export` for B answer as for a missing project; a ceremony handed out before a Lock is void after it.

**The amendment rows** (drafted here; the coordinator adds them to `factory/amendments.md`):

| Date | Spec text | Amendment | Reason |
| --- | --- | --- | --- |
| The day unit 5 lands | MP-API-027 ("project.list, publication.list, draft.list, library.list, and publisher.read expose the local data needed to build the complete workspace"), MP-API-005 (project.import with preview and apply), and API.md's `bundle.export` row, as they apply to Studio's operations bridge | Over Studio's bridge (`window.manifest` on the Studio host), every operation that reads or writes the store reaches only the account the tab is logged into. `project.list` lists that project alone. Any other project id is answered as missing, by the same path as a project that does not exist. `bundle.export` finds that project's snapshots only. `project.import` merges into that project and never adds one. A ceremony handed out over the bridge is refused before its prompt when its project is not the one the tab is logged into. The SDK and the command-line client are unchanged | DESIGN 33: with several accounts in one browser, a page script in one account's view could otherwise list, export or delete another account's data. Design review 33, M2 and L1 |
| The day unit 4 lands | The 2026-11-22 row: "A browser with a publisher unlocks with one passkey prompt per browser session, and "Lock" ends the session" | A browser may hold several accounts, each one project with one publisher (MP-LOC-001). The gate names none and offers one login, and the passkey that answers decides which account opens or is added. A tab is logged into one account. A login lasts for the tab's browser session until Lock, a switch to another account, or 30 minutes with no input in that account in any tab of the browser | Owner rulings on DESIGN 33 (2026-11-25): "switching should lock an account", "a login is a login, if an account is locked you need the passkey to open it", "after a period of inactivity we need to force re-auth" |

### 33.15 Open for the owner

The design was written on each recommendation. The owner answered all five on 2026-11-25 (`factory/trail.md`): 1, not the publication's name, "A user can have more than 1 publication, so this doesn't work", so the passkey takes the publisher's name, asked in its own field (33.5); 2, "Thats fine"; 3, "Sure"; 4, "Switch account", which locks and opens the passkey picker in one step, beside "Lock" (33.6); 5, "Yep". The questions as they were put:

1. **The passkey takes the publication's name typed on the first screen.** The provider stores that name in clear, syncs it, and shows it in the sheet, the passwords app, shared groups and exports. Recommended: yes. The person types it at that moment, it is what tells two accounts apart in the sheet, and what the provider already holds of the account is sealed. The other choices are a second field for the passkey's own name (more copy) or the minute name (passkeys cannot be told apart).
2. **The inactivity limit.** Recommended: 30 minutes, the read's away limit, so there is one clock.
3. **Lock, and so a switch, locks the account in every tab of this browser.** Recommended: every tab, so "locked" has one meaning. The cost: a second tab on that account needs a login, 1 prompt, where today it stays open. To look, that is 0 today and 1 as designed, one of the two rows above today in 33.10. To publish, today's Lock already makes it read first, so the count is the same.
4. **The menu's way to another account is "Lock".** Recommended: keep the one item and its word. The gate behind it offers "Sign in" and "Create a passkey". The other choices are to call it "Switch account", or to add that as a second item that does the same.
5. **Delete account asks the device about the passkeys this browser made, and no others.** Recommended: yes, for H1 and the iOS 26 report. The cost: deleting on one device an account made on another shows the settings line.

### 33.16 Units 6 and 7, as built

**What 33.14 left to unit 6, and where it is now** (*read*: the code at the commits named; *journey*: Chromium's virtual authenticator with the synthetic PRF and large blob, test-only).

| Left to unit 6 | Built in | Shown by |
| --- | --- | --- |
| The per-account keys and usage queue, with seal, clear and flush by key; 33.11's first load | `local-keys.ts` (project and credential prefixes), `usage/report.ts` (one queue per project id, sealed per storage and key), `accounts.ts` `firstLoad` | `tests/unit/usage.test.ts` (a flush sends one account's reports only; sealing one leaves the other), `tests/unit/accounts.test.ts` (33.11, the stray queue); `accounts-delete-one` (no request carries B's key) |
| The gate's one shape; "Sign in" as the one login; `resolveRead` switched on; the login flag | `Gate.svelte`, `signin.ts` (only the gate loads it), `login.ts` (`resolveRead`), `gate.ts` `gateFor`, `accounts.ts` `markLogin` | `accounts-two`, `accounts-other-device`, `journey.ts` (the gate names no account and draws no mark) |
| L6: the rule before the read writes anything | `read.ts` `judgeOnly` judges without keeping; `signIn` keeps only once an account is chosen | `accounts-planted`: a refused login leaves Studio's localStorage and sessionStorage byte for byte |
| `foundStudio` adding a project | `signin.ts` `foundStudio`: the project that holds the publisher, else the oldest project with no publisher, else a new one; S1's `shared-key` answered with its line | `accounts-two`, `accounts-other-device` |
| The handle learned at a verified login | `signin.ts` `learnHandle`, at every login that opens or adds an account, a recovery's included | Rename in `accounts-two` calls the API with the handle |
| The check points of 33.6 and their reload; Lock in every tab; N2 | `watch.ts`, `passkey.ts` `guardPrompts`, `accounts.ts` `lockAccount` | `accounts-lock-tabs`, `accounts-idle`, `accounts-switch` |
| "Switch account" | `Home.svelte`, `write.ts` `switchAccount` | `accounts-switch` |
| `forgetAccount`; Remove of the open account; the gate's "Remove everything" | `remove-account.ts`, `RemoveDialog.svelte` | `accounts-remove-one` |
| Delete account per account; made-here signalling, in Delete account and a retirement | `DeleteAccountDialog.svelte`, `credentials.ts` | `accounts-delete-one` |
| The waiting backup, its 30 minutes, its line and Cancel (N6) | `signin.ts` `waitingOf`, `addBackup`, `settleWaiting`; `Gate.svelte`; core's `backupClaim` (`@manifest/core/custody`, the one backup reader, loaded on first use) | `tests/unit/backup.test.ts`, `accounts-planted`, `custody.ts` |
| The name typed by a person (N4's other half), the name field and Rename | `Gate.svelte`, `PasskeysDialog.svelte`, `bridge/studio.ts`, `passkey-note.ts` `freeName` | `accounts-two` (the names on the credentials; Rename), `studio-enroll.ts`, `home.ts` |
| "Replace anyway" | `PasskeyChoice.svelte` | No journey reaches another publisher's value under 33.3 (it needs L5's double membership or a value written on another device); not looked at in a browser |

**Where the build departs from the text above, and why.**

- *The switch does not reload* (33.6, M2): written there, with what empties the page instead. The bridge also stamps each ceremony it hands out with the login it was handed out under, and a ceremony is void under any other, so one handed out in A is refused after a switch to B and after the switch back to A, as after a reload (`accounts-bridge`). The model (`accounts-model.ts`) still reloads at a switch (m22, m23); `accounts-switch` and `accounts-bridge` stand in for it, and the model was not changed.
- *A login's own passkey is asked for first.* An account added from a passkey's value or a waiting backup makes that passkey the one Studio asks for first (`preferCredential`), as `readOwn` does for a held account. Without it a browser that came in by a passkey added after the founding asked for the founding passkey at its first publish (found by `custody.ts`).
- *Step 4 for a held publisher's longer history* is decided before the read keeps anything, as core's merge would decide it (build review 33b F3): the history must extend the one held (a fork is refused), keep active the key this browser signs with there, and name no passkey another account here holds (S1, refused with its line; a publisher not held is refused the same way). Only then are the pin and verdict kept, the session completed and the history merged. When the merge still leaves the passkey inactive (another tab changed the account in between), the session ends and the login is refused. A login's read notes no large-blob support until it has chosen an account. Every refused row writes nothing.
- *What a refused login says.* Retired: "This passkey was removed. Use another of your passkeys."; S1, at step 4 too, or a passkey in two accounts: "Another publisher here uses this passkey. Use another browser profile for it."; any other refusal on a gate that holds accounts: "This passkey cannot sign in here. Use another of your passkeys."; on a gate that holds none, today's two lines, which name Restore.
- *The waiting backup's merge.* After a login that opens another way, home says once what became of the file ("Restored.", or "This backup is for another publisher.").
- *A gate that loaded before another tab added an account* asks again whether the browser holds one: when the page is focused, when another tab commits, before a chosen file waits, and at the login, which reads the accounts held anyway. Holding one, it is the gate that holds accounts (no Restore), and a file waiting on it goes with "The backup was not restored. Choose it again.", which home says when the login opens an account. So a file never merges into an account the browser held before the login that would merge it (build review 33b F2). A login in flight when the 30 minutes end goes on with the file it took (Note 2).
- *A backup with drafts only* on the gate that holds nothing is restored at once, as before several accounts, and the next account made or added here takes its drafts. It names no publisher, so no login could decide it, and the gate's line for it, "This backup has only drafts. Create a passkey first.", sends the person to "Create a passkey", which drops a waiting file. The same check runs before it is restored, so it is never restored while the browser holds an account (build review 33b, Note 3).
- *An account whose record does not load* counts for no login, and every other account still can; nothing says so.
- *The first load* drops a usage queue whose project is gone, and no other key of a missing project: a tab that loads while another tab founds an account must not take that account's note.
- *A restore S1 refuses says so* (33.9, 33.4; Codex accounts review, F3). The preview compares the file's selected key history with every other project's here (`backup.ts` `sharesKey`), so the line "Another publisher here uses this passkey. Use another browser profile for it." comes before Restore; a commit that still refuses (another tab added the clashing account after the preview) shows the same line, not "Studio changed in another tab. Choose the file again.". Home's Restore of another publisher's file says "This backup is for another publisher.", as the gate does.
- *Which passkeys a removal leaves* (33.7, "What goes") is read after the project's deletion commits, and the sweep follows with nothing awaited between (`remove-account.ts` `forgetAccount`). So a passkey another account added while the removal ran keeps its records, its pin and its made-here record (Codex accounts review, F1). An add whose commit lands while that last read runs counts as a creation in progress, 33.7's stated exception. When the read fails, the project's keys go and no per-credential key does; the next removal takes what is left.
- *The second-passkey dismissal is dropped, not moved* (33.11; Codex accounts review, F4). No screen reads it in this build, so it has no per-account key: the first load deletes the browser-wide key, and 33.1's table and 33.7's removal no longer name it. A screen that offers the dismissal again would add the key per account.
- *Delete account removes before it reports* (33.7; Codex accounts review, F5). The first text sent the account report and the queue, then removed the account. As built (`DeleteAccountDialog.svelte`), the account's waiting reports are read into memory, the account is removed, and only then are the account report and those reports sent, neither awaited, before the device is asked. A removal that fails sends nothing, so no report tells the Worker of a deletion this browser did not make. The last account keeps the same order (`forgetEverything` sends once the databases are gone).
- *Switch account reads first, then locks* (33.6, as written there; Codex accounts review, C1): the brief that asked for the Lock before the picker was the coordinator's error, not a change to 33.6.
- *The idle limit counts from the end of the minute.* Trusted input moves the stored last activity at most once a minute (33.6), so the last input can be up to a minute after the time stored. The account locks 31 minutes after that time (`accounts.ts` `checkAccount`): never before 30 minutes without input, at most a minute after (Codex accounts review, F2). The read's own away limit (32.21) is unchanged.
- *An account whose note is gone* (removed in another tab) counts as locked, and its note is not written back. *Limit:* where the browser will not keep the note at all (localStorage refused), the login is marked untracked and stays open: no other tab can lock it, and idle is not counted there.
- *Delete account of one of several* does not ask other Studio tabs to close, as removal of one does not.
- *`backupClaim`* is a new named export of `@manifest/core/custody` (the package's `exports` map is unchanged): the one backup reader's staging, loaded on first use, so Studio reads no backup file itself (`tests/unit/vouched-scan.test.ts`, S3a).
- *Recovery* asks its second proof ("Confirm again") only when two signatures leave two candidate keys, as today: 33.10's 3 is the most, and the journeys measured 2 and 3.
- *Hybrid devices.* Chromium takes one internal virtual authenticator per tab, so each further account's passkey in the journeys is on a `cable` (hybrid) device. A passkey on such a device that holds nothing, read in a tab that did not make it, is signed with and not written (32.20's rule for a cross-platform authenticator); the journeys publish each account's first entry where it was made.

**Prompts, measured** (`tests/e2e/prompt-table.ts` with the rows the accounts journeys record; *journey*).

| Path (33.10) | Designed | Measured |
| --- | --- | --- |
| Create an account, nothing held | 1 | 1 (create) |
| Log in to a held account | 1, "Sign in" | 1 (get+read, no allow list) |
| The owner's case: the Mac's passkey holds B's value | 1, and A stays | 1, and A's drafts unchanged |
| The owner's case: the Mac's passkey holds nothing yet | 3, and A stays | 2 or 3 (the read, then one or two proofs), and A unchanged |
| A new account in a browser that holds one | 1 | 1 (create) |
| Switch to another account held here | 1 | 1 (get+read from the menu's tap) |
| Switch back, then the first write | 1, then 1 | 1, then 1 |
| Two tabs on two accounts, each write | 1 | 1 and 1 |
| Back after 30 minutes away, to look | 1 | 1 |
| Back after 30 minutes away, to publish | 2, in two taps | 2, in two taps |
| A second tab on the account a Lock left, to look | 1 | 1 |
| A second tab on the account a Lock left, to publish | 2, in two taps | 2, in two taps |
| Publish while the read counts | 1 | 1 |
| Remove the open account, one of several | 0, or 1 with the offered read | 0 |
| Delete account, one of several | 1 | 1 |
| A passkey another device added to a held account, holding the value | 1 by either | 1: it joins the account, its longer history taken by the merge (`accounts-planted`) |
| The same passkey, holding nothing | 1 by a known passkey; the new one refused at 1 | refused at 1, nothing written |
| Sign in, nothing held, a founding passkey that holds nothing | 3 | 2 or 3, as above (`prompt-table.ts` measured 2) |
| Restore a backup with nothing held, then in | 0, then 1 | 0, then 1 (`custody.ts`) |
| Replace over another publisher's value | 1, with one step more | not run: no journey reaches the value |

A browser that holds one account keeps today's counts: every row of the one-account table in `prompt-table.ts` measured as before, but "Unlock", which is now "Sign in" with no allow list, at the same 1.

**New strings.** "Publisher name"; "Continue"; "Cancel" (the name step); "Remove everything from this browser"; "Sign in to restore this backup."; "The backup was not restored. Choose it again."; "This backup is for another publisher."; "Restored." (home, after a waiting backup merged); "Another publisher here uses this passkey. Use another browser profile for it."; "This passkey cannot sign in here. Use another of your passkeys."; "Switch account"; "Locked."; "Remove this publisher?"; "Its drafts and publications in this browser are deleted."; "Rename"; "Saved."; "Replace anyway"; "Replace anyway?"; "This passkey holds another publisher.". Gone: "Unlock", "Cancelled." (a cancelled sign-in on a held gate now says "Cancelled. Nothing was saved."), "That passkey is for a different Studio. Use another.", "Remove from this browser" on the gate, the minute name on a new passkey.

**Unverified on a device** (for the owner's run, 33.12): the Signal API report on iOS and macOS 26, with two publishers held and Delete account of one; the sheet listing every passkey under the names typed; Rename on Safari 26 and Chrome (whether it needs user activation, and whether the sheet and the passwords app change); the inactivity lock on a phone that discards tabs; a switch in Safari, where the read must start in the tap; the gate's name field and the waiting line on an iPhone.

**Build review 33b, closed** (`factory/reviews/build-review-33b-2026-11-25.md`; *journey* as above, *unit* in `tests/unit`). Run on the reviewed build (bed71d30), `accounts-naming`, `accounts-stale-gate` (both tabs), `accounts-fork`, the new part of `accounts-lock-tabs`, the F3 and two-tab F5 cases of `accounts.test.ts` and the first case of `watch.test.ts` failed; all pass on the fix. The rest guard what the fix added. F5's case simulates two tabs' stale copies; no browser showed the lost Lock.

| Finding | What changed | Shown by |
| --- | --- | --- |
| F1, medium: no check points before Studio mounts | `write.ts` starts `watchAccount` at the login, before anything is awaited; the bridge's gate is closed while no check runs | `accounts-naming`: the naming screen leaves for the gate after 31 minutes idle and after a Lock in another tab, and the bridge answers locked |
| F2: a gate that loaded empty kept Restore | `Gate.svelte` asks again on focus and on another tab's commit; `signIn` drops a waiting file when it finds an account held | `accounts-stale-gate`: the waiting file goes with its line; a tab that missed the message opens A without merging A's own file |
| F3: a refused step 4 ended the session in every tab and kept records | `login.ts` decides step 4 as the merge would (above); `read.ts` notes large-blob support only once a login has chosen | `accounts-fork`: the forked X2 is refused, and W's session records, localStorage and the tab's sessionStorage are unchanged; `accounts.test.ts`: a fork, a history that retires the signing key, S1 |
| F4: N2 held for any service call; a script's commit got the locked answer | `passkey.ts` counts ceremonies, from the prompt to the commit's answer; `watch.ts` waits on that count, again after the 4 seconds; the bridge's commit after a prompt goes to core, and a locked tab hands no ceremony to a review | `watch.test.ts`; `accounts-lock-tabs`: a script's ceremony caught by a Lock ends at core |
| F5: a Lock could be lost to another tab's write | The last Lock has its own key (33.1); a login under the older note takes the higher count | `accounts.test.ts`: two tabs' copies, applied in order |
| Notes 1 and 4 | Recorded: 33.12's device run, 33.5 | |
| Notes 2, 3, 5, 7, 8 | The login keeps the file it took; drafts-only as above; the stored news names its account; the unreachable restore line and "Restored." on the gate are gone; an unreadable account is skipped | `accounts.test.ts` (Note 5) |
| Note 6 | The bridge's locked answer: "Studio is locked. Sign in on this page first." and "Sign in to Studio, then try again." | `accounts-naming` |

Not changed: `addBackup`'s refusal keeps the empty gate's line (Note 6's second half), the account menu stays live during the 4 seconds, and the Codex review of unit 8 is still owed.

## 34. Short links, invite only, and issues without a publication (2026-12-31, design before the build, third draft)

**Status: third draft, amended by 34.13 after review 34c (`design-review-34c-2026-12-31.md`). The owner, 2026-12-31, on the stop rule: "i expect you to solve those design issues… lets ship it all at once, i dont want the ground changing under my feet". Lists stay in, and everything ships to staging and production together.** Nothing here is built. Drafts one and two were rejected by Codex design reviews 34 (`factory/reviews/design-review-34-2026-12-31.md`) and 34b (`design-review-34b-2026-12-31.md`). Review 34b found a new critical in the second draft's write path, so this draft removes the mechanisms that produced the findings instead of patching them: no authority chain reaches the server, no list blob, one operation per request, no batch backfill. **Stop rule:** if review 34c finds a critical or high in the write path, the scope goes back to the owner before a fourth draft.

**Why.** The owner, 2026-12-31: "it does need a link shortner feature… something like `what-three-words` for unique slugs. The shortened links need to be opt-in only for issues, should provide a way for a publication to list all of its issues, and should be invite only… since links are opt-in, we should be able to support existing issues and publications… I'd also like to have ad-hoc issues that do not have a parent zine." Then: "Encrypted copy"; listing "should be a user choice per publication"; "Prefixed path"; Studio controls load on demand and the budget may rise ("both"); "give my id's an admin page where i can grant permalinks capability and revoke it"; "make it easier to get publisher / publication / issue ids throughout the app and from the signature block".

This overrides "no content backend… link shortener" and "an issue lives only in the URL fragment" for opted-in issues only (factory/amendments.md, 2026-12-31).

**Cut from the first version:** "Every issue" (automatic shortening and backfill) and batch writes. Each short link costs one passkey sheet.

### 34.1 Slugs

- `https://manifest.page/s/<w>-<w>-<w>#k=<22 base64url characters>`.
- A frozen vocabulary from the EFF large word list (CC BY 3.0 US, attribution in NOTICE and the docs): lowercase `a`–`z`, 3 to 9 letters, distinct, no reserved word (`api`). The file is checked in with its SHA-256. A test asserts the rules over every entry and prints the count; capacity is stated as that count cubed (34b B14).
- Grammar `^[a-z]{3,9}(-[a-z]{3,9}){2}$`. Anything else is not a slug. The client picks the words at random. Slugs are enumerable and never described as secret.

### 34.2 Who may write: enrolled keys (C2, H1, B1, B6)

The server never receives a publisher record or an authority chain. It holds public keys enrolled for each granted publisher, and checks a write's assertion against them.

- **Admins.** `SHORT_LINK_ADMINS`, a Worker variable, is JSON: each admin's publisher ID and the active keys of the authority epoch read from the owner's links (key ID, P-256 `x` and `y`; no credential ID). Production: publisher `Xykut_VM3C6dUw1bH2xCo_eu8tcF9kHk4k-K30DwPn0`, key `nJX0ZDJpm-JmvvEBmJ3UFYfgWuxx6jS5D0KkOBaxCXI`. Staging: publisher `OlUNsKOu70c8KT0PkQM5yPqGMWGriROx8-p78ouV5U0`, key `gM-4xZaGGlK0CE3Pm3e-1dWvxebfhwgmOyPbQSEuu88`.
- **Grants.** The admin page (34.6) takes a grantee's issue link, verifies it in the browser with the reader's own `inspectLink`, and sends the server the publisher ID and the active keys of the link's last authority epoch, without credential IDs. The server stores `short_key (publisher, key_id, x, y, granted_by, granted_at, revoked_at)`.
- **A key change.** When a grantee retires or adds a passkey, the admin grants again from a newer link, which replaces that publisher's keys. An admin's own key change is an edit of the variable. Nothing advances automatically, so there is no first-writer capture (B1) and no history comparison.
- **Revoke** sets `revoked_at` on every key of the publisher. The next write is refused.
- **What the server learns:** publisher IDs and public keys that every one of their links already carries. No credential ID is sent: the client never includes the assertion's `rawId`.

### 34.3 Keys and what the server holds (C1, B2, B4, M3)

- **Issue key**: 16 random bytes per short link.
- **List key**: HKDF-SHA-256 over `seed ‖ publicationId` of any verified revision of the publication (the seed is kept across revisions, *Code*: `packages/core/src/v2/state.ts:73–84`), empty salt, info `mp-short-list-key-v1`, 16 bytes. **Locator**: the same input, info `mp-short-locator-v1`, 32 bytes. No request to the Worker holds `seed` (34b B9, confirmed). Frozen test vectors.

One table for every slug, with its kind (34b B4):

```
short (slug TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('issue','list')), publisher TEXT NOT NULL,
       locator TEXT, ciphertext BLOB, wrapped_key BLOB, expires_at TEXT, created_at TEXT NOT NULL, deleted_at TEXT)
short_key   (see 34.2)
short_nonce (nonce TEXT PRIMARY KEY, expires_at TEXT NOT NULL)
```

- **An issue row** holds the issue's full link fragment as AES-128-GCM ciphertext under the issue key (random 12-byte nonce in front, additional data `mp-short-v1|issue|<slug>`), its `expires_at`, and, when the issue is listed, its `locator` and `wrapped_key`: the issue key encrypted under the list key (AES-128-GCM, additional data `mp-short-v1|wrap|<slug>`).
- **A list row** holds only `locator`. It has no ciphertext. The list is a query (34.5), so there is no list blob, no revision and no size cap (review 34 H6, M3; 34b B2).
- **Consequence, stated:** anyone holding any link of a publication can derive its list key and locator. With a list's short link, or by asking for its locator, they can read every listed issue. Listing is readable by the publication's readers, permanently. An unlisted issue stays readable only with its own short link.
- The server holds no plaintext, title, publication ID, edition hash, seed or key. It does hold each row's publisher, locator (so it knows which listed issues share a publication), sizes, times and `expires_at`.

### 34.4 A write (H2, H4, H5, B3)

Studio host, same origin, no CORS. One operation per request.

1. `POST /s/api/nonce` with `{ publisher }`. Refused unless the publisher is an admin or has an unrevoked key. Answers a token: 16 random bytes, issue time, purpose, environment, under an HMAC with the secret `SHORT_NONCE_KEY`. Valid 5 minutes, refused if issued in the future.
2. The passkey signs the challenge SHA-256 of canonical JSON `{ "purpose": "short-write", "v": 1, "environment", "publisher", "keyId", "nonce", "op" }`, where `op` is one of:
   - `put-issue { slug, sha256(ciphertext), expiresAt, locator?, sha256(wrappedKey)? }`
   - `list-issue { slug, locator, sha256(wrappedKey) }` and `unlist-issue { slug }`
   - `put-list { slug, locator }`
   - `delete { slug }`
   - Admin only: `grant { publisher, keys }`, `revoke { publisher }`, `purge { publisher }` (tombstones every row of that publisher).
3. `POST /s/api/write` with the op, its bytes and the assertion (authenticator data, client data, signature, key ID). Body at most 1,500,000 bytes, counted as it streams, so a row stays under D1's 2,000,000 (34b B13).
4. The server, in order: checks the HTTP `Origin` is the Studio origin. It checks the nonce's HMAC and time. It finds the key among the publisher's unrevoked keys, or the admin keys. It rebuilds the challenge from the parsed request. It verifies the assertion with the strict checks (type, exact origin and RP ID, no cross-origin, UP and UV, flags) and then the signature under that key.
5. One D1 batch. The nonce insert comes first, so a reused nonce fails it. Every precondition is a statement that raises an error when false, not an update that matches no row (34b B3): `SELECT CASE WHEN <precondition> THEN 1 ELSE json('x') END`, where `json('x')` fails. The preconditions are: the row is absent (put) or live and owned by the publisher (all others), and the key is still unrevoked. A failed precondition rolls the whole batch back, nonce included, and answers 409 with the reason. A put whose slug exists asks the client to pick new words, with a new sheet.
6. Lost responses: a put is idempotent on its slug and ciphertext digest. Repeating the same request with a new nonce answers 200 when that exact row already exists.
- Rate limits, a second limiter bound as `SHORT_LIMIT`: nonce and write 10 a minute, reads 60 a minute, per client address. Quota: 5,000 rows per publisher, tombstones included. A missing binding or D1 error refuses the request, never allows it (34b B13).

### 34.5 Reading (H7, B11, B12)

Routes are classified in one function shared by the Worker, the host gate and the middleware. It runs after the host is validated and before the generic method check, slash normalization and document negotiation, and the Studio host's internal rewrite is kept:

| Host | Path | Methods | Answer |
| --- | --- | --- | --- |
| Reader | `/s/<slug>` | GET, HEAD | The reader page, `noindex`, the `/read` CSP |
| Reader | `/s/api/<slug>` | GET | `{ kind, ciphertext }` for an issue; `{ kind }` for a list; 404 |
| Reader | `/s/api/<slug>/items?after=<slug>` | GET | For a list: up to 50 listed live issue rows `{ slug, ciphertext, wrappedKey }` with the same publisher and locator, by slug |
| Studio | `/s/api/nonce`, `/s/api/write` | POST | 34.4 |

Any other `/s/` path, a trailing slash, an encoded or uppercase slug: 404 with a plain-text body. A wrong method: 405. API answers carry `Cache-Control: no-store` and are never replaced by a negotiated document.

- The page reads `k`, a strict 22-character base64url value of exactly 16 bytes. It fetches the row.
- **An issue** is decrypted, and the recovered full reader URL goes through the existing reader pipeline, `inspectLink` with the content policy and the current time, exactly as `/read`. A `hashchange` or history move re-runs the resolver and cancels earlier work. An issue stays on screen only while it is valid: the reader sets a timer for the expiry plus the reader's grace, as `/read` does, and re-checks on restore.
- **A list** uses `k` as the list key. For each page of items, at most 4 verifications run at once: unwrap the issue key, decrypt, `inspectLink`, and keep the item only if it is `verified` and HKDF of the child's own `seed ‖ publicationId` equals `k`. A child from another publication cannot pass. A duplicate edition hash, or two items with the same edition sequence, keeps neither. Titles come from the verified issues. No external image is fetched for a list. Work stops when the reader leaves.
- A missing row, a wrong key and a failed check show the same one line.

### 34.6 Studio and the admin page

- The controls load on demand, only when the nonce endpoint accepts the open account's publisher.
- **Short link**, in an issue's menu on home and on the screen Publish ends with. Studio first builds the link through the existing export path (*Code*: `packages/core/src/v2/share.ts`). Only an issue that exports as a URL can be shortened; otherwise one line says why. One sheet. If the publication's list is on, the issue is listed in the same op. Studio keeps the slug and key in the account's local store. Another device can make its own short link for the same issue.
- **List of issues**, in a publication's settings: Off or On. On makes the list row (one sheet) and shows its short link. Each short link made afterwards is listed. An existing short link made on this device can be added with "Add to list" (one sheet). Off deletes the list row. Listed issues stay listed under their locator until unlisted, so turning the list on again brings them back.
- **Remove short link** acts on that URL only: "Remove short link. This short link stops working. The full link still works." Never "revoke". Another short link for the same issue, made elsewhere, keeps working (34b B5, narrowed).
- **`/admin`**, on the Studio host, loaded only for an admin. It lists granted publishers (ID, keys, granted when and by whom, revoked when), a field for an issue link, and Grant, Revoke, and "Remove their short links". One sheet each. The server refuses these ops from anyone else.

### 34.7 Expiry and removal (H8, B12)

- `expires_at` is publisher metadata. The reader enforces the signed expiry regardless.
- The server serves an issue row until `expires_at` plus the reader's grace, then answers 404. Each write tombstones up to 20 expired rows. A daily Cron Trigger on the Worker tombstones the rest in bounded pages, so collection does not depend on writes (34b B12). Tombstones drop the ciphertext and the wrapped key.
- D1 Time Travel keeps earlier states for 7 days on Free and 30 on Paid. Those copies hold ciphertext only.

### 34.8 Issues without a publication (H11, H12, B8, B10)

No protocol change.

- Studio's "New issue" can pick "No publication". It makes an ordinary publication titled with the issue's title and publishes the issue as edition 1. Studio exempts these from the duplicate-name check, never auto-selects one for a draft, and lists them apart.
- **One rule, presentation only.** The reader shows an issue without the publication frame when the verified head's `size` is 1 and the title in the edition's own frozen publication record equals the entry's title. Studio uses the same rule on its last signed state, never on unsigned settings. The rule never closes, deletes or changes a publication. Deleting such an issue deletes the issue only, and the empty publication stays until the person closes it through the existing close flow (34b B8).

### 34.9 IDs everywhere (owner: "make it easier to get publisher / publication / issue ids")

- One shared control in `@manifest/brand`: a label, the full ID (shortened in the middle on narrow screens) and Copy.
- **Reader signature block:** "Details" shows Publisher ID, Publication ID and Issue ID (the edition record hash), from the verified link only.
- **Studio:** the account menu shows the Publisher ID. A publication's settings show its Publication ID. An issue's share sheet shows its Issue ID. The admin page accepts an issue link.
- No server and no protocol change. This ships first.

### 34.10 Outside the code

- The binding guards (`apps/web/src/sw/build.ts`, `factory/deploy-preflight.sh`) admit `SHORT`, `SHORT_LIMIT`, the secret `SHORT_NONCE_KEY`, the variable `SHORT_LINK_ADMINS` and one Cron Trigger, and nothing else.
- README and the docs' privacy page say what the server holds (34.3) and that the key never reaches it.
- Tests use synthetic keys and plaintext markers and inspect requests, responses and stored rows for them. Competing writes run against real local D1. `deploy-check.sh` checks only non-mutating answers.

### 34.11 Units

1. IDs (34.9). Ships to staging now.
2. Issues without a publication (34.8).
3. The server (34.2 to 34.4, 34.7). Independent review.
4. The reader's `/s/` pages (34.5). Independent review.
5. Studio and `/admin` (34.6).
6. Docs, guards, staging, the owner's test. Production waits for the owner's go, as does creating `manifest-short` and the secret there.

### 34.12 Findings of reviews 34 and 34b, and where they went

| Findings | Where |
| --- | --- |
| C1 | 34.3: random issue keys; the list key uses `seed`, which no request carries |
| C2, H1, B1, B6 | 34.2: keys enrolled at grant; no chain, no record, no credential ID reaches the server |
| H2 | 34.1, 34.4: the client picks words; a clash is a 409 |
| H3, B4 | 34.3: one slug table with a kind; ownership preconditions |
| H4, B3 | 34.4: nonce insert first; preconditions that raise errors; idempotent puts |
| H5 | 34.4: strict checks, then the signature; HTTP `Origin` |
| H6, M3, B2 | 34.3, 34.5: no list blob; children bound by HKDF of their own seed |
| H7 | 34.5: `inspectLink`, verified only |
| H8, B12 | 34.7: publisher metadata; a Cron Trigger; timers in the reader |
| H9, B5 | 34.6: removal acts on one URL; no automatic backfill to resurrect anything |
| H10, B7 | Cut: no batches, no "Every issue" |
| H11, H12, M8, M9, L1, B8, B10 | 34.8: no protocol change; presentation only; never closes |
| M1, M2, B11 | 34.5: one shared classifier and a route table |
| M4, M10, B13 | 34.4: body bound under D1's row limit; rate limits; quota; fail closed |
| M5 | 34.3: what the server learns is stated |
| M6 | 34.3: listing is permanent to readers; stated |
| M7 | 34.6: each device keeps its own short links |
| L2 | 34.2: identity through enrolled keys, not hardware |
| L3, B14 | 34.1 |
| L4 | 34.10 |
| B9 | 34.3: any verified revision; frozen vectors |

### 34.13 Rules after review 34c (these override 34.2 to 34.8 where they differ)

**Inputs and formats (34c C4, C9).**
- HKDF input for the list key and locator: the 32 decoded bytes of `seed`, then the 32-byte `publicationIdentity` of section 31 (which covers the founding authority), concatenated. Salt empty. Info as in 34.3. Output 16 and 32 bytes. Frozen vectors in the test suite.
- Ciphertexts and wrapped keys: `nonce (12 random bytes) ‖ AES-128-GCM ciphertext ‖ tag (16)`, each with its own random nonce. Additional data as in 34.3.
- Bounds: an issue ciphertext at most 1,100,000 bytes, a wrapped key exactly 44, a listing proof at most 4,096.
- Seeds that Studio makes are 32 random bytes. An imported publication's seed is trusted as imported, and the docs say so.

**Grants (34c C1, C2).**
- `short_grant (publisher PRIMARY KEY, generation INTEGER NOT NULL, epoch INTEGER NOT NULL, revoked INTEGER NOT NULL)` and `short_key (publisher, generation, key_id, x, y, PRIMARY KEY (publisher, generation, key_id))`.
- `grant` and `revoke` carry `expectedGeneration`. The batch requires it to equal the stored generation (0 for a publisher never granted) and stores generation + 1. A late or replayed grant cannot undo a newer grant or a revoke.
- `grant` also carries the link's authority `epoch`. A grant with an epoch lower than the stored one is refused. To go back to an older key, the admin revokes, purges and grants again, and the page says so.
- Before the sheet, the admin page shows the publisher ID, the epoch, its creation time and each key ID, and says "These are the keys in this link. If the link is old, they may be retired."
- **Two authorization branches, never mixed.** A writer op requires the exact `(publisher, key_id, x, y)` at the publisher's current generation, not revoked, checked inside the batch. An admin op (`grant`, `revoke`, `purge`, `admin-read`) requires the exact `(publisher, key_id, x, y)` tuple from `SHORT_LINK_ADMINS`. An admin writing its own short links uses the writer branch with its configured key, with no grant row.
- The Worker validates `SHORT_LINK_ADMINS` on every request: P-256 points on the curve, key IDs recomputed from the keys, no duplicates. Any defect refuses every admin op. An admin is removed by editing the variable. A revoke never touches an admin.

**The op table (34c C3).** Every row below is checked inside the batch with an error-raising guard. The server first runs the same checks as a plain read to name the reason. If the batch then fails anyway, it answers 409 "changed meanwhile".

| Op | Branch | Preconditions in the batch | Effect |
| --- | --- | --- | --- |
| `put-issue` | writer | nonce unused and unexpired; slug absent, or live with an identical creation commitment; publisher under quota; if listed, the list is on at `listGeneration` | row created, or nothing (exact retry) |
| `list-issue` | writer | row is `kind = 'issue'`, live, the publisher's; list on at `listGeneration` | membership at that generation, with its proof |
| `unlist-issue` | writer | row is `kind = 'issue'`, live, the publisher's | membership removed |
| `list-on` | writer | list state at `expectedGeneration`; list slug absent | generation + 1, on, new list slug |
| `list-off` | writer | list state at `expectedGeneration`, on | generation + 1, off, list slug tombstoned |
| `delete` | writer | row live, the publisher's | tombstone; its membership removed |
| `grant`, `revoke`, `purge` | admin | grant at `expectedGeneration` (not for `purge`) | as above |
| `admin-read` | admin | nonce unused and unexpired | none; answers the grant list |

- The **creation commitment** is SHA-256 of canonical JSON of every put field: kind, publisher, slug, ciphertext digest, `expiresAt`, locator, wrapped-key digest, `listGeneration`. It is stored. The same commitment on a live row answers 200 with no change. A tombstone or a different commitment answers 409.
- Quota: 2,000 live issue rows and 200 MB of ciphertext per publisher. Tombstones keep only the slug, publisher and time, and do not count.
- Nonces: checked unexpired in the batch. The daily Cron Trigger deletes expired nonces in pages of 1,000.

**Lists (34c C4, C5, C8).**
- `short_list (publisher, locator, generation INTEGER NOT NULL, on INTEGER NOT NULL, slug TEXT, PRIMARY KEY (publisher, locator))`. One live list per publisher and publication. List slugs stay reserved in `short` after they are tombstoned.
- `POST /s/api/list-state` on both hosts with `{ publisher, locator }` answers `{ on, generation, slug }`. It needs no proof: the locator is derivable only by the publication's readers, and the list is meant for them. Studio calls it before showing the setting, so every device sees one state.
- Memberships: `short_member (slug PRIMARY KEY, publisher, locator, generation, proof)`. The items query returns only memberships at the list's current generation. Turning the list off moves the generation on, so a stale device's listing request fails, and old memberships do not come back when it is turned on again. Studio then offers "Add to list" for the short links this device holds.
- **The listing proof** is the listing request itself: the canonical challenge JSON and the assertion (authenticator data, client data, signature, key ID). One op per request, so the challenge holds nothing else. The reader checks:
  - the challenge hashes to the client data's challenge;
  - the client data's origin is the environment's Studio origin, and the RP ID hash matches;
  - the op lists this slug under this locator;
  - the challenge's publisher equals the child link's publisher;
  - the key is in the child link's authority chain.
  
  A list then shows only issues their own publisher chose to list. An invited publisher cannot list someone else's issues.
- **Freshness, stated:** the server chooses which current memberships to return. It cannot forge one, but it can leave one out, or serve an older generation's signed memberships.
- The reader keeps state across pages. Two short links for the same edition show as one entry. Two entries that claim the same edition sequence with different hashes both disappear, including one shown on an earlier page. Each entry is re-checked against its signed expiry when rendered and when the page is restored, and a timer removes it at expiry plus the inclusive 300-second grace.

**Routes (34c C7).** Added to 34.5's table:

| Host | Path | Methods | Answer |
| --- | --- | --- | --- |
| Both | `/s/api/list-state` | POST | as above |
| Reader | `/s/api/<slug>/items` and `?after=<slug>` | GET | at most 50 rows or 1 MB, whichever comes first; any other query is a 400 |
| Studio | `/admin` | GET, HEAD | the admin shell, `noindex`. It shows nothing until an `admin-read` op (one sheet) returns the grant list |

The shared classifier covers `/admin` too. Errors are JSON `{ "error": <code> }` with `Cache-Control: no-store`.

**Limits (34c C6).** `SHORT_LIMIT` is two bindings with separate thresholds: `SHORT_LIMIT_WRITE` (nonce, write, list-state: 20 a minute) and `SHORT_LIMIT_READ` (60 a minute). Cloudflare's limiter is approximate and counted per location, and the docs say so. The reader fetches one items page at a time and runs at most 4 verifications, each over one issue of at most 1.1 MB.

**Privacy, stated (34c C9).** Recoverable key material lives in these places:
- the short link's fragment;
- the account's local store on the device that made it;
- a listed issue's wrapped key, readable by anyone holding the list key.

D1 Time Travel keeps earlier states, including publisher IDs, enrolled keys, locators and ciphertext, for 7 or 30 days. The nonce endpoint tells anyone whether a publisher ID may write.

**Issues without a publication (34c C10).**
- Studio marks such publications in the account's local store when it makes them. On another device, or after pruning, it falls back to 34.8's rule on the last signed state. If neither applies, the issue shows as an ordinary publication.
- The placeholder title is never used for one.
- Before publishing an expiring issue without a publication, Studio says: "The title stays in your account after the issue expires."

### 34.14 Fixes from verification review 34d (`design-review-34d-2026-12-31.md`: no critical, five high, each with its fix applied here; the build starts from this)

1. **A listing signs the content.** `list-issue` and a listed `put-issue` carry the issue's ciphertext digest and the wrapped-key digest. The batch checks both against the stored row. The items answer returns each item's proof. The reader verifies the whole assertion: the signature under the key, the client data, the op and its context, and both digests against the bytes it received. A party holding the list key cannot pair a valid wrapped key with another edition.
2. **Listing after a key change.** Before asking for a signature, Studio checks that the signing key is active in the final epoch of the issue's own frozen authority chain. If it is not, Studio offers "Make a new short link", which exports the issue under the current authority chain and shortens it again, because the reader would refuse the proof.
3. **Removing a list.** `delete` accepts issue rows only. A list is removed only by `list-off`. `purge` also turns off every list of that publisher, moves each list's generation on and tombstones its slug, in the same batch.
4. **Exact retries.** After authorization and the nonce, the batch branches. A live row with the identical creation commitment succeeds with no change and no further checks. Only an absent slug is checked for quota and the current list generation. A tombstoned slug, or one with a different commitment, fails.
5. **Purge carries the generation.** `purge` signs `expectedGeneration`, and the batch enforces it like `grant` and `revoke`. The generation only ever grows, through revoke, purge and grant again.

### 34.15 Who is invited, without asking about everyone (found at landing, 2027-01-01; overrides 34.6's nonce request on every home load)

34.6 had Studio send every account's publisher ID to `/s/api/nonce` to learn whether short links show. Almost every account is not invited, and would have told the server who it is for nothing. Instead `GET /s/api/invited`, on the Studio host, takes no publisher and answers the same list to everyone: `{invited: [tag, …]}`, sorted, one tag for each admin and each publisher with a grant that is not revoked. A tag is the first 16 bytes of SHA-256 over `mp-short-invited-v1|<publisher ID>`. Studio computes its own tag, and only an account whose tag is listed asks for a nonce. The list tells how many are invited, and anyone who knows a publisher ID can look it up, as `/s/api/nonce` already let them. It grants nothing: every write is still authorized on its own.

### 34.16 Expiry notices, no takeovers, and the code review (2027-01-01; overrides 34.5 and 34.7 where they differ)

Owner: "We need to respect expirations and we also need to prevent takeovers / So when a link expires, and someone hits the short link or the raw link they get an expiration notice".

1. **Expired says expired.** An issue's short link past its expiry and grace shows the line `/read` shows for the full link, "This issue expired on <day>.", from the reader's own `expiredLine`. `GET /s/api/<slug>` answers it with 410 `{error: "expired", expiresAt}`, both before the row is collected and after. The server holds no content of an expired issue: collection drops the ciphertext, digest, commitment and membership, and keeps the expiry. The key cannot be checked then, so a wrong key gets the same notice.
2. **Removed is not expired.** A short link removed, purged or turned off answers 404 and the one line of 34.5.
3. **Words are never used again.** A slug that has ever named anything, whether an issue or a list, live, expired, removed, purged or turned off, is refused for every later `put-issue` and `list-on`, by its own publisher as by any other, grants or not. The tombstone row stays for good and nothing deletes it. The one exception is the exact retry of 34.14 item 4, on a live row. An address that was shared therefore shows its own issue, or a notice, and never another publisher's.
4. **No overwrite.** No op changes the ciphertext, publisher, kind or expiry of an existing row.
5. **Code review** `factory/reviews/code-review-short-links-2027-01-01.md`: every finding is accepted. Two are settled here. Items pages always carry one row, even one larger than 1 MB, or a list would never move on; the bound is 1 MB or one row. A nonce's spent row is kept an hour past the nonce's expiry, and the time a write is judged by is read after its body has arrived.

### 34.17 No exact retry, and the verification review (2027-01-01; overrides 34.14 item 4, 34.16 items 3 and 5, and the 1 MB wording of 34.13)

`factory/reviews/code-review-short-links-verify-2027-01-01.md` found no takeover, and ten defects, half of them in sending a put again after its answer was lost. The retry goes instead of being mended.

1. **No exact retry.** Any `put-issue` or `list-on` for a slug that has a row is refused, identical bytes or not. The commitment column and its checks go.
2. **A lost answer leaves a short link that may not exist.** Studio saves each link, with its key, before sending it. A refusal from the Worker takes it out again. With no answer, it stays, marked unconfirmed: "Studio got no answer when it made this short link. Open it to check that it works." It can be copied and removed like any other, whatever state the issue is in, and removing one that was never made only forgets it. For six minutes after it was made, longer than its nonce lasts, "no such link" does not settle it, since another tab's request may still land: Studio keeps it and says to try again in a few minutes. New words are never ones this device already holds a link for. Studio never sends it again. "Make short link" stays offered beside an unconfirmed one.
3. **One storage key per short link,** so two tabs never overwrite each other's.
4. **An items page is at most 1 MB as sent,** its Base64url, proofs and JSON counted, or one row.
5. The other findings of that review are fixed as it says: a list's timer stops when the list fails, Publish compares the publication before it looks for a repeat and reads the draft again when it asks where to publish, and a listing proof's nonce must decode strictly.

### 34.18 An empty list, and Short link on the published screen (owner's first use on staging, 2027-01-01)

1. A list's short link with no issue listed, or none left unexpired, says "No issues are listed here." It had said the link does not open. Issues that were sent but do not check out still show the failure, since the key may be wrong.
2. Turning a list on adds no issue: each listing is signed on its own, or with the others (34.19). The setting offers the issues the list lacks by one button, which says how many, and has no other text about it.
3. The screen Publish ends with offers **Short link** beside Copy link, for the same accounts as home's menu. It opens the same sheet.

### 34.19 Adding every issue to the list with one signature (owner, 2027-01-01: "there should be an option in the publication settings to opt in all existing issues")

While the list is on, its setting offers **Add all N issues**, the ones of this publication not in it: one tap, one sheet. The button's own words give the number. When every issue is in the list, it says so.

1. **Op.** `{kind: 'list-many', locator, listGeneration, size, root}`. `root` is the Merkle root (`packages/protocol/src/merkle.ts`) over `size` leaves, 1 to 50. A leaf is the canonical JSON of `{slug, ciphertext, wrappedKey, expiresAt, made}`: two digests, the signed expiry or null, and `made`, true when this op makes the issue's short link and false when it lists one that exists. Order is the request's.
2. **Request.** `items`, one for each leaf in order: the leaf's `slug`, `expiresAt`, `made`, the wrapped key's bytes, and for a made one the ciphertext's bytes, for an existing one its digest. The Worker recomputes every digest, leaf and the root from what it received, before the assertion. The body limit stays 1.5 MB.
3. **All or nothing.** Every guard of `put-issue` (new words, quota over the whole batch, list on at this generation) and of `list-issue` (live, this publisher's, same digest) holds for every item, in one D1 batch, with the nonce. An existing link's stored expiry must also be the one its leaf signs, null included. No slug twice in a request. Rows are written from one JSON parameter, so the statement count does not grow with the items.
4. **Listing proof.** Each member stores the same challenge and assertion plus `leaf: {expiresAt, made, index, path}`. The reader rebuilds the leaf from the item it was given (slug, and the digests of the bytes it received) and checks it into the signed root. The rest of 34.14 items 1 and 2 is unchanged: same publisher, same locator, and a key active in that issue's own final epoch. A proof with `leaf` is valid only for `list-many`, and one without it only for the single ops.
5. **What is listed comes from the Worker,** not from this browser, or a second device would offer every issue again. The items route also answers on the Studio host. Studio reads every page and runs the reader's own code on it: the same item check, content policy included, and the same `Listing`. An issue counts as listed when the reader would show it. An issue whose number another edition in the list claims is not offered, since the reader would then show neither; it is counted with those that cannot be added. A change to this account's short links in another tab makes the setting read the list again, and the button is gone until it has. If a page does not load, it shows no number and no button. An issue listed through another device's short link is listed.
6. **Studio prepares before the tap:** it exports and verifies each missing issue, then encrypts it, or reuses this browser's confirmed short link for it. A reused link's leaf carries the issue's signed expiry, which is the one its row was made with: an edition ID is the hash of a record that holds the expiry, so one edition has one expiry. Issues are taken in order while they share a key this device can sign with and fit 50 items and the body limit; the rest is offered by the same button next. An issue that is expired, too long for a link, signed by no key this device has, or whose content the reader would refuse is left out, and a line says how many. Nothing waits on the network between the tap and the sheet: a nonce too old at the tap opens no sheet, and the button is offered again once a new one is here. The nonce is also renewed while the setting is open and when its page is shown again.
7. **A lost answer.** For each attempt, here and in the single-issue sheet, Studio takes the nonce, then stamps the links with the time, then saves them, unconfirmed, then asks for the signature, so no write can land more than a nonce's life after its link's time. A refusal or a cancelled sheet takes out only the ones this attempt saved. With no answer they stay, and the setting reads the list again. A link is confirmed by the list when the slug and the ciphertext's digest both match. Absence from the list says nothing, since another device may have taken the issue off it. While an unconfirmed link may still land (six minutes, 34.17 item 2), the setting says "Studio got no answer. Try again in a few minutes." and offers nothing. After that Studio asks for the link's own row: `GET /s/api/<slug>` answers on the Studio host too. The same ciphertext confirms it as a short link that is not listed, so it is reused. 404, 410 or other bytes drop it. Any other answer keeps it, and the setting stays waiting. Studio asks one at a time and stops at the first answer that does not tell. This settles every unconfirmed link of the publication, the single-issue sheet's too. The batch checks the nonce's expiry by the database's clock, so a write that stalled cannot land after that. An answer that is cut short says nothing, and the link is kept.
8. **Limits and schema.** No table or column changes: staging holds rows already. The JSON parameter stays under D1's 2 MB for a string: ciphertexts within the 1.5 MB body, and the shared challenge and assertion bound once, not repeated 50 times in it. To be proved on staging with a full batch, since local D1 does not enforce every limit.
9. **Strictness.** `leaf` has exactly its members; every path hash decodes strictly to 32 bytes; `index` is below `size`; the path's length is the one `size` and `index` fix. In the batch, existing links are matched by count against the number asked for, not by `EXISTS`.
10. Publishing adds nothing to the list by itself. A new issue is counted by the same button, or joins when its short link is made.

### 34.20 The list's page is the publication's (owner, 2027-01-01: "the list view is a bit garbage")

1. The page behind a list's short link is the publication's own, as its newest listed issue signed it: its mark, name, description, colours, type and layout. Its issues follow, newest first, each with its number, date, expiry if it has one, and title. Nothing of manifest.page is on it but the footer line. The site's header and footer stay on the views that are the site's: a failure, an empty list, an expired link.
2. Every value drawn comes from an issue that passed the checks of 34.13.

### 34.21 Short links from the command, and approval links (owner, 2027-01-01: "yes, add short links to the command and approval links")

1. The command uses Studio's own client code, `packages/short`. The server is unchanged: it takes an op only under an assertion by an enrolled key, and the command sends Studio's origin, which is the origin its key signs for.
2. An approval link is `<studio>/admin#x=…&y=…&name=…`: the publisher's founding public key and the publication's name. The publisher ID and the key ID are hashes of that key, so the page works them out, and a link cannot name another publisher. Nothing proves that the sender holds the key. A grant to a key nobody holds lets nobody write.
3. The name is the sender's word. `/admin` says so beside it. The grant enrols that key at epoch 0, which holds exactly the founding key (MP-IDN).
4. A publication's page can be turned on before its first issue: its secrets come from the publication's seed and identity, and both exist when the publication does.
5. The software key signs a short-link op only as `signShortWrite`: the text must parse as a short-link challenge of its own environment and key, and an admin's op is refused. A key with `approval-required` asks for each op, and the question names the publication and the issue.
6. `publish --short` checks the approval before anything is signed. After the issue is published, a short link that fails is reported beside the published link and never fails the command, so nobody publishes twice.
7. Each short link is one file, mode 0600, in `manifest-short-links` beside the project. It is written before the request is sent, and the first write claims the words, so a second command that chose the same ones is refused.
