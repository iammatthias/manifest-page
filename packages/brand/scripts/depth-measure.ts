// Measures what scripts/depth.ts computes, in a real browser: the pixel beside a button's edge on a
// running Studio gate, against the ground, at 1x and 2x in both schemes. Chromium over CDP.
//   CHROME_PATH=... CDP_PORT_OFFSET=... STUDIO_URL=http://studio.manifest.localhost:4321 bun scripts/depth-measure.ts
import { inflateSync } from 'node:zlib';
import { launch } from '../../../tests/e2e/cdp';

const STUDIO = process.env['STUDIO_URL'] ?? 'http://studio.manifest.localhost:8787';
type Rgb = [number, number, number];

/** Decodes an 8-bit RGB or RGBA PNG without interlacing, which is what a screenshot is. */
function decode(png: Buffer): { width: number; height: number; at: (x: number, y: number) => Rgb } {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = png[25] === 6 ? 4 : 3;
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    if (png.toString('latin1', offset + 4, offset + 8) === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i]!;
      const a = i >= channels ? out[y * stride + i - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + i]! : 0;
      const c = i >= channels && y > 0 ? out[(y - 1) * stride + i - channels]! : 0;
      const paeth = () => { const p = a + b - c; const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]; return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
      out[y * stride + i] = (value + [0, a, b, (a + b) >> 1, paeth()][filter]!) & 255;
    }
  }
  return { width, height, at: (x, y) => [out[y * stride + x * channels]!, out[y * stride + x * channels + 1]!, out[y * stride + x * channels + 2]!] };
}

const luminance = (rgb: Rgb) => { const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as Rgb; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: Rgb, b: Rgb) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05); };

const tab = await launch(9703);
try {
  console.log('| Button | Scheme | Density | Lit half, measured | Shaded half, measured |\n| --- | --- | --- | --- | --- |');
  for (const scale of [1, 2]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: scale, mobile: false });
    await tab.send('Page.navigate', { url: `${STUDIO}/` });
    await tab.until(`document.querySelector('[data-part="gate"] [data-part="create"]')`, 'the gate', 20_000);
    for (const scheme of ['light', 'dark']) {
      await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 700 });
      await Bun.sleep(500);
      for (const [name, part] of [['primary', 'create'], ['secondary', 'use-existing']] as const) {
        const box = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('[data-part="gate"] [data-part="${part}"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
        const pad = 12;
        const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad, scale: 1 } });
        const image = decode(Buffer.from(data, 'base64'));
        const ground = image.at(1, 1);
        const column = Math.round(image.width / 2);
        // The strongest pixel in the column through the button's middle, above its top edge and below its bottom edge.
        const strongest = (from: number, to: number) => Math.max(...Array.from({ length: to - from }, (_, i) => contrast(image.at(column, from + i), ground)));
        const top = Math.round(pad * scale);
        const bottom = Math.round((pad + box.height) * scale);
        console.log(`| ${name} | ${scheme} | ${scale}x | ${strongest(0, top).toFixed(2)} | ${strongest(bottom, image.height).toFixed(2)} |`);
      }
    }
  }

  // A floating control on the two grounds nearest its own colour: the reader's menu on paper in the
  // light scheme and on dusk in the dark one. LINKS is tests/e2e/out/layouts/links.json (layouts.ts publish).
  const saved = process.env['LINKS'] ? ((await Bun.file(process.env['LINKS']).json()) as { links: Array<{ layout: string; sample: string; url: string }> }).links : [];
  for (const [ground, layout, scheme] of [['paper', 'column', 'light'], ['dusk', 'cover', 'dark']] as const) {
    const link = saved.find((entry) => entry.layout === layout && entry.sample === 'short');
    if (!link) continue;
    for (const scale of [1, 2]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: scale, mobile: false });
      await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await tab.send('Page.navigate', { url: 'about:blank' });
      await tab.send('Page.navigate', { url: link.url });
      await tab.until(`document.querySelector('.mr-reader')?.dataset.readerState === 'verified'`, 'the link', 30_000);
      await Bun.sleep(1200);
      const box = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('.mr-actions .mp-corner-button').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
      const pad = 12;
      const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad, scale: 1 } });
      const image = decode(Buffer.from(data, 'base64'));
      const under = image.at(1, 1);
      const column = Math.round(image.width / 2);
      const middle = Math.round(image.height / 2);
      // Above and below the icon, which sits in the middle 18px.
      const strongest = (from: number, to: number) => Math.max(...Array.from({ length: to - from }, (_, i) => contrast(image.at(column, from + i), under)));
      console.log(`| floating on ${ground} | ${scheme} | ${scale}x | ${strongest(0, middle - 12 * scale).toFixed(2)} | ${strongest(middle + 12 * scale, image.height).toFixed(2)} |`);
    }
  }
} finally {
  tab.close();
}
