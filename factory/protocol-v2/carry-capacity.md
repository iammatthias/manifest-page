# What the passkey value carries

Written by `bun factory/protocol-v2/measure-carry.ts`. Value format 3 (DESIGN.md section 23), packed by `packAuthorPointer` and read back by `unpackAuthorPointer` in the same run. Software-key fixtures (16-byte credential id); a real credential id adds 0 to 48 bytes to the fixed part. Post text: 152,219 words of prose from this repository's Markdown, compiled by the real compiler; posts never repeat within 152,219 words. Image row: each post has one 720 × 405 WebP of 3,336 bytes (the first is `packages/reader/harness/demo-hills.webp`; later ones keep its WebP container with the image data replaced by random bytes, since encoded image data does not compress).

Whole: an author with exactly that many posts, spread evenly over the publications, has every post carried with its text (and image), so any of them opens and can be shared from a new browser. Titles: the most posts whose title and date (the edition record) all fit when no text is carried. A cell with 0 holds the publications as pointers only (or not even that). The whole count starts at one post per publication, so 50 publications show 0 whole until 50 posts fit, even where fewer posts would. Every cell was unpacked, a changed title was refused, and the newest whole post was opened as a link that verified.

## 100 words

| publications | 1 KB | 2 KB | 4 KB | 16 KB | 64 KB | 128 KB | 256 KB | 512 KB | 1 MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 whole / 9 titles | 2 whole / 27 titles | 7 whole / 67 titles | 36 whole / 285 titles | 130 whole / 1,165 titles | 263 whole / 2,337 titles | 507 whole / 4,681 titles | 1,132 whole / 9,371 titles | 2,259 whole / 18,741 titles |
| 3 | 0 whole / 4 titles | 0 whole / 24 titles | 6 whole / 61 titles | 35 whole / 276 titles | 128 whole / 1,158 titles | 262 whole / 2,324 titles | 506 whole / 4,657 titles | 1,132 whole / 9,328 titles | 2,259 whole / 18,670 titles |
| 10 | 0 whole / 0 titles | 0 whole / 10 titles | 0 whole / 44 titles | 32 whole / 255 titles | 126 whole / 1,129 titles | 260 whole / 2,291 titles | 502 whole / 4,605 titles | 1,127 whole / 9,239 titles | 2,256 whole / 18,491 titles |
| 50 | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 163 titles | 113 whole / 1,009 titles | 250 whole / 2,153 titles | 488 whole / 4,476 titles | 1,106 whole / 9,084 titles | 2,242 whole / 18,336 titles |

## 250 words

| publications | 1 KB | 2 KB | 4 KB | 16 KB | 64 KB | 128 KB | 256 KB | 512 KB | 1 MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 whole / 9 titles | 1 whole / 27 titles | 3 whole / 67 titles | 20 whole / 285 titles | 73 whole / 1,165 titles | 147 whole / 2,337 titles | 281 whole / 4,681 titles | 603 whole / 9,371 titles | 1,195 whole / 18,741 titles |
| 3 | 0 whole / 4 titles | 0 whole / 24 titles | 3 whole / 61 titles | 19 whole / 276 titles | 73 whole / 1,158 titles | 147 whole / 2,324 titles | 280 whole / 4,657 titles | 603 whole / 9,328 titles | 1,195 whole / 18,670 titles |
| 10 | 0 whole / 0 titles | 0 whole / 10 titles | 0 whole / 44 titles | 18 whole / 255 titles | 72 whole / 1,129 titles | 146 whole / 2,291 titles | 279 whole / 4,605 titles | 600 whole / 9,239 titles | 1,192 whole / 18,491 titles |
| 50 | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 163 titles | 66 whole / 1,009 titles | 140 whole / 2,153 titles | 271 whole / 4,476 titles | 593 whole / 9,084 titles | 1,186 whole / 18,336 titles |

## 1,000 words

