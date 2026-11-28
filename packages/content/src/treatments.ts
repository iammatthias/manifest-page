/**
 * Image treatments (factory/protocol-v2/DESIGN.md section 25), as pure arithmetic on gray pixels:
 * the encoders Studio runs before an image becomes an AssetRecord, and the drawing the reader, print
 * and the plotter share. No DOM here; each surface turns these numbers into canvas pixels, print
 * pixels or pen strokes.
 *
 * Tone is sRGB-encoded lightness, 0 black to 255 white, levelled to the 0.5% and 99.5% percentiles
 * (the study found linear light far too dark). Ordered dithers and the dot screen use tiled
 * threshold matrices; a matrix whose period is whole pixels compresses 15 to 25% better.
 */
import type { DitherMethod } from '@manifest/protocol';
import { contrastRatio, type Accent } from './branding';

export { contrastRatio };

/** Gray pixels, row-major, one byte each. */
export type Gray = { readonly width: number; readonly height: number; readonly data: Uint8Array };

// ---- Encoding ----

/** Lightness of RGBA pixels, transparency composited over white. */
export function lightnessOf(rgba: ArrayLike<number>, width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) {
    const r = rgba[i * 4]!;
    const g = rgba[i * 4 + 1]!;
    const b = rgba[i * 4 + 2]!;
    const a = rgba[i * 4 + 3]!;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    data[i] = Math.round((luma * a + 255 * (255 - a)) / 255);
  }
  return { width, height, data };
}

/** The tone stretched so the darkest 0.5% is black and the lightest 0.5% white. */
export function levelled(gray: Gray): Gray {
  const histogram = new Uint32Array(256);
  for (const v of gray.data) histogram[v]!++;
  const n = gray.data.length;
  let lo = 0;
  for (let sum = 0; lo < 255 && (sum += histogram[lo]!) <= n * 0.005; lo++);
  let hi = 255;
  for (let sum = 0; hi > 0 && (sum += histogram[hi]!) <= n * 0.005; hi--);
  if (hi <= lo) return { ...gray, data: gray.data.slice() };
  const data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.max(0, Math.min(255, Math.round(((gray.data[i]! - lo) * 255) / (hi - lo))));
  return { width: gray.width, height: gray.height, data };
}

/** Area-average resize, so a large photo's tone survives into a small map. */
export function resizeGray(gray: Gray, width: number, height: number): Gray {
  const sx = gray.width / width;
  const sy = gray.height / height;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = y * sy;
    const y1 = y0 + sy;
    for (let x = 0; x < width; x++) {
      const x0 = x * sx;
      const x1 = x0 + sx;
      let sum = 0;
      let area = 0;
      for (let py = Math.floor(y0); py < Math.min(gray.height, Math.ceil(y1)); py++) {
        const wy = Math.min(y1, py + 1) - Math.max(y0, py);
        for (let px = Math.floor(x0); px < Math.min(gray.width, Math.ceil(x1)); px++) {
          const w = (Math.min(x1, px + 1) - Math.max(x0, px)) * wy;
          sum += gray.data[py * gray.width + px]! * w;
          area += w;
        }
      }
      data[y * width + x] = Math.round(sum / area);
    }
  }
  return { width, height, data };
}

/** A threshold matrix: values in (0, 1), tiled with period `n`. */
type Matrix = { readonly n: number; readonly t: Float32Array };

function bayer(n: number): Matrix {
  let m = [[0]];
  while (m.length < n) {
    const s = m.length;
    const next = Array.from({ length: s * 2 }, () => new Array<number>(s * 2).fill(0));
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const v = m[y]![x]! * 4;
        next[y]![x] = v;
        next[y]![x + s] = v + 2;
        next[y + s]![x] = v + 3;
        next[y + s]![x + s] = v + 1;
      }
    m = next;
  }
  const t = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) t[y * n + x] = (m[y]![x]! + 0.5) / (n * n);
  return { n, t };
}

/** Distance to the nearest dot centre minus distance to the nearest hole centre; dot centres at (i·c, j·c) with i + j even. */
function spot(x: number, y: number, c: number): number {
  const iu = Math.floor(x / c);
  const iv = Math.floor(y / c);
  let dot = Infinity;
  let hole = Infinity;
  for (let j = iv; j <= iv + 1; j++)
    for (let i = iu; i <= iu + 1; i++) {
      const d = Math.hypot(x - i * c, y - j * c);
      if ((((i + j) % 2) + 2) % 2 === 0) dot = Math.min(dot, d);
      else hole = Math.min(hole, d);
    }
  return dot - hole;
}

