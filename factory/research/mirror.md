# Study: how Mirror stored posts on Arweave

Researched 2026-11-21. Sources were Mirror's own dev posts, read from Wayback captures of dev.mirror.xyz (the live site returns 403), and 12 real Mirror transactions from 2020 to 2023. Each transaction was fetched as raw bytes from arweave.net. Its digest was recomputed and its signatures were verified with WebCrypto and @noble/curves. Labels: documented (Mirror says it), observed (seen in a fetched transaction), inferred, unconfirmed.

## Summary

1. **An entry is one JSON transaction per published version**, uploaded by Mirror's own Arweave wallet `Ky1c1Kkt-…t3c` (observed on all 12; RSS3 code names the same wallet). Fields: `content {title, body, timestamp, publication?}`, `digest`, `originalDigest`, `authorship {contributor, signingKey, signature, signingKeySignature, signingKeyMessage, algorithm}`, `version`, and in later entries `nft` or `wnft` (observed).
2. **Digest recipe**, observed on 12 of 12 and never written down by Mirror. The early form is `hex(sha256(JSON.stringify({title, body})))` (Dec 2020). The later form is `base64url(sha256(JSON.stringify({title, body, timestamp})))` (2022 and 2023). Keys go in that order, not the stored order. `version` stayed `12-21-2020` across the change.
3. **The digest leaves out** `publication`, `contributor`, `originalDigest` and NFT data, so none of them is signed (observed).
4. **The device key** is a P-256 key created in the browser as non-extractable and kept in IndexedDB. It signs each entry with no wallet prompt (documented). The signature is ECDSA P-256 SHA-256 over the 32 raw digest bytes (observed).
5. **The wallet signs once**, an EIP-191 `personal_sign` over `signingKeyMessage`, "I authorize publishing on mirror.xyz from this device using:" followed by the key (documented in outline; recovered to `contributor` on 7 entries, observed). In 2020 the message named one publication ("…on stateful.mirror.xyz…"). In `04-25-2022` entries the field names are swapped. In Nov 2023 the recovered signer is a stable address other than `contributor`, and how it links to `contributor` is unconfirmed.
6. **A post's name is its first digest**, the last URL segment. Mirror: "we upload every single published update… sort the results by block height and grab the newest transaction" for `Original-Content-Digest` (documented, with gist). The tag is not signed.
7. **Mirror's pages came from its database**, not from Arweave. The archived pages carry Postgres-style ids (`id: 34192`, `publicationId: 14`), `publishStatus`, a `projectFeed(limit: 9)` query, and the Arweave txid as `arweaveTransactionRequest.transactionId` (observed). The stack was "Postgres via AWS's RDS… GraphQL with Apollo" (documented).
8. **No entry references an earlier entry**, and no publication index or pagination record appeared in about 300 sampled Mirror-wallet transactions across three block windows (observed). Listing a publication off-Mirror meant a tag query by `Contributor` (documented).
9. **Beyond entries, only per-entry NFT configuration**: `wnft` holds chainId 10, proxyAddress, renderer, price, supply, and an IPFS image CID (observed). Images were hosted on images.mirror-media.xyz. No settings or collection records were seen.
10. **The tags are open to anyone.** In 2026, other wallets upload unsigned `MirrorXYZ` JSON, so trust comes from the signatures and the uploader, not the tag (observed).

## What an entry looks like

Tx `P1T9r549Ye93yFPwkP8_5qlHJzybfXgBj6_IK8qScKA`, block 855194, dev.mirror.xyz, an edit (body trimmed):

```json
{"content":{"body":"### This update enables you to …","timestamp":1642536751,
  "title":"Say hello to your new (and very improved) Dashboard","publication":"dev"},
 "digest":"2UwqAnUw4JEDdlOrmmdv1dUd-JqN41j1EHMn7PqomNA",
 "authorship":{"contributor":"0xFf37A713c920F6e94043D10c1230e30B13F4d500",
  "signingKey":"{\"crv\":\"P-256\",\"ext\":true,\"key_ops\":[\"verify\"],\"kty\":\"EC\",\"x\":\"1a2I…\",\"y\":\"HZY2…\"}",
  "signature":"Rue4JhZt…ZIHw", "signingKeySignature":"0x0ec4a105…bdfd1c",
  "signingKeyMessage":"I authorize publishing on mirror.xyz from this device using:\n{…same JWK…}",
  "algorithm":{"name":"ECDSA","hash":"SHA-256"}},
 "nft":{}, "version":"12-21-2020", "originalDigest":"-fXvBzPDKB8GuwH85q-iFI01Q8w--1GCdmyp4QOm8jo"}
```

