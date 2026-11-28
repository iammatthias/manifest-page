// Entry expiry through Studio's screens, end to end, on a Worker (BASE_PORT), as a person uses them:
//
//   1. A passkey, a publication, an entry published with "1 day" chosen in Publish. The published card
//      says "Until <date>" once, and so does the entry's row on home.
//   2. The link opens on the reader with the entry and "Until <date>". With the reader's clock past the
//      expiry and five minutes, the page is the one line "This issue expired on <date>." and /print is
//      the same line with no Download file.
//   3. Settings sets the publication's default to "1 week". With Studio's clock more than 24 hours past
//      the expiry, home no longer lists the entry and no "in links already shared" line names it. Publish
//      is preselected to the default; choosing "Forever" publishes an entry with no date. The passkey's
//      value held the first entry's title before, and holds only the second's after.
//
// Evidence class: Chromium's virtual authenticator (CDP WebAuthn) in headless Chromium, with the
// SYNTHETIC large blob of large-blob.ts: the virtual device holds about 1 KB for every credential
// together, too little for the value. The value is read back from the synthetic store (the identity
// passkey's one value, format 6). Synthetic evidence: it
// shows the code path and says nothing about a real provider's capacity or about Safari.
//
// The clock moves by a script CDP runs before a page's own, which shifts Date.now() and new Date() on
// the page's thread (no hook in the product; Chromium's virtual time trips the verifier's 10 s ceiling,
// see expiry-reader.ts). Studio's core runs on that thread, behind window.manifest; its Workers (compile,
// analysis, images) never call Date. The reader hands its verifier Worker the page's time. That the shift
// reaches what it must is shown by outcomes: the reader refuses the link and Studio drops the entry (and
// with no shift the same steps keep the row, which was run once by hand).
//
//   CHROME_PATH=... BASE_PORT=8882 CDP_PORT_OFFSET=892 bun tests/e2e/expiry.ts
//
// Environment: BASE_PORT (8787), CDP_PORT_OFFSET (892), SHOTS (screenshot folder, expiry-shots in the
// temporary folder).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readValue } from './provider';
import { launch, type Tab } from './cdp';

process.env['CDP_PORT_OFFSET'] ??= '892';
const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'expiry-shots');
mkdirSync(SHOTS, { recursive: true });

const { openLink, readerState } = await import('./reader');
const { syntheticLargeBlob, syntheticValues, SYNTHETIC_BLOB } = await import('./large-blob');
const { READER, byText, check, closePublish, enter, newDraft, openGate, pointerClick, pressPublish, publish, q, textOf, withPasskey, writeDraft } = await import('./studio');

const log = (line: string) => console.log(`     ${line}`);
const DAY = 86_400_000;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';

const size = (tab: Tab, width: number, height: number) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width < 768 ? 2 : 1, mobile: width < 768 });

/** Screenshots of what the page shows now at the four widths, with no sideways overflow at any. */
async function shoot(tab: Tab, label: string) {
  for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1280, 900]] as const) {
    await size(tab, width, height);
    await Bun.sleep(300);
    check(!(await tab.evaluate<boolean>('document.documentElement.scrollWidth > innerWidth')), `${label} at ${width}: no sideways overflow`);
    await tab.screenshot(join(SHOTS, `${label}-${width}.png`));
  }
  await size(tab, 1280, 900);
}

let clock: string | null = null;
/** Moves the clock of every page this tab opens from now on by `ms`; 0 puts it back. Takes effect on the next navigation. */
async function moveClock(tab: Tab, ms: number) {
  if (clock) await tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: clock });
  clock = null;
  if (ms === 0) return;
  const source = `(() => {
    const Real = Date;
    class Shifted extends Real {
      constructor(...args) { if (args.length === 0) super(Real.now() + ${ms}); else super(...args); }
      static now() { return Real.now() + ${ms}; }
    }
    Object.defineProperty(Shifted, 'name', { value: 'Date' });
    globalThis.Date = Shifted;
  })();`;
  clock = (await tab.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
}

