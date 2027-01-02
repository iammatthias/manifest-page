// Short links through Studio's screens and the reader (DESIGN 34.6, 34.13, 34.14), on a Worker this
// script starts itself: it is restarted once, with SHORT_LINK_ADMINS naming the passkey the first
// browser has just made, as the owner's variable names theirs.
//
//   a. An admin shortens an issue; a reader opens the /s/ link and sees that issue verified.
//   b. The publication's list goes on; an earlier short link is added and a later one joins by itself;
//      the list's link shows both.
//   c. One is removed from the list; one short link is removed.
//      Later, every issue the list lacks is added with one prompt, and one more whose answer is lost.
//   d. The list goes off and its link stops.
//   e. /admin grants a second account, which can then shorten; revoke, and it cannot; "Remove their
//      short links" stops the link it made. The account adds a passkey: keys from its older link are
//      refused until the admin revokes, removes and grants again. Removing Studio from that browser
//      takes what it kept.
//      Before the list goes off, an answer is lost: the short link it was for stays, unconfirmed.
//   g. A project of the `manifest` command asks for approval by link, is granted, turns its page on and publishes to it.
//   f. An issue signed to expire: its short link and its full link show the same notice, before and
//      after the Worker collects the row, and Studio can still remove the short link.
//
// No request to /s/api holds a credential ID or an issue key. Evidence class: Chromium's virtual
// authenticator and a local D1. Screenshots go to tests/e2e/out/short-*.png.
//
//   bun run build && CHROME_PATH=... CDP_PORT_OFFSET=... SHORT_PORT=8885 bun tests/e2e/short.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../../packages/cli/src/cli';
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
const SETTINGS = '[data-part="settings-page"]';
const SWITCH = '[data-part="short-list-switch"]';
/** An issue on the list's public page, and how a test reads it: "No. 2 · Title". */
const ISSUE = '.mp-pub-index a';
const issuesShown = `[...document.querySelectorAll('${ISSUE}')].map((a) => a.querySelector('.mp-pub-index-number').textContent + ' · ' + a.querySelector('.mp-pub-index-title').textContent)`;

/** Publishes an issue and returns its full link, as home holds it for "Open". */
async function publishIssue(tab: Tab, title: string, first = false): Promise<string> {
  if (!first) await S.newDraft(tab);
  await S.writeDraft(tab, { title, body: `${title}, as written.` });
  await S.publish(tab);
  await S.closePublish(tab);
  await tab.until(`${row(title)}?.dataset.link`, `the link of ${title}`, 20_000);
  return tab.evaluate<string>(`${row(title)}.dataset.link`);
}

