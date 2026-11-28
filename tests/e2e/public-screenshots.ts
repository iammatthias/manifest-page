// Screenshots of the public documents with JavaScript disabled, in Chromium and Ladybird, at the four
// review widths. With scripts off it also checks that each page still shows its heading, its text
// and its navigation. Set BASE_PORT and CHROME_PATH; writes to apps/web/screenshots/public/.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './cdp';

const PORT = process.env['BASE_PORT'] ?? '8787';
const reader = `http://manifest.localhost:${PORT}`;
const OUT = join(import.meta.dir, '../../apps/web/screenshots/public');
const PAGES = [
  ['home', '/'],
  ['docs', '/docs'],
  ['format', '/docs/format'],
  ['not-found', '/not-a-page'],
] as const;
const WIDTHS = [320, 390, 768, 1280];
const height = (width: number) => (width < 600 ? 844 : 900);

mkdirSync(OUT, { recursive: true });
const tab = await launch(9336);
let failures = 0;
try {
  await tab.send('Emulation.setScriptExecutionDisabled', { value: true });
  for (const [name, path] of PAGES) {
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: height(width), deviceScaleFactor: 2, mobile: width < 600 });
      await tab.send('Page.navigate', { url: reader + path });
      await tab.until(`document.readyState === 'complete'`, `${path} to load`);
      await Bun.sleep(300);
      const page = await tab.evaluate<{ h1: string; words: number; links: number }>(`({
        h1: document.querySelector('h1')?.textContent ?? '',
        words: document.body.innerText.split(/\\s+/).length,
        links: document.querySelectorAll('footer nav a').length,
      })`);
      if (!page.h1 || page.words < 30 || page.links < 4) {
        failures++;
        console.log(`FAIL ${path} at ${width}px without JavaScript: ${JSON.stringify(page)}`);
      }
      await tab.screenshot(join(OUT, `${name}-${width}-chromium.png`));
    }
    console.log(`chromium ${path} at ${WIDTHS.join(', ')}`);
  }
} finally {
  tab.close();
}

for (const [name, path] of PAGES) {
  for (const width of WIDTHS) {
    const file = join(OUT, `${name}-${width}-ladybird.png`);
    const run = Bun.spawnSync(
      ['ladybird', '--headless=screenshot', '--temporary-profile', '--window-width', String(width), '--window-height', String(height(width)), '--screenshot-delay', '4', '--screenshot-path', file, reader + path],
      { stdout: 'ignore', stderr: 'pipe', timeout: 60_000 },
    );
    if (run.exitCode !== 0 || !(await Bun.file(file).exists())) {
      failures++;
      console.log(`FAIL ladybird ${path} at ${width}px: ${run.stderr.toString().slice(0, 200)}`);
    }
  }
  console.log(`ladybird ${path} at ${WIDTHS.join(', ')}`);
}

if (failures) process.exit(1);
console.log(`ok   screenshots in ${OUT}`);
