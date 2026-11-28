# Publication keys: measured sizes

Written by `bun factory/protocol-v2/publication-keys.ts`. SOFTWARE-KEY FIXTURE proofs (the vectors' deterministic signer), seeded hashes, so runs repeat exactly. Not a passkey measurement.

## Edition link, candidate A against today

Today's link is pack format 2 (signed author head, author path). Candidate A drops the author head, index and path, signs the head with the publication key, and adds one delegation (its body and the identity's approval). The delta is measured through the generic frame on both sides with each proof's derivable members (commitment, key id, challenge) removed, which is what pack format 2 derives for its own proofs; the publication key's credential id is the varied column. The second delta also removes what a delegation shape would derive (its publisher id, publication id and authority hash from the link, its key id from the public key); the estimate columns use it. URL characters are estimated from the bytes (base64url plus the reader prefix).

| editions | publications | credential id B | author path hashes today | today packed B | delta B | delta B, delegation derived | A packed B (est.) | A URL chars (est.) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 16 | 0 | 1,671 | 427 | 263 | 1,934 | 2,612 |
| 1 | 5 | 16 | 3 | 1,787 | 314 | 152 | 1,939 | 2,619 |
| 1 | 5 | 64 | 3 | 1,787 | 371 | 210 | 1,997 | 2,696 |
| 1 | 50 | 16 | 6 | 1,901 | 203 | 38 | 1,939 | 2,619 |
| 200 | 1 | 16 | 0 | 1,900 | 412 | 266 | 2,166 | 2,921 |
| 200 | 5 | 16 | 3 | 2,012 | 294 | 148 | 2,160 | 2,913 |
| 200 | 5 | 64 | 3 | 2,012 | 355 | 209 | 2,221 | 2,995 |
| 200 | 50 | 16 | 6 | 2,135 | 185 | 40 | 2,175 | 2,933 |

## The identity's value

One entry per publication: its publication id (32 B), its key's credential id, its current delegation's hash (32 B) and its title; CBOR, then raw DEFLATE with dictionary 1, plus the format byte. The identity's publisher record and key history (about 500 B, section 22.12) come on top once. Titles are real headings from the spec corpus, cut at 60 characters.

| credential id B | publications | with titles B | without titles B |
| --- | --- | --- | --- |
| 16 | 5 | 523 | 439 |
| 16 | 50 | 5,113 | 4,276 |
| 16 | 500 | 46,481 | 42,405 |
| 20 | 5 | 543 | 459 |
| 20 | 50 | 5,313 | 4,477 |
| 20 | 500 | 48,516 | 44,434 |
| 64 | 5 | 783 | 684 |
| 64 | 50 | 7,580 | 6,724 |
| 64 | 500 | 74,509 | 67,015 |

## One publication's value at 131,072 bytes

The owner's measured floor on iPhone (iCloud Keychain): at least 131,072 bytes. Fixed part: the delegation with its approval, 490 B through the generic frame, plus about 600 B for the head's fields and the right edge, plus about 500 B for the publisher record and key history (section 22.12), which links need: 1590 B. Per-post costs are the owner's iPhone measurements.

| what | fits |
| --- | --- |
| 250-word posts at 930 B (owner, upper) | 139 |
| 250-word posts at 800 B (owner, lower) | 161 |
| titles and dates only at 55 B | 2,354 |

