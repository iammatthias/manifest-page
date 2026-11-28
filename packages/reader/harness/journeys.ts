// Real-browser journeys the happy-dom tests cannot cover: emulated prefers-contrast and forced-colors, reader preferences at
// 200% text on narrow screens without page overflow, and the Vite dev page itself.
// Run: bun harness/journeys.ts [screenshotDir]   (builds and serves the harness itself)
import { join } from 'node:path';
import { launch } from './cdp';

const here = import.meta.dir;
const cwd = join(here, '..');
const out = process.argv[2] ?? join(here, '../screenshots');
const config = join(here, 'vite.config.ts');
if (Bun.spawnSync(['bunx', 'vite', 'build', '--config', config], { cwd, stdout: 'ignore' }).exitCode !== 0) throw new Error('build failed');
const servers = [
  Bun.spawn(['bunx', 'vite', 'preview', '--config', config], { cwd, stdout: 'ignore', stderr: 'ignore' }),
  Bun.spawn(['bunx', 'vite', '--config', config], { cwd, stdout: 'ignore', stderr: 'ignore' }),
];
await Bun.sleep(2500);

const browser = await launch(9339);
await browser.send('Page.enable');
let failed = false;
const check = (name: string, ok: boolean, detail = '') => {
  failed ||= !ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

async function load(url: string, width = 1280, height = 900, media: Array<{ name: string; value: string }> = []) {
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  await browser.send('Emulation.setEmulatedMedia', { features: media });
  await browser.send('Page.navigate', { url });
  for (let i = 0; i < 100; i++) {
    const state = await browser.evaluate<string>(`document.documentElement.dataset.readerState ?? ''`).catch(() => '');
    if (['verified', 'rejected', 'content-rejected', 'empty'].includes(state)) return state;
    await Bun.sleep(50);
  }
  return 'timeout';
}

// 1. The built preview page.
check('preview reaches verified', (await load('http://localhost:5181/')) === 'verified');

// 2. The dev server page.
check('vite dev page reaches verified', (await load('http://localhost:5180/')) === 'verified');
check('vite dev demo reaches verified', (await load('http://localhost:5180/?fixture=demo')) === 'verified');

// 3. Contrast and forced colours win over branding.
const sheetColors = `(() => {
  const sheet = getComputedStyle(document.querySelector('.mr-sheet'));
  const link = getComputedStyle(document.querySelector('.mr-body a'));
  return { fg: sheet.color, muted: sheet.getPropertyValue('--pub-muted').trim(), fgToken: sheet.getPropertyValue('--pub-fg').trim(), link: link.color };
})()`;
await load('http://localhost:5181/?fixture=demo', 1280, 900, [{ name: 'prefers-contrast', value: 'more' }]);
const more = await browser.evaluate<{ fg: string; muted: string; fgToken: string; link: string }>(sheetColors);
check('prefers-contrast: more makes muted text and links the foreground', more.muted === more.fgToken && more.link === more.fg, JSON.stringify(more));
await load('http://localhost:5181/?fixture=demo', 1280, 900, [{ name: 'forced-colors', value: 'active' }]);
const forced = await browser.evaluate<{ fg: string; muted: string; fgToken: string; link: string }>(sheetColors);
check('forced-colors replaces the palette with system colours', forced.fgToken === 'CanvasText' && forced.muted === 'CanvasText', JSON.stringify(forced));
await load('http://localhost:5181/?fixture=demo');
const normal = await browser.evaluate<{ fg: string; link: string }>(sheetColors);
check('without preferences the readable accent colours links', normal.link !== normal.fg, JSON.stringify(normal));

// 4. Reader preferences at 200% on narrow screens: no general page overflow.
for (const width of [390, 320]) {
  await load('http://localhost:5181/?fixture=demo', width, 800, [{ name: 'prefers-color-scheme', value: 'light' }]);
  await browser.evaluate(`(() => {
    const set = (selector, value) => { const input = document.querySelector(selector); input.value = value; input.checked = true; input.dispatchEvent(new Event(value === undefined ? 'change' : 'input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); };
    set('#mr-text-size', '200');
    set('input[name="mr-color-mode"][value="dark"]');
    const contrast = document.querySelector('.mr-prefs input[type="checkbox"]'); contrast.checked = true; contrast.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await Bun.sleep(300);
  const overflow = await browser.evaluate<{ scroll: number; client: number }>(`({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })`);
  const applied = await browser.evaluate<string>(`[document.querySelector('.mr-reader').style.getPropertyValue('--mr-scale'), document.querySelector('.mr-sheet').dataset.palette, document.querySelector('.mr-sheet').dataset.accent].join(' ')`);
  check(`preferences applied at ${width}px`, applied === '2 night decorative', applied);
  check(`no page overflow at ${width}px and 200%`, overflow.scroll <= overflow.client, JSON.stringify(overflow));
  const { data } = await browser.send('Page.captureScreenshot', { format: 'png' });
  await Bun.write(join(out, `preferences-${width}-200pct-dark-contrast.png`), Buffer.from(data, 'base64'));
}

browser.close();
for (const server of servers) server.kill();
process.exit(failed ? 1 : 0);
