# Making a passkey and a publication to test with

Any worker who builds or reviews a screen should use the product the way a person does: create a passkey, start a publication, write, publish, and open the link. Do this before you report, and say what you found. Feedback on how it felt is wanted, not only whether it passed.

No real passkey is needed. Chromium has a virtual authenticator that answers passkey prompts. It is test-only evidence. Never describe it as a real passkey ceremony or as proof for a real device or passkey provider.

## What you need

- Your own built Worker on your own port (see `worker-brief.md`; never 8787 or 4321). Passkeys only work on the Studio hostname, so use `http://studio.manifest.localhost:<port>/`, not `localhost` or `127.0.0.1`. The reader is `http://manifest.localhost:<port>/`.
- Headless Chromium: `CHROME_PATH=~/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`.
- The CDP driver in `tests/e2e/cdp.ts`. `launch(debugPort)` starts a fresh browser profile and returns a tab with `send`, `evaluate`, `until`, `type` and `screenshot`. Pick a debug port nobody else uses.

Ladybird has no virtual authenticator. Use it for layout screenshots of pages that need no passkey, and of a reader link you made in Chromium.

## The steps

1. **Add the passkey device** before the page asks for one:

   ```ts
   import { launch } from './cdp';
   const tab = await launch(9377);
   await tab.send('WebAuthn.enable');
   const { authenticatorId } = await tab.send('WebAuthn.addVirtualAuthenticator', {
     options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true,
       hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
       hasLargeBlob: true, hasPrf: true },
   });
   ```

   `withPasskey(tab)` from `tests/e2e/studio.ts` does this for you. The value on the passkey is authenticated by a key from the passkey's PRF (DESIGN 32.19), so the device needs `hasPrf: true`; `withPasskey(tab, { prf: 'read-first' })` makes a device whose creation returns no PRF result and `{ prf: 'none' }` one with no PRF at all.

   With `automaticPresenceSimulation: true` every passkey prompt is approved at once. The device lives as long as that browser. A new `launch` is a new person with no passkey, no drafts and no publications.

   Chromium's virtual device stores about 1 KB of passkey value. To see the value carry your publications to another browser, install the synthetic large blob before the page loads: `await syntheticLargeBlob(tab)` from `tests/e2e/large-blob.ts`. It holds the value in the Studio origin's `localStorage`, so it is synthetic evidence, never a real provider's. To count prompts, install `countPrompts(tab)` from `tests/e2e/prompts.ts` after it and read `prompts(tab)`.

   A credential copied to another browser with `WebAuthn.getCredentials` and `WebAuthn.addCredential` carries no PRF secret, so on the copy a read returns no key. In every browser of a journey that copies credentials, install `syntheticPrf(tab)` from `tests/e2e/synthetic-prf.ts` first of the three (before `syntheticLargeBlob` and `countPrompts`). It computes the PRF from the credential id, the same in every browser: synthetic evidence, test-only, never product code. A test that needs to look inside a stored value gets the key as Studio does (`valueKeyOf` and `openedValue` in `tests/e2e/provider.ts`); no helper decodes a value without it.

2. **Open Studio** and go through the flow by clicking and typing as a person would: `tab.send('Page.navigate', { url })`, real pointer clicks through `Input.dispatchMouseEvent`, and `tab.type(text)`. Wait with `tab.until(expression, label)` on something visible, never with a fixed sleep.

3. **Create the publisher and the publication.** "Create a passkey" at the gate is one prompt (a `create()`). The first publication is named on one screen after the gate, with no prompt. "Sign and publish" is one prompt: a `get()` on that one passkey that signs the entry and writes the whole value, which holds every publication (DESIGN.md section 27). So the first entry takes 2 prompts on Chromium (the creation returns the key, DESIGN 32.19 part 5; 3 where it returns none: create, a read, a write). A later entry, in any publication, takes 1 while this tab holds the key. After a page load the tab holds none. Publish then opens on "Check passkey": its tap is the read (it asks PRF), the review follows, and "Sign and publish" writes, so two taps and two prompts (MP-PUB-007). One tap runs both prompts in Publish only when the review on the screen before the tap is what the new preparation signs, as when the read lapses with the review open. Home's "Sign" and "Save", an entry's "Delete" and the settings dialog's "Save" stay one tap, two prompts: the read, then the write. `tests/e2e/out/prompt-table.md` is the measured table. `factory/reference/flow.md` describes each screen.

