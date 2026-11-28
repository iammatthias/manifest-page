# Long entries as a serial of parts

Written by `bun factory/protocol-v2/long-form.ts`. Link format 3, built by `linkOf` and packed by `encodeLinkUrl` / `encodeLinkFile`; every part of the list form was verified by `inspectLink` with the stand-in content policy. Software-key fixtures, 16-byte credential ids. Prose: this repository's Markdown, real compiler. Dots: 128 px gray WebP tone map of the image study's people photo, 2,560 B each, the rest same-sized random stand-ins.

What is measured and what is designed. Each part is packed as a real one-edition link of its own, signed on its own at sequence 1. In the design all parts share one signed EditionRecord and one signature; that record also names the parts (`parts`), which the engine lacks, so the pointer bytes are added to each part from the measured DEFLATE of their CBOR (script header). Every part carries the same proof bytes either way, so the sizes hold; "one signature covers every part" is designed, not measured.

## One link: the most words that fit

A part with no text is 895 URL characters at sequence 1 (the delegation, key history, head, signature and records). As edition 100 it is 1,132 (4 path hashes), as edition 1,000 1,323 (8); about 43 characters a path hash, at most 16. A 64-byte credential id adds about 58 B (DESIGN 24.7). Words are whole paragraphs, so a cell is the largest paragraph boundary under the limit. The file is bound by the 262,144-byte document limit, not the 2 MiB pack. Three images is today's per-entry limit.

| carrier | 0 images | 1 dots | 2 dots | 3 dots |
| --- | --- | --- | --- | --- |
| QR (2,953) | 364 | 0 | 0 | 0 |
| 4,000 (iMessage, Slack, Discord) | 587 | 0 | 0 | 0 |
| 8,192 link | 1,680 | 640 | 9 | 0 |
| 32 KB link | 8,840 | 7,588 | 6,502 | 5,537 |
| file | 33,962 | 33,962 | 33,934 | 33,934 |

## Long pieces, list form

Split once at paragraph and image boundaries, at most 3 images a part, greedily for the chosen carrier. Each carrier row is a different publish-time choice: the parts are signed, so one entry has one split. Total: URL characters for links, packed bytes for files. Verify: every part through `inspectLink`, transports encoded before timing, one warm-up then the median of 3, Bun on this Mac; a phone is several times slower. Store: MODELLED, not the real value packer (`storeBytes` in the script), the whole entry with every part against 100 KB = 102,400 B; the Safari column uses Studio's 3,453 B gray JPEG tone maps. Proof share: the share of the total that is the proof and parts list repeated in every part.

