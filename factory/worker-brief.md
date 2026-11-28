# Standing brief for workers

The owner is building manifest.page to the specification in `spec/`, as amended by `factory/amendments.md`: an account-free zine press. A passkey creates a publisher and signs editions. A share link contains the whole edition. The reader's browser verifies it before showing it. No server stores content. The owner asked for the site to be taken to feature complete without stopping.

Read `AGENTS.md`, `factory/amendments.md`, `factory/reference/design-direction.md` and the Open list in `factory/trail.md` before you start. Then read the spec chapters and requirement definitions your task names. `spec/requirements.json` holds every requirement with its acceptance text, and `spec/tasks.json` holds each task's acceptance and tests.

## Rules

- Work only in your worktree and only under the paths your task gives you. If another package blocks you, work around it inside your paths and report the defect precisely.
- `spec/` is byte-identical to the owner's archive. Never edit it. A contradiction inside the spec is a finding to report, with the choice you made.
- Never stop processes by name or pattern (`pkill`, `killall`). Other workers and the coordinator run the same programs at the same time, and a pattern kill has already terminated someone else's test run. Record the PID of each process you start and stop only those.
- Ports 8787 and 4321 belong to the owner's live preview. Never start, stop or use them. Use the ports your task gives you and stop your servers when done.
- Dependencies: pin exact versions, give the reason, and check each library's current API from its installed types and README, not from memory.
- Name the data shapes before writing logic. Model states as explicit unions, not booleans. Parse external data at the boundary and trust types inside. Keep files well under 1,000 lines.
- Core packages (`protocol`, `content`, `core`, `print`) never import DOM, IndexedDB, credential or framework globals.
- Every UI surface takes tokens, the header bar, the lockup and the mark from `@manifest/brand`. Do not restyle them or copy the hill algorithm.
- The strict content security policy applies to every page: no inline scripts, no style attributes, no injected style elements. Dynamic styles go through CSSOM `setProperty`.
- On-screen text follows the house style in `factory/reference/style.md`: its word list ("entry", "publication", "passkey", "link", "Studio"; never an engine word such as edition, head or record), its rules and its lengths. On a screen the first fix is to cut. A verification claim never goes beyond "the signature is valid for the publisher with this fingerprint".
- The owner's design feedback: headings and chrome stay small so the content dominates, a title is never repeated, and a phone screen is filled by the content with controls floating over it.
- Check every UI change at 320, 390, 768 and 1280 px wide in Chromium (`tests/e2e/cdp.ts` shows how to drive it; `CHROME_PATH=~/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`) and in Ladybird (`ladybird --headless=screenshot --temporary-profile --window-width W --window-height H --screenshot-delay 4 --screenshot-path out.png <url>`). Look at the screenshots. Fail on sideways overflow, console errors and CSP violations.
- Tests assert behavior a user or caller can observe. Synthetic keys and virtual authenticators are labelled as such and never count as real-device evidence.
- Commit in small verified steps on your branch with imperative messages. Do not push, merge or open a PR.

## Report

Lead with the result. Then: the public API or pages you added, test counts and what they prove, every spec gap or contradiction and what you chose, every new on-screen string, what is unfinished, what you could not verify, and the final commit hash.

## Use the product before you report

If your work touches a screen, a flow, or anything a writer or reader sees, create a passkey and a publication and go through it yourself. `factory/testing-a-publication.md` has the exact steps with Chromium's virtual authenticator. Report what you found as a person using it, as well as the test results.

## Browser debug ports

The journeys in `tests/e2e/` start Chromium on fixed debug ports. Two checkouts running them at once collide. Set `CDP_PORT_OFFSET` to a number only you use (your Worker port minus 8000 works: 796 for port 8796) whenever you run them, and use `debugPort()` from `tests/e2e/cdp.ts` in any new script.

## Work directly in the main checkout (owner, 2026-11-23)

