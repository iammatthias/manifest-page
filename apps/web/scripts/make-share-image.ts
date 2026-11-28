// Draws the share image, public/og.png (1200 by 630), that a link preview shows for every page: the brand's
// own lockup (createLockup from @manifest/brand, the mark and the wordmark) under the brand's tokens.css and
// chrome.css on the light ground, enlarged with zoom. Nothing is redrawn here.
//   CHROME_PATH=<chromium or chrome-headless-shell> bun apps/web/scripts/make-share-image.ts
// The PNG is committed; run this again when the mark, the wordmark or the tokens change.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WIDTH = 1200;
const HEIGHT = 630;
// The header lockup (a 24 px mark, 20 px wordmark) at 5.5 times: the wordmark about 940 px wide.
const ZOOM = 5.5;

const chrome = process.env['CHROME_PATH'];
if (!chrome) throw new Error('Set CHROME_PATH to a Chromium or chrome-headless-shell binary');

const brand = join(import.meta.dir, '../../../packages/brand/src');
const work = mkdtempSync(join(tmpdir(), 'manifest-share-'));
const entry = join(work, 'entry.ts');
writeFileSync(entry, `import { createLockup } from ${JSON.stringify(join(brand, 'lockup.ts'))};\ndocument.body.append(createLockup(document));\n`);
const built = await Bun.build({ entrypoints: [entry], target: 'browser', format: 'iife', minify: true });
if (!built.success) throw new AggregateError(built.logs, 'build failed');
const script = await built.outputs[0]!.text();
const css = ['tokens.css', 'chrome.css'].map((name) => readFileSync(join(brand, name), 'utf8')).join('\n').replace(/@import [^;]+;/g, '');

const page = join(work, 'og.html');
const png = join(work, 'og.png');
writeFileSync(
  page,
  `<!doctype html><html lang="en" data-theme="light"><meta charset="utf-8"><style>${css}
html,body{margin:0}
body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;display:grid;place-items:center;background:var(--mp-ground)}
.mp-lockup{zoom:${ZOOM}}</style><body><script>${script}</script>`,
);
const run = Bun.spawn([chrome, '--headless', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${join(work, 'profile')}`, `--window-size=${WIDTH},${HEIGHT}`, '--force-device-scale-factor=1', `--screenshot=${png}`, `file://${page}`], { stdout: 'ignore', stderr: 'ignore' });
await run.exited;
const bytes = readFileSync(png);
const size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
if (size.width !== WIDTH || size.height !== HEIGHT) throw new Error(`og.png is ${size.width} by ${size.height}`);
const out = join(import.meta.dir, '../public/og.png');
writeFileSync(out, bytes);
rmSync(work, { recursive: true, force: true });
console.log(`wrote ${out}: ${size.width} by ${size.height}, ${bytes.length} bytes`);