| words | dots | carrier | parts | total | largest part | verify ms | proof share | store B | margin | store, Safari tone maps | margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 5,000 | 0 | 8,192 link | 3 | 23,844 | 8,077 | 5 | 13% | 15,589 | 86,811 | 15,589 | 86,811 |
| 5,000 | 0 | 32 KB link | 1 | 19,624 | 19,624 | 2.1 | 5% | 15,589 | 86,811 | 15,589 | 86,811 |
| 5,000 | 0 | file | 1 | 14,695 | 14,695 | 2 | 4% | 15,589 | 86,811 | 15,589 | 86,811 |
| 5,000 | 5 | 8,192 link | 7 | 50,713 | 8,131 | 11.8 | 17% | 30,775 | 71,625 | 35,240 | 67,160 |
| 5,000 | 5 | 32 KB link | 2 | 41,574 | 24,885 | 4.9 | 5% | 30,775 | 71,625 | 35,240 | 67,160 |
| 5,000 | 5 | file | 2 | 31,125 | 18,636 | 4.4 | 5% | 30,775 | 71,625 | 35,240 | 67,160 |
| 5,000 | 15 | 8,192 link | 15 | 105,096 | 7,873 | 22.5 | 23% | 58,447 | 43,953 | 71,842 | 30,558 |
| 5,000 | 15 | 32 KB link | 5 | 83,998 | 17,633 | 11 | 7% | 58,447 | 43,953 | 71,842 | 30,558 |
| 5,000 | 15 | file | 5 | 62,873 | 13,201 | 8.9 | 7% | 58,447 | 43,953 | 71,842 | 30,558 |
| 10,000 | 0 | 8,192 link | 6 | 43,754 | 8,002 | 8.5 | 16% | 25,668 | 76,732 | 25,668 | 76,732 |
| 10,000 | 0 | 32 KB link | 2 | 34,497 | 31,831 | 4.3 | 6% | 25,668 | 76,732 | 25,668 | 76,732 |
| 10,000 | 0 | file | 1 | 24,694 | 24,694 | 3 | 3% | 25,668 | 76,732 | 25,668 | 76,732 |
| 10,000 | 5 | 8,192 link | 10 | 71,233 | 8,015 | 13.6 | 19% | 41,494 | 60,906 | 45,959 | 56,441 |
| 10,000 | 5 | 32 KB link | 2 | 55,960 | 31,763 | 5.3 | 4% | 41,494 | 60,906 | 45,959 | 56,441 |
| 10,000 | 5 | file | 2 | 41,932 | 25,300 | 5.2 | 3% | 41,494 | 60,906 | 45,959 | 56,441 |
| 10,000 | 15 | 8,192 link | 18 | 129,442 | 8,186 | 24.6 | 24% | 69,893 | 32,507 | 83,288 | 19,112 |
| 10,000 | 15 | 32 KB link | 5 | 99,204 | 21,421 | 10 | 6% | 69,893 | 32,507 | 83,288 | 19,112 |
| 10,000 | 15 | file | 5 | 74,276 | 16,040 | 10 | 6% | 69,893 | 32,507 | 83,288 | 19,112 |
| 20,000 | 0 | 8,192 link | 13 | 102,378 | 8,184 | 19.2 | 19% | 54,668 | 47,732 | 54,668 | 47,732 |
| 20,000 | 0 | 32 KB link | 3 | 76,871 | 32,017 | 7.3 | 4% | 54,668 | 47,732 | 54,668 | 47,732 |
| 20,000 | 0 | file | 1 | 53,428 | 53,428 | 10.9 | 1% | 54,668 | 47,732 | 54,668 | 47,732 |
| 20,000 | 5 | 8,192 link | 18 | 135,729 | 8,175 | 28.1 | 23% | 71,656 | 30,744 | 76,121 | 26,279 |
| 20,000 | 5 | 32 KB link | 4 | 99,603 | 31,960 | 8.5 | 4% | 71,656 | 30,744 | 76,121 | 26,279 |
| 20,000 | 5 | file | 2 | 70,785 | 44,553 | 10.4 | 2% | 71,656 | 30,744 | 76,121 | 26,279 |
| 20,000 | 15 | 8,192 link | 31 | 218,418 | 8,184 | 38.6 | 33% | 101,436 | 964 | 114,831 | -12,431 |
| 20,000 | 15 | 32 KB link | 6 | 143,399 | 29,346 | 12.8 | 5% | 101,436 | 964 | 114,831 | -12,431 |
| 20,000 | 15 | file | 5 | 106,148 | 25,859 | 12.1 | 4% | 101,436 | 964 | 114,831 | -12,431 |

## Pointer forms compared: parts / total

list: the signed record names every part hash. tree: a root and count, each part its path. chain: only part 1 is a signed link; later parts are document, images and the next hash with no proof. list + addresses: the list with an author address per part.