/** The expiry control of the open dialog: its accessible name, its options and its choice. */
const control = (scope: string) => `${q(`${scope} [data-part="expires"]`)}`;
const expiresChoice = (tab: Tab, scope: string) => tab.evaluate<string>(`${control(scope)}.selectedOptions[0].textContent`);
async function chooseExpires(tab: Tab, scope: string, label: string) {
  await tab.evaluate(`(() => { const s = ${control(scope)}; s.selectedIndex = [...s.options].findIndex((o) => o.textContent === ${JSON.stringify(label)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}
async function untilReady(tab: Tab) {
  await tab.until(`${q('[data-part="sign"]')} && !${q('[data-part="sign"]')}.disabled`, 'Publish to be ready', 20_000);
}

/**
 * The passkey's value as the synthetic store holds it: the edition titles its one publication carries,
 * and how many entries are expired stubs.
 */
async function carried(tab: Tab): Promise<{ titles: string[]; stubs: number }> {
  const values = await syntheticValues(tab);
  for (const [key, text] of Object.entries(values)) {
    if (!key.startsWith(SYNTHETIC_BLOB)) continue;
    // The test gets the passkey's key as Studio does (one get() with PRF in the page), then opens the value.
    const value = await readValue(tab, key.slice(SYNTHETIC_BLOB.length), text).catch(() => null);
    if (!value || value.publications.length !== 1) continue;
    const records = value.publications[0]!.publication.editions?.records ?? [];
    return { titles: records.flatMap((r) => ('title' in r ? [r.title] : [])), stubs: records.filter((r) => r.kind === 'expired').length };
  }
  throw new Error('FAIL no value with one publication in the synthetic store');
}

const bridge = (tab: Tab, operation: string, params: object) =>
  tab.evaluate<any>(`window.manifest.call({ apiVersion: 1, operation: ${JSON.stringify(operation)}, requestId: crypto.randomUUID(), params: ${JSON.stringify(params)} }).then((r) => r.data ?? r)`);
const tab = await launch(9340);
try {
  await tab.send('Page.enable');
  await size(tab, 1280, 900);
  await syntheticLargeBlob(tab);
  await withPasskey(tab);

  console.log('== 1. Publish with "1 day"');
  await openGate(tab, '/');
  check((await enter(tab, { publication: 'Notes' })) === 'writing', 'Create a passkey, then the first publication, lands on the writing page');
  await writeDraft(tab, { title: 'Tide', body: 'Low.' });
  await pressPublish(tab);
  await untilReady(tab);
  const tree = await tab.send('Accessibility.getFullAXTree');
  const name = (tree.nodes as any[]).find((n) => n.role?.value === 'combobox' && n.name?.value === 'Expires')?.name.value ?? '(none)';
  const options = await tab.evaluate<string[]>(`[...${control(PUBLISH)}.options].map((o) => o.textContent)`);
  check(name === 'Expires' && options.join() === 'Never,After 1 day,After 1 week,After 1 month,After 1 year', `Publish has one labelled control: ${name}: ${options.join(', ')}`);
  check((await expiresChoice(tab, PUBLISH)) === 'Never', 'it starts on the publication default, Never');
  await chooseExpires(tab, PUBLISH, 'After 1 day');
  await untilReady(tab);
  await shoot(tab, 'publish-dialog');
  await publish(tab);
  const card = await tab.evaluate<string>(`${q(`${PUBLISH} .mp-pub-dateline`)}.innerText`);
  check((card.match(/Expires/g) ?? []).length === 1 && /Expires .*\d{4}/.test(card), `the published card shows Expires once: ${JSON.stringify(card)}`);
  const expiresAt = Date.parse(await tab.evaluate<string>(`${q(`${PUBLISH} .mp-pub-dateline .mp-pub-until time`)}.getAttribute('datetime')`));
  check(Math.abs(expiresAt - (Date.now() + DAY)) < 5 * 60_000, `it expires one day from now (${new Date(expiresAt).toISOString()})`);
  await shoot(tab, 'published-card');
  const link = await tab.evaluate<string>(`${byText(PUBLISH, 'Copy link')}?.dataset.link ?? ''`);
  check(link.startsWith(`${READER}/read#`), 'a link was made');
  check((await closePublish(tab)) === 'home', 'Done goes home');
  const row = await tab.evaluate<string>(`${q('[data-part="edition"] [data-part="until"]')}?.textContent.trim() ?? ''`);
  check(/^Expires .*\d{4}$/.test(row), `home shows the date on the entry's row: ${JSON.stringify(row)}`);
  await shoot(tab, 'home-until');
  const first = await carried(tab);
  check(first.titles.join() === 'Tide', `the passkey's value carries the entry: ${JSON.stringify(first)}`);

  console.log('== 2. Settings default, then the reader');
  await tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' && ${q('[data-part="settings"]')}`, 'home to list the publication');
  await pointerClick(tab, q('[data-part="settings"]'));
  await tab.until(`${q(SETTINGS)}?.open`, 'Settings to open', 15_000);
  check((await expiresChoice(tab, SETTINGS)) === 'Never', 'Settings shows the default, Never');
  await chooseExpires(tab, SETTINGS, 'After 1 week');
  await shoot(tab, 'settings');
  // A published publication's settings: "Save" reads the passkey, then "Sign" signs the default (DESIGN 27.16).
  const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
  const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);
  await tab.until(`!${saveStep}.disabled`, 'the settings read prepared', 15_000);
  await pointerClick(tab, saveStep);
  await tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the read', 15_000);
  await pointerClick(tab, signStep);
  await tab.until(`!${q(SETTINGS)}.open`, 'Settings to close', 15_000);
  const settings = (await bridge(tab, 'publication.list', { projectId: (await bridge(tab, 'project.list', { cursor: null, limit: 10 })).items[0].projectId, cursor: null, limit: 10 })).items[0];
  check(settings.publication.expiry === 604800, `the publication's default is a week: ${settings.publication.expiry}`);

  const fragment = link.slice(link.indexOf('#'));
  const inTime = await openLink(tab, link);
  check(inTime.state === 'verified', `the link opens inside its time: ${inTime.state}`);
  const readerLine = await tab.evaluate<string>(`${q('.mp-pub-dateline')}.innerText`);
  check(/Expires .*\d{4}/.test(readerLine) && (await textOf(tab, 'h1.mr-title')) === 'Tide', `the reader shows the entry and ${JSON.stringify(readerLine)}`);

  await moveClock(tab, DAY + 5 * 60_000 + 60_000);
  const late = await openLink(tab, link);
  check(late.state === 'expired', `five minutes past the expiry the reader says expired: ${late.state}`);
  const shown = await tab.evaluate<string>(`${q('.mr-main')}.innerText.trim()`);
  check(/^This issue expired on .*\d{4}\.$/.test(shown), `the page is the one line: ${JSON.stringify(shown)}`);
  const page = await tab.evaluate<string>('document.body.innerText');
  check(!/Tide|Low\.|Download file|Copy link/.test(page), 'no entry text and no Download file on the expired page');
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.send('Page.navigate', { url: `${READER}/print${fragment}` });
  await tab.until(`${q('[data-print-page]')}?.getAttribute('data-state') === 'expired'`, '/print to refuse', 15_000);
  const printed = await tab.evaluate<string>(`${q('[data-print-page]')}.innerText.trim()`);
  check(/^This issue expired on .*\d{4}\.$/.test(printed), `/print shows the same line: ${JSON.stringify(printed)}`);
  check(!(await tab.evaluate<string>('document.body.innerText')).includes('Download file'), '/print has no Download file');
  check((await readerState(tab)) !== 'verified', '/print holds no entry');

  console.log('== 2b. Studio past the expiry, inside the 24 hours before the store drops it');
  await moveClock(tab, DAY + 60 * 60_000);
  await openGate(tab, '/');
  check((await enter(tab)) === 'home', 'Studio unlocks to home');
  const lapsedRows = await tab.evaluate<number>(`document.querySelectorAll('[data-part="edition"]').length`);
  const lapsedEarlier = await tab.evaluate<boolean>(`!!${q('[data-part="earlier"]')}`);
  check(lapsedRows === 0 && !lapsedEarlier, `an entry the reader no longer opens is not listed or counted, before the store drops it (${lapsedRows} rows)`);

  console.log('== 3. Studio past the expiry and 24 hours');
  await moveClock(tab, 2 * DAY + 60 * 60_000);
  await openGate(tab, '/');
  check((await enter(tab)) === 'home', 'Studio unlocks to home');
  const rows = await tab.evaluate<number>(`document.querySelectorAll('[data-part="edition"]').length`);
  const earlier = await tab.evaluate<boolean>(`!!${q('[data-part="earlier"]')}`);
  check(rows === 0 && !earlier, `home lists no edition and no "in links already shared" line (${rows} rows)`);
  const projectId = (await bridge(tab, 'project.list', { cursor: null, limit: 10 })).items[0].projectId;
  const listed = (await bridge(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0];
  check(JSON.stringify(listed.log.expired) === '[1]', `this browser dropped entry 1: expired ${JSON.stringify(listed.log.expired)}`);
  await shoot(tab, 'home-expired');

  await newDraft(tab);
  await writeDraft(tab, { title: 'Next', body: 'High.' });
  check((await pressPublish(tab)) === 'publish', 'Publish opens for the second entry');
  await untilReady(tab);
  check((await expiresChoice(tab, PUBLISH)) === 'After 1 week', "Publish preselects the publication's default, After 1 week");
  await chooseExpires(tab, PUBLISH, 'Never');
  await untilReady(tab);
  await publish(tab);
  const second = await tab.evaluate<string>(`${q(`${PUBLISH} .mp-pub-dateline`)}.innerText`);
  check(!second.includes('Expires'), `Never against a one-week default publishes an entry with no date: ${JSON.stringify(second)}`);
  await closePublish(tab);
  const after = (await bridge(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0];
  const copy = (await bridge(tab, 'identity.read', { projectId })).passkey;
  log(`the passkey's copy: ${copy}, log ${JSON.stringify(after.log)}`);
  check(copy === 'current', 'the passkey holds the value just written');
  const value = await carried(tab);
  check(value.titles.join() === 'Next', `the passkey's value now carries only the second entry: ${JSON.stringify(value)}`);
  const home = await tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="edition"] .mp-list-title')].map((e) => e.textContent.trim())`);
  check(home.join() === 'No. 2 · Next' && !(await tab.evaluate<boolean>(`!!${q('[data-part="earlier"]')}`)), `home lists only No. 2: ${home.join()}`);

  for (const problem of tab.problems) throw new Error(`FAIL ${problem}`);
  console.log(`ok   expiry in Studio: Expires on the card and the row, the reader and /print refuse after, home and the passkey's value drop the entry. Screenshots in ${SHOTS}`);
} finally {
  tab.close();
}
