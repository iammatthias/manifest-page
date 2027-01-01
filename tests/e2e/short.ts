// Short links through Studio's screens and the reader (DESIGN 34.6, 34.13, 34.14), on a Worker this
// script starts itself: it is restarted once, with SHORT_LINK_ADMINS naming the passkey the first
// browser has just made, as the owner's variable names theirs.
//
//   a. An admin shortens an issue; a reader opens the /s/ link and sees that issue verified.
//   b. The publication's list goes on; an earlier short link is added and a later one joins by itself;
//      the list's link shows both.
//   c. One is removed from the list; one short link is removed.
//   d. The list goes off and its link stops.
//   e. /admin grants a second account, which can then shorten; revoke, and it cannot; "Remove their
//      short links" stops the link it made. The account adds a passkey: keys from its older link are
//      refused until the admin revokes, removes and grants again. Removing Studio from that browser
//      takes what it kept.
//
// No request to /s/api holds a credential ID or an issue key. Evidence class: Chromium's virtual
// authenticator and a local D1. Screenshots go to tests/e2e/out/short-*.png.
//
//   bun run build && CHROME_PATH=... CDP_PORT_OFFSET=... SHORT_PORT=8885 bun tests/e2e/short.ts
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectLink } from '../../packages/protocol/src/v2';
import { launch, type Tab } from './cdp';
import { countPrompts, prompts } from './prompts';

const PORT = process.env['SHORT_PORT'] ?? '8885';
process.env['BASE_PORT'] = PORT;
const S = await import('./studio');
const R = await import('./reader');
const { check, q, byText, pointerClick, textOf, STUDIO, READER } = S;

const ROOT = join(import.meta.dir, '../..');
const OUT = join(import.meta.dir, 'out');
const STATE = mkdtempSync(join(tmpdir(), 'manifest-short-'));
mkdirSync(OUT, { recursive: true });

// ---- The Worker ----

let server: ReturnType<typeof Bun.spawn> | null = null;
async function serve(admins: string) {
  await stop();
  server = Bun.spawn(
    [join(ROOT, 'apps/web/node_modules/.bin/wrangler'), 'dev', '--port', PORT, '--inspector-port', String(Number(PORT) + 1), '--persist-to', STATE,
      '--var', 'USAGE_HASH_KEY:0123456789abcdef0123456789abcdef0123456789abcdef', '--var', 'SHORT_NONCE_KEY:abcdef0123456789abcdef0123456789abcdef0123456789',
      ...(admins ? ['--var', `SHORT_LINK_ADMINS:${admins}`] : [])],
    { cwd: join(ROOT, 'apps/web'), stdout: 'ignore', stderr: 'ignore' },
  );
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/`, { headers: { host: `manifest.localhost:${PORT}` } }).then((r) => r.ok, () => false)) return;
    await Bun.sleep(200);
  }
  throw new Error('FAIL the Worker did not start');
}
async function stop() {
  server?.kill('SIGINT');
  await server?.exited;
  server = null;
}

// ---- The browsers ----

/** The limiter counts by client address, 20 writes a minute: each step of the journey is its own client. */
let client = 0;
async function step(name: string, ...tabs: Tab[]) {
  client++;
  for (const tab of tabs) await tab.send('Network.setExtraHTTPHeaders', { headers: { 'CF-Connecting-IP': `10.1.0.${client}` } });
  console.log(`\n-- ${name}`);
}

const NONCE_DELAY = 400;
/** Every body this page sends to /s/api, kept where a reload does not lose it; and what Copy puts on the clipboard. */
const RECORD = `(() => {
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (String(input).startsWith('/s/api/') && init?.body) localStorage.setItem('e2e.sent', (localStorage.getItem('e2e.sent') ?? '') + String(init.body) + '\\n');
    // A phone's round trip: a nonce asked for after the tap would hold the passkey sheet back this long.
    if (String(input) === '/s/api/nonce') return new Promise((done) => setTimeout(done, ${NONCE_DELAY})).then(() => real(input, init));
    return real(input, init);
  };
  if (navigator.clipboard) navigator.clipboard.writeText = async (text) => void (window.__copied = text);
})();`;

async function studioBrowser(port: number) {
  const tab = await launch(port);
  await tab.send('Network.enable');
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });
  await countPrompts(tab);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const { authenticatorId } = await S.withPasskey(tab);
  return { tab, authenticatorId };
}

const size = (tab: Tab, width: number) => tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
/** A screenshot at each width, failing when the page or an open dialog is wider than its box. */
async function shots(tab: Tab, name: string, widths = [320, 390, 768, 1280], reveal = '') {
  for (const width of widths) {
    await size(tab, width);
    await Bun.sleep(350);
    if (reveal) await tab.evaluate(`${q(reveal)}.scrollIntoView({ block: 'center' })`);
    const over = await tab.evaluate<string>(`[...document.querySelectorAll('dialog[open], dialog[open] .mp-dialog-body, html')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName + ' ' + e.scrollWidth + '>' + e.clientWidth).join()`);
    check(over === '', `${name} fits ${width} wide${over ? `: ${over}` : ''}`);
    await tab.screenshot(join(OUT, `short-${name}-${width}.png`));
  }
  await size(tab, 1280);
}

/** An issue's row on home: "No. 2 · Title", or the title alone for an issue without a publication. */
const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.split(' · ').at(-1) === ${JSON.stringify(title)})`;
const DIALOG = '[data-part="short-dialog"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const SWITCH = '[data-part="short-list-switch"]';

