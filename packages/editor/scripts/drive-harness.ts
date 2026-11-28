// Drives the built harness in headless Chromium under the production CSP.
// Takes the screenshot set and fails on any console error, exception or CSP violation.
//
//   bun run build:harness && bun run preview:harness &   (serves with the CSP header)
//   bun scripts/drive-harness.ts [outDir]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, openHarness, simulateKeyboard, waitFor } from './cdp';

const BASE = process.env['HARNESS_URL'] ?? 'http://localhost:5198/';
const OUT = process.argv[2] ?? join(process.env['TMPDIR'] ?? '/tmp', 'editor-shots');
mkdirSync(OUT, { recursive: true });

const headers = await fetch(BASE).then((response) => response.headers.get('content-security-policy'));
if (!headers?.includes("style-src 'self'")) throw new Error(`harness is not served with the CSP header: ${headers}`);
console.log(`CSP header: ${headers}`);

const page = await launch();

const open = (query: string, width: number, height: number, scheme: 'light' | 'dark') => openHarness(page, BASE, query, width, height, scheme);
const until = (condition: string) => waitFor(page, condition);
const click = (selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
/** Picks a mode through whichever control the layout shows: the segmented pill or the phone mode menu. */
const mode = (name: 'write' | 'source' | 'preview') => page.evaluate(`document.querySelector('[data-mode=${name}]').click()`);

async function shot(name: string) {
  await Bun.sleep(250);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  console.log(`shot ${name}`);
}

const SIZES = [[390, 844], [320, 700], [768, 1024], [1280, 900]] as const;
for (const [width, height] of SIZES) {
  for (const scheme of ['light', 'dark'] as const) {
    const tag = `${width}x${height}-${scheme}`;
    await open('draft=draft-1', width, height, scheme);
    await shot(`write-${tag}`);
    await mode('source');
    await until(`!!document.querySelector('#mp-source')`);
    await shot(`source-${tag}`);
    await mode('preview');
    await until(`!!document.querySelector('.preview-body img')`);
    await shot(`preview-${tag}`);
  }
}

// Cross-scheme palettes: light chrome over the night page, dark chrome over the paper page.
for (const [width, height] of [[390, 844], [1280, 900]] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    await open('draft=draft-1&palette=night&typeface=sans&layout=folio', width, height, scheme);
    await shot(`write-night-folio-${width}x${height}-${scheme}`);
    await mode('preview');
    await until(`!!document.querySelector('.preview-body img')`);
    await shot(`preview-night-folio-${width}x${height}-${scheme}`);
  }
}
await open('draft=draft-1&palette=newsprint', 390, 844, 'dark');
await shot('write-newsprint-390x844-dark');

// The page scrolled under the floating controls, and the last line above the bottom pill.
await open('draft=draft-1', 390, 844, 'light');
await page.evaluate(`scrollTo(0, 400)`);
await shot('write-390x844-light-scrolled');
await page.evaluate(`scrollTo(0, document.scrollingElement.scrollHeight)`);
await shot('write-390x844-light-end');

// The on-screen keyboard, simulated by a shorter visual viewport over an unchanged layout viewport.
await open('draft=draft-1', 390, 844, 'light');
await page.evaluate(`document.querySelector('.ProseMirror').focus()`);
await simulateKeyboard(page, 336);
await shot('write-390x844-light-keyboard');

// A notched iPhone: the row and the pill stay inside the safe area while the page runs under it.
await open('draft=draft-1', 390, 844, 'light');
await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
await shot('write-390x844-light-safe-area');
await page.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });

for (const [width, height] of [[320, 700], [1280, 900]] as const) {
  await open('draft=draft-2', width, height, 'light');
  await shot(`conversion-${width}x${height}-light`);
  await open('draft=draft-1', width, height, 'light');
  await page.evaluate(`harness.drafts.touch('draft-1', 'Written in another tab.\\n')`);
  await page.evaluate(`document.querySelector('.ProseMirror').focus()`);
  await page.send('Input.insertText', { text: 'Mine ' });
  await until(`!!document.querySelector('#mp-conflict-title')`);
  await shot(`conflict-${width}x${height}-light`);
  await open('draft=draft-1&fail=1', width, height, 'light');
  await page.evaluate(`document.querySelector('.ProseMirror').focus()`);
  await page.send('Input.insertText', { text: 'Most ' });
  await until(`document.querySelector('#mp-save-status').textContent.includes('Not saved')`);
  await shot(`failed-${width}x${height}-light`);
  await open('draft=draft-1', width, height, 'light');
  await page.evaluate(`document.querySelector('[data-action=grid]').click()`);
  await until(`!!document.querySelector('.grid .card')`);
  await shot(`grid-${width}x${height}-light`);
}

await open('draft=draft-1', 390, 844, 'light');
await page.evaluate(`document.querySelector('[data-action=more]')?.click()`);
await Bun.sleep(100);
await shot('more-menu-390x844-light');
await open('draft=draft-1', 390, 844, 'light');
await page.evaluate(`document.querySelector('.mode-button')?.click()`);
await Bun.sleep(100);
await shot('mode-menu-390x844-light');

for (const [width, height] of [[390, 844], [1280, 900]] as const) {
  await open('draft=draft-1', width, height, 'light');
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }, { name: 'prefers-color-scheme', value: 'dark' }] });
  await shot(`write-forced-colors-${width}x${height}`);
}

page.close();
if (page.problems.length) {
  console.error(`\n${page.problems.length} problem(s):\n${page.problems.join('\n')}`);
  process.exit(1);
}
console.log(`\nNo console errors, exceptions or CSP violations. Screenshots in ${OUT}`);
process.exit(0);
