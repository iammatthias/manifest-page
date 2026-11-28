// Close-up screenshots of the study's parts (the state cards, each direction), for looking: bun factory/experiments/feel/parts.ts
import { join } from 'node:path';
import { launch } from '../../../tests/e2e/cdp';
const URL = process.env['FEEL_URL'] ?? 'http://127.0.0.1:8871/feel';
const out = join(import.meta.dir, 'shots');
const tab = await launch(9772);
try {
  for (const scheme of ['light', 'dark'] as const) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of [390, 1280]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: width < 768 });
      await tab.send('Page.navigate', { url: URL });
      await tab.until(`document.fonts.status === 'loaded' && document.querySelector('.dirs .screen')`, 'the study', 15_000);
      await Bun.sleep(300);
      const parts = await tab.evaluate<Array<{ name: string; x: number; y: number; width: number; height: number }>>(`[['top', '.wrap > .top'], ['cards', '.cards'], ...[...document.querySelectorAll('.dir')].map((d) => ['dir-' + d.dataset.look, '.dir[data-look=' + d.dataset.look + ']'])].map(([name, sel]) => { const r = document.querySelector(sel).getBoundingClientRect(); return { name, x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; })`);
      for (const p of parts) {
        const { data } = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: p.x, y: p.y, width: p.width, height: p.height, scale: 1 } });
        await Bun.write(join(out, `part-${p.name}-${scheme}-${width}.png`), Buffer.from(data, 'base64'));
      }
    }
  }
  if (tab.problems.length) console.log(tab.problems.join('\n'));
} finally {
  tab.close();
}
