# Brief for workers

manifest.page is an account-free zine press, live at manifest.page. A passkey creates a publisher and signs issues. A link holds the whole issue, and the reader's browser checks it before showing it.

Read `AGENTS.md`, `factory/amendments.md`, `factory/reference/style.md` and `factory/reference/design-direction.md` before you start. Then read the parts of `spec/` and `factory/protocol-v2/DESIGN.md` that your task names.

## Where you work

- Work in the clone or worktree your task gives you, on its branch, and only under the paths it names. If something outside those paths blocks you, work around it and report the defect.
- Do not push, merge or open a pull request. The coordinator lands your commits on `main`.
- Commit in small steps that each pass their checks. Commit by path, and never with `git add -A`.
- Commit as `5431737+iammatthias@users.noreply.github.com`, as both author and committer. A hook refuses a push that carries a personal email.
- Never edit `spec/`. If the spec contradicts itself, report it with the choice you made.
- Do not build in the main checkout.

## Processes and ports

- Record the PID of each process you start, and stop only those. Never use `pkill` or `killall`, because other people run the same programs here.
- Never use ports 8787, 4321 or 8871.
- The browser scripts open fixed debug ports. Set `CDP_PORT_OFFSET` to a number only you use, and use `debugPort()` from `tests/e2e/cdp.ts` in a new script.

## Code

- Pin exact dependency versions and give the reason for a new one. Check a library's API in its installed types, not from memory.
- Name the data shapes before you write logic. Model states as explicit unions, and parse external data where it enters.
- `protocol`, `content`, `core` and `print` never import DOM, IndexedDB, credential or framework globals.
- The content security policy allows no inline script, style attribute or injected style element. Set dynamic styles through CSSOM `setProperty`.
- Take every token, control, bar, lockup and mark from `@manifest/brand`.

## Screens

- Words on a screen follow `factory/reference/style.md`. Cut a sentence before you reword it.
- A dialog holds one decision and never scrolls. Anything longer is a page.
- Check a changed screen at the widths `AGENTS.md` gives, and look at the screenshots. Fail on sideways overflow, a console error or a CSP violation.
- Before you change a screen, its CSS or its script, search the `modern-web-guidance` skill for the capability you need. The owner's design and the content security policy outrank a guide.
- Use the product yourself before you report. `factory/testing-a-publication.md` has the steps with a virtual authenticator.

## Tests

- A test asserts what a user or caller can observe, and fails when that behavior is removed. Name the mutation it catches.
- A virtual authenticator or a software key never counts as evidence from a real device.

## Report

Lead with the result. Then give the commit hash, the checks you ran with their output, every new string on a screen, the choices you made where the spec or design was silent, and what you could not verify.
