// Draws the share image, public/og.png (1200 by 630), that a link preview shows for every page: the brand's
// own lockup (createLockup from @manifest/brand, the mark and the wordmark) under the brand's tokens.css and
// chrome.css on the light ground, with the site's own Fraunces file written in, enlarged with zoom. Nothing
// is redrawn here. It fails if Fraunces did not load, since the fallback serif looks plausible.
//   CHROME_PATH=<chromium or chrome-headless-shell> CDP_PORT_OFFSET=<unused offset> bun apps/web/scripts/make-share-image.ts
// The PNG is committed; run this again when the mark, the wordmark or the tokens change.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../../../tests/e2e/cdp';

const WIDTH = 1200;
const HEIGHT = 630;
// The header lockup (a 24 px mark, 20 px wordmark) at 5.5 times: the lockup about 850 px wide.
const ZOOM = 5.5;

const brand = join(import.meta.dir, '../../../packages/brand/src');
const work = mkdtempSync(join(tmpdir(), 'manifest-share-'));
const entry = join(work, 'entry.ts');
writeFileSync(entry, `import { createLockup } from ${JSON.stringify(join(brand, 'lockup.ts'))};\ndocument.body.append(createLockup(document));\n`);
const built = await Bun.build({ entrypoints: [entry], target: 'browser', format: 'iife', minify: true });
if (!built.success) throw new AggregateError(built.logs, 'build failed');
const script = await built.outputs[0]!.text();
const css = ['tokens.css', 'chrome.css'].map((name) => readFileSync(join(brand, name), 'utf8')).join('\n').replace(/@import [^;]+;/g, '');
const fraunces = readFileSync(join(import.meta.dir, '../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2')).toString('base64');

const page = join(work, 'og.html');
writeFileSync(
  page,
  `<!doctype html><html lang="en" data-theme="light"><meta charset="utf-8"><style>@font-face{font-family:'Fraunces Variable';font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${fraunces}) format('woff2-variations')}
${css}
html,body{margin:0}
body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;display:grid;place-items:center;background:var(--mp-ground)}
.mp-lockup{zoom:${ZOOM}}</style><body><script>${script}</script>`,
);
const tab = await launch(9120);
let bytes: Buffer;
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.navigate', { url: `file://${page}` });
  await tab.until(`document.readyState === 'complete' && document.querySelector('.mp-lockup')`, 'the lockup');
  await tab.evaluate(`document.fonts.load('500 20px "Fraunces Variable"').then(() => document.fonts.ready)`);
  const loaded = await tab.evaluate<boolean>(`[...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'Fraunces Variable' && f.status === 'loaded') && getComputedStyle(document.querySelector('.mp-wordmark')).fontFamily.includes('Fraunces')`);
  if (!loaded) throw new Error('Fraunces did not load: the wordmark would be drawn in the fallback serif');
  const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT, scale: 1 } });
  bytes = Buffer.from(data, 'base64');
} finally {
  tab.close();
}
const size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
if (size.width !== WIDTH || size.height !== HEIGHT) throw new Error(`og.png is ${size.width} by ${size.height}`);
const out = join(import.meta.dir, '../public/og.png');
writeFileSync(out, bytes);
rmSync(work, { recursive: true, force: true });
console.log(`wrote ${out}: ${size.width} by ${size.height}, ${bytes.length} bytes`);
