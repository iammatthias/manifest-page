// The eight layouts in Playwright's WebKit (its macOS build, not an iPhone): the links layouts.ts saved,
// opened in the owner's preview reader at 320×700, 390×844, 768×1024, 1280×800 and 1600×900, with the same grid
// judgement (tests/e2e/layout-grid.ts), no sideways overflow, console error or CSP violation, and a
// screenshot per layout, sample and width in tests/e2e/out/layouts/webkit. Reading needs no passkey.
//
//   bun tests/e2e/webkit-layouts.ts        (after `bun tests/e2e/layouts.ts publish`)
// Needs `bunx playwright@1.56.1 install webkit` once.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { webkit, type Page } from 'playwright';
import { judge, MEASURE, type Measured } from './layout-grid';
import { OUT, productMoved, readLinks, servedCommit, stitched, uncommitted, type Saved } from './layout-run';

const WINDOWS = [[320, 700], [390, 844], [768, 1024], [1280, 800], [1600, 900]] as const;
const commit = servedCommit();
console.log(`preview serves ${commit}; reader files not at that commit in the checkout: ${uncommitted().join(', ') || 'none'}`);
const { links } = readLinks();
const DIR = join(OUT, 'webkit');
mkdirSync(DIR, { recursive: true });

async function openAt(page: Page, link: Saved) {
  await page.goto('about:blank');
  await page.goto(link.url);
  await page.waitForFunction(() => { const s = document.querySelector<HTMLElement>('.mr-reader')?.dataset.readerState; return !!s && s !== 'verifying'; }, null, { timeout: 30_000 });
  const state = await page.evaluate(() => [document.querySelector<HTMLElement>('.mr-reader')!.dataset.readerState, document.querySelector('.mr-status')?.textContent?.trim() ?? '']);
  if (state[0] !== 'verified') throw new Error(`FAIL ${link.layout} ${link.sample}: WebKit's reader says ${state[0]}: ${state[1]}`);
  await page.waitForFunction(`document.fonts.status === 'loaded' && [...document.querySelectorAll('.mp-pub-body canvas.mp-treated')].length === ${link.pictures} && [...document.querySelectorAll('.mp-pub-body canvas.mp-treated')].every((c) => c.width > 0)`, null, { timeout: 20_000 });
  await page.waitForTimeout(600);
  let last = '';
  for (let i = 0; i < 40; i++) {
    const now = await page.evaluate(() => JSON.stringify([...document.querySelectorAll('.mp-pub-body canvas, .mp-pub-title')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.width, r.height]; })));
    if (now === last) break;
    last = now;
    await page.waitForTimeout(250);
  }
}

async function shoot(page: Page, name: string, long: boolean, height: number) {
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  const capture = async (y: number, path: string) => {
    await page.evaluate((top) => scrollTo(0, top), y);
    await page.waitForTimeout(150);
    await page.screenshot({ path });
  };
  if (!long) return stitched(capture, 0, total, height, join(DIR, `${name}.png`));
  await stitched(capture, 0, Math.min(total, 2 * height), height, join(DIR, `${name}-top.png`));
  await stitched(capture, Math.max(0, total - Math.max(height, 900)), total, height, join(DIR, `${name}-end.png`));
}

const browser = await webkit.launch();
const results: Array<{ layout: string; sample: string; width: number; fails: string[] }> = [];
try {
  const context = await browser.newContext();
  await context.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI)));
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', (error) => problems.push(String(error)));
  // A console line such as "Failed to load resource: 404" names no address. These do, without the link's fragment.
  const address = (url: string) => url.split('#')[0]!;
  page.on('response', (response) => { if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${address(response.url())}`); });
  page.on('requestfailed', (request) => problems.push(`request failed: ${address(request.url())} (${request.failure()?.errorText ?? 'no reason given'})`));
  for (const [width, height] of WINDOWS) {
    await page.setViewportSize({ width, height });
    for (const link of links) {
      const name = `${link.layout}-${link.sample}-${width}`;
      const before = problems.length;
      try {
        await openAt(page, link);
      } catch (error) {
        results.push({ layout: link.layout, sample: link.sample, width, fails: [`did not open: ${String(error).split('\n')[0]}`] });
        console.log(`FAIL webkit ${name}: did not open: ${String(error).split('\n')[0]}`);
        continue;
      }
      const m = (await page.evaluate(MEASURE)) as Measured;
      const fails = judge(link.layout, m, link.words < 120);
      if (Math.abs(m.F - 18) > 0.01) fails.push(`body size ${m.F}, declared 18`);
      if ((m.titleAttr === 'long') !== (link.title.length > 60)) fails.push(`data-title is ${m.titleAttr}, the title has ${link.title.length} characters`);
      if (['display', 'book'].includes(m.typeface) && !m.fraunces) fails.push('Fraunces Variable is not loaded: the heading face fell back');
      if (m.scrolls.length) fails.push(`scrolls inside: ${m.scrolls.join(', ')}`);
      if (problems.length > before) fails.push(`console: ${problems.slice(before).join(' | ')}`);
      results.push({ layout: link.layout, sample: link.sample, width, fails });
      console.log(`${fails.length ? 'FAIL' : 'ok  '} webkit ${name} W=${m.W} cpl=${m.cpl ?? '-'} title=${m.titleSize.toFixed(1)}px${fails.length ? `: ${fails.join('; ')}` : ''}`);
      await shoot(page, name, link.sample === 'long', height);
    }
  }
} finally {
  await browser.close();
}
writeFileSync(join(OUT, 'webkit.json'), JSON.stringify({ commit, results }, null, 2));
const failed = results.filter((r) => r.fails.length).length;
const moved = productMoved(commit);
console.log(`webkit: ${results.length} sheets measured, ${failed} failed, against ${commit}${moved ? `; ${moved}: rerun` : ''}`);
if (moved) process.exitCode = 2;
else if (failed) process.exitCode = 1;
