# Copy and interaction audit: Studio, the reader, print and the command line

Phase 1 of the owner's review ("Review every piece of copy, every page, every screen, every interaction. we need to be clear, actionable, and easy to follow."). This file judges every string and interaction on the screens and in the `manifest` command's output. The public pages and docs are another worker's.

## How this was made

- **Rules.** `factory/reference/style.md`, which ranks the brand guide, then the owner's standing rules (far less copy, screens do not explain), then Apple's HIG writing guidance (fetched 2026-11-23 from the page's JSON; the text is kept beside the scripts). The word list in `style.md` replaces the lists in `worker-brief.md` and `flow.md`, which still allow "edition".
- **Inventory.** A script parses every Svelte template, Astro page, TypeScript literal and CSS `content:` string in Studio, the editor, the reader, print, the service worker notices, the bridge and the command line. It found 2,242 candidate strings, 2,080 distinct. 1,014 are copy a person can read: 705 keep, 21 cut, 272 reword and 16 are flow problems. 534 are engine messages, judged per pass-through site (F1). 532 are not copy (selectors, operation names, developer errors).
- **Walk.** Scripted walks drove the owner's preview at 390 and 1280 (768 where a finding needed it) and saved a screenshot and a dump of the visible text, labels and top-bar controls for each state: 102 states of the gate, home and account screens, 115 of the writing page, images, starting a publication and publishing, 129 rows for the reader and 102 for print. The dumps were compared with the inventory. That found 3 extractor gaps, now closed: `{@render}` arguments, `data-tip`, and CSS `content:` inside components. 563 of the 1,014 copy strings were seen on screen in the walk; the other 451 are states the walk did not reach (most refusals, the command line, print engine messages) and were judged from the source. 309 on-screen items matched no inventory string: they are the test content typed in, dates, sizes, fingerprints, lines composed from a label and a value, the public footer links, and the engine text of finding F1.
- **Evidence class.** Every passkey step is Chromium's virtual authenticator with the synthetic large blob, in headless Chromium. Reader refusals come from software-key protocol vectors. None of it is a real passkey, a real provider, Safari or a phone.
- **Builds walked.** Gate and home: d3c53f5 to 99489ba. Writing and publish: 6b11985 and c1f0a84. Reader and print: 092ce69 (one check on a18ba8e). The strings were extracted again at c1bf201, after the delete and rename work landed, with no difference.
- **Files.** Scripts, the inventory (`inventory-all.tsv`), the verdict data (`verdicts.py`), the classified list (`classified.tsv`) and the walk dumps (`runtime/`) are in `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/copy/screens/`. Screenshots are in `shots/studio-a`, `shots/studio-b`, `shots/reader`, `shots/print` and `shots/forms` there, named `<order>-<state>-<width>.png`. `bun extract.ts > inventory-all.tsv && python3 build.py` rebuilds the tables below.

## Phase 2: what was applied

The tables further down are the phase 1 record: each string as it was, and the text it was given. This section says what was built from them. Evidence class as in phase 1: Chromium's virtual authenticator with the synthetic large blob, and Playwright WebKit where a page needs no passkey. No real passkey, Safari or phone.

| Work | Commits | Result |
| --- | --- | --- |
| Command line words | b95d197 | "entry", "No. 3", "signing key"; no head, revision, proof or closing in lines a person reads. `--json`, command names and flags unchanged |
| Print words and flows (F1, F30 to F33) | 0e6f6b4, 0792fbf | Status shown in the summary line; Plot to Booklet no longer a dead end; "settings file" everywhere; the colophon reads "No. 1", "Fingerprint …", "Entry …" |
| Reader words (F26, F28, F29) | 3e89e99 (swept into another worker's commit by the shared index) | Refusals have a title and an action line; details and Display relabelled; an incomplete `#v=2` link is refused in words |
| Writing page and compiler (F1, F19 to F21, F24, F25) | 911dac4, a40d013, dee1d36 | Engine text gone; a draft too long to save says so; the conversion question opens at once; a refused image's reason shows in the tool pill, never in the text |
| Publish and images (F1, F13 to F17, F22, F23) | 3aa4ce3, e4013b0, 69285ca | One way out of "Published"; focus returns after a cancelled prompt; "Downloaded"; blockers name their line; the Soft tile selects itself |
| Studio dialogs (F1, F2, F8 to F10, F12) | 1f26098, e17a43c | One wording for a cancelled prompt; passkeys tell apart with no ids; no prompt count; an unfinished "Save to new passkey" is offered again |
| Gate, first run, home, removal (findings 1 to 3; F3, F5 to F7, F18) | 6713d0f, 9f1c44b, 8d09d48, e899b79, cb92410 | "Name your publication" after a new passkey, 2 prompts to a first entry; no one-passkey warning; one removal flow |
| Shared form styles (finding 9) | 955edc4, 737c2ce, 0771d8d, ae9bf26, 9e81879, a43df1a | One stylesheet in `@manifest/brand`; 44 px, 16 px, a drawn chevron inset as far as the text; errors under the field with focus returned |
| Shared shell, reader menu, print panel, favicon and head tags (findings 4, 6, 7, 10, 11) | dfc64fa, 0d77c1a, b7c7251, ca24f48, e4c0de7, 119e4a0, badcb05, fb4fda8 | One header and footer on every page of both origins, edges equal to the pixel at 390, 768, 1280 and 1920; one "More" menu on an entry; Options no longer covers Export and Print; icons, manifest and tags served and tested |
| Delete account (owner: "users need a way to delete their passkey from withing the app (delete account)") | 49042cd, caf0aa1, 785effe, 416c7e2 | A red menu item under "Remove from this browser"; one confirm dialog; 0 passkey prompts; `signalUnknownCredential` for each passkey of the publisher this browser knows, then the same local removal; the gate says the device was asked, never that the passkey is gone |
| Last residues and journey fixes | c304f31, 1ea04b7, 69b1c1e, 290baf9, 0792fbf, bccdd32 | Download names, "The entry does not fit", two print status lines; `flow.md` as built; a 44 px minimum for icon-only header controls; journeys that follow the new markup |
| Found on the way | 8996273, 971bc09 | The editor no longer freezes when its analysis Worker cannot start; the dev server's Workers load again, so drafts open in Writing there |

Not applied, with the reason:

- `packages/print/src/compose.ts`, "An acknowledgment no longer matches any warning and has no effect.": kept. It is never shown (severity info) and a test asserts its code.
- Renaming the command line's `edition delete`, `--edition` and `publisher create`: a breaking change. Recommended as aliases (`issue delete`, `--issue`) with the old names kept for one release.
- F4 (a Cancel while a passkey prompt waits), F11 (one "Save and sign" in settings) and the paste field on `/read` (F26): larger changes, not built.
- The larger halves of F5 (one "Save" for every write to the passkey) and F23 (the treatment strip's size footer behind Details): not built.
- Home still lists an "Untitled" draft when a person leaves an untouched first draft with Home. The first visit no longer shows one.
- A passkey prompt before "Delete account": not built. With 0 prompts, anyone at an unlocked Studio can delete the account in two taps; put to the coordinator as a question.
- Finding 5 (the accent): nothing shipped here, by the coordinator's decision. The theme build gives the entry's number the accent.

Departures from this file's phase 1 proposals:

- Removal is named "Remove from this browser", not "Sign out": Lock is what signs out. Its one line now reads "Drafts and publications in this browser are deleted." (6a148be, by the release review): the line proposed in finding 3, "publications stay on your passkey", claimed something this browser cannot know.
- The entry page carries the shared site header, with the menu in its right slot, outside the publication's sheet. The earlier design direction allowed manifest.page on an entry page only as a footer line; the owner's later instruction put the entry page on the shared shell. An amendment row records it.
- The segmented control (Sheet, Pages, Plot) became three separate 44 px boxes instead of one joined track.

Final check (2026-11-23):

- `bun run check` exits 0, every package's unit suite passes with 0 failures and `bun run coverage` exits 0, on the working tree at 416c7e2 (12 suites, 4,246 tests).
- Journeys, after the last change to any screen (Delete account): the list in `package.json` holds 33. 22 pass on one build, the working tree at 851a535: worker-gate, public, service-worker-headers, sizes, studio-enroll, journey, signin, one-value, prompt-timing, refusals, bridge-publish, draft-delete, edition, print, plot, custody, images, v2-reader, expiry-reader, expiry, gate-quiet and home. 9 more pass on the working tree at 02529c9: delete-account, webkit-home, treatments, settings-screens, trust-S1, trust-S2, trust-S3-swap, trust-S3-tab and trust-S4. `look.ts` last had a valid pass at 64f01af. Two of another worker's journeys do not pass: `layouts.ts` stops on an error in the journey itself ("commit is not a function") and `webkit-layouts.ts` never ran without the preview rebuilding under it. The preview on port 8787 is built from the working tree as it stands when HEAD changes, so each pass is evidence for that working tree, and no single revision ran the whole list; that belongs to the coordinator's checkpoint.
- Journeys the lanes edited that are not in the list: `hands-on.ts`, `words.ts`, `large-photo.ts`, `hosts.ts` (against the preview's two hostnames) and `print-shapes.ts` pass. `print-shapes.ts` first failed in WebKit with "Importing a module script failed": the journey left the reader the instant it verified, which cancelled the image drawing modules still loading (6 of 6 runs; 0 of 6 when it waits). The journey now waits. `offline.ts` and `update.ts` build their own copies of the app and were not run.
- The preview was down from 13:48 to 14:04: a unit test (`tests/unit/deploy-config.test.ts`) redirects the checkout's Worker configuration to a temp build while it runs, and a preview restart inside that window starts on a folder that then vanishes. Journeys run in that window failed for that reason and were rerun.
- Looked at, in Chromium at 320, 390, 768 and 1280 (`shots/final`, 44 screenshots at 1b0834e, no page wider than its viewport, no console error or CSP violation): the gate, the writing page, the publish dialog, the published step, home, the menu, the removal dialog, an entry, print, and print with Options open. The reader's menu opened at 390 and 1280 sits under its button, holds Copy link, Download file, Print and Display, takes focus on its first item, and Escape returns focus to the button. The Delete account menu item, dialog and gate line at the same four widths are in `shots/after/delete`.
- Playwright WebKit at 390 and 1280: the public pages, `/read`, an entry and print, and Studio's form controls as DOM snapshots under the production CSS. Studio cannot run there: it has no virtual passkey. The dialogs (Passkeys, settings, Open a link, Preview, the image chooser, Display, Steps) were last looked at before the shared shell landed.

Found in the final passes and reported, not fixed here: a browser that fails the whole passkey request over the size of the write (Chromium with a small authenticator such as a security key) refuses the first tap of "Sign and publish" once with "The passkey could not store this. Back up, then try again."; the next tap publishes, the entry is not on the passkey, and nothing on screen says so. A large passkey, or one that declines a write quietly, never shows it. The code is in files a security worker holds.

A sweep of every screen-facing string for the style file's never list leaves three kinds of hit: "account" in Delete account (the owner's word; `style.md` needs a row for it), "publisher" in the reader's check line and its details (allowed there), and "ceremony" in a bridge review line another worker added (`BridgeReview.svelte`, `write.ts`), reported.

Not verified: a real passkey or passkey provider, including whether any provider deletes a passkey on `signalUnknownCredential`; Safari and any phone (whether 16 px fields stop the zoom, the numeric keypads, the drawn select chevron, the tab icon); the favicon in a real browser tab; dark mode and forced colours for the new form rules. The colophon's new words were confirmed in the built print code and read small in a screenshot. Work on passkeys, deletion of local data, the head tags of `/read` and `/print`, and the dev configuration still needs the independent review `AGENTS.md` requires.


## Phase 3: Publisher, publication, issue (2026-11-26)

The owner's ruling of 2026-11-25, "I think its Publisher > Publication > Issue", renamed the words on every screen, in the reader, print, the command line's output and the docs: an entry is an issue, and the account is a publisher. "Account" stays only in **Switch account** and **Delete account**. `style.md` holds the word list. The tables below record each string as it was worded when phases 1 and 2 ran, so they still say "entry"; the "Kept" lines give today's words. Operation names, `--json` fields, command names, flags, error codes, CSS classes and `data-part` names keep the protocol's words.

## Owner findings

Numbered as the coordinator sent them. Finding 8 ("we also need more theme variation") went to the theme study.

### 1. First run goes straight to a blank draft

"when a passkey gets created, we should walk a user through creating their first publication before they straight to the draft editor."

- **Now.** "Create a passkey" lands on `/write` with the caret in Title 69 ms after the tap (`shots/studio-b/01-writing-empty-*`). The publication is named only at the first Publish, in a two-step dialog. The first visit to home lists an "Untitled" draft nobody made (`shots/studio-a/30-home-empty-after-first-passkey-*`).
- **Proposed.** After the passkey is created, one screen: the title "Name your publication", one field with the example "Field Notes" as its placeholder, and "Continue". The look takes the default and is changed in the publication's settings. Then the editor opens on the first draft, already in that publication. Signing in with a passkey that holds publications goes to home as now. Signing in with one that holds nothing gets the same naming screen.
- **Prompts.** Unchanged at 2 to a first published entry: 1 to create the passkey, 1 for "Sign and publish". Naming makes no prompt (measured with `countPrompts`).
- **Follows from it.** The publish dialog never opens the naming step for a first entry. "New publication" on home keeps its name and look steps.

### 2. "Only one passkey. Add another" shown as a warning

"not clear why there is a warning here"

- **Now.** It is the first item of the account menu, `data-tone="warning"` with a warning triangle (icon rgb(156,116,12)). It turns on the gold dot on the account button and the label "Publisher, needs action" (`shots/studio-a/110b-account-menu-only-one-passkey-*`). A second default warning, "This browser may delete drafts." with "Back up", keeps the dot on from the first visit.
- **Proposed.** Remove the item, its triangle and its part in the dot. In the Passkeys dialog, under a list of one, show the plain hint "Add a second passkey as a spare." beside "Add a passkey". The dot shows only when something has failed or will fail without action: the passkey cannot store the publications, or storage is nearly full. "This browser may delete drafts." becomes a plain menu line with "Back up", no triangle and no dot.

### 3. "The 'remove everything' flow is weird"

Walked in `shots/studio-a/111` to `115`.

What is weird:

1. Two doors with different names open the same dialog: "Remove everything from this browser" in the account menu and "Use a different passkey" on the locked gate.
2. The dialog lists "Deleted" and "Kept", with a line no one can check: "This browser's link to your publisher".
3. It says the passkey is kept, then lands on a gate whose primary button is "Create a passkey". That would make a second, unrelated passkey. Nothing says the removal happened.
4. "Use a passkey you already have" then brings every publication back, because the passkey holds them. The drafts are gone for good. The dialog counted both under "Deleted" as if they were alike.
5. It never checks whether the passkey holds everything. With "Save" waiting on home, removing loses entries.
6. Left behind: sessionStorage `manifest.studio.passkey-value` and `-shown`, the offline cache and the service worker. The device holds 1 passkey before and 1 after.
7. With Studio open in another tab, all four controls are disabled, Cancel included.

Proposed: one flow with one name. Lock keeps everything here. "Remove from this browser" deletes it here. ("Sign out" was considered and dropped: Lock is what signs out, and the label for a deletion has to read as one.)

1. Account menu: "Remove from this browser" (red). The locked gate's quiet button has the same label.
2. Dialog "Remove Studio from this browser?" with one line: "Drafts here are deleted, and publications stay on your passkey." When the passkey does not hold everything, the line is "Your passkey does not hold everything here. Save or back up first."
3. Buttons: "Back up" (quiet), "Cancel", "Remove" (red). Cancel always works.
4. Afterwards the gate says "Removed." in its status line and offers "Sign in" first and "Create a passkey" second for that page load.
5. Removing also clears the two sessionStorage keys.

### 4. No way from the locked or new gate to the reader's home

- **Cause.** `apps/web/src/studio/Gate.svelte:179` calls `createLockup(document, { surface: 'Studio', size: 24 })` with no `href`, so the lockup is a `<p>`. The gate has no `a[href]` at all. Home's lockup (`Home.svelte:405`) is the same.
- **Proposed.** The shared shell (finding 10) makes the lockup a link to the reader origin's home on every Studio page.

### 5. "accent color seems to have disapeared?"

- **Measured.** The accent is applied wherever the code ever applied it. Paper #8C3B2E, Night #E0A458, Newsprint #1F5FA8, all with `data-accent="text"`. On the reader it colours body links and their underline, the 3 px quote bar, the rule (`hr`), the dot in the masthead mark, the tint of treated images and the selection. Studio's Preview, publish card and home strip show the same. The editor shows none, by design.
- **The one-passkey switch did not drop it.** e3b54a3 changes no line that names the accent except deleted test fixtures. 8aef528 (2026-11-22) removed the publication index and the masthead button, but no rule that used `--pub-accent`.
- **Where it does vanish.**
  1. An entry with no link, quote, rule or image shows the accent only in the 27 px mark dot. The title, dateline, masthead name and closing rule (grey, rgb(157,151,137)) never take it. Most test entries are like this.
  2. The reader's Display choice persists in `localStorage` (`manifest.display`). "Dark" on a light publication, or "Light" on Night, swaps the palette, and `packages/reader/src/preferences.ts:73-74` then sets the accent to decorative. Links turn ink and treated images turn grey, on every publication opened afterwards in that browser (`shots/reader/10-accent-paper-dark-*`).
- **Cause (confirmed by the coordinator with the owner's entry).** The first: the entry was plain text, so the accent showed only as the mark's dot.
- **Fix.** None here. The theme build gives the entry's number the accent in every layout. Recommendation for the second: keep the Display choice per browser as it is, and when the theme build adds readable shades for the other scheme, let links keep a shade of the accent there.

### 6 and 10. Controls jump around the top bar; headers and footers differ

"we still have different headers and footers across all these pages, we need to be consistent"

Where each control sits now (x, y, width by height, from the walk dumps):

| Page | Left | Right | Rule | Footer |
| --- | --- | --- | --- | --- |
| Reader home, refusals, expired (390) | lockup 167 by 36 at 20,20 | Docs at 279,16; Studio at 326,16 | yes | 4 links |
| Same (1280) | lockup 171 by 36 at 300,28 in a 720 column | Docs at 881,24; Studio at 936,24 | yes | 4 links |
| Reader entry | no header; a 27 px mark and the name | nothing; the pill is at the bottom | no | "Published with manifest.page" |
| Print (390 / 1280) | Back at 12,12 / 9,9 | Export, Print at the viewport edge | no | none |
| Studio gate | lockup 24 px, "STUDIO" at 768 and up | nothing | no | none |
| Studio home | lockup 24 px in the content column (x 300 at 1280) | New draft and the account button pinned to the viewport edge (x 1107 at 1280) | no | none |
| Writing page (390 / 1280) | Home 44 by 44 at 12 / 9 | mode at 182 / 1069, Publish at 305 / 1192 | no | none |
| Preview | "Back to writing" | Publish | no | none |

Proposed: one shell in `@manifest/brand`, used by every page on both origins.

| Slot | Rule |
| --- | --- |
| Container | One width and one side padding for the header and footer on every page. A reading column may be narrower inside it |
| Left | The lockup, one size, always a link to the reader's home. On Studio it carries the "Studio" label |
| Right | One slot aligned to the container's edge. Public pages: Docs, Studio. Reader entry: one menu button (finding 7). Print: Export, Print. Studio gate: Docs. Studio home: New draft, account. Writing page: mode, Publish |
| Back | A page with a way back (print, the writing page, Preview) puts it first in the left slot |
| Header | One height and one rule under it on every page |
| Footer | The same four links on every page except three: the writing page and Preview, where the canvas runs to the edge, and print, where the stage does. An entry page keeps "Published with manifest.page" as its one line |

Before and after screenshots at 390, 768, 1280 and 1920, with the header and footer edges compared, belong to phase 2.

### 7. The reader's controls belong in one menu, top right

- **Now.** At 390 a fixed pill (306 by 44 at 42,788) floats over the text with Copy link, Download file and More (Print, Display). At 768 and up the pill is static at the very bottom of the entry with all four. A verified entry has no header at all.
- **Proposed.** The entry page gets the shared shell's header: the publication's mark and name at the left, one menu button at the right ("More", 44 by 44) holding Copy link, Download file, Print and Display. The menu is `@manifest/brand`'s `menu` (arrow keys, Escape, focus back to the button). The pill and its second "More" go. Free width beside the name at 390 is 202 to 225 px, and 34 px for a long name, which already wraps.

### 9. "also seeing sloppy form handling"

Every input, select, textarea, checkbox, radio, switch, range and file picker in Studio, the reader and print was measured at 390 and 1280 in headless Chromium and in Playwright's macOS WebKit (not Safari on a phone; Studio screens in WebKit are DOM snapshots under the production CSS). Data from preview commits 092ce69 to c1f0a84, before the copy lanes. Screenshots are in `shots/forms/`, data in `runtime/forms.jsonl`.

What is shared today: every boxed field and both selects use `.mp-input`, and radio cards use `.mp-choice`, from `packages/brand/src/kit.css`. Styled apart: the reader's `.mr-choice` and `.mr-range-input`, the borderless title, Markdown and image-description fields, and print's switch and segmented control. `.mp-check` has no users. No rule exists for `select`, file inputs, number spinners, or disabled and readonly fields.

| # | Defect | Numbers | Where |
| --- | --- | --- | --- |
| 1 | The select's chevron sits against the border | Text starts 17 px inside the border; the native chevron ends 3 px from it. WebKit draws a 23 px select with its own double chevron | Expires (publish, settings), Publish to |
| 2 | Heights differ | 44 px inputs, a 62.8 px description, 23 px selects in WebKit, a 38 px segmented control (the only control under 44 at 390) | every screen |
| 3 | Radii differ | 0, 6, 9, 12 and pill; focus offset 1 on the segmented control and 2 elsewhere | every screen |
| 4 | Text under 16 px in a field, which makes iOS zoom | Open a link 14.4 px and the image description 15 px (editable); the manual link 14.4 px and the reader's copy field 15 px (readonly). `.mp-mono` shrinks them | Open a link, images, publish, reader |
| 5 | Disabled looks enabled | A disabled select only greys its text | publish while signing |
| 6 | The image description does not read as a field | No border, a red placeholder, no focus ring | images |
| 7 | Bad numbers are accepted silently | 999, -5, empty and letters stay in the box and are ignored; Booklet pages keeps 7 or 99 and uses the old value | print Options, Steps |
| 8 | Validation is tied to the field in two places only | Tied, at the field, focus returned: the link popover and the start name. Not tied, far from the field, focus on a button or `body`: settings name (the message is 796 px below at 390), Open a link, restore, the print settings file | settings, Open a link, home, print |
| 9 | Labels are tied five ways | wrapping `label`, `label[for]`, `aria-label`, `aria-labelledby`, a legend. Expires is tied twice | every screen |
| 10 | Keyboard hints are uneven | Open a link has `type=url` but no `autocapitalize` or `spellcheck`; the link popover has both; names lack `autocapitalize`; Booklet pages (an integer) asks for a decimal keypad; no field has `enterkeyhint` except title and start name | every screen |
| 11 | Option wording | "Expires: Forever" (now "Never", with "After 1 day" and so on) | publish, settings |

Phase 2 makes one set of form styles in `@manifest/brand`, in a new file, and moves every control onto it:

- Kinds: text input (url, number, the mono variant), textarea, select, the boxless fields (title, Markdown, image description), radio, radio card, segmented control, checkbox, switch, range, file picker (a hidden input and a visible button), label, hint, error line.
- States: empty, filled, focus (one ring everywhere, and a deliberate no-box variant for the writing page), disabled, readonly, invalid.
- Rules: a 44 px target everywhere; one radius; 16 px text in every field a person can type in; `appearance: none` on selects with a drawn chevron inset as far as the text is; the label above its control and tied one way; an error line under the field, tied with `aria-describedby` and `aria-invalid`, with focus returned to the field; numbers out of range show a line or clamp.


### 11. No favicon; head tags

"looks like we're missing a favicon as well, we should make sure we have meta tags properly defined"

Built with the shared shell, since it lives in the same head and layout files. Phase 2 first reports why no icon shows today, then makes one head component for every page on both origins: icons drawn from the brand mark (SVG for light and dark, a 32 px fallback, a 180 px touch icon, a web manifest with 192 and 512 icons), a title, description, canonical link, `theme-color` and `color-scheme` per page, Open Graph and Twitter tags with one share image on public pages, and `noindex` on Studio, `/read` and `/print`.

One hard rule: an entry lives only in the URL fragment, which the server never sees. `/read` and `/print` carry generic tags only. Nothing derived from the fragment goes into a tag, and nothing may send the fragment anywhere.

## The four flow problems named in the brief

| Problem | Verdict | Evidence | Recommendation |
| --- | --- | --- | --- |
| No retry at the fourth prompt when adding a passkey | Confirmed in part | Inside the open dialog the same "Save to new passkey" button stays after a cancel. After the dialog is closed the new passkey is listed as added, the button reads "Add a passkey", and pressing it fails with "This device already holds a passkey…" (`shots/studio-a/88` to `90`). Nothing can finish the save | Contained: keep the unfinished step for the session, so reopening the dialog shows "Save to new passkey" again |
| Print Options covers Export and Print at 768 | Confirmed, at 768 and 1280 | The panel is a modal at x 416 (768) and x 928 (1280), 352 wide, full height. `elementFromPoint` at the centre of Export and of Print is the panel. It also hides Steps. At 390 the sheet hides the "Laying out" line and its Cancel | Contained: start the panel under the header and make it non-modal at 768 and up, so Export and Print stay usable while options change |
| The entry menu may sit left of its button at 768 and 1280 | Dismissed | The menu's right edge equals the button's at 390 (370), 768 (724) and 1280 (980), 8 px under it | None |
| "Sign and publish" disabled for about a second with nothing shown | Dismissed as stated | The button reads "Getting ready" while disabled. Unthrottled it lasts 26 to 33 ms for small entries and 170 to 539 ms with 47 to 118 KB to write. It reached 2.1 s only at 6 times CPU throttle with 107 KB | None. A phone is slower than this machine, so the label stays |

## Other flow findings

Judged against HIG: one obvious primary action, one way to do a thing, immediate feedback, destructive actions distinct and confirmed, waits shown, errors that say what to do, touch targets, focus order. "Contained" fixes are applied in phase 2. "Larger" ones carry a recommendation.

| # | Screen | Finding | Evidence | Fix |
| --- | --- | --- | --- | --- |
| F1 | Every screen | Raw engine text reaches the screen through `error.message`: "(signature-invalid)" at the gate, "expected text of 0-1048576 characters" in the save note, "URL must be printable ASCII without spaces" in Open a link, "pack frame: unsupported simple value or float" and "the recipe is not canonical-subset JSON" on print, and a "(decode · image/heic · 0.0 MB · WebP yes)" suffix on image refusals | `author.ts:65`, `backup.ts:92`, `publish.ts:117`, `Workspace.svelte:115`, `PreviewView.svelte:101`, `print/mount.ts:73`, `print/page.ts:255`, `treatments.ts:162`, `AdoptDialog.svelte` | Contained: each site shows its own line (in the tables below) and keeps the code for Details or the console |
| F2 | Passkey prompts | Five wordings for one event: "Nothing was saved", "Studio is still locked", "Nothing was signed", "Nothing was deleted", and a bare "cancelled." | walk | Contained: "Cancelled." plus what did not happen |
| F3 | Gate, recovery | "Confirm" and "Confirm again" show with no word on what is confirmed. Pressing Cancel there shows a red error for the person's own choice | `shots/studio-a/16` to `19` | Contained: one line above the button, "This passkey has no publications stored. Confirm to continue.", and Cancel shows no error |
| F4 | Gate, waiting | While a prompt waits every button is disabled, including "Restore a backup", with no Cancel | `shots/studio-a/02`, `05`, `08` | Larger: a Cancel needs an abortable request. Recommended |
| F5 | Home | "Sign", "Sign again", "Save" and "Refresh" are four verbs that each open a passkey prompt. Sign, Save and Lock give no line on success | walk | Larger: one "Save" for every write to the passkey. Contained: a status line after each ("Saved", "Signed") |
| F6 | Home | After the first link is adopted "Open a link" disappears, so a second link cannot be opened | walk | Larger: keep "Open a link" in the account menu |
| F7 | Home, 390 | The "Needs its newest link" chip is cut with an ellipsis and its "Open a link" button leaves the row | `shots/studio-a/67` (a scripted state) | Contained: the chip wraps under the title |
| F8 | Passkeys | Two passkeys can both read "manifest.page · date". Both rows say "Remove"; the id is only in the aria-label | `shots/studio-a/89b` | Contained: "This browser" stays on its row and the other reads "Passkey 2" |
| F9 | Passkeys, add | After the first tap with no device answering, the button turns grey with no "Waiting" line and the close button is disabled. Enabling the device did not release it | `shots/studio-a/81b` | Contained: the gate's "Waiting for your passkey" line |
| F10 | Passkeys, add | The dialog counts "1 of 4" to "4 of 4" and explains each prompt in a sentence | walk | Contained: cut the count and the sentences. The button names the step |
| F11 | Settings | Save on a published publication swaps the dialog to a second step with only the new title and "Sign". Delete carries a passkey icon but the confirm says only "2 entries" | `shots/studio-a/45`, `48` | Larger: one button, "Save and sign". Left as the delete and rename worker built it |
| F12 | Dialogs | Delete-publication and remove-passkey confirms lose focus to `body`. After a draft is deleted focus is `body` | walk | Contained: focus Cancel on open and the next row after a delete |
| F13 | Publish | Three ways out of "Published", two destinations: Done goes home; Escape and the close button stay on the published draft with Publish still shown | `shots/studio-b/81` to `83` | Contained: all three go home |
| F14 | Publish | After a cancelled prompt focus falls to `body` and Escape does nothing. While waiting, Escape, the close button and "Not yet" are all dead | `shots/studio-b/75`, `76` | Contained: return focus to "Sign and publish" |
| F15 | Publish | "Download file" gives no feedback and a stale "Link copied." stays | `shots/studio-b/80` | Contained: "Downloaded" replaces it |
| F16 | Publish | The writing page says "Too large for a link. It will be a file." while the dialog for the same draft says "This link will be too long for some apps." | `shots/studio-b/98`, `99` | Contained: one source for both lines |
| F17 | Publish | "Show in text" appears twice in the blocker list with no line number, beside "Back to writing" | `shots/studio-b/94` | Contained: each blocker names its line |
| F18 | Start | Two publications can take the same name. "Publish to" then lists two identical options | `shots/studio-b/102`, `105` | Contained: refuse a name already used, at the field: "You already have a publication with this name." |
| F19 | Writing | Over 1,048,576 characters the note says "Not saved. expected text of 0-1048576 characters" with a "Try again" that cannot work. Home and Publish do nothing | `shots/studio-b/96` | Contained: "This draft is too long to save. Shorten it." and no "Try again" |
| F20 | Writing | Choosing Writing with unsupported Markdown opens nothing. A corner note with "Show" opens the dialog | `shots/studio-b/17a` | Contained: open the dialog at once |
| F21 | Writing | "Keep mine" and a recovered save are silent for sighted people | `shots/studio-b/32`, `36` | Contained: the notice clears and a brief "Saved" shows |
| F22 | Images | The Atkinson tile cannot be chosen: it selects Pixels and has the same asset | `shots/studio-b/43-treatment-atkinson-did-not-apply` | A defect in the treatment code, not copy. Reported |
| F23 | Images | Tiles say "Long link", "File only", "Over 16 KB", with a footer "Entry 24 KB · Link 33,065 of 8,192 · File 24 KB of 2048 KB · Passkey 5 entries". At 1280 the footer slides under the tool pill | `shots/studio-b/42`, `43` | Larger: the footer moves behind Details at publish. Contained: the overlap |
| F24 | Images | A Markdown file imported with a remote image writes "This site does not allow it. Download the image and add the file." into the draft's text | `shots/studio-b/16` | A defect. Contained: the line belongs in the notice |
| F25 | Images | Adding a picture in Markdown mode shows no pending state | `shots/studio-b/59` | Contained: the "Making the image smaller" line |
| F26 | Reader | `/read` with nothing is one "Open a file" button with no way to paste a link. `/read#v=2` with no payload lands there silently | `shots/reader/01-empty-*` | Larger: `flow.md` screen 8 asks for a paste field. Contained: an incomplete link gets the "incomplete" line |
| F27 | Reader | The long-link warning shows after a successful copy, and again when copying was blocked and nothing was copied | `shots/reader/11c` | Contained: only after a copy |
| F28 | Reader | "Save as file" on refusal pages and "Download file" on entries are two names for one action | walk | Contained: one name |
| F29 | Reader | The external image "Load" control is 28 px high | `shots/reader/17a` | Contained: 44 px |
| F30 | Print | Print pressed, Export, a loaded settings file and "Print anyway" change nothing visible. The status is for screen readers only | `shots/print/11`, `12b`, `15d` | Contained: the summary line shows the status |
| F31 | Print | From Plot, choosing Booklet leaves "Preparing the plot" forever with Print enabled | `shots/print/15g` | A defect. Contained: switch the view to Sheet when the format cannot be plotted |
| F32 | Print | The same file is "settings file" in the menu and "recipe" in errors. The A3 refusal names a paper the page never offers | `shots/print/14a`, `14d` | Contained: in the tables |
| F33 | Print | "Image 2 prints at 147 ppi." in the page and "147 ppi. Prints blurred." in Options. "Print anyway" is a text link that turns into "Undo", and Print is disabled with no reason given | `shots/print/06` | Contained: one line for both |
| F34 | Dev server | On port 4321 a new draft opens in Markdown with "Writing cannot show some of this Markdown." while the built preview does not | reported by another worker, not reproduced here | To investigate in phase 2 |

Touch targets under 44 by 44 at 390: none in Studio's controls or on print. On the reader: Docs 35 by 44, the lockup 36 high, the footer links 18 to 20 high, the external image control 28 high.

## Not reached

- Gate: "This backup has no publisher…" and "The passkey refused the size…".
- Home: "This link is older…" and "This link is from another publisher" (see F6); the mid-state and the failure of the removal. "Needs its newest link" and "Sign again" were reached only by writing the session note as `tests/e2e/settings-screens.ts` does.
- Images: "Moving images cannot be added.", "This browser cannot open this image…", "This image has too much detail…", "This browser could not make the image smaller.", "This file could not be read.".
- Reader: INVALID_ASSET, "could not be shown", "No editions yet", "Not in this link.", the too-large-for-a-link status, drag and drop.
- This build has no service worker update notice, no "More from" list, no external-link confirmation and no paper choice.
- Safari, WebKit on a device, a real passkey provider and a phone: nothing.

## Strings by screen

Each table lists the strings that change. The strings that stay are listed under it. "Asserted in" names the test files that hold the string. Gate and home were read at c1bf201. Engine text that only reaches a screen through F1's pass-through sites is counted apart and has no rows.

### Gate

20 strings: 9 keep, 1 cut, 8 reword, 2 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Confirm again | `Gate.svelte:110` | flow |  | two confirms with nothing said about what is confirmed | signin.ts |
| The passkey request was cancelled. Studio is still locked. | `Gate.svelte:165` | reword | Cancelled. | the screen shows it is locked | journey.ts |
| That passkey is not this publisher’s. Studio is still locked. | `Gate.svelte:166` | reword | That passkey is for a different Studio. Use another. | engine word (publisher); says what to do |  |
| This backup has no publisher. Create a passkey to start one. | `Gate.svelte:174` | reword | This backup has only drafts. Create a passkey first. | engine word |  |
| Publisher | `Gate.svelte:190` | cut |  | label over a fingerprint; the mark is enough | cli.test.ts, journey.ts (spec: protocol.schema.json) |
| Unlock with your passkey | `Gate.svelte:193` | reword | Unlock | button: 1 to 3 words | journey.ts, studio.ts |
| Use a passkey you already have | `Gate.svelte:204` | reword | Sign in | house word for this; 6 words | custody.ts, journey.ts, signin.ts |
| Use a different passkey | `Gate.svelte:212` | flow | Remove from this browser | opens the removal dialog; label hides that (owner finding 3) | journey.ts |
| This browser's storage is not available. Check that this site may store data, then try again. | `gate.ts:284` | reword | This browser blocks storage for this site. Allow it, then try again. | shorter |  |
| This browser could not save the publisher. Check that this site may store data, then try again. | `gate.ts:294` | reword | Not saved. Allow this site to store data, then try again. | engine word |  |
| This browser could not save the publisher’s passkeys. Try again. | `gate.ts:297` | reword | Not saved. Try again. | engine word |  |

Kept: “Waiting for your passkey.” · “Saving.” · “Restored.” · “Confirm” · “Studio” · “Cancel” · “Create a passkey” · “Restore a backup” · “This browser already has a different passkey for publishing. Nothing was saved.”

### Passkey prompts and errors

9 strings: 0 keep, 0 cut, 9 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| The passkey request was cancelled. Nothing was saved. | `passkey.ts:241` | reword | Cancelled. Nothing was saved. | shorter |  |
| The passkey request was cancelled. Nothing was signed. | `passkey.ts:242` | reword | Cancelled. Nothing was signed. | shorter |  |
| The passkey request was cancelled. Nothing was deleted. | `passkey.ts:243` | reword | Cancelled. Nothing was deleted. | shorter |  |
| This changed. Try again. | `passkey.ts:245` | reword | Changed in another tab. Try again. | "This" names nothing |  |
| The passkey refused the size. Try again. | `passkey.ts:247` | reword | The passkey could not store this. Back up, then try again. | engine word; says what to do |  |
| This passkey was added to a publisher. Restore a backup in this browser to use it. | `passkey.ts:258` | reword | This passkey was added on another device. Restore a backup here to use it. | engine word |  |
| This passkey was made before signing in was possible, so Studio cannot use it here. Nothing was saved. | `passkey.ts:259` | reword | This passkey cannot sign in here. Restore a backup. | history lesson; says what to do |  |
| Your passkey provider did not return what Studio needs to sign in. Nothing was saved. | `passkey.ts:261` | reword | This passkey cannot sign in here. Try another device, or restore a backup. | says what to do |  |
| ${signIn ? 'The passkey' : 'The new passkey'} did not pass a check (${error.message}). Nothing was saved. | `passkey.ts:263` | reword | The passkey could not be verified. Try again. | code as the message |  |

### Home

66 strings: 46 keep, 2 cut, 14 reword, 4 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Until | `EditionRow.svelte:89` | reword | Expires | one name: the field is "Expires" |  |
| Write a new edition from this | `EditionRow.svelte:111` | reword | Write a new entry from this | engine word |  |
| Passkey ${fingerprint(decodeBase64Url(key.keyId)).split(' ').slice(0, 3).join(' ')} | `Home.svelte:157` | flow |  | a fingerprint as a passkey name; show the device name or "Passkey 1" | bridge-publish.ts, bridge.test.ts, credentials.test.ts, custody.ts … (spec: ARCHITECTURE.md, IOS-QUICKSTART.md, PRD.md, PRODUCT.md …) |
| Studio could not read this browser's drafts. ${errorMessage(error)} | `Home.svelte:164` | reword | Drafts could not be read. Reload Studio. | raw engine text appended |  |
| The file could not be made. ${errorMessage(error)} | `Home.svelte:291` | reword | The file could not be made. Try again. | raw engine text appended |  |
| The passkey did not pass a check (${error.message}). | `Home.svelte:299` | reword | The passkey could not be verified. Try again. | code as the message |  |
| Editions published from another browser after this link are not included. | `Home.svelte:390` | reword | Entries published elsewhere after this link are missing. | engine word |  |
| Publisher, needs action | `Home.svelte:434` | reword | Menu, needs action | engine word |  |
| Publisher | `Home.svelte:434` | reword | Menu | engine word; in Studio the person is "you" (the visible head line is cut) | cli.test.ts, journey.ts (spec: protocol.schema.json) |
| Identity | `Home.svelte:442` | cut |  | engine word; the passkey names follow under "Passkeys" |  |
| Add another | `Home.svelte:447` | cut |  | owner finding 2: no warning on home |  |
| Refresh | `Home.svelte:457` | flow | Check passkey | opens a passkey prompt without saying so |  |
| Remove everything from this browser | `Home.svelte:464` | flow | Remove from this browser | owner finding 3 | forget.test.ts, journey.ts |
| Editions signed here do not verify on manifest.page. | `Home.svelte:465` | reword | Entries signed here do not verify on manifest.page. | engine word |  |
| None | `Home.svelte:500` | reword | No drafts | an empty state names what is empty |  |
| No editions yet | `Home.svelte:540` | reword | No entries | engine word; no promises |  |
| Sign again | `notices.ts:19` | flow |  | Sign, Sign again and Save are three verbs for one prompt | one-value.ts, settings-screens.ts |
| Needs its newest link | `notices.ts:21` | reword | Open its newest link | verb; says what to do |  |
| This passkey cannot carry your publications. Keep a backup. | `notices.ts:22` | reword | This passkey cannot store publications. Keep a backup. | plain verb |  |
| Edition ${from} is now ${to} | `notices.ts:25` | reword | No. ${from} is now No. ${to} | engine word | cli.test.ts, corpus.test.ts, custody.ts, edition.ts … (spec: API.md, DATA.md, IOS-QUICKSTART.md, OVERVIEW.md …) |

Kept: “Untitled” · “More for ${title}” · “More” · “Delete” · “Delete “” · “Cancel” · “Untitled” · “No. ${edition.number}” · “No.” · “Just published” · “Copy link to ${label}” · “Copy link” · “More for ${label}” · “More” · “Open” · “Download file” · “Delete” · “Delete “” · “Cancel” · “Too long for a link. Download it as a file.” · “Link copied.” · “Copying was blocked. Use Open, then copy the address.” · “Restored.” · “Nothing new.” · “Studio” · “New draft” · “Back up” · “Passkeys” · “Restore” · “Lock” · “Docs” · “Open a link” · “Drafts” · “mp-pub-${publicationId}” · “Settings for ${title}” · “Settings” · “· in links already shared” · “New publication” · “Opening…” · “Updated from another browser” · “Open one of your links, or restore a backup.” · “Sign” · “Save” · “This browser cannot save to your passkey. Keep a backup.” · “Today, ${time.format(date)}” · “No. ${groups.join(', ')}”

### Open a link

10 strings: 8 keep, 0 cut, 2 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This link cannot bring a publication here. Ask the publisher for a new link. | `AdoptDialog.svelte:34` | reword | This link cannot be continued here. Ask for the newest link. | engine word (publisher) |  |
| This link is from another publisher. | `AdoptDialog.svelte:38` | reword | This link was signed with another passkey. | engine word |  |

Kept: “This link is older than the publication in this browser.” · “Close” · “Open a link” · “Link” · “Choose a file” · “Cancel” · “Opening” · “Open”

### Publication settings

31 strings: 23 keep, 0 cut, 8 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| The passkey did not pass a check (${error.message}). | `SettingsDialog.svelte:91` | reword | The passkey could not be verified. Try again. | code as the message |  |
| Give your publication a name. | `SettingsDialog.svelte:118` | reword | Enter a name. | shorter |  |
| Applies to new editions. | `SettingsDialog.svelte:250` | reword | Applies to new entries. | engine word |  |
| 1 day | `expiry.ts:10` | reword | After 1 day | reads with its label, "Expires" | expiry.ts |
| 1 week | `expiry.ts:10` | reword | After 1 week | reads with its label | expiry.ts |
| 1 month | `expiry.ts:10` | reword | After 1 month | reads with its label |  |
| 1 year | `expiry.ts:10` | reword | After 1 year | reads with its label |  |
| Forever | `expiry.ts:13` | reword | Never | owner finding 9: reads with its label | expiry.ts |

Kept: “Expires” · “Palette” · “Typeface” · “Layout” · “1 issue” · “${count} issues” · “Close” · “Delete “” · “Cancel” · “Delete” · “Publication” · “Name” · “Description” · “Delete publication” · “Save” · “Paper” · “Night” · “Newsprint” · “Serif” · “Sans” · “Mono” · “Column” · “Folio”

### Passkeys

49 strings: 24 keep, 5 cut, 19 reword, 1 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Save to new passkey | `PasskeysDialog.svelte:36` | flow |  | known flow problem 1: no retry when this prompt is cancelled | custody.ts, refusals.ts |
| of | `PasskeysDialog.svelte:147` | cut |  | house rule: a screen does not count prompts |  |
| The passkey request was cancelled. | `credentials.ts:52` | reword | Cancelled. | shorter | journey.ts, sw-policy.test.ts |
| Only one passkey. | `credentials.ts:69` | reword | Add a second passkey as a spare. | owner finding 2: a hint in the Passkeys dialog, not a warning on home | custody.ts, home.ts |
| Editions you already published stay valid. | `credentials.ts:70` | reword | Published entries stay valid. | engine word |  |
| Make the new passkey. | `credentials.ts:72` | cut |  | repeats the button |  |
| Confirm the new passkey. | `credentials.ts:73` | cut |  | repeats the button |  |
| Approve with passkey ${shortId}. | `credentials.ts:74` | cut |  | repeats the button; a short id is not a name |  |
| Save your publications to the new passkey. | `credentials.ts:75` | cut |  | repeats the button |  |
| Passkey added. Your publications were not saved to it. | `credentials.ts:79` | reword | Passkey added. Save to store your publications on it. | says what to do |  |
| This project has no publisher yet. | `credentials.ts:258` | reword | Create a passkey first. | engine word |  |
| This device already holds a passkey for this publisher. Make the new passkey on another device or a security key. Nothing changed. | `credentials.ts:273` | reword | This device already has your passkey. Add the new one on another device or a security key. | engine word |  |
| The passkey was not made, so nothing changed. Try again. | `credentials.ts:274` | reword | No passkey was made. Try again. | shorter |  |
| The new passkey was made but not added yet. Try again to finish with the same passkey. | `credentials.ts:276` | reword | Not finished. Try again with the same passkey. | shorter |  |
| The passkey from the last attempt did not confirm, so Studio set it aside. Try again to make a new one. You can delete the unused passkey in your devi | `credentials.ts:278` | reword | That passkey did not confirm. Try again, then delete the unused one in your device’s passkey settings. | shorter |  |
| That passkey is already one of this publisher's. | `credentials.ts:280` | reword | That passkey is already added. | engine word |  |
| This publisher has 8 passkeys, the most it can have. Remove one first. | `credentials.ts:282` | reword | You have 8 passkeys, the most allowed. Remove one first. | engine word |  |
| This publisher has changed its passkeys 32 times, the most its history can hold. It can keep publishing with its current passkeys. | `credentials.ts:284` | reword | Passkeys cannot change again. You can still publish. | engine word; number not needed |  |
| This is the publisher's only passkey. Add another before removing it. | `credentials.ts:286` | reword | This is your only passkey. Add another first. | engine word |  |
| The new passkey was made but not approved yet. Try again to finish with the same passkey. | `credentials.ts:290` | reword | Not finished. Try again with the same passkey. | shorter |  |
| The passkey did not confirm, so nothing was removed. Try again. | `credentials.ts:292` | reword | Not confirmed. Nothing was removed. Try again. | shorter |  |
| The new passkey failed a check, so nothing was added. | `credentials.ts:294` | reword | The new passkey could not be verified. Nothing was added. | plain verb |  |
| This browser is out of storage space for Studio. Free some space and try again. | `credentials.ts:301` | reword | This browser is out of space. Free some, then try again. | shorter |  |
| This browser's storage is not available right now. Try again in a moment. | `credentials.ts:303` | reword | Storage is not available. Try again. | no promises ("right now", "in a moment") |  |
| The passkey change did not happen (${error.code}). | `credentials.ts:305` | reword | Passkeys were not changed. Try again. | code as the message |  |

Kept: “Create passkey” · “Confirm” · “Approve” · “Saving” · “Close” · “Remove passkey” · “Cancel” · “Remove” · “Passkeys” · “· ${PASSKEY_COPY.usedLast}” · “Remove passkey ${key.shortId}” · “Try again” · “Add a passkey” · “Saving.” · “Passkey added.” · “Passkey ${shortId} removed.” · “This browser” · “Added ${date}” · “That passkey was already removed.” · “The passkeys changed in another tab. Reload to see them.” · “This browser cannot use passkeys here.” · “That passkey is not on this device. Use the device that holds it.” · “manifest.page · ${minute.format(at)}${place !== null && place > 1 ? ' · passkey ${place}' ” · “· passkey ${place}”

### Remove everything

17 strings: 8 keep, 2 cut, 7 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Remove everything from this browser? | `RemoveDialog.svelte:49` | reword | Remove Studio from this browser? | owner finding 3 |  |
| Deleted | `RemoveDialog.svelte:51` | cut |  | owner finding 3: one line replaces the two lists |  |
| Publications and editions stored here | `RemoveDialog.svelte:58` | reword | Publications and entries | engine word |  |
| This browser's link to your publisher | `RemoveDialog.svelte:60` | cut |  | engine word; says nothing a person can check | journey.ts |
| Your passkey, in your device's password manager | `RemoveDialog.svelte:64` | reword | Your passkey | shorter | journey.ts |
| Links you have shared | `RemoveDialog.svelte:65` | reword | Shared links | shorter | journey.ts |
| Waiting for Studio in another tab to close. | `RemoveDialog.svelte:75` | reword | Close Studio in other tabs to continue. | says what to do |  |
| Remove everything | `RemoveDialog.svelte:83` | reword | Remove | owner finding 3 |  |
| The browser refused to delete the database. | `forget.ts:55` | reword | This browser did not remove the data. Close other Studio tabs. | engine word (database); says what to do |  |

Kept: “Close” · “Drafts” · “Kept” · “Back up first” · “Nothing was removed.” · “Reload Studio to try again.” · “Cancel” · “Removing”

### Back up and restore

31 strings: 15 keep, 0 cut, 16 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This backup is for another publisher. Nothing was changed. | `RestoreDialog.svelte:39` | reword | This backup was made with another passkey. Nothing was changed. | engine word |  |
| This is a reader collection, not a Studio backup. Nothing was changed. | `backup.ts:71` | reword | This is not a Studio backup. Nothing was changed. | the library was cut |  |
| This is not the file that was checked. Choose the file again. | `backup.ts:73` | reword | The file changed. Choose it again. | shorter |  |
| This file was changed after it was made, so Studio will not restore it. Nothing was changed. | `backup.ts:80` | reword | This backup is damaged. Nothing was changed. | shorter |  |
| Part of the project is missing from this file, so Studio will not restore it. Nothing was changed. | `backup.ts:82` | reword | This backup is incomplete. Nothing was changed. | engine word (project) |  |
| This file holds content Studio will not show. Nothing was changed. | `backup.ts:84` | reword | This backup has content Studio does not allow. Nothing was changed. | present tense |  |
| A newer version of Studio made this file. Reload Studio and try again. Nothing was changed. | `backup.ts:88` | reword | A newer Studio made this backup. Reload Studio, then try again. | three sentences |  |
| The project changed in another tab after the file was checked. Choose the file again. | `backup.ts:90` | reword | Studio changed in another tab. Choose the file again. | engine word (project) |  |
| ${error.message} Nothing was changed. | `backup.ts:92` | reword | This backup could not be restored. Nothing was changed. | raw engine text |  |
| This browser is out of storage space for Studio. Free some space and try again. Nothing was changed. | `backup.ts:94` | reword | This browser is out of space. Free some, then try again. | shorter |  |
| This browser's storage is not available right now. Try again in a moment. Nothing was changed. | `backup.ts:96` | reword | Storage is not available. Nothing was changed. | no promises |  |
| Studio could not restore this file (${error.code}). Nothing was changed. | `backup.ts:98` | reword | This backup could not be restored. Nothing was changed. | code as the message |  |
| This project is larger than one backup file can hold, so no file was made. | `backup.ts:133` | reword | Too much for one backup file. No file was made. | engine word (project) |  |
| This browser's storage is not available right now. Try again in a moment. | `backup.ts:134` | reword | Storage is not available. Try again. | no promises |  |
| Studio could not make the backup file (${error.code}). | `backup.ts:135` | reword | The backup could not be made. Try again. | code as the message |  |
| This backup is for another publisher. Nothing was changed. | `backup.ts:183` | reword | This backup was made with another passkey. Nothing was changed. | engine word |  |

Kept: “Close” · “Restore this backup?” · “Cancel” · “Restoring” · “Restore” · “Saved ${filename}.” · “Adds these to this browser.” · “Adds what is missing here and keeps the rest.” · “Restored.” · “Share or publish to “${title}” first, then back up.” · “This file is not a Studio backup, or it is damaged. Nothing was changed.” · “This file is larger than a backup can be. Nothing was changed.” · “The passkeys changed both here and in this backup. Nothing was changed.” · “A publication has different settings here. Nothing was changed.” · “This file is larger than a backup can be (${BACKUP_LIMITS.compressedBytes / MIB} MB). Noth”

### Start a publication

13 strings: 5 keep, 2 cut, 6 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Give your publication a name. | `StartPublication.svelte:73` | reword | Enter a name. | shorter |  |
| The publication was not saved. ${errorMessage(error)} | `StartPublication.svelte:96` | reword | Not saved. Try again. | raw engine text appended |  |
| Saving your publication. | `StartPublication.svelte:100` | reword | Saving | shorter |  |
| Not now | `StartPublication.svelte:105` | reword | Cancel | one word for leaving a dialog | journey.ts |
| Step 1 of 2 | `StartPublication.svelte:111` | cut |  | two steps need no counter |  |
| What is your publication called? | `StartPublication.svelte:112` | reword | Name your publication | a title, not a question | journey.ts |
| Step 2 of 2 | `StartPublication.svelte:134` | cut |  | two steps need no counter |  |
| This browser could not save the publisher. Check that this site may store data, then try again. | `start.ts:110` | reword | Not saved. Allow this site to store data, then try again. | engine word |  |

Kept: “Continue” · “Choose a look” · “Back” · “Try again” · “Studio is busy in another tab. Try again.”

### Publish

73 strings: 45 keep, 2 cut, 26 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Until | `EditionCard.svelte:63` | reword | Expires | one name |  |
| The passkey did not pass a check (${error.message}). Nothing was published. | `PublishDialog.svelte:202` | reword | The passkey could not be verified. Nothing was published. | code as the message |  |
| This browser did not allow copying. Copy the selected link below. | `PublishDialog.svelte:281` | reword | Copying was blocked. Copy the selected link. | no direction words |  |
| The file could not be made. ${errorMessage(error)} | `PublishDialog.svelte:299` | reword | The file could not be made. Try again. | raw engine text appended |  |
| Show in text | `PublishDialog.svelte:304` | reword | Go to the text | one pattern with "Go to the title" |  |
| Published. | `PublishDialog.svelte:346` | reword | Published | a title takes no full stop |  |
| This edition is too long for a link. Send the file instead. | `PublishDialog.svelte:352` | reword | This entry is too long for a link. Send the file. | engine word |  |
| This cannot be published yet. | `PublishDialog.svelte:393` | reword | Fix these first | no promises; says what to do |  |
| Confirm with your passkey when your device asks. | `PublishDialog.svelte:410` | cut |  | explains the prompt; the button already says "Waiting for your passkey" |  |
| This link will be too long for some apps. It will still work as a file. | `PublishDialog.svelte:416` | reword | Too long for some apps. Send the file instead. | no "will" |  |
| Publisher | `PublishDialog.svelte:428` | reword | Fingerprint | engine word; MP-PUB-005 fixes the fact, not the label | cli.test.ts, journey.ts (spec: protocol.schema.json) |
| Edition | `PublishDialog.svelte:432` | reword | Entry | engine word |  (spec: protocol.schema.json) |
| Draft revision | `PublishDialog.svelte:434` | cut |  | engine word; spec lists it for review, so needs an amendment row | journey.ts |
| This is the first edition. | `PublishDialog.svelte:437` | reword | First entry | engine word |  |
| Not yet | `PublishDialog.svelte:466` | reword | Cancel | one word for leaving a dialog |  |
| Checking the signature | `publish.ts:40` | reword | Checking | shorter |  |
| Cannot publish yet | `publish.ts:83` | reword | Cannot publish | no promises |  |
| The passkey request was cancelled. Nothing was published. | `publish.ts:95` | reword | Cancelled. Nothing was published. | shorter |  |
| The edition is signed, but this browser could not save it. Nothing is published yet. Try again to save it without signing again. | `publish.ts:106` | reword | Signed, but not saved in this browser. Try again to finish without signing again. | engine word; three sentences |  |
| The draft or publication changed. Nothing was published. Check it again. | `publish.ts:110` | reword | The draft changed. Try again. | says what to do |  |
| The draft changed in another tab. Nothing was published. Check the latest version. | `publish.ts:112` | reword | The draft changed in another tab. Try again. | says what to do |  |
| Publishing failed: ${error.message}. Nothing was published. | `publish.ts:117` | reword | Not published. Try again. | raw engine text |  |
| This draft cannot be published yet. | `publish.ts:132` | reword | Fix these first | no promises |  |
| Add a title before publishing. | `publish.ts:140` | reword | Add a title. | shorter |  |
| There is no text to publish yet. | `publish.ts:141` | reword | Add some text. | says what to do |  |
| ${slug \|\| 'edition'}.manifest | `publish.ts:176` | reword | ${slug \|\| 'entry'}.manifest | engine word in the default file name |  |
| Too long for some apps. It will still work as a file. | `size.ts:22` | reword | Too long for some apps. The file always works. | no "will" |  |
| Too large for a link. It will be a file. | `size.ts:24` | reword | Too long for a link. Publishes as a file. | no "will"; one word, "long" |  |

Kept: “No.” · “Untitled” · “Link copied.” · “Go to the title” · “Go to the image” · “Close” · “This link is too long for some apps. Send the file instead.” · “Link” · “Open” · “Download file” · “Copy link” · “Done” · “Publish” · “Publish to” · “It cannot be changed after it is signed.” · “Details” · “Publication” · “Follows” · “No. ${previous.sequence}, ${previous.title}” · “No. ${previous.sequence}” · “In this link” · “(new)” · “(not in this link)” · “Source” · “Markdown included” · “Not included” · “Shared as” · “File” · “Link length” · “of” · “characters. Some apps cut links over” · “File size” · “compressed,” · “before” · “Back to writing” · “Try again” · “Getting ready” · “Sign and publish” · “Describe each image.” · “Getting ready” · “Waiting for your passkey” · “Saving” · “Not published” · “Published” · “Ready to publish”

### Images

51 strings: 42 keep, 0 cut, 8 reword, 1 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This edition already has three images. | `images.ts:59` | reword | An entry holds 3 images. Remove one first. | engine word; numerals; says what to do |  |
| This file could not be read. | `images.ts:61` | reword | This file could not be read. Choose another. | says what to do | images.test.ts |
| Moving images cannot be added. | `images.ts:68` | reword | Animated images cannot be added. Use JPEG, PNG or WebP. | says what to do |  |
| This image file is damaged. | `images.ts:70` | reword | This image is damaged. Choose another. | says what to do |  |
| This browser could not make the image smaller. | `images.ts:73` | reword | This image could not be made smaller. Choose a smaller one. | says what to do |  |
| Bayer 4 | `treatments.ts:15` | reword | Grid, fine | a method name; the others are plain words |  |
| Bayer 8 | `treatments.ts:16` | reword | Grid, coarse | a method name |  |
| Atkinson | `treatments.ts:18` | reword | Soft | a method name |  |
| (${[stage, header?.type ?? (file.type \|\| 'unknown type'), size, megabytes(file.size), 'WebP ${canWriteWebp() ? 'yes' : 'no'}', detail].filter(Boolean) | `treatments.ts:162` | flow |  | a diagnostic string (stage, type, size, WebP yes/no) after the refusal line; belongs behind Details |  |

Kept: “This browser cannot open HEIC. Choose a JPEG.” · “SVG cannot be added. Use JPEG, PNG or WebP.” · “GIF cannot be added. Use JPEG, PNG or WebP.” · “This file cannot be added. Use JPEG, PNG or WebP.” · “This browser cannot open this image. Choose a JPEG.” · “This image has too much detail to fit. Crop it and try again.” · “Dots” · “Line” · “Pixels” · “Screen” · “Diffused” · “Noise” · “Duotone” · “Photo” · “Fine” · “Medium” · “Coarse” · “4 tones” · “Over ${kb(LIMITS.assetBytes)}” · “File only” · “Long link” · “Issue” · “Link” · “File” · “Passkey” · “${thousands(Math.floor(bounds.passkeyBytes / issue))} issues” · “Use an https address.” · “This site does not allow it. Download the image and add the file.” · “This address redirects. Use the address it leads to.” · “The site answered ${status}.” · “This image is over 20 MB.” · “This address is not a JPEG, PNG or WebP image.” · “The site did not answer in time.” · “Treatment” · “Describe this image” · “Image” · “Replace” · “Remove” · “Making the image smaller” · “Fetching” · “Image not on this device${alt() ? ': ${alt()}' : ''}” · “Remote image, not loaded${alt() ? ': ${alt()}' : ''}”

### Studio shell

33 strings: 13 keep, 1 cut, 19 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Studio could not open home. ${errorMessage(error)} | `Studio.svelte:74` | reword | Home could not open. Reload Studio. | raw engine text appended |  |
| Could not make a new draft. ${errorMessage(error)} | `Studio.svelte:136` | reword | The draft was not made. Try again. | raw engine text appended |  |
| Studio could not read this draft's publication. ${errorMessage(error)} | `Studio.svelte:158` | reword | This draft could not be opened. Reload Studio. | raw engine text appended |  |
| Studio could not open publishing. ${errorMessage(error)} | `Studio.svelte:200` | reword | Publish could not open. Try again. | raw engine text appended |  |
| Studio could not open settings. ${errorMessage(error)} | `Studio.svelte:212` | reword | Settings could not open. Try again. | raw engine text appended |  |
| Studio could not start publishing. ${errorMessage(error)} | `Studio.svelte:236` | reword | Publish could not open. Try again. | raw engine text appended |  |
| Studio could not start a publication. ${errorMessage(error)} | `Studio.svelte:257` | reword | The publication was not made. Try again. | raw engine text appended |  |
| ${made.title} is ready. | `Studio.svelte:266` | cut |  | the next screen shows it |  |
| Write a zine in this browser and publish each edition as a signed link. There is no account. | `StudioPage.astro:24` | reword | Write in this browser and publish each entry as a signed link. No account. | engine word |  |
| Open the link to the newest edition to continue this publication here. | `author.ts:51` | reword | Open this publication’s newest link to continue it here. | engine word |  |
| This browser is out of storage space for Studio. Free some space and try again. | `author.ts:57` | reword | This browser is out of space. Free some, then try again. | shorter |  |
| This browser's storage is not available right now. Try again in a moment. | `author.ts:59` | reword | Storage is not available. Try again. | no promises |  |
| This changed in another tab. Reload to see the latest version. | `author.ts:61` | reword | Changed in another tab. Reload. | shorter |  |
| The preview stopped after 10 seconds. Your draft is unchanged. Remove some deeply nested formatting and try again. | `preview.ts:9` | reword | Preview took too long. Remove some nested formatting, then try again. | three sentences |  |
| The preview could not start in this browser. Your draft is unchanged. | `preview.ts:11` | reword | Preview could not start. Reload Studio. | says what to do |  |
| Studio cannot use this browser's storage, so it cannot keep your drafts. Allow this site to store data, then reload. | `write.ts:38` | reword | Studio cannot store drafts in this browser. Allow this site to store data, then reload. | shorter |  |
| Studio could not open your drafts. ${errorMessage(error)} | `write.ts:105` | reword | Drafts could not be opened. Reload Studio. | raw engine text appended |  |
| The passkey request did not finish. This device is offline, and some passkey providers need a connection. Nothing was published, and your draft is unc | `offline.ts:15` | reword | Offline. Nothing was published. Try again when you are online. | four sentences |  |
| You are offline. Writing, preview and export still work. Publishing needs your passkey, which may need a connection. | `offline.ts:23` | reword | Offline. You can still write. Publishing may need a connection. | shorter |  |
| You are offline. Links to editions still open. | `offline.ts:24` | reword | Offline. Links still open. | engine word |  |

Kept: “Saved.” · “Deleted.” · “Test build” · “Studio · manifest.page” · “Studio needs JavaScript.” · “The title is too long. Keep it under 160 characters.” · “This browser keeps drafts until its site data is cleared.” · “This browser may delete drafts.” · “Storage is nearly full. New saves may fail.” · “Storage is running low: ${megabytes(pressure.usage)} of ${megabytes(pressure.quota)} used.” · “Studio is locked. Sign in on this page first.” · “Sign in to Studio, then try again.” · “Sign ${operation} with your passkey?”

### Preview, conversion and conflict

42 strings: 29 keep, 2 cut, 11 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Your text is still here, and the other version is not overwritten. Choose which to keep. | `ConflictDialog.svelte:26` | reword | Both versions are kept. Choose one. | shorter |  |
| Load the other version | `ConflictDialog.svelte:29` | reword | Use the other version | plain verb, parallel with "Keep mine" |  |
| Writing cannot show some of this Markdown | `ConversionDialog.svelte:44` | reword | Some Markdown shows as text | title up to 5 words |  |
| Writing shows these as plain text. The Markdown does not change until you edit in Writing. | `ConversionDialog.svelte:46` | reword | Writing shows these as plain text. | second sentence explains |  |
| Preview failed: | `PreviewView.svelte:101` | reword | Preview failed. Try again. | raw engine text |  |
| . Your draft is unchanged. | `PreviewView.svelte:101` | cut |  | part of the line above |  |
| This draft cannot be shown yet. | `PreviewView.svelte:104` | reword | Fix these first | no promises; one line |  |
| Fix these before publishing. | `PreviewView.svelte:104` | cut |  | merged into the line above |  |
| Show in text | `PreviewView.svelte:111` | reword | Go to the text | one pattern |  |
| Write mode could not read this draft. Edit it in Markdown source. | `analysis.ts:114` | reword | Writing could not read this draft. Use Markdown. | the modes are "Writing" and "Markdown" |  |
| This draft took too long to read. Edit it in Markdown source. | `analysis.ts:114` | reword | This draft took too long to read. Use Markdown. | mode name |  |
| Raw HTML is not supported. An edition with raw HTML cannot be published. | `unsupported.ts:28` | reword | Raw HTML is not supported. Remove it to publish. | engine word |  |
| This draft is too complex to show in Write mode. Edit it in Markdown source. | `unsupported.ts:37` | reword | Too complex for Writing. Use Markdown. | mode name; same line as the dialog |  |

Kept: “This draft changed in another tab” · “Keep mine” · “Save mine as a new draft” · “Too complex for Writing. Use Markdown.” · “Line” · “Show” · “Keep as text” · “Use Writing anyway” · “Stay in Markdown” · “Line ${diagnostic.range.start.line}:” · “Preview” · “Back to writing” · “Publish” · “Notes on this preview” · “Default look” · “Keep as text” · “Import image” · “No.” · “Untitled” · “Pasted.” · “Removed ${removed.length > 1 ? '${removed.slice(0, -1).join(', ')} and ${removed.at(-1)}' ” · “Tables are not supported.” · “Task list checkboxes are not supported.” · “Strikethrough is not supported.” · “Footnotes are not supported.” · “Math blocks are not supported.” · “Directives are not supported.” · “Image titles are not supported.” · “A link cannot contain another link.”

### Compiler messages

30 strings: 22 keep, 0 cut, 8 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This draft is longer than ${SOURCE_UTF8_BYTES.toLocaleString('en')} bytes, the most Studio can check. | `budget.ts:65` | reword | This draft is too long for Studio to check. Shorten it. | bytes |  |
| This draft is too long to publish. An edition holds at most ${LIMITS.documentUtf8Bytes.toLocaleString('en')} bytes of HTML. | `budget.ts:120` | reword | This draft is too long to publish. Shorten it. | engine word; bytes of HTML |  |
| This draft has too many separate quotes and lists, lines without their > marker or indent, or headings underlined with = or -, to check in time. | `budget.ts:132` | reword | This draft has too many quotes, lists or underlined headings to check. Simplify it. | 33 words |  |
| This link cannot be published. Use a full https:// or http:// address, a mailto: address, a #zine- heading link, or a manifest-edition: link. | `compile.ts:310` | reword | This link cannot be published. Use an https, http or mailto address. | engine link forms |  |
| An edition can use at most three images. | `compile.ts:337` | reword | An entry holds 3 images. | engine word; numerals |  |
| Image alt text can be at most 2,048 characters. | `compile.ts:339` | reword | An image description holds 2,048 characters. | the field is "Describe this image" |  |
| This draft is too long to publish. An edition holds at most ${LIMITS.documentUtf8Bytes.toLocaleString('en')} bytes of HTML. | `compile.ts:420` | reword | This draft is too long to publish. Shorten it. | engine word |  |
| This draft has too many parts to publish. An edition holds at most ${LIMITS.documentNodes.toLocaleString('en')} paragraphs, list items and other parts | `compile.ts:421` | reword | This draft has too many parts to publish. Shorten it. | engine word |  |

Kept: “Lists and quotes are nested more than ${LIMITS.elementDepth} levels deep.” · “This paragraph has too many unpaired *, _, ~, [, ], ' or $ markers to check in time. Escap” · “This paragraph has too many lines to check in time. Separate it into shorter paragraphs wi” · “This draft has too many lines inside quotes and lists to check in time.” · “This draft has more than ${LIMITS.documentNodes.toLocaleString('en')} paragraphs, list ite” · “Emphasis is nested more than ${LIMITS.elementDepth} levels deep.” · “This text has an invisible control character that cannot be published. Delete it.” · “This is nested more than ${LIMITS.elementDepth} levels deep. Remove some levels.” · “A code language can use only letters, digits, +, _ and -, up to 32 characters.” · “A numbered list must start at 1 or higher.” · “A link title can be at most 1,024 characters.” · “This image is not on this device. Switch to Writing to fetch an https image.” · “This image is not in the draft.” · “Tables are not supported.” · “Task list checkboxes are not supported.” · “Strikethrough is not supported.” · “Footnotes are not supported.” · “Math is not supported.” · “Directives such as :name[text] are not supported.” · “Image titles are not supported. Remove the quoted title after the image address.” · “A link cannot contain another link.” · “HTML is allowed only inside code.”

### Writing page

68 strings: 61 keep, 1 cut, 6 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| Paste or type a link | `LinkPopover.svelte:72` | reword | example.com | a placeholder is an example |  |
| The text as Markdown. Headings, bold, italic, lists, quotes, code and links are supported. | `SourceEditor.svelte:169` | cut |  | explains; the field is labelled "Markdown" |  |
| Opening your draft. | `Workspace.svelte:51` | reword | Opening | shorter |  |
| Not saved. ${now.message} | `Workspace.svelte:115` | reword | Not saved. Try again. | raw engine text appended | studio.ts |
| This draft could not be opened. ${error instanceof Error ? error.message : String(error)} | `Workspace.svelte:139` | reword | This draft could not be opened. Go home and try again. | raw engine text appended |  |
| Could not create a draft. ${error instanceof Error ? error.message : String(error)} | `Workspace.svelte:429` | reword | The draft was not made. Try again. | raw engine text appended |  |
| This file could not be read. | `Workspace.svelte:440` | reword | This file could not be read. Choose a Markdown file. | says what to do | images.test.ts |

Kept: “Enter a web address, such as example.com, or an email address.” · “Link” · “Link address” · “Update” · “Add” · “Remove link” · “Text” · “Kept as Markdown. Change it in Markdown mode.” · “Start writing” · “Markdown” · “Paragraph” · “Heading 1” · “Heading 2” · “Heading 3” · “Quote” · “Code block” · “Formatting” · “Markdown tools” · “Text style: ${current?.label ?? 'Mixed'}” · “Text style” · “Bold” · “Italic” · “Link” · “Bulleted list” · “Numbered list” · “Inline code” · “More” · “Rule” · “Undo” · “Redo” · “Import Markdown file” · “Export Markdown” · “Writing” · “Preview” · “Markdown” · “This draft changed in another tab. Your text is kept.” · “Saved.” · “Choose which version to keep first.” · “This draft is not saved. Try again, or use Export Markdown.” · “Imported. ${imported.remoteImages === 1 ? '1 image is' : '${imported.remoteImages} images ” · “Imported as a new draft.” · “Kept as text.” · “This cannot be kept as text. Edit it in Markdown instead.” · “Saved” · “Home” · “Mode: ${currentMode.label}” · “Publish” · “Not saved.” · “Try again” · “This draft changed in another tab.” · “Choose a version” · “Writing cannot show some of this Markdown.” · “Show” · “Mode” · “Title” · “Shift+” · “Ctrl+${shift ? 'Shift+' : ''}${key}” · “Control+${shift ? 'Shift+' : ''}${key}” · “Saved” · “Saving” · “Not saved”

### Reader refusals

16 strings: 3 keep, 0 cut, 13 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This is not a complete edition link | `messages.ts:13` | reword | This link is incomplete · then: Ask for the whole link. | engine word; says what to do | update.ts |
| This edition is too large to open | `messages.ts:14` | reword | This entry is too large to open | engine word |  |
| This link is damaged | `messages.ts:15` | reword | This link is damaged · then: Ask for it again. | says what to do | reader-ui.test.ts, v2.test.ts |
| This edition needs a newer version of this page | `messages.ts:18` | reword | This entry needs a newer reader · then: Reload the page. | engine word; says what to do |  |
| This edition is malformed | `messages.ts:19` | reword | This link is damaged · then: Ask for it again. | same cause to a reader as "damaged" |  |
| This edition was changed after it was signed | `messages.ts:20` | reword | This entry was changed after it was signed | engine word |  |
| The signing key is not authorized | `messages.ts:23` | reword | The signature is from a key this publisher does not list | plain words inside MP-SEC-006 |  |
| This edition was signed for another site | `messages.ts:24` | reword | This entry was signed for another site | engine word |  |
| This edition contains content that is not shown | `messages.ts:25` | reword | This entry has content this page does not show | engine word |  |
| An image in this edition failed its checks | `messages.ts:26` | reword | An image in this entry failed its checks | engine word |  |
| Part of this edition is missing | `messages.ts:27` | reword | Part of this entry is missing · then: Ask for the link again. | engine word; says what to do |  |
| Checking this edition took too long | `messages.ts:28` | reword | Checking took too long | engine word; says what to do |  |
| This edition could not be opened | `messages.ts:31` | reword | This entry could not be opened | engine word |  |

Kept: “The signature does not cover this content” · “The signature is not valid” · “This issue expired on ${formatDate(expiresAt, dates)}.”

### Reader details

34 strings: 15 keep, 0 cut, 11 reword, 8 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This snapshot | `opened.ts:106` | flow |  | v1 facts; check whether this file is still reachable, and delete it if not |  |
| Snapshot | `opened.ts:108` | flow |  | as above |  (spec: protocol.schema.json) |
| Snapshot number | `opened.ts:109` | flow |  | as above |  |
| Snapshot date | `opened.ts:110` | flow |  | as above |  |
| Records received | `opened.ts:111` | flow |  | as above |  |
| Key history | `opened.ts:123` | flow |  | as above |  |
| Change number | `opened.ts:127` | flow |  | as above |  |
| Signing key | `opened.ts:128` | flow |  | as above | reader-ui.test.ts, v2.test.ts |
| This edition | `signature.ts:31` | reword | This entry | engine word |  |
| Edition | `signature.ts:33` | reword | Entry | engine word |  (spec: protocol.schema.json) |
| Edition date | `signature.ts:34` | reword | Entry date | engine word |  |
| Copying was refused. | `signature.ts:59` | reword | Copying was blocked. | one phrase for this |  |
| Copied as JSON. | `signature.ts:75` | reword | Copied | shorter |  |
| Publication head | `verify-link.ts:97` | reword | Publication | engine word in Technical details; confirm against style.md |  |
| Head | `verify-link.ts:99` | reword | Version | engine word |  |
| Head number | `verify-link.ts:100` | reword | Version number | engine word |  |
| Head date | `verify-link.ts:101` | reword | Version date | engine word |  |
| Editions | `verify-link.ts:102` | reword | Entries | engine word |  |
| Records received | `verify-link.ts:103` | reword | Parts received | engine word |  |

Kept: “Publisher fingerprint” · “Publication” · “Publication settings” · “Copy” · “Copy ${fact.label.toLowerCase()}” · “${fact.label} copied.” · “Copy all as JSON” · “Earlier history not included” · “Close” · “Fingerprint copied.” · “No. ${view.listing.sequence}” · “Signature valid” · “Publisher fingerprint” · “What this proves” · “Technical details”

### Reader controls

25 strings: 15 keep, 2 cut, 8 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| ${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-\|-$/g, '').slice(0, 60) \|\| 'edition'}.manifest | `actions.ts:26` | reword | … \|\| 'entry'}.manifest | engine word in the default file name |  |
| More | `actions.ts:52` | cut |  | owner finding 7: one menu replaces the pill and its More | hands-on.ts, images.ts, offline.ts, reader.ts … |
| This browser did not allow copying. The link is selected. | `actions.ts:60` | reword | Copying was blocked. The link is selected. | one phrase for this |  |
| This edition is too large for a link. Download the file to share it. | `actions.ts:74` | reword | This entry is too long for a link. Download the file to share it. | engine word |  |
| The link could not be made. | `actions.ts:74` | reword | The link could not be made. Download the file instead. | says what to do |  |
| The link is ${link.length.toLocaleString('en')} characters long. Some apps cut long links, so send the file if it does not open. | `actions.ts:78` | reword | Long link. If it does not open, send the file. | a character count is an internal | reader-ui.test.ts |
| Downloaded as a .manifest file. | `actions.ts:95` | reword | Downloaded | shorter |  |
| Edition | `actions.ts:102` | reword | Entry | engine word (the control group’s name for screen readers) |  (spec: protocol.schema.json) |
| Use publication defaults | `display.ts:37` | reword | Reset | button: 1 to 3 words |  |
| These settings are stored in this browser and do not change the edition. | `display.ts:51` | cut |  | explains |  |

Kept: “Copy link” · “Download file” · “Display” · “Close” · “Copy this link” · “Link copied.${long}” · “Print” · “Publication” · “Light” · “Dark” · “Close” · “Display” · “Text size” · “Colors” · “Increase contrast”

### Reader page

34 strings: 26 keep, 0 cut, 8 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This link does not contain this edition. | `mount.ts:209` | reword | This link does not contain this entry. | engine word |  |
| This edition could not be shown | `mount.ts:217` | reword | This entry could not be shown | engine word |  |
| That edition is not in the signed catalog, so it does not open. | `mount.ts:267` | reword | That entry is not in this link. | engine word |  |
| Until | `edition.ts:54` | reword | Expires | one name |  |
| Save as file | `views.ts:25` | reword | Download file | one name for this action |  |
| Checking this edition. | `views.ts:64` | reword | Checking | engine word; shorter |  |
| This edition could not be shown | `views.ts:112` | reword | This entry could not be shown | engine word |  |
| No editions yet | `views.ts:131` | reword | No entries | engine word; no promises |  |

Kept: “Docs” · “Studio” · “manifest” · “.page” · “Primary” · “Site” · “This page needs JavaScript.” · “Open a file · manifest.page” · “Load” · “Loading” · “Changed since publishing” · “Not loaded” · “Saved as a file.” · “Signature valid for publisher ${shortFingerprint(state.session.opened.publisherId)}.${stat” · “Untitled publication” · “No. ${view.listing.sequence}” · “Not in this link.” · “Open a file” · “Details” · “Error code” · “Signature valid · ${shortFingerprint(opened.publisherId)}” · “Try again” · “Error” · “Image not available: ${element.attrs.alt}” · “Image not available” · “Published with”

### Print page

141 strings: 129 keep, 0 cut, 12 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This settings file is for A3. | `copy.ts:57` | reword | This settings file is for A3. This page prints A4. | says what to do | print.ts |
| Image ${metric.occurrenceId + 1} prints at ${Math.floor(metric.effectivePpiMilli / 1000)} ppi. | `copy.ts:63` | reword | Image ${n} may print soft (${ppi} ppi). | says what the number means | commands.test.ts, deploy-config.test.ts, home.ts, images.test.ts … (spec: AGENTS.md, ARCHITECTURE.md, IOS-QUICKSTART.md, OVERVIEW.md …) |
| ${ppi} ppi. Prints blurred. | `crop.ts:56` | reword | May print soft (${ppi} ppi). | one line with the page (F33) |  |
| Open an edition, then choose Print. | `mount.ts:60` | reword | Open an entry, then use Print. | engine word |  |
| This link could not be checked, so it cannot be printed. ${state.error.message} | `mount.ts:73` | reword | This link could not be checked, so it cannot be printed. | raw engine text appended |  |
| The signature is valid, but the content failed the safety checks, so it cannot be printed. | `mount.ts:74` | reword | This entry has content this page does not print. | shorter |  |
| This link does not contain this edition, so it cannot be printed. | `mount.ts:79` | reword | This link does not contain this entry, so it cannot be printed. | engine word |  |
| Paper colour | `options.ts:67` | reword | Paper color | one spelling: the reader says "Colors" |  |
| Back to the edition | `page.ts:117` | reword | Back to the entry | engine word |  |
| Checking this edition. | `print.astro:29` | reword | Checking | engine word; shorter |  |
| Printing needs JavaScript to check the signature. | `print.astro:30` | reword | Printing needs JavaScript. | shorter |  |
| Print a checked edition as a zine on A4, or export it for a pen plotter. Nothing leaves your browser. | `print.astro:23` | reword | Print a checked entry as a zine on A4, or export it for a pen plotter. Nothing leaves your browser. | engine word |  |

Kept: “Mini” · “Booklet” · “Pages” · “Literary” · “Dispatch” · “Gallery” · “Actual size (100%)” · “One-sided” · “Two-sided, flip on short edge” · “No headers or footers” · “No booklet or pages per sheet” · “No two-sided printing? Print the fronts, turn the stack over on the short edge, print the ” · “Fold in half across, then each half again. Unfold.” · “Fold in half along the length. Unfold.” · “Cut the solid line between the two inner creases.” · “Fold in half along the length again.” · “Fold the stack in half, page 1 outside.” · “Push the ends together so the cut opens.” · “Fold round into a book, page 1 on the front.” · “Take the printed sheet.” · “Stack the sheets, sheet ${step.outermostFirst[0]} outside.” · “Does not fit ${paper} ${FORMAT_NAME[format]}. About ${plural(pages, 'more page')} needed.” · “${minutes} min” · “${Math.round(minutes / 6) / 10} h” · “Laying out, ${done} of ${total}” · “Laying out” · “one-sided” · “two-sided” · “Fit” · “Whole” · “Fill” · “Focus across” · “Focus down” · “Zoom” · “Reset crop” · “${ppi} ppi, below 200” · “${ppi} ppi” · “Image ${metric.occurrenceId + 1}” · “Open a file” · “This link could not be checked.” · “Back” · “Black” · “Black, red” · “Red” · “Black, blue” · “Blue” · “Format” · “Style” · “Fold and cut marks” · “Pens” · “Pen width” · “Letters” · “Outline” · “Filled” · “White” · “Cream” · “Registration marks” · “One file per pen” · “Image shading” · “Diffusion” · “Pattern” · “Image marks” · “Lines” · “Dots” · “Plotter” · “Images” · “Text size” · “Printer margin” · “Page margin” · “Below the default margins, test on your printer first.” · “Page numbers” · “Colophon” · “Safe areas” · “Open settings file” · “More” · “Text by page” · “Close” · “Options” · “Back” · “Export” · “Print” · “Plotter SVG” · “Settings file” · “Test sheet” · “Signature valid” · “Options” · “Steps” · “Print tools” · “Not for booklets” · “Cancel” · “Try again” · “Cancelled. Settings kept.” · “Test sheet ready.” · “Pages ready.” · “Undo” · “Print anyway” · “Preparing the plot” · “Plot ready.” · “Saved ${name}.” · “The print dialog opened.” · “Settings file saved.” · “View” · “Sheet” · “Pages” · “Plot” · “Previous” · “Next” · “Zoom in” · “Zoom” · “Pens shown” · “Preview. Left and right arrow keys turn the page.” · “Preview” · “Zoom out” · “No plot” · “Preparing the plot” · “Plot of sheet ${page.pageNumber}” · “Plot of sheet ${page.pageNumber}, ${page.marks.length} lines.” · “Page ${page.pageNumber} of ${total()}” · “Previous step” · “Next” · “Close” · “Steps” · “Done” · “Booklet pages” · “4 to 32” · “Print a test sheet” · “In the print dialog” · “The ruler should measure 100 mm.” · “Print · manifest.page”

### Print messages

64 strings: 42 keep, 1 cut, 21 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| The print fonts could not be loaded: ${files.join(', ')}. | `job.ts:62` | reword | The print fonts did not load. Reload the page. | file names; says what to do |  |
| The print preparation failed unexpectedly. | `job.ts:101` | reword | Layout failed. Try again. | the page calls it "Laying out" |  |
| This recipe is for a different edition. Open that edition’s link, then open the recipe. | `recipe-file.ts:26` | reword | This settings file is for another entry. Open that entry’s link first. | engine word; the page says "settings file" |  |
| This file is not a print recipe. | `recipe-file.ts:31` | reword | This is not a print settings file. | the page says "settings file" |  |
| The print preparation took too long and was stopped. | `runner.ts:28` | reword | Layout took too long. Try another format. | says what to do |  |
| This browser could not start the print worker. | `runner.ts:56` | reword | Printing could not start. Reload the page. | engine word (worker) |  |
| The print worker stopped unexpectedly. | `runner.ts:98` | reword | Layout stopped. Try again. | engine word (worker) |  |
| The verified edition for this print is no longer open. Open the link again. | `service.ts:125` | reword | Open the link again. | engine word |  |
| This edition has not been verified on this page. Open its link first. | `service.ts:133` | reword | Open the entry’s link first. | engine word |  |
| A low-resolution image warning needs an acknowledgment before printing. | `service.ts:322` | reword | Confirm the low-resolution warning first. | engine word (acknowledgment) |  |
| The browser did not open its print dialog. | `service.ts:332` | reword | The print dialog did not open. Try again. | says what to do |  |
| The print fonts have no glyph for a character in the edition. | `compose.ts:412` | reword | A character cannot be printed and is left out. | engine word (glyph) |  |
| The publication and edition titles do not fit the first page. | `compose.ts:425` | reword | The titles do not fit the first page. | engine word |  |
| A block taller than a page was split (${r.rule}). | `compose.ts:431` | reword | A block taller than a page was split. | rule code in the line |  |
| Margins are below the defaults and may clip on some printers. Print a proof first. | `compose.ts:437` | reword | Margins are below the defaults and may clip. Print a test sheet first. | the page says "Test sheet" |  |
| An acknowledgment no longer matches any warning and has no effect. | `compose.ts:493` | cut |  | engine word; nothing for the person to do |  |
| Prepare a reading-format job to plot pages in order. | `compose.ts:79` | reword | Choose Pages to plot pages in order. | engine word (reading-format job) |  |
| The plotter recipe belongs to another print layout. Prepare the plot again. | `compose.ts:112` | reword | The layout changed. Prepare the plot again. | engine word (recipe) |  |
| This edition is too long to plot as one job. | `compose.ts:132` | reword | This entry is too long to plot as one job. | engine word |  |
| A font outline the plan uses is missing. | `compose.ts:248` | reword | A letter shape is missing. Reload the page. | engine word |  |
| A glyph outline the plan uses is missing. | `compose.ts:253` | reword | A letter shape is missing. Reload the page. | engine word |  |
| The plot would need more than 512 files. | `svg.ts:93` | reword | Too many files. Plot fewer pages. | says what to do |  |

Kept: “(blank)” · “Sheet ${side.sheetNumber}, ${side.side}” · “, upside down” · “top row” · “bottom row” · “left to right” · “pages ${pages}, ${where}${turned}” · “Page ${page.pageNumber}: blank.” · “Page ${page.pageNumber}${images > 0 ? ', ${images === 1 ? 'one image' : '${images} images'” · “one image” · “${images} images” · “Page ${p.pageNumber}” · “The print preparation was cancelled.” · “print preparation was cancelled” · “composition took longer than its deadline” · “the supplied records do not match the source binding” · “the recipe is bound to a different edition or document” · “the document does not pass the content policy” · “the document uses an asset the edition does not list” · “an image setting names an occurrence this edition does not have” · “the print fonts are not loaded: ${missingFonts.join(', ')}” · “the sheet inset and panel margin leave no printable area” · “the edition needs more shaped glyphs than a print plan allows” · “the print plan is larger than its bound” · “A single character is wider than the text column.” · “Body text set at ${layout.candidate.bodyMilliPt / 1000} pt to fit.” · “The colophon did not fit within the page limit.” · “A booklet is printed on both sides. Plot a mini or pages in order.” · “The plot was cancelled.” · “Preparing the plot took more than 30 seconds. Try fewer pages or plain outlined letters.” · “Use outlined letters.” · “Use larger image cells, or leave images out.” · “The plot needs more than ${limits.marks.toLocaleString('en')} separate lines, the most one” · “The plot needs more than ${limits.segments.toLocaleString('en')} line segments, the most o” · “Filled letters take many more lines and much longer to plot.” · “Text as small as ${smallest / 1000} pt may fill in with a ${widest / 1000} mm pen. A finer” · “The plot files would be larger than 20 MiB. Plot fewer pages, or lower the image density.” · “Image ${r.occurrenceId + 1} is left out of the plot.” · “The pixels of image ${r.occurrenceId + 1} could not be read.” · “The images need more than 1,000,000 cells at this density. Choose a larger cell size.” · “Stipple marks overlap at this cell size. Use cells of at least ${(recipe.minimumMarkLength” · “The plot files would be larger than 20 MiB.”

### Operations bridge

7 strings: 7 keep, 0 cut, 0 reword, 0 flow.


Kept: “The request is not JSON data.” · “This page does not offer ${typeof name === 'string' ? name : 'that operation'}. Call syste” · “that operation” · “Signing needs a person to review and approve it on this page. Nothing was signed; the prep” · “The review was declined. Nothing was signed.” · “apiVersion must be 1.” · “requestId must be a lowercase UUIDv4.”

### Command line

150 strings: 118 keep, 0 cut, 32 reword, 0 flow.

| String | Where | Verdict | New text | Reason | Asserted in |
| --- | --- | --- | --- | --- | --- |
| This system has no key store this build can use. Only macOS is supported. | `cli.ts:118` | reword | No key store on this system. Only macOS is supported. | shorter |  |
| The identity key (credential ${signer.credentialId}) is not in the ${signer.vault}. This publisher cannot sign on this machine. | `cli.ts:125` | reword | The signing key (${credentialId}) is not in the ${vault}. This machine cannot sign. | engine word (identity key, publisher) |  |
| The identity key (credential ${ceremony.credentialId}) cannot sign on this machine: ${error.message}. | `cli.ts:140` | reword | The signing key (${credentialId}) cannot sign on this machine: ${message}. | engine word |  |
| publisher create [--profile production\|staging\|local:PORT] [--policy approval-required\|unattended] [--owner human\|agent] Make the identity key | `cli.ts:224` | reword | … Make the signing key | engine word |  |
| Its identity key is held by this machine, in the ${vault.kind}, under policy ${policy}. Its proofs name ${profile.origin}. It signs the heads of every | `cli.ts:272` | reword | Its signing key is in the ${vault}, under policy ${policy}. It signs for ${origin}. | engine word (identity key, proofs, heads) |  |
| publication list Publications with their signed head and whether they need a signature | `cli.ts:292` | reword | publication list   List publications and whether each needs a signature | engine word (head) |  |
| ${log.size} edition${log.size === 1 ? '' : 's'}, head revision ${log.revision}${log.signed ? '' : ', head not signed'}${log.needsSignature ? ', needs  | `cli.ts:299` | reword | ${n} entries[, not signed][, needs 'manifest publication sign'] | engine word (edition, head) |  |
| , head not signed | `cli.ts:299` | reword | , not signed | engine word |  |
| They take effect in a signed head: run 'manifest publication sign', or publish an edition. | `cli.ts:319` | reword | They take effect when signed: run 'manifest publication sign', or publish an entry. | engine word |  |
| publication sign [--publication ID] Sign a head over changed settings, with the identity key | `cli.ts:324` | reword | publication sign [--publication ID]   Sign changed settings | engine word |  |
| Nothing to sign: the head of "${item.title}" is signed and the settings match it. | `cli.ts:331` | reword | Nothing to sign: "${title}" is up to date. | engine word |  |
| Signed "${item.title}": head revision ${log?.revision} over ${log?.size} edition${log?.size === 1 ? '' : 's'}. | `cli.ts:334` | reword | Signed "${title}": ${n} entries. | engine word |  |
| publication delete [--publication ID] Remove a publication from this project; a published one is closed with the identity key | `cli.ts:339` | reword | publication delete [--publication ID]   Delete a publication; a published one needs a signature | engine word (closed, identity key) |  |
| Kept the newer head of | `cli.ts:367` | reword | Kept the newer version of | engine word |  |
| ${what} publication ${p.publicationId}, ${p.size} edition${p.size === 1 ? '' : 's'}.${p.reason ? ' ${p.reason}' : ''}${p.mayNotBeNewest && p.stored ?  | `cli.ts:368` | reword | … ${n} entries. … | engine word |  |
| Editions published elsewhere after this link are not included. | `cli.ts:368` | reword | Entries published elsewhere after this link are not included. | engine word |  |
| The draft cannot be published yet.${why ? ' ${why}' : ''} | `cli.ts:471` | reword | The draft cannot be published. | no promises |  |
| Published "${draft.title}" as edition ${published.sequence} (${published.editionId}). | `cli.ts:486` | reword | Published "${title}" as No. ${n} (${id}). | engine word |  |
| verify LINK\|FILE\|- [--profile ...] Like inspect; exits 3 when the edition does not verify or has expired, 5 for a link in the older format | `cli.ts:500` | reword | … exits 3 when the entry does not verify or has expired … | engine word |  |
| Signer: the identity key (a software credential, unverified), in the ${signer.vault}, policy ${signer.policy}, signs for ${signer.origin}. | `cli.ts:541` | reword | Signing key: a software key (unverified), in the ${vault}, policy ${policy}, signs for ${origin}. | engine word |  |
| Edition ${data.sequence} of ${data.size}${data.editionTitle ? ', "${terminalSafe(data.editionTitle)}"' : ''}. | `cli.ts:575` | reword | No. ${n} of ${size}, "${title}". | style.md names this string | cli.test.ts, corpus.test.ts, custody.ts, edition.ts … (spec: API.md, DATA.md, IOS-QUICKSTART.md, OVERVIEW.md …) |
| Edition | `review.ts:104` | reword | Entry (and "Entries") | engine word |  (spec: protocol.schema.json) |
| No. ${result.sequence}, head revision ${result.revision} | `review.ts:105` | reword | No. ${n} | engine word |  |
| the identity key (${ceremony.credentialId}) | `review.ts:109` | reword | the signing key (${credentialId}) | engine word |  |
| Editions | `review.ts:130` | reword | Entry (and "Entries") | engine word |  |
| ${item.log.size}, head revision ${item.log.revision} now | `review.ts:130` | reword | ${n} | engine word |  |
| a head that names the settings above | `review.ts:132` | reword | the settings above | engine word |  |
| the identity key | `review.ts:133` | reword | the signing key | engine word |  |
| the closing of this publication: it is deleted here, and stays deleted wherever this signature is read | `review.ts:154` | reword | the deletion of this publication, here and wherever this signature is read | engine word (closing) |  |
| Sign and publish with the identity key on this machine? | `terminal.ts:16` | reword | Sign and publish with the signing key on this machine? | engine word |  |
| Sign this publication's head with the identity key on this machine? | `terminal.ts:17` | reword | Sign this publication’s settings with the signing key on this machine? | engine word |  |
| Delete this publication, signing its closing with the identity key on this machine? | `terminal.ts:18` | reword | Delete this publication and sign the deletion with the signing key on this machine? | engine word |  |

Kept: “--${name} needs a value” · “--${name} is required” · “the approval was declined or failed” · “(run 'manifest publication sign' or publish)” · “This project has no publisher. Run 'manifest publisher create' first.” · “This machine has no key for this publisher.” · “The approval was declined or failed. Nothing was signed.” · “This key's policy needs approval at a terminal, and none is attached. Nothing was signed.” · “No project in ${host.directory.directory}. Run \'manifest init\' there first.” · “The project file cannot be read.” · “Choose the publication: pass --publication <id>. 'manifest publication list' shows them.” · “No publication ${id} in this project.” · “${seconds} seconds” · “--profile is production, staging or local:PORT” · “init [--dir DIR] Create an empty project in DIR (default: this directory)” · “Created a project in ${directory.directory}.” · “This project already has a publisher.” · “--policy is approval-required or unattended” · “--owner is human, agent or unspecified” · “the project file could not be written” · “Creating the publisher was declined. Nothing was created.” · “This policy needs approval at a terminal, and none is attached. Nothing was created.” · “The new key could not be removed from the ${vault.kind}: remove the item for account ${out” · “No publisher was created: ${outcome.detail}.${key}” · “Created publisher ${fingerprint(publisherId)} (${publisherId}).” · “A project backup does not contain the keys. If the key store loses them, this publisher ca” · “publication create --title TITLE [--description TEXT] [--expires 1d\|1w\|1m\|1y\|never]” · “Created publication "${data.publication.title}" (${data.publication.publicationId}).” · “, needs 'manifest publication sign'” · “nothing published yet” · “, issues expire after ${lengthName(publication.expiry)}” · “No publications.” · “publication update --publication ID [--title TITLE] [--description TEXT] [--expires 1d\|1w\|” · “This project does not hold the settings of ${item.publicationId}.” · “Saved the settings of "${data.publication.title}".${needs ? ' They take effect in a signed” · “Deleted publication "${terminalSafe(item.title)}" from this project. Links already shared ” · “publication adopt LINK\|FILE\|- [--profile ...] Continue a publication from its newest link ” · “Pass a complete link, a .manifest file, or - for standard input.” · “Now holds” · “Moved forward to” · “Already held” · “Refused a different version of” · “Could not check” · “draft create --title TITLE --file FILE.md\|- [--publication ID] Works before any publisher ” · “Created draft "${data.draft.title}" (${data.draft.id}), revision ${data.draft.revision}.” · “draft write --draft ID --file FILE.md\|- [--title TITLE]” · “Saved draft ${draftId}, revision ${data.draft.revision}.” · “draft image --draft ID (--file IMAGE [--treatment T] \| --url https://... --placeholder MAP” · “external image from ${new URL(made.asset.external.url).host}, ${made.asset.byteLength} byt” · “Added image ${made.hash} (${kind}) to draft ${draftId}, revision ${data.draft.revision}.” · “No drafts.” · “edition delete --edition ID [--publication ID] Remove an issue from this project and the n” · “Deleted issue ${editionId} of "${terminalSafe(item.title)}" from this project. Links alrea” · “publish --draft ID [--publication ID] [--format url\|file] [--out FILE] [--include-source] ” · “--format is url or file” · “Choose the publication for this draft: run 'manifest publication create --title ...', or p” · “The link stops opening after ${shown(expiresAt)}.” · “Wrote ${published.compressedByteLength} bytes to ${out}.” · “inspect LINK\|FILE\|- [--profile production\|staging\|local:PORT] Check a link or .manifest fi” · “call OPERATION --params JSON\|- Run one operation with a request envelope's params; prints ” · “Name the operation, such as 'manifest call draft.read --params '{...}''.” · “The command line does not run ${operation}. Run \'manifest describe\' for the list.” · “--params is not JSON.” · “describe Operations, limits and the signer on this machine” · “API ${data.apiVersion}, policy ${data.policyVersion}, surface ${data.capabilities.surface}” · “Signer: none (${signer.kind === 'none' ? signer.reason : 'key missing'}).” · “(beyond the spec surface)” · “Image treatments (draft image --treatment): ${IMAGE_TREATMENTS.treatments.join(', ')}; dit” · “A dots tone map is at most ${IMAGE_TREATMENTS.dotsMaxEdge} px; an external image's placeho” · “an https address whose site sends Access-Control-Allow-Origin: * or https://manifest.page” · “, "${terminalSafe(data.editionTitle)}"” · “The signature is valid for the publisher with fingerprint ${fingerprint(data.publisherId!)” · “\nexpires ${shown(data.expiresAt)}” · “This does not verify: ${data.diagnostics.map((d) => '${d.code} ${d.message}').join('; ') \|” · “This issue expired on ${shown(data.expiresAt!)}.” · “Usage: manifest <command> [options] [--dir DIR] [--json]” · “Exit status: 0 done, 1 usage, 2 operation failed, 3 does not verify or the issue has expir” · “Guide: https://manifest.page/docs/agents” · “Unexpected failure: ${internal.message}” · “--expires is 1d, 1w, 1m, 1y, never, or a date such as 2027-05-03 or 2027-05-03T10:00:00Z.” · “--expires is 1d, 1w, 1m, 1y or never.” · “--treatment is dots, duotone, photo or dither:METHOD:2\|4 with METHOD one of ${DITHER_METHO” · “The file cannot be stored that way: ${(error as Error).message}” · “Use an https address with no user, password or fragment.” · “The address could not be fetched.” · “This address redirects. Use the address it leads to.” · “The site answered ${response.status}.” · “This site does not send CORS headers, so a reader's browser could not check the image. Dow” · “This image is over 20 MB.” · “The placeholder cannot be used: ${(error as Error).message}” · “(${rest} more characters not shown. The whole preparation: manifest call preparation.read.” · “Operation” · “Publisher” · “Publication” · “Position” · “Expires” · “Source” · “not included” · “Output” · “link, about ${result.estimatedUrlCharacters} characters” · “file, about ${result.estimatedCompressedBytes} bytes” · “Key” · “Signs for” · “Preparation” · “Description” · “(none)” · “Signs” · “Signed by” · “Policy” · “Owner” · “Create a publisher with a new signing key on this machine?” · “Commitment” · “Content:” · “Type "${answerWord(request)}" to ${creating ? 'create it' : 'sign this commitment'}. Anyth” · “the keychain refused the change” · “the keychain is locked or unavailable” · “the keychain did not keep the key” · “the keychain did not remove the key”
