// The print journey in headless Chromium against a built Worker: publish an edition, verify it in
// the reader, open /print, prepare mini, booklet and pages on A4 (an entry's page has no other
// paper: factory/amendments.md, 2026-11-22), page through the preview,
// make a test sheet, print to PDF at the page's own @page size and check every PDF page against
// the plan, cancel a preparation, resolve an overflow, and confirm that no request left the two
// origins. The same edition is composed again in Bun and must give the same layout digest.
// Fails on any console error, uncaught exception, CSP violation or sideways overflow.
//
// A CDP virtual authenticator stands in for the passkey. It is test-only evidence.
//
//   BASE_PORT=8792 CHROME_PATH=... bun tests/e2e/print.ts
//   SCREENSHOTS=dir also saves page screenshots and the PDFs.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sheetSize, type Paper, type Format } from '../../packages/print/src/index';
import { PrintService, recipeFileText } from '../../packages/print-browser/src/index';
import { editionSources } from '../../apps/web/src/print/sources';
import { inProcessRunner } from '../../packages/print-browser/src/engine';
import { diskFonts } from '../../packages/print-browser/test/helpers';
import { runVerification, restore, settle } from '../../packages/reader/src/index';
import { debugPort, launch } from './cdp';
import { openLink, printHref } from './reader';
import { appendText, back, closePublish, openStudio, publish as studioPublish, typeTitle, waitSaved } from './studio';

