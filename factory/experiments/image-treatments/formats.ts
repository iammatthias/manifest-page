/**
 * AVIF against WebP against JPEG at the Photo treatment's byte budgets, and the small tone maps in
 * each container (owner, 2026-11-23: "what about avif or some other modern format"). Throwaway
 * experiment code; ImageMagick 7 with libheif (AVIF via aom) and libwebp, at their defaults.
 *
 * For each sample, budget and codec: at each longest edge, the highest quality that fits the
 * budget; then the edge whose result, scaled back to 720 px wide, has the best SSIM against the
 * source at 720 px. That is what the size search would find with each codec.
 *
 *   bun factory/experiments/image-treatments/formats.ts > factory/experiments/image-treatments/formats.md
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'formats-'));
const magick = (...args: string[]) => execFileSync('magick', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const SAMPLES = ['people.jpg', 'landscape.jpg', 'street.jpg', 'illustration.png'];
const BUDGETS = [2048, 4096, 8192, 16384];
const CODECS = ['jpg', 'webp', 'avif'] as const;
const EDGES = [128, 192, 256, 320, 400, 512, 640, 800];

function ssim(candidate: string, reference: string): number {
  const scaled = join(dir, 'scaled.png');
  magick(candidate, '-resize', '720x', '-colorspace', 'sRGB', scaled);
  try {
    magick('compare', '-metric', 'SSIM', scaled, reference, 'null:');
  } catch (error) {
    // compare exits 1 when the images differ; the metric is on stderr as "raw (normalized)". This
    // ImageMagick (7.1.2) reports SSIM as a distortion, 1 - SSIM, so SSIM is one minus the normalized value.
    const text = (error as { stderr: Buffer }).stderr.toString();
    return 1 - Number(/\(([0-9.e-]+)\)/.exec(text)![1]);
  }
  return 1;
}

function encode(source: string, codec: string, edge: number, quality: number): { file: string; bytes: number } {
  const file = join(dir, `out.${codec}`);
  magick(source, '-resize', `${edge}x${edge}>`, '-strip', '-quality', String(quality), file);
  return { file, bytes: statSync(file).size };
}

/** The highest quality from 5 to 95 that fits, by bisection, or null. */
function fit(source: string, codec: string, edge: number, budget: number) {
  let lo = 5;
  let hi = 95;
  let best: { file: string; bytes: number; quality: number } | null = null;
  while (lo <= hi) {
    const q = Math.floor((lo + hi) / 2);
    const out = encode(source, codec, edge, q);
    if (out.bytes <= budget) {
      best = { ...out, quality: q };
      magick(out.file, join(dir, `best.${codec}`));
      best.file = join(dir, `best.${codec}`);
      lo = q + 1;
    } else hi = q - 1;
  }
  return best;
}

const rows: string[] = ['| Sample | Budget | JPEG edge, q, SSIM | WebP edge, q, SSIM | AVIF edge, q, SSIM |', '| --- | ---: | --- | --- | --- |'];
for (const sample of SAMPLES) {
  const source = join(here, 'samples', sample);
  const reference = join(dir, `${sample}.ref.png`);
  magick(source, '-resize', '720x', '-colorspace', 'sRGB', reference);
  for (const budget of BUDGETS) {
    const cells: string[] = [];
    for (const codec of CODECS) {
      let best: { edge: number; quality: number; ssim: number; bytes: number } | null = null;
      for (const edge of EDGES) {
        const out = fit(source, codec, edge, budget);
        if (!out) continue;
        const score = ssim(out.file, reference);
        if (!best || score > best.ssim) best = { edge, quality: out.quality, ssim: score, bytes: out.bytes };
        if (codec !== 'avif') magick(out.file, join(dir, `${sample}-${budget}-${codec}-${edge}.png`));
      }
      cells.push(best ? `${best.edge}, q${best.quality}, ${best.ssim.toFixed(3)} (${best.bytes} B)` : 'none fits');
    }
    rows.push(`| ${sample} | ${budget} | ${cells.join(' | ')} |`);
  }
}
console.log('## Photo at matched bytes\n');
console.log(rows.join('\n'));

// Tone maps: the same gray map in each container.
const maps: string[] = ['| Sample | Width | WebP q60 | JPEG q60 | AVIF q60 | PNG 8-bit gray |', '| --- | ---: | ---: | ---: | ---: | ---: |'];
for (const sample of SAMPLES) {
  for (const width of [64, 96, 128, 192]) {
    const gray = join(dir, 'gray.png');
    magick(join(here, 'samples', sample), '-resize', `${width}x`, '-colorspace', 'Gray', '-normalize', gray);
    const size = (codec: string, ...extra: string[]) => {
      const file = join(dir, `map.${codec}`);
      magick(gray, '-strip', ...extra, file);
      return statSync(file).size;
    };
    maps.push(`| ${sample} | ${width} | ${size('webp', '-quality', '60')} | ${size('jpg', '-quality', '60')} | ${size('avif', '-quality', '60')} | ${size('png', '-define', 'png:color-type=0', '-define', 'png:bit-depth=8')} |`);
  }
}
console.log('\n## Tone maps\n');
console.log(maps.join('\n'));
