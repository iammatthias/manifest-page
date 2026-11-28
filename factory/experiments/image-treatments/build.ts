/**
 * Renders every sample through every treatment at 480, 720 and 1080 px wide, measures the bytes,
 * and writes results.json, results.md, review PNGs under out/, and page.html.
 * Throwaway prototype: `bun factory/experiments/image-treatments/build.ts` (needs magick and cwebp).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serialize } from 'node:v8';
import { search, type Picture } from '../../../packages/adapters-browser/src/media/search.ts';
import {
  atkinson,
  BAYER4,
  BAYER8,
  blueNoise,
  clustered,
  enlarge,
  floydSteinberg,
  ordered,
  rotatedThreshold,
  shrink,
  threshold,
  type Indexed,
  type Tone,
} from './dither.ts';
import { grayPng, indexedPng, measureIndexed, packOf, webpLossy } from './encode.ts';
import { screenToneMap } from './screen.js';
import { writePage } from './page.ts';
import { TONE_MAP_LINES, TONE_MAP_SHOWN, TONE_MAP_WIDTHS, TREATMENTS, WIDTHS } from './catalog.ts';

const HERE = import.meta.dir;
const OUT = join(HERE, 'out');
mkdirSync(OUT, { recursive: true });

type Sample = { id: string; label: string; file: string; license: string; artist: string; source: string };
const SAMPLES: Sample[] = JSON.parse(readFileSync(join(HERE, 'samples/sources.json'), 'utf8'));

/** How a result is stored and drawn. */
export type Stored =
  /** An indexed bitmap the reader colours: index 0 is the darker colour. `scale` > 1 means shown enlarged. */
  | { kind: 'indexed'; levels: 2 | 4; png: Uint8Array; w: number; h: number; scale: number; colours: 'ink' | 'accent' | 'tones' }
  /** A full-colour file shown as is. */
  | { kind: 'colour'; bytes: Uint8Array; mediaType: string; w: number; h: number }
  /** A grayscale file the reader tints from accent (dark) to ground (light). */
  | { kind: 'duotone'; bytes: Uint8Array; w: number; h: number }
  /** A small lightness map the reader screens at display size. */
  | { kind: 'tonemap'; tone: Uint8Array; gw: number; gh: number; lines: number }
  | { kind: 'none'; reason: string };

export type Row = {
  sample: string;
  width: number;
  treatment: string;
  /** Smallest standalone file, and what it is. */
  file: number;
  fileHow: string;
  /** Bytes inside the pack, best form, and how. */
  pack: number;
  packHow: string;
  /** Raw packed bits in the pack, before any transform (indexed only). */
  packRaw?: number;
  png?: number;
  webpLossless?: number;
  stored: string;
  note?: string;
};