Nothing is deployed. The owner said: "I'm fine with all work happening in parallel on main so we can move fast and take advantage of hot reload in astro", and then, when work was still arriving through branches: "i thought we had agreed to make all changes like that on main to take advantage of hot reload". So there are no worktrees and no branches. This overrides the "Work only in your worktree" and "Do not push, merge" rules above.

- Edit files in `/Users/iam/Developer/manifest-page` itself, on `main`. The owner watches the Astro dev server on port 4321, which reloads on every saved file, and the built preview on 8787, which rebuilds on every commit. Your saved edit is visible to the owner at once, so save only things that leave the page working. Keep a broken intermediate state in your editor buffer, not on disk; make each save a coherent step.
- Other workers edit the same checkout at the same time. Touch only the files your task names. Before editing a file, read it fresh; never write a whole file from an old copy. If a file you need is being changed by someone else (it differs from HEAD and you did not change it), work around it or wait, and tell the coordinator.
- Commit small and often, and only your own files, always by path in one command: `git commit -m "..." -- <the paths you changed>` (after `git add` for a new file). The index is shared, so a plain `git commit` sweeps in whatever another worker has staged; that happened on 2026-11-23 (commit 3e89e99 carries another lane's 21 files under an unrelated subject). Never `git add -A`, `git add .` or `git commit -a`. Helpers you spawn follow these rules too: put them in each helper's brief. Never stash, reset, checkout, restore, rebase or clean: those destroy other workers' unsaved work. If `git status` shows files you did not touch, leave them. Push after each commit with `git push -q origin main`; if the push is refused, stop and tell the coordinator. Never pull, and never use `--autostash`: a pull with autostash stashes every worker's unsaved edits.
- Do not run `bun run build` or `astro build` in the main checkout: the preview watcher owns `apps/web/dist`. Do not start or stop anything on 8787 or 4321.
- Testing: unit tests and `bun run check` run in the main checkout as usual. For browser journeys, commit, wait for the watcher to serve your commit (`tail -2 /tmp/manifest-preview-watch.log` shows "serving <hash>"), then run only the journeys that exercise your change against the owner's preview with the default `BASE_PORT` (8787) and your own `CDP_PORT_OFFSET`. The journeys use fresh browser profiles and leave nothing on the preview. For a quick look while editing, use the dev server at `http://studio.manifest.localhost:4321/` and `http://manifest.localhost:4321/`.
- If your change would break another worker's area (a shared type, a renamed export, a changed test helper), fix their call sites in the same commit or tell the coordinator first.
- The full verification (`factory/verify.sh`) is the coordinator's job at checkpoints. Say in your report which checks you ran.

## Modern web guidance (owner, 2026-11-24)

The owner installed the `modern-web-guidance` skill and invoked it for this project. Before writing or changing any web UI, CSS, or client-side script, search it and read the guides that match, then build to them:

```sh
npx -y modern-web-guidance@latest search "<two to five words naming one capability>" --skill-version 2026_11_16-268fb9ea
npx -y modern-web-guidance@latest retrieve "<id>[,<id>]"
```

- Search one capability at a time, in generic words ("confirmation modal dialog", "layered shadows", "passkey reauthentication"), not product or framework names. Retrieve the matching guide and any discipline guide that applies (`accessibility`, `css`, `html`, `forms`, `security`, `performance`, `passkeys`).
- The guides assume Baseline Widely available features need no fallback. For anything newer, follow the guide's fallback. This project's browsers are current Safari on iPhone and Mac, and current Chrome.
- The passkey guides assume a server that stores accounts. This product has no server store: take their client-side rules (the JSON option parsers, the signal APIs, user verification, error handling) and say where the account-and-server parts do not apply.
- Where a guide conflicts with a rule in this brief, the strict content security policy, or the owner's stated design, the owner's rule wins; say so in your report.
- In your report, list each guide you applied by id, with one sentence on what it changed and a short quote of the rule. If you searched and nothing applied, say which topics you checked.
