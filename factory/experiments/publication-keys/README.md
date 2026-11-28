# Publication keys experiment (throwaway)

Evidence for DESIGN.md section 24: one identity passkey and one passkey per publication under one site. Nothing here is product code. Delete the folder once section 24 is built and the owner's checklist is done.

- `index.html`, `keys.js`, `keys.css`: the test page. Every WebAuthn call is one function in `keys.js`, used by the buttons and by `run.ts`. The relying party is the page's own hostname, so its passkeys are separate from Studio's.
- `session-key.html`, `session-key.js` (route `/session-key`): does a non-extractable ECDSA key kept in IndexedDB survive, and for how long, in Safari and Chrome. No passkey involved.
- `prompts.html`, `prompts.js` (route `/prompts`): a guided test of what a passkey prompt costs and what one prompt can do, for DESIGN.md section 32. It makes its own test passkey ("manifest.page test, safe to delete"), names it in every call, and removes it at the end. A link (`#id=`) runs a shorter list on a second device against the same synced passkey. Questions, predictions and the owner's table are in `results.md`.
- `prompts-run.ts`: drives `/prompts` through every step in headless Chromium with a virtual authenticator that has large blob and PRF, on its own port (8873). Virtual-authenticator evidence only: it shows no sheet and always verifies.
- `serve.ts`: serves the page on port 8871 with a strict content security policy.
- `run.ts`: runs the page in headless Chromium with CDP virtual authenticators and writes `results.md`. Virtual-authenticator evidence only.
- `sizes.md`: written by `bun factory/protocol-v2/publication-keys.ts`. Software-key fixture evidence only.

Run the virtual test:

```sh
CHROME_PATH=~/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell \
CDP_PORT_OFFSET=881 bun factory/experiments/publication-keys/run.ts
CDP_PORT_OFFSET=883 OUT=/tmp/prompts-shots bun factory/experiments/publication-keys/prompts-run.ts
```

## Owner checklist (iPhone Safari and Mac Safari, iCloud Keychain)

Start the page on the Mac and give it an HTTPS name the iPhone can reach (WebAuthn needs a secure origin):

```sh
bun factory/experiments/publication-keys/serve.ts
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg 8871
```

Open the `https://<this-mac>.<tailnet>.ts.net/` address it prints, on the iPhone. Take a screenshot of every system sheet. The page numbers its buttons. Each result appears at the top of Results.

1. **Capabilities.** Record the line.
2. **Create identity**, then **Create publication key** five times with titles Field Notes, Recipes, Letters, Garden, Night Walks. Expected: six passkeys. In Settings, Passwords, open the site. Does it list six? Which text shows for each: the `(name)` text or the `(displayName)` text?
3. **Create with the identity's handle.** Expected: it replaces the identity, and Passwords then shows "Same handle (name)" and no "Publisher". Write down what Passwords shows.
4. **Create, excluding the identity.** Expected: refused with InvalidStateError. Write down whether iOS showed a sheet first.
5. In Keys, press **Sign and write** on Field Notes. Expected: the Face ID sheet names Field Notes and shows no list to choose from, and the result says `"written":true`.
6. **Write 100 KB** on Field Notes, then on Recipes. Then **Read** each. Expected if the space is per passkey: both read back about 100,000 characters. If the second write says `"written":false`, or the first read comes back short, the space is shared by the site. This decides section 24.6.
7. **Sign and write** on the identity. This writes the list of publications into the identity's value.
8. On the Mac, in Safari, open the same address. Press **Sign in (no list)**. Screenshot the passkey list: how many entries, in what order, under which names? Choose the identity. Expected: the result shows `"kind":"I"`, and Keys fills with the five publications from the identity's value. Then press **Read** on Recipes. Expected: no list, only Touch ID, and the 100 KB value from step 6.
9. On the iPhone, press **Rename** on Letters. Wait a minute, then look in Passwords. Does it show "Letters renamed"?
10. Press **Forget** on Night Walks. Does it leave Passwords, on the iPhone and then on the Mac?
11. In Passwords, delete Garden. Then press **Read** on Garden. Write down the error, and how long the sheet stayed open before it appeared.
12. Press **Create one more** until 20 extra exist, or until one is refused. Write down the count and the error.
13. Clean up. Press **Forget keys on this page**. In Passwords, delete every passkey under the `ts.net` site. Then run `Tailscale serve --https=443 off` and stop the server.

Send back the results list (it can be copied from the page) and the screenshots.
