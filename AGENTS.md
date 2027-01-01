# manifest.page

Read `spec/AGENTS.md` first and follow it: it is the factory's instructions (authority, product invariants, role routing, work contract, gates, status reports). Everything in `spec/` is the owner's archive, checksummed in `spec/SHA256SUMS`; never edit it. This file adds only what the spec does not say.

## Amendment to the spec

- The spec's "no D1" invariant has two exceptions (factory/amendments.md, 2026-11-23 and 2026-12-31): usage counters in a D1 database bound as `USAGE` with Cloudflare's rate limiter `USAGE_LIMIT`; and encrypted short links (DESIGN 34) in a D1 database bound as `SHORT` with the limiters `SHORT_LIMIT_WRITE` and `SHORT_LIMIT_READ`, the secret `SHORT_NONCE_KEY`, the variable `SHORT_LINK_ADMINS` and one daily Cron Trigger. Nothing else. `apps/web/src/sw/build.ts` and `factory/deploy-preflight.sh` fail on any other binding, so don't "fix" these away, and don't add another.

## Shared styles

`@manifest/brand` owns the tokens, the mark and wordmark lockup, the header and footer bars, every control, sheet and panel, the hill mark algorithm and `createLockup`. Its README holds the design language's rule table (language 4, "Paper").

- Every surface takes its header, wordmark and mark from that package. Don't restyle the wordmark, redefine a token, or copy the hill algorithm into another package.
- No component gets its own `<style>` block. A missing shared style goes into the brand package, as a new row of the language if it is a new rule.

## Checking layout

- Check every UI change at 320, 390, 768 and 1280 wide at least, and look at the screenshots: a passing test is not a look.
- Three engines are available here: Chromium over CDP (`tests/e2e/cdp.ts`), Playwright's macOS WebKit (`tests/e2e/webkit-*.ts`; `bunx playwright@1.56.1 install webkit` once), and Ladybird (`ladybird --headless=screenshot --temporary-profile --window-width 390 --window-height 844 --screenshot-delay 4 --screenshot-path out.png <url>`).
- Desktop WebKit is not an iPhone. iOS Safari behaviour stays unverified until the owner tests it on a device.

## Where things are

The decision trail is `factory/trail.md`. Package names follow `spec/ARCHITECTURE.md` section 5.

## Verify

```
bun run check        # spec checksums, then type checks for every package and the app
bun run test         # protocol conformance against spec/conformance, then package tests
bun run test:e2e     # needs CHROME_PATH and `bun run preview` running
```
