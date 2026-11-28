// The image pipeline in WebKit, whose canvas cannot write WebP and whose decoders are Safari's
// (Playwright's macOS WebKit build, not an iPhone). A phone-sized JPEG, a 48 megapixel JPEG over
// 20 MB, a HEIC and a transparent screenshot must each be accepted and made small enough; nothing
// is refused for its size. Fixtures are made with ImageMagick at run time.
//
//   WEBKIT_PORT=8892 bun tests/e2e/webkit-images.ts
// Needs `bunx playwright@1.56.1 install webkit` once. No passkey is involved.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webkit } from 'playwright';

const PORT = Number(process.env['WEBKIT_PORT'] ?? 8892);
const dir = mkdtempSync(join(tmpdir(), 'webkit-images-'));
const root = new URL('../..', import.meta.url).pathname;

const built = await Bun.build({ entrypoints: [join(root, 'tests/e2e/webkit/page.ts'), join(root, 'packages/adapters-browser/src/media/worker.ts')], outdir: dir, target: 'browser', format: 'esm', naming: '[name].js' });
if (!built.success) throw new Error(built.logs.join('\n'));

const magick = (...args: string[]) => execFileSync('magick', args, { stdio: 'pipe' });
// Noise over a gradient, so JPEG cannot make it small: the worst case for the size search.
const photo = (name: string, w: number, h: number, quality: number) => {
  magick('-size', `${w}x${h}`, 'gradient:#335577-#ddaa66', '(', '-size', `${w}x${h}`, 'xc:', '+noise', 'Random', '-colorspace', 'Gray', ')', '-compose', 'overlay', '-composite', '-quality', String(quality), join(dir, name));
};
photo('phone.jpg', 4032, 3024, 92);
photo('big.jpg', 8064, 6048, 97);
magick(join(dir, 'phone.jpg'), '-quality', '80', join(dir, 'phone.heic'));
magick('-size', '1600x1200', 'xc:none', '-fill', '#223344', '-draw', 'rectangle 100,100 1500,300', '-fill', '#aa3322', '-draw', 'circle 800,800 800,1100', '(', '-size', '1600x1200', 'xc:', '+noise', 'Random', '-alpha', 'set', '-channel', 'A', '-evaluate', 'set', '30%', ')', '-composite', join(dir, 'shot.png'));
// A real photograph from the study (public domain, factory/experiments/image-treatments/samples/sources.json).
magick(join(root, 'factory/experiments/image-treatments/samples/people.jpg'), join(dir, 'people.jpg'));
// An iPhone portrait: stored 3744 × 2807 with EXIF orientation 6, in Display P3, about 18 MB (owner's report, 2026-11-23).
photo('iphone-raw.jpg', 3744, 2807, 98);
magick(join(dir, 'iphone-raw.jpg'), '-profile', '/System/Library/ColorSync/Profiles/Display P3.icc', '-quality', '98', join(dir, 'iphone.jpg'));
{
  // EXIF Orientation 6 ("turn 90° clockwise to view"), written by hand as tests/e2e/pictures.ts does: ImageMagick writes none without an EXIF block.
  const bytes = readFileSync(join(dir, 'iphone.jpg'));
  const exif = Uint8Array.of(0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0);
  writeFileSync(join(dir, 'iphone.jpg'), new Uint8Array([...bytes.subarray(0, 2), ...exif, ...bytes.subarray(2)]));
}
const fixtures = ['iphone.jpg', 'people.jpg', 'phone.jpg', 'big.jpg', 'phone.heic', 'shot.png'];
for (const f of fixtures) console.log(`fixture ${f}: ${statSync(join(dir, f)).size} bytes`);

const types: Record<string, string> = { js: 'text/javascript', jpg: 'image/jpeg', heic: 'image/heic', png: 'image/png', html: 'text/html' };
const server = Bun.serve({
  port: PORT,
  fetch(request) {
    const path = new URL(request.url).pathname.slice(1) || 'index.html';
    if (path === 'index.html') return new Response('<!doctype html><meta charset="utf-8"><script type="module" src="/page.js"></script>', { headers: { 'Content-Type': 'text/html' } });
    try {
      return new Response(readFileSync(join(dir, path)), { headers: { 'Content-Type': types[path.split('.').pop()!] ?? 'application/octet-stream' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  },
});

let failed = false;
const browser = await webkit.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => {
    failed = true;
    console.log(`page error: ${error.message}`);
  });
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => (globalThis as { ready?: boolean }).ready === true);
  const encoders = await page.evaluate(async () => {
    const c = new OffscreenCanvas(8, 8);
    c.getContext('2d')!.fillRect(0, 0, 8, 8);
    return { webp: (await c.convertToBlob({ type: 'image/webp' })).type, worker: typeof OffscreenCanvas, decoder: typeof (globalThis as { ImageDecoder?: unknown }).ImageDecoder };
  });
  console.log(`encoders: ${JSON.stringify(encoders)}`);
  for (const f of fixtures) {
    for (const target of [16_384, 4_096]) {
      const out = await page.evaluate(([url, t]) => (globalThis as unknown as { add(u: string, t: number): Promise<unknown> }).add(url as string, t as number), [`/${f}`, target] as const);
      const done = out as { stage: string; width?: number; height?: number };
      // The iPhone portrait must come out upright: taller than wide.
      const ok = done.stage === 'done' && (f !== 'iphone.jpg' || done.height! > done.width!);
      failed ||= !ok;
      console.log(`${ok ? 'ok  ' : 'FAIL'} add ${f} at ${target}: ${JSON.stringify(out)}`);
    }
    const treated = (await page.evaluate((url) => (globalThis as unknown as { treat(u: string): Promise<unknown> }).treat(url), `/${f}`)) as { stage: string; variants?: { bytes: number }[] };
    failed ||= treated.stage !== 'done';
    console.log(`${treated.stage === 'done' ? 'ok  ' : 'FAIL'} treat ${f}: ${JSON.stringify(treated).slice(0, 600)}`);
  }
} finally {
  await browser.close();
  server.stop(true);
}
console.log(failed ? 'FAIL webkit-images' : 'PASS webkit-images');
process.exit(failed ? 1 : 0);