4. **Publish and read.** Take the link from the published screen, navigate to it, and wait for the reader's verification line. The link is on the reader hostname, so it also proves the two hostnames work together.

5. **Look.** Take screenshots at 320, 390, 768 and 1280 with `Emulation.setDeviceMetricsOverride` and `tab.screenshot(path)`, then open them with the Read tool. A passing script is not a look.

`tests/e2e/journey.ts` is the working example of all five steps. `tests/e2e/signin.ts` shows getting a publisher back with an existing passkey. `tests/e2e/one-value.ts` shows two browsers sharing one passkey and its value, with every prompt counted. `tests/e2e/studio.ts`, once the rebuilt flow lands, exports the same steps as functions (`withPasskey`, `openStudio` with a first publication's name, `writeDraft`, `publish`, `newPublication`, `openLink`); use those instead of copying selectors. Whoever changes a screen keeps those functions and `journey.ts` working in the same change.

## Trying the unhappy paths

- **A cancelled prompt.** `WebAuthn.setAutomaticPresenceSimulation` with `enabled: false` leaves the prompt waiting. `WebAuthn.setUserVerified` with `isUserVerified: false` makes it fail. Check that the screen says nothing was published and offers the same action again.
- **A passkey with no PRF, or a key that differs.** `withPasskey(tab, { prf: 'none' })` signs and writes nothing: the account menu says "This browser cannot save to your passkey. Keep a backup." (`tests/e2e/prf-none.ts`). `syntheticPrf(tab, { variant: 'x' })` gives one browser another key for the same passkey (`tests/e2e/key-k7.ts`): it lists nothing from the value and Studio says so with "Back up" and "Add a new passkey".
- **No passkey on this device.** Launch a second browser with no authenticator, or remove it with `WebAuthn.removeVirtualAuthenticator`.
- **A returning writer in a new browser.** Read the credential out with `WebAuthn.getCredentials`, launch a new browser, add an authenticator, and put it back with `WebAuthn.addCredential`. Open the gate, copy the value with `putSyntheticValues(newTab, await syntheticValues(oldTab))` (the provider's sync; read it from the old browser's Studio page, not from a reader page), then use "Use a passkey you already have". That is one prompt, and home lists every publication and entry, with no "Not signed here" mark: a head that arrives in a value the passkey vouches for is vouched (DESIGN 32.4). The publication published last in the old browser has no signature in the value yet: the first tap on one of its entries' Copy link, Open or Download file is one prompt that signs it, and the next tap shares.
- **Two browsers out of step.** Publish in each without copying the value between them, then copy one browser's value over the other's and Lock and Unlock there. Nothing is lost, and home shows "Save" while this browser holds something the passkey lacks.
- **Deleting.** Deleting a published entry is one prompt: the confirm's "Delete" signs the deletion and writes the passkey, and nothing waits after it (DESIGN 29.6, MP2-216). After a page load the same tap runs a read first, so it is two prompts. A cancelled prompt deletes nothing. Deleting a published publication is one prompt: the confirm's "Delete" signs its closing; after it home shows "Save", and the next publish writes the same. Deleting a draft makes no prompt.
- **Changing settings.** In a published publication's settings, "Save" is one prompt that reads the passkey, and the dialog's "Sign" is one that signs. Wait for each button to be enabled before the tap.
- **A reload in the middle.** Reload during writing and after publishing. The draft and the published edition must still be there. After a reload a script on the page bridge that reaches a ceremony needs a read first: use "Check passkey" in the account menu (`checkPasskey(tab)` in `tests/e2e/studio.ts`).

## What to report

- Each step you took and what the screen showed, with screenshot paths.
- Anything that made you stop and think: a word you had to decode, a prompt with no explanation, a state with no way forward, a control you could not find, text that jumped.
- How many passkey prompts happened and whether the screen had said so first.
- What you could not try, and why.

Label all of it as virtual-authenticator evidence in headless Chromium.
