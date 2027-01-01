// A link and file on the reader, end to end in headless Chromium against the shared Worker (BASE_PORT):
//
//   1. Studio: a passkey, a publication and its first edition through the screens, then two editions
//      through the page bridge (tests/e2e/bridge.ts). Each edition's link is `/read#v=2&p=…` on the reader host.
//   2. The reader opens edition 2: masthead, "No. 2" and its date, the title, the body, "Signature
//      valid" with the short fingerprint, and Details with the version 2 facts.
//      No site header: the masthead's mark links to the reader's home, and More floats at the top right
//      corner, steps away on a scroll down and returns on a scroll up, with focus or with its menu open.
//   3. One entry: the masthead's name is plain text, and nothing on the page names the publication's
//      other editions, for edition 2's link and for edition 3's.
//   4. Copy link gives the received link back. Download file saves the pack the link carries; opening
//      that file shows the same edition.
//   5. /print from the reader's Print control verifies the edition again and prepares a mini on A4.
//   6. A link with one changed character is refused with the plain failure page.
//   7. Screenshots of the reader at 320, 390, 768 and 1280, and of /print at 390 and 1280, with no
//      sideways overflow, console error or CSP violation. Ladybird shots are taken separately (see below).
//
// The passkey is Chromium's virtual authenticator: virtual-authenticator evidence in headless Chromium,
// never a real passkey provider or device; its values are held by the SYNTHETIC large blob of large-blob.ts.
// The confirm dialog before each bridge signature is answered over CDP.
//
//   CHROME_PATH=... bun tests/e2e/v2-reader.ts
//
// Environment: BASE_PORT (8787), CDP_PORT_OFFSET (821), SHOTS (screenshot folder, default v2-reader-shots
// in the temporary folder). It stops only the Ladybird processes it started.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { debugPort, launch, type Tab } from './cdp';

process.env['CDP_PORT_OFFSET'] ??= '821';
const ROOT = join(dirname(import.meta.path), '..', '..');
const WEB = join(ROOT, 'apps', 'web');
const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'v2-reader-shots');
mkdirSync(SHOTS, { recursive: true });
const S = await import('./studio');
const { STUDIO, READER, check, gateShown, openGate, pointerClick, q } = S;
const { acceptDialogs, call, projectOf, publishEntry } = await import('./bridge');
const { syntheticLargeBlob } = await import('./large-blob');
const { openDetails, openLink, printHref, settled, useControl } = await import('./reader');

const log = (line: string) => console.log(`     ${line}`);
const pids: number[] = [];

const js = <T = unknown>(tab: Tab, expression: string) => tab.evaluate<T>(expression);
const text = (tab: Tab, selector: string) => js<string>(tab, `${q(selector)}?.textContent.replace(/\\s+/g, ' ').trim() ?? ''`);

/** Screenshots at each width, failing on sideways overflow. */
async function shots(tab: Tab, name: string, widths: number[]) {
  for (const width of widths) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
    await Bun.sleep(300);
    const wide = await js<number>(tab, 'document.documentElement.scrollWidth');
    check(wide <= width, `${name} at ${width}: no sideways overflow (${wide} px)`);
    await tab.screenshot(join(SHOTS, `${name}-${width}.png`));
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
}

