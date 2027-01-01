# The flow

The screen-by-screen design every page builder implements. It follows `design-direction.md`, the north-star reference (`editor-north-star.png`), and the two studies in `factory/research/`. The owner delegated these decisions on 2026-11-21 ("you can use your fable judgement for the flow inspired by ghost, etc"). All parts come from `@manifest/brand`. All text follows `style.md`.

## Words

One name per thing, everywhere; `style.md` has the full table.

| Word | Meaning | Shown as |
| --- | --- | --- |
| draft | Unpublished writing in this browser | "Draft" |
| publication | A named set of issues with one look | Its own name |
| issue | One signed piece of writing, called an entry in the parts of this file written before 2026-11-25 | "No. 3" and its title |
| link | The address that holds an issue | "link" |
| passkey | What signs issues and unlocks Studio | "passkey" |
| publisher, fingerprint, snapshot, revision | Internals | Only in Details at publish |

A first-time writer meets three words before publishing: passkey, publication, draft.

## Studio

### 0. The passkey gate (owner, 2026-11-22: "the studio should require a passkey")

Nothing in Studio is reachable, drawn or answered over the operations bridge until a passkey succeeds in this tab. A browser may hold several publishers (accounts, DESIGN 33), and the gate names none of them: no mark, no name, no count. One calm page on the brand ground: the lockup, then

