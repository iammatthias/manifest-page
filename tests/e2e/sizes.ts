// Loads each public page at a range of viewport widths and fails when the page is wider than the
// viewport, which shows up as sideways scrolling on a phone.
import { DOCUMENT_PATHS } from '../../apps/web/src/docs/tree';
import { launch } from './cdp';

const PORT = process.env['BASE_PORT'] ?? '8787';
const reader = `http://manifest.localhost:${PORT}`;
const studio = `http://studio.manifest.localhost:${PORT}`;
const DOCUMENTS = [...DOCUMENT_PATHS, '/not-a-page'];
// The 404 page's own status is logged as a failed load. That one entry is expected.
const MISSING = `${reader}/not-a-page`;
const expected = (problem: string) => problem === `${MISSING} network: Failed to load resource: the server responded with a status of 404 (OK) ${MISSING}`;
const PAGES = [...DOCUMENTS.map((path) => reader + path), `${reader}/read`, `${reader}/brand`, `${studio}/`];
const WIDTHS = [320, 360, 390, 430, 600, 768, 1024, 1280];

const tab = await launch(9335);
let failures = 0;
try {
  await tab.send('Page.enable');
  for (const url of PAGES) {
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
      await tab.send('Page.navigate', { url });
      await tab.until(`document.readyState === 'complete'`, `${url} to load`);
      await Bun.sleep(400);
      const { scroll, client, widest } = await tab.evaluate<{ scroll: number; client: number; widest: string }>(`(() => {
        const root = document.documentElement;
        let widest = '';
        let edge = root.clientWidth;
        for (const element of document.querySelectorAll('body *')) {
          const right = element.getBoundingClientRect().right;
          if (right > edge + 0.5) { edge = right; widest = element.tagName.toLowerCase() + '.' + element.className; }
        }
        return { scroll: root.scrollWidth, client: root.clientWidth, widest };
      })()`);
      if (scroll > client) {
        failures++;
        console.log(`FAIL ${url} at ${width}px is ${scroll}px wide (widest: ${widest})`);
      }
    }
    console.log(`checked ${url} at ${WIDTHS.length} widths`);
  }
  const problems = tab.problems.filter((problem) => !expected(problem));
  if (problems.length) {
    failures += problems.length;
    for (const problem of problems) console.log(`FAIL ${problem}`);
  }
} finally {
  tab.close();
}
if (failures) process.exit(1);
console.log('ok   no page is wider than its viewport, and no console errors');