| publications | 1 KB | 2 KB | 4 KB | 16 KB | 64 KB | 128 KB | 256 KB | 512 KB | 1 MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 whole / 9 titles | 0 whole / 27 titles | 0 whole / 67 titles | 5 whole / 285 titles | 22 whole / 1,165 titles | 46 whole / 2,337 titles | 89 whole / 4,681 titles | 186 whole / 9,371 titles | 368 whole / 18,741 titles |
| 3 | 0 whole / 4 titles | 0 whole / 24 titles | 0 whole / 61 titles | 5 whole / 276 titles | 22 whole / 1,158 titles | 46 whole / 2,324 titles | 88 whole / 4,657 titles | 186 whole / 9,328 titles | 367 whole / 18,670 titles |
| 10 | 0 whole / 0 titles | 0 whole / 10 titles | 0 whole / 44 titles | 0 whole / 255 titles | 22 whole / 1,129 titles | 46 whole / 2,291 titles | 88 whole / 4,605 titles | 185 whole / 9,239 titles | 367 whole / 18,491 titles |
| 50 | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 163 titles | 0 whole / 1,009 titles | 0 whole / 2,153 titles | 87 whole / 4,476 titles | 184 whole / 9,084 titles | 365 whole / 18,336 titles |

## 3,000 words

| publications | 1 KB | 2 KB | 4 KB | 16 KB | 64 KB | 128 KB | 256 KB | 512 KB | 1 MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 whole / 9 titles | 0 whole / 27 titles | 0 whole / 67 titles | 2 whole / 285 titles | 8 whole / 1,165 titles | 17 whole / 2,337 titles | 31 whole / 4,681 titles | 65 whole / 9,371 titles | 129 whole / 18,741 titles |
| 3 | 0 whole / 4 titles | 0 whole / 24 titles | 0 whole / 61 titles | 0 whole / 276 titles | 8 whole / 1,158 titles | 17 whole / 2,324 titles | 31 whole / 4,657 titles | 65 whole / 9,328 titles | 129 whole / 18,670 titles |
| 10 | 0 whole / 0 titles | 0 whole / 10 titles | 0 whole / 44 titles | 0 whole / 255 titles | 0 whole / 1,129 titles | 17 whole / 2,291 titles | 31 whole / 4,605 titles | 65 whole / 9,239 titles | 129 whole / 18,491 titles |
| 50 | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 163 titles | 0 whole / 1,009 titles | 0 whole / 2,153 titles | 0 whole / 4,476 titles | 65 whole / 9,084 titles | 128 whole / 18,336 titles |

## 250 words + image

| publications | 1 KB | 2 KB | 4 KB | 16 KB | 64 KB | 128 KB | 256 KB | 512 KB | 1 MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 whole / 5 titles | 0 whole / 17 titles | 0 whole / 41 titles | 3 whole / 177 titles | 17 whole / 718 titles | 33 whole / 1,435 titles | 68 whole / 2,868 titles | 137 whole / 5,730 titles | 270 whole / 11,460 titles |
| 3 | 0 whole / 3 titles | 0 whole / 14 titles | 0 whole / 37 titles | 3 whole / 172 titles | 17 whole / 710 titles | 33 whole / 1,423 titles | 68 whole / 2,851 titles | 137 whole / 5,704 titles | 270 whole / 11,417 titles |
| 10 | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 26 titles | 0 whole / 165 titles | 16 whole / 696 titles | 33 whole / 1,411 titles | 67 whole / 2,841 titles | 136 whole / 5,662 titles | 270 whole / 11,370 titles |
| 50 | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 0 titles | 0 whole / 99 titles | 0 whole / 620 titles | 0 whole / 1,316 titles | 66 whole / 2,731 titles | 135 whole / 5,602 titles | 269 whole / 11,290 titles |

## Bytes

| publications | fixed part (B) | per 100 words post (B) | per 250 words post (B) | per 1,000 words post (B) | per 3,000 words post (B) | per 250 words + image post (B) | compression, 100 words | compression, 250 words | compression, 1,000 words | compression, 3,000 words | compression, 250 words + image |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 464 | 463 | 876 | 2,847 | 8,087 | 3,871 | 3.08× | 3.08× | 3.08× | 3.06× | 0.73× |
| 3 | 691 | 464 | 877 | 2,849 | 8,089 | 3,872 | 3.08× | 3.08× | 3.08× | 3.06× | 0.73× |
| 10 | 1,521 | 464 | 878 | 2,850 | 8,091 | 3,874 | 3.08× | 3.08× | 3.08× | 3.06× | 0.73× |
| 50 | 6,188 | 465 | 879 | 2,855 | 8,097 | 3,875 | 3.09× | 3.08× | 3.08× | 3.06× | 0.73× |

