# Design direction

The owner reviewed the first build of Studio, publishing and the reader on 2026-11-21 and rejected the flow as a whole. This file holds what they said, in their words, and what follows from it. It overrides earlier interface decisions, including parts of `editor-direction.md`. A redesign replaces the page layouts. The engines under them stay.

## What the owner said

- "this whole ux / ui flow is just bad and needs a rethink"
- "study bear blog, tumblr, etc well regarded web editors for text"
- "we are using too much space with things like headings, and need to let the content speak in the editor"
- "there is some design drift, we should have shared styles"
- "I don't like how cramped the editor is on mobile, or that the editor feels like a post it note under the controls"
- "i hate this themed editor view. the editor should be pristine, themes only apply to preview and the live site"
- "ugh and then ANOTHER border when actually editing"
- "this is a bad ux and ui for publishing" (on the Review and publish dialog)
- "the reader is bad ux and ui"
- "please treat this with love and care"
- "honor the idea of a 'publication'"
- "if we carry any manifest branding across user publications it should be a small footer"
- "we're very llm slop rn" (on the copy)
- "Hmm there is no way to log back in"
- "there isnt a clear way back to a 'homescreen'. After publishing we end up back in the editor for the post that was just published, but it should really be a homepage (that menu sidebar is almost perfect for the homepage)"
- "we're also still overly text heavy in terms of documenting things in place. The docs exist for a reason (homepage, menu, etc)"

## The editor's north star

On 2026-11-21 the owner sent a screenshot of a document editor (`editor-north-star.png`) and said: "BOOM this right here, this is the goal for the editor. i get this is the artifact editor, not ours, but 100% north star right here". Model the layout and restraint. Do not copy that product's icons, wording or branding.

What it shows:

- A plain page. No card, no border, no header bar, no sidebar. Text sits directly on the ground.
- A large display-serif title as the first line, then a small byline line, then body text in a readable sans, in one centred column of comfortable width with generous space above.
- Top left: one small square button that opens the outline or navigation. Nothing else.
- Top right: one small control showing the current mode ("Editing") with a menu.
- Bottom centre: one small floating pill with about six icon tools.
- Everything else is the writing.

For Studio that maps to: top left opens the shelf (publications and drafts); top right shows the mode (Writing, Preview, Markdown) with Publish beside it; bottom centre holds the few formatting and insert tools the Markdown dialect has; nothing else is on screen.

## Rules that follow

1. **The writing view is a clean page.** No theme, no card, no border, no focus box, no label row. Text on the plain ground, controls out of the way. On a phone the writing fills the screen.
2. **Theme belongs to the publication's public face.** Preview and the reader page show the publication's look. Studio's own chrome never does.
3. **A publication is the thing people make and read.** It has a name and a look that its maker chose on purpose. It is never "Untitled publication" by default on a public page. Its pages are its own: the reader page is the publication's page, with the publication's masthead, and the edition's title and text as the content.
4. **manifest.page stays in the background on a publication's pages.** At most a small footer. No site header, no surface label, no row of app buttons above the edition.
5. **Publishing is one decision, not a report.** The writer confirms what is going out and where. Fingerprints, revisions, hashes, sizes and catalog internals stay out of the way unless something blocks publishing or the writer asks for details.
6. **Verification is quiet and exact.** The reader page states that the signature is valid for a publisher, in one small line, with details on request. It never claims more than the signature proves.
7. **One shared set of styles.** Tokens, type and components come from `@manifest/brand`.
8. **Plain words.** The unslop rules apply to every string.
9. **Screens do not explain the product.** A screen shows its controls and its content. Explanations live in the docs, the site's home page and menus. Keep one short line only where an action cannot be undone or will surprise. Labels over sentences. Errors stay specific.
10. **Studio requires a passkey.** A person creates or uses a passkey before anything else in Studio, unlocks with it each browser session, and can lock it. (This replaces the earlier write-first rule; the owner said "the studio should require a passkey".)
11. **Studio has a home page.** Drafts and publications with their editions, one clear way back to it from the editor, and publishing ends there.

## What was wrong with the first build, screen by screen

| Screen | Problem |
| --- | --- |
| Studio home | A wall of explanation and two passkey prompts before any writing. |
| Writing surface | A themed card under floating controls, with a label row, an accent band, a second box on focus, three modes and a row of pills. |
| Review and publish | A table of ten internal facts: fingerprint and full id, draft revision, "Follows", "Source", "Shared as", link length in characters, compressed size. The publication was "Untitled publication" because nobody asked for its name. |
| Share panel | A raw link in a box. |
| Reader page | The manifest.page header with a READER label, then a status line, then three app buttons, then the publication name set larger than everything, the edition's title as a small caption, a publisher line, the text, a monospace colophon, and a catalog block. The edition's own title and text were the least prominent things on the page. |
| Returning | No way to get a publisher back in another browser (passkey sign-in has since been added). |

## Hard constraints the redesign must keep

- A passkey signs each edition. The reader's browser verifies before showing anything.
- No server stores content. Drafts and editions live in one browser unless exported or re-opened from their own links.
- A link contains the whole edition, so size limits are real and must be reported when they block publishing.
- The reader page must expose the publisher fingerprint and the full verification details on request, and must distinguish editions that arrived from editions that did not.
- Accessibility requirements in the spec stay: keyboard operation, 44 px targets, reflow at 320 px, a first-class plain text path for writing.
- Where the spec's wording forces something the owner has rejected, the change is an amendment the owner approves, recorded in `factory/amendments.md`.

## Process

1. The studies are done (`factory/research/`).
2. The owner delegated the flow on 2026-11-21 ("you can use your fable judgement for the flow inspired by ghost, etc"). The screen-by-screen design is `flow.md`. Build from it. Do not stop to offer alternatives for the owner to pick.
3. Pages are rebuilt on the existing engines with parts from `@manifest/brand`. Each rebuilt screen is posted to the owner as screenshots.