/** A project of the `manifest` command, signing for this Worker. Its key stays in memory: SYNTHETIC, never the login keychain. */
async function commandProject() {
  const cwd = mkdtempSync(join(STATE, 'command-'));
  const keys = new Map<string, string>();
  const vault = { kind: 'memory (test only)', put: async (r: string, s: string) => void keys.set(r, s), get: async (r: string) => keys.get(r) ?? null, remove: async (r: string) => void keys.delete(r) };
  const site = ((url: URL, init: RequestInit) => fetch(`http://127.0.0.1:${PORT}${url.pathname}`, { ...init, headers: { ...(init.headers as Record<string, string>), host: url.host, 'CF-Connecting-IP': '10.2.0.1' } })) as unknown as typeof globalThis.fetch;
  const run = async (...argv: string[]) => {
    const said: string[] = [];
    const code = await runCli([...argv, '--json'], { cwd, vault, fetch: site, out: (t) => said.push(t), err: (t) => said.push(t), stdin: () => '', approve: async () => 'approved' });
    if (code !== 0) throw new Error(`FAIL manifest ${argv.join(' ')}: ${said.join(' ')}`);
    return JSON.parse(said.join('\n'));
  };
  await run('init');
  await run('publisher', 'create', '--policy', 'unattended', '--owner', 'agent', '--profile', `local:${PORT}`);
  await run('publication', 'create', '--title', 'Night Shift');
  const publish = async (title: string) => {
    writeFileSync(join(cwd, 'issue.md'), `# ${title}\n\nWritten by a command.\n`);
    const { draft } = await run('draft', 'create', '--title', title, '--file', 'issue.md');
    return run('publish', '--draft', draft.id, '--short');
  };
  return { run, publish };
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
/** The next write's answer is lost: after the Worker has done it, or on its way there. */
const loseAnswer = (tab: Tab, reaches: boolean) =>
  tab.evaluate(`void (() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      if (String(input) !== '/s/api/write') return real(input, init);
      window.fetch = real;
      if (${reaches}) await real(input, init);
      throw new TypeError('connection lost');
    };
  })()`);
const UNCONFIRMED = 'Studio got no answer when it made this short link. Open it to check that it works.';
const shortUrlIn = (tab: Tab, scope: string) => tab.evaluate<string>(`${q(`${scope} [data-part="short-url"]`)}?.value ?? ''`);

/** Presses `selector` and waits for `settled`, or throws with the words of `alerts`. */
/** Taps a control that signs once it is offered: it waits while the next nonce is on its way. */
async function tapSigns(tab: Tab, selector: string) {
  await tab.until(`${q(selector)} && !${q(selector)}.disabled`, selector, 15_000);
  await pointerClick(tab, q(selector));
}

async function press(tab: Tab, selector: string, settled: string, what: string, alerts = 'dialog[open] [role="alert"]') {
  await tapSigns(tab, selector);
  await tab.until(`(${settled}) || ${q(alerts)}`, what, 20_000).catch(async (error) => (await tab.screenshot(join(OUT, 'short-failed.png')), Promise.reject(error)));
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
  await tab.until(q(SETTINGS), 'the settings', 20_000);
  await tab.until(`${q(`${SETTINGS} ${SWITCH}`)} && !${q(`${SETTINGS} ${SWITCH}`)}.disabled`, '"List of issues"', 20_000);
  await still(tab);
}
async function closeSettings(tab: Tab) {
  await pointerClick(tab, q(`${SETTINGS} [data-part="settings-cancel"]`));
  await tab.until(`!${q(SETTINGS)}`, 'the settings to close');
}

/** The reader's /s/ page once it has settled: the issue's title, the list's rows, or the one line. */
async function reads(tab: Tab, url: string): Promise<{ issue: string; list: string[]; line: string }> {
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.until(`location.href === 'about:blank'`, 'about:blank');
  await tab.send('Page.navigate', { url });
  await tab.until(
    `['verified','rejected','content-rejected','render-failed','expired'].includes(${q('.mr-reader')}?.dataset.readerState) || ${q('.mr-site-title')} || (${q('.mp-pub-index')} && !${q('.mp-pub-index + [role="status"]')})`,
    'the short link to settle',
    20_000,
  );
  const state = await R.readerState(tab);
  return {
    issue: state === 'verified' ? await R.editionTitle(tab) : '',
    list: await tab.evaluate<string[]>(issuesShown),
    line: state ? '' : await textOf(tab, '.mr-site-title'),
  };
}
const NONE_LISTED = 'No issues are listed here.';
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

const clockAhead = (ms: number) => `(() => {
    const Real = Date;
    globalThis.Date = class Date extends Real {
      constructor(...args) { if (args.length === 0) super(Real.now() + ${ms}); else super(...args); }
      static now() { return Real.now() + ${ms}; }
    };
  })();`;
const clockBack = 'void (globalThis.Date = Object.getPrototypeOf(Date))';
/** Seven minutes pass and the page is shown again, so an open sheet renews its nonce before the next tap. */
const comeBackLater = (tab: Tab) => tab.evaluate(`${clockAhead(7 * 60_000)} document.dispatchEvent(new Event('visibilitychange'))`);

/** Shifts Date on every page this tab opens from now on, or puts it back. The page it has open keeps its clock. */
const shifts = new WeakMap<Tab, string>();
async function moveClock(tab: Tab, ms: number) {
  const before = shifts.get(tab);
  if (before) await tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: before });
  shifts.delete(tab);
  if (ms === 0) return;
  shifts.set(tab, (await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: clockAhead(ms) })).identifier);
}

/** The last short-link prompt followed its tap at once: its nonce was already here. */
async function promptAtOnce(tab: Tab, what: string) {
  const last = (await prompts(tab)).at(-1);
  check(last?.sinceTap !== null && last!.sinceTap < NONCE_DELAY / 2, `${what}: the passkey sheet follows the tap, not the network (${Math.round(last?.sinceTap ?? -1)} ms)`);
}