function run(cmd: string, args: string[]): Buffer {
  const r = spawnSync(cmd, args, { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

/** Lightness at width w, sRGB-encoded 8-bit, levelled to the 0.5% and 99.5% percentiles. */
function grayAt(path: string, w: number): { w: number; h: number; g: Uint8Array } {
  const size = run('magick', [path, '-resize', `${w}x`, '-format', '%w %h', 'info:']).toString().trim().split(' ').map(Number);
  const raw = run('magick', [path, '-resize', `${w}x`, '-colorspace', 'Gray', '-depth', '8', 'gray:-']);
  const g = new Uint8Array(raw);
  const hist = new Array(256).fill(0);
  for (const v of g) hist[v]++;
  const pick = (q: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) if ((acc += hist[i]) >= q * g.length) return i;
    return 255;
  };
  const lo = pick(0.005);
  const hi = Math.max(lo + 1, pick(0.995));
  for (let i = 0; i < g.length; i++) g[i] = Math.max(0, Math.min(255, Math.round(((g[i]! - lo) / (hi - lo)) * 255)));
  return { w: size[0]!, h: size[1]!, g };
}

/**
 * The tone every treatment dithers: sRGB-encoded lightness, not linear light. Dithering linear light is
 * exact only at 1:1 pixels; viewed scaled (non-integer device pixel ratios, browsers averaging in sRGB)
 * it read far too dark here, so the experiment dithers the encoded value, as most dithering tools do.
 */
const perceptual = (gray: { w: number; h: number; g: Uint8Array }): Tone => ({ w: gray.w, h: gray.h, v: Float32Array.from(gray.g, (c) => c / 255) });

/** Today's optimizer: the real search() over a Picture that encodes with ImageMagick (PNG, JPEG) and cwebp (libwebp). */
async function today(path: string, sourceType: 'image/jpeg' | 'image/png', w: number, targetBytes: number) {
  const dims = run('magick', [path, '-resize', `${w}x`, '-format', '%w %h', 'info:']).toString().trim().split(' ').map(Number);
  const picture: Picture = {
    width: dims[0]!,
    height: dims[1]!,
    hasAlpha: false,
    async encode(width, height, mediaType, quality) {
      const png = run('magick', [path, '-resize', `${width}x${height}!`, '-strip', 'png:-']);
      if (mediaType === 'image/png') return { type: mediaType, bytes: new Uint8Array(png) };
      if (mediaType === 'image/jpeg')
        return { type: mediaType, bytes: new Uint8Array(run('magick', [path, '-resize', `${width}x${height}!`, '-strip', '-quality', String(Math.round(quality * 100)), 'jpg:-'])) };
      return { type: mediaType, bytes: webpLossy(new Uint8Array(png), Math.round(quality * 100)) };
    },
  };
  // Recreate the bytes of the kept attempt (search returns them).
  return search(picture, { targetBytes, preferred: 'image/webp', sourceType });
}

function indexedRow(sample: string, width: number, treatment: string, img: Indexed, scale = 1): { row: Row; png: Uint8Array } {
  const png = indexedPng(img);
  const s = measureIndexed(img, png);
  return {
    png,
    row: {
      sample,
      width,
      treatment,
      file: s.file,
      fileHow: s.fileHow,
      pack: s.packBest,
      packHow: s.packBestHow,
      packRaw: s.packRaw,
      png: s.png,
      webpLossless: s.webpLossless,
      stored: `${img.w}×${img.h}, ${img.levels === 2 ? 1 : 2} bit${scale > 1 ? `, shown ${scale}×` : ''}`,
    },
  };
}

function writeReview(name: string, w: number, h: number, levels: number, px: Uint8Array | Float32Array) {
  // Review image: gray, index or coverage mapped to evenly spaced grays.
  const g = new Uint8Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = px instanceof Float32Array ? Math.round((1 - px[i]!) * 255) : Math.round((px[i]! / (levels - 1)) * 255);
  writeFileSync(join(OUT, `${name}.png`), grayPng(w, h, g));
}

function decodeGray(webp: Uint8Array, w: number, h: number): Uint8Array {
  const tmp = join(OUT, 'decode.webp');
  writeFileSync(tmp, webp);
  const g = new Uint8Array(run('magick', [tmp, '-colorspace', 'Gray', '-depth', '8', 'gray:-']));
  if (g.length !== w * h) throw new Error('decoded size differs');
  return g;
}

const blue = blueNoise();
const rows: Row[] = [];
const stored: Record<string, Stored> = {};
const key = (s: string, w: number, t: string) => `${s}/${w}/${t}`;

for (const sample of SAMPLES) {
  const path = join(HERE, 'samples', sample.file);
  const sourceType = sample.file.endsWith('.png') ? 'image/png' : 'image/jpeg';
  for (const width of WIDTHS) {
    const gray = grayAt(path, width);
    const tone = perceptual(gray);
    const put = (t: string, img: Indexed, colours: 'ink' | 'accent' | 'tones', scale = 1) => {
      const { row, png } = indexedRow(sample.id, width, t, img, scale);
      rows.push(row);
      stored[key(sample.id, width, t)] = { kind: 'indexed', levels: img.levels, png, w: img.w, h: img.h, scale, colours };
      const shown = scale > 1 ? enlarge(img, scale) : img;
      if (width === 720) writeReview(`${sample.id}-${width}-${t}`, shown.w, shown.h, img.levels, shown.px);
    };

    for (const [t, target] of [
      ['today', 16384],
      ['today-4k', 4096],
    ] as const) {
      const out = await today(path, sourceType, width, target);
      if (out.kind === 'optimized') {
        rows.push({
          sample: sample.id,
          width,
          treatment: t,
          file: out.bytes.length,
          fileHow: `${out.mediaType.slice(6).toUpperCase()} q${out.qualityPercent}`,
          pack: out.bytes.length,
          packHow: 'file as is',
          stored: `${out.width}×${out.height}, ${out.attempts.length} encodes`,
        });
        stored[key(sample.id, width, t)] = { kind: 'colour', bytes: out.bytes, mediaType: out.mediaType, w: out.width, h: out.height };
        if (width === 720) writeFileSync(join(OUT, `${sample.id}-${width}-${t}.${out.mediaType.slice(6)}`), out.bytes);
      } else {
        rows.push({ sample: sample.id, width, treatment: t, file: NaN, fileHow: 'refused', pack: NaN, packHow: out.problem, stored: 'refused', note: out.message });
        stored[key(sample.id, width, t)] = { kind: 'none', reason: out.message };
      }
    }

    put('threshold', threshold(tone, 0.4), 'ink');
    put('bayer4', ordered(tone, BAYER4), 'ink');
    put('bayer8', ordered(tone, BAYER8), 'ink');
    put('floyd', floydSteinberg(tone), 'ink');
    put('atkinson', atkinson(tone), 'ink');
    put('blue', ordered(tone, blue), 'ink');
    put('atkinson-2x', atkinson(shrink(tone, 2)), 'ink', 2);
    put('dots-fine', ordered(tone, clustered(3)), 'accent');
    put('dots-medium', ordered(tone, clustered(4)), 'accent');
    put('dots-coarse', ordered(tone, clustered(6)), 'accent');
    put('dots-unaligned', ordered(tone, rotatedThreshold(5.75)), 'accent');
    put('atkinson-4', atkinson(tone, 4), 'tones');
    put('dots-4', ordered(tone, clustered(4), 4), 'tones');

    // Duotone: grayscale lossy WebP; the reader maps gray to accent..ground.
    const grayPngBytes = grayPng(gray.w, gray.h, gray.g);
    const duo = webpLossy(grayPngBytes, 30);
    const duoNotes = [10, 20, 50].map((q) => `q${q} ${webpLossy(grayPngBytes, q).length}`).join(', ');
    rows.push({ sample: sample.id, width, treatment: 'duotone', file: duo.length, fileHow: 'WebP q30, gray', pack: duo.length, packHow: 'file as is', stored: `${gray.w}×${gray.h}`, note: duoNotes });
    stored[key(sample.id, width, 'duotone')] = { kind: 'duotone', bytes: duo, w: gray.w, h: gray.h };
    if (width === 720) writeFileSync(join(OUT, `${sample.id}-${width}-duotone.webp`), duo);
  }

  // Tone maps: independent of the display width. Measured once, rendered at each width.
  for (const gw of TONE_MAP_WIDTHS) {
    const g = grayAt(path, gw);
    const png8 = grayPng(g.w, g.h, g.g);
    const g16 = Uint8Array.from(g.g, (v) => Math.round(v / 17) * 17);
    const png16 = grayPng(g.w, g.h, g16);
    const webp = webpLossy(png8, 60);
    const pack8 = packOf(g.g);
    const pack16 = packOf(g16);
    const useWebp = webp.length < pack16;
    rows.push({
      sample: sample.id,
      width: 0,
      treatment: `tm-${gw}`,
      file: Math.min(png16.length, webp.length),
      fileHow: webp.length < png16.length ? 'WebP q60, gray' : 'PNG, 16 grays',
      pack: Math.min(pack16, webp.length),
      packHow: useWebp ? 'WebP q60 as is' : 'raw 16 grays',
      stored: `${g.w}×${g.h} tone map`,
      note: `PNG 256 grays ${png8.length}, PNG 16 grays ${png16.length}, WebP q60 ${webp.length}, pack 256 grays ${pack8}, pack 16 grays ${pack16}`,
    });
    if (TONE_MAP_SHOWN.includes(gw)) {
      // Draw from exactly what would be stored: the WebP decoded back, or the 16 grays.
      const tone = useWebp ? decodeGray(webp, g.w, g.h) : g16;
      for (const width of WIDTHS) {
        stored[key(sample.id, width, `tm-${gw}`)] = { kind: 'tonemap', tone, gw: g.w, gh: g.h, lines: TONE_MAP_LINES };
        const h = Math.round((g.h / g.w) * width);
        if (width === 720) writeReview(`${sample.id}-${width}-tm-${gw}`, width, h, 2, screenToneMap(tone, g.w, g.h, width, h, TONE_MAP_LINES, 3));
      }
    }
  }
  console.log(`done ${sample.id}`);
}

// The tone map's row repeats at each width so the tables read per width.
for (const sample of SAMPLES) {
  for (const gw of TONE_MAP_SHOWN) {
    const tm = rows.find((r) => r.sample === sample.id && r.width === 0 && r.treatment === `tm-${gw}`)!;
    for (const width of WIDTHS) rows.push({ ...tm, width });
  }
}

writeFileSync(join(HERE, 'results.json'), JSON.stringify({ samples: SAMPLES, treatments: TREATMENTS, rows }, null, 1));
writeTables();
writeFileSync(join(OUT, 'stored.v8'), serialize({ samples: SAMPLES, rows, stored }));
writePage(join(HERE, 'page.html'), SAMPLES, rows, stored);

function writeTables() {
  const fmt = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '–');
  let md = `# Image treatment measurements\n\nGenerated by build.ts. Bytes. "File" is the smallest standalone file; "pack" is the cost inside a link's pack (raw DEFLATE), best form.\n`;
  for (const width of WIDTHS) {
    md += `\n## ${width} px wide\n\n| Treatment | ${SAMPLES.map((s) => s.id).join(' | ')} |\n| --- |${SAMPLES.map(() => ' ---: |').join('')}\n`;
    for (const t of TREATMENTS) {
      const cells = SAMPLES.map((s) => {
        const r = rows.find((x) => x.sample === s.id && x.width === width && x.treatment === t.id);
        return r ? `${fmt(r.file)} / ${fmt(r.pack)}` : '';
      });
      md += `| ${t.label} | ${cells.join(' | ')} |\n`;
    }
  }
  md += `\n## Detail\n\n| Sample | Width | Treatment | Stored | File | How | Pack | How | Raw bits in pack | PNG | Lossless WebP | Note |\n| --- | ---: | --- | --- | ---: | --- | ---: | --- | ---: | ---: | ---: | --- |\n`;
  for (const r of rows)
    md += `| ${r.sample} | ${r.width || 'any'} | ${r.treatment} | ${r.stored} | ${fmt(r.file)} | ${r.fileHow} | ${fmt(r.pack)} | ${r.packHow} | ${r.packRaw === undefined ? '' : fmt(r.packRaw)} | ${r.png === undefined ? '' : fmt(r.png)} | ${r.webpLossless === undefined ? '' : fmt(r.webpLossless)} | ${r.note ?? ''} |\n`;
  writeFileSync(join(HERE, 'results.md'), md);
}
