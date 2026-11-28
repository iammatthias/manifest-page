// The feel study in Playwright's WebKit (macOS WebKit, not an iPhone): no sideways scroll, no errors, a screenshot per width and scheme.
// Run: bun factory/experiments/feel/webkit.ts   (FEEL_URL, default the local study server)
import { join } from 'node:path';
import { webkit } from 'playwright';
const url = process.env['FEEL_URL'] ?? 'http://127.0.0.1:8871/feel';
const browser = await webkit.launch();
let failed = 0;
try {
  for (const scheme of ['light', 'dark'] as const) for (const width of [320, 390, 768, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme, hasTouch: width < 768 });
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
    await page.goto(url);
    await page.waitForFunction(`document.fonts.status === 'loaded'`);
    const over = await page.evaluate(`document.documentElement.scrollWidth - innerWidth`);
    await page.screenshot({ path: join(import.meta.dir, 'shots', `webkit-${scheme}-${width}.png`), fullPage: width === 390 });
    if (over || problems.length) { failed++; console.log('FAIL', scheme, width, over, problems.join('; ')); }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(failed ? `${failed} failed` : 'webkit: all passed');