const browsers: Tab[] = [];
// A reader asking for a short link that has stopped, the request this journey blocks, and a removal of a short link already gone.
const expected: RegExp[] = [/status of 404 .*\/s\/api\/[a-z-]+$/, /status of 410 .*\/s\/api\/[a-z-]+$/, /ERR_BLOCKED_BY_CLIENT .*\/s\/api\/[a-z-]+$/];
// The one refused grant of the older keys.
const olderRefused = /status of 409 .*\/s\/api\/write$/;
// The one write of the account whose grant was revoked while its page was open.
const revokedRefused = /status of 403 .*\/s\/api\/write$/;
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
  await admin.tab.send('Page.navigate', { url: `${STUDIO}/admin` });
  await admin.tab.until(`${q('main[data-admin]')}?.textContent.includes('This account cannot change who makes short links.')`, '/admin to refuse', 20_000);
  await shots(admin.tab, 'admin-refused');
  check((await admin.tab.evaluate<string>(`localStorage.getItem('e2e.sent') ?? ''`)) === '', 'an account that is not invited sends nothing about itself, on home or on /admin');
  await home(admin.tab);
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
  check((await reads(reader, list)).line === NONE_LISTED, 'a list with no issue yet says so, and not that its link is broken');
  await shots(reader, 'list-empty', [390, 1280]);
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
  check((await reads(reader, list.replace(/#k=.*/, `#k=${'A'.repeat(22)}`))).line === FAILED, 'with a wrong key, a list that has issues does not open');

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
  // The sheet left open past its nonce's life: shown again it renews the nonce, and the tap that comes first opens no passkey sheet.
  const confirm = q(`${DIALOG} [data-part="short-remove-confirm"]`);
  await admin.tab.until(`!${confirm}.disabled`, 'the removal to be ready', 10_000);
  const askedBefore = (await prompts(admin.tab)).length;
  await admin.tab.evaluate(clockAhead(7 * 60_000));
  await pointerClick(admin.tab, confirm);
  check(await admin.tab.evaluate<boolean>(`${confirm}.disabled`) && (await prompts(admin.tab)).length === askedBefore, 'with an old nonce the tap opens nothing, and "Remove" waits for a new one');
  await admin.tab.until(`!${confirm}.disabled`, '"Remove" to be offered again', 10_000);
  await admin.tab.evaluate(clockAhead(7 * 60_000));
  await admin.tab.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  check(await admin.tab.evaluate<boolean>(`${confirm}.disabled`), 'the open sheet renews its nonce when the page is shown again');
  await admin.tab.until(`!${confirm}.disabled`, 'the renewed nonce', 10_000);
  await admin.tab.evaluate(clockBack);
  await admin.tab.evaluate(clockBack);
  await press(admin.tab, `${DIALOG} [data-part="short-remove-confirm"]`, q(`${DIALOG} [data-part="short-make"]`), 'removing the short link');
  await promptAtOnce(admin.tab, 'removing the short link');
  await closeShort(admin.tab);
  await reader.evaluate(`void dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))`);
  await reader.until(`${q('.mr-site-title')}?.textContent === ${JSON.stringify(FAILED)}`, 'the page that still showed the issue to ask again when it is restored', 10_000);
  check(!(await reader.evaluate<string>('document.body.textContent')).includes('First walk, as written.'), 'a restored page drops an issue whose short link was removed');
  check((await reads(reader, first)).line === FAILED, 'the removed short link no longer opens');
  check((await R.openLink(reader, firstLink)).state === 'verified', 'the full link still works');

  await step('an answer that is lost', admin.tab, reader);
  await home(admin.tab);
  await publishIssue(admin.tab, 'Third walk');
  await publishIssue(admin.tab, 'Fourth walk');
  await openShort(admin.tab, 'Third walk');
  await loseAnswer(admin.tab, true);
  await press(admin.tab, `${DIALOG} [data-part="short-make"]`, q(`${DIALOG} [data-part="short-unconfirmed"]`), 'the short link whose answer was lost');
  check((await textOf(admin.tab, `${DIALOG} [data-part="short-unconfirmed"]`)) === UNCONFIRMED, 'the short link whose answer was lost is shown, and says so');
  const unsure = await shortUrlIn(admin.tab, DIALOG);
  await pointerClick(admin.tab, q(`${DIALOG} [data-part="short-copy"]`));
  await admin.tab.until(`window.__copied === ${JSON.stringify(unsure)}`, 'Copy to take the unconfirmed short link');
  check(await admin.tab.evaluate<boolean>(`!!${q(`${DIALOG} [data-part="short-make"]`)} && !${q(`${DIALOG} [data-part="short-add"]`)}`), '"Make short link" stays beside it');
  await shots(admin.tab, 'unconfirmed');
  check((await reads(reader, unsure)).issue === 'Third walk', 'it was made, so it opens');
  await press(admin.tab, `${DIALOG} [data-part="short-make"]`, `!${q(`${DIALOG} [data-part="short-make"]`)}`, 'another short link beside it');
  const urls = await admin.tab.evaluate<string[]>(`[...document.querySelectorAll('${DIALOG} [data-part="short-url"]')].map((e) => e.value)`);
  check(urls.length === 2 && urls[0] === unsure && urls[1] !== unsure && (await reads(reader, urls[1]!)).issue === 'Third walk', 'the next one is another link, and it opens');
  await shots(admin.tab, 'unconfirmed-and-made');
  await pointerClick(admin.tab, q(`${DIALOG} [data-part="short-remove"]`));
  await press(admin.tab, `${DIALOG} [data-part="short-remove-confirm"]`, `!${q(`${DIALOG} [data-part="short-remove-confirm"]`)} && !${q(`${DIALOG} [data-part="short-unconfirmed"]`)}`, 'removing the unconfirmed one');
  check((await shortUrlIn(admin.tab, DIALOG)) === urls[1] && (await reads(reader, unsure)).line === FAILED, 'removed, it stops, and the other stays');
  await closeShort(admin.tab);
  await openShort(admin.tab, 'Fourth walk');
  await loseAnswer(admin.tab, false);
  await press(admin.tab, `${DIALOG} [data-part="short-make"]`, q(`${DIALOG} [data-part="short-unconfirmed"]`), 'the short link that was never made');
  check((await reads(reader, await shortUrlIn(admin.tab, DIALOG))).line === FAILED, 'one that never reached the Worker does not open');
  await pointerClick(admin.tab, q(`${DIALOG} [data-part="short-remove"]`));
  await tapSigns(admin.tab, `${DIALOG} [data-part="short-remove-confirm"]`);
  await admin.tab.until(q(`${DIALOG} [role="alert"]`), 'the sheet to say it cannot tell yet', 20_000);
  check((await textOf(admin.tab, `${DIALOG} [role="alert"]`)) === 'Studio cannot tell yet whether this short link was made. Try again in a few minutes.', 'one that may still be on its way is kept');
  await admin.tab.until(`!${q(`${DIALOG} [data-part="short-remove-confirm"]`)}.disabled`, 'the next nonce', 10_000);
  await comeBackLater(admin.tab);
  await tapSigns(admin.tab, `${DIALOG} [data-part="short-remove-confirm"]`);
  await admin.tab.until(`${q(`${DIALOG} [data-part="short-make"]`)} && !${q(`${DIALOG} [data-part="short-link"]`)}`, 'removing the one that was never made', 20_000);
  await admin.tab.evaluate(clockBack);
  await closeShort(admin.tab);

  await step('add every issue to the list', admin.tab, reader);
  const PARTS = { add: 'short-add-all', whole: 'short-list-whole', waiting: 'short-list-waiting' };
  const part = (name: keyof typeof PARTS) => `${SETTINGS} [data-part="${PARTS[name]}"]`;
  const offers = () => textOf(admin.tab, part('add'));
  await home(admin.tab);
  await publishIssue(admin.tab, 'Fifth walk');
  const fifth = await make(admin.tab, 'Fifth walk');
  await press(admin.tab, `${DIALOG} [data-part="short-unlist"]`, q(`${DIALOG} [data-part="short-add"]`), 'taking the fifth out of the list');
  await closeShort(admin.tab);
  await openSettings(admin.tab);
  await admin.tab.until(q(part('add')), 'the issues the list lacks', 20_000);
  check((await offers()) === 'Add all 3 issues', `the setting counts the issues the list lacks: ${await offers()}`);
  await shots(admin.tab, 'list-missing', undefined, part('add'));
  const asked3 = (await prompts(admin.tab)).length;

  // Another tab, here a frame, writes one of this account's short links: a real storage event reaches the page.
  const prefix = await admin.tab.evaluate<string>(`Object.keys(localStorage).find((key) => key.startsWith('manifest.studio.short-links.')).replace(/[^.]*$/, '')`);
  await admin.tab.evaluate(`void (() => {
    window.__other = document.body.appendChild(document.createElement('iframe')).contentWindow;
    const held = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.startsWith('${prefix}'))));
    __other.localStorage.setItem('${prefix}apple-brick-cloud', JSON.stringify({ ...held, slug: 'apple-brick-cloud', unconfirmed: true, createdAt: new Date().toISOString() }));
  })()`);
  await admin.tab.until(q(part('waiting')), 'the setting to see that another tab waits for an answer', 20_000);
  check(!(await admin.tab.evaluate<boolean>(`!!${q(part('add'))}`)), 'while another tab waits for an answer, nothing is offered here');
  await admin.tab.evaluate(`void (window.__gone = false, new MutationObserver(() => { if (!${q(part('add'))}) window.__gone = true; }).observe(${q(SETTINGS)}, { subtree: true, childList: true }), __other.localStorage.removeItem('${prefix}apple-brick-cloud'))`);
  await admin.tab.evaluate(clockAhead(7 * 60_000));
  await admin.tab.until(q(part('add')), 'the button to come back', 45_000);
  await admin.tab.evaluate('void (window.__gone = false)');
  await admin.tab.evaluate(`void __other.localStorage.setItem('${prefix}other', localStorage.getItem(Object.keys(localStorage).find((key) => key.startsWith('${prefix}'))))`);
  await admin.tab.until(`window.__gone && ${q(part('add'))}`, 'the button to go, and come back once the list was read again', 20_000);
  await admin.tab.evaluate(`void (__other.localStorage.removeItem('${prefix}other'), __other.frameElement.remove())`);
  await admin.tab.evaluate(clockBack);
  await Bun.sleep(1000);

  // A nonce from before the page slept is too old to sign with: the tap asks for another and opens no sheet.
  await admin.tab.until(`${q(part('add'))} && !${q(part('add'))}.disabled`, 'the button once more', 20_000);
  const nonces = () => admin.tab.evaluate<number>(`(localStorage.getItem('e2e.sent') ?? '').split('\\n').filter((line) => /^{"publisher":"[^"]+"}$/.test(line)).length`);
  const before = await nonces();
  await admin.tab.evaluate(clockAhead(14 * 60_000));
  await pointerClick(admin.tab, q(part('add')));
  check(await admin.tab.evaluate<boolean>(`${q(part('add'))}.disabled && ${q(SWITCH)}.disabled`), 'with an old nonce the tap opens nothing, and both controls wait for a new one');
  await admin.tab.until(`!${q(part('add'))}.disabled`, 'the button to be offered again', 10_000);
  check((await prompts(admin.tab)).length === asked3 && (await nonces()) === before + 1, 'no passkey sheet opened, and one nonce was asked for');
  await admin.tab.evaluate(clockAhead(7 * 60_000));
  await admin.tab.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  check(await admin.tab.evaluate<boolean>(`${q(part('add'))}.disabled`), 'the nonce is renewed when the page is shown again');
  await admin.tab.until(`!${q(part('add'))}.disabled`, 'the renewed nonce', 10_000);
  await admin.tab.evaluate(clockBack);
  await admin.tab.evaluate(clockBack);
  await press(admin.tab, part('add'), q(part('whole')), 'adding every issue');
  check((await prompts(admin.tab)).length === asked3 + 1, 'three issues join the list with one passkey prompt');
  await promptAtOnce(admin.tab, 'adding every issue');
  check((await textOf(admin.tab, part('whole'))) === 'Every issue is in the list.' && !(await admin.tab.evaluate<boolean>(`!!${q(part('add'))}`)), 'then nothing is left to add');
  await shots(admin.tab, 'list-whole', undefined, part('whole'));
  await closeSettings(admin.tab);
  const walks = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'].map((name, i) => `No. ${i + 1} · ${name} walk`);
  const listsFirst = async (n: number) => {
    const { list: rows } = await reads(reader, list);
    check(JSON.stringify(rows) === JSON.stringify(walks.slice(0, n).reverse()), `the list's page shows ${n}: ${rows.join(' | ')}`);
  };
  await listsFirst(5);
  await shots(reader, 'list-page-all');
  const face = await reader.evaluate<{ name: string; mark: boolean; dates: number; site: boolean; home: string; title: string }>(`({ name: ${q('h1.mp-pub-title')}?.textContent, mark: !!${q('.mp-pub-home .mp-mark')}, dates: document.querySelectorAll('.mp-pub-index time').length, site: ${q('.mp-shell-header')}.getBoundingClientRect().height > 0, home: ${q('.mp-pub-footer a')}?.textContent, title: document.title })`);
  check(face.name === 'Field Notes' && face.title === 'Field Notes' && face.mark && face.dates === 5 && !face.site, `the list is the publication's own page, with its mark, dates and no site header (${JSON.stringify(face)})`);
  for (const layout of ['folio', 'broadsheet', 'margin', 'cover', 'chapbook', 'card', 'letter']) {
    await reader.evaluate(`${q('.mp-pub')}.dataset.layout = ${JSON.stringify(layout)}`);
    await shots(reader, `list-layout-${layout}`, [320]);
  }
  check((await reads(reader, fifth)).issue === 'Fifth walk', 'the short link that was there before still opens its issue');
  await openShort(admin.tab, 'Fourth walk');
  await admin.tab.until(`document.querySelectorAll('${DIALOG} [data-part="short-link"][data-listed]').length === 1`, 'an issue added with the others to have a listed short link of its own', 20_000);
  await closeShort(admin.tab);

  await step('add every issue, and no answer comes', admin.tab, reader);
  await home(admin.tab);
  await publishIssue(admin.tab, 'Sixth walk');
  await openSettings(admin.tab);
  await admin.tab.until(q(part('add')), 'the new issue to be offered', 20_000);
  check((await offers()) === 'Add 1 issue', `a new issue is counted by the same button: ${await offers()}`);
  await loseAnswer(admin.tab, false);
  await press(admin.tab, part('add'), q(part('waiting')), 'the lost answer');
  check((await textOf(admin.tab, part('waiting'))) === 'Studio got no answer. Try again in a few minutes.' && !(await admin.tab.evaluate<boolean>(`!!${q(part('add'))}`)), 'with no answer the setting says so and offers nothing');
  await shots(admin.tab, 'list-waiting', undefined, part('waiting'));
  await admin.tab.evaluate(clockAhead(7 * 60_000));
  await admin.tab.until(q(part('add')), 'the open settings to offer the issue again', 45_000);
  check((await offers()) === 'Add 1 issue', 'after six minutes what never landed is offered again');
  await loseAnswer(admin.tab, true);
  await press(admin.tab, part('add'), q(part('whole')), 'the list to be read again after an answer that was lost');
  await admin.tab.evaluate(clockBack);
  await closeSettings(admin.tab);
  await listsFirst(6);
  const keptText = `Object.keys(localStorage).filter((key) => key.startsWith('manifest.studio.short-links.')).map((key) => localStorage.getItem(key)).join()`;
  check(!(await admin.tab.evaluate<string>(keptText)).includes('"unconfirmed"'), 'no short link is left unconfirmed');
  const addedUrls = await admin.tab.evaluate<string[]>(`Object.keys(localStorage).filter((key) => key.startsWith('manifest.studio.short-links.')).map((key) => JSON.parse(localStorage.getItem(key)).url)`);
  await sentCarriesNoSecret(admin, [...addedUrls, list]);

  // ---- d ----
  await step('d. list off', admin.tab, reader);
  await openSettings(admin.tab);
  await press(admin.tab, `${SETTINGS} ${SWITCH}`, `!${q(SWITCH)}.checked`, 'turning the list off');
  await promptAtOnce(admin.tab, 'the list switch');
  check((await shortUrlIn(admin.tab, SETTINGS)) === '', 'off, no list link is shown');
  await closeSettings(admin.tab);
  check((await reads(reader, list)).line === FAILED, "the list's link no longer opens");
  check((await reads(reader, second)).issue === 'Second walk', "an issue's own short link still opens");
  await reader.evaluate(`void (window.fetch = () => new Promise(() => {}), location.hash = ${JSON.stringify(new URL(first).hash)})`);
  await reader.until(`${q('.mr-checking')} && !document.body.textContent.includes('Second walk')`, 'the issue before to go while the next address is read', 5_000);
  check(!(await reader.evaluate<string>('document.title')).includes('Second walk'), 'a changed address shows nothing of the issue before it');
  await shots(reader, 'checking-page');
  await reader.send('Network.setBlockedURLs', { urls: ['*/s/api/*'] });
  check((await reads(reader, second)).line === 'This short link did not load. Wait a minute and try again.', 'a request that fails is not called a wrong link');
  await reader.send('Network.setBlockedURLs', { urls: [] });
  await sentCarriesNoSecret(admin, [first, second, list]);

  // ---- f ----
  await step('f. an issue that expires', admin.tab, reader);
  // Studio's clock runs behind by the issue's day and the grace, less a little: the day it signs ends while this journey runs.
  const LASTS = 60_000;
  await openSettings(admin.tab);
  await press(admin.tab, `${SETTINGS} ${SWITCH}`, `${q(SWITCH)}.checked && ${q(`${SETTINGS} [data-part="short-url"]`)}`, 'turning the list on again');
  const again = await shortUrlIn(admin.tab, SETTINGS);
  await closeSettings(admin.tab);
  await moveClock(admin.tab, LASTS - 86_400_000 - 300_000);
  await home(admin.tab);
  await S.newDraft(admin.tab);
  await S.writeDraft(admin.tab, { title: 'Low tide', body: 'Low tide, as written.' });
  await S.pressPublish(admin.tab);
  await admin.tab.evaluate(`(() => { const s = ${q('[data-part="expires"]')}; s.selectedIndex = 1; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await S.publish(admin.tab);
  const lapses = Date.now() + LASTS;
  await S.closePublish(admin.tab);
  await admin.tab.until(`${row('Low tide')}?.dataset.link`, 'the link of Low tide', 20_000);
  const fullTide = await admin.tab.evaluate<string>(`${row('Low tide')}.dataset.link`);
  await loseAnswer(admin.tab, true);
  const tide = await make(admin.tab, 'Low tide');
  await closeShort(admin.tab);
  // Another reader has the list's first page when the list goes off.
  const { identifier } = await writer.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input).includes('/items?after=')) return new Promise((done) => setTimeout(done, 1_500)).then(() => new Response('{"error":"not-found"}', { status: 404 }));
      const response = await real(input, init);
      return String(input).endsWith('/items') ? Response.json({ ...(await response.json()), next: 'apple-brick-cloud' }) : response;
    };
  })()` });
  await writer.tab.send('Page.navigate', { url: again });
  await writer.tab.until(`${q(ISSUE)}?.textContent.includes('Low tide')`, 'the first page of the list', 20_000);
  await writer.tab.until(`${q('.mr-site-title')}?.textContent === ${JSON.stringify(FAILED)}`, 'the list to fail at its second page', 10_000);
  check((await reads(reader, tide)).issue === 'Low tide', 'before it expires, its short link opens it');
  await Bun.sleep(Math.max(0, lapses + 1_000 - Date.now()));
  const shown = `(${q('.mr-main')} ?? ${q('[data-short]')}).innerText.trim()`;
  const notice = () => reader.evaluate<string>(shown);
  await reader.until(`/^This issue expired on /.test(${shown})`, 'the open page to show the notice when the issue expires', 10_000);
  check((await writer.tab.evaluate<string>(`${q('[data-short]')}.innerText.trim()`)) === FAILED, 'a list that stopped stays stopped when an issue it had shown expires');
  await writer.tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  const asked: number[] = [];
  const status = async () => asked.push(await reader.evaluate<number>(`fetch('/s/api/' + location.pathname.slice(3)).then((r) => r.status)`));
  await reads(reader, tide);
  const shortNotice = await notice();
  const footer = () => reader.evaluate<number>(`Math.round(${q('.mr-site-footer')}.getBoundingClientRect().top)`);
  const shortFooter = await footer();
  await status();
  await shots(reader, 'expired-page');
  check((await R.openLink(reader, fullTide)).state === 'expired', 'its full link has expired');
  const fullNotice = await notice();
  check((await footer()) === shortFooter && shortFooter > 0, 'the two pages are laid out alike');
  await shots(reader, 'expired-full');
  check(/^This issue expired on .*\d{4}\.$/.test(shortNotice) && shortNotice === fullNotice, `the short link and the full link show the same notice: ${shortNotice}`);

  // Home leaves an expired issue out when it loads, so its row is only on a page that was open before.
  await moveClock(admin.tab, 0);
  await admin.tab.evaluate(clockBack);
  await openShort(admin.tab, 'Low tide');
  await admin.tab.until(`${q(`${DIALOG} [role="alert"]`)} || ${q(`${DIALOG} [data-part="short-why"]`)}`, 'the sheet to find the issue has no link', 20_000);
  check(await admin.tab.evaluate<boolean>(`!!${q(`${DIALOG} [data-part="short-remove"]`)} && !!${q(`${DIALOG} [data-part="short-copy"]`)} && !!${q(`${DIALOG} [data-part="short-unconfirmed"]`)} && !${q(`${DIALOG} [data-part="short-make"]`)}`), 'an issue whose link cannot be made again: its short link, unconfirmed here, can still be copied and removed');
  check((await textOf(admin.tab, `${DIALOG} [data-part="short-why"]`)) === 'This issue has expired.', 'the sheet says the issue has expired');
  await shots(admin.tab, 'expired-sheet');
  await comeBackLater(admin.tab);
  await pointerClick(admin.tab, q(`${DIALOG} [data-part="short-remove"]`));
  await press(admin.tab, `${DIALOG} [data-part="short-remove-confirm"]`, `!${q(`${DIALOG} [data-part="short-remove-confirm"]`)} && !${q(`${DIALOG} [data-part="short-remove"]`)}`, 'removing the expired short link');
  await admin.tab.evaluate(clockBack);
  await closeShort(admin.tab);

  await openSettings(admin.tab);
  const LEFT = `${SETTINGS} [data-part="short-list-left"]`;
  await admin.tab.until(q(LEFT), 'the issue that cannot be added', 20_000);
  check((await offers()) === 'Add all 6 issues' && (await textOf(admin.tab, LEFT)) === '1 issue cannot be added: expired, too long for a link, or on another device.', `an expired issue is left out and counted: ${await textOf(admin.tab, LEFT)}`);
  await shots(admin.tab, 'list-left', undefined, LEFT);
  await closeSettings(admin.tab);

  await step('an issue without a publication', admin.tab, reader);
  await home(admin.tab);
  await S.newDraft(admin.tab);
  await S.writeDraft(admin.tab, { title: 'A Postcard', body: 'Wish you were here.' });
  await S.pressPublish(admin.tab);
  await S.choosePublication(admin.tab, 'No publication');
  await S.publish(admin.tab);
  const fromPublish = `${S.PUBLISH} [data-part="short-link-open"]`;
  await admin.tab.until(q(fromPublish), '"Short link" on the published issue', 20_000);
  await shots(admin.tab, 'published');
  await pointerClick(admin.tab, q(fromPublish));
  await admin.tab.until(q(`${DIALOG} [data-part="short-make"]`), 'the short link dialog over Publish', 20_000);
  await still(admin.tab);
  await press(admin.tab, `${DIALOG} [data-part="short-make"]`, q(`${DIALOG} [data-part="short-remove"]`), 'a short link straight after publishing');
  const postcard = await shortUrlIn(admin.tab, DIALOG);
  await shots(admin.tab, 'published-short-link');
  await closeShort(admin.tab);
  check(await admin.tab.evaluate<boolean>(`${q(S.PUBLISH)}.open && document.activeElement === ${q(fromPublish)}`), 'closing it goes back to the published issue, at the button that opened it');
  await S.closePublish(admin.tab);
  await home(admin.tab);
  await openShort(admin.tab, 'A Postcard');
  check((await shortUrlIn(admin.tab, DIALOG)) === postcard, 'home shows the short link made on the published screen');
  check((await textOf(admin.tab, `${DIALOG} [data-part="short-issue"]`)) === 'A Postcard', 'its sheet names it by title, with no number');
  check(!(await admin.tab.evaluate<boolean>(`!!${q(`${DIALOG} :is([data-part="short-add"], [data-part="short-unlist"], [data-part="short-remake"])`)}`)), 'its sheet offers nothing about a list');
  await closeShort(admin.tab);
  await pointerClick(admin.tab, `${row('A Postcard')}.querySelector('[data-part="edition-more"]')`);
  await pointerClick(admin.tab, `${row('A Postcard')}.querySelector('[data-part="settings"]')`);
  await admin.tab.until(`${q(SETTINGS)} && ${q(`${SETTINGS} [data-part="publication-id"]`)}`, 'its settings', 20_000);
  await Bun.sleep(2000);
  check(!(await admin.tab.evaluate<boolean>(`!!${q(SWITCH)}`)), 'its settings have no list of issues');
  await closeSettings(admin.tab);
  await reads(reader, tide);
  check((await notice()) === shortNotice, 'after later writes collected it, the short link still shows that notice');
  await status();
  check(asked.join() === '410,410', `the Worker answers 410 both times (${asked.join()})`);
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
  // A check still running when the field changes: its answer is about another link.
  await admin.tab.evaluate(`void (() => {
    window.__verified = 0;
    const real = crypto.subtle.verify.bind(crypto.subtle);
    crypto.subtle.verify = async (...args) => { await new Promise((done) => setTimeout(done, 300)); const answer = await real(...args); window.__verified++; return answer; };
  })()`);
  await pointerClick(admin.tab, q('[data-part="admin-check"]'));
  await admin.tab.evaluate(`(() => { const f = ${q('[data-part="admin-link"]')}; f.value = 'https://example.com/'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await admin.tab.until('window.__verified > 0', 'the check to end', 10_000);
  await Bun.sleep(1_500);
  check(!(await admin.tab.evaluate<boolean>(`!!${q('[data-part="admin-checked"]')} || !!${q('[data-part="admin-grant"]')}`)), 'a check that ends after the field changed shows no keys to grant');
  await checkLink(olderLink);
  await adminPress('[data-part="admin-grant"]', q('[data-part="admin-grant-row"]'), 'granting');
  await shots(admin.tab, 'admin-granted');
  await promptAtOnce(admin.tab, 'granting');

  await step('e. the granted account shortens', writer.tab, reader);
  await home(writer.tab);
  const harbour = await make(writer.tab, 'Harbour');
  await closeShort(writer.tab);
  check(!(await writer.tab.evaluate<boolean>(`!!${q('[data-part="short-admin"]')}`)), 'a granted writer sees no admin link');
  check((await reads(reader, harbour)).issue === 'Harbour', "the granted account's short link opens");

  // The sheet asked for its next nonce when the link was made: that answer comes before the revoke.
  await Bun.sleep(2 * NONCE_DELAY);
  await step('e. revoke', admin.tab, writer.tab, reader);
  await adminPress('[data-part="admin-revoke"]', q('[data-part="admin-grant-row"][data-revoked]'), 'revoking');
  await openShort(writer.tab, 'Causeway');
  await tapSigns(writer.tab, `${DIALOG} [data-part="short-make"]`);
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
  await tapSigns(admin.tab, '[data-part="admin-grant"]');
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

  // ---- g ----
  await step('g. a command asks for approval, and its page is on before its first issue', admin.tab, reader);
  const command = await commandProject();
  const { approvalUrl } = await command.run('short', 'request');
  // Another page first: from /admin itself the link would change only the fragment.
  await home(admin.tab);
  await admin.tab.send('Page.navigate', { url: approvalUrl });
  await admin.tab.until(`${q('[data-part="admin-show"]')} && !${q('[data-part="admin-show"]')}.disabled`, '/admin from an approval link', 20_000);
  await adminPress('[data-part="admin-show"]', q('[data-part="admin-checked"]'), 'showing what the approval link asks');
  check((await textOf(admin.tab, '[data-part="admin-name"]')) === 'Night Shift', "the approval link's name is shown");
  check((await textOf(admin.tab, 'main[data-admin]')).includes('Anyone can write any name in an approval link, and its key may be retired.'), 'the name is not vouched for');
  await shots(admin.tab, 'admin-approval', [320, 390, 768, 1280]);
  await adminPress('[data-part="admin-grant"]', told('Granted'), 'granting from an approval link');
  check(!(await admin.tab.evaluate<string>('location.hash')), 'after the grant the address no longer asks');
  const { page: nightShift } = await command.run('short', 'on');
  const shifted = await command.publish('The first night');
  check(shifted.listed === true, 'the issue joins the page that was on before it');
  check((await reads(reader, shifted.shortUrl)).issue === 'The first night', "the command's short link opens in the reader");
  check((await reads(reader, nightShift)).list.join().includes('The first night'), 'the page lists it');
  check((await reader.evaluate<string>('document.body.innerText')).includes('Night Shift'), 'the public page is the publication the command named');
  await shots(reader, 'command-page', [390, 1280]);
  await home(admin.tab);

  // Grant, revoke, purge and admin-read too: the admin's whole record.
  await sentCarriesNoSecret(admin, [first, second, list]);
  const adminSent = await admin.tab.evaluate<string>(`localStorage.getItem('e2e.sent') ?? ''`);
  check(['grant', 'revoke', 'purge', 'admin-read'].every((op) => adminSent.includes(op)), 'that record holds the admin ops');
  await sentCarriesNoSecret(writer, [harbour, causeway]);
  await step('forget', writer.tab);
  const KEPT = `Object.keys(localStorage).filter((key) => key.startsWith('manifest.studio.short-links.')).length`;
  await home(writer.tab);
  check((await writer.tab.evaluate<number>(KEPT)) > 0, 'the browser keeps the short links it made');
  await pointerClick(writer.tab, q('[data-part="remove-from-browser"]'));
  const remove = q('dialog[open] [data-part="remove"]');
  await writer.tab.until(`${remove} && !${remove}.disabled`, 'the removal', 20_000);
  await pointerClick(writer.tab, remove);
  await writer.tab.until(`${q('[data-part="gate"]')}?.dataset.gate === 'new'`, 'Studio removed', 20_000);
  check((await writer.tab.evaluate<number>(KEPT)) === 0, 'removing Studio from the browser takes the kept short links');

  const older = admin.tab.problems.filter((problem) => olderRefused.test(problem)).length;
  const revoked = writer.tab.problems.filter((problem) => revokedRefused.test(problem)).length;
  const problems = browsers.flatMap((tab) => tab.problems).filter((problem) => ![...expected, olderRefused, revokedRefused].some((line) => line.test(problem)));
  check(problems.length === 0 && older === 1 && revoked === 1, `no console errors but the one refused grant (${older}) and the one refused write (${revoked})${problems.length ? `:\n${problems.join('\n')}` : ''}`);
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