/** The 45 degree clustered-dot screen as a 2c × 2c matrix of ranks: dots grow round, meet at 50%, then leave round holes. */
function clustered(c: number): Matrix {
  const n = 2 * c;
  const cells = Array.from({ length: n * n }, (_, i) => ({ i, f: spot((i % n) + 0.5, Math.floor(i / n) + 0.5, c) + 1e-6 * (((i % n) * 7 + Math.floor(i / n) * 13) % 17) }));
  cells.sort((a, b) => a.f - b.f);
  const t = new Float32Array(n * n);
  cells.forEach((cell, rank) => (t[cell.i] = (rank + 0.5) / (n * n)));
  return { n, t };
}

/** Void-and-cluster blue noise (Ulichney 1993), 64 × 64, toroidal Gaussian energy, fixed seed, so every device makes the same bytes. */
function blueNoise(size = 64, sigma = 1.9, seed = 7): Matrix {
  const n = size * size;
  let s = seed;
  const rand = () => (s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32;
  const kernel = new Float64Array(n);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = Math.min(x, size - x);
      const dy = Math.min(y, size - y);
      kernel[y * size + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
    }
  const energy = new Float64Array(n);
  const on = new Uint8Array(n);
  const add = (p: number, sign: number) => {
    const px = p % size;
    const py = (p / size) | 0;
    for (let y = 0; y < size; y++) {
      const ky = ((y - py + size) % size) * size;
      for (let x = 0; x < size; x++) energy[y * size + x]! += sign * kernel[ky + ((x - px + size) % size)]!;
    }
  };
  const tightest = (state: number) => {
    let best = -1;
    let value = state ? -Infinity : Infinity;
    for (let i = 0; i < n; i++)
      if (on[i] === state && (state ? energy[i]! > value : energy[i]! < value)) {
        value = energy[i]!;
        best = i;
      }
    return best;
  };
  const initial = Math.floor(n / 10);
  for (let k = 0; k < initial; ) {
    const p = Math.floor(rand() * n);
    if (!on[p]) {
      on[p] = 1;
      add(p, 1);
      k++;
    }
  }
  for (;;) {
    const c = tightest(1);
    on[c] = 0;
    add(c, -1);
    const v = tightest(0);
    on[v] = 1;
    add(v, 1);
    if (v === c) break;
  }
  const rank = new Int32Array(n);
  const prototype = on.slice();
  const prototypeEnergy = energy.slice();
  for (let r = initial - 1; r >= 0; r--) {
    const c = tightest(1);
    on[c] = 0;
    add(c, -1);
    rank[c] = r;
  }
  on.set(prototype);
  energy.set(prototypeEnergy);
  for (let r = initial; r < n; r++) {
    const v = tightest(0);
    on[v] = 1;
    add(v, 1);
    rank[v] = r;
  }
  const t = new Float32Array(n);
  for (let i = 0; i < n; i++) t[i] = (rank[i]! + 0.5) / n;
  return { n: size, t };
}

const lazy = <T>(make: () => T) => {
  let value: T | undefined;
  return () => (value ??= make());
};
const MATRICES = {
  'bayer-4': lazy(() => bayer(4)),
  'bayer-8': lazy(() => bayer(8)),
  'blue-noise': lazy(() => blueNoise()),
  'screen-3': lazy(() => clustered(3)),
  'screen-4': lazy(() => clustered(4)),
  'screen-6': lazy(() => clustered(6)),
} as const;

const toLevels = (levels: Uint8Array, tones: 2 | 4, width: number, height: number): Gray => {
  const step = 255 / (tones - 1);
  return { width, height, data: levels.map((l) => Math.round(l * step)) };
};

function ordered(gray: Gray, matrix: Matrix, tones: 2 | 4): Gray {
  const { width, height } = gray;
  const q = tones - 1;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const s = (gray.data[y * width + x]! / 255) * q;
      const base = Math.min(q - 1, Math.floor(s));
      out[y * width + x] = s - base > matrix.t[(y % matrix.n) * matrix.n + (x % matrix.n)]! ? base + 1 : base;
    }
  return toLevels(out, tones, width, height);
}

type Kernel = readonly (readonly [dx: number, dy: number, f: number])[];
const FLOYD: Kernel = [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]];
// Atkinson spreads only six eighths of the error, which keeps flat areas clean.
const ATKINSON: Kernel = [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]];

function diffuse(gray: Gray, kernel: Kernel, tones: 2 | 4): Gray {
  const { width, height } = gray;
  const error = Float32Array.from(gray.data, (v) => v / 255);
  const out = new Uint8Array(width * height);
  const q = tones - 1;
  for (let y = 0; y < height; y++) {
    const backwards = y % 2 === 1;
    for (let k = 0; k < width; k++) {
      const x = backwards ? width - 1 - k : k;
      const i = y * width + x;
      const level = Math.max(0, Math.min(q, Math.round(error[i]! * q)));
      out[i] = level;
      const e = error[i]! - level / q;
      for (const [dx, dy, f] of kernel) {
        const nx = backwards ? x - dx : x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < width && ny < height) error[ny * width + nx]! += e * f;
      }
    }
  }
  return toLevels(out, tones, width, height);
}