- **No publisher in this browser:** "Create a passkey" (primary) and "Sign in", and "Restore a backup" below. "Create a passkey" asks one field first, "Publisher name" (a person's name or a pen name, with "Continue" in its bar and a quiet "Cancel" under it), then makes the passkey in one prompt, named for the publisher, and saves the publisher. "Sign in" reads a passkey chosen from the device's list: one that stores publications lists them on home; one that stores nothing asks "Confirm", then "Confirm again" when a second signature is needed, each behind its own button, with one line above it ("This passkey has no publications stored. Confirm to continue."); Cancel there shows no error. A cancel or failure says so in one line (for example "Cancelled. Nothing was saved.") and keeps the same buttons, and the name stays in its field; nothing is saved. A backup chosen here is not restored at once: it waits, with "Sign in to restore this backup." and "Cancel", for the next "Sign in", which restores it when the passkey is that publisher's, and for 30 minutes at most ("The backup was not restored. Choose it again.").
- **Publishers in this browser, none open in this tab:** "Sign in" (primary), "Create a passkey", and the quiet "Remove everything from this browser", which opens the removal dialog (screen 5) for every publisher here. No Restore. "Sign in" is one prompt with no allow list, so the sheet lists every manifest.page passkey under the names people gave them; the passkey picked decides which publisher opens, or is added beside the others (DESIGN 33.3). A passkey that opens nothing here says why in one line ("This passkey was removed. Use another of your passkeys.", "This passkey cannot sign in here. Use another of your passkeys."). "Create a passkey" makes a new publisher beside the others, as above. The page shows no fingerprint.
- **After a removal:** the gate says "Removed." once, for that page load, and offers "Sign in" first and "Create a passkey" second. After "Delete account" (screen 5) it says one of two other lines.

A tab is logged into one publisher (sessionStorage, by project id) until Lock, "Switch account", the publisher's removal, or 30 minutes with no input in that publisher in any tab of this browser; each of those sends every tab showing it to the gate. A passkey prompt open in such a tab ends first and its line stays a moment. The lock gates the interface only: drafts stay unencrypted in the browser's storage.

### 0a. The first publication (owner, 2026-11-23: "walk a user through creating their first publication before they straight to the draft editor")

Once the gate passes, a publisher with no named publication meets one screen, however the gate was passed (a new passkey, a sign-in with a passkey that stores nothing, a reload, a deep link): the title "Name your publication", one field whose example is "Field Notes", and "Continue". No step count, no look step, no other text, no passkey prompt. An empty name is refused at the field ("Enter a name."). The look is the default and changes from the writing page ("Look", screen 1), with no prompt before the first entry.

"Continue" makes the publication and a first draft already in it, and the writing page opens with the caret in the title. A reload or a return before the name is given shows this screen again, and no draft exists before it. A passkey that stores publications skips it and goes to home. Creating a passkey and publishing a first entry takes 2 prompts: the create and "Sign and publish". The publisher's name is asked on the gate, before the passkey (screen 0).

### 1. Writing page (`/write?draft=<id>` on the Studio host)

The writing page for one draft. Its address names the draft, so reload, Back and bookmarks work.

Where a visit lands:

- After the first publication is named: the writing page on its first draft, caret in the title.
- `/` with no entry yet and at most one untouched empty draft: the writing page on that draft, so a writer who named a publication and wrote nothing returns to where they left off, not to a home that lists an "Untitled" draft. `/` with any entry or any writing: home (screen 5).
- `/write` with no draft named: the last draft open in this browser, else the most recent.

Layout, per the north star:

- The page: the brand ground, one centred column. The title is the first line, in the display face. The body follows in the readable sans. No card, border, label row, accent or focus box. On a phone the column fills the screen.
- Top left corner: one small button, "Home", with a house icon. It saves the draft and goes to home (screen 5). When the draft was opened from home it is the browser's Back, so Back and Home never pile up history.
- Top right corner: one small control showing the mode ("Writing") with a menu: Writing, Preview, Markdown, then under a rule "Look". Beside it, one button: "Publish".
- "Look" (owner, 2026-11-23: "The current flow does not expose a way to set the theme before publishing the first post") opens the settings page showing the look alone: the title "Choose a look", the chooser of screen 3 with the open draft as its sample, "Cancel" and "Save". Preview then shows the whole draft in the saved look. Preview has no "Look" of its own: three controls do not fit its header at 320 px. No text field takes focus, so a phone keyboard stays closed. It opens the look of the draft's publication, or for a draft with none, of the publication Publish would send it to; with no named publication the item is left out. A publication with no entry saves with no prompt, and the first "Sign and publish" signs that look. A published one keeps "Save", then "Sign" (screen 6).
- Bottom centre: one small pill. Its tools are the ones the Markdown dialect has: text style (paragraph, heading levels, quote, code block), bold, italic, link, bullet list, numbered list, and "more" (inline code, rule, image, undo, redo, import Markdown file, export). On a phone it sits above the keyboard.
- Save state: silent. Nothing says "Saved" or "Saving" (owner, 2026-11-22). A failed save or a conflict shows a notice under the top right control with one action, and never hides; a screen reader hears "Not saved".
- The corner controls and the pill step back while the writer types and return on pointer movement, scroll, focus or a pause. On touch devices they stay.
- Markdown typed in Writing mode converts as it is typed (`# `, `- `, `> `, `**bold**`, backticks). Pasted Markdown converts. Shift-paste keeps text literal.
- Link size: nothing is shown until the entry would no longer fit common messaging apps. Then one quiet line appears by the Publish button. The exact numbers are in Details at publish.
- A draft belongs to a publication from the start (the first draft of a first run) or is bound at publish. Older drafts and drafts made after a publication was deleted can exist with none.

### 2. Preview (mode)

A full-screen view of the entry exactly as the reader page will show it, in the publication's look, using the `publication` part. If the draft has no publication yet, Preview uses a neutral default look and says so in one line: "This is how it will read. You choose the look when you publish." Top right: "Back to writing" and "Publish".

Problems the compiler finds (unsupported syntax, raw HTML) are listed at the top of Preview, each as a link that returns to Writing with the cursor at the problem.

### 3. Starting another publication ("New publication" on home)

A calm full-screen step, not a form in a dialog. One thing at a time:

1. **Name.** "Name your publication". One field. A name another of the writer's publications already has is refused at the field: "You already have a publication with this name."
2. **Look.** The writer's own draft shown as a small page in each look. Choose a palette (paper, night, newsprint), a typeface (serif, sans, mono) and a layout (column, folio). A default is preselected so the writer can continue without choosing.

No step count and no passkey prompt. "Cancel" at either step returns with nothing made; the name and look typed so far are kept for the next try, even across a reload. The first publication is not made here: it is named at first run (screen 0a). This step also serves a draft that has no publication left to publish to, after the last publication was deleted.

### 4. Publish (the Ghost shape: confirm, then complete)

Pressing Publish opens a small dialog (a bottom sheet on phones). A first entry opens it straight away, because the draft is already in a named publication:

- The entry shown as a small card in the publication's look: publication name, "No. 3", the title, the first lines. Under it, "Change look": the dialog closes, the look opens (screen 1), and when the look closes, saved or not, Publish opens again with its prompt prepared on the look as saved.
- One sentence: "Anyone with the link can read this. It cannot be changed after it is signed."
- If the draft belongs to no publication yet and the writer has several, a "Publish to" choice with the last used publication selected.
- An "Expires" choice, "Never" by default.
- A "Details" disclosure holding what the spec's review requires: the publisher fingerprint, the entry it follows, what the link will contain, link length and file size against their limits.
- Button: "Sign and publish". Secondary: "Cancel". One prompt, on the identity passkey, which signs the entry and writes the passkey's stored list.
- A real problem replaces the button with the problem and a link to the place in the text. Problems are: nothing to publish, unsupported content, or too large even for a file.

Then the states, each one line in the dialog: "Waiting for your passkey", "Checking the signature", "Saving". The dialog does not close while work is in flight. A cancelled passkey returns to the same dialog with "Cancelled. Nothing was published." and the same button.

Complete: the dialog becomes the published card, larger, with "Published" above it. Primary: "Copy link". Beside it: "Open" (the reader page) and "Download file". Under them, when the link is long, one line says to send the file. "Done" goes home, where the new entry is marked.

### 5. Home (`/` on the Studio host)

A page, not a panel. Not a dashboard: drafts and publications on the brand ground, one centred column. Everything about the account lives in one menu.

- Top: the small lockup at left, scrolling with the page. Top right, floating: "New draft" (its icon alone under 360 px) and the account button, the publisher's mark. The button reads "Menu" to a screen reader, and "Menu, needs action" with a small dot.
- **The account menu**, top to bottom: first, only when something has failed or will fail without action, one line with a warning triangle (the passkey cannot store the publications, or storage is nearly full) and the dot on the button. A browser that may delete drafts is a plain line with "Back up", with no triangle and no dot. Then "Check passkey" (one prompt on the identity passkey that reads its stored list and merges it), "Passkeys" with the publisher's name under it (the name its passkeys carry), "Open a link", "Back up", "Restore", "Switch account" (the passkey picker from the tap; the publisher left locks), "Lock" and "Docs"; then "Remove from this browser" and, directly under it, "Delete account", both in red; on a test build, the "Test build" chip last. The menu names no other publisher. The menu shows no fingerprint and no "Publisher" or "Identity" label.
- **Check passkey** says what changed ("Updated from another browser") or "Nothing new.". A first sign-in in a browser that held nothing shows neither. It runs by itself only where it costs no prompt: at unlock and sign-in. Never on a timer.
- "Save" at the top, while the passkey's stored list is behind this browser: one prompt that writes the whole list ("Saved" after). A publication that waits for a signature (a rename, a deleted entry) shows "Sign" on its heading, one prompt on the identity passkey ("Signed" after).
- "Drafts": work in progress, most recent first: title, a few words, last edited. A draft that says exactly what one of its publication's entries says (same title, same compiled document) is not listed here; it is that entry. Editing it brings it back here. With no drafts and at least one publication, the heading is left out; with none at all it reads "No drafts".
- Each publication: its strip in its own look and with its own mark is the heading, with a settings button. Then its entries, newest first ("No. 3 · title", date), divided by hairlines, each opening its issue in a new tab when its row is clicked (owner, 2027-01-01: "clicking an issue does nothing"), with one visible action, Copy link, and a "More" menu with Open, Download file, "Write a new entry from this" when a draft still says exactly what that entry says, and "Delete". "Delete" asks "Delete “{title}”?" with "Delete" and "Cancel"; its "Delete" is one passkey prompt that signs the deletion and writes the passkey, prepared before the button is enabled, and a cancelled prompt deletes nothing (DESIGN 29.6, MP2-216). A publication with no entries reads "No entries". Open is a link to exactly the address Copy link copies. Its notes (the "Sign" button, "Open its newest link", "No. 2 is now No. 3", the last result) wrap under the heading and never clip.
- After publishing, "Done" comes here. The new entry is at the top of its publication with a "Just published" chip, no motion. It stays marked until the writer opens a draft.
- "New publication", a quiet text button after the last publication.
- No footer. The page's bottom padding includes the safe area, so nothing sits under Safari's toolbar.
- **Remove from this browser** (menu) removes the open publisher. While other publishers are held its dialog is "Remove this publisher?", "Its drafts and publications in this browser are deleted.", with "Back up", "Cancel" and "Remove": the publisher's data and keys here go, the others stay as they were, and the gate says "Removed.". With no other publisher here it is the flow below. The gate's quiet "Remove everything from this browser" is that flow for every publisher.
- **Removing everything** is one flow. Its dialog is "Remove Studio from this browser?" with one line: "Drafts here are deleted, and publications stay on your passkey." When the passkey's stored list is not current, or a publication waits for a signature, the line is "Your passkey does not hold everything here. Save or back up first." The buttons are "Back up" (quiet; not on the locked gate), "Cancel" and "Remove" (red). While another Studio tab is open, "Remove" says "Close Studio in other tabs to continue." and issues nothing, so Cancel always works. Removing deletes the databases and Studio's keys in localStorage and sessionStorage (including what the passkey brought at sign-in), then shows the gate (screen 0) saying "Removed.".
- **Delete account** (menu only, under "Remove from this browser", owner, 2026-11-23: "users need a way to delete their passkey from withing the app (delete account)"). One dialog, "Delete your account?", with two sentences: "Studio deletes your drafts and publications in this browser and asks your device to delete your passkey. Without the passkey you cannot publish as this account again, and links you shared keep opening." The buttons are "Back up" (quiet), "Cancel" (focused when the dialog opens) and "Delete account" (red, with the passkey icon). "Delete account" makes 1 passkey prompt, prepared when the dialog opens and the first thing the tap does (owner, 2026-11-23: "Yes, it should require auth with a passkey"). The prompt signs the passkey's own deletion for the usage counts (DESIGN 30.1) and writes nothing. A prompt that does not sign, whether cancelled or because the passkey is gone from the device, deletes nothing: the dialog says "Nothing was deleted. Try again, or remove Studio from this browser." and shows a "Remove from this browser" button, which opens that dialog and needs no passkey. While another Studio tab is open, the dialog says "Close Studio in other tabs to continue." and its button is off, so nothing is prompted or signalled. After the prompt Studio removes this publisher's data from this browser as "Remove from this browser" does (the others stay), then calls `PublicKeyCredential.signalUnknownCredential({ rpId, credentialId })` once for every passkey of this publisher that this browser made, active and removed, catching each failure (DESIGN 33.7). It writes no empty value to the passkey: a write reaches only the passkey on this device, and a provider that honours the signal deletes the passkey with its value. The gate then says, for that page load, "Account deleted here. Your device was asked to delete the passkey." when the method exists, every passkey of the publisher was made here and every call resolved, else "Account deleted here. Delete the passkey in your device's passwords settings." A resolved call proves only that the device was asked, so no line says the passkey is gone. The gate offers "Create a passkey" first. Links already shared keep opening and nothing recalls them; other browsers signed in with the passkey keep their copy until they next use it; a passkey on another device that this device's provider does not sync is not reached.
- **Passkey names.** A passkey is named for its publisher, as typed on the gate ("Publisher name"), with " · 2" when this browser already gave that name to another publisher. A passkey added later takes the publisher's name; where this browser knows none, "Add a passkey" asks it first. Where the browser can tell the provider (`signalCurrentUserDetails`), the Passkeys dialog shows "Publisher name" with "Rename". The dialog lists the passkeys as "This browser" and "Passkey 2"; names wrap; none is cut. Passkeys made before this build keep their minute names.
- **Delete a publication** is in its settings: "Delete publication" opens "Delete “{title}”?" with its entry count ("12 entries"). A published publication's deletion is one prompt on the identity passkey that signs its closing; one never published is deleted with no prompt. The publication and its drafts leave this browser; other browsers lose it at their next check. Entries already shared as links stay valid. Cancel returns to the form with focus on "Delete publication".

#### 5a. Home with one identity passkey

One identity passkey signs every publication and stores the list of publications and their newest entries (DESIGN 27). Home shows its state as labels and buttons, never a paragraph. Strings are in `apps/web/src/studio/notices.ts`.

- **A passkey that stores something:** sign-in or unlock lists it at once. A passkey that stores nothing and a browser that holds nothing meet the naming screen (0a); entries come from "Open a link" or "Restore" in the menu.
- **Lines:** "Updated from another browser", "Nothing new.", "This browser cannot save to your passkey. Keep a backup.", "This passkey cannot store publications. Keep a backup.". A refused read keeps the same button. Over another publisher's value, Replace reads "Replace anyway" and asks "Replace anyway?" ("This passkey holds another publisher.") before its confirmation.
- **Open a link:** a dialog with one field, "Choose a file", "Cancel" and "Open". A link that is not a manifest.page link is refused at the field: "This is not a manifest.page link.". The first adoption says once: "Entries published elsewhere after this link are missing." A publication that needs its newest link shows "Open its newest link" with its own "Open a link".

### 6. Settings (per publication, from home)

A page of its own, `/settings?publication=<id>`, opened from home and left by Back, Cancel or the browser's Back (owner, 2027-01-01, of the dialog it was: "the modal is still too small, which forces a scrolling column / i absolutely hate modals that force embeded pages like this"). Top to bottom: the publication's name as the title; name, description and when new issues expire; the look; "List of issues" for an account that may make short links; the Publication ID and "Delete publication", which asks in a small dialog. The page scrolls as a page, and "Cancel" and "Save" stay at the foot of the window. The live page stands beside the fields where the window has room, and stays above them where it has one column. Opened as "Look" from the writing page, Preview or Publish it shows the look alone (`&show=look`), and leaving it returns there. The list of issues changes at once, with its own prompt; Save has no part in it.

Name (refused if another publication has it), description, expiry default, look (the same chooser as screen 3), and, once an entry is published, "Applies to new entries.". For a published publication "Save" reads the passkey first, then "Sign" signs the new settings. "Delete publication" (screen 5). The identity's passkeys are in the account menu's Passkeys dialog: the list, "Add a passkey" (four prompts, each its own button named for its step; the last writes the stored list to the new passkey so it signs in on its own), "Remove" on each but the last, and under a list of one the quiet hint "Add a second passkey as a spare.".

## Reader

### 7. An entry's page (`/read#…`)

Top to bottom:

- The shared site header (see "Every page" below), outside the publication's sheet: the lockup at the left, and at the right one "More" button holding Copy link, Download file, Print and Display (text size, colors, contrast). Owner, 2026-11-23: "the controls here (copy, print, etc) should be in a menu, top right". Nothing sits on the sheet itself, and there is no floating pill.
- The sheet, in the publication's look: the masthead (the publication's mark and name), "No. 3" and the date as a small line, "Expires <date>" where the entry has one, the title as the largest text on the page, then the body.
- Closing line: a check mark and "Signature valid", with the short fingerprint, as one small line. It opens Details: the fingerprint, what the check does and does not prove, and the technical details.
- One quiet line, "Published with manifest.page", linking to the site. An entry page has no other footer.

