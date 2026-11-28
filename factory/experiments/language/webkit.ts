/**
 * The language study in Playwright's WebKit (macOS WebKit 26, not an iPhone): for each language and scheme,
 * no sideways scroll and no error at 320, 390, 768 and 1280, a screenshot of each screen at 390, and a
 * finger's press: pointerdown from a touch marks the button (press.ts) and its depth runs down to -1
 * through the transition, and pointerup lifts it again.
 * Run: bun factory/experiments/language/webkit.ts   (LANGUAGE_URL, default the local study server)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { webkit } from 'playwright';

const url = process.env['LANGUAGE_URL'] ?? 'http://127.0.0.1:8871/language';
const out = join(import.meta.dir, 'shots');
mkdirSync(out, { recursive: true });
const browser = await webkit.launch();
const failures: string[] = [];
try {
  for (const scheme of ['light', 'dark'] as const) {
    for (const lang of ['now', '1', '2', '3']) {
      for (const width of [320, 390, 768, 1280]) {
        const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme, hasTouch: width < 768, deviceScaleFactor: width === 390 ? 2 : 1 });
        const problems: string[] = [];
        page.on('pageerror', (error) => problems.push(String(error)));
        page.on('console', (message) => {
          if (message.type() === 'error') problems.push(message.text());
        });
        await page.goto(`${url}?lang=${lang}&scheme=${scheme}`);
        await page.waitForFunction(`document.fonts.status === 'loaded' && document.querySelector('.lang:not([hidden]) [data-counts][data-ready]')`);
        const over = await page.evaluate(`document.documentElement.scrollWidth - innerWidth`);
        if (over) failures.push(`${lang} ${scheme} ${width}: ${over}px wider than the window`);
        if (problems.length) failures.push(`${lang} ${scheme} ${width}: ${problems.join('; ')}`);
        if (width === 390) {
          for (const frame of await page.locator('.lang:not([hidden]) .frame').all()) {
            const key = await frame.getAttribute('data-screen');
            await frame.locator('.screen').screenshot({ path: join(out, `webkit-${lang}-${scheme}-${key}.png`) });
          }
          const button = page.locator('.lang:not([hidden]) [data-screen="home"] .mp-button-primary');
          await button.scrollIntoViewIfNeeded();
          await button.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });
          await page.waitForTimeout(60);
          const midway = Number(await button.evaluate((b) => getComputedStyle(b).getPropertyValue('--mp-depth')));
          await page.waitForTimeout(240);
          const pressed = await button.evaluate((b) => [b.hasAttribute('data-pressed'), getComputedStyle(b).getPropertyValue('--mp-depth').trim()] as const);
          await button.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, bubbles: true });
          await page.waitForTimeout(240);
          const lifted = await button.evaluate((b) => [b.hasAttribute('data-pressed'), getComputedStyle(b).getPropertyValue('--mp-depth').trim()] as const);
          const ok = pressed[0] && Number(pressed[1]) === -1 && !lifted[0] && Number(lifted[1]) === 1 && midway > -1 && midway < 1;
          if (!ok) failures.push(`${lang} ${scheme}: press midway ${midway}, held ${pressed.join(' ')}, lifted ${lifted.join(' ')}`);
          else console.log(`${lang} ${scheme}: press runs 1 → ${midway.toFixed(2)} → -1 → 1`);
        }
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}
console.log(failures.length ? `FAIL\n${failures.join('\n')}` : 'webkit: all passed');
if (failures.length) process.exitCode = 1;