/** Every dither method of DESIGN.md MP2-171: gray in, `tones` levels out (0, 255, and 85 and 170 for four). */
export const DITHERS: Readonly<Record<DitherMethod, (gray: Gray, tones: 2 | 4) => Gray>> = {
  threshold: (gray, tones) => toLevels(gray.data.map((v) => Math.min(tones - 1, Math.floor(((v + 0.5) / 256) * tones))), tones, gray.width, gray.height),
  'bayer-4': (gray, tones) => ordered(gray, MATRICES['bayer-4'](), tones),
  'bayer-8': (gray, tones) => ordered(gray, MATRICES['bayer-8'](), tones),
  'floyd-steinberg': (gray, tones) => diffuse(gray, FLOYD, tones),
  atkinson: (gray, tones) => diffuse(gray, ATKINSON, tones),
  'blue-noise': (gray, tones) => ordered(gray, MATRICES['blue-noise'](), tones),
  'screen-3': (gray, tones) => ordered(gray, MATRICES['screen-3'](), tones),
  'screen-4': (gray, tones) => ordered(gray, MATRICES['screen-4'](), tones),
  'screen-6': (gray, tones) => ordered(gray, MATRICES['screen-6'](), tones),
};

/**
 * The treatment Studio picks by itself. Line when nearly every pixel is near black or near white
 * after levelling (a drawing, a scan, a screenshot of text); dots otherwise (a photo, or an
 * illustration with flat mid tones, which a threshold would merge).
 */
export function suggestTreatment(gray: Gray): 'dots' | 'line' {
  const { data } = levelled(gray);
  let extreme = 0;
  for (const v of data) if (v <= 48 || v >= 208) extreme++;
  return extreme / data.length >= 0.85 ? 'line' : 'dots';
}

// ---- Drawing ----

/** The dot screen's cell in device pixels: 120 dot rows across the image, whole pixels, at least 2. */
export const dotCell = (deviceWidth: number) => Math.max(2, Math.round(deviceWidth / 120));

/** Each tile pixel's sixteen subsample thresholds, sorted, for a screen of cell `c`. */
const SUBSAMPLES = 4;
const screenTiles = new Map<number, Float32Array>();
function screenTile(c: number): Float32Array {
  const cached = screenTiles.get(c);
  if (cached) return cached;
  const n = 2 * c;
  const k = SUBSAMPLES * SUBSAMPLES;
  const values = new Float64Array(n * n * k);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      for (let j = 0; j < SUBSAMPLES; j++)
        for (let i = 0; i < SUBSAMPLES; i++) values[(y * n + x) * k + j * SUBSAMPLES + i] = spot(x + (i + 0.5) / SUBSAMPLES, y + (j + 0.5) / SUBSAMPLES, c);
  const sorted = Float64Array.from(values).sort();
  // A subsample's threshold is its rank over the whole tile, so coverage equals darkness on average.
  const tile = new Float32Array(values.length);
  for (let p = 0; p < values.length; p++) {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < values[p]!) lo = mid + 1;
      else hi = mid;
    }
    tile[p] = (lo + 0.5) / sorted.length;
  }
  for (let p = 0; p < n * n; p++) tile.subarray(p * k, p * k + k).sort();
  screenTiles.set(c, tile);
  return tile;
}

/** The tone at (x, y) of a `width` × `height` drawing, bilinear from the map, as darkness 0..1. */
function darkness(tone: Gray, x: number, y: number, width: number, height: number): number {
  const tx = Math.min(tone.width - 1, Math.max(0, ((x + 0.5) * tone.width) / width - 0.5));
  const ty = Math.min(tone.height - 1, Math.max(0, ((y + 0.5) * tone.height) / height - 0.5));
  const x0 = Math.floor(tx);
  const y0 = Math.floor(ty);
  const x1 = Math.min(tone.width - 1, x0 + 1);
  const y1 = Math.min(tone.height - 1, y0 + 1);
  const fx = tx - x0;
  const fy = ty - y0;
  const d = tone.data;
  const w = tone.width;
  const g = (d[y0 * w + x0]! * (1 - fx) + d[y0 * w + x1]! * fx) * (1 - fy) + (d[y1 * w + x0]! * (1 - fx) + d[y1 * w + x1]! * fx) * fy;
  return 1 - g / 255;
}

/**
 * The dot screen of `tone` drawn `width` × `height` device pixels: each pixel's coverage by the
 * mark colour, 0 to 255. Dot centres fall on whole pixels, so the screen repeats exactly every two
 * cells and stays sharp on any display.
 */