A link holds one entry, so there is no list of other entries. While checking, the page shows one word, "Checking". Nothing from the entry appears before the check passes. A failed check shows a plain page in the site's own look: what happened as a title, what to do as the next line where there is something to do ("This link is incomplete", "Ask for the whole link."), "Download file" and "Open a file", and the code inside Details. An entry past its date shows one line, "This entry expired on <date>."

### 8. Opening a file (`/read` with nothing)

The site's own look: one button, "Open a file". There is no field to paste a link into; a link is opened from the address bar. A paste field is listed as a larger change in `copy-audit.md` (F26).

### 9. Library

Cut by the owner on 2026-11-22. There is no library, no saved collection and no "Save" control.

### 10. Print (`/print#…`)

The site's own look around a large sheet preview, on A4.

- Header: Back first, then the lockup; Export and Print at the right.
- Under it: the publication's name, the entry's title and "Signature valid" with the short fingerprint; the sheet; the view control (Sheet, Pages, Plot); and one summary line ("A4 · Mini · 8 pages on 1 sheet · one-sided"), which also shows what just happened for a few seconds ("The print dialog opened.", "Saved …").
- "Options" opens a panel for format, style, fold and cut marks, the plotter and the rest. It starts under the header and is not modal, so Export and Print stay usable while options change. "Steps" holds the folding steps and the test sheet.
- A problem shows as one line with what to do: an entry that does not fit offers the formats that do; an image that may print soft keeps Print off until "Print anyway".