let tab: Tab | undefined;
try {

  console.log('== 1. Studio on the version 2 build: a passkey, a publication, two editions');
  tab = await launch(9300);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send('WebAuthn.enable', { enableUI: false });
  await tab.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasLargeBlob: true },
  });
  await syntheticLargeBlob(tab);
  // The bridge asks a confirm before each signature; this journey accepts it over CDP.
  await acceptDialogs(9300);
  check((await openGate(tab, '/')) === 'gate' && (await gateShown(tab)) === 'new', 'Studio shows the first-visit gate');
  await S.enter(tab, { publication: 'Field Notes' });
  // The first entry through the screens, the next two through the bridge.
  await S.writeDraft(tab, { title: 'The river in March', body: 'The water came up to the second step and stayed there for a week.' });
  const first = await S.publish(tab);
  await S.closePublish(tab);
  const projectId = await projectOf(tab);
  const publicationId = (await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0].publicationId;
  const second = (await publishEntry(tab, projectId, publicationId, 'Low water', '# Low water\n\nBy June the stones showed again, and the herons came back to stand on them.')).url;
  const third = (await publishEntry(tab, projectId, publicationId, 'Frost', '# Frost\n\nIn December the shallows froze from the banks inward.')).url;
  check([first, second, third].every((link) => link.startsWith(`${READER}/read#v=2&p=`)), `the links are version 2 links on the reader host (${[first, second, third].map((l) => l.length).join(', ')} characters)`);

  console.log('== 2. The reader opens edition 2');
  const opened = await openLink(tab, second);
  check(opened.state === 'verified', `the reader verifies the version 2 link: "${opened.status}"`);
  check(/^Signature valid for publisher [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}\.$/.test(opened.status), 'the status says the signature is valid, with the short fingerprint');
  check((await text(tab, '.mr-masthead .mp-pub-name')) === 'Field Notes', 'the masthead names the publication');
  check((await text(tab, '.mp-pub-number')) === 'No. 2', `the dateline: "${await text(tab, '.mp-pub-dateline')}"`);
  check((await text(tab, 'h1.mr-title')) === 'Low water', 'the title is the edition’s');
  check((await text(tab, '.mr-body')).includes('herons came back'), 'the body is the edition’s text');
  check(/^Signature valid·[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/.test(await text(tab, '.mr-verdict')), `the closing line: "${await text(tab, '.mr-verdict')}"`);
  check((await js<string>(tab, 'document.title')) === 'Low water · Field Notes', 'the tab title names the edition and the publication');
  const details = await openDetails(tab);
  check(details.includes('Signature valid') && details.includes('Publisher ID') && details.includes('Publication ID') && details.includes('Issue ID'), 'Details open with the Publisher ID, Publication ID and Issue ID');
  const facts = await js<string[]>(tab, `[...document.querySelectorAll('dialog.mr-details .mr-facts-title')].map((e) => e.textContent)`);
  check(JSON.stringify(facts) === JSON.stringify(['This issue', 'Publication', 'Keys']), `Details' groups: ${facts.join(', ')}`);
  await tab.screenshot(join(SHOTS, 'details-1280.png'));
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await js(tab, `${q('dialog.mr-details details.mr-technical')}.open = true`);
  await Bun.sleep(300);
  await tab.screenshot(join(SHOTS, 'details-technical-390.png'));
  check((await js<number>(tab, `${q('dialog.mr-details')}.scrollWidth - ${q('dialog.mr-details')}.clientWidth`)) <= 0, 'Details with the technical facts open fit 390 px');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await js(tab, `${q('dialog.mr-details')}.close()`);

  console.log('== 2b. No site header: the mark links home, and More floats and steps away on scroll');
  check((await js<string>(tab, `getComputedStyle(${q('.mp-shell-header')}).display`)) === 'none' && (await js<number>(tab, `${q('.mr-sheet')}.getBoundingClientRect().top + scrollY`)) === 0, 'an entry has no site header: its page starts at the top of the window');
  const home = await js<{ href: string; name: string | null; target: string[]; decoration: string }>(tab, `(() => { const a = ${q('.mr-masthead a.mp-pub-home')}; const t = getComputedStyle(a, '::after'); return { href: a.href, name: a.getAttribute('aria-label'), target: [t.width, t.height], decoration: getComputedStyle(a).textDecorationLine }; })()`);
  check(home.href === `${READER}/` && home.name === 'manifest.page home', `the masthead's mark links to the reader's home (${home.href}, "${home.name}")`);
  check(home.target.every((side) => parseFloat(side) >= 44) && home.decoration === 'none', `the mark is hit at ${home.target.join(' by ')} and is not underlined`);
  // A short window, so this short entry scrolls.
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 240, deviceScaleFactor: 1, mobile: true });
  await Bun.sleep(300);
  const more = () => js<{ opacity: string; events: string; fixed: boolean; right: number; top: number }>(tab!, `(() => { const c = ${q('.mr-actions')}; const s = getComputedStyle(c); const r = c.querySelector('button').getBoundingClientRect(); return { opacity: s.opacity, events: s.pointerEvents, fixed: s.position === 'fixed', right: innerWidth - r.right, top: r.top }; })()`);
  const scrollTo = async (y: number) => {
    await js(tab!, `scrollTo(0, ${y})`);
    await Bun.sleep(500);
  };
  const room = await js<number>(tab, 'document.documentElement.scrollHeight - innerHeight');
  check(room >= 160, `the entry scrolls in a 240 px window (${room} px)`);
  // The smaller window scrolled to keep the focused fingerprint in view: start from the top.
  await scrollTo(0);
  const atTop = await more();
  check(atTop.fixed && atTop.opacity === '1' && atTop.right >= 0 && atTop.right <= 16 && atTop.top >= 0 && atTop.top <= 16, `More is fixed at the top right corner (${atTop.right} px from the right, ${atTop.top} px from the top)`);
  await scrollTo(40);
  await scrollTo(60);
  check((await more()).opacity === '1', 'a small scroll leaves More showing');
  await scrollTo(150);
  const gone = await more();
  check(gone.opacity === '0' && gone.events === 'none', 'More steps away on a scroll down and takes no taps');
  await scrollTo(130);
  check((await more()).opacity === '1', 'More returns on a scroll up');
  await scrollTo(175);
  check((await more()).opacity === '0', 'and steps away again');
  // Shift+Tab from the mark: More is the stop before it, first on the page.
  await js(tab, `${q('.mr-masthead a.mp-pub-home')}.focus({ preventScroll: true })`);
  for (const type of ['rawKeyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
  await Bun.sleep(400);
  check((await js<string>(tab, `document.activeElement?.getAttribute('aria-label') ?? ''`)) === 'More' && (await more()).opacity === '1', 'the keyboard still reaches More while it is away, and focus shows it');
  await tab.press('Enter');
  await tab.until(`${q('#mr-more-menu')}?.matches(':popover-open')`, 'the More menu from the keyboard');
  await js(tab, 'document.activeElement.blur()');
  await scrollTo(100);
  await scrollTo(160);
  check((await more()).opacity === '1', 'More stays while its menu is open');
  await tab.press('Escape');
  await scrollTo(0);
  check((await more()).opacity === '1', 'More shows at the top of the page');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await Bun.sleep(300);
  await js(tab, 'scrollTo(0, 400)');
  check((await js<number>(tab, 'document.documentElement.scrollHeight - innerHeight')) <= 0 && (await more()).opacity === '1', 'on a window the entry fits, More always shows');

  console.log('== 3. One entry, no index');
  const lonely = async (label: string) => {
    check((await js<number>(tab!, `document.querySelectorAll('.mr-masthead button, .mr-masthead a:not(.mp-pub-home), .mp-pub-name a, .mr-all, dialog.mr-index').length`)) === 0, `${label}: the masthead's name is plain text, with no index control`);
    const body = await text(tab!, 'body');
    check(!/All editions|Not here|\bNo\. \d+[–-]\d+|editions\b.*search/i.test(body), `${label}: nothing on the page names the publication's other editions`);
  };
  await lonely('edition 2');
  await tab.screenshot(join(SHOTS, 'one-entry-1280.png'));
  await openLink(tab, third);
  check((await text(tab, '.mp-pub-number')) === 'No. 3', 'edition 3’s link shows No. 3');
  await lonely('edition 3');
  for (const width of [320, 390]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
    await Bun.sleep(300);
    check((await js<number>(tab, 'document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 0, `at ${width} the page does not scroll sideways`);
    await tab.screenshot(join(SHOTS, `one-entry-${width}.png`));
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  console.log('== 4. Copy link, Download file, and the file opened again');
  await openLink(tab, second);
  await tab.send('Browser.grantPermissions', { origin: READER, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await useControl(tab, 'Copy link');
  await tab.until(`/copied/i.test(${q('.mr-status')}?.textContent ?? '')`, 'the copy result', 5000);
  const copied = (await tab.send('Runtime.evaluate', { expression: 'navigator.clipboard.readText()', userGesture: true, awaitPromise: true, returnByValue: true })).result.value as string;
  check(copied === second, 'Copy link copies the received link unchanged');
  const downloads = mkdtempSync(join(tmpdir(), 'v2-reader-'));
  await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await useControl(tab, 'Download file');
  await tab.until(`/Downloaded/.test(${q('.mr-status')}?.textContent ?? '')`, 'the download line', 5000);
  for (let i = 0; i < 100 && !readdirSync(downloads).some((f) => f.endsWith('.manifest')); i++) await Bun.sleep(50);
  const file = readdirSync(downloads).find((f) => f.endsWith('.manifest'))!;
  const bytes = readFileSync(join(downloads, file));
  check(Buffer.from(second.slice(second.indexOf('&p=') + 3), 'base64url').equals(bytes), `Download file saves ${file}: the ${bytes.length}-byte pack the link carries`);
  await openLink(tab, `${READER}/read`);
  const { root } = await tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input.mr-file' });
  await tab.send('DOM.setFileInputFiles', { nodeId, files: [join(downloads, file)] });
  await tab.until(`${q('.mr-reader')}?.dataset.readerState === 'verifying' || ${q('.mr-reader')}?.dataset.readerState === 'verified'`, 'the file to open', 10_000);
  const fromFile = await settled(tab);
  check(fromFile.state === 'verified' && (await text(tab, 'h1.mr-title')) === 'Low water', `the downloaded file opens the same edition: "${fromFile.status}"`);
  await useControl(tab, 'Copy link');
  await tab.until(`/copied/i.test(${q('.mr-status')}?.textContent ?? '')`, 'the copy result from the file', 5000);
  const fromFileLink = (await tab.send('Runtime.evaluate', { expression: 'navigator.clipboard.readText()', userGesture: true, awaitPromise: true, returnByValue: true })).result.value as string;
  check(fromFileLink === second, 'Copy link from the file gives the same link');

  console.log('== 5. Print');
  await openLink(tab, second);
  const print = await printHref(tab);
  check(print === `/print${second.slice(second.indexOf('#'))}`, 'the reader offers Print with the same fragment');
  await tab.send('Page.navigate', { url: `${READER}${print}` });
  await tab.until(`['ready', 'blocked', 'failed', 'cancelled', 'refused', 'empty'].includes(${q('[data-print-page]')}?.dataset.state)`, '/print to prepare', 30_000);
  const printState = await js<string>(tab, `${q('[data-print-page]')}.dataset.state`);
  check(printState === 'ready', `/print verifies the version 2 edition and prepares it (${printState}: "${await text(tab, '[data-part="status"]')}")`);
  check((await js<number>(tab, `document.querySelectorAll('[data-part="stage"] svg, [data-part="stage"] .mp-print-sheet, [data-part="stage"] *').length`)) > 0, 'the preview is drawn');
  await shots(tab, 'print', [390, 1280]);

  console.log('== 6. A changed link is refused');
  const at = second.indexOf('&p=') + 3 + 200;
  const changed = `${second.slice(0, at)}${second[at] === 'A' ? 'B' : 'A'}${second.slice(at + 1)}`;
  const refused = await openLink(tab, changed);
  check(refused.state === 'rejected', `a link with one changed character is refused: "${refused.status}" / "${await text(tab, 'h1')}"`);
  check((await js<string>(tab, `${q('.mr-reader')}.dataset.readerLook`)) === 'site' && !(await js<boolean>(tab, `!!${q('.mr-body')}`)), 'the failure page is in the site look with nothing of the edition');
  await tab.screenshot(join(SHOTS, 'refused-1280.png'));

  console.log('== 7. The reader at four widths');
  await openLink(tab, second);
  await shots(tab, 'reader', [320, 390, 768, 1280]);
  await Bun.write(join(SHOTS, 'link.txt'), `${second}\n`);

  // Ladybird, the second engine, when it is installed: the same link at a phone and a desktop width.
  const ladybird = Bun.which('ladybird');
  for (const [width, height] of ladybird ? [[390, 844], [1280, 900]] : []) {
    const out = join(SHOTS, `ladybird-reader-${width}.png`);
    const run = Bun.spawn([ladybird!, '--headless=screenshot', '--temporary-profile', '--window-width', String(width), '--window-height', String(height), '--screenshot-delay', '6', '--screenshot-path', out, second], { stdout: 'ignore', stderr: 'ignore' });
    pids.push(run.pid);
    await Promise.race([run.exited, Bun.sleep(60_000)]);
    if (run.exitCode === null) run.kill();
    check(await Bun.file(out).exists(), `Ladybird drew the reader at ${width} (${out})`);
  }

  const problems = tab.problems;
  problems.forEach((p) => log(`console: ${p.slice(0, 300)}`));
  check(problems.length === 0, 'no console error, exception or CSP violation');
  console.log(`v2-reader: done (virtual-authenticator evidence in headless Chromium). Screenshots in ${SHOTS}`);
} catch (error) {
  console.error(error);
  tab?.problems.forEach((p) => console.error(`problem: ${p.slice(0, 400)}`));
  process.exitCode = 1;
} finally {
  tab?.close();
}
