// The plotter journey (GX2) in headless Chromium against a built Worker: publish three editions
// (one with a heading, a list, a quote and code; a short one; a long one that overflows a mini),
// open /print for each, show the plot, export Plotter SVG through the Export menu, and check the
// downloaded files as a plotter driver would read them: physical size, integer viewBox, one
// Inkscape layer per pen, stroke width equal to the pen, paths only, and every point inside the
// printable region by half the pen. The exported paths must equal the ones the page previewed.
// Then pages in order (several sheets, one ZIP), two pens with registration marks and one
// file per pen, the booklet refusal, and the limit refusal on the long edition. Fails on any
// console error, uncaught exception or CSP violation.
//
// A CDP virtual authenticator stands in for the passkey. It is test-only evidence. Nothing here
// shows that a real plotter draws the files; see factory/proofs/plot-proof.md.
//
//   BASE_PORT=8803 CDP_PORT_OFFSET=803 CHROME_PATH=... bun tests/e2e/plot.ts
//   SCREENSHOTS=dir also saves the files, PNG renders of them, and the print page in each state
//   at 320, 390, 768 and 1280 px, light and dark.
import { decodeBase64Url } from '../../packages/protocol/src/index';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultBodyMilliPt, defaultPlotterRecipe, defaultRecipe, PRINT_POLICY } from '../../packages/print/src/index';
import { PrintService } from '../../packages/print-browser/src/index';
import { editionSources } from '../../apps/web/src/print/sources';
import { inProcessRunner } from '../../packages/print-browser/src/engine';
import { diskFonts } from '../../packages/print-browser/test/helpers';
import { runVerification, restore, settle } from '../../packages/reader/src/index';
import { launch, type Tab } from './cdp';
import { openLink } from './reader';
import { appendText, chooseMode, closePublish, newDraft, openStudio, publish, typeTitle, waitSaved, withPasskey } from './studio';