## Every page

One shell from `@manifest/brand` (`shell.css`, `shell.ts`) on every page of both origins (owner, 2026-11-23: "we still have different headers and footers across all these pages, we need to be consistent").

- Header: one height, one rule under it, one container width and side padding. The lockup sits at the left, one size, and is always a link to the reader's home; on Studio it carries the "Studio" label. A page with a way back (print, the writing page, Preview) puts it first. The right slot, at the container's edge, holds that page's controls: Docs and Studio on public pages, "More" on an entry, Export and Print on print, Docs on the gate, New draft and the menu on home, the mode control and Publish on the writing page.
- The writing page and Preview keep the canvas bare: the same slots at the same edges, with no rule and no lockup.
- Footer: Docs, About, Privacy, Contact, on every page except the writing page, Preview and print (the canvas and the sheet run to the edge) and an entry page (its own line).
- Head: one component sets the icons, the web manifest, the title, description and canonical link, and the share tags on public pages. Studio, `/read` and `/print` carry generic tags only and are `noindex`: an entry lives in the URL fragment, and nothing from it goes into a tag.
- Forms: one set of styles in `@manifest/brand` (`forms.css`): the label above its control, 44 px controls, 16 px text, and an error line directly under the field.

## Site pages

Home, docs, about, privacy, contact: the site's own look in the shared shell, compact headings.

