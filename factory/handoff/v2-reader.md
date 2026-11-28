# Version 2 links on the reader

A `/read#v=2&p=…` link or a version 2 `.manifest` file opens the same publication page a version 1 link does, after the protocol's `inspectLink` passes in the reader's browser. `/print#v=2&p=…` composes from the same verified edition. There is no build switch: the format is decided from the link or file itself, and version 1 links keep opening unchanged.

## Where the format shows

| Place | What it does |
| --- | --- |
| `packages/reader/src/source.ts` `formatOf` | A fragment starting `v=` goes to version 2 (`v=3` is refused there as UNSUPPORTED_VERSION). A file whose first byte is a pack format (1 or 2) goes to version 2. A gzip member and anything else keep version 1's verifier and its refusals. |
| `packages/reader/src/run.ts` | One run per format: `inspectBundle` (version 1) or `verifyLinkSource` (`verify-link.ts`, version 2). Both end in `Opened` (`opened.ts`), plain structured data that crosses the Worker boundary. |
| `packages/reader/src/source.ts` `editionHref`, `shareLink`, `fileBytes` | Version 1 re-encodes its bundle. Version 2's pack is the file bytes and, Base64url-encoded, the link's `p`, so no encoder is loaded. `received.pack` is null when a file's pack does not fit a link; Copy link then says the edition is too large for a link. |
| `packages/reader/src/entries.ts` `entrySourceOf` | Version 1 keeps `linkEntrySource`, which proves each entry against the snapshot's tree again. Version 2 lists what `inspectLink` already proved (`listedEntrySource`). |
| `packages/reader/src/ops.ts` | `catalog.list` and `reader.select` are version 1 API operations. On a version 2 session they answer UNSUPPORTED_VERSION. |

The page (`page/*`, `mount.ts`), the renderer and the print composer read `Opened` only.

## What a version 2 page shows

- Masthead from the head's PublicationRecord2, "No. N" and the date, the title, the body, "Signature valid" with the short fingerprint. Unchanged from version 1.
- Details: "This edition", then "Publication head" (head hash, its revision, its date, the signed edition count), "Author head" (its hash, revision, date, the author's publication count, records received), then "Key history" as in version 1. The meaning line is version 1's, unchanged. The publication count appears only here.
- No index. The page shows the one entry the link carries and nothing about the publication's other entries (withdrawn 2026-11-22, `factory/amendments.md`). The masthead is plain text.
- `/print`: the print binding's `snapshotHash` carries the author head hash for a version 2 edition (`apps/web/src/print/sources.ts`); `packages/print` names the field after version 1.

## Expiry

An entry with a signed `expiresAt` (MP2-156, DESIGN 24.8) is checked once, where a run starts: `verifySource` reads `Date.now()` there and passes it to the Worker and to `inspectLink`. Nothing is checked again, so a page opened in time stays as it is.

- Past `expiresAt` plus 300 s the page is one line, "This entry expired on <date>.", in the reader's locale. It has no title, text, masthead, index or action (no Copy link, Download file or Print). The same line is announced in the status region; there is no second sentence.
- Before that, the date line gets "Until <date>" on its own line under the number and date.
- The index leaves out `Opened.expired` (the sequences `inspectLink` dropped). They are no row, sit in no "Not here" run and are not in the count (`shownEditions`). They still count in the tree.
- `/print` of an expired link shows the same line and composes no job. A feed (`packages/rss`) has no item for an expired entry, or no feed when the link's own entry has expired.
- Known limit: a page open before expiry still offers Copy link and Download file afterwards. Print re-checks on /print and shows the line.
- `tests/e2e/expiry-reader.ts` drives this in Chromium (clock shifted by an injected `Date.now`; virtual time trips the 10 s verification ceiling). It is not in the root `test:e2e`.

## Content policy

`verify-link.ts` validates each document with `validateInertHtml` and refuses one that links to another edition, the same verdict as core's `inertLinkPolicy` (`packages/core/src/v2/link.ts`). Images: `inspectLink` checks their structure; the reader keeps the checked bytes for `blob:` URLs.

## Bundle cost (gzip, measured)

| | Base 05e491e | This change |
| --- | --- | --- |
| `/read` page scripts (Vite build, entry and static imports) | 127,996 B | 129,001 B |
| Verifier Worker script | 61,782 B | 78,763 B |
| `/print` page scripts | 121,473 B | 121,945 B |
| `bun run size` (the package index, every export) | 79,578 B | 97,549 B of 102,400 |

The page stays near its base size because the verifiers now load on the page thread only when no Worker can start (`state.ts` imports `run.ts` on demand), and `packages/reader/package.json` declares its side effects so the unused re-export drops out. The Worker carries both verifiers. `bun run size` bundles every export of the index, the on-demand ones included, so it overstates the page.

## Tests

- `packages/reader/test/v2.test.ts`: routing, the page, Details, Copy link and Download file round trip, an image drawn from checked bytes, ten tampered parts each refused with its code (key history, author head, its signature, head, publication record, publisher record, edition, document, an image's bytes, inclusion path), every refused vector refused with its code, the failure page with no node of the edition, signed unsafe HTML refused, and a document linking to an edition refused. Software-key fixtures only.
- `packages/reader/test/worker.test.ts`: a version 2 run crosses the Worker boundary as plain data and settles the same as on the page thread.
- `tests/e2e/v2-reader.ts`: runs on the shared Worker in the root `test:e2e` (since task/one-format), publishes three editions with Chromium's virtual authenticator through the bridge, and checks the page, Details, that the masthead is plain text and no other entry is named (edition 2's link and edition 3's), Copy link, the Download file round trip, `/print`, a changed link refused, no console error or CSP violation, and screenshots at 320, 390, 768 and 1280 plus Ladybird at 390 and 1280. Not in the root `test:e2e`, which runs on the default build:

  `CHROME_PATH=… bun tests/e2e/v2-reader.ts` (BASE_PORT 8821, INSPECTOR_PORT 9271, CDP_PORT_OFFSET 821; SKIP_BUILD=1 to reuse a version 2 build).

## Not done

- The remembered head per publication (MP2-088), the session merge across links (MP2-087), BRANCH_CONFLICT and CONTINUITY_UNVERIFIED for version 2: nothing is kept between links.
- The sidecar, publication links and pagination are withdrawn, not just unbuilt: a link that carries a sidecar is refused as malformed.
- A version 2 document that links to another edition is refused until the version 2 rule for such links is written.
