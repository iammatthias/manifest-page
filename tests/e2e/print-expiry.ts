// An entry that expires while /print is open (DESIGN 24.8 MP2-156, CP-05 in factory/reviews/codex-rerun.md).
// The signed expiry fixture (factory/protocol-v2/vectors/expiry.json) opens on /print at expiresAt - 1 s
// and its sheet is built. The page clock then moves to expiresAt + 301 s, past the reader's 300 s allowance,
// and the browser's own printing is asked for, bypassing the page's Print button:
//
//   1. window.print(), with the clock moved by a beforeprint listener that runs before the page's own, so
//      the page's one-second clock check never sees the new time and only its beforeprint check can act:
//      the page shows the expired line, the print view is empty, and Page.printToPDF draws nothing.
//   2. Page.printToPDF straight after the clock move, with no window.print().
//   3. No print at all: within a few seconds the page's own clock check shows the expired line.
//
// What a PDF draws is read from its inflated content streams: path and text painting operators. A PDF of the
// ready sheet, taken first, must draw (so the measure can see the issue); an expired one must draw nothing.
// The sheet's letters are outlines, so a text search alone would find nothing either way.
//
// The clock moves by a script CDP runs before the page's own, replacing Date.now (as expiry.ts does). The
// fixture is signed for studio.manifest.page, so the same script points the page's profile there. Evidence
// class: headless Chromium's print machinery; no OS print dialog and no paper.
//
//   CHROME_PATH=... BASE_PORT=8957 CDP_PORT_OFFSET=957 bun tests/e2e/print-expiry.ts
//
// Environment: BASE_PORT (8787), SHOTS (screenshot folder, print-expiry-shots in the temporary folder).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { launch, type Tab } from './cdp';

const PORT = process.env['BASE_PORT'] ?? '8787';
const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'print-expiry-shots');
mkdirSync(SHOTS, { recursive: true });

const fixture = (JSON.parse(readFileSync(join(import.meta.dir, '../../factory/protocol-v2/vectors/expiry.json'), 'utf8')).cases as { expect: string; expiresAt?: string; url: string }[]).find((c) => c.expect === 'expired' && c.expiresAt)!;
const BEFORE = Date.parse(fixture.expiresAt!) - 1_000;
const AFTER = Date.parse(fixture.expiresAt!) + 301_000;
const URL = `http://manifest.localhost:${PORT}/print${fixture.url.slice(fixture.url.indexOf('#'))}`;
/** Words of the fixture issue: none may be on the expired page. */
const ISSUE_TEXT = ['Field Notes', 'Issue 9', 'Entry 9 of the expiry fixtures'];

let checks = 0;
/** KEEP_GOING=1 reports every failed check and exits 1 at the end, to see all of them on a build without the fix. */
let failures = 0;
function check(condition: boolean, label: string) {
  if (!condition && process.env['KEEP_GOING']) {
    failures++;
    console.log(`FAIL ${label}`);
    return;
  }
  if (!condition) throw new Error(`FAIL ${label}`);
  checks++;
  console.log(`ok   ${label}`);
}

/**
 * What `pdf` draws, from its inflated content streams: fills and strokes in a colour other than white (a
 * blank sheet still fills its white background), and every text show, image and shading.
 */
function drawing(pdf: Uint8Array): { paints: number; text: string } {
  const bytes = Buffer.from(pdf);
  let paints = 0;
  let text = '';
  let at = 0;
  for (;;) {
    const start = bytes.indexOf('stream', at);
    if (start < 0) break;
    const body = start + (bytes[start + 6] === 0x0d ? 8 : 7);
    const end = bytes.indexOf('endstream', body);
    if (end < 0) break;
    const raw = bytes.subarray(body, end);
    let content: string;
    try {
      content = inflateSync(raw).toString('latin1');
    } catch {
      content = raw.toString('latin1');
    }
    text += content;
    paints += painted(content);
    at = end + 9;
  }
  return { paints, text };
}

/** Painting operators in one content stream that leave a mark on white paper. */
function painted(content: string): number {
  const isWhite = (op: string, values: number[]) => (op.toLowerCase() === 'k' ? values.every((v) => v === 0) : values.length > 0 && values.every((v) => v === 1));
  let colour = { fill: false, stroke: false };
  const saved: (typeof colour)[] = [];
  let operands: number[] = [];
  let count = 0;
  for (const token of content.split(/\s+/)) {
    if (token === '') continue;
    if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(token)) {
      operands.push(Number(token));
      continue;
    }
    if (token === 'q') saved.push({ ...colour });
    else if (token === 'Q') colour = saved.pop() ?? { fill: false, stroke: false };
    else if (['rg', 'g', 'k', 'sc', 'scn'].includes(token)) colour.fill = !isWhite(token, operands);
    else if (['RG', 'G', 'K', 'SC', 'SCN'].includes(token)) colour.stroke = !isWhite(token, operands);
    else if (['f', 'F', 'f*'].includes(token)) count += colour.fill ? 1 : 0;
    else if (['S', 's'].includes(token)) count += colour.stroke ? 1 : 0;
    else if (['B', 'B*', 'b', 'b*'].includes(token)) count += colour.fill || colour.stroke ? 1 : 0;
    else if (['Tj', 'TJ', "'", '"', 'Do', 'sh'].includes(token)) count++;
    operands = [];
  }
  return count;
}

const pdfOf = async (tab: Tab, name: string) => {
  const { data } = await tab.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  const bytes = Buffer.from(data, 'base64');
  writeFileSync(join(SHOTS, name), bytes);
  return drawing(bytes);
};

