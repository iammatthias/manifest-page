// Studio's steps as a person takes them, for every journey that needs a draft, a publication or an
// edition: withPasskey, openStudio (which passes the passkey gate with enter, and names the first
// publication), writeDraft, newPublication, publish and goHome. They click and
// type through Chromium over CDP, and wait on what the screen shows, never on a fixed sleep.
//
// The passkey is Chromium's virtual authenticator. It is test-only evidence and does not qualify a
// real passkey provider.
import type { Tab } from './cdp';
import { editionText, editionTitle, openLink } from './reader';

export const PORT = process.env['BASE_PORT'] ?? '8787';
/** STUDIO_URL and READER_URL point the journeys at another pair of origins, such as a preview behind `tailscale serve`. */
export const STUDIO = process.env['STUDIO_URL'] ?? `http://studio.manifest.localhost:${PORT}`;
export const READER = process.env['READER_URL'] ?? `http://manifest.localhost:${PORT}`;

export const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
/** A button (or link) inside `scope` whose text is exactly `label`. */
export const byText = (scope: string, label: string) =>
  `[...document.querySelectorAll(${JSON.stringify(`${scope} button, ${scope} a`)})].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;

/** A sheet's way out. A question has none: it leaves by its Cancel. */
export const closeOf = (scope: string) => q(`${scope} .mp-dialog-close`);

export function check(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL ${label}`);
  console.log(`ok   ${label}`);
}

export const textOf = (tab: Tab, selector: string) => tab.evaluate<string>(`${q(selector)}?.textContent.replace(/\\s+/g, ' ').trim() ?? ''`);

/** Home's account menu, which holds the passkey, backup, lock and removal actions. */
export const ACCOUNT = '#mp-account-menu';
/** The Passkeys dialog, and its "Check passkey": one read of the passkey, which closes the dialog. */
export const PASSKEYS = 'dialog[data-part="passkeys"]';
export const CHECK = `${PASSKEYS} [data-part="refresh"]`;

/**
 * Clicks the element `expression` evaluates to, like a pointer does, so it also takes focus. An
 * item of home's account menu is clicked as a person does: the menu is opened first.
 */