export function screenCoverage(tone: Gray, width: number, height: number, cell: number): Uint8Array {
  const tile = screenTile(cell);
  const n = 2 * cell;
  const k = SUBSAMPLES * SUBSAMPLES;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = (y % n) * n;
    for (let x = 0; x < width; x++) {
      const d = darkness(tone, x, y, width, height);
      if (d <= 0) continue;
      const at = (row + (x % n)) * k;
      let hit = 0;
      while (hit < k && tile[at + hit]! < d) hit++;
      out[y * width + x] = Math.round((hit * 255) / k);
    }
  }
  return out;
}

/** The levels a bitmap of `tones` draws as, whatever smoothing or lossy coding did to it on the way. */
export function quantize(gray: Gray, tones: number): Gray {
  const q = tones - 1;
  return { width: gray.width, height: gray.height, data: gray.data.map((v) => Math.round(Math.round((v / 255) * q) * (255 / q))) };
}

/** A dot of the screen: its centre in drawing units and its darkness, 0 to 1. Only dots with ink. */
export type ScreenDot = { x: number; y: number; cover: number };

/** The screen's dot centres for a `width` × `height` drawing with cell `cell`, for pens: the same lattice the screen draws. */
export function dotCentres(tone: Gray, width: number, height: number, cell: number): ScreenDot[] {
  const dots: ScreenDot[] = [];
  for (let j = 0; j * cell <= height; j++)
    for (let i = j % 2; i * cell <= width; i += 2) {
      const x = i * cell;
      const y = j * cell;
      const cover = darkness(tone, Math.min(width - 1, x), Math.min(height - 1, y), width, height);
      if (cover > 0.02) dots.push({ x, y, cover });
    }
  return dots;
}

/** WCAG 1.4.11: a treatment in the accent needs 3:1 against the ground. */
export const MARK_MINIMUM_CONTRAST = 3;

/** The colour a treatment draws its marks in: the accent when it has 3:1 against the ground and more contrast was not asked for; ink otherwise. */
export function markColor({ accent, ground, ink, moreContrast = false }: { accent: Accent; ground: Accent; ink: Accent; moreContrast?: boolean }): Accent {
  return !moreContrast && contrastRatio(accent, ground) >= MARK_MINIMUM_CONTRAST ? accent : ink;
}

/** A colour as its three sRGB bytes. */
export type Rgb = readonly [number, number, number];

/** `#RRGGBB` or `rgb(r, g, b)` / `rgba(...)` as computed styles give it; null for anything else. */
export function rgbOf(color: string): Rgb | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const fn = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(color.trim());
  return fn ? [Math.round(Number(fn[1])), Math.round(Number(fn[2])), Math.round(Number(fn[3]))] : null;
}

export const hexOf = ([r, g, b]: Rgb): Accent => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** Relative luminance of sRGB bytes (WCAG). */
function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** What every surface draws a treatment with: the mark colour and the ground. */
export type Ink = { mark: Rgb; ground: Rgb };

/** The drawing instruction of DESIGN.md MP2-171 that the pixels need: photo is drawn by the browser, not here. */
export type Drawable = { kind: 'dots' } | { kind: 'dither'; tones: 2 | 4 } | { kind: 'duotone' };

/**
 * A treated image as RGBA pixels at `width` × `height`: the one drawing the reader, Preview, the
 * card and print share. Dots are screened at this size; a dither is drawn level for level,
 * nearest neighbour; duotone is the gray mapped from the mark colour (black) to the ground (white).
 */
export function paint(drawable: Drawable, source: Gray, width: number, height: number, ink: Ink): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  // On a ground darker than the mark (night) the marks stand for light, so the picture stays a
  // positive: a lit sky is dotted, dark hills are left as ground.
  const negative = luminance(ink.ground) < luminance(ink.mark);
  const gray = negative ? { ...source, data: source.data.map((v) => 255 - v) } : source;
  const put = (i: number, dark: number) => {
    // `dark` is the mark's share, 0..1.
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(ink.ground[c]! * (1 - dark) + ink.mark[c]! * dark);
    out[i * 4 + 3] = 255;
  };
  if (drawable.kind === 'dots') {
    const cover = screenCoverage(gray, width, height, dotCell(width));
    for (let i = 0; i < cover.length; i++) put(i, cover[i]! / 255);
    return out;
  }
  if (drawable.kind === 'dither') {
    const levels = quantize(gray, drawable.tones);
    for (let y = 0; y < height; y++) {
      const sy = Math.min(gray.height - 1, Math.floor((y * gray.height) / height));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(gray.width - 1, Math.floor((x * gray.width) / width));
        put(y * width + x, 1 - levels.data[sy * gray.width + sx]! / 255);
      }
    }
    return out;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(y * width + x, darkness(gray, x, y, width, height));
  return out;
}
