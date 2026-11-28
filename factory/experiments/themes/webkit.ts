/**
 * The layouts in Playwright's WebKit build (macOS WebKit, not an iPhone): the same judgement as
 * shots.ts grid, on a smaller set of windows, and a screenshot of every layout at 390, 844×390, 1024 and 1600.
 * Container queries in em, multi-column text with a spanning heading, baseline alignment in a grid
 * and ::first-letter are where engines differ.
 * Run: bun factory/experiments/themes/webkit.ts   (needs `bunx playwright@1.56.1 install webkit` once)
 * SHOTS_PAGE and SHOTS_OUT override the page and the output folder.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { webkit } from 'playwright';
import catalog from './catalog.json';
import { MEASURE, judge, type Measured } from './grid.ts';

const url = 'file://' + (process.env['SHOTS_PAGE'] ?? join(import.meta.dir, 'page.html'));
const OUT = process.env['SHOTS_OUT'] ?? join(import.meta.dir, 'shots');
mkdirSync(OUT, { recursive: true });
const layouts = Object.keys(catalog.layouts);
const WINDOWS = [[390, 844, ['full']], [768, 1024, ['full']], [844, 390, ['full']], [1024, 768, ['fit']], [1280, 800, ['fit', 'full']], [1600, 900, ['fit', 'full']]] as const;
const ENTRIES = [['short', 0], ['medium', 1], ['long', 3]] as const;

let failed = 0;
let sheets = 0;
const browser = await webkit.launch();
try {
  const page = await browser.newPage();
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
  for (const [width, height, states] of WINDOWS) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await page.waitForFunction(`typeof tonesReady !== 'undefined' && tonesReady && document.fonts.status === 'loaded'`);
    await page.evaluate(`drawCanvases = false; true`);
    for (const sheet of states) for (const layout of layouts) for (const [length, images] of ENTRIES) for (const type of ['serif', 'sans', 'mono']) for (const heading of ['usual', 'long']) {
      await page.evaluate(`state.sheet = '${sheet}'; state.length = '${length}'; state.images = ${images}; state.heading = '${heading}'; state.mix.type = '${type}'; state.mix.title = 'standard'; state.mix.layout = '${layout}'; render(); true`);
      const fails = judge(layout, (await page.evaluate(MEASURE)) as Measured, length === 'short');
      sheets++;
      if (fails.length) { failed++; console.log('FAIL', layout, `${width}x${height}`, sheet, `${length}/${images}`, type, heading, fails.join('; ')); }
    }
    if (width === 390 || width === 844 || width === 1024 || width === 1600) {
      await page.evaluate(`drawCanvases = true; true`);
      for (const layout of layouts) {
        await page.evaluate(`state.sheet = 'fit'; state.length = 'medium'; state.images = ${width === 844 ? 3 : 1}; state.heading = 'usual'; state.mix.type = '${width === 1024 ? 'mono' : 'serif'}'; state.mix.layout = '${layout}'; render(); true`);
        await page.waitForTimeout(300);
        await page.evaluate(`render(); true`);
        await page.locator('#mix .pub').screenshot({ path: join(OUT, `webkit-${layout}-${width}.png`) });
      }
    }
    console.log('webkit', width);
  }
  if (problems.length) { failed++; console.log('FAIL console', problems); }
} finally {
  await browser.close();
}
console.log(`webkit: ${sheets} sheets measured, ${failed} failed`);
if (failed) process.exit(1);
