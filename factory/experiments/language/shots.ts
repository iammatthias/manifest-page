/**
 * Screenshots of the language study, with checks. For each language and scheme: the whole page at 320,
 * 390, 768 and 1280 (no sideways scroll, no console error or CSP violation), each screen at 390 for
 * looking (and a row of them, montage-<lang>-<scheme>.png), a touch press that marks a button, and the
 * page's own count of what each language draws.
 * Run: CHROME_PATH=... CDP_PORT_OFFSET=... bun factory/experiments/language/shots.ts
 *      (LANGUAGE_URL, default the local study server; SHOTS=frames to skip the whole pages)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from '../../../tests/e2e/cdp';

const URL = process.env['LANGUAGE_URL'] ?? 'http://127.0.0.1:8871/language';
const out = join(import.meta.dir, 'shots');
mkdirSync(out, { recursive: true });
const LANGS = (process.env['LANGS'] ?? 'now,1,2,3').split(',');
const SCHEMES = (process.env['SCHEMES'] ?? 'light,dark').split(',') as Array<'light' | 'dark'>;
const WIDTHS = process.env['SHOTS'] === 'frames' ? [] : [320, 390, 768, 1280];

const tab = await launch(9790);
await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
const failures: string[] = [];
const counts: string[] = [];
try {
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const lang of LANGS) {
      const address = `${URL}?lang=${lang}&scheme=${scheme}`;
      for (const width of WIDTHS) {
        await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
        await tab.send('Page.navigate', { url: address });
        await tab.until(`document.fonts.status === 'loaded' && document.querySelector('.lang:not([hidden]) [data-counts][data-ready]')`, 'the study', 15_000);
        await Bun.sleep(200);
        const over = await tab.evaluate<number>('document.documentElement.scrollWidth - innerWidth');
        if (over > 0) failures.push(`${lang} ${scheme} ${width}: the page is ${over}px wider than the window`);
        // A part that runs past its screen's right edge (the screen clips it, so the page cannot show it).
        // The preset row and the tool pill scroll sideways on a narrow screen, as the product's do.
        const spill = await tab.evaluate<string>(`[...document.querySelectorAll('.lang:not([hidden]) .screen')].flatMap((s) => { const r = s.getBoundingClientRect(); return [...s.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > r.right + 1 && !e.closest('.presets, .mp-pill') && getComputedStyle(e).visibility !== 'hidden'; }).slice(0, 2).map((e) => s.closest('.frame').dataset.screen + ':' + (e.className.baseVal ?? e.className)); }).join(', ')`);
        if (spill) failures.push(`${lang} ${scheme} ${width}: past a screen's edge: ${spill}`);
        const height = await tab.evaluate<number>('document.documentElement.scrollHeight');
        const { data } = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
        await Bun.write(join(out, `page-${lang}-${scheme}-${width}.png`), Buffer.from(data, 'base64'));
      }
      // Each screen at a phone's width, twice the pixels, for looking.
      await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
      await tab.send('Page.navigate', { url: address });
      await tab.until(`document.fonts.status === 'loaded' && document.querySelector('.lang:not([hidden]) [data-counts][data-ready]')`, 'the study', 15_000);
      await Bun.sleep(250);
      counts.push(`${lang} ${scheme}: ${await tab.evaluate<string>(`document.querySelector('.lang:not([hidden]) [data-counts]').textContent`)}`);
      counts.push(`  with depth: ${await tab.evaluate<string>(`document.querySelector('.lang:not([hidden]) [data-counts]').dataset.kinds`)}`);
      const frames = await tab.evaluate<Array<{ key: string; x: number; y: number; width: number; height: number }>>(`[...document.querySelectorAll('.lang:not([hidden]) .frame')].map((f) => { const s = f.querySelector('.screen').getBoundingClientRect(); return { key: f.dataset.screen, x: s.x + scrollX, y: s.y + scrollY, width: s.width, height: s.height }; })`);
      for (const f of frames) {
        const { data } = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: f.x, y: f.y, width: f.width, height: f.height, scale: 1 } });
        await Bun.write(join(out, `screen-${lang}-${scheme}-${f.key}.png`), Buffer.from(data, 'base64'));
      }
      // A touch press marks the button under the finger (press.ts), and lifting clears it.
      const press = await tab.evaluate<{ x: number; y: number }>(`(() => { const b = document.querySelector('.lang:not([hidden]) [data-screen="home"] .mp-button-primary'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await tab.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: press.x, y: press.y }] });
      await Bun.sleep(150);
      const held = await tab.evaluate<string>(`(() => { const b = document.querySelector('.lang:not([hidden]) [data-screen="home"] .mp-button-primary'); return b.hasAttribute('data-pressed') + ' ' + getComputedStyle(b).getPropertyValue('--mp-depth'); })()`);
      await tab.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      if (!held.startsWith('true')) failures.push(`${lang} ${scheme}: a touch did not press the primary button (${held})`);
    }
  }
  if (tab.problems.length) failures.push(...tab.problems);
} finally {
  tab.close();
}
console.log(counts.join('\n'));
console.log(failures.length ? `FAIL\n${failures.join('\n')}` : 'chromium: all passed');
if (failures.length) process.exitCode = 1;
