# Docs map

How the public documentation is organized, and why. Words follow `style.md`.

Written on 2026-11-23 and condensed the same day, after the owner followed the reader's "What this proves" link to a page that sent them to another page: "We should avoid repetitive docs like that and condense where possible." Earlier: "the about and privacy pages are up their own ass, and need to state things plainly and to the point. way too verbose. docs too."

The tree lives in code in `apps/web/src/docs/tree.ts`. The routes, the service worker's stored pages, the navigation, the `/docs` index, `llms.txt`, the sitemap and the tests all read that one list. To add a page, save its Markdown file, then add its path to the tree. To remove one, take its path out of the tree, then delete the file.

## Rules

1. **A link lands on the answer.** A link from a screen or from another page goes to the page or heading that answers the question in full. Nothing essential sits behind a further link.
2. **A concept is explained once.** Other pages link to that place with a few words. They do not restate it. A one-sentence warning at the point of action is not restating: "Deleting an issue does not take back its link."
3. **Fewer pages.** A new topic is a heading on the page a reader already opens for that job. A new page needs a question no existing page answers.
4. **Lead with the answer.** Short declarative sentences. Headings that name the task or the question. Steps as numbered lists, one action each, with the result in the same step.
5. **What to do and what is true.** How the system works belongs in the reference, in `/docs/format`. A guide keeps every limit and warning a person needs.
6. **No onward-link sections.** No "Next steps" or "Related pages". The navigation lists the pages, and each page has previous and next links.

`bun factory/docs-graph.ts` checks rules 1 and 2. It lists each link from a product screen with where it lands, fails on a link that lands on a place that mainly links on, and reports pages that repeat each other, pages under 120 words and pages nothing links to. A place that links on by design is named in the script's `BY_DESIGN` table with its reason. Today that is `/docs`, the list of pages.

## Who reads the docs

| Reader | Comes with | Opens |
| --- | --- | --- |
| A person publishing with Studio | No sign-up, a device with passkeys | `/docs/publish`, then the guide named for the task |
| A reader who received a link | A link or a `.manifest` file, perhaps a question about **Signature valid** | `/docs/signatures` from the issue's details, `/docs/read` |
| A developer or agent | A terminal or a script | `/docs/agents`, then `/docs/sdk` and `/docs/api` |
| Someone checking the format | Time and suspicion | `/docs/format` |

## The tree

20 documents: 16 in the tree, and `/`, `/docs`, `/about` and `/contact`.

### Guides

| Path | Title | Covers |
| --- | --- | --- |
| `/docs/publish` | Publish an issue | Make a passkey, write, publish, share the link or the file, what expiry does, correct, delete |
| `/docs/images` | Add images | Add an image, choose a treatment, use an image from another site |
| `/docs/publications` | Change or delete a publication | Start another, change name, description, expiry and look, sign a change, list issues at a short link, delete |
| `/docs/devices` | Move to another device | Sign in elsewhere, what the passkey stores, keep two devices in step, start from a link, back up, restore |
| `/docs/passkeys` | Manage passkeys and publishers | Add and remove a passkey, rename, lock, switch, remove a publisher from a browser, delete one |
| `/docs/read` | Open a link or a file | The reader's guide: open, compare fingerprints, keep, print, display, errors |
| `/docs/agents` | Publish from the command line | Install `manifest`, publish, approve, check, every command, exit status, where the key is kept |

### Concepts

| Path | Title | Covers |
| --- | --- | --- |
| `/docs/links` | What a link holds | The issue travels after `#`, who can read it, what cannot be undone, length, short links, files, what works offline |
| `/docs/signatures` | What a signature proves | The one claim, what it does not prove, comparing fingerprints, what the page checked, passkeys and software keys |
| `/privacy` | Privacy | What stays on the device, what the passkey holds, what the server sees, what it keeps for short links, what the usage counts send |

### Reference

| Path | Title | Holds |
| --- | --- | --- |
| `/docs/format` | Link format | The checks a page makes, the encodings, records, identifiers, the tree, passkey proofs, the content policy |
| `/docs/limits` | Limits | Every size and count limit |
| `/docs/errors` | Error codes | The codes a publication's page and the command report |
| `/docs/sdk` | Operations | How to call an operation, and the list |
| `/docs/api` | Operation reference | Generated: every operation with params, result and example |
| `/docs/site` | What the site serves | Pages as Markdown, `llms.txt`, the JSON schemas, methods, what the server does not do |

## Links from the product

| From | Goes to |
| --- | --- |
| **What this proves**, in an issue's details (`packages/reader/src/mount.ts`) | `/docs/signatures` |
| **Docs**, in every header, the footer and Studio's menu | `/docs`, the list of pages |
| **About**, **Privacy**, **Contact**, in the footer | `/about`, `/privacy`, `/contact` |
| `manifest` with no command, its usage text (`packages/cli/src/cli.ts`) | `/docs/agents` |

## What the condensing merged

33 documents became 20 before the first deploy, so no removed path has a redirect.

| Removed | Now |
| --- | --- |
| `/docs/get-started`, `/docs/expiry` | `/docs/publish` |
| `/docs/backup`, `/docs/passkey-storage` | `/docs/devices` |
| `/docs/lock` | `/docs/passkeys` |
| `/docs/print` | `/docs/read#print-the-issue` |
| `/docs/offline` | `/docs/links#what-works-offline` |
| `/docs/checks`, `/docs/records`, `/docs/proofs`, `/docs/content-policy` | `/docs/format` |
| `/docs/cli` | `/docs/agents#commands` |
| `/docs/schemas` | `/docs/site#json-schemas` |
| `/about#what-a-signature-proves` | `/docs/signatures` |

The four format pages linked to each other in a ring, so a reader checking one rule opened all four. They are one page with a heading per topic. `/docs/limits` and `/docs/errors` stay apart because each is a lookup that other pages and the screens point to.

## Navigation

- Every docs page shows the whole tree, grouped by kind. At 960 px and wider it is a column beside the text. Under that it is one closed line, **All docs**, that opens the tree. Neither uses a script.
- Under the text, each page links to the previous and next page of its group.
- `/docs` lists every page with its description, grouped by kind. `llms.txt` lists the same groups.
- The site footer keeps Docs, About, Privacy and Contact.

## Tests that follow the content

| Test | Reads |
| --- | --- |
| Protocol error codes are listed | `/docs/errors` |
| Each protocol limit is given | `/docs/limits` |
| Every schema file is named | `/docs/site` |
| The operations list | `/docs/sdk` |
| The guide's commands run | `agents.md` (`packages/cli/test/guide.test.ts`) |
| Route, Markdown, sitemap, `llms.txt`, size checks | `tree.ts` |
| Where each product link lands | `bun factory/docs-graph.ts` |

`tests/e2e/docs-links.ts` checks on the served pages that every link to a heading names a heading that exists, and that no table is wider than a phone.