## What stays invisible unless asked

Fingerprints, hashes, revisions, snapshot and catalog terms, byte counts, error codes. Each is reachable in a "Details" disclosure where the spec requires it to be reachable.

## Engine decisions the screens rest on

- **A draft with no publication.** A project can exist with no publisher (MP-LOC-001 already says so). A draft's publication is optional: `draft.create` accepts `publicationId: null`, and `draft.write` accepts an optional `publicationId` that binds an unpublished draft to a publication, or moves it to another one. `edition.prepare` on an unbound draft fails with a structured error. One draft store, one autosave path. This is an amendment to the API schema and is recorded as a declared deviation in the core fixtures.
- **First visit.** The gate comes first. No project exists before a passkey succeeds: creating or finding the publisher at the gate makes the project (or uses the one already in this browser). A browser with no named publication then names the first one (screen 0a), and only then is a first draft made, already bound to it. A draft's publication is still optional in the engine, for older drafts.
- **One renderer for an edition's content.** `@manifest/reader` owns the function that turns the compiler's inert tree into DOM. Studio passes it to the editor for Preview and uses it for the published card. The editor keeps no copy.
- **One look.** The `publication` part in `@manifest/brand` is the only place the palettes, typefaces and layouts are styled. Preview, the published card, the look chooser and the reader page all use it.
- **Blocked publishing.** `edition.prepare` returns its blockers as data (state `blocked`, each blocker with its place in the text). The publish dialog shows them in place of the button.

## Signing outside the browser (owner direction, 2026-11-22)

The owner: "we should be able to do this purely with webauthn for browser native passkeys and then the ios app eventually can use a browser login with token handoff".

- Every signature is made by a passkey as a WebAuthn assertion. No protocol change.
- Decoupling signing from the site is still a goal (owner, later the same day: "The cli should be able to use the passkey on its own"). The command-line tool gets a real passkey path that needs no running website: a small signed helper for the platform passkey, or a hardware security key. It follows the website work.
- Other clients (the iOS app later, the command-line tool) prepare an edition locally, then open a Studio sign page with the prepared commitment. The page shows what is being signed, asks the passkey, and hands the signed proof back to the caller. There is no account and no session: what is handed back is the proof for that one commitment.
- The sign page is website work and follows the Studio rebuild. The iOS app stays parked until the site is done.