Tags: `Content-Type: application/json`, `App-Name: MirrorXYZ`, `Contributor: 0xFf37…d500`, `Content-Digest: 2Uwq…mNA`, `Original-Content-Digest: -fXv…8jo`. Two earlier versions share the original digest: `CGnhEv2…UeM` and `Y1nxoi4…Ssk`, the same body uploaded twice in one block. No version whose own digest equals `-fXv…8jo` was found on ardrive.net (inferred: never uploaded, or not indexed). In 2020 entries `Original-Content-Digest` is empty or missing.

A verifier recomputes the digest from `content`, checks `signature` against `signingKey` over the digest bytes, checks that `signingKeyMessage` embeds `signingKey`, and recovers `contributor` from `signingKeySignature`. All four passed on the 2020 and 2022 samples. No key-revocation record was seen (inferred: none existed).

## What carries over to manifest.page

| Area | Mirror | In a system where the only carrier is the link itself |
| --- | --- | --- |
| Content digest | SHA-256 of `JSON.stringify` of chosen fields, hex and then base64url, recipe never published | Carries over, with the gaps closed: hash canonical bytes of the whole record under a recipe the spec pins down. Mirror's recipe changed silently, and it left out metadata that matters |
| Edits and a stable name | A post is editable. Each edit is a new transaction, and the first digest (`originalDigest`) names the post across versions | Deliberately not carried over. The owner: "The links are the 'editions'. content can't be edited". An edition is immutable, and new writing is a new edition, a new leaf. There is no post identity apart from the edition and no `originalDigest`. (Mirror's version link was also an unsigned tag set by the uploader) |
| "Off a digest" | Each entry is found from its own digest, through a tag index | Carries over in another form. The digest a link names is its signed head's root, and every page of the index is checked against it (DESIGN.md section 18) |
| Finding the newest | GraphQL over tags, sorted by height, newest taken | Does not carry over. We have no query service. A newer link carries a newer signed head, and readers keep the largest head they have received |
| Device key | Non-extractable P-256 key, authorised once by a wallet `personal_sign` over a message holding the key | Carries over. It matches our passkey-signed authority chain: a long-lived identity authorises signing keys. Mirror had no retirement record and no order between key changes and entries. Our key history needs both |
| Publication index | Mirror's Postgres and API, with an Arweave tag query as the fallback | Does not carry over. Our index travels in the link as Merkle tree pages under the signed head, so a new edition carries the index of everything before it |
| Membership | `publication` is outside the digest, so Mirror vouched for it, not the author | Bind each edition to its publication inside the signed bytes |
| Uploader trust | Anyone can write `App-Name: MirrorXYZ` | Trust only signatures and proofs, never a carrier's labels |

## Sources

- Mirror, "The MVP Before Christmas", https://dev.mirror.xyz/J1RD6UQQbdmpCoXvWnuGIfe7WmrbVRdff5EqegO1RjI, read via http://web.archive.org/web/20220104212619/https://dev.mirror.xyz/
- Mirror, "Retrieving posts directly from Arweave", https://dev.mirror.xyz/GjssNdA6XK7VYynkvwDem3KYwPACSU9nDWpR5rei3hw, read via http://web.archive.org/web/20240106170715/https://dev.mirror.xyz/; gist https://gist.github.com/saarim-mirror/2605fda5baf8b428385c872f6eb5d6d5
- Mirror, "Publishing on Mirror is Now Open to All", https://dev.mirror.xyz/valptw8S9eZ1cvzX-JCGga2N_W2hXyurSYbOlNFj4OQ (same capture)
- Archived entry page with `arweaveTransactionRequest`: http://web.archive.org/web/20240416225438/https://dev.mirror.xyz/-fXvBzPDKB8GuwH85q-iFI01Q8w--1GCdmyp4QOm8jo
- Transactions, from https://arweave.net/raw/<txid> with tags from https://ardrive.net/graphql: P1T9r549…, CGnhEv2o…, Y1nxoi4L…, lW0AMDN2…, CKsUVyAv…, WvwsHyKC… (linked from the MVP post), tPsHK6ga…, YCrTnuIi…, 1QV25R7k…, rqs0iGNK…, Rm9haEgj…, W18abvgB…
- Third party: RSS3 indexer, https://github.com/RSS3-Network/Node/blob/main/provider/arweave/contract/mirror/contract.go
- GitHub org https://github.com/mirror-xyz: four repos (write-token, splits, degen, wnft), none about Arweave

Not fetched: dev.mirror.xyz, docs.mirror.xyz and mirror.xyz live (403). docs.mirror.xyz has no Wayback capture. The protocol spec and RFC promised in the MVP post were not found. arweave.net GraphQL has no tag index for pre-2026 Mirror entries (lookup by id works). The arweave-search.goldsky.com GraphQL endpoint redirects to arweave.net. g8way.io, ar-io.dev, permagate.io and turbo-gateway.com returned empty bodies. mirror-api.com/graphql (a guessed host) did not answer. The Nov 2023 wallet-signer link and Paragraph's current docs were not checked.
