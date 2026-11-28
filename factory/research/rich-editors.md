# Study: mainstream rich-text publishing editors

Researched 2026-11-21 from makers' help pages, posts and source code. The logged-in editors could not be operated. Fetched sources and maker screenshots are in the session scratchpad under `research/rich/` and are not in the repository. 104 quoted strings were checked against the saved sources by script.

## Findings

1. **Nothing is asked before the first word.** Medium creates a draft on "Write". Ghost's help says "Once the editor launches, all you need to do is start writing". Tumblr and Substack open straight into the writing page. manifest.page asked for two passkey prompts first.
2. **The title is the first line of the page, shown once.** Medium turns the first header line into the title. Ghost and Substack put a title field at the top of the body.
3. **Where the writer picks a theme, the editor stays neutral and the theme shows in preview.** Ghost's source: "Only the editor changes; the theme, the preview and the email never do." Medium writes in the published design, but Medium has one design.
4. **Markdown is a typing shortcut, not a mode.** Ghost converts Markdown as typed and pasted, and Shift-paste keeps text literal. Tumblr keeps an HTML or Markdown mode as a per-user setting behind the gear. Substack has `#`, `>` and `*` shortcuts and no Markdown mode.
5. **Inline formatting appears at the selection** in Medium, Ghost and Tumblr. Substack keeps a fixed toolbar of about 22 controls. On phones each app uses one bottom bar. Tumblr's shows block tools with nothing selected and format tools when text is selected.
6. **Ghost fades its editor chrome while the writer types** and brings it back when the mouse moves. The back link stays.
7. **Ghost's publish flow has three steps**: options (one row per choice, each showing its default), confirm (one sentence of outcome and a button that names the action, such as "Publish post, right now"), and complete (the post shown as a card). A gate appears only when the draft has a real problem, and it takes the writer to the problem.
8. **No studied editor asks for identity at publish.** Ghost re-authenticates inside the step when a session expired, then continues.
9. **Settings that are not about this publish live outside the writing view**: Ghost's post settings sidebar, Medium's three-dot menu, Substack's Settings. Medium's "unlisted" story is the nearest equivalent to an edition: anyone with the link can read it, and it appears nowhere else.
10. **Gutenberg is the counterexample**: a toolbar per block, a settings sidebar and a pre-publish panel. On 2026-11-21, 2,491 of its plugin's 3,889 ratings were one star, and the Classic Editor plugin that turns it off had "8+ million" installs. Its post-publish panel is worth keeping: "is now live." with the address and a "Copy" button.

## Rules the tools share, against the first build

| Rule | Who | First build |
| --- | --- | --- |
| Nothing asked before the first word | All four | Broke it |
| Title is the first line, shown once | All four | Title repeated in the chrome |
| Autosave with one quiet status word | Medium, Ghost, Substack | Followed |
| Every publish option has a working default | All four | Followed |
| Settings not about this publish live in a menu | All four | Mostly followed |
| Preview is a separate themed view | Ghost, Substack | Broke it: Write was themed, so Preview added nothing |
| Formatting at the selection, blocks on the empty line | Medium, Ghost, Tumblr | Broke it: fixed bottom pill |
| One writing mode, Markdown as shortcuts | Ghost, Substack | Broke it: Source was a peer mode |
| Chrome fades while typing | Ghost | Broke it |
| The publish step states the outcome in a sentence, and the button names the action | Ghost, Gutenberg | Sentence buried under seven rows |
| After publishing, show the result as a reader sees it, with one next action | Ghost, Gutenberg | Showed the raw link |
| A gate takes the writer to the problem | Ghost | Told the writer to close and reopen |

## Recommendations from this study

1. Open Studio on a blank draft with the cursor in the title. Create the publisher at the first publish.
2. One plain writing surface. Selection toolbar for inline formatting, a plus or slash on an empty line for blocks, chrome that fades while typing, and on phones one bar above the keyboard that switches between block tools and format tools.
3. Markdown as shortcuts and paste. Source view reachable from a menu, not a peer mode. Preview is one button that opens a full themed view with Publish inside it.
4. Publish as options, confirm, complete: one sentence of outcome, a button that names the action, details collapsed, gates that jump to the problem.
5. After publishing, show the edition as a card with Copy link as the primary action.

Not to copy: Substack's fixed toolbar, Gutenberg's per-block toolbars and settings sidebar, Medium's refusal to write in mobile browsers.

## Not verified

Tumblr's and Medium's live editors (bot challenges), whether Substack's editor applies the publication theme, Craft, and all phone behavior in real browsers.
