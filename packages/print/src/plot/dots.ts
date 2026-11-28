/**
 * A dots treatment for pens (DESIGN.md MP2-171): the same 45 degree screen the reader draws, with
 * 120 dot rows across the image, each dot drawn as concentric circles one pen width apart, its
 * outer radius set by the tone there. One pen draws them: the darkest in the palette. A dot smaller
 * than the pen's own width is left out, as the screen leaves out the lightest tones.
 */
import { lightnessOf, type Gray } from '@manifest/content/treatments';
import { linearOf } from './dither';
import type { CropRect, Point, Rect } from '../types';
import type { Pen, Raster } from './types';

/** Dot rows across the image: the reader's screen (content/treatments dotCell). */
export const DOT_ROWS = 120;

/** The pen dots are drawn with: the one with the darkest colour; ties keep pen order. */
export function darkestPen(pens: readonly Pen[]): Pen {
  const lum = (pen: Pen) => {
    const [r, g, b] = linearOf(pen.color);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return pens.reduce((best, pen) => (lum(pen) < lum(best) ? pen : best));
}

/** The crop of `raster` as gray tone. */
export function toneOf(raster: Raster, crop: CropRect): Gray {
  const full = lightnessOf(raster.rgba, raster.width, raster.height);
  const x0 = Math.floor((crop.xMillionths * raster.width) / 1_000_000);
  const y0 = Math.floor((crop.yMillionths * raster.height) / 1_000_000);
  const width = Math.max(1, Math.round((crop.widthMillionths * raster.width) / 1_000_000));
  const height = Math.max(1, Math.round((crop.heightMillionths * raster.height) / 1_000_000));
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = full.data[Math.min(raster.height - 1, y0 + y) * raster.width + Math.min(raster.width - 1, x0 + x)]!;
  return { width, height, data };
}

/** Darkness 0..1 of `tone` at the point (u, v), each 0..1 across the image, nearest sample. */
const darknessAt = (tone: Gray, u: number, v: number) => 1 - tone.data[Math.min(tone.height - 1, Math.floor(v * tone.height)) * tone.width + Math.min(tone.width - 1, Math.floor(u * tone.width))]! / 255;

/** A circle as a closed polyline with chords of at most about 0.2 mm, at least 8. */
function circle(cx: number, cy: number, r: number): Point[] {
  const n = Math.max(8, Math.ceil((2 * Math.PI * r) / 200));
  const points: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * i) / n;
    points.push({ xUm: Math.round(cx + r * Math.cos(a)), yUm: Math.round(cy + r * Math.sin(a)) });
  }
  return points;
}

/**
 * The circles for a dots image in `box`, in the box's own coordinates (the caller turns and places
 * them). `invert` swaps dark and light. Returns the circles and how many dots were sampled.
 */
export function dotCircles(tone: Gray, box: Rect, pen: Pen, invert: boolean): { rings: Point[][]; dots: number } {
  const cell = box.widthUm / DOT_ROWS;
  // A dot's share of its cell: two dots per square of two cells, so the area at full tone is 2·cell².
  const maxRadius = cell * Math.SQRT1_2;
  const rings: Point[][] = [];
  let dots = 0;
  for (let j = 0; j * cell <= box.heightUm; j++) {
    for (let i = j % 2; i * cell <= box.widthUm; i += 2) {
      dots++;
      const x = i * cell;
      const y = j * cell;
      const d = darknessAt(tone, Math.min(1, x / box.widthUm), Math.min(1, y / box.heightUm));
      const cover = invert ? 1 - d : d;
      const outer = Math.min(maxRadius, Math.sqrt((2 * cell * cell * cover) / Math.PI));
      if (outer < pen.widthUm / 2) continue;
      for (let r = outer - pen.widthUm / 2; r >= pen.widthUm / 2; r -= pen.widthUm) rings.push(circle(box.xUm + x, box.yUm + y, r));
      // A dot as wide as the pen but too small for a ring is one short stroke.
      if (outer - pen.widthUm / 2 < pen.widthUm / 2) rings.push([{ xUm: Math.round(box.xUm + x - 1), yUm: Math.round(box.yUm + y) }, { xUm: Math.round(box.xUm + x + 1), yUm: Math.round(box.yUm + y) }]);
    }
  }
  return { rings, dots };
}
