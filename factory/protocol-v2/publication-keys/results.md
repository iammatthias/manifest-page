# Publication keys as built: sizes

Written by `bun factory/protocol-v2/publication-keys/measure.ts`, with the protocol package's own encoders (link format 3, pack format 3, identity value format 4, publication value format 5). SOFTWARE-KEY FIXTURES: the vectors' publisher and publication key, 16-byte credential ids, an epoch 0 of the key history with no approval (DESIGN 24.12 item 1), one delegation. Not a passkey measurement: a real credential id is 16 to 64 bytes and does not compress.

## Edition link

The newest entry of a publication, each entry about 250 words of this repository's spec prose compiled by the real compiler. Each link was verified by `inspectLink` from its URL before it was measured.

| editions | words in the entry | path hashes | packed bytes | URL characters |
| --- | --- | --- | --- | --- |
| 1 | 253 | 0 | 1,779 | 2,405 |
| 200 | 251 | 5 | 1,921 | 2,595 |

For comparison, the author-head link (pack format 2) at 1 publication and 1 edition was 1,671 B and 2,261 characters (`factory/protocol-v2/author/results.md`).

## Publication value

- Fixed part (frame with publisher, publication record, key history and delegation chain; head revision, size and time; right edge; the identity's credential id), with no entry carried: 518 B.
- The same fixed part with epoch 0's founding approval carried: 629 B.
- The same value carrying the one 250-word entry whole: 1,711 B.

DESIGN 24.7 estimated about 1,590 B for the fixed part, before the value format existed. Epoch 0's approval, which 24.12 item 1 drops, accounts for 111 B of the difference; the frame also derives the delegation's ids and its approval's commitment (24.12 item 3). This script does not break the rest of the difference down. Each value was unpacked and named the signed head before it was counted.

## Identity value

The frame (publisher record and key history) and one row per publication. With no publication: 157 B.

| publications | bytes |
| --- | --- |
| 1 | 249 |
| 5 | 616 |
| 50 | 4,731 |
