# Image treatments

The owner asked for images that cost far fewer bytes and look deliberate: "get creative with image optimization, push that further with dithering or something. Or halftone using the theme accent and background. Or support external images. Or all the above." This note gives the recommendation, the measurements behind it, and a design for external images. Nothing in the product changed.

The experiment is `factory/experiments/image-treatments/`. `bun factory/experiments/image-treatments/build.ts` rebuilds every number and render in about 8 minutes (it needs ImageMagick and cwebp). `page.html` there shows every treatment per sample, with switches for width, palette, accent and pixel scale. The same page is published privately at https://claude.ai/artifact/U7ik3gQTdZQM4SJ49woypU for opening on a phone. Palette is a switch, not a section per palette: an indexed image's bytes are the same in every palette, and three coloured copies would have pushed the page over 16 MB. `results.md` holds every measurement.

## Recommendation

**Default for photos and flat illustrations: dots drawn by the reader.** Studio stores a small grayscale tone map, 128 px wide, as a lossy WebP (about 2.8 KB for a photo, 0.7 KB for a flat illustration). The reader draws a 45 degree dot screen from it at display size: 120 dot rows across the image, in the publication's accent on its ground. The image follows the palette, night included, and is drawn at the resolution of whatever shows it: a phone, paper, or a pen.

- It is 5.5 times smaller than today's output for the same photo (2,788 B against 15,360 B), and today's output is only 332 px wide.
- The tone map is an ordinary `image/webp` AssetRecord, so storage needs no protocol change. The instruction "draw this as dots" does: one new field on the image (for example `treatment: "dots"`) and reader code to draw it. That is a content-format amendment for the owner.
- Where the accent is below 3:1 against the ground, the reader draws the dots in ink (see Accessibility).

**Offered alternatives**, chosen per image in Studio:

| Name | What is stored | Use it for | 720 px cost | Fits today's records |
| --- | --- | --- | ---: | --- |
| Dots (default) | 128 px gray WebP tone map | Photos, flat illustrations | 2,788 B people; 678 B illustration | Storage yes; drawing needs the new field |
| Line | 1-bit threshold at display width, lossless WebP | Line drawings, screenshots | 28,578 B drawing (13,246 B at 480); 2,740 B screenshot | Yes, as `image/webp` |
| Pixels | 1-bit Atkinson at half the display width, lossless WebP | A crisp low-fi look for photos | 8,870 B people | Yes, as `image/webp` |
| Photo | Today's colour WebP | When colour or detail matters | 15,360 B (332×221) | Yes, unchanged |

Line and Pixels need reader code only to colour them from the palette (index 0 takes the darker of ink and ground). Shown as is, in black and white, a 1-bit lossless WebP already works in today's reader.

**Not recommended:** full-resolution 1-bit dithers of photos (Bayer, Floyd–Steinberg, Atkinson, blue noise, 1-bit dots), 4-tone dithers, and continuous duotone. At 720 px each costs 16 to 49 KB for a photo, which is the whole 16,384 B asset limit or more, and a link of 22,000 characters or more.

**No treatment puts an image in the passkey's value.** That value holds about 960 bytes on a security key (`passkey-storage.md`). The smallest useful tone map here is 936 B. The passkey value stays a pointer.

## One photo at 720 px

The people photo (`samples/people.jpg`) at 720 px display width. "File" is the smallest standalone file. "In link" is the cost inside the pack, the link's raw DEFLATE stream; URL characters are about 4/3 of it.