const PAGE = `document.querySelector('[data-print-page]')`;
const OUTPUT = `document.querySelector('[data-print-output]')`;
const shown = (tab: Tab) =>
  tab.evaluate<{ state: string; outputChildren: number; printButton: boolean; text: string }>(
    `({ state: ${PAGE}.dataset.state, outputChildren: ${OUTPUT}.children.length, printButton: !!document.querySelector('[data-part=print]'), text: document.body.innerText })`,
  );

/** A fresh tab on the fixture at expiresAt - 1 s, with its sheet built. */
async function readyTab(port: number): Promise<Tab> {
  const tab = await launch(port);
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__clock = ${BEFORE}; Date.now = () => window.__clock;
      window.__beforePrint = 0; window.__expireAtPrint = false;
      addEventListener('beforeprint', () => { window.__beforePrint++; if (window.__expireAtPrint) window.__clock = ${AFTER}; });
      new MutationObserver((_, observer) => {
        const root = document.querySelector('[data-print-page]');
        if (!root) return;
        root.setAttribute('data-studio-origin', 'https://studio.manifest.page');
        root.setAttribute('data-rp-id', 'studio.manifest.page');
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });`,
  });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.navigate', { url: URL });
  await tab.until(`${PAGE}?.dataset.state === 'ready'`, 'the ready sheet', 30_000);
  return tab;
}

function expiredPage(view: Awaited<ReturnType<typeof shown>>, label: string) {
  check(view.state === 'expired', `${label}: the page is expired (${view.state})`);
  check(view.outputChildren === 0, `${label}: the print view is empty`);
  check(!view.printButton, `${label}: no Print button`);
  check(/This issue expired on .*\d{4}\./.test(view.text), `${label}: the expired line shows`);
  for (const words of ISSUE_TEXT) check(!view.text.includes(words), `${label}: the page holds no "${words}"`);
}

const problems: string[] = [];

// 1. window.print(), the clock moving only as it prints: only the page's beforeprint check can clear the sheet.
{
  const tab = await readyTab(9521);
  try {
    const sheet = await shown(tab);
    check(sheet.outputChildren > 0, 'the ready sheet is built in the print view');
    const control = await pdfOf(tab, 'ready.pdf');
    check(control.paints > 20, `a PDF of the ready sheet draws it (${control.paints} painting operators)`);
    // A listener added now runs after the page's: it sees what the page left for the browser to print.
    await tab.evaluate(`window.__beforePrint = 0; window.__expireAtPrint = true; addEventListener('beforeprint', () => (window.__atPrint = { state: ${PAGE}.dataset.state, outputChildren: ${OUTPUT}.children.length }), { once: true }); window.print();`);
    await tab.until('window.__atPrint', 'beforeprint from window.print()', 10_000).catch((e: Error) => check(false, e.message));
    const atPrint = await tab.evaluate<{ state: string; outputChildren: number }>('window.__atPrint');
    check((await tab.evaluate<number>('window.__beforePrint')) === 1, 'window.print() fired beforeprint once');
    check(atPrint.state === 'expired' && atPrint.outputChildren === 0, `beforeprint cleared the sheet before the browser printed (${JSON.stringify(atPrint)})`);
    expiredPage(await shown(tab), 'after window.print()');
    const pdf = await pdfOf(tab, 'expired-window-print.pdf');
    check(pdf.paints === 0, `Page.printToPDF after expiry draws nothing (${pdf.paints} painting operators)`);
    for (const words of ISSUE_TEXT) check(!pdf.text.includes(words), `the expired PDF holds no "${words}"`);
    for (const scheme of ['light', 'dark'] as const) {
      await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      for (const [width, height] of [[390, 844], [1280, 900]] as const) {
        await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width < 768 ? 2 : 1, mobile: width < 768 });
        await Bun.sleep(300);
        check(!(await tab.evaluate<boolean>('document.documentElement.scrollWidth > innerWidth')), `expired page at ${width} ${scheme}: no sideways overflow`);
        await tab.screenshot(join(SHOTS, `expired-${width}-${scheme}.png`));
      }
    }
    problems.push(...tab.problems);
  } finally {
    tab.close();
  }
}

// 2. Page.printToPDF straight after the clock move.
{
  const tab = await readyTab(9522);
  try {
    await tab.evaluate(`window.__clock = ${AFTER}`);
    const pdf = await pdfOf(tab, 'expired-print-to-pdf.pdf');
    check(pdf.paints === 0, `Page.printToPDF alone after expiry draws nothing (${pdf.paints} painting operators)`);
    expiredPage(await shown(tab), 'after Page.printToPDF');
    problems.push(...tab.problems);
  } finally {
    tab.close();
  }
}

// 3. No print: the page sees the expiry on its own.
{
  const tab = await readyTab(9523);
  try {
    await tab.evaluate(`window.__clock = ${AFTER}`);
    await tab.until(`${PAGE}.dataset.state === 'expired'`, 'the page to expire on its own', 5_000).catch((e: Error) => check(false, e.message));
    const view = await shown(tab);
    check((await tab.evaluate<number>('window.__beforePrint')) === 0, 'no print was asked for');
    expiredPage(view, 'with no print');
    problems.push(...tab.problems);
  } finally {
    tab.close();
  }
}

check(problems.length === 0, `no console errors, exceptions or CSP violations${problems.length ? `: ${problems.join('; ')}` : ''}`);
if (failures > 0) {
  console.log(`${failures} checks failed`);
  process.exit(1);
}
console.log(`ok   print expiry: ${checks} checks. PDFs and screenshots in ${SHOTS}`);