Fixed part: the publisher record, key history and each publication's record, head and right edge, no edition. Per post: (value − fixed part) / whole posts, at the largest capacity with a whole post, so it includes the post's title and date. Compression: the posts' compiled HTML bytes over the bytes their text adds to the value.

## Largest that fits whole

| capacity | 100 words | 250 words | 1,000 words | 3,000 words | 250 words + image |
| --- | --- | --- | --- | --- | --- |
| 1 KB | none | none | none | none | none |
| 2 KB | 2 posts in 1 publication; 1 publication with 2 | 1 posts in 1 publication; 1 publication with 1 | none | none | none |
| 4 KB | 7 posts in 1 publication; 3 publications with 6 | 3 posts in 1 publication; 3 publications with 3 | none | none | none |
| 16 KB | 36 posts in 1 publication; 10 publications with 32 | 20 posts in 1 publication; 10 publications with 18 | 5 posts in 1 publication; 3 publications with 5 | 2 posts in 1 publication; 1 publication with 2 | 3 posts in 1 publication; 3 publications with 3 |
| 64 KB | 130 posts in 1 publication; 50 publications with 113 | 73 posts in 1 publication; 50 publications with 66 | 22 posts in 1 publication; 10 publications with 22 | 8 posts in 1 publication; 3 publications with 8 | 17 posts in 1 publication; 10 publications with 16 |
| 128 KB | 263 posts in 1 publication; 50 publications with 250 | 147 posts in 1 publication; 50 publications with 140 | 46 posts in 1 publication; 10 publications with 46 | 17 posts in 1 publication; 10 publications with 17 | 33 posts in 1 publication; 10 publications with 33 |
| 256 KB | 507 posts in 1 publication; 50 publications with 488 | 281 posts in 1 publication; 50 publications with 271 | 89 posts in 1 publication; 50 publications with 87 | 31 posts in 1 publication; 10 publications with 31 | 68 posts in 1 publication; 50 publications with 66 |
| 512 KB | 1,132 posts in 1 publication; 50 publications with 1,106 | 603 posts in 1 publication; 50 publications with 593 | 186 posts in 1 publication; 50 publications with 184 | 65 posts in 1 publication; 50 publications with 65 | 137 posts in 1 publication; 50 publications with 135 |
| 1 MB | 2,259 posts in 1 publication; 50 publications with 2,242 | 1,195 posts in 1 publication; 50 publications with 1,186 | 368 posts in 1 publication; 50 publications with 365 | 129 posts in 1 publication; 50 publications with 128 | 270 posts in 1 publication; 50 publications with 269 |

## What the packing buys (1 publication, 250 words)

| capacity | the value | without dictionary 1 | as separate links |
| --- | --- | --- | --- |
| 1 KB | 0 | 0 | 0 |
| 2 KB | 1 | 1 | 1 |
| 4 KB | 3 | 3 | 1 |
| 16 KB | 20 | 19 | 7 |
| 64 KB | 73 | 73 | 28 |
| 128 KB | 147 | 147 | 54 |
| 256 KB | 281 | 281 | 103 |
| 512 KB | 603 | 603 | 213 |
| 1 MB | 1,195 | 1,195 | 440 |

Without dictionary 1: the same value deflated with no preset dictionary (measurement only; it does not unpack). As separate links: each post as its own edition link, packed with the dictionary, newest first until the capacity is full; each link repeats the publisher record, key history, publication record, author head and its signature, which the value writes once.

## Time

| capacity | pack ms (most) | unpack ms (most) |
| --- | --- | --- |
| 1 KB | 2 | 4 |
| 2 KB | 6 | 2 |
| 4 KB | 8 | 4 |
| 16 KB | 68 | 12 |
| 64 KB | 72 | 36 |
| 128 KB | 88 | 70 |
| 256 KB | 105 | 152 |
| 512 KB | 152 | 105 |
| 1 MB | 250 | 176 |

Bun on this Mac, one run each, the slowest cell per capacity. Packing runs between the tap and the passkey prompt; unpacking after sign-in. A phone is several times slower.