const PORT = process.env['BASE_PORT'] ?? '8787';
const STUDIO = `http://studio.manifest.localhost:${PORT}`;
const READER = `http://manifest.localhost:${PORT}`;
const SHOTS = process.env['SCREENSHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const tab = await launch(9367);
const js = <T>(expression: string) => tab.evaluate<T>(expression);
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const textOf = (selector: string) => js<string>(`${q(selector)}?.textContent.trim() ?? ''`);
const shownText = (selector: string) => js<string>(`(${q(selector)}?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
let checks = 0;
function check(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL ${label}`);
  checks++;
  console.log(`ok   ${label}`);
}
async function size(width: number, height: number) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
}
async function pointerClick(selector: string) {
  const { x, y } = await js<{ x: number; y: number }>(`(() => { ${q(selector)}.scrollIntoView({ block: 'center' }); const r = ${q(selector)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}

/**
 * Every request from every page and Worker, from a second DevTools client on the browser: it
 * attaches to each target as it starts and records the URLs its network layer sends.
 */
async function watchRequests(port: number): Promise<string[]> {
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${debugPort(port)}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const urls: string[] = [];
  const send = (method: string, params: object = {}, sessionId?: string) => ws.send(JSON.stringify({ id: ++id, method, params, ...(sessionId ? { sessionId } : {}) }));
  const attach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(String(event.data));
    if (m.method === 'Target.attachedToTarget') {
      const session = m.params.sessionId as string;
      send('Network.enable', {}, session);
      send('Target.setAutoAttach', attach, session);
      send('Runtime.runIfWaitingForDebugger', {}, session);
    }
    if (m.method === 'Network.requestWillBeSent') urls.push(m.params.request.url);
  });
  send('Target.setAutoAttach', { ...attach, waitForDebuggerOnStart: false });
  return urls;
}
const requests = await watchRequests(9367);

const BODY_WORDS = 'The quiet press sets every line of the zine in measured type while the reader folds paper into small books by the river'.split(' ');
const words = (n: number, seed = 1) => Array.from({ length: n }, (_, i) => BODY_WORDS[(i * 7 + seed) % BODY_WORDS.length]).join(' ');
const MIXED = 'Mixed scripts: café, Ελληνικά, Кириллица. עברית: שָׁלוֹם עוֹלָם. العربية: السلام عليكم. 中文排版，日本語のかな。한국어 문장.';

/** Publishes the open draft through Studio's own steps and returns the link. */
async function publishDraft(): Promise<string> {
  const link = await studioPublish(tab);
  check(link.startsWith(READER), 'the edition is published');
  // Done goes home; Back returns to the draft.
  await closePublish(tab);
  await back(tab);
  return link;
}

const state = () => js<string>(`${q('[data-print-page]')}.dataset.state`);
const waitPrepared = (what: string) => tab.until(`['ready', 'blocked', 'failed', 'cancelled'].includes(${q('[data-print-page]')}.dataset.state)`, what, 30_000);
const summary = () => textOf('[data-part="summary"]');
/** Opens Options the way a person does, taps a choice card, and closes Options again. */
const chooseRadio = async (name: string, value: string) => {
  if (!(await js<boolean>(`${q('[data-part="options"]')}.open`))) {
    await pointerClick('[data-part="options-button"]');
    await tab.until(`${q('[data-part="options"]')}.open`, 'Options to open', 3000);
  }
  await pointerClick(`input[name=${JSON.stringify(name)}][value=${JSON.stringify(value)}]`);
  await tab.until(`${q('[data-print-page]')}.dataset.state === 'preparing'`, 'preparation to start', 3000).catch(() => {});
  await js(`${q('[data-part="options"]')}.close()`);
};
const digestShown = () => js<string>(`${q('[data-part="stage"]')}.dataset.layoutDigest`);
const total = () => js<number>(`Number(${q('[data-part="position"]')}.textContent.split(' of ')[1] || 1)`);

/** The link's edition checked in Bun, with a print service that holds it and the default recipe for a paper and format. */
async function bunRecipe(link: string, paper: Paper, format: Format) {
  const profile = { origin: STUDIO, rpId: 'studio.manifest.localhost' };
  const source = { kind: 'url' as const, url: link };
  const { outcome, content } = restore(await runVerification(source, { profile, now: Date.now() }));
  const settled = settle(source, outcome, content);
  if (settled.kind !== 'verified') throw new Error(`Bun could not verify the link: ${settled.kind}`);
  const sources = editionSources(settled.session.opened);
  const chosen = sources.find((s) => s.binding.editionHash === settled.edition)!;
  const service = new PrintService({ run: inProcessRunner({ fonts: diskFonts }) });
  const sessionId = service.addSession(sources);
  const { defaultRecipe, defaultBodyMilliPt, PRINT_POLICY } = await import('../../packages/print/src/index');
  const recipe = { ...defaultRecipe(chosen.binding, { paper, format, style: 'literary' }, defaultBodyMilliPt(paper, format)), showGuides: true, panelMarginUm: PRINT_POLICY.defaultPanelMarginUm[format] };
  return { service, recipe, source: { sessionId, snapshotHash: chosen.binding.snapshotHash, editionHash: chosen.binding.editionHash } };
}

/** Composes the same link in Bun with the same fonts and engine: the browser's plan must match. */
async function bunDigest(link: string, paper: Paper, format: Format): Promise<string> {
  const { service, recipe, source } = await bunRecipe(link, paper, format);
  const result = await service.prepare({ source, recipe });
  if (!result.ok) throw new Error(result.error.message);
  return result.data.layoutDigest;
}

/** Page count and every MediaBox of a PDF, read from its page objects. */
function pdfPages(bytes: Uint8Array): { count: number; boxes: number[][] } {
  const text = Buffer.from(bytes).toString('latin1');
  const boxes = [...text.matchAll(/\/Type\s*\/Page\b[^s][\s\S]*?\/MediaBox\s*\[([^\]]+)\]/g)].map((m) => m[1]!.trim().split(/\s+/).map(Number));
  const count = Number(/\/Type\s*\/Pages\b[\s\S]*?\/Count\s+(\d+)/.exec(text)?.[1] ?? 0);
  return { count, boxes };
}

async function printPdf(name: string, paper: Paper, format: Format, expectedPages: number) {
  const { data } = await tab.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false, scale: 1, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
  const bytes = Buffer.from(data, 'base64');
  if (SHOTS) await Bun.write(join(SHOTS, `${name}.pdf`), bytes);
  const { count, boxes } = pdfPages(bytes);
  const sheet = sheetSize(paper, format);
  const pt = (um: number) => (um / 25_400) * 72;
  check(count === expectedPages, `${name}: the PDF has ${count} pages, one per sheet side (${expectedPages})`);
  const off = boxes.map((b) => Math.max(Math.abs(b[2]! - b[0]! - pt(sheet.widthUm)), Math.abs(b[3]! - b[1]! - pt(sheet.heightUm))));
  check(boxes.length === count && off.every((d) => d < 1), `${name}: every page is ${pt(sheet.widthUm).toFixed(2)} × ${pt(sheet.heightUm).toFixed(2)} pt within 1 pt (largest difference ${Math.max(...off).toFixed(3)} pt; first ${boxes[0]?.slice(2).join(' × ')})`);
}

async function shoot(name: string) {
  if (!SHOTS) return;
  await Bun.sleep(250);
  await tab.screenshot(join(SHOTS, `${name}.png`));
}

async function noSidewaysScroll(label: string) {
  for (const width of [320, 390, 768, 1280]) {
    await size(width, width < 600 ? 844 : 900);
    await Bun.sleep(300);
    const { scroll, client } = await js<{ scroll: number; client: number }>(`({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })`);
    check(scroll <= client, `${label} at ${width}px has no sideways scroll (${scroll} ≤ ${client})`);
    await shoot(`${label.replace(/\W+/g, '-')}-${width}`);
  }
  await size(1280, 900);
}

let failed = false;
try {
  await size(1280, 900);
  await tab.send('WebAuthn.enable');
  await tab.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  // Publish a short edition with several scripts, then a long one that overflows a mini.
  await openStudio(tab, '/write', { publication: 'Paper Press' });
  await typeTitle(tab, 'Paper test');
  await appendText(tab, `${words(90, 1)}.`);
  await appendText(tab, MIXED);
  await appendText(tab, `${words(140, 3)}.`);
  await waitSaved(tab);
  const shortLink = await publishDraft();
  for (let i = 0; i < 19; i++) await appendText(tab, `${words(330, i + 5)}.`);
  await waitSaved(tab);
  const longLink = await publishDraft();

  // The reader verifies the link, then its Print control opens /print with the same fragment.
  const opened = await openLink(tab, shortLink);
  check(opened.state === 'verified' && opened.status.startsWith('Signature valid'), 'the reader verifies the short edition');
  await tab.until(`document.querySelector('#mr-more-menu a[href^="/print"]')`, 'the Print control');
  const printLink = `${READER}/print${shortLink.slice(shortLink.indexOf('#'))}`;
  check((await printHref(tab)) === `/print${shortLink.slice(shortLink.indexOf('#'))}`, 'the reader page offers Print with the same fragment');
  if (SHOTS) await Bun.write(join(SHOTS, 'print-link.txt'), printLink);
  await tab.send('Page.navigate', { url: printLink });
  await waitPrepared('the first preparation');
  check((await state()) === 'ready', `/print verifies the edition and prepares a mini on A4 (${await textOf('[data-part="status"]')})`);
  check((await summary()) === 'A4 · Mini · 8 pages on 1 sheet · one-sided', `the summary names paper, format, pages and sides: ${await summary()}`);
  check(/^Signature valid · [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/.test(await shownText('[data-part="verdict"]')), `the page states the signature result and nothing more: ${await shownText('[data-part="verdict"]')}`);
  check((await textOf('[data-part="caption"]')).replaceAll(' (blank)', '').startsWith('Sheet 1, front: top row, left to right: pages 7, 6, 5 and 4, upside down'), 'the mini sheet is described in words with its turned row');
  const miniDigest = await digestShown();
  check(miniDigest === (await bunDigest(shortLink, 'A4', 'mini8')), `Chromium and Bun compose the same plan for the mixed-script edition (${miniDigest.slice(0, 12)}…)`);
  const sheetsInPrintView = await js<number>(`document.querySelectorAll('[data-print-output] .mp-print-sheet').length`);
  check(sheetsInPrintView === 1, 'the print view holds the one mini sheet before Print is pressed');
  await printPdf('a4-mini', 'A4', 'mini8', 1);
  await shoot('mini-a4');
  await noSidewaysScroll('print page');

  // Print opens the browser dialog and claims nothing more.
  await pointerClick('[data-part="print"]');
  await tab.until(`${q('[data-part="status"]')}.textContent.includes('print dialog')`, 'the print request', 5000);
  check((await textOf('[data-part="status"]')) === 'The print dialog opened.' && (await state()) === 'ready' && !(await js<boolean>(`document.body.innerText.includes('printed')`)), 'Print reports only that the dialog opened, and the page returns to ready');

  // A booklet on A4: page through every sheet side.
  await chooseRadio('pp-format', 'booklet');
  await waitPrepared('the booklet');
  check((await state()) === 'ready', `a booklet on A4 is ready: ${await summary()}`);
  const sides = await total();
  let seen = 1;
  while (!(await js<boolean>(`${q('[data-part="next"]')}.disabled`))) {
    await pointerClick('[data-part="next"]');
    seen++;
  }
  check(seen === sides && sides % 2 === 0, `the preview pages through all ${sides} sheet sides, front and back`);
  await pointerClick('input[name="pp-view"][value="pages"]');
  check((await textOf('[data-part="position"]')).startsWith('Page 1 of '), 'the preview switches to pages in reading order');
  await pointerClick('input[name="pp-view"][value="sheet"]');
  await printPdf('a4-booklet', 'A4', 'booklet', sides);
  await shoot('booklet-a4');

  // An entry's page prints on A4 only: Options has no paper choice, and nothing on the page names A3.
  await pointerClick('[data-part="options-button"]');
  await tab.until(`${q('[data-part="options"]')}.open`, 'Options', 3000);
  check(await js<boolean>(`!document.querySelector('input[name="pp-paper"]') && !${q('[data-part="options"]')}.textContent.includes('A3') && !document.body.innerText.includes('A3')`), 'Options offers no paper choice and the page does not name A3');
  await js(`${q('[data-part="options"]')}.close()`);

  // A settings file made for A3 is refused in one line, and the A4 plan stays as it was.
  const a3File = join(mkdtempSync(join(tmpdir(), 'print-a3-')), 'a3.manifest-print');
  writeFileSync(a3File, recipeFileText((await bunRecipe(shortLink, 'A3', 'mini8')).recipe));
  const kept = { summary: await summary(), digest: await digestShown() };
  const { root: documentNode } = await tab.send('DOM.getDocument');
  const { nodeId: fileInput } = await tab.send('DOM.querySelector', { nodeId: documentNode.nodeId, selector: '[data-part="options"] input[type="file"]' });
  await tab.send('DOM.setFileInputFiles', { nodeId: fileInput, files: [a3File] });
  await tab.until(`${q('[data-part="problems"]')}.textContent.trim() !== ''`, 'the answer to the A3 settings file', 5000);
  check((await textOf('[data-part="problems"]')) === 'This settings file is for A3. This page prints A4.', `a settings file for A3 is refused: ${await textOf('[data-part="problems"]')}`);
  check((await state()) === 'ready' && kept.summary.startsWith('A4 · ') && (await summary()) === kept.summary && (await digestShown()) === kept.digest && (await js<string>(`${q('[data-print-output] .mp-print-sheet')}.className`)).includes('mp-page-a4-landscape'), `after the refusal the A4 plan and its print view are unchanged: ${await summary()}`);

  // Pages in order on A4, then the mini again.
  await chooseRadio('pp-format', 'reading');
  await waitPrepared('A4 pages');
  check((await state()) === 'ready' && (await summary()).startsWith('A4 · Pages'), `pages in order on A4 are ready: ${await summary()}`);
  const readingPages = Number(/(\d+) pages? on/.exec(await summary())![1]);
  await printPdf('a4-pages', 'A4', 'reading', readingPages);
  await chooseRadio('pp-format', 'mini8');
  await waitPrepared('the A4 mini again');

  // The test sheet uses the same geometry and needs no edition content.
  await pointerClick('[data-part="steps-button"]');
  await tab.until(`${q('[data-part="steps"]')}.open`, 'the steps', 3000);
  const stepTexts: string[] = [];
  while (!(await js<boolean>(`!!${q('[data-part="proof"]')}`))) {
    stepTexts.push(await textOf('.pp-step-body'));
    await pointerClick('[data-part="next-step"]');
  }
  check(stepTexts[0]!.includes('Actual size (100%)') && stepTexts.length === 7, `the steps give the printer settings and six folding steps (${stepTexts.length})`);
  await pointerClick('[data-part="proof"]');
  await tab.until(`!${q('[data-part="test-sheet"]')}.hidden && ${q('[data-print-page]')}.dataset.state === 'ready'`, 'the test sheet', 20_000);
  check((await summary()) === 'A4 · Mini · 8 pages on 1 sheet · one-sided', `the test sheet is prepared: ${await summary()}`);
  await printPdf('a4-mini-test-sheet', 'A4', 'mini8', 1);
  await shoot('test-sheet-a4');
  await pointerClick('[data-part="leave-test"]');
  await tab.until(`${q('[data-part="test-sheet"]')}.hidden`, 'the edition again');

  // A change made on the edition reaches the test sheet: no cached sheet for the old format is shown.
  const testSheet = async (pages?: number) => {
    await pointerClick('[data-part="steps-button"]');
    await tab.until(`${q('[data-part="steps"]')}.open`, 'the steps', 3000);
    while (!(await js<boolean>(`!!${q('[data-part="proof"]')}`))) await pointerClick('[data-part="next-step"]');
    if (pages) await js(`(() => { const f = ${q('[data-part="proof-pages"]')}; f.value = '${pages}'; f.dispatchEvent(new Event('change')); })()`);
    await pointerClick('[data-part="proof"]');
    await tab.until(`!${q('[data-part="test-sheet"]')}.hidden && ${q('[data-print-page]')}.dataset.state === 'ready'`, 'the test sheet', 20_000);
  };
  await chooseRadio('pp-format', 'reading');
  await waitPrepared('pages for their test sheet');
  await testSheet();
  check((await summary()).startsWith('A4 · Pages') && !(await js<boolean>(`${q('[data-part="print"]')}.disabled`)), `after a format change the test sheet is laid out again as pages: ${await summary()}`);
  await pointerClick('[data-part="leave-test"]');
  await tab.until(`${q('[data-part="test-sheet"]')}.hidden && ${q('[data-print-page]')}.dataset.state === 'ready'`, 'the edition again');
  check((await summary()).startsWith('A4 · Pages'), 'back on the edition, the pages plan is shown');
  await chooseRadio('pp-format', 'booklet');
  await waitPrepared('the booklet for its test sheet');
  await testSheet(4);
  check((await summary()) === 'A4 · Booklet · 4 pages on 1 sheet · two-sided', `a 4-page booklet test sheet can be made: ${await summary()}`);
  await shoot('test-sheet-booklet-4');
  await pointerClick('[data-part="leave-test"]');
  await tab.until(`${q('[data-part="test-sheet"]')}.hidden && ${q('[data-print-page]')}.dataset.state === 'ready'`, 'the edition again');
  await chooseRadio('pp-format', 'mini8');
  await waitPrepared('the mini again');

  // Cancel a preparation part way: the settings stay, no plan is shown as current.
  await js(`document.querySelector('input[name="pp-format"][value="booklet"]').click(); document.querySelector('[data-part="cancel"]').click();`);
  await waitPrepared('the cancellation');
  check((await state()) === 'cancelled', 'cancelling a preparation stops it');
  check((await textOf('[data-part="problems"]')) === 'Cancelled. Settings kept.Try again', `the page says the settings are kept: ${await textOf('[data-part="problems"]')}`);
  check(await js<boolean>(`${q('[data-part="print"]')}.disabled && ${q('[data-part="stage"]')}.hasAttribute('data-stale')`), 'after a cancel the old preview is marked out of date and Print is off');
  check(await js<boolean>(`document.querySelector('input[name="pp-format"][value="booklet"]').checked`), 'the chosen format is kept');
  check((await js<number>(`document.querySelectorAll('[data-print-output] .mp-print-sheet').length`)) === 0, 'after a cancel the print view holds nothing, so the browser print command cannot print a stale plan');
  await js(`${q('[data-part="prepare"]')}.click()`);
  await waitPrepared('preparing again');
  check((await state()) === 'ready' && (await summary()).startsWith('A4 · Booklet'), 'Try again runs the kept settings');

  // A long edition does not fit a mini: the page explains and offers the engine's choices.
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.send('Page.navigate', { url: `${READER}/print${longLink.slice(longLink.indexOf('#'))}` });
  await waitPrepared('the long edition');
  check((await state()) === 'blocked', 'the long edition does not fit a mini on A4');
  const choices = await js<string[]>(`[...document.querySelectorAll('[data-part="overflow"] button')].map((b) => b.textContent)`);
  check(choices.join('|') === 'Booklet|Pages', `the overflow offers a booklet or pages, and no larger paper: ${choices.join(', ')}`);
  check((await textOf('[data-part="overflow"] .mp-notice')).startsWith('Does not fit A4 Mini. About '), `the page says what does not fit and by how much: ${await textOf('[data-part="overflow"] .mp-notice')}`);
  await shoot('does-not-fit');
  check(await js<boolean>(`${q('[data-part="print"]')}.disabled`), 'Print stays off while the edition does not fit');
  await js(`[...document.querySelectorAll('[data-part="overflow"] button')].find((b) => b.textContent === 'Booklet').click()`);
  await tab.until(`${q('[data-print-page]')}.dataset.state === 'preparing'`, 'the booklet to start', 3000).catch(() => {});
  await waitPrepared('the booklet for the long edition');
  check((await state()) === 'ready' && (await summary()).startsWith('A4 · Booklet'), `choosing a booklet resolves the overflow: ${await summary()}`);
  await shoot('overflow-resolved');
  const longSides = await total();
  await printPdf('a4-booklet-long', 'A4', 'booklet', longSides);

  // Keyboard: every control on the page can take focus.
  const unreachable = await js<string[]>(`[...document.querySelectorAll('.pp button, .pp input:not([type=file]), .pp select, .pp summary, .pp a')].filter((e) => !e.closest('[hidden]') && e.tabIndex < 0).map((e) => e.outerHTML.slice(0, 60))`);
  check(unreachable.length === 0, `every control is in the tab order (${unreachable.join(' ')})`);
  const unnamed = await js<string[]>(`[...document.querySelectorAll('.pp button, .pp select, .pp input:not([type=file])')].filter((e) => !(e.labels?.length || e.getAttribute('aria-label') || e.textContent.trim())).map((e) => e.outerHTML.slice(0, 60))`);
  check(unnamed.length === 0, `every control has a name (${unnamed.join(' ')})`);

  // Nothing left the two origins, from any page or Worker.
  const foreign = requests.filter((u) => !u.startsWith(READER) && !u.startsWith(STUDIO) && !/^(blob|data|about|chrome-extension):/.test(u));
  check(requests.length > 0 && foreign.length === 0, `no request left the two origins (${requests.length} requests, ${foreign.length} elsewhere: ${foreign.slice(0, 3).join(' ')})`);
  check(requests.some((u) => /\/_astro\/NotoSerif-Regular-[\w-]+\.ttf$/.test(u)), 'the print fonts are fetched from the reader origin');
  check(!requests.some((u) => /\.(ttf|otf)$/.test(u) && u.startsWith(STUDIO)), 'Studio never loads the print fonts');

  check(tab.problems.length === 0, `no console errors, exceptions or CSP violations (${tab.problems.join(' | ')})`);
  console.log(`\n${checks} checks passed`);
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
  if (tab.problems.length) console.error(`browser problems:\n${tab.problems.join('\n')}`);
  await shoot('failure').catch(() => {});
} finally {
  tab.close();
}
process.exit(failed ? 1 : 0);
