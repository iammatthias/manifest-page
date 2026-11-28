// The offline journey in headless Chromium (MP-Q017, MP-Q016 step 3). Loads both origins once,
// publishes an edition, then turns the network off for every page, service worker and worker and
// checks that the reader home, a published link, Studio's writing page, preview, export and
// passkey signing still work, and that wrong-surface routes still fail. Then it deploys a new build,
// checks that it takes over at once without reloading a page whose draft is unsaved, and rolls back
// to the first build, which still opens the drafts. Reloads into a build with other files are
// tests/e2e/update.ts's.
//
// The test owns its Worker: it builds the apps/web next to it, starts `wrangler dev` on BASE_PORT
// (which must be free), and restarts it for each build. Run it from an archived copy of the commit
// (`git archive HEAD | tar -x -C <dir>`, `bun install`), never in a checkout whose dist a preview serves. A CDP virtual authenticator stands in for the passkey; it
// is test-only evidence and says nothing about real passkey providers offline.
//
//   BASE_PORT=8794 CHROME_PATH=... bun tests/e2e/offline.ts
//   SCREENSHOTS=dir also saves each notice at 320, 390, 768 and 1280 px wide.
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './cdp';
import { watchTargets } from './targets';
import { back, byText, enter, chooseMode, closePublish, goHome, homeDrafts, homeEditions, pointerClick, pressPublish, publish as studioPublish, typeTitle, waitSaved as studioSaved, appendText, verifyAgain } from './studio';
import { editionText, openLink as openEdition } from './reader';
import { unexpected } from './offline-problems';

const PORT = process.env['BASE_PORT'] ?? '8794';
const INSPECTOR = process.env['INSPECTOR_PORT'] ?? String(Number(PORT) + 440);
const STUDIO = `http://studio.manifest.localhost:${PORT}`;
const READER = `http://manifest.localhost:${PORT}`;
const WEB = join(import.meta.dir, '../../apps/web');
const UPDATE_BUILD = 'e2e-update';
const SHOTS = process.env['SCREENSHOTS'];
const downloads = mkdtempSync(join(tmpdir(), 'manifest-offline-downloads-'));

function check(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL ${label}`);
  console.log(`ok   ${label}`);
}

async function build(buildId?: string): Promise<string> {
  const run = Bun.spawn(['bun', 'run', 'build'], { cwd: WEB, env: { ...process.env, MANIFEST_BUILD_ID: buildId ?? '' }, stdout: 'pipe', stderr: 'pipe' });
  const output = await new Response(run.stdout).text();
  if ((await run.exited) !== 0) throw new Error(`build failed:\n${output}\n${await new Response(run.stderr).text()}`);
  return output.match(/Service worker for build (\S+)/)?.[1] ?? '';
}

let worker: ReturnType<typeof Bun.spawn> | null = null;
async function startWorker() {
  await stopWorker();
  worker = Bun.spawn(['bunx', 'wrangler', 'dev', '--port', PORT, '--inspector-port', INSPECTOR], { cwd: WEB, stdout: 'ignore', stderr: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${STUDIO}/sw.js`).then((r) => r.ok, () => false)) return;
    await Bun.sleep(200);
  }
  throw new Error('the Worker did not start');
}
async function stopWorker() {
  if (!worker) return;
  worker.kill();
  await worker.exited;
  worker = null;
  for (let i = 0; i < 50 && (await fetch(`${STUDIO}/`).then(() => true, () => false)); i++) await Bun.sleep(100);
}

