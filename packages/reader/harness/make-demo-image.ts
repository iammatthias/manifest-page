// Draws the demo edition's illustration with Chromium's canvas WebP encoder, as the Studio would.
// Run: bun harness/make-demo-image.ts
import { join } from 'node:path';
import { launch } from './cdp';

const browser = await launch(9336);
const base64 = await browser.evaluate<string>(`(async () => {
  const w = 720, h = 405, canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#F2E3C2'); sky.addColorStop(1, '#F4F0E6');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.fillStyle = '#D4A012'; g.beginPath(); g.arc(w * 0.62, h * 0.38, 46, 0, Math.PI * 2); g.fill();
  const ridge = (base, amp, f, phase, color) => {
    g.fillStyle = color; g.beginPath(); g.moveTo(0, h);
    for (let x = 0; x <= w; x += 6) g.lineTo(x, base - Math.sin(x * f + phase) * amp - Math.sin(x * f * 2.3 + phase) * amp * 0.35);
    g.lineTo(w, h); g.fill();
  };
  ridge(h * 0.62, 26, 0.009, 0.6, '#7C9A6E');
  ridge(h * 0.74, 22, 0.012, 2.1, '#3A6B4A');
  ridge(h * 0.86, 16, 0.016, 4.0, '#24452F');
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.62));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return btoa(String.fromCharCode(...bytes));
})()`);
browser.close();
const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
await Bun.write(join(import.meta.dir, 'demo-hills.webp'), bytes);
console.log('demo-hills.webp', bytes.length, 'bytes');
