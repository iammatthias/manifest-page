// A person never gets an old copy of a page after the site has changed. Two builds are served in turn
// on one origin, on a port this journey owns, in Chromium and in Playwright's macOS WebKit build (not
// an iPhone):
//
//   1. From the legacy build (UPDATE_FROM, default 1c01fd2: its service worker answers pages from its
//      store, and its reader predates version 2 links) to UPDATE_TO (default HEAD). Both origins are
//      visited under the legacy build, the server switches, and the link is opened in a new tab the way
//      Studio's Open does (target=_blank, noopener), as often as it takes to see the current reader.
//      The number of opens is reported: the first is answered by the legacy worker and nothing the new
//      build ships can change that.
//   2. From UPDATE_TO to the same build with a marker added (both have the fix). A new tab must get
//      the current page on its first navigation. Pages left open reload once at a safe moment: a
//      reader showing no publication at once, a reader showing one and Studio only when the tab is
//      hidden. A first install never reloads a page. In Chromium, a Studio draft with unsaved input
//      is never reloaded, and reloads with its text once saved and hidden.
//
// The current-format link is published by UPDATE_TO's own Studio with Chromium's virtual
// authenticator (test-only evidence). "Hidden" is simulated by overriding document.visibilityState,
// because headless browsers never hide a tab.
//
//   CHROME_PATH=... bun tests/e2e/update.ts
//
// Environment: UPDATE_PORT (8921), UPDATE_INSPECTOR (9431), CDP_PORT_OFFSET (931), ENGINES
// (chromium,webkit), UPDATE_FROM, UPDATE_TO. The builds are made from `git archive` in the temporary
// folder, once per commit; the checkout's own dist is never used.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { OwnWorker, ROOT } from './workers';

const PORT = process.env['UPDATE_PORT'] ?? '8921';
process.env['BASE_PORT'] = PORT;
process.env['CDP_PORT_OFFSET'] ??= '931';
const INSPECTOR = process.env['UPDATE_INSPECTOR'] ?? '9431';
const ENGINES = (process.env['ENGINES'] ?? 'chromium,webkit').split(',');
const FROM = process.env['UPDATE_FROM'] ?? '1c01fd2';
const TO = process.env['UPDATE_TO'] ?? 'HEAD';
const READER = `http://manifest.localhost:${PORT}`;
const STUDIO = `http://studio.manifest.localhost:${PORT}`;
const MARKER = "\ndocument.documentElement.dataset['updateMarker'] = 'second';\n";

const log = (line: string) => console.log(`     ${line}`);
const failures: string[] = [];
function check(condition: boolean, label: string) {
  if (condition) console.log(`ok   ${label}`);
  else {
    console.log(`FAIL ${label}`);
    failures.push(label);
  }
}

async function run(argv: string[], cwd: string, label: string) {
  const proc = Bun.spawn(argv, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [code, out, err] = [await proc.exited, await new Response(proc.stdout).text(), await new Response(proc.stderr).text()];
  if (code !== 0) throw new Error(`${label} failed:\n${out.slice(-2000)}\n${err.slice(-2000)}`);
}

/** apps/web of `commit`, built in the temporary folder; `marked` adds MARKER to the page script. */
async function builtAt(commit: string, marked = false): Promise<string> {
  const hash = (await Bun.$`git -C ${ROOT} rev-parse --short=10 ${commit}`.text()).trim();
  const tree = join(tmpdir(), `manifest-update-${hash}${marked ? '-marked' : ''}`);
  const web = join(tree, 'apps', 'web');
  if (existsSync(join(web, 'dist', 'server', 'wrangler.json'))) return web;
  mkdirSync(tree, { recursive: true });
  await Bun.$`git -C ${ROOT} archive ${hash} | tar -x -C ${tree}`.quiet();
  if (marked) {
    const script = join(web, 'src', 'sw', 'register.ts');
    writeFileSync(script, readFileSync(script, 'utf8') + MARKER);
  }
  await run(['bun', 'install', '--frozen-lockfile'], tree, `bun install at ${hash}`);
  await run(['bun', 'run', '--cwd', 'apps/web', 'build'], tree, `the build at ${hash}`);
  log(`built ${hash}${marked ? ' with the marker' : ''} in ${tree}`);
  return web;
}

const worker = new OwnWorker(PORT, INSPECTOR, `${STUDIO}/`);
async function serve(web: string) {
  await worker.stop();
  await worker.start(web);
}

// ---- Page helpers ----

/** The reader's settled state and its heading. */
async function readerResult(page: Page): Promise<{ state: string; title: string; marked: boolean }> {
  await page.waitForFunction(() => {
    const state = document.querySelector('.mr-reader')?.getAttribute('data-reader-state');
    return !!state && state !== 'verifying';
  }, null, { timeout: 30_000 });
  return page.evaluate(() => ({
    state: document.querySelector('.mr-reader')!.getAttribute('data-reader-state')!,
    title: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    marked: document.documentElement.dataset['updateMarker'] === 'second',
  }));
}

/** Waits until this origin's service worker is active and controls the page. */
async function controlled(page: Page, timeout = 30_000) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout });
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const active = registration.active!;
    if (active.state !== 'activated') await new Promise((resolve) => active.addEventListener('statechange', () => active.state === 'activated' && resolve(null)));
  });
}