| Treatment | Stored | File (B) | In link (B) | URL characters |
| --- | --- | ---: | ---: | ---: |
| Today, 16 KB target | 332×221 WebP q65 | 15,360 | 15,360 | 20,480 |
| Today, 4 KB target | refused | – | – | – |
| Threshold | 720×480, 1 bit | 11,986 | 13,198 | 17,598 |
| Bayer 4×4 | 720×480, 1 bit | 16,600 | 17,634 | 23,512 |
| Bayer 8×8 | 720×480, 1 bit | 17,380 | 18,418 | 24,558 |
| Floyd–Steinberg | 720×480, 1 bit | 33,840 | 35,768 | 47,691 |
| Atkinson | 720×480, 1 bit | 32,652 | 34,771 | 46,362 |
| Blue noise | 720×480, 1 bit | 31,954 | 31,846 | 42,462 |
| Atkinson, 2× pixels | 360×240, 1 bit | 8,870 | 9,230 | 12,307 |
| Dots, 4.2 px apart | 720×480, 1 bit | 18,968 | 19,655 | 26,207 |
| Dots, 5.7 px apart | 720×480, 1 bit | 16,866 | 17,513 | 23,351 |
| Dots, 8.5 px apart | 720×480, 1 bit | 17,846 | 18,641 | 24,855 |
| Dots, 5.75 px, off the pixel grid | 720×480, 1 bit | 18,014 | 19,136 | 25,515 |
| Atkinson, 4 tones | 720×480, 2 bit | 43,502 | 49,017 | 65,356 |
| Dots 5.7 px, 4 tones | 720×480, 2 bit | 35,284 | 37,135 | 49,514 |
| Duotone, gray WebP q30 | 720×480 | 29,438 | 29,438 | 39,251 |
| Dots from a 96 px tone map | 96×64 WebP q60 | 1,732 | 1,732 | 2,310 |
| Dots from a 128 px tone map | 128×85 WebP q60 | 2,788 | 2,788 | 3,718 |
| Dots from a 192 px tone map | 192×128 WebP q60 | 5,476 | 5,476 | 7,302 |

For scale: a 250-word edition link is 1,880 B (DESIGN.md 21). Carrier limits quoted in `passkey-storage.md`: QR 2,953 B, iMessage 4,000 characters, Android 8,192.

## All samples at 720 px

File bytes / in-link bytes, best form of each. The landscape is an infrared photograph, already monochrome.

| Treatment | people | landscape | street | screenshot | drawing | illustration |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Today, 16 KB target | 15,360 | 13,692 | 13,270 | 15,170 | refused | 5,932 |
| Today, 4 KB target | refused | refused | refused | 3,816 | refused | 3,904 |
| Threshold | 11,986 / 13,198 | 6,562 / 6,981 | 12,640 / 14,427 | 2,740 / 2,918 | 28,578 / 30,639 | 1,074 / 1,299 |
| Bayer 4×4 | 16,600 / 17,634 | 13,992 / 14,487 | 19,054 / 20,254 | 3,338 / 3,522 | 31,062 / 31,209 | 2,138 / 2,402 |
| Bayer 8×8 | 17,380 / 18,418 | 14,940 / 15,427 | 20,114 / 21,338 | 3,406 / 3,597 | 31,106 / 31,548 | 2,434 / 2,647 |
| Floyd–Steinberg | 33,840 / 35,768 | 34,016 / 37,025 | 53,292 / 58,742 | 14,534 / 17,041 | 44,626 / 46,231 | 19,656 / 22,052 |
| Atkinson | 32,652 / 34,771 | 31,694 / 34,513 | 46,524 / 51,098 | 3,114 / 3,296 | 38,988 / 40,126 | 14,454 / 15,941 |
| Blue noise | 31,954 / 31,846 | 28,832 / 29,008 | 40,030 / 41,118 | 4,790 / 4,852 | 42,440 / 42,600 | 7,352 / 7,408 |
| Atkinson, 2× pixels | 8,870 / 9,230 | 8,584 / 9,279 | 12,502 / 13,804 | 986 / 1,040 | 10,428 / 10,642 | 4,196 / 4,406 |
| Dots, 5.7 px apart | 16,866 / 17,513 | 13,916 / 14,433 | 19,620 / 20,484 | 3,522 / 3,705 | 30,602 / 30,713 | 2,424 / 2,605 |
| Atkinson, 4 tones | 43,502 / 49,017 | 42,874 / 48,368 | 67,736 / 75,784 | 17,858 / 19,115 | 73,742 / 78,326 | 27,726 / 29,627 |
| Dots 5.7 px, 4 tones | 35,284 / 37,135 | 29,648 / 30,918 | 43,878 / 45,961 | 6,934 / 7,207 | 65,748 / 68,235 | 3,988 / 4,228 |
| Duotone WebP q30 | 29,438 | 23,596 | 33,414 | 10,708 | 92,434 | 2,702 |
| Dots, 128 px tone map | 2,788 | 2,138 | 2,772 | 1,014 | 3,938 | 678 |

