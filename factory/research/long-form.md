# Study: long entries as a serial of parts

Researched 2026-11-22. The owner: "Potentially, I think we could explore long form posts where we use an id to link multiple large blobs into a single post allowing for long form text and multiple images". Then, settling the shape: "If we serialize and each file contains a pointer to its next piece we're golden. Pagination is an issue because it's a continual thing, for this it's a one time definition at publish". And on packing: "I guess portable passkey storage and web url are different problems to be solved here unless we figure out a novel packing mechanism".

Nothing in the product changed. The proposal is DESIGN.md section 26. Numbers come from two scripts:

- `bun factory/protocol-v2/long-form.ts` writes `factory/protocol-v2/long-form.md` and `long-form.json`. It uses the real link format 3 builder (`linkOf`), the real packer (`encodeLinkUrl`, `encodeLinkFile`) and the real verifier (`inspectLink`), with software-key fixtures.
- `bun factory/protocol-v2/packing-ceiling.ts --corpus DIR` writes `factory/protocol-v2/packing-ceiling.md`. It compares compressors on Wikipedia prose that no dictionary was trained on.

Labels: measured (a script produced it), modelled (computed from measured parts, not the real code path), documented (a primary source says it), third-party (someone else tested it), unknown.

## Recommendation

1. A long entry is one edition with one number, one title, one expiry and one signature. Studio splits it once at publish, at paragraph and image boundaries, into ordered parts. Every part travels as its own link or file.
2. The signed EditionRecord names every part's hash in order (`parts`). Every part carries that record and its proof, so any part alone verifies as "part k of n" of a signed entry, and names the hash of its next part (the owner's pointer) and of every other.
3. The entry's id is its EditionRecord hash, its leaf in the publication's tree. A part belongs when its hash is in the `parts` of a signed record. Nothing else links the blobs.
4. With no store, the reader collects parts. It keeps verified parts of an entry in the browser and joins them when the set is whole. Parts arrive by hand: links in order, or files. An author who hosts parts can sign an address beside each hash.
5. Packing alone gains about 20% at best, and almost nothing at long-form lengths with a decoder the reader can afford. The passkey store (100 KB or more) and the link (about 4,000 characters through chat apps) stay separate problems, and the serial of parts closes the gap for long entries.

The honest short form: a text-only long entry already fits one file today (up to about 34,000 words). It needs parts as links (from about 1,700 words at 8,192 characters, or 8,800 words at 32 KB) and whenever it has more than three images.

## 1. What limits one entry today

Measured with the real packer. A part with no text costs 895 URL characters at edition 1 (delegation, key history, head, signature, publication and publisher records). Each inclusion-path hash adds about 43 characters, so edition 100 and edition 1,000 cost more (long-form.md has both). A dots image is a 2,560 B gray WebP tone map of the image study's people photo, about 3,413 URL characters. Studio's Safari JPEG tone map is 3,453 B.

| Limit | Source | Most words in one link: 0 / 1 / 2 / 3 dots |
| --- | --- | --- |
| QR code, version 40, byte mode, ECC L: 2,953 B | documented (ISO/IEC 18004 via thonky.com) | 364 / 0 / 0 / 0 |
| About 4,000: iMessage, Slack, Discord links; Telegram 4,096 characters per message | third-party (itty.bitty wiki; Telegram tracker) | 587 / 0 / 0 / 0 |
| 8,192 characters: Studio's warning, Outlook desktop's URL cap since build 16116, Android per itty.bitty | `spec/policy.json`; documented (Microsoft); third-party | 1,680 / 640 / 9 / 0 |
| 32,768 characters or 24,000 packed bytes: the hard link limit | `spec/policy.json` | 8,840 / 7,588 / 6,502 / 5,537 |
| A `.manifest` file: 262,144 B of HTML per document binds before the 2 MiB pack | `spec/policy.json` | 33,962 / 33,962 / 33,934 / 33,934 |
| Images per entry: 3 | `spec/policy.json` `editionAssets` | – |
| The publication passkey's value: at least 100 KB, separate per passkey | owner's iPhone (131,072 B written and read back) | – |