if (await fetch(`${STUDIO}/`).then(() => true, () => false)) {
  throw new Error(`Port ${PORT} is in use. This test starts its own Worker there and rebuilds apps/web; choose a free BASE_PORT.`);
}
const firstBuild = await build();
await startWorker();
const tab = await launch(9371);
const targets = await watchTargets(9371);
const js = <T>(expression: string) => tab.evaluate<T>(expression);
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const click = (selector: string) => js(`${q(selector)}.click()`);
const textOf = (selector: string) => js<string>(`${q(selector)}?.textContent.trim() ?? ''`);
/** The site's one line of news: under Studio's corner controls on Studio, the floating notice elsewhere. */
const notice = () => js<string>(`(${q('[data-part="corner-note"]')} ?? ${q('.mp-shell-notice:not([hidden])')})?.textContent.replace(/\\s+/g, ' ').trim() ?? ''`);
const saveWord = () => js<string>(`${q('main.mp-page[data-save]')}?.dataset.save ?? ''`);
const waitSaved = () => studioSaved(tab);
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
/** Resolves once this origin's service worker has stored its version and activated. */
const serviceWorkerReady = () =>
  js(`navigator.serviceWorker.ready.then((r) => new Promise((resolve) => {
    const worker = r.active;
    if (worker.state === 'activated') return resolve(true);
    worker.addEventListener('statechange', () => worker.state === 'activated' && resolve(true));
  }))`);
const controlled = () => js<boolean>('!!navigator.serviceWorker.controller');
const registrationWaiting = () => js<boolean>('navigator.serviceWorker.getRegistration().then((r) => !!r?.waiting)');
/** Whether the service worker that controls the page is the one of `buildId`. */
const registrationActive = (buildId: string) =>
  js<boolean>(`new Promise((resolve) => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) return resolve(false);
    const answer = (event) => event.data?.type === 'build' && (navigator.serviceWorker.removeEventListener('message', answer), resolve(event.data.buildId === ${JSON.stringify(buildId)}));
    navigator.serviceWorker.addEventListener('message', answer);
    controller.postMessage({ type: 'check', references: [] });
    setTimeout(() => resolve(false), 2000);
  })`);
const checkForUpdate = () => js('navigator.serviceWorker.getRegistration().then((r) => r.update())');

/** Saves the page at each checked width, then returns to desktop. */
async function shoot(name: string) {
  if (!SHOTS) return;
  for (const width of [320, 390, 768, 1280]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 760 : 900, deviceScaleFactor: 1, mobile: width < 600 });
    await Bun.sleep(300);
    const overflow = await js<boolean>('document.documentElement.scrollWidth > innerWidth');
    if (overflow) throw new Error(`FAIL ${name} is wider than ${width} px`);
    await tab.screenshot(join(SHOTS, `${name}-${width}.png`));
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
}

