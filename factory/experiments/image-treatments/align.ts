/** Does a dot screen on the pixel grid compress better? Same cosine spot, pitch on and off the grid. */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ordered, rotatedThreshold } from './dither.ts';
import { measureIndexed } from './encode.ts';

for (const id of ['people.jpg', 'landscape.jpg', 'street.jpg']) {
  const path = join(import.meta.dir, 'samples', id);
  const size = spawnSync('magick', [path, '-resize', '720x', '-format', '%w %h', 'info:']).stdout.toString().split(' ').map(Number);
  const g = spawnSync('magick', [path, '-resize', '720x', '-colorspace', 'Gray', '-depth', '8', 'gray:-'], { maxBuffer: 1 << 26 }).stdout;
  const tone = { w: size[0]!, h: size[1]!, v: Float32Array.from(g, (c) => c / 255) };
  for (const p of [4 * Math.SQRT2 * 0.98, 4 * Math.SQRT2, 4 * Math.SQRT2 * 1.02, 5.0, 6.5]) {
    const s = measureIndexed(ordered(tone, rotatedThreshold(p)));
    console.log(`${id} pitch ${p.toFixed(3)}${Math.abs(p - 4 * Math.SQRT2) < 1e-9 ? ' (on grid)' : ''}: lossless WebP ${s.webpLossless}, PNG ${s.png}, pack raw ${s.packRaw}`);
  }
}