export async function pointerClick(tab: Tab, expression: string) {
  // "Check passkey" is in Passkeys, which opens from the account menu.
  if (await tab.evaluate<boolean>(`(() => { const e = ${expression}; return !!e && !!e.closest(${JSON.stringify(PASSKEYS)}) && !e.closest(${JSON.stringify(PASSKEYS)}).open; })()`)) {
    await pointerClick(tab, q(`${ACCOUNT} [data-part="passkeys"]`));
    // Settled: its list read, and the sheet's opening motion over, so the tap lands where the button rests.
    await tab.until(`${q(PASSKEYS)}?.open && !!${q(`${PASSKEYS} [data-part="passkey-list"]`)} && ${q(PASSKEYS)}.getAnimations({ subtree: true }).every((a) => a.playState !== 'running')`, 'Passkeys', 15_000);
  }
  if (await tab.evaluate<boolean>(`(() => { const e = ${expression}; return !!e && !!e.closest(${JSON.stringify(ACCOUNT)}) && !e.closest(${JSON.stringify(ACCOUNT)}).matches(':popover-open'); })()`)) {
    await pointerClick(tab, q('[data-part="account"]'));
    await tab.until(`${q(ACCOUNT)}?.matches(':popover-open')`, 'the account menu');
  }
  const at = await tab.evaluate<{ x: number; y: number } | null>(
    `(() => { const e = ${expression}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  if (!at) throw new Error(`FAIL nothing to click: ${expression}`);
  for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
}

export const click = (tab: Tab, selector: string) => pointerClick(tab, q(selector));

/**
 * How the virtual device answers the PRF extension (DESIGN 32.19). Measured on Chromium headless shell
 * 1243 for this change: `prf` (the default, `hasPrf`) gives a result at create() and at every get(),
 * the same one; `read-first` (`hasHmacSecret` without `hasPrf`) answers create() with `enabled: true`
 * and no result, and gives one at every get(); `none` gives no PRF at all (`enabled: false`). A
 * credential copied with WebAuthn.addCredential carries no PRF secret, so it gives no result: journeys
 * across browsers use the synthetic PRF of synthetic-prf.ts instead. Virtual-authenticator evidence only.
 */
export type PrfMode = 'prf' | 'read-first' | 'none';

/** A virtual passkey device that approves every prompt at once, can hold the passkey's value (large blob) and evaluates the PRF. */
export const authenticatorOptions = ({ verified = true, largeBlob = true, prf = 'prf' }: { verified?: boolean; largeBlob?: boolean; prf?: PrfMode } = {}) => ({
  protocol: 'ctap2',
  ctap2Version: 'ctap2_1',
  transport: 'internal',
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: verified,
  automaticPresenceSimulation: true,
  hasLargeBlob: largeBlob,
  hasPrf: prf === 'prf',
  hasHmacSecret: prf === 'read-first',
});

/** Adds a virtual passkey device (authenticatorOptions) before any page asks. */
export async function withPasskey(tab: Tab, { verified = true, prf = 'prf' }: { verified?: boolean; prf?: PrfMode } = {}): Promise<{ authenticatorId: string }> {
  await tab.send('WebAuthn.enable', { enableUI: false });
  return tab.send('WebAuthn.addVirtualAuthenticator', { options: authenticatorOptions({ verified, prf }) });
}

const writing = `(${q('.ProseMirror')} || ${q('#mp-source')})`;
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const GATE = '[data-part="gate"]';
/** The first run's one screen: the publication's name. */
const NAMING = '[data-part="name-publication"]';
/** The name the helpers give a first publication unless a journey names its own. */
export const FIRST_PUBLICATION = 'Field Notes';
/** The publisher's name the helpers type before a passkey is made (DESIGN 33.5), unless a journey types its own. */
export const FIRST_PUBLISHER = 'Morgan Vale';

/** The gate Studio shows, if any: 'new' (no account here) or 'locked' (accounts here, none open in this tab). It names none. */
export const gateShown = (tab: Tab) => tab.evaluate<'new' | 'locked' | null>(`${q(GATE)}?.dataset.gate ?? null`);

/** Opens a Studio address and waits for what it shows first: the gate, the naming screen, the writing page or home. */
export async function openGate(tab: Tab, path = '/'): Promise<'gate' | 'naming' | 'writing' | 'home'> {
  await tab.send('Page.navigate', { url: STUDIO + path });
  await tab.until(`${q(GATE)} || ${q(NAMING)} || ${writing} || ${homeReady}`, 'Studio to open', 15_000);
  return (await gateShown(tab)) ? 'gate' : (await tab.evaluate<boolean>(`!!${q(NAMING)}`)) ? 'naming' : (await tab.evaluate<boolean>(`!!${writing}`)) ? 'writing' : 'home';
}

/** Names the first publication on the screen that asks for it, and waits for the writing page. */
export async function nameFirst(tab: Tab, name = FIRST_PUBLICATION) {
  await tab.until(q(`${NAMING} input`), 'the naming screen');
  await tab.evaluate(`${q(`${NAMING} input`)}.focus()`);
  await tab.type(name);
  await pointerClick(tab, byText(NAMING, 'Continue'));
  await tab.until(`${writing} || ${q(`${NAMING} [role="alert"]`)}`, 'the first draft to open', 20_000);
  const problem = await textOf(tab, `${NAMING} [role="alert"]`);
  if (problem) throw new Error(`FAIL naming the first publication: ${problem}`);
}

/**
 * "Create a passkey" on the gate, the way a person does: the publisher's name typed in its one field
 * (DESIGN 33.5), then "Continue", whose tap makes the one prompt. Does not wait for what follows.
 */
export async function createPasskey(tab: Tab, publisher = FIRST_PUBLISHER) {
  const field = q(`${GATE} [data-part="publisher-name"]`);
  // A cancelled or failed creation leaves the name step open, with what was typed.
  if (!(await tab.evaluate<boolean>(`!!${field}`))) await click(tab, `${GATE} [data-part="create"]`);
  await tab.until(field, 'the publisher name field');
  await tab.evaluate(`(() => { const f = ${field}; f.focus(); f.select(); })()`);
  await tab.type(publisher);
  await click(tab, `${GATE} [data-part="create-continue"]`);
}

/**
 * Passes the passkey gate the way a person does: "Sign in" when this browser holds accounts (one
 * prompt) or with `signIn`, else "Create a passkey" with the publisher's name (one prompt; `create`
 * makes a new account on a gate that holds others). A browser with no named publication then meets
 * the naming screen, which is named `publication` (the first draft opens in it); with
 * `publication: null` the screen is left open and 'naming' is returned. Waits for the page Studio
 * lands on; throws with the gate's own words when it stays shut.
 */
export async function enter(tab: Tab, { signIn = false, create = false, publication = FIRST_PUBLICATION, publisher = FIRST_PUBLISHER }: { signIn?: boolean; create?: boolean; publication?: string | null; publisher?: string } = {}): Promise<'naming' | 'writing' | 'home'> {
  const gate = await gateShown(tab);
  if (gate) {
    if (!create && (gate === 'locked' || signIn)) await click(tab, `${GATE} [data-part="use-existing"]`);
    else await createPasskey(tab, publisher);
    await tab.until(`${q(NAMING)} || ${writing} || ${homeReady} || ${q(`${GATE} [role="alert"]`)}`, 'the gate to open', 30_000).catch(async (error: Error) => {
      throw new Error(`${error.message}: the page says ${await textOf(tab, 'main')}`);
    });
    const problem = await textOf(tab, `${GATE} [role="alert"]`);
    if (problem) throw new Error(`FAIL the gate stayed shut: ${problem}`);
  }
  await tab.until(`${q(NAMING)} || ${writing} || ${homeReady}`, 'Studio to open', 15_000);
  if (await tab.evaluate<boolean>(`!!${q(NAMING)}`)) {
    if (publication === null) return 'naming';
    await nameFirst(tab, publication);
  }
  await tab.until(`${writing} || ${homeReady}`, 'Studio to open', 15_000);
  return (await tab.evaluate<boolean>(`!!${writing}`)) ? 'writing' : 'home';
}

/**
 * Opens a Studio address, passes the gate if it shows (see enter), and waits for the page it lands
 * on: the writing page with its text editable, or home with its lists read. A first run lands on the
 * writing page, in a first publication named `publication`; `/` otherwise lands on the writing page
 * while there is no entry and at most one untouched empty draft, and on home after that; `/write` on
 * the draft last open.
 */
export async function openStudio(tab: Tab, path = '/', { publication = FIRST_PUBLICATION }: { publication?: string } = {}): Promise<'writing' | 'home'> {
  const first = await openGate(tab, path);
  if (first === 'gate') return enter(tab, { publication }) as Promise<'writing' | 'home'>;
  if (first === 'naming') {
    await nameFirst(tab, publication);
    return 'writing';
  }
  return first;
}

/** Which page Studio shows. */
export const studioPage = (tab: Tab) => tab.evaluate<'writing' | 'home' | 'gate' | 'naming' | 'none'>(`${q(GATE)} ? 'gate' : ${q(NAMING)} ? 'naming' : ${writing} ? 'writing' : ${q('[data-part="home"]')} ? 'home' : 'none'`);

/** The open draft's save state, which the page keeps as data and never shows: Saved, Saving or Not saved. */
export const saveWord = (tab: Tab) => tab.evaluate<string>(`${q('main.mp-page[data-save]')}?.dataset.save ?? ''`);

export async function waitSaved(tab: Tab, timeout = 15_000) {
  // A save starts 300 ms after the last keystroke; wait for it to begin, then to be confirmed.
  await tab.until(`${q('main.mp-page[data-save]')}?.dataset.save === 'Saving'`, 'the edit to register', 1500).catch(() => {});
  await tab.until(`${q('main.mp-page[data-save]')}?.dataset.save === 'Saved'`, 'the draft to save', timeout);
}

/** Replaces the title with `title`. */
export async function typeTitle(tab: Tab, title: string) {
  await tab.evaluate(`(() => { const t = ${q('.mp-title-field')}; t.focus(); t.select(); })()`);
  await tab.type(title);
}

/** Puts the caret at the end of the text and types `text` as a new paragraph (or in Markdown, a new line). */
export async function appendText(tab: Tab, text: string) {
  const markdown = await tab.evaluate<boolean>(`!!${q('#mp-source')}`);
  if (markdown) {
    await tab.evaluate(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
    await tab.type(`\n\n${text}`);
    return;
  }
  const empty = await tab.evaluate<boolean>(`${q('.ProseMirror')}.textContent === ''`);
  await tab.evaluate(`(() => {
    const editor = ${q('.ProseMirror')};
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor.lastElementChild ?? editor);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  })()`);
  await Bun.sleep(50);
  if (!empty) await tab.press('Enter');
  await tab.type(text);
}

/** Writes a title and a body on the open draft and waits for the save. */
export async function writeDraft(tab: Tab, { title, body }: { title: string; body: string }) {
  await typeTitle(tab, title);
  await appendText(tab, body);
  await waitSaved(tab);
}

const START = 'dialog[aria-labelledby="mp-start-title"]';
export const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
export const publishStatus = (tab: Tab) => textOf(tab, '[data-part="publish-status"]');
export const startOpen = (tab: Tab) => tab.evaluate<boolean>(`!!${q(START)}?.open`);
export const publishOpen = (tab: Tab) => tab.evaluate<boolean>(`!!${q(PUBLISH)}?.open`);

/** Presses Publish and waits for whatever it leads to: starting a publication or the publish dialog. */
export async function pressPublish(tab: Tab): Promise<'start' | 'publish'> {
  await pointerClick(tab, q('.mp-page ~ * .mp-corner-primary, .mp-corner-end .mp-corner-primary'));
  await tab.until(`${q(START)}?.open || (${q(PUBLISH)}?.open && ${q('[data-part="publish-status"]')}?.dataset.phase !== 'Preparing')`, 'Publish to open', 20_000);
  return (await startOpen(tab)) ? 'start' : 'publish';
}

export type StartStop = 'name' | 'look' | 'done';

/**
 * Starts another publication with "New publication" on home (the first one is named at first run):
 * its name, then its look (the default unless `palette` is given). Stops after `until` (default:
 * the publication is made and home lists it). From the writing page it goes home first.
 */
export async function newPublication(tab: Tab, { name, palette, until = 'done' }: { name: string; palette?: 'paper' | 'night' | 'newsprint'; until?: StartStop }) {
  if (!(await startOpen(tab))) {
    if ((await studioPage(tab)) === 'writing') await goHome(tab);
    await pointerClick(tab, q('[data-part="new-publication"]'));
    await tab.until(q(START) + '?.open', 'starting a publication');
  }
  // A start resumes at the step reached last time; go back to the name.
  for (let i = 0; i < 3 && !(await tab.evaluate<boolean>(`!!${q('#mp-publication-name')}`)); i++) {
    await tab.until(`${byText(START, 'Back')} || ${q('#mp-publication-name')}`, 'a step of starting a publication');
    if (await tab.evaluate<boolean>(`!!${byText(START, 'Back')}`)) await pointerClick(tab, byText(START, 'Back'));
  }
  await tab.until(`${q('#mp-publication-name')}`, 'the name step');
  await tab.evaluate(`(() => { const f = ${q('#mp-publication-name')}; f.focus(); f.select(); })()`);
  await tab.type(name);
  if (until === 'name') return;
  await pointerClick(tab, byText(START, 'Continue'));
  await tab.until(`${q(`${START} .mp-choices`)} || ${q(`${START} [role="alert"]`)}`, 'the look step');
  const refused = await textOf(tab, `${START} [role="alert"]`);
  if (refused) throw new Error(`FAIL the name was refused: ${refused}`);
  if (palette) await pointerClick(tab, q(`${START} input[value="${palette}"]`));
  if (until === 'look') return;
  await pointerClick(tab, byText(START, 'Continue'));
  await tab.until(`!${q(START)}?.open || ${q(`${START} [role="alert"]`)}`, 'the publication to be made', 20_000);
  const problem = await textOf(tab, `${START} [role="alert"]`);
  if (problem) throw new Error(`FAIL starting the publication: ${problem}`);
}

/**
 * Changes the look of the open draft's publication in its settings (no prompt before its first
 * entry), then returns to the draft. The first publication takes the default look at first run.
 */
export async function setLook(tab: Tab, palette: 'paper' | 'night' | 'newsprint') {
  await goHome(tab);
  await pointerClick(tab, q('[data-part="settings"]'));
  await tab.until(`${q('[data-part="settings-page"]')}`, 'the settings');
  await pointerClick(tab, q(`[data-part="settings-page"] input[value="${palette}"]`));
  await pointerClick(tab, q('[data-part="settings-save"]'));
  await tab.until(`!${q('[data-part="settings-page"]')}`, 'the settings to close', 15_000);
  await back(tab);
}

/** Records every state the publish status shows, as `spec phase: words`, so fast phases are not missed by polling. */
export const recordStatuses = (tab: Tab) =>
  tab.evaluate(`(() => {
    window.__statuses = [];
    const region = ${q('[data-part="publish-status"]')};
    new MutationObserver(() => window.__statuses.push(region.dataset.phase + ': ' + region.textContent.trim())).observe(region, { childList: true, characterData: true, subtree: true, attributes: true });
  })()`);

/** Presses `label` in the publish dialog once it is ready. */
export async function pressStage(tab: Tab, label: string, timeout = 30_000) {
  const button = byText(PUBLISH, label);
  await tab.until(`${button} && !${button}.disabled`, `"${label}"`, timeout).catch(async (error: Error) => {
    throw new Error(`${error.message}: the dialog says ${await textOf(tab, PUBLISH)}`);
  });
  await pointerClick(tab, button);
}

const PUBLISH_TO = `${PUBLISH} select[data-part="publish-to"]`;
/** The mark "Publish to" puts beside a publication no signature in this browser covers (DESIGN 29.3 item 10). */
export const notSignedHere = (name: string) => `${name} · Not signed here`;

/** What "Publish to" lists, as the screen words each choice, and the one chosen ('' while none is). */
export const publishTo = (tab: Tab) =>
  tab.evaluate<{ options: string[]; chosen: string } | null>(
    `(() => { const s = ${q(PUBLISH_TO)}; return s ? { options: [...s.options].map((o) => o.textContent.trim()), chosen: s.value === '' ? '' : s.selectedOptions[0].textContent.trim() } : null; })()`,
  );

/**
 * Picks `option` in the open publish dialog's "Publish to", by the exact words the list shows
 * (`notSignedHere(name)` for a publication no signature here covers). Exactly one choice must read
 * so. Every journey that makes this choice makes it here.
 */
export async function choosePublication(tab: Tab, option: string) {
  const listed = (await publishTo(tab))?.options ?? [];
  if (listed.filter((text) => text === option).length !== 1) throw new Error(`FAIL "Publish to" does not list "${option}" once: ${JSON.stringify(listed)}`);
  await tab.evaluate(`(() => { const s = ${q(PUBLISH_TO)}; s.value = [...s.options].find((o) => o.textContent.trim() === ${JSON.stringify(option)}).value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}

/**
 * Aims the open publish dialog at the publication named `to`, for a journey with several
 * publications that picks one by name each time: chooses it in "Publish to" unless it is already
 * chosen, whether or not the list marks it "Not signed here". Returns 'none' when there is no
 * "Publish to" field. Throws when the list has no such name. A list that is
 * disabled while the dialog gets ready is waited for, as a person waits.
 */
export async function publishToNamed(tab: Tab, to: string): Promise<'none' | 'chosen'> {
  const names = JSON.stringify([to, notSignedHere(to)]);
  const aim = `(() => { const s = ${q(PUBLISH_TO)}; if (!s) return 'none'; const o = [...s.options].find((o) => ${names}.includes(o.textContent.trim())); if (!o) return 'missing'; if (o.value === s.value) return 'chosen'; if (s.disabled) return 'busy'; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return 'chosen'; })()`;
  for (const start = Date.now(); ; await Bun.sleep(50)) {
    const result = await tab.evaluate<'none' | 'missing' | 'busy' | 'chosen'>(aim);
    if (result === 'missing') throw new Error(`FAIL Publish offers no "${to}": ${JSON.stringify((await publishTo(tab))?.options)}`);
    if (result !== 'busy') return result;
    if (Date.now() - start > 20_000) throw new Error(`FAIL "Publish to" stayed disabled: ${await textOf(tab, PUBLISH)}`);
  }
}

/** Whether Publish is open with no publication chosen: "Publish to" on "Not chosen" and the status "Choose a publication". */
export const publishAsks = async (tab: Tab) => (await tab.evaluate<string>(`${q('[data-part="publish-status"]')}?.dataset.phase ?? ''`)) === 'Choosing';

/**
 * Publishes the open draft: opens Publish if needed, presses "Sign and publish" (one prompt), waits
 * for the published card, and returns the link. Throws with the screen's own words when it fails.
 *
 * `asked` names the publication for a journey in which Publish must first ask which one (DESIGN
 * 29.3 item 10: no signature in this browser covers any publication, so none is assumed). The dialog
 * must then open on "Not chosen", listing "`asked` · Not signed here", which is chosen. Without
 * `asked`, a Publish that asks fails; with it, a Publish that does not ask fails. So each journey
 * says whether its writer meets the question. `seen` is called with the question on the screen and
 * again once the choice is made and the button is ready, for a journey that keeps screenshots.
 */
export async function publish(tab: Tab, { asked, seen }: { asked?: string; seen?: (stage: 'asks' | 'chosen') => Promise<void> } = {}): Promise<string> {
  if (!(await publishOpen(tab)) && (await pressPublish(tab)) === 'start') throw new Error('FAIL Publish asked to start a publication');
  if (asked !== undefined) {
    const to = await publishTo(tab);
    if (!(await publishAsks(tab)) || to?.chosen !== '') throw new Error(`FAIL Publish did not ask which publication: ${await textOf(tab, PUBLISH)}`);
    console.log(`ok   Publish asks which publication: "Publish to" lists [${to.options.join(' | ')}], and the status is "${await publishStatus(tab)}"`);
    await seen?.('asks');
    await choosePublication(tab, notSignedHere(asked));
  }
  const sign = byText(PUBLISH, 'Sign and publish');
  // After a page load the tab holds no key, so no review is prepared: the button is "Check passkey", whose tap reads the
  // passkey and then shows the review (MP-PUB-007, DESIGN 32.18).
  const readFirst = byText(PUBLISH, 'Check passkey');
  await tab.until(`(${sign} && !${sign}.disabled) || (${readFirst} && !${readFirst}.disabled)`, '"Sign and publish" or "Check passkey"', 20_000).catch(async () => {
    throw new Error(`FAIL no "Sign and publish": ${await textOf(tab, PUBLISH)}`);
  });
  if (await tab.evaluate<boolean>(`!!${readFirst}`)) {
    await pointerClick(tab, readFirst);
    await tab.until(`${sign} && !${sign}.disabled`, '"Sign and publish" after the read', 20_000).catch(async () => {
      throw new Error(`FAIL no "Sign and publish" after "Check passkey": ${await textOf(tab, PUBLISH)}`);
    });
  }
  if (asked !== undefined) {
    console.log(`ok   once "${notSignedHere(asked)}" is chosen, the card is headed "${await textOf(tab, `${PUBLISH} .mp-pub-name`)}" and the dialog says "${await textOf(tab, `${PUBLISH} [data-part="unsigned"]`)}"`);
    await seen?.('chosen');
  }
  await recordStatuses(tab);
  await pointerClick(tab, sign);
  await tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  const failure = await textOf(tab, `${PUBLISH} [data-part="failure"]`);
  if (failure) throw new Error(`FAIL publishing: ${failure}`);
  return tab.evaluate<string>(`${byText(PUBLISH, 'Copy link')}?.dataset.link ?? ''`);
}

/**
 * Closes the publish dialog. After publishing that goes home (returns 'home'), else it stays on the
 * draft (returns 'writing'). The button is disabled while a prompt is up, as a person finds it.
 */
export async function closePublish(tab: Tab): Promise<'home' | 'writing'> {
  const published = await tab.evaluate<boolean>(`!!${q(`${PUBLISH} [data-part="copy-status"]`)}`);
  await tab.until(`!${closeOf(PUBLISH)}.disabled`, 'the publish dialog to be free to close', 20_000);
  await pointerClick(tab, closeOf(PUBLISH));
  await tab.until(`!${q(PUBLISH)}.open`, 'the publish dialog to close');
  if (!published) return 'writing';
  await tab.until(homeReady, 'home after publishing', 15_000);
  return 'home';
}

/** Goes home from the writing page with its Home button, and waits for home's lists. */
export async function goHome(tab: Tab) {
  await click(tab, '.mp-corner-start .mp-corner-button');
  await tab.until(homeReady, 'home', 15_000);
}

/** Opens a draft from home by its title, and waits for its text. */
export async function openDraftFromHome(tab: Tab, title: string) {
  await pointerClick(tab, `[...document.querySelectorAll('[data-part="drafts"] .mp-list-row')].find((row) => row.querySelector('.mp-list-title').textContent.trim() === ${JSON.stringify(title)})`);
  await tab.until(`${writing} && ${q('.mp-title-field')}?.value === ${JSON.stringify(title)}`, `the draft ${title}`, 15_000);
}

/** Starts a new draft from home (or from the writing page, by way of home). */
export async function newDraft(tab: Tab) {
  if ((await studioPage(tab)) === 'writing') await goHome(tab);
  await pointerClick(tab, byText('.mp-corner-end', 'New draft'));
  await tab.until(`${writing} && ${q('.mp-title-field')}?.value === ''`, 'the new draft', 15_000);
}

/** The browser's Back button, and waits for the page it returns to. */
export async function back(tab: Tab): Promise<'writing' | 'home'> {
  await tab.evaluate('history.back()');
  await tab.until(`${writing} || ${homeReady}`, 'the page Back returns to', 15_000);
  return (await tab.evaluate<boolean>(`!!${writing}`)) ? 'writing' : 'home';
}

/**
 * "Check passkey" in Passkeys, from home's account menu: one read of the passkey (a get() that evaluates the PRF),
 * which gives this tab the key. A tab that was reloaded holds none (DESIGN 32.19 part 5), so a script
 * that reaches a ceremony over the bridge after a reload, and a person who wants to see the passkey's
 * copy, read first. Waits for the read to finish and home to settle.
 */
export async function checkPasskey(tab: Tab) {
  const refresh = q(CHECK);
  await pointerClick(tab, refresh);
  await tab.until(`${refresh}?.disabled`, 'the read to begin', 2000).catch(() => {});
  await tab.until(`${refresh} && !${refresh}.disabled && ${homeReady}`, 'the passkey read to finish', 20_000);
}

/** Lock from home's account menu, and wait for the gate. */
export async function lockStudio(tab: Tab) {
  if ((await studioPage(tab)) === 'writing') await goHome(tab);
  await click(tab, `${ACCOUNT} [data-part="lock"]`);
  await tab.until(`${q(GATE)}?.dataset.gate === 'locked'`, 'the locked gate', 15_000);
}

/**
 * Turns user verification back on after a refused prompt, and returns the device's new ID. A
 * large-blob virtual authenticator keeps refusing after `setUserVerified` goes back to true (a
 * quirk of Chromium's virtual authenticator, not of a real device), so the device is put back with
 * the same credentials and their blobs.
 */
export async function verifyAgain(tab: Tab, authenticatorId: string): Promise<string> {
  const { credentials } = await tab.send('WebAuthn.getCredentials', { authenticatorId });
  await tab.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
  const added = (await tab.send('WebAuthn.addVirtualAuthenticator', { options: authenticatorOptions() })).authenticatorId as string;
  for (const credential of credentials) await tab.send('WebAuthn.addCredential', { authenticatorId: added, credential });
  return added;
}

/** Copies the passkeys of one virtual authenticator into a new one on another tab (`send` is that tab's). */
export async function copyPasskeys(from: Tab, authenticatorId: string, send: (method: string, params?: object) => Promise<any>) {
  const { credentials } = await from.send('WebAuthn.getCredentials', { authenticatorId });
  await send('WebAuthn.enable', { enableUI: false });
  const added = await send('WebAuthn.addVirtualAuthenticator', { options: authenticatorOptions() });
  for (const credential of credentials) await send('WebAuthn.addCredential', { authenticatorId: added.authenticatorId, credential });
  return added.authenticatorId as string;
}

/** Picks `label` from an edition's More menu on home. `row` is an expression for the edition's row (the first by default). */
export async function editionAction(tab: Tab, label: string, row = q('[data-part="edition"]')) {
  const button = `${row}.querySelector('[data-part="edition-more"]')`;
  const menu = `document.getElementById(${button}.getAttribute('aria-controls'))`;
  await pointerClick(tab, button);
  await tab.until(`${menu}?.matches(':popover-open')`, 'the edition menu');
  await pointerClick(tab, `[...${menu}.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.trim() === ${JSON.stringify(label)})`);
}

/** The confirm button of an entry's delete dialog on home. */
export const deleteConfirm = (row: string) => `${row}.querySelector('[data-part="edition-delete-confirm"]')`;

/**
 * Opens the delete confirm of the entry in `row` and waits until its "Delete" is enabled: for an
 * entry a signature covers, that is when its one passkey prompt is prepared (DESIGN 29.6, MP2-216).
 */
export async function askDeleteEntry(tab: Tab, row = q('[data-part="edition"]')) {
  await editionAction(tab, 'Delete', row);
  await tab.until(`${row}.querySelector('dialog').open && !${deleteConfirm(row)}.disabled`, 'the delete confirm, ready', 20_000);
}

/** Deletes the entry in `row` on home: the confirm, then its "Delete", which is one passkey prompt for an entry a signature covers. */
export async function deleteEntry(tab: Tab, row = q('[data-part="edition"]')) {
  await askDeleteEntry(tab, row);
  await pointerClick(tab, deleteConfirm(row));
}

/** The link of an edition on home, made when its row's More button is approached. */
export async function editionLinkOnHome(tab: Tab, row = q('[data-part="edition"]')): Promise<string> {
  await tab.evaluate(`${row}.querySelector('[data-part="edition-more"]').focus()`);
  await tab.until(`${row}.dataset.link`, 'the edition link', 15_000);
  return tab.evaluate<string>(`${row}.dataset.link`);
}

export const homeDrafts = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="drafts"] .mp-list-title')].map((e) => e.textContent.trim())`);
export const homeEditions = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="edition"] .mp-list-title')].map((e) => e.textContent.trim())`);