/** Publishes an issue and returns its full link, as home holds it for "Open". */
async function publishIssue(tab: Tab, title: string, first = false): Promise<string> {
  if (!first) await S.newDraft(tab);
  await S.writeDraft(tab, { title, body: `${title}, as written.` });
  await S.publish(tab);
  await S.closePublish(tab);
  await tab.until(`${row(title)}?.dataset.link`, `the link of ${title}`, 20_000);
  return tab.evaluate<string>(`${row(title)}.dataset.link`);
}

async function home(tab: Tab) {
  await tab.send('Page.navigate', { url: 'about:blank' });
  if ((await S.openGate(tab, '/')) === 'writing') await S.goHome(tab);
  await tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'home', 20_000);
}

/** A sheet's opening motion is over, so a tap lands where the button rests. */
const still = (tab: Tab) => tab.until(`document.getAnimations().every((a) => a.playState !== 'running')`, 'the sheet to come to rest');

async function openShort(tab: Tab, title: string) {
  await tab.until(`${row(title)}?.querySelector('[data-part="short-link-open"]')`, `"Short link" on ${title}`, 15_000);
  await pointerClick(tab, `${row(title)}.querySelector('[data-part="edition-more"]')`);
  await pointerClick(tab, `${row(title)}.querySelector('[data-part="short-link-open"]')`);
  await tab.until(`${q(DIALOG)}?.open && (${q(`${DIALOG} [data-part="short-make"]`)} || ${q(`${DIALOG} [data-part="short-remove"]`)} || ${q(`${DIALOG} [data-part="short-why"]`)})`, 'the short link dialog', 20_000);
  await still(tab);
}
async function closeShort(tab: Tab) {
  await pointerClick(tab, byText(DIALOG, 'Close'));
  await tab.until(`!${q(DIALOG)}`, 'the dialog to close');
}
const shortUrlIn = (tab: Tab, scope: string) => tab.evaluate<string>(`${q(`${scope} [data-part="short-url"]`)}?.value ?? ''`);

/** Presses `selector` and waits for `settled`, or throws with the words of `alerts`. */
async function press(tab: Tab, selector: string, settled: string, what: string, alerts = 'dialog[open] [role="alert"]') {
  await tab.until(`${q(selector)} && !${q(selector)}.disabled`, selector, 15_000);
  await pointerClick(tab, q(selector));
  await tab.until(`(${settled}) || ${q(alerts)}`, what, 20_000);
  const problem = await textOf(tab, alerts);
  if (problem) throw new Error(`FAIL ${what}: ${problem}`);
}

const SHORT_URL = /\/s\/[a-z]{3,9}(-[a-z]{3,9}){2}#k=[A-Za-z0-9_-]{22}$/;
async function make(tab: Tab, title: string): Promise<string> {
  await openShort(tab, title);
  await press(tab, `${DIALOG} [data-part="short-make"]`, q(`${DIALOG} [data-part="short-remove"]`), `a short link for ${title}`);
  const url = await shortUrlIn(tab, DIALOG);
  check(SHORT_URL.test(url) && url.startsWith(READER), `${title} has the short link ${url.replace(/#.*/, '')}#k=…`);
  return url;
}

