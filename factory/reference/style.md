# House style for words

For every string a person reads: Studio, a publication's page, print, the public pages, the docs, errors, the `manifest` command's output. Written on 2026-11-23 from the sources in the last section, not from recall.

## Precedence

1. **The brand guide** (`manifest.page Brand Guide.html`). It sets the name `manifest.page`, the wordmark, the mark and the type. It sets no voice, and its taglines describe another product; do not reuse them.
2. **The owner's standing rules** (`design-direction.md`): "we are still so so so copy heavy", "the docs exist for a reason", screens do not explain the product, labels over sentences, far less copy.
3. **Apple's HIG writing guidance**, for screens.
4. **Google's developer documentation style guide**, for docs.

On a screen the first fix is to cut the text. Reword only what has to stay. Google's guide never adds words to a screen: its "be conversational and friendly" and "provide context on the page" apply to docs only. A screen that needs a paragraph gets a link to the docs or a redesign (HIG: "use that as an opportunity to rethink the interaction").

This file replaces the word list in `worker-brief.md` line 18.

## One name per thing

| Say | For | Never, on a screen or in a how-to |
| --- | --- | --- |
| publisher | Who publishes: a name and the passkeys that sign for it. One browser can hold several. The owner's order (2026-11-25): "Publisher > Publication > Issue" | user, author, identity, account. In Studio the person is "you". "account" stays only in **Switch account** and **Delete account**, which the owner chose |
| publication | A publisher's named set of issues with one look | catalog, zine (as a noun for the thing in Studio), project |
| issue | One published piece of writing in a publication. Numbered "No. 3" | entry, edition, post, snapshot, "Edition 2 of 2" |
| draft | Writing not yet published | unsigned edition, preparation |
| passkey | What signs and what unlocks Studio | identity key, identity passkey, credential, authority, signer, key history |
| link | The address that holds an issue | bundle, pack, URL (in prose), payload |
| file | A `.manifest` file | blob, bundle |
| backup | The file **Back up** saves | project export, `.manifest-project` (except once, as the file's name) |
| Studio | Where you write. No article | the studio, the editor, the app, workspace |
| this browser | Where drafts are stored | workspace, project, local storage, IndexedDB |
| fingerprint | The publisher's short code | publisherId, key ID, hash |
| Publisher ID, Publication ID, Issue ID | The whole identifiers, each with **Copy** (DESIGN 34.9) | publisherId, edition hash |
| sign in | Use a passkey that already exists | log in, login |
| delete | Remove for good | close, retire, destroy |

Also never on a screen or in a how-to: head, revision, delegation, proof, Merkle, tree, hash, ceremony, value, record, format or version numbers.

Reference pages for developers (`/docs/format`, `/docs/api`, operations.json) use the protocol's names where the protocol requires them: `edition.publish`, `publisherId`, head, record. Define each once, in terms of the words above ("an edition record holds one issue"), and write the sentences around them in the words above.

## Rules

| Rule | Before, from this site | After |
| --- | --- | --- |
| **Second person.** The reader is "you". No "we". The software is named: "Studio", "the page" | "A person publishes from the Publish dialog" | "You publish in Studio" |
| **Present tense.** No "will" for what happens every time | "This page will tell you what to include." | "This page says what to include." |
| **Active voice.** Name who acts | "The credential operations are not built." | "This build does not run the credential operations." |
| **Sentence case** for every heading, button, label and title | "JSON Schemas" | "JSON schemas" |
| **Task headings in how-tos** start with a plain verb, not "-ing". Concept headings are noun phrases | "Where drafts live", "Passkeys" | "Move to another device", "Back up your drafts" |
| **Numbered steps, one action each**, each starting with a verb. Say where before what | "On a new device, choose "Restore a backup" on the first screen, then unlock with a passkey" | "1. On the new device, open Studio. 2. Select **Use a passkey you already have**." |
| **Result after the step**, in the same step | "Adding asks four times: make the new passkey, confirm it…" | "3. Approve the passkey prompt. Studio lists your publications." |
| **Exact UI labels in bold**, spelled as on screen, with no "button" after them. No quotation marks | ""Back up" on Studio's home saves a file" | "Select **Back up**. Studio saves a file" |
| **Descriptive link text.** The page's title or its topic. Never "here", never a bare address in prose | "[Studio's notes](/docs#passkeys) explain how" | "see [Move to another device](/docs#move-to-another-device)" |
| **Buttons are verbs** that say what happens: verb, or verb and object | "Passkeys" (as a button) | "Add a passkey" |
| **Errors say what happened and what to do**, next to the problem. No blame, no code as the message, no "Invalid" alone | "This is not a complete edition link" | "This link is incomplete. Ask for the whole link." |
| **No "please", "simply", "just", "easy", "quickly"**, no exclamation marks, no "oops", no "sorry" | None on the site today. Keep it so | "Try again.", never "Please try again." |
| **Conditions first** | "Back up first if you want any of it again." | "To keep any of it, back up first." |
| **Lists**: numbered for a sequence, bulleted for the rest, a table or term list for pairs. Items are parallel | A paragraph listing five commands | One bullet per command |
| **Dates**: "November 23, 2026" in prose; `2026-11-23` in data and tables; never `11/23/26`. On a screen, the browser's locale format | "No. 3 · 21 November 2026" is right on a screen (locale format) | In docs: "November 21, 2026" |
| **Numbers**: numerals for anything counted or measured ("2 prompts", "3 images"); commas in thousands; a space before the unit. Screens and how-tos round ("512 KB"); reference gives the exact value once ("524,288 bytes") | "Adding asks four times", "about 1777 characters" | "4 prompts", "about 1,777 characters" |
| **No directions or gestures.** Not "above", "below", "on the right". Not "click" or "tap": docs say "select"; a screen needs no verb for its own buttons | "Copy the selected link below." | "Copy the selected link." |
| **No promises.** Describe what is built. No "yet", "soon", "currently", "for now" | "Not built yet", "refused for now" | "Not built", "refused" |

## Lengths on a screen

These are house rules. HIG gives the principle ("Check each word to be sure it needs to be there"), not the numbers.

| Element | Length |
| --- | --- |
| Button | 1 to 3 words, verb first: **Publish**, **Copy link**, **Sign again** |
| Field label, menu item, tab | 1 to 3 words, a noun. No colon, no full stop |
| Dialog or page title | Up to 5 words. Never repeated in the body |
| Supporting line | One sentence, up to 12 words, only where an action cannot be undone or will surprise |
| Error or status | Up to 2 short sentences: what happened, then what to do. "Saved" needs no sentence |
| Empty state | One line and one button |
| Placeholder | An example ("Field Notes"), never an instruction |

A screen states what a passkey prompt is for once, on the button that opens it (**Sign and publish**). It does not count prompts or explain passkeys.

## Docs

- Put the answer first. A page opens with what the reader can do there, not with what the page is.
- A how-to is a task heading, one sentence of context, then numbered steps. A reference is a table or a term list.
- Sentences stay under 26 words. One idea per paragraph, its point in the first sentence.
- Code, file names, operation names and what you type are in `code font`. UI labels are **bold**.
- Each page has one `h1`, and headings do not skip levels. No link in a heading.
- Explain a term where it is used instead of linking away, and link to the same place once per page.
- Say what a check proves and nothing more: "the signature is valid for the publisher with this fingerprint".

## Sources

Fetched on 2026-11-23.

- Google developer documentation style guide: [highlights](https://developers.google.com/style/highlights), [tone](https://developers.google.com/style/tone), [person](https://developers.google.com/style/person), [tense](https://developers.google.com/style/tense), [voice](https://developers.google.com/style/voice), [headings](https://developers.google.com/style/headings), [procedures](https://developers.google.com/style/procedures), [UI elements](https://developers.google.com/style/ui-elements), [link text](https://developers.google.com/style/link-text), [lists](https://developers.google.com/style/lists), [dates and times](https://developers.google.com/style/dates-times), [numbers](https://developers.google.com/style/numbers), [accessibility](https://developers.google.com/style/accessibility), [word list](https://developers.google.com/style/word-list).
- Apple Human Interface Guidelines: [Writing](https://developer.apple.com/design/human-interface-guidelines/writing). Used here: "If you can use fewer words, do so"; label buttons and links with a verb; avoid "we"; say what someone can do to fix an error; no "oops"; give an empty screen a next step; describe a setting by what it does when on; show an example in a field.

Where this file is stricter than both (no gesture verbs, the lengths, no "sorry"), it is the house rule.