The 480 and 1080 px tables and the other dot spacings are in `results.md`. 1-bit sizes grow with pixel count: 1080 px costs about 2.1 times 720 px.

### Tone maps (any display width)

Grayscale WebP q60. The same bytes draw at 480, 720 or 1080 px, or on paper.

| Width | people | landscape | street | screenshot | drawing | illustration |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 64 px | 936 | 712 | 942 | 356 | 1,100 | 414 |
| 96 px | 1,732 | 1,390 | 1,740 | 644 | 2,368 | 564 |
| 128 px | 2,788 | 2,138 | 2,772 | 1,014 | 3,938 | 678 |
| 192 px | 5,476 | 4,112 | 5,436 | 1,976 | 8,930 | 1,038 |
| 256 px | 8,822 | 6,656 | 8,768 | 3,014 | 16,062 | 1,286 |

WebP q60 beat a PNG with 16 grays in every case: by 28 to 48% for the photos (people at 128 px: 2,788 against 4,253 B) and 9 to 32% for the graphic samples.

## What the numbers say

- **Ordered dither and clustered dots compress about twice as well as error diffusion.** People at 720 px: Bayer 4×4 16,600 B and dots 16,866 B, against Floyd–Steinberg 33,840 B and Atkinson 32,652 B. Blue noise behaves like error diffusion (31,954 B): its 64 px tile repeats too rarely to help. Flat art and screenshots are the exception, because Atkinson drops small errors and leaves flat areas clean (screenshot 3,114 B).
- **A dot screen on the pixel grid compresses 15 to 25% better than one just off it.** With the same cosine dot (`align.ts`, 720 px, unlevelled tone), lossless WebP of the on-grid pitch 4√2 px against pitches 2% either side and at 5.0 and 6.5 px: people 14,834 B against 17,712 to 17,940 B; landscape 12,244 B against 15,834 to 16,002 B; street 18,218 B against 22,244 to 22,742 B. So any stored dot screen must use a pitch built from whole pixels. The dot shape matters too: the cosine dot on the grid (14,834 B) was smaller than the ranked round dot of the same pitch (16,866 B).
- **Today's pipeline buys fidelity with size.** At the 16 KB target it shrinks a photo to about 330 px wide. At a 4 KB target it refuses every photo, and it refuses the Dürer drawing even at 16 KB. A 1-bit threshold of that drawing at 480 px is 13,246 B.
- **Lossless WebP is the best container for 1-bit images.** It was smaller than the best PNG in 233 of 234 bitmaps (up to 31% smaller) and smaller than the best in-pack form in 223 (up to 18% smaller); the other 11 were within 5%. A PNG or WebP gains nothing from the pack's DEFLATE, so its in-link cost is its file size. A lossless WebP in today's AssetRecord is both the simplest and the smallest form.
- **Transforms before the pack's DEFLATE barely help.** Raw bits won in 213 of 234 bitmaps. Run lengths or row XOR won for 11 off-grid dot screens, 7 thresholds, 2 blue noise and 1 Bayer, by 0 to 13%. DEFLATE already finds an on-grid screen's period inside its 32 KB window.
- **Two bits cost twice one bit and look only somewhat better.** Atkinson 4 tones is the most photographic of the stored bitmaps and the most expensive (43,502 B).

## How they look

Judged at 720 px from the renders `build.ts` writes to `out/` (whole images and 1:1 crops), and from screenshots of `page.html`: Chromium at 320, 390, 768 and 1280 px, light and dark, with no sideways overflow and no console errors; Ladybird at 390 and 1280 px. A selection is in `factory/experiments/image-treatments/shots/`. The 480 and 1080 px states were measured but only spot-checked by eye.