/** Loads `url`, and loads it again until the page is controlled (a legacy worker never claims a page). */
async function visit(page: Page, url: string) {
  await page.goto(url);
  for (let i = 0; i < 20 && !(await page.evaluate(() => !!navigator.serviceWorker.controller)); i++) {
    await page.waitForTimeout(500);
    if (i % 4 === 3) await page.reload();
  }
  await controlled(page);
}

/** Opens `url` in a new tab the way Studio's Open link does. */
async function openInNewTab(context: BrowserContext, from: Page, url: string): Promise<Page> {
  const opened = context.waitForEvent('page', { timeout: 15_000 });
  await from.evaluate((href) => {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
  }, url);
  const page = await opened;
  await page.waitForLoadState('load');
  return page;
}

/** Marks the document, so a reload shows as the mark being gone. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
const kept = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true).catch(() => false);
const markerOf = (page: Page) => page.evaluate(() => document.documentElement.dataset['updateMarker'] === 'second').catch(() => false);

/** Simulates the person leaving the tab: headless browsers never hide one. */
const hide = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

/** Waits up to `ms` for the page to have reloaded into the marked build. */
async function reloadedIntoMarked(page: Page, ms: number): Promise<boolean> {
  for (let elapsed = 0; elapsed < ms; elapsed += 250) {
    if (!(await kept(page)) && (await markerOf(page))) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

// ---- The link, published by UPDATE_TO's Studio ----

async function currentLink(web: string): Promise<string> {
  await serve(web);
  const { launch } = await import('./cdp');
  const { withPasskey, openStudio, writeDraft, publish } = await import('./studio');
  const tab = await launch(9000);
  try {
    await withPasskey(tab);
    await openStudio(tab, '/write', { publication: 'Update Press' });
    await writeDraft(tab, { title: 'Update check', body: 'Opened by the newest reader.' });
    const link = await publish(tab);
    if (!link.startsWith(`${READER}/read#`)) throw new Error(`FAIL no link was published: ${link}`);
    log(`published a ${link.length}-character link with ${TO}`);
    return link;
  } finally {
    tab.close();
  }
}

// ---- The two transitions ----

async function legacyToCurrent(browser: Browser, engine: string, legacy: string, current: string, link: string) {
  await serve(legacy);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await visit(page, `${STUDIO}/`);
    await visit(page, link);
    const stale = await readerResult(page);
    log(`${engine}: the legacy reader shows "${stale.title}" (${stale.state}) for the current link`);
    check(stale.title === 'This is not a complete edition link', `${engine}: the legacy reader refuses a current link as "This is not a complete edition link"`);

    await serve(current);
    const started = Date.now();
    const first = await openInNewTab(context, page, link);
    const firstResult = await readerResult(first);
    log(`${engine}: the first open after the deploy: ${firstResult.state} "${firstResult.title}" after ${Date.now() - started} ms`);
    check(firstResult.title === 'This is not a complete edition link', `${engine}: the first open after the deploy is still answered by the legacy worker (nothing a new build ships can change that)`);
    // The new worker answers a build check; the legacy one never does.
    const takeover = await first.evaluate(async () => {
      const t0 = performance.now();
      for (;;) {
        const answered = await new Promise<boolean>((resolve) => {
          const controller = navigator.serviceWorker.controller;
          if (!controller) return resolve(false);
          const listener = (event: MessageEvent) => event.data?.type === 'build' && resolve(true);
          navigator.serviceWorker.addEventListener('message', listener);
          controller.postMessage({ type: 'check', references: [] });
          setTimeout(() => (navigator.serviceWorker.removeEventListener('message', listener), resolve(false)), 300);
        });
        if (answered) return Math.round(performance.now() - t0);
        if (performance.now() - t0 > 60_000) return -1;
      }
    });
    const stored = await first.evaluate(async () => {
      const names = await caches.keys();
      const newest = names[names.length - 1]!;
      let bytes = 0;
      const cache = await caches.open(newest);
      for (const request of await cache.keys()) bytes += (await (await cache.match(request))!.arrayBuffer()).byteLength;
      return { files: (await cache.keys()).length, bytes };
    });
    log(`${engine}: the new worker took over ${takeover} ms after the first open finished, having stored ${stored.files} files, ${Math.round(stored.bytes / 1024)} KB`);
    check(takeover >= 0, `${engine}: the new service worker takes over the legacy tabs without them closing`);
    await first.waitForTimeout(1000);
    const notice = await first.evaluate(() => (document.querySelector('[data-part="corner-note"]') ?? document.querySelector('.mp-shell-notice:not([hidden])'))?.textContent?.replace(/\s+/g, ' ').trim() ?? '');
    log(`${engine}: the stale tab shows its own (legacy) notice: "${notice}"`);
    const second = await readerResult(await openInNewTab(context, page, link));
    check(second.state === 'verified', `${engine}: the next open after the takeover is the current reader, verified, with no site data cleared (${second.state} "${second.title}")`);
  } finally {
    await context.close();
  }
}

async function currentToNewer(browser: Browser, engine: string, current: string, newer: string, link: string) {
  await serve(current);
  const context = await browser.newContext();
  try {
    const reading = await context.newPage();
    await reading.goto(link);
    await mark(reading);
    const claimed = await controlled(reading, 15_000).then(() => true, () => false);
    await reading.waitForTimeout(1000);
    check(claimed && (await kept(reading)), `${engine}: the first install takes control of the open page without reloading it`);
    if (!claimed) await visit(reading, link);
    check((await readerResult(reading)).state === 'verified', `${engine}: the current reader verifies the link`);
    const empty = await context.newPage();
    await empty.goto(`${READER}/read`);
    await controlled(empty);
    await mark(empty);
    const studio = await context.newPage();
    await studio.goto(`${STUDIO}/`);
    await controlled(studio);
    await studio.waitForSelector('[data-part="gate"]');
    await mark(studio);

    let draft: Page | null = null;
    let prompting: Page | null = null;
    if (engine === 'chromium') {
      // A passkey prompt that stays open: the virtual authenticator never answers it.
      prompting = await context.newPage();
      const asking = await context.newCDPSession(prompting);
      await asking.send('WebAuthn.enable', { enableUI: false });
      await asking.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: false },
      });
      await prompting.goto(`${STUDIO}/`);
      await controlled(prompting);
      await prompting.click('[data-part="gate"] [data-part="use-existing"]');
      await mark(prompting);

      draft = await context.newPage();
      const cdp = await context.newCDPSession(draft);
      await cdp.send('WebAuthn.enable', { enableUI: false });
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
      });
      await draft.goto(`${STUDIO}/write`);
      await draft.click('[data-part="gate"] [data-part="create"]');
      // The publisher's name first (DESIGN 33.5), then the one prompt.
      await draft.fill('[data-part="gate"] [data-part="publisher-name"]', 'Update Press');
      await draft.click('[data-part="gate"] [data-part="create-continue"]');
      // A new passkey names its first publication before its first draft opens.
      await draft.waitForSelector('[data-part="name-publication"] input', { timeout: 30_000 });
      await draft.fill('[data-part="name-publication"] input', 'Update Press');
      await draft.click('[data-part="name-publication"] button:has-text("Continue")');
      await draft.waitForSelector('.ProseMirror', { timeout: 30_000 });
      await draft.click('.ProseMirror');
      await draft.keyboard.type('Written before the update.');
      await draft.waitForFunction(() => document.querySelector<HTMLElement>('main.mp-page[data-save]')?.dataset['save'] === 'Saved', null, { timeout: 15_000 });
      await mark(draft);
    }

    await serve(newer);
    const fresh = await openInNewTab(context, reading, link);
    const first = await readerResult(fresh);
    check(first.state === 'verified' && first.marked, `${engine}: after a deploy, a new tab gets the current page on its first navigation (${first.state}, marked ${first.marked})`);

    // Typing faster than the autosave keeps the draft unsaved while the new version takes over.
    let typing = false;
    let keepTyping: Promise<void> = Promise.resolve();
    if (draft) {
      typing = true;
      const page = draft;
      keepTyping = (async () => {
        while (typing) {
          await page.keyboard.type('.');
          await page.waitForTimeout(80);
        }
      })();
      await hide(draft);
    }

    check(await reloadedIntoMarked(empty, 20_000), `${engine}: an open reader showing no publication reloads into the new version by itself`);
    await reading.waitForTimeout(1000);
    check(await kept(reading), `${engine}: an open reader showing a publication is not reloaded while it is on screen`);
    check(await kept(studio), `${engine}: an open Studio page is not reloaded while it is on screen`);
    await hide(reading);
    check(await reloadedIntoMarked(reading, 10_000), `${engine}: the reader reloads into the new version once its tab is hidden`);
    const reread = await readerResult(reading);
    check(reread.state === 'verified' && reading.url() === link, `${engine}: after the reload the reader shows the same link, verified (${reread.state})`);
    await hide(studio);
    check(await reloadedIntoMarked(studio, 20_000), `${engine}: Studio reloads into the new version once its tab is hidden`);
    if (prompting) {
      await hide(prompting);
      await prompting.waitForTimeout(3000);
      check(await kept(prompting), 'chromium: a hidden Studio tab with a passkey prompt open is not reloaded');
    }
    await reading.waitForTimeout(3000);
    check(!(await kept(reading)) && (await markerOf(reading)), `${engine}: the reader reloaded once, not in a loop`);

    if (draft) {
      await draft.waitForTimeout(2000);
      const held = await kept(draft);
      typing = false;
      await keepTyping;
      const typed = (await draft.textContent('.ProseMirror')) ?? '';
      check(held, 'chromium: a hidden Studio tab with unsaved input is not reloaded');
      // The tab is still hidden, so the save itself is the safe moment.
      check(await reloadedIntoMarked(draft, 15_000), 'chromium: once the draft is saved, the hidden Studio tab reloads into the new version');
      await draft.waitForSelector('.ProseMirror', { timeout: 15_000 });
      await draft.waitForFunction((text) => document.querySelector('.ProseMirror')?.textContent === text, typed, { timeout: 15_000 });
      check(true, 'chromium: after the reload the draft is open, unlocked, with every character typed');
    }
  } finally {
    await context.close();
  }
}

try {
  const [legacy, current, newer] = [await builtAt(FROM), await builtAt(TO), await builtAt(TO, true)];
  const link = await currentLink(current);
  for (const engine of ENGINES) {
    const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env['CHROME_PATH'] });
    try {
      await legacyToCurrent(browser, engine, legacy, current, link);
      await currentToNewer(browser, engine, current, newer, link);
    } finally {
      await browser.close();
    }
  }
} finally {
  await worker.stop();
}
if (failures.length > 0) {
  console.log(`FAIL update: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log(`PASS update: ${ENGINES.join(' and ')}, from ${FROM} and from ${TO} to a newer build`);
