# How far packing alone stretches a link

Written by `bun factory/protocol-v2/packing-ceiling.ts --corpus DIR`. Eval prose: the Wikipedia articles Bookbinding, History of the bicycle, Mountaineering, Photography, Woodworking, Zine (plain-text extracts, paragraphs over 80 characters, fetched 2026-11-22), compiled by the real compiler. Dictionaries and the primed PPM model were trained on 18 other articles (Bicycle, Bridge, Cartography, Cheese, Chess, Coffee, Glacier, Library, Lighthouse keeper, Opera, Paper, Printing, Rail transport, Rainforest, Sailing, Silk Road, Telescope, Volcano): 740,139 B of HTML. Every compressed output was decoded and compared. Bytes are of the document alone, without the link's proof (about 900 URL characters at sequence 1, long-form.md).

## Packed bytes of the document

| words | HTML B | today: DEFLATE, dictionary 1 (4 KB) | DEFLATE, 32 KB English dictionary | Brotli 11, built-in dictionary | Zstandard 19, 32 KB trained dictionary | Zstandard 19, 110 KB trained dictionary | PPM order 3, cold | PPM order 3, primed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 327 | 2,158 | 922 | 801 (-13%) | 728 (-21%) | 763 (-17%) | 727 (-21%) | 919 (-0%) | 619 (-33%) |
| 1,007 | 6,364 | 2,642 | 2,416 (-9%) | 2,126 (-20%) | 2,292 (-13%) | 2,184 (-17%) | 2,535 (-4%) | 1,936 (-27%) |
| 5,052 | 31,510 | 11,579 | 11,025 (-5%) | 9,635 (-17%) | 10,272 (-11%) | 9,832 (-15%) | 10,384 (-10%) | 9,215 (-20%) |
| 20,132 | 130,248 | 48,837 | 48,245 (-1%) | 40,450 (-17%) | 43,740 (-10%) | 42,019 (-14%) | 42,571 (-13%) | 39,496 (-19%) |

PPM cells are a measured code length (the bits an arithmetic coder driven by the model would emit), not a shipped coder. Primed means the model first read the training HTML, which the reader would have to ship and replay.

## Link characters for the document alone (Base64url)

| words | today: DEFLATE, dictionary 1 (4 KB) | DEFLATE, 32 KB English dictionary | Brotli 11, built-in dictionary | Zstandard 19, 32 KB trained dictionary | Zstandard 19, 110 KB trained dictionary | PPM primed |
| --- | --- | --- | --- | --- | --- | --- |
| 327 | 1,230 | 1,068 | 971 | 1,018 | 970 | 826 |
| 1,007 | 3,523 | 3,222 | 2,835 | 3,056 | 2,912 | 2,582 |
| 5,052 | 15,439 | 14,700 | 12,847 | 13,696 | 13,110 | 12,287 |
| 20,132 | 65,116 | 64,327 | 53,934 | 58,320 | 56,026 | 52,662 |

## Words per character of link, the document alone

| words | today: DEFLATE, dictionary 1 (4 KB) | DEFLATE, 32 KB English dictionary | Brotli 11, built-in dictionary | Zstandard 19, 32 KB trained dictionary | Zstandard 19, 110 KB trained dictionary | PPM primed |
| --- | --- | --- | --- | --- | --- | --- |
| 327 | 0.266 | 0.306 | 0.337 | 0.321 | 0.337 | 0.396 |
| 1,007 | 0.286 | 0.313 | 0.355 | 0.330 | 0.346 | 0.390 |
| 5,052 | 0.327 | 0.344 | 0.393 | 0.369 | 0.385 | 0.411 |
| 20,132 | 0.309 | 0.313 | 0.373 | 0.345 | 0.359 | 0.382 |

## Decoder cost and decode time (20,000 words)

| method | script in the reader | native decoder | decode ms |
| --- | --- | --- | --- |
| today: DEFLATE, dictionary 1 (4 KB) | in the reader today (dictionary 1,774 B gzipped) | every browser (deflate-raw), but no dictionary: the reader uses its own inflater | 1.70 (JS, the reader's inflater) |
| DEFLATE, 32 KB English dictionary | +12,851 B gzipped over today | as today | 1.17 (JS, the reader's inflater) |
| Brotli 11, built-in dictionary | a JS decoder carries the 122,784 B static dictionary: over the reader's remaining budget (DESIGN 21.9) | DecompressionStream("brotli") in Firefox 147 and Safari 18.4, not Chromium | 0.31 (native, Bun) |
| Zstandard 19, 32 KB trained dictionary | a JS decoder plus the dictionary (14,666 B gzipped) | none (Firefox 138 behind a preference) | 0.14 (native, Bun) |
| Zstandard 19, 110 KB trained dictionary | a JS decoder plus the dictionary (50,466 B gzipped) | none | 0.15 (native, Bun) |
| PPM order 3, primed | a model of about 2 KB plus the training text (270,181 B gzipped) | none | priming alone 205 ms in Bun, before the piece; decoding costs as much as this model's encoding |

Decode times: median of 9, Bun on this Mac. The DEFLATE rows run the reader's own JavaScript inflater; the Brotli and Zstandard rows run Bun's native library, so a JavaScript decoder in a phone's browser would be slower.

## URL alphabets

For a payload of 4,000 and 20,000 packed bytes. Characters as typed; bytes as UTF-8; "copied" is the length after percent-encoding, which is what a browser puts on the clipboard for a non-ASCII or reserved character.

| alphabet | chars, 4,000 B | UTF-8 B | copied | chars, 20,000 B | against Base64url | note |
| --- | --- | --- | --- | --- | --- | --- |
| Base64url (today) | 5,334 | 5,334 | 5,334 | 26,667 | -0% chars | A-Z a-z 0-9 - _; survives everything that keeps a URL |
| Base-81 (every RFC 3986 fragment character) | 5,048 | 5,048 | 5,048 | 25,238 | -5% chars | adds ! $ & ' ( ) * + , ; = : @ / ? . ~, which autolinkers trim from a link's end (DESIGN 21.9) |
| Base-94 (printable ASCII) | 4,883 | 4,883 | 6,234 | 24,411 | -8% chars | 13 of its characters (" # % < > [ \ ] ^ ` { \| }) are percent-encoded to 3 characters when the URL is copied or parsed |
| Base2048 (11 bits per code point, 2-byte UTF-8) | 2,910 | 5,820 | 17,460 | 14,546 | -45% chars | a browser that copies the URL percent-encoded (reported for Chromium, not tested here) gives 6 characters per code point; link detection of non-ASCII runs in chat apps is untested |
| Base32768 (15 bits per code point, 3-byte UTF-8) | 2,134 | 6,402 | 19,206 | 10,667 | -60% chars | as Base2048; 9 characters per code point once percent-encoded |