async function openSettings(tab: Tab) {
  await pointerClick(tab, q('[data-part="settings"]'));
  await tab.until(`${q(`${SETTINGS} ${SWITCH}`)} && !${q(`${SETTINGS} ${SWITCH}`)}.disabled`, '"List of issues"', 20_000);
  await still(tab);
}
async function closeSettings(tab: Tab) {
  await pointerClick(tab, byText(SETTINGS, 'Cancel'));
  await tab.until(`!${q(SETTINGS)}.open`, 'the settings to close');
}

/** The reader's /s/ page once it has settled: the issue's title, the list's rows, or the one line. */
async function reads(tab: Tab, url: string): Promise<{ issue: string; list: string[]; line: string }> {
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.until(`location.href === 'about:blank'`, 'about:blank');
  await tab.send('Page.navigate', { url });
  await tab.until(
    `['verified','rejected','content-rejected','render-failed','expired'].includes(${q('.mr-reader')}?.dataset.readerState) || (${q('.mr-site-title')} && !${q('.mr-site [role="status"]')} && ${q('.mr-site-title')}.textContent !== 'Checking')`,
    'the short link to settle',
    20_000,
  );
  const state = await R.readerState(tab);
  return {
    issue: state === 'verified' ? await R.editionTitle(tab) : '',
    list: await tab.evaluate<string[]>(`[...document.querySelectorAll('.mr-site li a')].map((a) => a.textContent.trim())`),
    line: state ? '' : await textOf(tab, '.mr-site-title'),
  };
}
const FAILED = 'This short link does not open. Check that you copied all of it.';

type Device = { tab: Tab; authenticatorId: string; added?: string };
const credentialIds = async (b: Device) =>
  (await Promise.all([b.authenticatorId, ...(b.added ? [b.added] : [])].map(async (authenticatorId) => (await b.tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as { credentialId: string }[])))
    .flat()
    .map(({ credentialId }) => Buffer.from(credentialId, 'base64').toString('base64url'));

async function sentCarriesNoSecret(b: Device, urls: string[]) {
  const sent = await b.tab.evaluate<string>(`localStorage.getItem('e2e.sent') ?? ''`);
  const secrets = [...(await credentialIds(b)), ...urls.map((url) => url.split('#k=')[1]!)];
  check(sent.includes('"assertion"') && secrets.length > 1 && secrets.every((secret) => !sent.includes(secret)) && !sent.includes('rawId'), `nothing sent to /s/api holds a credential ID or an issue key (${sent.length} characters, ${secrets.length} secrets)`);
}

const PASSKEYS = 'dialog[data-part="passkeys"]';
const presence = (tab: Tab, authenticatorId: string, enabled: boolean) => tab.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled });
/** Adds a passkey on a security key through Passkeys, which starts the account's next key set. */
async function addPasskey(b: Device) {
  const { authenticatorId: second } = await b.tab.send('WebAuthn.addVirtualAuthenticator', { options: { ...S.authenticatorOptions(), transport: 'usb' } });
  b.added = second;
  /** Which device answers the next prompt: the new security key, or the passkey already here. */
  const answers = async (which: 'new' | 'old') => {
    await presence(b.tab, b.authenticatorId, which === 'old');
    await presence(b.tab, second, which === 'new');
  };
  await pointerClick(b.tab, q('#mp-account-menu [data-part="passkeys"]'));
  const add = q(`${PASSKEYS} [data-part="add-passkey"]`);
  await b.tab.until(`${add} && !${add}.disabled`, 'Add a passkey', 20_000);
  await answers('new');
  await pointerClick(b.tab, add);
  const prompt = q(`${PASSKEYS} [data-part="passkey-prompt"]`);
  for (const [label, which] of [['Create passkey', 'new'], ['Confirm', 'new'], ['Approve', 'old'], ['Save to new passkey', 'new']] as const) {
    await b.tab.until(`${prompt}?.textContent.trim() === ${JSON.stringify(label)}`, `"${label}"`, 20_000).catch(async (error: Error) => {
      throw new Error(`${error.message}: the dialog says ${await textOf(b.tab, PASSKEYS)}`);
    });
    await answers(which);
    await pointerClick(b.tab, prompt);
  }
  await b.tab.until(q(`${PASSKEYS} [data-tone="success"]`), 'the added passkey', 20_000);
  await answers('old');
  await pointerClick(b.tab, q(`${PASSKEYS} .mp-dialog-close`));
}

