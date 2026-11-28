// Entry expiry on the reader, end to end in headless Chromium against a running Worker (MP2-156):
//
//   1. Inside its time (T - 1 h) a link opens as any other, with "Expires <date>" once in the date line,
//      and Copy link and Download file are there.
//   2. 299 s after T it still opens; 301 s after T the page is one line, "This issue expired on <date>.",
//      with nothing of the entry and no Copy link, Download file or Print.
//   3. /print of the expired link shows the same line and no control.
//   4. Each state is shot at 320, 390, 768 and 1280 with no sideways overflow, console error or CSP violation.
//
// The clock is moved by a script that CDP runs before the page's own: it shifts Date.now() on the page's thread,
// which is the one place the reader reads its clock (the verifier Worker is handed that value). The product has
// no hook for it. Chromium's virtual time was tried first and does not work here: it runs the page's timers
// ahead of real time, so the 10 s verification ceiling fires at once (PROCESSING_LIMIT). The links are the software-key expiry vectors
// (factory/protocol-v2/vectors/expiry.json), signed for https://studio.manifest.page, so the page's two
// data attributes that name the Studio origin and RP id are set to those values before the page's own script
// runs. That is synthetic evidence for the reader's rendering, not a passkey ceremony.
//
//   CHROME_PATH=... BASE_PORT=8882 CDP_PORT_OFFSET=892 bun tests/e2e/expiry-reader.ts
//
// Environment: BASE_PORT (8787), CDP_PORT_OFFSET (892), SHOTS (screenshot folder, default expiry-reader-shots
// in the temporary folder).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';

process.env['CDP_PORT_OFFSET'] ??= '892';
const PORT = process.env['BASE_PORT'] ?? '8787';
const READER = `http://manifest.localhost:${PORT}`;
const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'expiry-reader-shots');
mkdirSync(SHOTS, { recursive: true });
const WIDTHS = [320, 390, 768, 1280];

type Case = { expect: string; why: string; nowMs: number; url: string };
const { cases } = (await Bun.file(new URL('../../factory/protocol-v2/vectors/expiry.json', import.meta.url)).json()) as { cases: Case[] };
const find = (expectation: string, why: RegExp) => cases.find((c) => c.expect === expectation && why.test(c.why))!;
const live = find('verified', /one hour before T/);
const edge = find('verified', /299 s after T/);
const expired = find('expired', /301 s after T/);
const fragment = (c: Case) => c.url.slice(c.url.indexOf('#'));

let failures = 0;
const fail = (message: string) => {
  failures++;
  console.log(`FAIL ${message}`);
};
const check = (ok: boolean, message: string) => {
  if (!ok) fail(message);
};

/** The links name the production Studio origin; set it where the page reads it, before the page's script runs. */
const NAME_PRODUCTION_STUDIO = `new MutationObserver((_, observer) => {
  const root = document.querySelector('[data-reader], [data-print-page]');
  if (!root) return;
  root.setAttribute('data-studio-origin', 'https://studio.manifest.page');
  root.setAttribute('data-rp-id', 'studio.manifest.page');
  observer.disconnect();
}).observe(document, { childList: true, subtree: true });`;

let clock: string | null = null;
async function open(tab: Tab, path: string, c: Case, width: number) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
  if (clock) await tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: clock });
  const shift = `(() => { const real = Date.now.bind(Date); const offset = ${c.nowMs} - real(); Date.now = () => real() + offset; })();`;
  clock = (await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: shift })).identifier;
  // A new document each time: a link that differs only in its fragment would reuse the page and its clock.
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.send('Page.navigate', { url: `${READER}${path}${fragment(c)}` });
}

const overflow = (tab: Tab) =>
  tab.evaluate<{ scroll: number; client: number }>(`({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })`);

async function reader(tab: Tab, c: Case, width: number, state: string) {
  await open(tab, '/read', c, width);
  await tab.until(`document.querySelector('[data-reader]')?.getAttribute('data-reader-state') === ${JSON.stringify(state)}`, `${state} at ${width}`);
  await Bun.sleep(300);
  const { scroll, client } = await overflow(tab);
  check(scroll <= client, `/read ${state} at ${width}px is ${scroll}px wide in a ${client}px viewport`);
}

const tab = await launch(9335);
try {
  await tab.send('Page.enable');
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: NAME_PRODUCTION_STUDIO });

  for (const width of WIDTHS) {
    // 1. Inside its time.
    await reader(tab, live, width, 'verified');
    const dateline = await tab.evaluate<string>(`document.querySelector('.mp-pub-dateline').innerText`);
    check(/Expires .*2026/.test(dateline) && (dateline.match(/Expires/g) ?? []).length === 1, `the date line at ${width}px: ${JSON.stringify(dateline)}`);
    check(await tab.evaluate<boolean>(`!!document.querySelector('.mr-actions')`), `Copy link and Download file are on the page at ${width}px`);
    await tab.screenshot(join(SHOTS, `live-${width}.png`));

    // 2. Still inside the allowance, then past it.
    await reader(tab, edge, width, 'verified');
    await reader(tab, expired, width, 'expired');
    const shown = await tab.evaluate<string>(`document.querySelector('.mr-main').innerText.trim()`);
    check(/^This issue expired on .*2026\.$/.test(shown), `the expired page at ${width}px shows exactly one line: ${JSON.stringify(shown)}`);
    check(
      await tab.evaluate<boolean>(`!document.querySelector('.mr-main button, .mr-main a, .mr-actions, .mp-pub, article, img, dialog')`),
      `nothing of the entry and no control on the expired page at ${width}px`,
    );
    check(!(await tab.evaluate<string>(`document.body.innerText`)).match(/Issue 9|Field Notes|Copy link|Download file|Print|Signature valid/), `no entry text or action anywhere on the expired page at ${width}px`);
    await tab.screenshot(join(SHOTS, `expired-${width}.png`));
  }

  // 3. /print of the expired link.
  for (const width of [390, 1280]) {
    await open(tab, '/print', expired, width);
    await tab.until(`document.querySelector('[data-print-page]')?.getAttribute('data-state') === 'expired'`, `/print expired at ${width}`);
    const shown = await tab.evaluate<string>(`document.querySelector('[data-print-page]').innerText.trim()`);
    check(/^This issue expired on .*2026\.$/.test(shown), `/print at ${width}px shows exactly the one line: ${JSON.stringify(shown)}`);
    check(await tab.evaluate<boolean>(`!document.querySelector('[data-print-page] button, [data-print-page] a, [data-print-output] *')`), `no control and no print job on /print at ${width}px`);
    const { scroll, client } = await overflow(tab);
    check(scroll <= client, `/print expired at ${width}px is ${scroll}px wide in a ${client}px viewport`);
    await tab.screenshot(join(SHOTS, `print-expired-${width}.png`));
  }

  for (const problem of tab.problems) fail(problem);
} finally {
  tab.close();
}
if (failures) process.exit(1);
console.log(`ok   expiry on the reader: Expires once, one line after, /print refuses. Screenshots in ${SHOTS}`);