/** Navigates and returns the network error, or '' when a page loaded. */
async function navigate(url: string): Promise<string> {
  const { errorText } = await tab.send('Page.navigate', { url });
  // Page.navigate can return before the new document replaces the old one.
  const target = url.replace(/#.*$/, '');
  if (!errorText) await tab.until(`location.href.startsWith(${JSON.stringify(target)}) && document.readyState === 'complete'`, `${url} to load`);
  return errorText ?? '';
}

async function typeInDraft(text: string) {
  await appendText(tab, text);
  await tab.until(`${q('main.mp-page[data-save]')}?.dataset.save === 'Saving'`, 'the edit to register', 3000).catch(() => {});
}

/** Publishes the open draft; the link, or '' when it did not publish (the failure stays on screen). */
async function publish(): Promise<string> {
  return studioPublish(tab).catch(() => '');
}

/** Every cache entry of the current origin, with the body of each page. */
const cacheInventory = () =>
  js<{ names: string[]; entries: Array<{ url: string; body: string | null }> }>(`(async () => {
    const names = await caches.keys();
    const entries = [];
    for (const name of names) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const html = !new URL(request.url).pathname.startsWith('/_astro/');
        entries.push({ url: request.url, body: html ? await (await cache.match(request)).text() : null });
      }
    }
    return { names, entries };
  })()`);

try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await tab.send('WebAuthn.enable');
  let { authenticatorId } = await tab.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  // First load, online: the passkey gate, then the writing page.
  await navigate(`${STUDIO}/`);
  await tab.until(`${q('[data-part="gate"]')}`, 'the passkey gate');
  await enter(tab, { publication: 'Offline Press' });
  await tab.until(`${q('.ProseMirror')}`, 'the writing page');
  await serviceWorkerReady();
  await Bun.sleep(1000);
  check(!(await notice()), `being ready for offline use needs no announcement: ${(await notice()) || 'nothing shown'}`);
  check(!(await js<boolean>(`!!${q('.mp-shell-notice:not([hidden])')}`)), 'nothing floats over the writing page');
  await shoot('offline-ready');
  await typeTitle(tab, 'Offline notes');
  await typeInDraft('Written before the network went away.');
  await waitSaved();
  // Making the publisher is the first work worth keeping: Studio asks to keep storage, quietly.
  const link = await publish();
  check(link.startsWith(`${READER}/read#`), 'a link is published online');
  await closePublish(tab);
  check(!(await js<boolean>(`!!${q('.mp-shell-notice:not([hidden])')}`)), 'the storage answer never floats over the writing');
  const storageNotes = await js<string[]>(`[...document.querySelectorAll('[data-part="storage-note"]')].map((e) => e.textContent.trim())`);
  check(storageNotes.every((line) => /^This browser may delete drafts\.|^Storage is/.test(line)), `home states the storage answer when it is not a promise to keep: ${storageNotes.join(' | ') || 'kept'}`);
  await back(tab);

  // Documents carry no script; the reader page registers the reader's service worker, which then
  // stores the documents as well.
  check((await openEdition(tab, link)).status.startsWith('Signature valid'), 'the reader opens and verifies the link online');
  await serviceWorkerReady();

  // Caches: shells of the origin's own pages and versioned files, nothing else.
  const payload = link.slice(link.indexOf('#') + 1).replace(/^p=/, '').slice(0, 40);
  const readerCache = await cacheInventory();
  await navigate(`${STUDIO}/write`);
  await tab.until(`${q('.ProseMirror')}`, 'the writing surface');
  const studioCache = await cacheInventory();
  const allowed = (origin: string, url: string) => {
    const parsed = new URL(url);
    return parsed.origin === origin && parsed.search === '' && parsed.hash === '' && (parsed.pathname.startsWith('/_astro/') || !parsed.pathname.includes('.'));
  };
  const paths = (inventory: typeof readerCache) => inventory.entries.map((entry) => new URL(entry.url).pathname);
  check(readerCache.names.length === 1 && readerCache.names[0] === `manifest-app-${firstBuild}`, `the reader cache is named after the build: ${readerCache.names.join(', ')}`);
  check(readerCache.entries.every((entry) => allowed(READER, entry.url)), 'the reader cache holds only reader pages and versioned files');
  check(studioCache.entries.every((entry) => allowed(STUDIO, entry.url)), 'the Studio cache holds only Studio pages and versioned files');
  check(paths(readerCache).includes('/read') && !paths(readerCache).includes('/write'), 'the reader stores /read and not the Studio route /write');
  check(paths(studioCache).includes('/write') && !paths(studioCache).includes('/read'), 'Studio stores /write and not the reader route /read');
  const everything = [...readerCache.entries, ...studioCache.entries];
  check(!everything.some((entry) => entry.url.includes('#') || entry.url.includes('p=')), 'no cache key carries a fragment or link payload');
  check(!everything.some((entry) => entry.body?.includes(payload) || entry.body?.includes('Written before the network')), 'no cached page holds publication content or draft text');

  // Offline.
  await tab.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await targets.setOffline(true);
  const problemsBefore = tab.problems.length;

  await navigate(`${READER}/`);
  check((await textOf('main')).includes('Publish a zine as a single link'), 'the reader home reloads offline');
  check((await js<string>(`fetch('/llms.txt').then(() => 'loaded', () => 'failed')`)) === 'failed', 'the network is really off: an address the service worker did not store fails');
  check(
    (await js<string>(`fetch('/_astro/missing.js').then(() => 'loaded', () => 'failed')`)) === 'failed',
    'the network is off for the service worker too: a versioned file it did not store fails',
  );
  check((await openEdition(tab, link)).status.startsWith('Signature valid'), 'a published link opens and verifies offline');
  check((await editionText(tab)).includes('Written before the network went away.'), 'the reader decodes and shows the edition offline');
  check((await js<string>('location.hash')) === link.slice(link.indexOf('#')), 'the fragment is intact offline');

  check((await navigate(`${READER}/write`)) !== '', 'the Studio route /write still fails on the reader offline');
  check((await navigate(`${STUDIO}/read`)) !== '', 'the reader route /read still fails on Studio offline');
  check((await navigate(`${STUDIO}/brand`)) !== '', 'a reader-only route still fails on Studio offline');

  // A new tab is a new browser session: offline, the service worker's shell shows the locked gate
  // and nothing stored.
  const lockedTab = await targets.openPage(`${STUDIO}/write`);
  for (let i = 0; i < 100 && !(await lockedTab.evaluate<boolean>(`!!document.querySelector('[data-part="gate"]')`).catch(() => false)); i++) await Bun.sleep(100);
  const shell = await lockedTab.evaluate<{ gate: string | null; leaked: boolean }>(`({ gate: document.querySelector('[data-part="gate"]')?.dataset.gate ?? null, leaked: !!document.querySelector('.ProseMirror, [data-part="home"]') || document.body.innerText.includes('Offline notes') })`);
  check(shell.gate === 'locked' && !shell.leaked, 'offline, a new session opens on the locked gate from the stored shell, with nothing of the drafts');
  await lockedTab.close();

  check(await navigate(`${STUDIO}/write`) === '', 'Studio /write opens offline');
  await tab.until(`${q('.ProseMirror')}?.textContent.includes('Written before the network')`, 'the draft offline', 15_000);
  check((await js<string>(`${q('.mp-title-field')}.value`)) === 'Offline notes', 'the existing draft opens offline');
  await typeInDraft('Typed with the network off.');
  await waitSaved();
  check(true, 'typing offline reaches Saved');
  await chooseMode(tab, 'Preview');
  await tab.until(`${q('dialog[aria-label="Preview"] .mp-pub-body')}?.textContent.includes('Typed with the network off.')`, 'the offline preview', 15_000);
  check(true, 'Preview compiles offline');
  await pointerClick(tab, byText('dialog[aria-label="Preview"]', 'Back to writing'));
  await tab.until(`!${q('dialog[aria-label="Preview"]')}`, 'back to writing');
  await click('.mp-pill [aria-label="More"]');
  await tab.until(`${q('#mp-more-menu')}.matches(':popover-open')`, 'the More menu');
  await js(`${byText('#mp-more-menu', 'Export Markdown')}.click()`);
  for (let i = 0; i < 50 && !readdirSync(downloads).some((name) => name.endsWith('.md')); i++) await Bun.sleep(100);
  check(readdirSync(downloads).some((name) => name.endsWith('.md')), 'Export Markdown works offline');

  await tab.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  check((await publish()) === '', 'a refused passkey offline does not publish');
  const refused = await textOf('[data-part="failure"]');
  check(/Nothing was published|offline/i.test(refused), `the refused passkey says what happened: ${refused}`);
  await pointerClick(tab, byText(PUBLISH, 'Cancel'));
  await tab.until(`!${q(PUBLISH)}.open`, 'the dialog to close');
  check((await textOf('.ProseMirror')).includes('Typed with the network off.') && (await saveWord()) === 'Saved', 'the draft is intact after the refused passkey offline');
  authenticatorId = await verifyAgain(tab, authenticatorId);
  const offlineLink = await publish();
  check(offlineLink.startsWith(`${READER}/read#`), 'publishing offline works when the authenticator can sign offline (virtual authenticator)');
  await pointerClick(tab, byText(PUBLISH, 'Download file'));
  for (let i = 0; i < 50 && !readdirSync(downloads).some((name) => name.endsWith('.manifest')); i++) await Bun.sleep(100);
  check(readdirSync(downloads).some((name) => name.endsWith('.manifest')), 'the .manifest file export works offline');
  await closePublish(tab);

  check(targets.attachedTypes.has('service_worker'), 'the request log covers the service workers');
  const leaked = targets.responses.filter((response) => response.offline && !response.fromServiceWorker && /^https?:/.test(response.url));
  check(leaked.length === 0, `nothing reached the network while offline: ${leaked.map((r) => `${r.target} ${r.url}`).join(', ')}`);
  const offlineProblems = unexpected(tab.problems.slice(problemsBefore));
  check(offlineProblems.length === 0, `no unexpected errors offline: ${offlineProblems.join('\n')}`);
  tab.problems.splice(problemsBefore);

  await targets.setOffline(false);
  await tab.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  // A new build takes over at once, and reloads nothing while the draft is unsaved. Both builds have
  // the same files, so the page belongs to the new one and never needs to reload.
  await navigate(`${STUDIO}/write`);
  await tab.until(`${q('.ProseMirror')}`, 'the writing surface');
  await waitSaved();
  check(await controlled(), 'the writing page is controlled by the service worker');
  await js('window.__beforeUpdate = true');
  await typeInDraft('Kept while the update arrives.');
  let typing = true;
  const keepTyping = (async () => {
    while (typing) {
      await tab.type('.');
      await Bun.sleep(80);
    }
  })();
  await tab.until(`${q('main.mp-page[data-save]')}?.dataset.save === 'Saving'`, 'the unsaved draft');
  await stopWorker();
  check((await build(UPDATE_BUILD)) === UPDATE_BUILD, 'a second build has its own build id');
  await startWorker();
  await checkForUpdate();
  for (let i = 0; i < 100 && !(await cacheInventory()).names.includes(`manifest-app-${UPDATE_BUILD}`); i++) await Bun.sleep(200);
  await Bun.sleep(1500);
  typing = false;
  await keepTyping;
  const afterUpdate = await cacheInventory();
  check(afterUpdate.names.includes(`manifest-app-${UPDATE_BUILD}`) && !(await registrationWaiting()) && (await controlled()), 'the new version takes over without waiting for the tab to close');
  check(await js<boolean>('window.__beforeUpdate === true'), 'the page with an unsaved draft is not reloaded');
  check(!(await notice()), `the update shows no notice: ${(await notice()) || 'nothing shown'}`);
  const typed = await textOf('.ProseMirror');
  await waitSaved();
  check((await textOf('.ProseMirror')) === typed && typed.includes('Kept while the update arrives.'), 'the draft keeps every character typed while the update arrived');
  check(afterUpdate.names.includes(`manifest-app-${firstBuild}`), 'the previous version stays cached for tabs that still run it');

  // Rolling back to the first build installs it like an update; a second tab is not reloaded.
  const other = await targets.openPage(`${STUDIO}/write`);
  const inOther = <T>(expression: string) => other.evaluate<T>(expression);
  for (let i = 0; i < 100 && !(await inOther<boolean>(`!!document.querySelector('[data-part="gate"]')`).catch(() => false)); i++) await Bun.sleep(100);
  await inOther('window.__secondTab = true');
  await stopWorker();
  check((await build()) === firstBuild, 'the first build rebuilds with the same id');
  await startWorker();
  await checkForUpdate();
  for (let i = 0; i < 100 && !(await registrationActive(firstBuild)); i++) await Bun.sleep(200);
  check(await registrationActive(firstBuild), 'the rolled-back version is active');
  await navigate(`${STUDIO}/write`);
  await tab.until(`${q('.ProseMirror')}`, 'the writing surface after the rollback');
  await goHome(tab);
  const titles = [...(await homeDrafts(tab)), ...(await homeEditions(tab))].join('|');
  check(titles.includes('Offline notes'), `the rolled-back shell still reads the local drafts: ${titles}`);
  await back(tab);
  await Bun.sleep(500);
  check(await inOther<boolean>('window.__secondTab === true'), 'the other tab is not reloaded');
  await other.close();

  const foreign = targets.requests.filter((request) => /^https?:/.test(request.url) && ![STUDIO, READER].includes(new URL(request.url).origin));
  check(foreign.length === 0, `no request left for another origin: ${foreign.map((r) => r.url).join(', ')}`);
  if (tab.problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${tab.problems.join('\n')}`);
  check(true, 'no console errors, uncaught exceptions or CSP violations');
} finally {
  targets.close();
  tab.close();
  await stopWorker();
}
