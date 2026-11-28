// Two checks on the public documents that the other tests do not make. Every link from one public
// page to a heading of another names a heading that exists. And at phone widths no table is wider
// than its box, which sizes.ts cannot see because a table scrolls inside itself. A code block may
// scroll inside its own box: its lines are not wrapped.
//
//   BASE_PORT=8787 CDP_PORT_OFFSET=... CHROME_PATH=... bun tests/e2e/docs-links.ts
import { DOCUMENT_PATHS } from '../../apps/web/src/docs/tree';
import { launch } from './cdp';

const PORT = process.env['BASE_PORT'] ?? '8787';
const reader = `http://manifest.localhost:${PORT}`;
let failures = 0;
const fail = (line: string) => {
  failures++;
  console.log(`FAIL ${line}`);
};

const pages = new Map<string, string>();
for (const path of DOCUMENT_PATHS) pages.set(path, await (await fetch(reader + path)).text());
const ids = new Map([...pages].map(([path, html]) => [path, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]!))]));

let fragments = 0;
for (const [path, html] of pages) {
  for (const match of html.matchAll(/href="([^"]+)"/g)) {
    const url = new URL(match[1]!.replace(/&amp;/g, '&'), reader + path);
    if (url.origin !== reader || !url.hash) continue;
    const target = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname;
    const known = ids.get(target);
    if (!known) continue; // /read#… and other pages that are not documents
    fragments++;
    if (!known.has(decodeURIComponent(url.hash.slice(1)))) fail(`${path} links to ${target}${url.hash}, which has no such heading`);
  }
}
console.log(`checked ${fragments} links to headings on ${pages.size} pages`);

const tab = await launch(9337);
try {
  for (const path of DOCUMENT_PATHS) {
    for (const width of [320, 390]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
      await tab.send('Page.navigate', { url: reader + path });
      await tab.until(`document.readyState === 'complete'`, `${path} to load`);
      const wide = await tab.evaluate<number>(`[...document.querySelectorAll('.prose table')].filter((table) => table.scrollWidth > table.clientWidth + 1).length`);
      if (wide) fail(`${path} at ${width}px has ${wide} table(s) that scroll sideways`);
    }
  }
  for (const problem of tab.problems) fail(problem);
} finally {
  tab.close();
}
if (failures) process.exit(1);
console.log('ok   every heading link resolves, and no table scrolls sideways on a phone');