| words | dots | carrier | list | tree | chain | list + addresses |
| --- | --- | --- | --- | --- | --- | --- |
| 5,000 | 0 | 8,192 link | 3 / 23,844 | 3 / 23,838 | 3 / 21,441 | 3 / 24,064 |
| 5,000 | 0 | 32 KB link | 1 / 19,624 | 1 / 19,623 | 1 / 19,624 | 1 / 19,633 |
| 5,000 | 0 | file | 1 / 14,695 | 1 / 14,694 | 1 / 14,693 | 1 / 14,695 |
| 5,000 | 5 | 8,192 link | 7 / 50,713 | 7 / 49,915 | 6 / 42,511 | 8 / 53,543 |
| 5,000 | 5 | 32 KB link | 2 / 41,574 | 2 / 41,569 | 2 / 40,318 | 2 / 41,702 |
| 5,000 | 5 | file | 2 / 31,125 | 2 / 31,127 | 2 / 30,185 | 2 / 31,226 |
| 5,000 | 15 | 8,192 link | 15 / 105,096 | 15 / 98,327 | 14 / 80,876 | 15 / 107,505 |
| 5,000 | 15 | 32 KB link | 5 / 83,998 | 5 / 83,777 | 5 / 77,730 | 5 / 84,454 |
| 5,000 | 15 | file | 5 / 62,873 | 5 / 62,707 | 5 / 58,171 | 5 / 63,214 |
| 10,000 | 0 | 8,192 link | 6 / 43,754 | 6 / 43,275 | 5 / 36,794 | 6 / 44,369 |
| 10,000 | 0 | 32 KB link | 2 / 34,497 | 2 / 34,506 | 2 / 33,479 | 2 / 34,641 |
| 10,000 | 0 | file | 1 / 24,694 | 1 / 24,690 | 1 / 24,694 | 1 / 24,689 |
| 10,000 | 5 | 8,192 link | 10 / 71,233 | 10 / 69,068 | 9 / 58,082 | 10 / 72,549 |
| 10,000 | 5 | 32 KB link | 2 / 55,960 | 2 / 55,967 | 2 / 54,628 | 2 / 56,098 |
| 10,000 | 5 | file | 2 / 41,932 | 2 / 41,934 | 2 / 40,921 | 2 / 42,031 |
| 10,000 | 15 | 8,192 link | 18 / 129,442 | 16 / 116,398 | 15 / 97,806 | 19 / 135,649 |
| 10,000 | 15 | 32 KB link | 5 / 99,204 | 5 / 98,978 | 5 / 92,853 | 5 / 99,657 |
| 10,000 | 15 | file | 5 / 74,276 | 5 / 74,106 | 5 / 69,511 | 5 / 74,616 |
| 20,000 | 0 | 8,192 link | 13 / 102,378 | 13 / 97,388 | 11 / 81,386 | 14 / 107,838 |
| 20,000 | 0 | 32 KB link | 3 / 76,871 | 3 / 76,874 | 3 / 74,233 | 3 / 77,116 |
| 20,000 | 0 | file | 1 / 53,428 | 1 / 53,421 | 1 / 53,428 | 1 / 53,431 |
| 20,000 | 5 | 8,192 link | 18 / 135,729 | 16 / 121,711 | 14 / 102,699 | 19 / 141,901 |
| 20,000 | 5 | 32 KB link | 4 / 99,603 | 4 / 99,433 | 4 / 95,348 | 4 / 99,920 |
| 20,000 | 5 | file | 2 / 70,785 | 2 / 70,790 | 2 / 69,747 | 2 / 70,885 |
| 20,000 | 15 | 8,192 link | 31 / 218,418 | 24 / 174,271 | 20 / 145,004 | 33 / 235,164 |
| 20,000 | 15 | 32 KB link | 6 / 143,399 | 6 / 142,855 | 5 / 135,223 | 6 / 143,983 |
| 20,000 | 15 | file | 5 / 106,148 | 5 / 105,981 | 5 / 101,343 | 5 / 106,485 |

## Packed bytes each pointer form adds to a part

| parts | list | tree | chain (part 1, and each later part) | list + addresses |
| --- | --- | --- | --- | --- |
| 2 | 73 | 74 | 37 | 123 |
| 5 | 174 | 141 | 37 | 242 |
| 10 | 344 | 175 | 37 | 442 |
| 20 | 684 | 209 | 37 | 831 |
| 40 | 1365 | 243 | 37 | 1574 |
