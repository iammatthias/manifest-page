# @manifest/reader

The public reader. It takes a share link or `.manifest` bytes, runs the full verification with this package's content policy, and renders the edition as ordinary DOM. Nothing from the edition appears until verification succeeds. While it runs, the page shows one word, "Checking".

There is one format (DESIGN 29.10). Every link and file goes to the protocol's `inspectLink` (`src/verify-link.ts`): a `/read#v=2&p=` link or a pack file. An older link (`/read#p=`), a gzip file, and a pack of another format are refused as `UNSUPPORTED_VERSION`, and nothing of them is shown. The check ends in one plain `Opened` shape (`src/opened.ts`), which is all the page, Details, the controls and the print page read. The pack is the same bytes as a file and, Base64url-encoded, as the link's `p`, so Copy link and Download file need no encoder. A link names its own edition and counts the rest. The page shows that one edition and says nothing of the others.

A verified edition is the publication's own page (`factory/reference/flow.md` section 7), drawn with the brand's `publication` part: masthead, number and date, the title as the largest text, the body, one line "Signature valid" with the short fingerprint that opens Details, the page's controls (Copy link, Download file, Print, Display), and one footer line, "Published with manifest.page". The masthead is the publication's name as plain text. An edition's page has no index, search or list of other editions (`factory/amendments.md`, 2026-11-22). `showPublication` draws the other page a publication has: the list of its issues behind a short link (DESIGN 34.20). The host verifies each issue and passes them in. Everything else (opening a link, checking, failures) is in the site's own look.

The library (saving editions in the browser, export and import, reading positions) was cut by the owner (`factory/amendments.md`, 2026-11-22). The only state kept between visits is the Display choice, through the `preferencesStore` the host passes in; `localPreferences(localStorage)` keeps it under the key `manifest.display`.

## Host integration

```ts
import { localPreferences, mountReader } from '@manifest/reader';
import '@manifest/brand/kit.css';
import '@manifest/brand/publication.css';
import '@manifest/reader/reader.css'; // the page layer: layout only

const reader = mountReader(document.getElementById('reader')!, {
  profile: { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' },
  source: location.hash.includes('p=') ? { kind: 'url', url: location.href } : null,
  preferencesStore: localPreferences(localStorage),
  onNavigate: (_edition, link) => link && history.pushState(null, '', link.slice(link.indexOf('#'))),
});
addEventListener('popstate', () => reader.open({ kind: 'url', url: location.href }));
```

- **The fragment.** The host reads `location` and passes it in. This package never reads `location`, writes history, fetches, or logs. Only the part after the first `#` is used, so the reader can run on any host. Edition selection goes back to the host through `onNavigate`, and keeping history in step is the host's job.
- **CSS.** Link `@manifest/brand/kit.css`, `@manifest/brand/publication.css` and `src/reader.css` as first-party stylesheets, with `class="mp-app"` on `<body>`. The brand owns every color, type and part; `reader.css` only places them. Under a dev server, CSS imported from JavaScript is injected as a `<style>` element, which `style-src 'self'` blocks. When testing the CSP, link the stylesheet from HTML, as the harness does.
- **The site header.** The reader draws none. The host shows its own header and footer around the site views and hides them while `data-reader-state` on the root is `verifying` or `verified` (see `apps/web/src/reader/reader-page.css`).
- **Rendering elsewhere.** `@manifest/reader/render` exports `renderInert(nodes, options)`, the one function that turns the compiler's inert tree into DOM. Options: `asset(hash)` returns a Blob URL (other schemes are refused) with optional dimensions; `editions` is `{ kind: 'navigate', isListed, href, open }` for the reader or `{ kind: 'inert' }` for Preview and the card; `links: 'inert'` makes no link navigate or take focus; `onAnchor(id, target)` replaces the default, which focuses the target inside that rendered content.
- **Verification only.** `@manifest/reader/verify` exports `verifySource` without the page layer, for a host that draws the edition itself (the print page).
- **CSP.** The reader works under `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'`. Dynamic styling goes only through CSSOM custom properties (`--pub-scale`, and `--pub-accent` through the brand's `applyPublicationLook`). It sets no style attributes and injects no style elements. Images are `blob:` URLs created from asset bytes after they pass the raster checks, and they are revoked when the view changes or on `destroy()`.
- **Profile.** The verifier profile is injected. Production uses the Studio origin and RP ID.
- **Dates.** Shown in the reader's own time zone and locale; Details holds the exact UTC instant. `dates: { locale, timeZone }` fixes them (the tests use `en-GB` and `UTC`).

## Checks

- `bun test` runs behaviour tests in happy-dom, one `Window` per test, so Bun's native WebCrypto, `Blob` and `DecompressionStream` drive the protocol pipeline.
- `bun run size` measures the minified, gzipped entry against `spec/policy.json` `releaseBudgets`.
- `bun run shots [dir]` builds the harness, serves it with the CSP header, and drives headless Chromium over CDP. It screenshots every view at 1280x900 and 390x800 in light and dark, and fails on any CSP violation, console message or exception. A deliberate violation (`?csp-probe`) has to be detected first. Set `CHROME_PATH` if the Playwright headless shell is somewhere else.
- `bun run journeys` runs, in real Chromium: emulated `prefers-contrast: more` and `forced-colors`, 200% text with dark mode and high contrast at 390 and 320 wide with no page overflow, and the Vite dev page.
- `bun run harness` starts a Vite dev page on port 5180. Use `?fixture=demo|unsafe|tampered|truncated|older|empty`. The demo and unsafe links (`harness/demo.url.txt`, `harness/unsafe.url.txt`) are signed with a software test key by `harness/make-demo.ts`; run it again when the link format changes.
