/**
 * Image conversion for the plotter (MP-PEX-005, profile manifest-plot/1). The retained crop is
 * sampled once per cell by area average in linear-light RGB, transparency is composited over
 * the paper colour, the image's brightness, contrast and inversion are applied, and each cell
 * gets exactly one palette entry: the paper (no mark) or one selected pen. No colour outside
 * the palette can come out, because the output is an index into it.
 *
 * Entry 0 is always the paper; entries 1..n follow the pen order, so ties resolve by pen order
 * with the paper first. The sRGB curve is the fixed table below, not Math.pow, so every engine
 * computes the same cells.
 */
import type { CropRect } from '../types';
import type { DitherAlgorithm, ImageDitherSettings, Raster } from './types';

/** sRGB byte to linear light in 1/65535 units, round(65535 · sRGB⁻¹(i/255)). Versioned with manifest-plot/1. */
// prettier-ignore
const LINEAR = Uint16Array.from([0,20,40,60,80,99,119,139,159,179,199,219,241,264,288,313,340,367,396,427,458,491,526,562,599,637,677,718,761,805,851,898,947,997,1048,1101,1156,1212,1270,1330,1391,1453,1517,1583,1651,1720,1790,1863,1937,2013,2090,2170,2250,2333,2418,2504,2592,2681,2773,2866,2961,3058,3157,3258,3360,3464,3570,3678,3788,3900,4014,4129,4247,4366,4488,4611,4736,4864,4993,5124,5257,5392,5530,5669,5810,5953,6099,6246,6395,6547,6700,6856,7014,7174,7335,7500,7666,7834,8004,8177,8352,8528,8708,8889,9072,9258,9445,9635,9828,10022,10219,10417,10619,10822,11028,11235,11446,11658,11873,12090,12309,12530,12754,12980,13209,13440,13673,13909,14146,14387,14629,14874,15122,15371,15623,15878,16135,16394,16656,16920,17187,17456,17727,18001,18277,18556,18837,19121,19407,19696,19987,20281,20577,20876,21177,21481,21787,22096,22407,22721,23038,23357,23678,24002,24329,24658,24990,25325,25662,26001,26344,26688,27036,27386,27739,28094,28452,28813,29176,29542,29911,30282,30656,31033,31412,31794,32179,32567,32957,33350,33745,34143,34544,34948,35355,35764,36176,36591,37008,37429,37852,38278,38706,39138,39572,40009,40449,40891,41337,41785,42236,42690,43147,43606,44069,44534,45002,45473,45947,46423,46903,47385,47871,48359,48850,49344,49841,50341,50844,51349,51858,52369,52884,53401,53921,54445,54971,55500,56032,56567,57105,57646,58190,58737,59287,59840,60396,60955,61517,62082,62650,63221,63795,64372,64952,65535]);

/** The 4×4 Bayer matrix of the ordered profile; the threshold of a cell is (value + 0.5) / 16. */
export const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

export type Rgb = [number, number, number];

/** A `#RRGGBB` colour in linear light, each channel 0..1. */
export function linearOf(color: string): Rgb {
  const n = parseInt(color.slice(1), 16);
  return [LINEAR[(n >> 16) & 255]! / 65535, LINEAR[(n >> 8) & 255]! / 65535, LINEAR[n & 255]! / 65535];
}

/** What a cell holding one mark of `pen` over `paper` averages to, at the given ink coverage (0..1). */
export const effectiveColor = (paper: Rgb, pen: Rgb, coverage: number): Rgb => [0, 1, 2].map((i) => paper[i]! * (1 - coverage) + pen[i]! * coverage) as Rgb;

export type DitherJob = {
  raster: Raster;
  crop: CropRect;
  cols: number;
  rows: number;
  paper: Rgb;
  /** Entry 0 is the paper, then one effective colour per pen in pen order. */
  entries: readonly Rgb[];
  settings: Pick<ImageDitherSettings, 'brightnessMillionths' | 'contrastMillionths' | 'invert'>;
  algorithm: DitherAlgorithm;
};