/** Switches mode with the mode control's menu: Writing, Preview or Markdown. */
export async function chooseMode(tab: Tab, label: 'Writing' | 'Preview' | 'Markdown') {
  await click(tab, '.mp-corner-end .mp-corner-control:not(.mp-corner-primary)');
  await tab.until(`${q('#mp-mode-menu')}?.matches(':popover-open')`, 'the mode menu').catch(async (e) => { throw new Error(e.message + ' ' + await tab.evaluate(`JSON.stringify({ act: document.activeElement?.outerHTML.slice(0, 80), d: [...document.querySelectorAll('dialog')].filter(d => d.open).map(d => d.outerHTML.slice(0, 80)) })`)); });
  await pointerClick(tab, byText('#mp-mode-menu', label));
  await tab.until(
    label === 'Preview' ? `${q('dialog[aria-label="Preview"]')}?.open` : label === 'Markdown' ? `${q('#mp-source')}` : `${q('.ProseMirror')}`,
    `${label}`,
  );
}

/** Opens the look of the open draft's publication with "Look" in the mode menu, and waits for its preview. */
export async function openLook(tab: Tab) {
  await click(tab, '.mp-corner-end .mp-corner-control:not(.mp-corner-primary)');
  await tab.until(`${q('#mp-mode-menu')}?.matches(':popover-open')`, 'the mode menu');
  await pointerClick(tab, byText('#mp-mode-menu', 'Look'));
  await tab.until(`${q('[data-part="settings-page"]')} && ${q('[data-part="settings-page"] .mp-look-preview .mp-pub')}`, 'the look', 15_000);
}

/**
 * Opens `link` on the publication's page (through tests/e2e/reader.ts) and returns what a reader
 * sees: the spoken verification result, the edition's title and its text.
 */
export async function readEdition(tab: Tab, link: string): Promise<{ status: string; title: string; text: string }> {
  const opened = await openLink(tab, link);
  return { status: opened.status, title: await editionTitle(tab), text: await editionText(tab) };
}

/**
 * Moves the page's clock forward by `ms` (`window.__skew`, read by a test script installed before the page's own) as hours of
 * work would: the account this tab is logged into had input all along, so it is not idle (DESIGN 33.6, R4), and only the read's
 * eight-hour cap lapses. Without the note, an inactivity lock sends the tab to the gate at its next input.
 */
export async function workFor(tab: Tab, ms: number) {
  await tab.evaluate(`(() => { globalThis.__skew = ${ms}; for (const k of Object.keys(localStorage)) if (k.startsWith('manifest.studio.account.')) { const n = JSON.parse(localStorage.getItem(k)); n.active = Date.now(); localStorage.setItem(k, JSON.stringify(n)); } })()`);
}