/** The last short-link prompt followed its tap at once: its nonce was already here. */
async function promptAtOnce(tab: Tab, what: string) {
  const last = (await prompts(tab)).at(-1);
  check(last?.sinceTap !== null && last!.sinceTap < NONCE_DELAY / 2, `${what}: the passkey sheet follows the tap, not the network (${Math.round(last?.sinceTap ?? -1)} ms)`);
}

const browsers: Tab[] = [];
// A reader asking for a short link that has stopped, the request this journey blocks, and a removal of a short link already gone.
const expected: RegExp[] = [/status of 404 .*\/s\/api\/[a-z-]+$/, /ERR_BLOCKED_BY_CLIENT .*\/s\/api\/[a-z-]+$/];
// The one refused grant of the older keys.
const olderRefused = /status of 409 .*\/s\/api\/write$/;
try {
  await serve('');
  const admin = await studioBrowser(9360);
  const reader = await launch(9361);
  const writer = await studioBrowser(9362);
  browsers.push(admin.tab, reader, writer.tab);
  await reader.send('Network.enable');

  await step('enrol the admin', admin.tab);
  await S.openStudio(admin.tab, '/', { publication: 'Field Notes' });
  const firstLink = await publishIssue(admin.tab, 'First walk', true);
  check(!(await admin.tab.evaluate<boolean>(`!!${row('First walk')}.querySelector('[data-part="short-link-open"]')`)), 'an account with no grant sees no "Short link"');
  check((await admin.tab.evaluate<string>(`localStorage.getItem('e2e.sent') ?? ''`)) === '', 'an account that is not invited sends nothing about itself');
  const inspected = await inspectLink({ form: 'url', url: firstLink }, { profile: { origin: STUDIO, rpId: new URL(STUDIO).hostname }, readerOrigin: READER, now: Date.now() });
  if (!('verified' in inspected)) throw new Error(`FAIL the admin's link did not verify: ${inspected.status}`);
  const keys = [...inspected.verified.authority.keys.values()].map(({ keyId, publicKey }) => ({ keyId, x: publicKey.x, y: publicKey.y }));
  // Home's own question about short links is over before the Worker goes down.
  await Bun.sleep(2 * NONCE_DELAY);
  await serve(JSON.stringify([{ publisher: inspected.verified.publisher.publisherId, keys }]));

  // ---- a ----
  await step('a. shorten an issue', admin.tab, reader);
  await home(admin.tab);
  await publishIssue(admin.tab, 'Second walk');
  const first = await make(admin.tab, 'First walk');
  await pointerClick(admin.tab, q(`${DIALOG} [data-part="short-copy"]`));
  await admin.tab.until(`window.__copied === ${JSON.stringify(first)}`, 'Copy to put the short link on the clipboard');
  await closeShort(admin.tab);
  const opened = await reads(reader, first);
  await shots(reader, 'issue-page', [390, 1280]);
  check(opened.issue === 'First walk' && (await R.signatureLine(reader)).includes('Signature valid'), 'the short link opens "First walk", verified');

  // ---- b ----
  await step('b. list on, list two issues', admin.tab, reader);
  await openSettings(admin.tab);
  check(!(await admin.tab.evaluate<boolean>(`${q(SWITCH)}.checked`)), '"List of issues" starts off');
  await press(admin.tab, `${SETTINGS} ${SWITCH}`, `${q(SWITCH)}.checked && ${q(`${SETTINGS} [data-part="short-url"]`)}`, 'turning the list on');
  const list = await shortUrlIn(admin.tab, SETTINGS);
  await shots(admin.tab, 'list-setting', undefined, SWITCH);
  await closeSettings(admin.tab);
  await openSettings(admin.tab);
  await admin.tab.until(`${q(SWITCH)}.checked`, 'the list to read as on again');
  check((await shortUrlIn(admin.tab, SETTINGS)) === list, 'opened again, the list is on with the same link');
  await closeSettings(admin.tab);

  await openShort(admin.tab, 'First walk');
  await press(admin.tab, `${DIALOG} [data-part="short-add"]`, q(`${DIALOG} [data-part="short-unlist"]`), 'adding the earlier link to the list');
  await promptAtOnce(admin.tab, 'adding to the list');
  await shots(admin.tab, 'short-link');
  await closeShort(admin.tab);
  const second = await make(admin.tab, 'Second walk');
  check(await admin.tab.evaluate<boolean>(`!!${q(`${DIALOG} [data-part="short-link"][data-listed]`)}`), 'a short link made while the list is on is listed');
  await promptAtOnce(admin.tab, 'shortening');
  await closeShort(admin.tab);
  const both = await reads(reader, list);
  check(JSON.stringify(both.list) === JSON.stringify(['No. 2 · Second walk', 'No. 1 · First walk']), `the list shows both issues: ${both.list.join(' | ')}`);
  await shots(reader, 'list-page', [390, 1280]);

  // ---- c ----
  await step('c. unlist one, remove one short link', admin.tab, reader);
  await openShort(admin.tab, 'First walk');
  await press(admin.tab, `${DIALOG} [data-part="short-unlist"]`, q(`${DIALOG} [data-part="short-add"]`), 'removing from the list');
  await closeShort(admin.tab);
  const one = await reads(reader, list);
  check(JSON.stringify(one.list) === JSON.stringify(['No. 2 · Second walk']), `the list shows only the other issue: ${one.list.join(' | ')}`);
  check((await reads(reader, first)).issue === 'First walk', 'the short link still opens its issue');

  await openShort(admin.tab, 'First walk');
  await pointerClick(admin.tab, q(`${DIALOG} [data-part="short-remove"]`));
  const words = `${await textOf(admin.tab, `${DIALOG} .mp-dialog-title`)}. ${await textOf(admin.tab, `${DIALOG} .mp-dialog-body > p`)}`;
  check(words === 'Remove short link. This short link stops working. The full link still works.', `the removal says: ${words}`);
  await shots(admin.tab, 'remove');
  await press(admin.tab, `${DIALOG} [data-part="short-remove-confirm"]`, q(`${DIALOG} [data-part="short-make"]`), 'removing the short link');
  await closeShort(admin.tab);
  check((await reads(reader, first)).line === FAILED, 'the removed short link no longer opens');
  check((await R.openLink(reader, firstLink)).state === 'verified', 'the full link still works');

  // ---- d ----
  await step('d. list off', admin.tab, reader);
  await openSettings(admin.tab);
  await press(admin.tab, `${SETTINGS} ${SWITCH}`, `!${q(SWITCH)}.checked`, 'turning the list off');
  await promptAtOnce(admin.tab, 'the list switch');
  check((await shortUrlIn(admin.tab, SETTINGS)) === '', 'off, no list link is shown');
  await closeSettings(admin.tab);
  check((await reads(reader, list)).line === FAILED, "the list's link no longer opens");
  check((await reads(reader, second)).issue === 'Second walk', "an issue's own short link still opens");
  await reader.send('Network.setBlockedURLs', { urls: ['*/s/api/*'] });
  check((await reads(reader, second)).line === 'This short link did not load. Wait a minute and try again.', 'a request that fails is not called a wrong link');
  await reader.send('Network.setBlockedURLs', { urls: [] });
  await sentCarriesNoSecret(admin, [first, second, list]);

  await step('an issue without a publication', admin.tab, reader);
  await home(admin.tab);
  await S.newDraft(admin.tab);
  await S.writeDraft(admin.tab, { title: 'A Postcard', body: 'Wish you were here.' });
  await S.pressPublish(admin.tab);
  await S.choosePublication(admin.tab, 'No publication');
  await S.publish(admin.tab);
  await S.closePublish(admin.tab);
  await home(admin.tab);
  const postcard = await make(admin.tab, 'A Postcard');
  check((await textOf(admin.tab, `${DIALOG} [data-part="short-issue"]`)) === 'A Postcard', 'its sheet names it by title, with no number');
  check(!(await admin.tab.evaluate<boolean>(`!!${q(`${DIALOG} :is([data-part="short-add"], [data-part="short-unlist"], [data-part="short-remake"])`)}`)), 'its sheet offers nothing about a list');
  await closeShort(admin.tab);
  await pointerClick(admin.tab, `${row('A Postcard')}.querySelector('[data-part="edition-more"]')`);
  await pointerClick(admin.tab, `${row('A Postcard')}.querySelector('[data-part="settings"]')`);
  await admin.tab.until(`${q(SETTINGS)}?.open && ${q(`${SETTINGS} [data-part="publication-id"]`)}`, 'its settings', 20_000);
  await Bun.sleep(2000);
  check(!(await admin.tab.evaluate<boolean>(`!!${q(SWITCH)}`)), 'its settings have no "List of issues"');
  await closeSettings(admin.tab);
  const alone = await reads(reader, postcard);
  check(alone.issue === 'A Postcard' && (await R.publicationName(reader)) === '' && (await textOf(reader, '.mp-pub-number')) === '', 'its short link shows the issue with no publication frame');
  await shots(reader, 'alone-page', [390, 1280]);

  // ---- e ----
  await step('e. grant a second account', admin.tab, writer.tab, reader);
  await S.openStudio(writer.tab, '/', { publication: 'Other Notes' });
  const olderLink = await publishIssue(writer.tab, 'Harbour', true);
  await publishIssue(writer.tab, 'Causeway');

  await home(admin.tab);
  await admin.tab.until(`!!${q('[data-part="short-admin"]')}`, 'the admin link on home', 15_000);
  await pointerClick(admin.tab, q('[data-part="short-admin"]'));
  await admin.tab.until(`${q('[data-part="admin-show"]')} && !${q('[data-part="admin-show"]')}.disabled`, '/admin', 20_000);
  check(!(await admin.tab.evaluate<boolean>(`!!${q('[data-part="admin-link"]')} || !!${q('[data-part="admin-grants"]')}`)), '/admin shows nothing before the passkey');
  await shots(admin.tab, 'admin-closed');
  const ADMIN_ALERT = 'main[data-admin] [role="alert"]';
  const adminPress = (selector: string, settled: string, what: string) => press(admin.tab, selector, settled, what, ADMIN_ALERT);
  const told = (word: string) => `${q('main[data-admin] [role="status"]')}?.textContent.includes(${JSON.stringify(word)})`;
  /** Pastes a link and checks it. */
  const checkLink = async (link: string) => {
    await admin.tab.evaluate(`(() => { const f = ${q('[data-part="admin-link"]')}; f.focus(); f.select(); })()`);
    await admin.tab.type(link);
    await adminPress('[data-part="admin-check"]', q('[data-part="admin-checked"]'), 'checking the link');
  };
  await adminPress('[data-part="admin-show"]', q('[data-part="admin-link"]'), 'showing the grants');
  await checkLink(olderLink);
  check((await textOf(admin.tab, 'main[data-admin]')).includes('These are the keys in this link. If the link is old, they may be retired.') && (await admin.tab.evaluate<number>(`document.querySelectorAll('[data-part="admin-checked"] > dd').length`)) === 3, 'before the grant: publisher ID, key set and key IDs, and the warning');
  await shots(admin.tab, 'admin-checked');
  await adminPress('[data-part="admin-grant"]', q('[data-part="admin-grant-row"]'), 'granting');
  await shots(admin.tab, 'admin-granted');
  await promptAtOnce(admin.tab, 'granting');

  await step('e. the granted account shortens', writer.tab, reader);
  await home(writer.tab);
  const harbour = await make(writer.tab, 'Harbour');
  await closeShort(writer.tab);
  check(!(await writer.tab.evaluate<boolean>(`!!${q('[data-part="short-admin"]')}`)), 'a granted writer sees no admin link');
  check((await reads(reader, harbour)).issue === 'Harbour', "the granted account's short link opens");

  await step('e. revoke', admin.tab, writer.tab, reader);
  await adminPress('[data-part="admin-revoke"]', q('[data-part="admin-grant-row"][data-revoked]'), 'revoking');
  await openShort(writer.tab, 'Causeway');
  await pointerClick(writer.tab, q(`${DIALOG} [data-part="short-make"]`));
  await writer.tab.until(q(`${DIALOG} [role="alert"]`), 'the refusal', 20_000);
  check((await textOf(writer.tab, `${DIALOG} [role="alert"]`)) === 'This account cannot make short links.', 'revoked, the account cannot shorten');
  await closeShort(writer.tab);
  await home(writer.tab);
  await Bun.sleep(1000);
  check(!(await writer.tab.evaluate<boolean>(`!!document.querySelector('[data-part="short-link-open"]')`)), 'loaded again, it sees no "Short link"');
  check((await reads(reader, harbour)).issue === 'Harbour', 'a revoke leaves the short links already made');

  await step('e. remove their short links', admin.tab, reader);
  await adminPress('[data-part="admin-purge"]', told('removed'), 'removing their short links');
  check((await reads(reader, harbour)).line === FAILED, 'their short link no longer opens');
  check((await reads(reader, second)).issue === 'Second walk', "the admin's own still opens");

  await step('e. a newer key set, then the older keys again', admin.tab, writer.tab, reader);
  await home(writer.tab);
  await addPasskey(writer);
  await home(writer.tab);
  const newerLink = await publishIssue(writer.tab, 'Breakwater');
  await checkLink(newerLink);
  await adminPress('[data-part="admin-grant"]', told('Granted'), 'granting the newer keys');
  await checkLink(olderLink);
  await pointerClick(admin.tab, q('[data-part="admin-grant"]'));
  await admin.tab.until(q(ADMIN_ALERT), 'the older keys to be refused', 20_000);
  check((await textOf(admin.tab, ADMIN_ALERT)) === 'These keys are older than the grant. To use them, revoke, remove their short links, then grant again.', 'keys from an older link are refused, with the way back');
  await adminPress('[data-part="admin-revoke"]', told('Revoked'), 'revoking before the older keys');
  await adminPress('[data-part="admin-purge"]', told('removed'), 'removing before the older keys');
  await checkLink(olderLink);
  await adminPress('[data-part="admin-grant"]', told('Granted'), 'granting the older keys');
  await home(writer.tab);
  const causeway = await make(writer.tab, 'Causeway');
  await closeShort(writer.tab);
  check((await reads(reader, causeway)).issue === 'Causeway', 'after revoke, removal and a grant of the older keys, the account shortens again');
  await openShort(writer.tab, 'Harbour');
  await pointerClick(writer.tab, q(`${DIALOG} [data-part="short-remove"]`));
  await press(writer.tab, `${DIALOG} [data-part="short-remove-confirm"]`, q(`${DIALOG} [data-part="short-make"]`), 'clearing a short link the admin had removed');
  await closeShort(writer.tab);

  await step('e. the grant list as the server holds it', admin.tab);
  await admin.tab.send('Page.reload');
  await admin.tab.until(`${q('[data-part="admin-show"]')} && !${q('[data-part="admin-show"]')}.disabled`, '/admin again', 20_000);
  await adminPress('[data-part="admin-show"]', q('[data-part="admin-grant-row"]'), 'showing the grants again');
  check((await admin.tab.evaluate<number>(`document.querySelectorAll('[data-part="admin-grant-row"]:not([data-revoked])').length`)) === 1, 'the server answers the one grant, not revoked');

  // Grant, revoke, purge and admin-read too: the admin's whole record.
  await sentCarriesNoSecret(admin, [first, second, list]);
  const adminSent = await admin.tab.evaluate<string>(`localStorage.getItem('e2e.sent') ?? ''`);
  check(['grant', 'revoke', 'purge', 'admin-read'].every((op) => adminSent.includes(op)), 'that record holds the admin ops');
  await sentCarriesNoSecret(writer, [harbour, causeway]);
  await step('forget', writer.tab);
  const KEPT = `Object.keys(localStorage).filter((key) => key.startsWith('manifest.studio.short-links.')).length`;
  await home(writer.tab);
  check((await writer.tab.evaluate<number>(KEPT)) === 1, 'the browser keeps the short links it made');
  await pointerClick(writer.tab, q('[data-part="remove-from-browser"]'));
  const remove = q('dialog[open] [data-part="remove"]');
  await writer.tab.until(`${remove} && !${remove}.disabled`, 'the removal', 20_000);
  await pointerClick(writer.tab, remove);
  await writer.tab.until(`${q('[data-part="gate"]')}?.dataset.gate === 'new'`, 'Studio removed', 20_000);
  check((await writer.tab.evaluate<number>(KEPT)) === 0, 'removing Studio from the browser takes the kept short links');

  const refusals = writer.tab.problems.concat(admin.tab.problems).filter((problem) => olderRefused.test(problem));
  const problems = browsers.flatMap((tab) => tab.problems).filter((problem) => !expected.some((line) => line.test(problem)) && !olderRefused.test(problem));
  check(problems.length === 0 && refusals.length === 1, `no console errors but the one refused grant (${refusals.length})${problems.length ? `:\n${problems.join('\n')}` : ''}`);
} catch (error) {
  for (const [i, tab] of browsers.entries()) await tab.screenshot(join(OUT, `short-failed-${i}.png`)).catch(() => {});
  for (const tab of browsers) console.log(tab.problems.join('\n'));
  throw error;
} finally {
  for (const tab of browsers) tab.close();
  await stop();
  rmSync(STATE, { recursive: true, force: true });
}
process.exit(0);