/** One linear-light sample per cell, adjusted, row-major, three floats a cell. */
export function sampleCells(job: Omit<DitherJob, 'entries' | 'algorithm'>): Float64Array {
  const { raster, crop, cols, rows, paper, settings } = job;
  const out = new Float64Array(cols * rows * 3);
  const sx0 = (crop.xMillionths * raster.width) / 1_000_000;
  const sy0 = (crop.yMillionths * raster.height) / 1_000_000;
  const sw = (crop.widthMillionths * raster.width) / 1_000_000;
  const sh = (crop.heightMillionths * raster.height) / 1_000_000;
  const brightness = settings.brightnessMillionths / 1_000_000;
  const contrast = settings.contrastMillionths / 1_000_000;
  for (let row = 0; row < rows; row++) {
    const ya = sy0 + (row * sh) / rows;
    const yb = sy0 + ((row + 1) * sh) / rows;
    const py0 = Math.min(raster.height - 1, Math.floor(ya));
    const py1 = Math.min(raster.height, Math.max(py0 + 1, Math.ceil(yb)));
    for (let col = 0; col < cols; col++) {
      const xa = sx0 + (col * sw) / cols;
      const xb = sx0 + ((col + 1) * sw) / cols;
      const px0 = Math.min(raster.width - 1, Math.floor(xa));
      const px1 = Math.min(raster.width, Math.max(px0 + 1, Math.ceil(xb)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = py0; y < py1; y++) {
        for (let x = px0; x < px1; x++) {
          const i = (y * raster.width + x) * 4;
          const a = raster.rgba[i + 3]! / 255;
          r += a * (LINEAR[raster.rgba[i]!]! / 65535) + (1 - a) * paper[0];
          g += a * (LINEAR[raster.rgba[i + 1]!]! / 65535) + (1 - a) * paper[1];
          b += a * (LINEAR[raster.rgba[i + 2]!]! / 65535) + (1 - a) * paper[2];
          n++;
        }
      }
      const o = (row * cols + col) * 3;
      for (const [k, v] of [r / n, g / n, b / n].entries()) {
        let c = (v * brightness - 0.5) * contrast + 0.5;
        if (settings.invert) c = 1 - c;
        out[o + k] = c < 0 ? 0 : c > 1 ? 1 : c;
      }
    }
  }
  return out;
}

const dist2 = (c: ArrayLike<number>, o: number, e: Rgb) => {
  const r = c[o]! - e[0];
  const g = c[o + 1]! - e[1];
  const b = c[o + 2]! - e[2];
  return r * r + g * g + b * b;
};

function nearest(c: ArrayLike<number>, o: number, entries: readonly Rgb[]): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < entries.length; i++) {
    const d = dist2(c, o, entries[i]!);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Each cell's palette entry: 0 for paper, k for the k-th pen in pen order. */
export function dither(job: DitherJob): Uint8Array {
  const { cols, rows, entries } = job;
  const samples = sampleCells(job);
  const out = new Uint8Array(cols * rows);
  if (job.algorithm === 'ordered') {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const o = (row * cols + col) * 3;
        // The pair of entries whose mixture line passes closest to the sample, then the matrix picks one end.
        let bestI = 0;
        let bestJ = 0;
        let bestT = 0;
        let bestE = Infinity;
        for (let i = 0; i < entries.length; i++) {
          for (let j = i; j < entries.length; j++) {
            const a = entries[i]!;
            const b = entries[j]!;
            const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            const l2 = d[0]! * d[0]! + d[1]! * d[1]! + d[2]! * d[2]!;
            let t = 0;
            if (l2 > 0) t = ((samples[o]! - a[0]) * d[0]! + (samples[o + 1]! - a[1]) * d[1]! + (samples[o + 2]! - a[2]) * d[2]!) / l2;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const m: Rgb = [a[0] + t * d[0]!, a[1] + t * d[1]!, a[2] + t * d[2]!];
            const e = dist2(samples, o, m);
            if (e < bestE) {
              bestE = e;
              bestI = i;
              bestJ = j;
              bestT = t;
            }
          }
        }
        const threshold = (BAYER_4[(row % 4) * 4 + (col % 4)]! + 0.5) / 16;
        out[row * cols + col] = bestT > threshold ? bestJ : bestI;
      }
    }
    return out;
  }
  // Serpentine Floyd-Steinberg: left to right on even rows, right to left on odd rows, the kernel mirrored.
  const work = samples;
  for (let row = 0; row < rows; row++) {
    const forward = row % 2 === 0;
    for (let step = 0; step < cols; step++) {
      const col = forward ? step : cols - 1 - step;
      const o = (row * cols + col) * 3;
      for (let k = 0; k < 3; k++) work[o + k] = work[o + k]! < 0 ? 0 : work[o + k]! > 1 ? 1 : work[o + k]!;
      const chosen = nearest(work, o, entries);
      out[row * cols + col] = chosen;
      const e = entries[chosen]!;
      const err = [work[o]! - e[0], work[o + 1]! - e[1], work[o + 2]! - e[2]];
      const ahead = forward ? 1 : -1;
      const spread = (dc: number, dr: number, weight: number) => {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || c >= cols || r >= rows) return;
        const p = (r * cols + c) * 3;
        for (let k = 0; k < 3; k++) work[p + k] = work[p + k]! + (err[k]! * weight) / 16;
      };
      spread(ahead, 0, 7);
      spread(-ahead, 1, 3);
      spread(0, 1, 5);
      spread(ahead, 1, 1);
    }
  }
  return out;
}