const PORT = process.env['BASE_PORT'] ?? '8787';
const READER = `http://manifest.localhost:${PORT}`;
const SHOTS = process.env['SCREENSHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const tab = await launch(9368);
const js = <T>(expression: string) => tab.evaluate<T>(expression);
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const textOf = (selector: string) => js<string>(`(${q(selector)}?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
let checks = 0;
function check(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL ${label}`);
  checks++;
  console.log(`ok   ${label}`);
}
async function size(t: Tab, width: number, height = width < 600 ? 844 : 900) {
  await t.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
}
async function pointerClick(selector: string) {
  const at = await js<{ x: number; y: number } | null>(`(() => { const e = ${q(selector)}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!at) throw new Error(`FAIL nothing to click: ${selector}`);
  for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
}

const state = () => js<string>(`${q('[data-print-page]')}.dataset.state`);
const settled = (what: string) => tab.until(`['ready', 'blocked', 'failed', 'cancelled'].includes(${q('[data-print-page]')}.dataset.state)`, what, 30_000);
const summary = () => textOf('[data-part="summary"]');

async function openPrint(link: string) {
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.send('Page.navigate', { url: `${READER}/print${link.slice(link.indexOf('#'))}` });
  await settled('the print page');
}

/** Opens Options, taps a choice card or switch, closes Options. */
async function option(selector: string, open?: string) {
  if (!(await js<boolean>(`${q('[data-part="options"]')}.open`))) {
    await pointerClick('[data-part="options-button"]');
    await tab.until(`${q('[data-part="options"]')}.open`, 'Options', 3000);
  }
  if (open) await js(`${q(open)}.open = true`);
  await pointerClick(selector);
  await js(`${q('[data-part="options"]')}.close()`);
}

const downloads = mkdtempSync(join(tmpdir(), 'manifest-plot-'));
await tab.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });

/** Exports through the Export menu and returns the one new file the browser saved. */
async function exportPlot(): Promise<{ name: string; bytes: Buffer }> {
  for (const f of readdirSync(downloads)) rmSync(join(downloads, f));
  await pointerClick('[data-part="export"]');
  await tab.until(`${q('#pp-export-menu')}.matches(':popover-open')`, 'the Export menu', 3000);
  await pointerClick('[data-part="export-plot"]');
  const start = Date.now();
  while (Date.now() - start < 30_000) {
    const done = readdirSync(downloads).filter((f) => !f.endsWith('.crdownload'));
    if (done.length) {
      await Bun.sleep(200);
      return { name: done[0]!, bytes: readFileSync(join(downloads, done[0]!)) };
    }
    const failure = await textOf('[data-part="problems"]');
    if (/limit|cannot|could not|larger/i.test(failure)) throw new Error(`FAIL export refused: ${failure}`);
    await Bun.sleep(100);
  }
  throw new Error('FAIL no file was downloaded');
}

type Parsed = { width: string; height: string; viewBox: string; layers: { label: string; mode: string; stroke: string; width: number; paths: string[] }[]; tags: string[] };
/** Reads an SVG file with the browser's own XML parser, as a driver would. Nothing is rendered. */
async function parse(text: string): Promise<Parsed> {
  return js<Parsed>(`(() => {
    const doc = new DOMParser().parseFromString(${JSON.stringify(text)}, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;
    const svg = doc.documentElement;
    const layers = [...svg.children].filter((g) => g.localName === 'g').map((g) => ({
      label: g.getAttributeNS('http://www.inkscape.org/namespaces/inkscape', 'label'),
      mode: g.getAttributeNS('http://www.inkscape.org/namespaces/inkscape', 'groupmode'),
      stroke: g.getAttribute('stroke'),
      width: Number(g.getAttribute('stroke-width')),
      paths: [...g.querySelectorAll('path')].map((p) => p.getAttribute('d')),
    }));
    return { width: svg.getAttribute('width'), height: svg.getAttribute('height'), viewBox: svg.getAttribute('viewBox'), layers, tags: [...new Set([...doc.querySelectorAll('*')].map((e) => e.localName))].sort() };
  })()`);
}

function checkBounds(p: Parsed, label: string, insetUm = 5_000) {
  const [, , w, h] = p.viewBox.split(' ').map(Number) as [number, number, number, number];
  let points = 0;
  let outside = 0;
  let malformed = 0;
  let worst = Infinity;
  for (const layer of p.layers) {
    const half = layer.width / 2;
    for (const d of layer.paths) {
      if (!/^M\d+ \d+(L\d+ \d+)+$/.test(d)) malformed++;
      for (const [, xs, ys] of d.matchAll(/[ML](\d+) (\d+)/g)) {
        const x = Number(xs);
        const y = Number(ys);
        points++;
        const room = Math.min(x - half - insetUm, y - half - insetUm, w - insetUm - x - half, h - insetUm - y - half);
        if (room < 0) outside++;
        worst = Math.min(worst, room);
      }
    }
  }
  check(malformed === 0, `${label}: every path is absolute integer M and L commands`);
  check(outside === 0, `${label}: every stroke envelope lies inside the printable region (${points} points, closest ${(worst / 1000).toFixed(2)} mm from the boundary)`);
}

/** Turns a plotter switch in Options on or off by its words. */
async function plotterSwitch(words: string, on: boolean) {
  const selector = `[data-part="plotter-options"] .mp-switch[data-words="${words}"] input`;
  await js(`[...document.querySelectorAll('[data-part="plotter-options"] .mp-switch')].forEach((l) => l.setAttribute('data-words', l.textContent.trim()))`);
  if ((await js<boolean>(`${q(selector)}.checked`)) !== on) await option(selector, '[data-part="plotter-options"]');
}

/** Verifies `link` in Bun and exports its A4 mini plot with the page's default plotter settings: the file the browser saved must be byte for byte the same. */
async function bunPlotFile(link: string): Promise<Buffer> {
  const source = { kind: 'url' as const, url: link };
  const profile = { origin: `http://studio.manifest.localhost:${PORT}`, rpId: 'studio.manifest.localhost' };
  const { outcome, content } = restore(await runVerification(source, { profile, now: Date.now() }));
  const settled = settle(source, outcome, content);
  if (settled.kind !== 'verified') throw new Error(`Bun could not verify the link: ${settled.kind}`);
  const sources = editionSources(settled.session.opened);
  const chosen = sources.find((x) => x.binding.editionHash === settled.edition)!;
  const service = new PrintService({ run: inProcessRunner({ fonts: diskFonts }) });
  const sessionId = service.addSession(sources);
  const recipe = { ...defaultRecipe(chosen.binding, { paper: 'A4', format: 'mini8', style: 'literary' }, defaultBodyMilliPt('A4', 'mini8')), showGuides: true, panelMarginUm: PRINT_POLICY.defaultPanelMarginUm.mini8 };
  const print = await service.prepare({ source: { sessionId, snapshotHash: chosen.binding.snapshotHash, editionHash: chosen.binding.editionHash }, recipe });
  if (!print.ok) throw new Error(print.error.message);
  const plot = await service.plotterPrepare({ printJobId: print.data.printJobId, recipe: defaultPlotterRecipe(print.data.layoutDigest, 'imposed') });
  if (!plot.ok) throw new Error(plot.error.message);
  const out = await service.plotterExportSvg({ plotterJobId: plot.data.plotterJobId, mode: 'combined' });
  if (!out.ok) throw new Error(out.error.message);
  return Buffer.from(decodeBase64Url(out.data.files[0]!.bytes));
}

async function shoot(name: string, t: Tab = tab) {
  if (!SHOTS) return;
  await Bun.sleep(300);
  await t.screenshot(join(SHOTS, `${name}.png`));
}

/** Opens an SVG file by itself in a fresh tab and saves a PNG of it, then closes the tab. */
async function renderSvg(file: string, png: string) {
  if (!SHOTS) return;
  const viewer = await launch(9369);
  await size(viewer, 1400, 1000);
  await viewer.send('Page.navigate', { url: `file://${file}` });
  await Bun.sleep(800);
  await viewer.screenshot(png);
  viewer.close();
}

const STRUCTURED = [
  'We walked to the river and back. The water was high after the rain, and someone had left a red chair on the bank, facing the far side.',
  '## What we took',
  'A flask of tea, the small camera, and the map we never opened.',
  '- Leave before nine, when the path is empty.\n- Turn back at the second bridge.\n- Count the herons.',
  '> The chair was still there the next morning.',
  '```\nfold(sheet, { slit: true })\nturn(page, 180)\n```',
  'Next time we will bring a second chair.',
].join('\n\n');
const WORDS = 'The quiet press sets every line of the zine in measured type while the reader folds paper into small books by the river'.split(' ');
const words = (n: number, seed = 1) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(' ');

let failed = false;
try {
  await size(tab, 1280);
  await withPasskey(tab);

  // Three editions, published through Studio's own steps.
  await openStudio(tab, '/write', { publication: 'The Back Room' });
  await chooseMode(tab, 'Markdown');
  await typeTitle(tab, 'Notes from the river path');
  await appendText(tab, STRUCTURED);
  await waitSaved(tab);
  const structured = await publish(tab);
  check(structured.startsWith(READER), 'the edition with a heading, a list, a quote and code is published');
  await closePublish(tab);
  await newDraft(tab);
  await typeTitle(tab, 'A short one');
  await appendText(tab, `${words(40, 2)}.`);
  await waitSaved(tab);
  const short = await publish(tab);
  await closePublish(tab);
  await newDraft(tab);
  await typeTitle(tab, 'A long one');
  for (let i = 0; i < 16; i++) await appendText(tab, `${words(330, i + 5)}.`);
  await waitSaved(tab);
  const long = await publish(tab);
  await closePublish(tab);
  check(short.startsWith(READER) && long.startsWith(READER), 'a short and a long edition are published');
  if (SHOTS) await Bun.write(join(SHOTS, 'links.json'), JSON.stringify({ structured, short, long }));

  const opened = await openLink(tab, structured);
  check(opened.state === 'verified', 'the reader verifies the structured edition');

  // The plot of a mini on A4: preview, then export.
  await openPrint(structured);
  check((await state()) === 'ready', 'the structured edition is ready as a mini on A4');
  await pointerClick('input[name="pp-view"][value="plot"]');
  await tab.until(`!!${q('svg[data-plot]')}`, 'the plot preview', 30_000);
  check(/^1 pen · [\d,]+ lines · about \d+ min$/.test(await summary()), `the plot preview states pens, lines and an estimated time: ${await summary()}`);
  const previewWidth = await js<string>(`${q('svg[data-plot] path')}.getAttribute('stroke-width')`);
  check(previewWidth === '300', 'the preview draws strokes at the pen’s physical width (0.3 mm in a micrometre viewBox)');
  const previewD = await js<string>(`[...document.querySelectorAll('svg[data-plot] path')].map((p) => p.getAttribute('d')).join('')`);
  await shoot('plot-a4-mini-1280');

  const a4 = await exportPlot();
  check(a4.name === 'notes-from-the-river-path-a4-mini.svg', `one SVG file named for the edition, paper and format: ${a4.name}`);
  const a4Text = a4.bytes.toString('utf8');
  const a4Parsed = await parse(a4Text);
  check(a4Parsed.width === '297mm' && a4Parsed.height === '210mm' && a4Parsed.viewBox === '0 0 297000 210000', 'A4 landscape at 297 × 210 mm with an integer micrometre viewBox');
  check(a4Parsed.layers.length === 1 && a4Parsed.layers[0]!.label === '1 Black 0.3 mm' && a4Parsed.layers[0]!.mode === 'layer' && a4Parsed.layers[0]!.stroke === '#000000' && a4Parsed.layers[0]!.width === 300, `one Inkscape layer for the one pen, numbered for plotting: ${a4Parsed.layers.map((l) => l.label).join(', ')}`);
  check(a4Parsed.tags.join(' ') === 'desc g metadata path svg title', `paths only, no text, fonts, images, scripts or links: ${a4Parsed.tags.join(' ')}`);
  check(!/transform|href|style=|<script|<image|<text|url\(/.test(a4Text), 'no transforms, links, styles or scripts anywhere in the file');
  checkBounds(a4Parsed, 'A4 mini');
  check(a4Parsed.layers[0]!.paths.join('') === previewD, 'the exported paths are exactly the paths the page previewed');
  check(a4Text.includes('&quot;signatureCoversFile&quot;:false') && a4Text.includes('<desc>Sheet 1 of 1. A4, 297 × 210 mm. Plot at 100% scale.'), 'the file says how to plot it and that the signature does not cover it');
  const inBun = await bunPlotFile(structured);
  check(inBun.equals(a4.bytes), `Bun composes the same edition into the same SVG bytes as Chromium (${a4.bytes.length} bytes)`);
  if (SHOTS) {
    await Bun.write(join(SHOTS, a4.name), a4.bytes);
    await renderSvg(join(SHOTS, a4.name), join(SHOTS, 'svg-a4-mini-chromium.png'));
  }

  // Pages in order on A4: one file per sheet, together in one ZIP.
  await option('input[name="pp-format"][value="reading"]');
  await settled('pages on A4');
  await pointerClick('[data-part="options-button"]');
  await tab.until(`${q('[data-part="options"]')}.open`, 'Options', 3000);
  await js(`(() => { const f = [...document.querySelectorAll('[data-part="options"] .mp-field')].find((e) => e.textContent.startsWith('Text size')).querySelector('input'); f.value = '24'; f.dispatchEvent(new Event('change')); })()`);
  await js(`${q('[data-part="options"]')}.close()`);
  await tab.until(`${q('[data-print-page]')}.dataset.state === 'preparing'`, 'the larger text', 3000).catch(() => {});
  await settled('pages at 24 pt');
  await pointerClick('input[name="pp-view"][value="sheet"]');
  const sheets = Number(/on (\d+) sheets?/.exec(await summary())?.[1] ?? 0);
  const pages = await exportPlot();
  check(sheets > 1 && pages.name.endsWith('-plot.zip'), `pages in order at 24 pt download as ${pages.name} for ${sheets} sheets`);
  if (pages.name.endsWith('.zip')) {
    const zipPath = join(downloads, pages.name);
    const list = Bun.spawnSync(['unzip', '-Z1', zipPath]).stdout.toString().trim().split('\n');
    check(list.length === sheets && list.every((n) => /-a4-pages-sheet-\d+\.svg$/.test(n)), `the ZIP holds one SVG per sheet: ${list.join(', ')}`);
    const first = Bun.spawnSync(['unzip', '-p', zipPath, list[0]!]).stdout.toString();
    const parsed = await parse(first);
    check(parsed.width === '210mm' && parsed.height === '297mm', 'a page sheet is A4 portrait');
    checkBounds(parsed, 'A4 pages, sheet 1');
  }

  // Two pens, registration marks, one file per pen.
  await option('input[name="pp-format"][value="mini8"]');
  await settled('the mini');
  await settled('the mini again');
  await option('input[name="pp-pens"][value="black-red"]', '[data-part="plotter-options"]');
  await plotterSwitch('Registration marks', true);
  await plotterSwitch('One file per pen', true);
  const perPen = await exportPlot();
  check(perPen.name.endsWith('-plot.zip'), `two pens, one file each, download as one ZIP: ${perPen.name}`);
  const perPenList = Bun.spawnSync(['unzip', '-Z1', join(downloads, perPen.name)]).stdout.toString().trim().split('\n');
  check(perPenList.join(' ') === 'notes-from-the-river-path-a4-mini-pen-1-black.svg notes-from-the-river-path-a4-mini-pen-2-red.svg', `one file per pen, numbered in pen order: ${perPenList.join(', ')}`);
  const red = await parse(Bun.spawnSync(['unzip', '-p', join(downloads, perPen.name), perPenList[1]!]).stdout.toString());
  check(red.layers.length === 1 && red.layers[0]!.label === '2 Red 0.3 mm' && red.layers[0]!.paths.length === 8, `the red pen draws only the eight registration strokes, since all text is black: ${red.layers[0]?.paths.length}`);
  await tab.until(`!!${q('svg[data-plot]')}`, 'the two-pen plot', 30_000);
  // The summary line shows "Saved …" for a few seconds after an export, then the plot's own summary again.
  await tab.until(`/^2 pens · /.test(${q('[data-part="summary"]')}?.textContent.trim() ?? '')`, 'the plot summary after the export line', 15_000);
  check(/^2 pens · /.test(await summary()), `the summary counts both pens: ${await summary()}`);
  check(await js<boolean>(`!${q('.pp-pens')}.hidden && document.querySelectorAll('.pp-pen').length === 2`), 'each pen can be shown or hidden on its own');
  await shoot('plot-two-pens-1280');
  const outlinedLines = Number(/([\d,]+) lines/.exec(await summary())![1]!.replaceAll(',', ''));
  await option('input[name="pp-letters"][value="filled"]', '[data-part="plotter-options"]');
  await tab.until(`/Filled letters/.test(${q('[data-part="problems"]')}.textContent)`, 'the filled-letters warning', 30_000);
  const filledLines = Number(/([\d,]+) lines/.exec(await summary())![1]!.replaceAll(',', ''));
  check(filledLines > outlinedLines * 2, `filled letters hatch inside the outlines (${outlinedLines} lines outlined, ${filledLines} filled) and warn: ${await textOf('[data-part="problems"]')}`);
  await shoot('plot-filled-1280');
  await option('input[name="pp-letters"][value="outline"]', '[data-part="plotter-options"]');

  // A booklet is two-sided: no plot.
  await option('input[name="pp-format"][value="booklet"]');
  await settled('the booklet');
  check(await js<boolean>(`${q('[data-part="export-plot"]')}.getAttribute('aria-disabled') === 'true' && ${q('input[name="pp-view"][value="plot"]')}.closest('label').hidden`), 'a booklet offers no plot: the menu item says why and the Plot view is gone');
  check((await textOf('[data-part="export-plot"]')) === 'Plotter SVGNot for booklets', 'the disabled item says why in two words');
  check(await js<boolean>(`${q('input[name="pp-view"][value="sheet"]')}.checked && !/Preparing the plot/.test(${q('.pp-stage')}.textContent) && !${q('[data-part="print"]')}.disabled`), 'choosing a booklet from the Plot view switches to the sheet, shows it, and leaves Print on');

  // The long edition: a mini does not fit; pages plot, and filled letters pass the segment limit and are refused.
  await openPrint(long);
  check((await state()) === 'blocked', 'the long edition does not fit a mini');
  await shoot('does-not-fit-1280');
  await option('input[name="pp-format"][value="reading"]');
  await settled('the long edition as pages');
  check((await state()) === 'ready', `the long edition is ready as pages: ${await summary()}`);
  await pointerClick('input[name="pp-view"][value="plot"]');
  await tab.until(`/most one plot can hold/.test(${q('[data-part="problems"]')}.textContent) || !!${q('svg[data-plot]')}`, 'the long plot', 60_000);
  const refusal = await textOf('[data-part="problems"]');
  check(/^The plot needs more than [\d,]+ (line segments|separate lines), the most one plot can hold\. This issue is too long to plot as one job\.$/.test(refusal), `seven full pages of outlined letters pass the spec's segment limit and are refused with what to change: ${refusal}`);
  check((await textOf('[data-part="stage"]')) === 'No plot' && (await state()) === 'ready', 'the stage says there is no plot, and printing is still ready');
  await shoot('plot-refused-1280');

  check(tab.problems.length === 0, `no console errors, exceptions or CSP violations (${tab.problems.join(' | ')})`);
  console.log(`\n${checks} checks passed`);
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
  if (tab.problems.length) console.error(`browser problems:\n${tab.problems.join('\n')}`);
  await shoot('plot-failure').catch(() => {});
} finally {
  tab.close();
  rmSync(downloads, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
