# Author head measurements

Written by `bun factory/protocol-v2/author/measure.ts`. Software-key fixture proofs (16-byte credential id), carried through pack format 2. Hashes of other publications are seeded pseudo-random bytes, so runs repeat exactly. The revision of each author head is a clock value (1,763,798,400), as Studio takes it (MP2-122).

## Edition links

The newest edition of a 250-word publication, linked under an author head of 1, 5 or 50 publications. Packed bytes are the `.manifest` file; URL characters include `https://manifest.page/read#v=2&p=`. Today's form (pack format 1, a signed publication head, measured on base 54ebf43 over the same corpus, which reproduces section 21.9): 1,651 B and 2,235 characters at 1 edition, 1,880 B and 2,540 characters at 200.

| editions in the publication | publications | author path hashes | packed bytes | URL characters |
| --- | --- | --- | --- | --- |
| 1 | 1 | 0 | 1,671 | 2,261 |
| 1 | 5 | 3 | 1,788 | 2,417 |
| 1 | 50 | 6 | 1,901 | 2,568 |
| 200 | 1 | 0 | 1,900 | 2,567 |
| 200 | 5 | 3 | 2,016 | 2,721 |
| 200 | 50 | 6 | 2,131 | 2,875 |

## Verification time

inspectLink over the URL form (transport, unpack with every derivation, parse, signatures, both paths) with the stand-in content policy, median (min, max) of 9 runs after 2 warm-ups, Bun on this Mac. A phone is several times slower.

| editions | publications | median ms | min | max |
| --- | --- | --- | --- | --- |
| 1 | 1 | 1.74 | 1.42 | 2.45 |
| 1 | 5 | 1.71 | 1.16 | 2.46 |
| 1 | 50 | 1.29 | 1.07 | 2.55 |
| 200 | 1 | 1.21 | 1.09 | 2.44 |
| 200 | 5 | 1.34 | 1.12 | 3.09 |
| 200 | 50 | 1.45 | 1.17 | 2.48 |

## The author pointer

Every publication whole, then what fits each budget (MP2-129). The budget is the platform value less about 5 bytes for its own DEFLATE pass (section 21.8).

| publications | editions each | all whole, B | 960 B | 2 KB | 4 KB |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | 501 | 1 whole (501 B) | 1 whole (501 B) | 1 whole (501 B) |
| 1 | 200 | 576 | 1 whole (576 B) | 1 whole (576 B) | 1 whole (576 B) |
| 1 | 2,000 | 686 | 1 whole (686 B) | 1 whole (686 B) | 1 whole (686 B) |
| 5 | 1 | 1,203 | 3 whole + 2 leaves (957 B) | 5 whole (1203 B) | 5 whole (1203 B) |
| 5 | 200 | 1,560 | 2 whole + 3 leaves (946 B) | 5 whole (1560 B) | 5 whole (1560 B) |
| 5 | 2,000 | 2,079 | 1 whole + 4 leaves (834 B) | 4 whole + 1 leaves (1772 B) | 5 whole (2079 B) |
| 50 | 1 | 8,303 | 1 whole + 1 leaves + cover (900 B) | 6 whole + cover (1958 B) | 19 whole + 2 leaves + cover (4077 B) |
| 50 | 200 | 11,723 | 1 whole + cover (792 B) | 4 whole + 3 leaves + cover (2046 B) | 13 whole + 2 leaves + cover (4036 B) |
| 50 | 2,000 | 16,852 | 1 whole + cover (937 B) | 3 whole + 2 leaves + cover (2017 B) | 8 whole + 8 leaves + cover (4056 B) |

## The author link (designed, not built)

Every publication head of the author, with only the PublisherRecord, or with every PublicationRecord2 as well (names). Packed with the generic frame, which has no shape or derivation for this kind yet; the last column subtracts what the derivations of DESIGN.md section 22.11 remove (64 B per named head, 32 B for the root).

| publications | heads only, B | with names, B | with names, after derivation, B |
| --- | --- | --- | --- |
| 1 | 848 | 959 | 863 |
| 5 | 1,322 | 1,701 | 1,349 |
| 50 | 6,271 | 9,300 | 6,068 |

