/**
 * Tone reduction for the image-treatments experiment. Throwaway prototype code.
 *
 * Input is a Tone: lightness in 0..1 per pixel, linear light, already levelled.
 * Output is an Indexed image: one index per pixel, 0 = darkest, levels-1 = lightest.
 * The reader maps indexes to palette colours, so the bytes do not depend on the palette.
 */

export type Tone = { w: number; h: number; v: Float32Array };
export type Indexed = { w: number; h: number; levels: 2 | 4; px: Uint8Array };

/** Threshold matrix: values in 0..1, tiled. */
export type Matrix = { n: number; m: number; t: Float32Array };

function bayer(n: number): Matrix {
  let m = [[0]];
  while (m.length < n) {
    const s = m.length;
    const next: number[][] = Array.from({ length: s * 2 }, () => new Array(s * 2).fill(0));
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
  return { n, m: n, t };
}
export const BAYER4 = bayer(4);
export const BAYER8 = bayer(8);

/**
 * A 45 degree clustered-dot screen as an integer supercell of 2s x 2s pixels holding two dots:
 * dot centres at (i*s, j*s) with i+j even. Pixels near a dot centre and far from a hole centre ink
 * first, so dots grow round, meet as a checkerboard at 50%, then leave shrinking round holes.
 * Ranks give 2s^2 + 1 evenly spaced levels per dot.
 */
export function clustered(s: number): Matrix {
  const n = 2 * s;
  const cells: { i: number; f: number }[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      let dDot = Infinity;
      let dHole = Infinity;
      for (let j = -1; j <= 2; j++)
        for (let i = -1; i <= 2; i++) {
          const d = Math.hypot(px - i * s, py - j * s);
          if ((((i + j) % 2) + 2) % 2 === 0) dDot = Math.min(dDot, d);
          else dHole = Math.min(dHole, d);
        }
      cells.push({ i: y * n + x, f: dDot - dHole + 1e-6 * ((x * 7 + y * 13) % 17) });
    }
  cells.sort((a, b) => a.f - b.f);
  const t = new Float32Array(n * n);
  cells.forEach((c, rank) => (t[c.i] = (rank + 0.5) / (n * n)));
  return { n, m: n, t };
}

/**
 * A 45 degree screen whose dots are `period` px apart along the diagonals, from a cosine spot. At
 * period 4·√2 its lattice is the same as clustered(4); any other period falls off the pixel grid.
 */
export function rotatedThreshold(period: number): (x: number, y: number) => number {
  const c = Math.SQRT1_2;
  return (x, y) => {
    const u = ((x + 0.5) * c - (y + 0.5) * c) / period;
    const v = ((x + 0.5) * c + (y + 0.5) * c) / period;
    const fu = u - Math.floor(u) - 0.5;
    const fv = v - Math.floor(v) - 0.5;
    // Euclidean dot spot, ranked by a precomputed CDF.
    const spot = (Math.cos(2 * Math.PI * fu) + Math.cos(2 * Math.PI * fv)) / 2; // 1 at dot centre
    return cdf(1 - (spot + 1) / 2);
  };
}
const CDF_TABLE = (() => {
  const n = 256;
  const vals: number[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const fu = (i + 0.5) / n - 0.5;
      const fv = (j + 0.5) / n - 0.5;
      vals.push(1 - ((Math.cos(2 * Math.PI * fu) + Math.cos(2 * Math.PI * fv)) / 2 + 1) / 2);
    }
  return Float64Array.from(vals.sort((a, b) => a - b));
})();
function cdf(x: number): number {
  let lo = 0;
  let hi = CDF_TABLE.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (CDF_TABLE[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo / CDF_TABLE.length;
}

/** Void-and-cluster blue noise (Ulichney 1993), size x size, toroidal Gaussian energy, fixed seed. */
export function blueNoise(size = 64, sigma = 1.9, seed = 7): Matrix {
  const n = size * size;
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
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
    let bv = state ? -Infinity : Infinity;
    for (let i = 0; i < n; i++)
      if (on[i] === state && (state ? energy[i]! > bv : energy[i]! < bv)) {
        bv = energy[i]!;
        best = i;
      }
    return best;
  };
  // Initial pattern: about 10% random, then relax.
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
    if (v === c) {
      on[c] = 1;
      add(c, 1);
      break;
    }
    on[v] = 1;
    add(v, 1);
  }
  const rank = new Int32Array(n).fill(-1);
  const proto = on.slice();
  const protoEnergy = energy.slice();
  // Phase 1: remove from the prototype, ranks ones-1 down to 0.
  let ones = initial;
  for (let r = ones - 1; r >= 0; r--) {
    const c = tightest(1);
    on[c] = 0;
    add(c, -1);
    rank[c] = r;
  }
  on.set(proto);
  energy.set(protoEnergy);
  // Phase 2 and 3: fill voids, ranks ones up to n-1.
  for (let r = ones; r < n; r++) {
    const v = tightest(0);
    on[v] = 1;
    add(v, 1);
    rank[v] = r;
  }
  const t = new Float32Array(n);
  for (let i = 0; i < n; i++) t[i] = (rank[i]! + 0.5) / n;
  return { n: size, m: size, t };
}

/** Ordered dither with a tiled matrix: lighter than the threshold becomes the lighter level. */
export function ordered(tone: Tone, mat: Matrix | ((x: number, y: number) => number), levels: 2 | 4 = 2): Indexed {
  const { w, h, v } = tone;
  const px = new Uint8Array(w * h);
  const q = levels - 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = typeof mat === 'function' ? mat(x, y) : mat.t[(y % mat.m) * mat.n + (x % mat.n)]!;
      const s = v[y * w + x]! * q;
      const base = Math.min(q - 1, Math.floor(s));
      px[y * w + x] = s - base > t ? base + 1 : base;
    }
  return { w, h, levels, px };
}