Other carriers (third-party unless marked): Signal sends a message over 2,048 bytes as a long-text attachment (documented in Signal Desktop's source). SMS is 153 characters a segment, RCS 1,600 (Twilio). WhatsApp's in-app cap is quoted as 65,536 characters (unconfirmed). Slack truncates at 40,000 and recommends 4,000 (documented). Email lines are capped at 998 characters (RFC 5322). Quoted-printable soft-wraps them, and a correct client rejoins them; Gmail and iOS Mail are untested. itty.bitty reports that runs of more than 300 characters without a break get split, and a Base64url payload is one unbroken run. Browsers: Chromium 2 MB, Firefox 1 MB, Safari about 80,000 (weak source). The share sheet has no documented limit.

Whether a very long link stays one tappable link in iMessage, WhatsApp, Signal, Gmail or iOS Mail is unknown. No source tests it.

## 2. Shapes

| Shape | Reader with every part | Reader with one middle part | Breaks "a link is one entry" | Verdict |
| --- | --- | --- | --- | --- |
| (a) One entry, many links, a hash list in the head part | joins them | nothing verified, unless every part carries the proof | no, if each part carries the entry | becomes the chosen shape once every part carries the proof |
| (b) A file only, and a short link with the head and hash | asks for the file | – | no | already possible for text up to 34,000 words; a reader cannot fetch the file |
| (c) Parts in the publication passkey's store | the author's devices only | – | – | the store is the author's copy and does not reach readers |
| (d) A serial: each part names the next | joins them in order | with the proof in every part and the whole list, verified as "k of n" | no | chosen, with the list (below) |
| (e) External parts: addresses and hashes in the head | fetches and verifies | – | no | kept as an option on (d): an address per part |

The owner chose (d). The study makes it precise below.

### 2.1 The pointer

Three forms were compared, plus the list with addresses (long-form.md, "Pointer forms compared"). They are modelled: each is the real part link plus the measured packed bytes of its pointer, and a chain's later part is the measured DEFLATE of its CBOR, not a real format.

- **Chain.** Part k names part k+1's hash. Because each part contains its successor's hash, the chain must be built from the last part backwards, and only part 1 can carry the signature (the signed record names part 1). A middle part then proves nothing alone. It is verified only after parts 1 to k-1, so a reader holding parts 1 and 3 cannot show part 3. It is the smallest form: 20,000 words at 8,192 characters is 11 parts and 81,386 characters, against 13 parts and 102,378 for the list (with 15 dots, 20 parts against 31).
- **List.** The signed EditionRecord names every part's hash in order. Every part carries that record and the proof. The next part's hash is entry k+1 of the list, so it is still the owner's "pointer to its next piece", and also a pointer to every other part. No ordering is needed at publish: Studio hashes every part, then signs once. Packed cost per part: 72 B at 2 parts, 174 at 5, 344 at 10, 684 at 20.
- **Tree.** The record names a root over the part hashes and their count. Each part carries its index path, 32 B per level. It saves bytes only past about 8 parts (16 parts against 18 at 10,000 words, 15 dots, 8,192; 24 against 31 at 20,000), and a part then knows only its own hash, not its neighbours'.
- **List with addresses.** The list with one author address per part costs 50 to 210 B a part more than the list alone (831 B against 684 at 20 parts, with addresses of about 70 characters sharing one prefix). It is signed, so a forwarder cannot point a reader's browser at a tracking host.

**Chosen: the list, in every part.** Any part alone verifies and shows "2 of 5". The reader can tell exactly which parts are missing and can accept any part in any order. At the 32 KB target every measured case has at most 6 parts, and the list costs at most about 200 B a part, under 1% of a part. The chain would save 0 to 7.5% at 32 KB and 10 to 34% at 8,192. That is the price of never showing an unverifiable part. A part also names nothing about the previous part beyond the list, because the list names it.

### 2.2 Signing

One prompt at publish, with the publication's key, which signs and writes its store in the same `get()` (section 24). Studio builds every part, hashes each, puts the list in the EditionRecord, builds the head, and signs it once. Every part link carries the same head, signature, delegation, key history and EditionRecord, and only its own document and images differ. A reader handed only part 3 verifies the signature, the entry's inclusion in the head, and part 3's hash against `parts[2]`. It then shows part 3 as verified, with "3 of 5". It shows nothing as verified that does not carry this proof.

The model packs each part as a separately signed one-edition link, because the engine has no `parts` yet. The proof bytes are the same in both, so the sizes hold; one signature over all parts is designed, not measured.

### 2.3 How parts reach a reader

Without a store, there are three ways, and the owner's constraints allow all three:

1. **The sender hands over every part.** "Copy links" copies all of them in order, one per line, into one message. "Share" offers the share sheet. Each link opens the reader. The reader keeps verified parts of an entry in its library on the reader origin (IndexedDB), keyed by the entry id, and joins them when the set is whole. Opening the links one after another, in any order, fills the set. The page also accepts several links pasted at once or dropped files.
2. **A file.** Each part is also a `.manifest` file of the same bytes. A bundle file holding every part is the next step (section 26.6). It is what "Download" offers for a long entry, and AirDrop, Mail, Signal and WhatsApp carry it whole.
3. **Addresses.** An author who hosts the part files somewhere can sign an address beside each hash. The reader fetches a missing part only when the person taps it, under section 25's rules: credentials omitted, no referrer, no redirect, hash checked before use.

The pointer identifies and verifies the next part. It does not locate it, unless the author signed an address.

The Web Share Target API would let the reader receive shared links and files directly, but it needs an installed web app and Safari does not support it (inferred from MDN's compatibility data, not tested here). It is not part of the first step.

A QR sequence for print is not worth building: at 2,953 bytes a code holds 364 words after the proof, so 20,000 words would need about 55 codes.

### 2.4 What the reader sees

- All parts: the joined entry, as one page, with nothing showing it was split.
- Some parts: the parts held, in order, with each gap a single line labelled "Part 3" with no other text. The date line shows "2 of 5". A tap on a gap with a signed address fetches it. Otherwise the tap does nothing.
- An expired entry: one line, as section 24.8, whichever part was opened.

## 3. Everything else about the entry

- **Number.** One sequence number for the whole entry. Parts are not leaves, and the publication's tree, head and right edge are unchanged.
- **Expiry.** One `expiresAt` on the EditionRecord covers every part. Every part is refused as expired at that time, and all parts leave the stores together.
- **Images.** Each image belongs to exactly one part and is named by that part's document. The limit of 3 becomes 3 per part, so images per entry are at most 3 times the parts. This, not bytes, is why 15 images make five files.
- **The publication passkey's store.** It holds the entry whole when every part fits, or by title and date only, as section 23 holds any entry. Modelled, not packed by the real value packer: 20,000 words with no images take 54,668 B, which fits 100 KB with room. With 15 WebP tone maps they take 101,436 B, 964 B under 102,400. With Safari's JPEG tone maps they take 114,831 B, which does not fit 100 KB, though it fits the 131,072 B the iPhone held. A long entry with many images fills a publication's store and pushes older entries to title-only.
- **Delete.** There is no deletion of a published link. Removing an entry from Studio, like expiry, removes every part from every store at once.
- **Print.** A4 from the entry's page prints what the page shows: the joined entry when whole, or the parts held with each gap as one line. Every source range is kept, because each part's document is printed whole.
- **"A link is one entry".** Each part link still carries one entry and its whole signed record. The rule becomes: a link is one entry or one part of it.

## 4. Studio

- **Writing.** The writer writes one piece and never sees parts.
- **Publishing.** Studio splits at paragraph and image boundaries when the piece crosses the target size. The publish dialog shows the count, labelled "3 links", next to the existing controls. One prompt.
- **Sharing.** "Copy links" copies every part in order. "Download" saves the parts as files (one bundle file later). A one-part entry is shared as today.
- **Target size, provisional.** A link of at most 32,768 characters, the hard limit. No source shows that a 32,000-character link survives a chat app, so before building the owner sends one link of about 8,000 and one of about 32,000 characters through iMessage, WhatsApp, Signal and Mail. Only the 8,000 one arriving tappable moves the target to 8,192; neither arriving makes long entries files only. The split is signed, so it is one choice per entry. A smaller target does not get through chat apps either: 8,192 is already twice the 4,000 they take. It would only multiply the parts: 13 instead of 3 for 20,000 words. Each part is also a file of the same bytes.

## 5. Numbers

Measured with the real packer and verifier (long-form.md has every column). The list form, as recommended. Total: URL characters for links, packed bytes for files. Verify: every part through `inspectLink`, Bun on this Mac, median of 3 after a warm-up; a phone is several times slower. Store: modelled, the whole entry against 100 KB.

| Words | Dots | 8,192 link: parts / total | 32 KB link: parts / total | File: parts / bytes | Verify ms (8,192 / 32 KB / file) | Store B |
| --- | --- | --- | --- | --- | --- | --- |
| 5,000 | 0 | 3 / 23,844 | 1 / 19,624 | 1 / 14,695 | 5 / 2.1 / 2 | 15,589 |
| 5,000 | 5 | 7 / 50,713 | 2 / 41,574 | 2 / 31,125 | 11.8 / 4.9 / 4.4 | 30,775 |
| 5,000 | 15 | 15 / 105,096 | 5 / 83,998 | 5 / 62,873 | 22.5 / 11 / 8.9 | 58,447 |
| 10,000 | 0 | 6 / 43,754 | 2 / 34,497 | 1 / 24,694 | 8.5 / 4.3 / 3 | 25,668 |
| 10,000 | 5 | 10 / 71,233 | 2 / 55,960 | 2 / 41,932 | 13.6 / 5.3 / 5.2 | 41,494 |
| 10,000 | 15 | 18 / 129,442 | 5 / 99,204 | 5 / 74,276 | 24.6 / 10 / 10 | 69,893 |
| 20,000 | 0 | 13 / 102,378 | 3 / 76,871 | 1 / 53,428 | 19.2 / 7.3 / 10.9 | 54,668 |
| 20,000 | 5 | 18 / 135,729 | 4 / 99,603 | 2 / 70,785 | 28.1 / 8.5 / 10.4 | 71,656 |
| 20,000 | 15 | 31 / 218,418 | 6 / 143,399 | 5 / 106,148 | 38.6 / 12.8 / 12.1 | 101,436 |

The 20,000-word piece with 15 dots images is the worst case. At 8,192 characters it needs 31 parts, and a third of every part is the repeated proof. At 32 KB it needs 6, and as files 5, which the three-images-a-part limit sets. Verifying every part costs at most 39 ms here. Its store share, modelled, leaves 964 B of 102,400 with WebP tone maps and is 12,431 B over with Safari's JPEG tone maps.

## 6. How far packing alone stretches a link

Measured on six Wikipedia articles (Bookbinding, History of the bicycle, Mountaineering, Photography, Woodworking, Zine), compiled to HTML by the real compiler. Dictionaries and the primed model were trained on 18 other articles, and none of these six was in dictionary 1's training set. The bytes are the document alone, without the link's proof.

| Words | Today (DEFLATE, 4 KB dictionary 1) | DEFLATE, 32 KB English dictionary | Brotli 11 | Zstandard 19, 110 KB trained dictionary | Order-3 PPM, primed |
| --- | --- | --- | --- | --- | --- |
| 327 | 922 B | -13% | -21% | -21% | -33% |
| 1,007 | 2,642 B | -9% | -20% | -17% | -27% |
| 5,052 | 11,579 B | -5% | -17% | -15% | -20% |
| 20,132 | 48,837 B | -1% | -17% | -14% | -19% |

- **The larger DEFLATE dictionary** fades with length, because DEFLATE's 32 KB window drops the dictionary once the text passes 32 KB. It costs 12,851 B more of reader script (gzipped).
- **Brotli** has a native decoder only in Firefox 147 and Safari 18.4 (`DecompressionStream("brotli")`), not in Chromium. A JavaScript decoder must carry its 122,784 B built-in dictionary, which is over the reader's remaining script budget.
- **Zstandard** has no native decoder in any browser. Its dictionary alone is 50,466 B gzipped.
- **Order-3 PPM** is a measured code length, not a shipped coder. Primed on the training text it is the best here, but the reader would have to ship that text (270,181 B gzipped) and replay it before decoding (170 ms in Bun). Cold, it is no better than today on short text. Context-mixing coders such as cmix reach roughly 1 bit per character on large English corpora (published benchmark results, not measured here), but only with megabytes of model and seconds of time.
- **URL alphabets.** Base64url spends 33% over the bytes. Base-81, the whole RFC 3986 fragment set, saves 5% of characters, and its extra characters are the ones autolinkers trim from a link's end. Printable ASCII (base-94) saves 8% as typed but loses once 13 of its characters are percent-encoded on copy. Unicode alphabets cut characters by 45% (Base2048) to 60% (Base32768) but raise UTF-8 bytes by 9 to 20%, and a copied URL percent-encodes them to 6 or 9 characters each (reported for Chromium, not tested here). The 4,000 limits quoted for chat apps are bytes. Whether chat apps keep a non-ASCII run tappable is untested.

The ceiling packing reaches is about 20% fewer bytes (Brotli, Zstandard) to 30% (a primed PPM model), and none of those has a decoder every browser can run within the reader's budget. The one the reader can afford, a 32 KB DEFLATE dictionary, gains 13% on a short post and 1% at 20,000 words. These are gains on the document alone; images and the proof do not compress. Even the best is far from a multiple. Meanwhile the passkey store holds 100 KB or more and a chat app takes about 4,000 characters, which is about 3,000 bytes, a gap of more than 30 times. They stay separate problems. The store is the author's portable copy, the link is the reader's delivery, and the serial of parts is what closes the gap for long entries.

## 7. What to build first, and what not

Smallest useful step:

1. Protocol: `parts` on the EditionRecord (2 to 64 hashes of PartRecords, each the hash of a part's document and its images), its pack shape and derivations, verification of a part link ("part k of n", the held and missing parts), and vectors including a part from another entry and a reordered list.
2. Reader: the library keeps verified parts by entry id, joins them, shows "2 of 5" and the gaps, and prints what it shows.
3. Studio: the split at publish at 32 KB, the count in the publish dialog, "Copy links" in order and "Download" as one file per part.

Later, if wanted: the bundle file, signed addresses per part, the tree form for many parts.

Not to build: the pure chain (a middle part can never be shown as verified), parts held only in the passkey store, a QR sequence for print, a novel compressor or alphabet, and a parts index across entries (the pagination the owner cut).

## 8. What could not be determined

- Whether a long link stays one tappable link in iMessage, WhatsApp, Signal, Gmail and iOS Mail, and whether any of them splits a run of more than 300 characters.
- Whether parts opened from different apps' in-app browsers share the reader's storage. If iMessage, WhatsApp and Mail each open the reader in their own web view, the parts of one entry may land in separate libraries and never join; then the file is the reliable path. This needs the owner's iPhone.
- The phone time to verify and join 6 parts, and the real value packer's size for a long entry (the store numbers are modelled).
- The iOS Camera's practical QR density.
- Safari's support for the Web Share Target API was not tested.
- The script size of a JavaScript Brotli or Zstandard decoder was not measured; the Brotli figure is its dictionary's size (DESIGN 21.9).
- The packing corpus (Wikipedia text) is not committed; a rerun fetches the listed articles again, and their text may have changed.
- Section 26 has had no independent review.

## Device results (owner's iPhone, Safari, iOS 18.7), 2026-11-23

Tested with `factory/experiments/publication-keys/length.html`, which makes a link that ends with its own length and checksum.

- A 32,000 character link sent through iMessage arrived whole and opened.
- A 100,000 character link could not be copied on the phone at all, so it never reached a messaging app.
- Not yet tested: WhatsApp, Signal, Mail, and whether a tapped link opens in Safari or inside the app.

So 32,000 characters stands as the split target for links, and anything larger travels as a file.
- A 32,000 character link also arrived whole through Signal.
- A 32,000 character link arrived broken through WhatsApp and through Telegram. The largest size each of them carries intact (4,000 or 8,000) is not yet tested; Telegram documents a 4,096 character message limit.

So no single link length works everywhere. iMessage and Signal carry 32,000; WhatsApp and Telegram do not. The split target cannot be one number chosen for all apps: either the share step offers the file for apps that break long links, or the split target drops to what the weakest app carries.
