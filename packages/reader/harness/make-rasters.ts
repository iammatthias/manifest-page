// Encodes the raster fixtures with Chromium's own canvas codecs, the same path the Studio uses,
// so the structural checks are pinned against real encoder output. Run: bun harness/make-rasters.ts
import { join } from 'node:path';
import { launch } from './cdp';

const browser = await launch(9335);
const encoded = await browser.evaluate<Record<string, string>>(`(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 96; canvas.height = 60;
  const g = canvas.getContext('2d');
  g.fillStyle = '#F4F0E6'; g.fillRect(0, 0, 96, 60);
  g.fillStyle = '#D4A012'; g.beginPath(); g.arc(48, 26, 10, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#3A6B4A'; g.beginPath(); g.moveTo(0, 60);
  for (let x = 0; x <= 96; x += 4) g.lineTo(x, 42 - Math.sin(x / 14) * 6 - Math.sin(x / 7) * 2);
  g.lineTo(96, 60); g.fill();
  const out = {};
  for (const [name, type] of [['png', 'image/png'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp']]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.8));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    out[name] = btoa(String.fromCharCode(...bytes));
  }
  const clear = document.createElement('canvas');
  clear.width = 96; clear.height = 60;
  const c = clear.getContext('2d');
  c.fillStyle = 'rgba(58, 107, 74, 0.6)'; c.beginPath(); c.arc(48, 30, 24, 0, Math.PI * 2); c.fill();
  for (const [name, source, quality] of [['alpha.webp', clear, 0.8], ['lossless.webp', canvas, 1]]) {
    const blob = await new Promise((resolve) => source.toBlob(resolve, 'image/webp', quality));
    out[name] = btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
  }
  return out;
})()`);
browser.close();
for (const [name, base64] of Object.entries(encoded)) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  await Bun.write(join(import.meta.dir, '../test/fixtures', name.includes('.') ? `hills-${name}` : `hills.${name}`), bytes);
  console.log(name, bytes.length);
}
