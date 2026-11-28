# Image treatments and external images

DESIGN.md section 25 (MP2-170 to MP2-175) is the contract; `factory/research/image-treatments.md` holds the study and the bytes as shipped.

## Where it lives

| Place | What it does |
| --- | --- |
| `packages/protocol/src/treatment.ts`, `schema.ts` `asset2` | AssetRecord version 2: `treatment` (dots, dither with method and tones, duotone, photo) and `external`. One parser for Studio, the CLI, core and the reader. PublicationRecord2's optional `externalImages: "open"` (`v2/schema.ts`). Pack members 67 to 73, shapes 20 to 23 (`v2/frame.ts`); pointer content kind 4 (`v2/author.ts`). |
| `packages/content/src/treatments.ts` | The arithmetic, no DOM: lightness and levels, area resize, every dither, the drawing-or-photo guess, the grid-aligned dot screen, `paint` (the one drawing every surface uses), the 3:1 mark colour rule, the positive picture on a dark ground, the plotter's dot lattice. |
| `packages/adapters-browser/src/media/clean.ts` | Every encoder output cut to what the raster check allows (Safari's Exif, MPF, iDOT, pHYs), its size read from its own bytes, before it is checked or offered. |
| `packages/adapters-browser/src/media/treat.ts`, `png.ts` | Studio's encoders in the image Worker: the CHOICES table (one entry per tile, with its size steps), tone maps as WebP (gray JPEG where WebP cannot be written), bitmaps as the smaller of a 1 or 2 bit PNG and lossless WebP, the 64 px placeholder. |
| `packages/reader/src/canvas.ts`, `treated.ts` | The renderer's canvas: drawn at device pixels, a bitmap at whole device pixels per stored pixel, colours from the canvas's computed `color`, `background-color` and `text-decoration-color` (publication.css), drawn again on resize, palette, contrast and colour-scheme changes. |
| `packages/reader/src/external.ts`, `external-view.ts` | The external image: fetch without credentials, referrer or redirects; hash before decoding; a placeholder and one button naming the host; `verifiedExternal` for the page's own print. |
| `packages/editor/src/rich/image-view.ts`, `choices.ts` | The chip under each image ("Dots · 0.8 KB"), the strip of tiles, steps and the entry's numbers; an https image fetched through the host and replaced by its asset. |
| `apps/web/src/studio/images.ts`, `treatments.ts` | Studio's side: every candidate of a picture, the pick, the strip's numbers against the link and passkey limits, the external fetch, the refusal lines with their numbers. |
| `apps/web/src/print/treated.ts`, `packages/print/src/images.ts` `printedSize` | Print draws each treatment at 2,400 px (a bitmap at a whole multiple) and warns on ppi from that size. |
| `packages/print/src/plot/dots.ts` | The plotter draws dots as concentric circles in the darkest pen; other treatments plot as filled runs like any picture. |
| `apps/web/src/worker.ts` | `connect-src 'self' https:` on the reader's `/read` and on the Studio host; every other page keeps `'self'`. |
| `packages/cli/src/images.ts` | `manifest draft image`. |

## Evidence

- Unit: `packages/protocol/test/v2/treatment.test.ts`, `packages/content/test/treatments.test.ts`, `packages/reader/test/treated.test.ts`, `external.test.ts`, `packages/adapters-browser/test/png.test.ts`, `packages/print/test/plot.test.ts` (treated images), `images.test.ts`, `packages/cli/test/images.test.ts`.
- `tests/e2e/treatments.ts` (in the root run): virtual authenticator, headless Chromium, a local https image host with a throwaway certificate.
- `tests/e2e/webkit-images.ts` (not in the root run: it needs ImageMagick and Playwright's WebKit, about a minute): the image pipeline in WebKit 26.0.

## Open

- Nothing writes `externalImages: "open"` yet: the reader honours it (`mount.ts`), but no Studio setting, core operation or CLI flag sets it, so every external image loads on a tap.
- The plotter check in `treatments.ts` counts preview paths; it does not compare with the image switched off.
- Print never uses a verified external image: `/print` is its own page load, so it has no verified bytes and draws the placeholder.
- The external fetch has no byte or pixel bound on decoding beyond the signed `byteLength`, and it accepts any https host, private addresses included.

## Not verified

iOS Safari on a phone (WebKit here is the macOS build), a real plotter, a real image host's CORS behaviour beyond the local server, AVIF encode time and memory (not adopted). The reader's drawing cost on a phone was not profiled.