- **Good**: threshold on the Dürer drawing (every line kept) and on the screenshot (text readable, 2,740 B); Atkinson on the screenshot, the landscape and the night street (strong and graphic); Floyd–Steinberg on the people photo (full tonal range, faces readable, but 33 KB); Atkinson 4 tones on the landscape (closest to the photo); dots from a tone map on the flat illustration (sun, hills and house read as a printed poster, 678 B) and on the night street; dots in amber on night, where they form a positive image.
- **Acceptable**: dots from a 128 px tone map on the people photo. At 1:1 the dots are coarse and the faces are lost; at phone size (240 CSS px on a 3× screen) it reads as a newspaper halftone. Bayer 8×8 (visible crosshatch, faces readable). Blue noise (grainy). Atkinson at 2× pixels on photos, as a deliberate chunky look.
- **Bad**: dots from a tone map on the line drawing and on the screenshot (lines and text dissolve into dots, so the treatment must be chosen per image); Atkinson at 2× pixels on the screenshot (text unreadable); threshold on the flat illustration (the sun becomes an outline, the sky and two hills merge); any treatment with a weak accent (newsprint with #F2C14E, 1.6:1, nearly disappears).
- **Fidelity**: today's 332 px colour WebP, enlarged to 720, is soft but is the most faithful picture of the photo. The treatments win on bytes and on looking made on purpose, not on fidelity. That is why Photo stays an option.

Dithering works on sRGB-encoded lightness, levelled to the 0.5% and 99.5% percentiles. A first run dithered linear light and the people photo came out far too dark, so it was dropped. Stored bitmaps must be drawn at whole device pixels or scaled nearest-neighbour; smoothing turns them gray, and shrinking them nearest-neighbour turned Bayer 4×4 into a coarse checkerboard in Ladybird on a 1× screen. The page therefore scrolls a too-wide bitmap inside its frame. A tone map has neither problem, because the reader draws the dots at the screen's own resolution.

## Print (A4) and the plotter

The print page composes from the verified edition and warns below 200 ppi (`policy.json` print.imageWarningPpi).

- **Dots**: print draws the same 120 rows across the image as the screen, so preview and paper match (the one-layout rule in `AGENTS.md`). Across a 170 mm column that is a 1.4 mm pitch: bold, like a risograph zine, and sharp at any printer resolution because the dots are drawn, not scaled. The ppi warning does not apply to drawn dots.
- **Line and Pixels**: a 720 px bitmap across 170 mm is 108 ppi, below the 150 ppi severe warning. Printed nearest-neighbour, each pixel is a crisp 0.24 mm square, which is the look. Print must not smooth them, and the warning should say so rather than ask for a larger file.
- **Photo**: today's 332 px image across 170 mm is 50 ppi and prints visibly soft.
- **Plotter**: the plot export samples each cell by area average and dithers it to pen marks (`packages/print/src/plot/dither.ts`). A tone map is the natural input, because it is tone rather than someone else's dither. A stored 1-bit dither is averaged back to tone and dithered again, which loses detail and can beat against the cell pitch. For pens, the 45 degree screen maps to strokes: each dot becomes one to three concentric circles with a 0.3 mm pen, or, with far fewer pen lifts, the screen becomes about 170 parallel 45 degree lines whose width is built from one to three passes. Neither is built, and no plot time was estimated.

## Accessibility

- Alt text is unchanged: the writer's alt text belongs to the image whatever its treatment. A tone map drawn on a canvas needs `role="img"` and the alt text as its accessible name.
- A treatment in the accent needs at least 3:1 between accent and ground (WCAG 1.4.11, non-text contrast); below that the reader draws in ink. The strong accents tried pass (paper #B53F39 4.9:1, night #E0A458 8.4:1, newsprint #1F4E9C 7.8:1). The weak ones fail (paper #E3B58A 1.6:1, night #5A4632 2.0:1, newsprint #F2C14E 1.6:1), and the page shows the result. The accent is derived from the publication id (`packages/content/src/branding.ts`), so weak accents will occur.
- With `prefers-contrast: more`, or the reader's high-contrast setting, draw in ink on ground. Forced colours do not reach a canvas, so the reader should then draw in the forced text colour.
- A halftone hides small detail. A writer who needs detail read (a chart, a screenshot of text) picks Line or Photo. Studio can suggest Line when an image has large flat areas or text-like edges.

## External images

A link would carry a URL and the image's hash instead of the image.

**What the link carries**: the `https` URL, the SHA-256 of the exact bytes, the width and height, the media type, and a 64 px tone map as the placeholder (about 400 to 1,100 B), drawn as dots like the default. All of it is signed with the edition.

**What the reader does**:

1. Draws the placeholder at once. Nothing is fetched by default.
2. Fetches only when the reader asks ("Load image from example.com", naming the host), or when the publication's signed configuration turns automatic loading on. That setting starts off, as RSS does.
3. Fetches with credentials omitted, no referrer, a byte limit (the 20 MB source limit) and a time limit. Only PNG, JPEG and WebP.
4. Computes SHA-256 of the bytes before decoding anything. On a mismatch it keeps the placeholder and says "This image has changed since it was published." The new bytes are never drawn.
5. Decodes in a Worker under the existing pixel limit, then draws the image as is or through the same treatment, from a `blob:` URL.

**What it costs**:

- The image host learns each reader's IP address, the time and the browser, and, when the URL is unique to an edition, which edition they read. A per-reader unique URL works as a tracking pixel. That is why the default is the reader's click, per image.
- The image can disappear or change. The hash catches a change; nothing brings a deleted image back. The placeholder is then all the reader has, and the edition still verifies.
- Hashing needs the bytes, so the host must send CORS headers (`Access-Control-Allow-Origin`). Many hosts do not, and their images can never load. A proxy on manifest.page would fix that and would see every reader's request, so this design has none.
- The Worker's content security policy (`apps/web/src/worker.ts`) has `connect-src 'self'`; it must allow the image hosts, which in practice means `https:`. `img-src` already allows `blob:`. `policy.json` sets `html.remoteMedia: false`, and `AGENTS.md` requires strict inert content. All three change only by an amendment the owner approves, recorded in `factory/amendments.md`.
- Print and the plotter use the placeholder unless the image was loaded and verified in that session, and the print job says which.

**Recommendation**: build dots first. External images are worth adding only for writers who need full-resolution photos and accept the costs above. If the owner wants them, ship them behind the amendment, off by default, loaded per image on the reader's click.

## What this experiment did not do

- Today's pipeline ran through its real size search (`packages/adapters-browser/src/media/search.ts`) with ImageMagick for JPEG and PNG and cwebp 1.6.0 at its defaults for WebP, not a browser canvas. Chromium's canvas also uses libwebp; byte counts will differ slightly. The tone maps used the same cwebp defaults.
- 1080 px exceeds `policy.json` assetMaxEdge (1,024). The 1080 px bitmaps are measured as asked, but today's asset rule would refuse them; today's search caps at 1,024 on its own.
- Samples are public-domain photographs from Wikimedia Commons (Carol M. Highsmith, Albrecht Dürer), a screenshot of this product, and an illustration drawn for the experiment; credits in `samples/sources.json`. No phone photo from a real writer was used.
- No WebKit browser is available, so iOS Safari was not checked. The published artifact itself was not opened; the identical local file was.
- The reader's drawing cost was not profiled on a phone.

## As shipped (2026-11-23)

DESIGN.md section 25 is the design that shipped: the treatment is a member of AssetRecord version 2, and Studio offers every treatment above as a tile with its measured cost. Bytes below are the people photo (`samples/people.jpg`) through the shipped image Worker, measured in headless Chromium and in Playwright's WebKit 26.0 (the encoders Safari uses; not an iPhone). Each image adds its bytes plus about 48 to the entry.

| Treatment | Stored | Chromium (B) | WebKit (B) |
| --- | --- | ---: | ---: |
| Dots (default for photos) | 128 px gray tone map | 3,052 WebP | 3,453 JPEG |
| Dots, smallest step | 96 px tone map | 2,086 WebP | 2,268 JPEG |
| Line | 360 px, 1 bit | 3,623 PNG | 3,712 PNG |
| Pixels (Atkinson at half width) | 360 px, 1 bit | 9,272 PNG | 9,359 PNG |
| Screen, medium | 720 px, 1 bit | 17,351 PNG (over 16 KB, disabled) | 17,862 PNG |
| Bayer 4 | 360 px, 1 bit | 5,315 PNG | 5,353 PNG |
| Bayer 8 | 360 px, 1 bit | 5,508 PNG | 5,530 PNG |
| Diffused (Floyd–Steinberg) | 360 px, 1 bit | 9,389 PNG | 9,458 PNG |
| Atkinson | 360 px, 1 bit | 9,272 PNG | 9,359 PNG |
| Noise | 360 px, 1 bit | 9,706 PNG | 9,556 PNG |
| Duotone | 360 px gray | 10,100 WebP | 9,810 JPEG |
| Photo | size search to 16 KB | 15,104 WebP, 383 px | 14,229 JPEG, 320 px |

- **Bitmaps are PNG at 1 or 2 bits**, written by `packages/adapters-browser/src/media/png.ts`. Chromium's canvas writes lossless WebP at quality 1, and the Worker keeps the smaller of the two; for these bitmaps the PNG was smaller every time (the study's cwebp lossless beat PNG, Chromium's canvas encoder does not). WebKit cannot write WebP from a canvas at all.
- **Tone maps on Safari are gray JPEG** a quality step lower than WebP (0.4 against 0.6): 3,453 against 3,052 bytes. Studio's 8-bit PNG would have been 8,862.
- The 4-tone and 720 px steps of the error-diffusion dithers are over the 16 KB image limit for this photo and show disabled with their size.

### Entries in the passkey's value

`bun factory/protocol-v2/measure-carry.ts --image --one --out DIR` (2026-11-23): 250-word entries, one publication, every entry carried whole with its text and image.

| Entry | Bytes per entry | Whole entries in 128 KB |
| --- | ---: | ---: |
| Text only | 879 | 148 |
| With today's photo (720 × 405 WebP, about 3 KB) | 3,939 | 33 |
| With a dots image (128 px tone map, the same photograph) | 1,341 | 97 |
| With an external image (64 px placeholder, address and hash) | 1,230 | 105 |

The full run (`carry-capacity.md`) was not regenerated: it stops at its 50-publication, 16 KB, 250-word cell ("carried 163 of 164"), a text-only cell this change does not touch.

### AVIF and JPEG XL (owner, 2026-11-23: "what about avif or some other modern format")

`formats.ts` here, ImageMagick 7.1.2 with libheif and libwebp, SSIM at 720 px against the source. Each cell is the best longest edge for that codec at the budget, with the quality that fits.

| Sample, budget | JPEG | WebP | AVIF |
| --- | --- | --- | --- |
| people, 2 KB | 192 px, 0.739 | 192 px, 0.757 | 400 px, 0.754 |
| people, 4 KB | 256 px, 0.780 | 256 px, 0.797 | 640 px, 0.810 |
| people, 8 KB | 400 px, 0.831 | 400 px, 0.842 | 640 px, 0.859 |
| people, 16 KB | 640 px, 0.882 | 640 px, 0.890 | 640 px, 0.906 |
| landscape, 4 KB | 320 px, 0.845 | 320 px, 0.857 | 640 px, 0.871 |
| street, 4 KB | 320 px, 0.840 | 320 px, 0.859 | 640 px, 0.867 |

Full table in `formats.md`. Looked at side by side (people at 4 KB, scaled to 720): JPEG is blocky, WebP smooth and soft, AVIF smooth and visibly sharper. For tone maps (64 to 192 px) WebP is the smallest or within 2% of AVIF for photos, and AVIF is 1.5 times WebP for the flat illustration; container overhead makes AVIF no gain there.

**Decision: not now.** AVIF is better for Photo by 0.01 to 0.03 SSIM, or about 2.5 times the edge at 4 KB, but Photo is no longer the default, and the cost is real. Every current browser decodes AVIF, but none encodes it from a canvas. The encoder (`@jsquash/avif` 2.1.1) is a 3.49 MB wasm (the WebP one is 0.28 MB). Running any wasm needs `'wasm-unsafe-eval'` in Studio's `script-src`, a policy change the reader page would never need. If the owner wants it, the change is: the wasm loads in the image Worker with the first picture, the service worker stores it for offline use, and Studio's policy alone gains `'wasm-unsafe-eval'`. Encode time and peak memory in a Worker were not measured.

**JPEG XL is ruled out:** Firefox release does not decode it by default, and the reader may use only what every current browser decodes without script.
