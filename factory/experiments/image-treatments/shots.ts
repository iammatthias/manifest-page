/** Screenshots of page.html in Chromium at phone and desktop widths, light and dark, and an overflow check. */
import { join } from 'node:path';
import { launch } from '../../../tests/e2e/cdp.ts';

const page = 'file://' + join(import.meta.dir, 'page.html');
const OUT = join(import.meta.dir, 'shots');
const tab = await launch(9377);
const cases: [string, number, number, number, string, string][] = [
  ['390-paper', 390, 844, 3, 'light', `state.look='paper'`],
  ['390-night', 390, 844, 3, 'dark', `state.look='night'`],
  ['320-newsprint-weak', 320, 700, 2, 'light', `state.look='newsprint'; state.accent='weak'`],
  ['768-paper-1080', 768, 1024, 2, 'light', `state.look='paper'; state.width=1080`],
  ['1280-night-fit', 1280, 900, 1, 'dark', `state.look='night'; state.size='fit'`],
];
try {
  for (const [name, w, h, dpr, scheme, setup] of cases) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: w < 500 });
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await tab.send('Page.navigate', { url: page });
    await tab.until(`document.querySelectorAll('figure').length > 50`, 'figures', 60000);
    await tab.evaluate(`${setup}; render(); true`);
    await Bun.sleep(1500);
    // Scroll to the tone-map cards of the first sample so canvases paint.
    await tab.evaluate(`document.querySelector('canvas')?.scrollIntoView(); true`);
    await Bun.sleep(3000);
    const over = await tab.evaluate<number>(`document.documentElement.scrollWidth - innerWidth`);
    console.log(name, 'overflow px', over);
    await tab.screenshot(join(OUT, `${name}-top.png`));
    await tab.evaluate(`scrollTo(0, 0); true`);
    await Bun.sleep(800);
    await tab.screenshot(join(OUT, `${name}.png`));
  }
  console.log('problems', tab.problems);
} finally {
  tab.close();
}