/** Plain threshold at 50%: for line art and text. */
export function threshold(tone: Tone, at = 0.5): Indexed {
  const px = new Uint8Array(tone.w * tone.h);
  for (let i = 0; i < px.length; i++) px[i] = tone.v[i]! > at ? 1 : 0;
  return { w: tone.w, h: tone.h, levels: 2, px };
}

type Kernel = { dx: number; dy: number; f: number }[];
const FLOYD: Kernel = [
  { dx: 1, dy: 0, f: 7 / 16 },
  { dx: -1, dy: 1, f: 3 / 16 },
  { dx: 0, dy: 1, f: 5 / 16 },
  { dx: 1, dy: 1, f: 1 / 16 },
];
const ATKINSON: Kernel = [
  { dx: 1, dy: 0, f: 1 / 8 },
  { dx: 2, dy: 0, f: 1 / 8 },
  { dx: -1, dy: 1, f: 1 / 8 },
  { dx: 0, dy: 1, f: 1 / 8 },
  { dx: 1, dy: 1, f: 1 / 8 },
  { dx: 0, dy: 2, f: 1 / 8 },
];

function diffuse(tone: Tone, kernel: Kernel, levels: 2 | 4): Indexed {
  const { w, h } = tone;
  const e = Float32Array.from(tone.v);
  const px = new Uint8Array(w * h);
  const q = levels - 1;
  for (let y = 0; y < h; y++) {
    // Serpentine scan, which avoids the worm artefacts of a left-to-right scan.
    const rtl = y % 2 === 1;
    for (let k = 0; k < w; k++) {
      const x = rtl ? w - 1 - k : k;
      const i = y * w + x;
      const old = e[i]!;
      const level = Math.max(0, Math.min(q, Math.round(old * q)));
      px[i] = level;
      const err = old - level / q;
      for (const { dx, dy, f } of kernel) {
        const xx = x + (rtl ? -dx : dx);
        const yy = y + dy;
        if (xx >= 0 && xx < w && yy < h) e[yy * w + xx]! += err * f;
      }
    }
  }
  return { w, h, levels, px };
}
export const floydSteinberg = (t: Tone, levels: 2 | 4 = 2) => diffuse(t, FLOYD, levels);
export const atkinson = (t: Tone, levels: 2 | 4 = 2) => diffuse(t, ATKINSON, levels);

/** Shrinks a tone by an integer factor (box filter in linear light). */
export function shrink(tone: Tone, k: number): Tone {
  const w = Math.floor(tone.w / k);
  const h = Math.floor(tone.h / k);
  const v = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += tone.v[(y * k + j) * tone.w + x * k + i]!;
      v[y * w + x] = s / (k * k);
    }
  return { w, h, v };
}

/** Nearest-neighbour enlargement of an indexed image, for display only. */
export function enlarge(img: Indexed, k: number): Indexed {
  const w = img.w * k;
  const h = img.h * k;
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = img.px[((y / k) | 0) * img.w + ((x / k) | 0)]!;
  return { w, h, levels: img.levels, px };
}
