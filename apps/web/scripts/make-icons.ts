// Draws the site's icons from the brand mark (never redrawn here: the arch, the
// hills for BRAND_SEED and the sun come from @manifest/brand) and writes them to public/.
//   CHROME_PATH=<chromium or chrome-headless-shell> bun apps/web/scripts/make-icons.ts
// Committed output: favicon.svg, favicon.ico (16 and 32 px), apple-touch-icon.png (180 on the ground),
// icon-192.png, icon-512.png and icon-maskable-512.png. Run it again only when the mark or the ground
// changes; the files are static assets. The share image, og.png, is make-share-image.ts.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARCH_PATH, BRAND_SEED, hillPath } from '../../../packages/brand/src';

const OUT = join(import.meta.dir, '../public');
const chrome = process.env['CHROME_PATH'];
if (!chrome) throw new Error('Set CHROME_PATH to a Chromium or chrome-headless-shell binary');

// The brand's tokens (packages/brand/src/tokens.css).
const GROUND = '#f5f3f0';
const GROUND_DARK = '#1a1815';
const INK = '#2a2520';
const INK_DARK = '#f5f3f0';
const GOLD = '#d4a012';

const mark = (ink: string, size: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="4 -1 92 92" fill="none"><path d="${ARCH_PATH}" stroke="${ink}" stroke-width="5"/><path d="${hillPath(BRAND_SEED)}" fill="${ink}"/><circle cx="50" cy="46" r="10" fill="${GOLD}"/></svg>`;

// The SVG favicon follows the browser's scheme with a media query. Where a context drops the query (or the
// stylesheet, under a strict policy) the light drawing, with its own colors, still shows.
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 -1 92 92" fill="none"><style>.f{stroke:${INK}}.h{fill:${INK}}@media (prefers-color-scheme:dark){.f{stroke:${INK_DARK}}.h{fill:${INK_DARK}}}</style><path class="f" d="${ARCH_PATH}" stroke-width="5"/><path class="h" d="${hillPath(BRAND_SEED)}"/><circle cx="50" cy="46" r="10" fill="${GOLD}"/></svg>\n`;
writeFileSync(join(OUT, 'favicon.svg'), favicon);

const work = mkdtempSync(join(tmpdir(), 'manifest-icons-'));
async function shot(name: string, html: string, width: number, height: number, transparent = false): Promise<Uint8Array> {
  const page = join(work, `${name}.html`);
  const png = join(work, `${name}.png`);
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${transparent ? 'transparent' : GROUND}}body{width:${width}px;height:${height}px;overflow:hidden}</style>${html}`);
  const run = Bun.spawn([chrome!, '--headless', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${join(work, 'profile-' + name)}`, `--window-size=${width},${height}`, '--force-device-scale-factor=1', ...(transparent ? ['--default-background-color=00000000'] : []), `--screenshot=${png}`, `file://${page}`], { stdout: 'ignore', stderr: 'ignore' });
  await run.exited;
  return new Uint8Array(readFileSync(png));
}

/** The mark centred on the ground, `share` of the tile wide. */
const tile = (size: number, share: number) => `<div style="width:${size}px;height:${size}px;display:grid;place-items:center">${mark(INK, Math.round(size * share))}</div>`;

// The ICO is the fallback for a browser that cannot draw the SVG (older Safari). It sits on the ground, so
// it shows on a light or a dark tab strip alike; the SVG, which follows the scheme, is the one it prefers.
const small = await shot('f16', tile(16, 0.94), 16, 16);
const medium = await shot('f32', tile(32, 0.94), 32, 32);
// An ICO holding two PNG images.
function ico(images: Array<{ size: number; data: Uint8Array }>): Uint8Array {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((image) => image.data)]);
}
writeFileSync(join(OUT, 'favicon.ico'), ico([{ size: 16, data: small }, { size: 32, data: medium }]));
writeFileSync(join(OUT, 'apple-touch-icon.png'), await shot('apple', tile(180, 0.62), 180, 180));
writeFileSync(join(OUT, 'icon-192.png'), await shot('i192', tile(192, 0.62), 192, 192));
writeFileSync(join(OUT, 'icon-512.png'), await shot('i512', tile(512, 0.62), 512, 512));
// Maskable: the mark inside the central 60 percent, so any mask shape keeps it.
writeFileSync(join(OUT, 'icon-maskable-512.png'), await shot('m512', tile(512, 0.5), 512, 512));

void GROUND_DARK;
rmSync(work, { recursive: true, force: true });
console.log('wrote', OUT);
