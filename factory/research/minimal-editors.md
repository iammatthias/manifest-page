# Study: minimal and account-free publishing tools

Researched 2026-11-21. Telegraph, Write.as, Rentry, txt.fyi and itty.bitty were driven live in headless Chromium at 1280 and 390 wide, with nothing published. Bear Blog and WriteFreely were read in source. Bear Blog's live editor sits behind a bot check, so its editor views are reconstructions from its repository's templates. Selected screenshots are in `factory/research/shots/`. The full notes, sources and remaining screenshots are in the session scratchpad under `research/minimal/`.

## At a glance

| Tool | Screens before the editor | Identity asked | Clicks from finished text to published | Controls on screen while writing | Preview | Words a writer must learn |
| --- | --- | --- | --- | --- | --- | --- |
| Telegraph | 0 | Never | 1 | 1, plus a 6-button popup on selection | None: the editor is the published layout | 3 |
| txt.fyi | 0 | Never | 1 | 2 | None | 1 |
| Rentry | 0 | Never (optional edit code at publish) | 1 | 7 | A tab | 3 |
| itty.bitty | 1 | Never | 0: the link exists as soon as text does | 6 | An iframe of the real page | 2 |
| Write.as | 0 or 1 | Never, for anonymous posts | 1 | 5 | A modal | 4 |
| Bear Blog | 4 | Email and password before writing | 1 | 8 | A popup in the blog theme | About 17 across the dashboard |
| Mataroa | 3 | Username and password before writing | 1 | 4 | None | 4 |
| Studio, first build | 1, with 2 passkey prompts | Before writing | 3 | 19 | One of three modes | About 12 |

## Findings

1. **The first screen accepts writing** in Telegraph, txt.fyi, Rentry and Write.as ("You'll see our editor screen first, every time you open the app."). The tools that ask for identity first are hosted blogs that give each writer a subdomain. A Mataroa user: "I would like to try writing a post before signing up."
2. **Bear Blog's editor is simple, not its path.** The editor has a `title:` line, a plain textarea and 8 controls with no toolbar and no site navigation. Getting there takes 2 signup forms and 6 inputs. After Publish it returns to the editor and never shows the link.
3. **Publishing is one click on a verb.** No studied tool has a review dialog.
4. **Controls on screen while writing number 1 to 8.** Formatting is typed Markdown or appears on selection. None keeps a formatting toolbar visible.
5. **The title is part of the text** in every tool but Mataroa.
6. **At most one view besides the editor.** No tool has three modes.
7. **Proof of authorship is created at the first publish, silently**: Telegraph's cookie, Write.as's local token, Rentry's optional edit code. Recovery is a later opt-in step. Write.as says plainly that an anonymous post can be edited "from the same device you created it on."
8. **Settings sit behind one disclosure**: Bear Blog's "Example attributes", Rentry's "+ Metadata", itty.bitty's title popover.
9. **The link is handed over as the page you land on** in Telegraph, Write.as and Mataroa. itty.bitty, the only other tool that stores the page in its link, shows the link and a live byte count all the time.
10. **Write.as is the nearest model for publisher, publication and edition.** Every piece defaults to "Anonymous", and the choice of blog sits in a "Publish to..." menu at publish time. No studied tool makes a first-time writer choose a level of a hierarchy before writing.

## Makers, in their words

- Telegram on Telegraph: "there's no need to log in or navigate menus. You just open telegra.ph, write your post, hit publish, and it's live." And: "This simplicity has its price of course."
- Herman Martinus on Bear Blog: "I had to get really good at saying no", after requests for "functional rich text editors".
- Matt Baer on Write.as: "Instead of content management, we focus on writing."
- Mataroa's FAQ: "It's part of our philosophy to enable one to just write, without giving options for design, colours, or layouts."

## Constraints that do not design away

- **A passkey signs each edition.** It cannot be silent, because the operating system shows its own sheet. It can move to the Publish click, where it doubles as the confirmation. That needs spec changes: a draft stores a publication id, and a publication id is a hash of the publisher id and a seed, so a draft written before a publisher exists needs a pending publication (its seed now, the publisher filled in at enrollment).
- **No server, so drafts live in one browser.** Say it once, after the first publish, the way Write.as does, and offer export there.
- **The link contains the edition, so size matters.** One sentence makes a link of about 3,400 characters. itty.bitty's wiki lists Slack, Discord and iMessage at about 4,000 characters and Twitter at 4,088 (its approximations, not tested here). Studio's warning at 8,192 comes after those.
- **The reader is on another origin and the link is long**, so "land on the published page" does not transfer whole. Keeping the link and its size visible beside the editor fits better.

## Recommendations from this study

1. Open Studio on a blank page. Ask for the passkey at the first Publish.
2. Make Publish one control that runs the passkey ceremony. Put the review in one line beside it, with details behind a disclosure.
3. Show link length live while writing, against the places the link will be sent.
4. Eight or fewer controls on screen. Formatting on selection or as typed Markdown. One Preview toggle instead of three modes.
5. One noun for a first-time writer. Keep publisher, edition, catalog and fingerprint out of the way until they matter.

## Not verified

Bear Blog's live editor, what txt.fyi and Rentry show after publishing, on-screen keyboard behavior for every tool, and itty.bitty's per-app link limits.
