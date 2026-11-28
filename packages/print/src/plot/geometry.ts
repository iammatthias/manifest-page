/**
 * Plain geometry for plotting: glyph outline flattening, panel placement, clipping of a stroke's
 * whole envelope, simplification, dashes and scanline hatching. Only +, -, *, / and Math.sqrt
 * are used on floats, all of which IEEE 754 fixes exactly, so Bun and every browser produce
 * the same integers. Rotations are multiples of 90 degrees and stay exact.
 */
import type { PanelPlacement, Point, Rect } from '../types';

export type Pt = { x: number; y: number };

/** Curve flattening tolerance in micrometres, below the smallest pen (100 µm) and the default simplification (50 µm). */
export const FLATTEN_TOLERANCE_UM = 10;
const MAX_CURVE_STEPS = 64;

/**
 * Contours of an SVG path in font units (M, L, Q, C, Z with absolute coordinates, as the print
 * measurer writes them). Curves become line steps by Wang's formula at `toleranceUnits`.
 */
export function flattenPath(d: string, toleranceUnits: number): Pt[][] {
  const tokens = d.match(/[MLQCZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const contours: Pt[][] = [];
  let current: Pt[] = [];
  let at: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  let i = 0;
  const num = () => Number(tokens[i++]);
  const close = () => {
    if (current.length > 1) {
      const first = current[0]!;
      const last = current[current.length - 1]!;
      if (first.x !== last.x || first.y !== last.y) current.push({ ...first });
      contours.push(current);
    }
    current = [];
  };
  while (i < tokens.length) {
    const command = tokens[i++]!.toUpperCase();
    switch (command) {
      case 'M':
        if (current.length > 1) contours.push(current);
        at = { x: num(), y: num() };
        start = at;
        current = [at];
        break;
      case 'L':
        at = { x: num(), y: num() };
        current.push(at);
        break;
      case 'Q': {
        const c = { x: num(), y: num() };
        const end = { x: num(), y: num() };
        const dev = len(at.x - 2 * c.x + end.x, at.y - 2 * c.y + end.y);
        const steps = stepsFor((2 / 8) * dev, toleranceUnits);
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const u = 1 - t;
          current.push({ x: u * u * at.x + 2 * u * t * c.x + t * t * end.x, y: u * u * at.y + 2 * u * t * c.y + t * t * end.y });
        }
        at = end;
        break;
      }
      case 'C': {
        const c1 = { x: num(), y: num() };
        const c2 = { x: num(), y: num() };
        const end = { x: num(), y: num() };
        const dev = Math.max(len(at.x - 2 * c1.x + c2.x, at.y - 2 * c1.y + c2.y), len(c1.x - 2 * c2.x + end.x, c1.y - 2 * c2.y + end.y));
        const steps = stepsFor((6 / 8) * dev, toleranceUnits);
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const u = 1 - t;
          const a = u * u * u;
          const b = 3 * u * u * t;
          const cc = 3 * u * t * t;
          const e = t * t * t;
          current.push({ x: a * at.x + b * c1.x + cc * c2.x + e * end.x, y: a * at.y + b * c1.y + cc * c2.y + e * end.y });
        }
        at = end;
        break;
      }
      case 'Z':
        close();
        at = start;
        current = [];
        break;
      default:
        // A number where a command was expected: the path is malformed; stop rather than guess.
        i = tokens.length;
    }
  }
  if (current.length > 1) contours.push(current);
  return contours;
}

const len = (x: number, y: number) => Math.sqrt(x * x + y * y);
const stepsFor = (bound: number, tolerance: number) => Math.min(MAX_CURVE_STEPS, Math.max(1, Math.ceil(Math.sqrt(bound / tolerance))));

/** A point of an upright logical page placed into its panel on the sheet (the same mapping as the renderer's panelTransform). */
export function placeInPanel(p: Point, panel: PanelPlacement): Point {
  const { xUm: bx, yUm: by, widthUm: w, heightUm: h } = panel.box;
  switch (panel.rotation) {
    case 0:
      return { xUm: bx + p.xUm, yUm: by + p.yUm };
    case 180:
      return { xUm: bx + w - p.xUm, yUm: by + h - p.yUm };
    case 90:
      return { xUm: bx + w - p.yUm, yUm: by + p.xUm };
    case 270:
      return { xUm: bx + p.yUm, yUm: by + h - p.xUm };
  }
}

/** Turns a point about a box centre by a multiple of 90 degrees, as the renderer turns a rotated raster. */
export function rotateAbout(p: Point, box: Rect, rotation: 0 | 90 | 180 | 270): Point {
  if (rotation === 0) return p;
  const cx2 = 2 * box.xUm + box.widthUm;
  const cy2 = 2 * box.yUm + box.heightUm;
  const dx2 = 2 * p.xUm - cx2;
  const dy2 = 2 * p.yUm - cy2;
  const [rx2, ry2] = rotation === 90 ? [-dy2, dx2] : rotation === 180 ? [-dx2, -dy2] : [dy2, -dx2];
  return { xUm: Math.round((cx2 + rx2) / 2), yUm: Math.round((cy2 + ry2) / 2) };
}

/** A rectangle shrunk on every side; empty (null) when nothing remains. */
export function inset(r: Rect, by: number): Rect | null {
  const w = r.widthUm - 2 * by;
  const h = r.heightUm - 2 * by;
  return w < 0 || h < 0 ? null : { xUm: r.xUm + by, yUm: r.yUm + by, widthUm: w, heightUm: h };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The parts of a polyline inside `bounds` (Liang-Barsky per segment). Pass bounds already shrunk
 * by half the pen width, so the whole stroke envelope stays inside the original region.
 */
export function clipPolyline(points: readonly Point[], bounds: Rect): Point[][] {
  const x0 = bounds.xUm;
  const y0 = bounds.yUm;
  const x1 = bounds.xUm + bounds.widthUm;
  const y1 = bounds.yUm + bounds.heightUm;
  const inside = (p: Point) => p.xUm >= x0 && p.xUm <= x1 && p.yUm >= y0 && p.yUm <= y1;
  if (points.every(inside)) return points.length > 1 ? [points.slice()] : [];
  const pieces: Point[][] = [];
  let piece: Point[] = [];
  const snap = (x: number, y: number): Point => ({ xUm: clamp(Math.round(x), x0, x1), yUm: clamp(Math.round(y), y0, y1) });
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = b.xUm - a.xUm;
    const dy = b.yUm - a.yUm;
    let t0 = 0;
    let t1 = 1;
    let visible = true;
    for (const [p, q] of [[-dx, a.xUm - x0], [dx, x1 - a.xUm], [-dy, a.yUm - y0], [dy, y1 - a.yUm]] as const) {
      if (p === 0) {
        if (q < 0) visible = false;
        continue;
      }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
    if (!visible || t0 > t1) {
      if (piece.length > 1) pieces.push(piece);
      piece = [];
      continue;
    }
    const from = t0 === 0 ? a : snap(a.xUm + t0 * dx, a.yUm + t0 * dy);
    const to = t1 === 1 ? b : snap(a.xUm + t1 * dx, a.yUm + t1 * dy);
    if (piece.length === 0 || t0 > 0) {
      if (piece.length > 1) pieces.push(piece);
      piece = [from];
    }
    piece.push(to);
    if (t1 < 1) {
      pieces.push(piece);
      piece = [];
    }
  }
  if (piece.length > 1) pieces.push(piece);
  return pieces.filter((p) => p.length > 1);
}

/** Ramer-Douglas-Peucker with an iterative stack; endpoints always stay. */
export function simplify(points: readonly Point[], toleranceUm: number): Point[] {
  if (toleranceUm <= 0 || points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const tol2 = toleranceUm * toleranceUm;
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    const a = points[first]!;
    const b = points[last]!;
    const dx = b.xUm - a.xUm;
    const dy = b.yUm - a.yUm;
    const l2 = dx * dx + dy * dy;
    let worst = -1;
    let at = -1;
    for (let i = first + 1; i < last; i++) {
      const p = points[i]!;
      let d2: number;
      if (l2 === 0) d2 = (p.xUm - a.xUm) ** 2 + (p.yUm - a.yUm) ** 2;
      else {
        const cross = dx * (p.yUm - a.yUm) - dy * (p.xUm - a.xUm);
        d2 = (cross * cross) / l2;
      }
      if (d2 > worst) {
        worst = d2;
        at = i;
      }
    }
    if (worst > tol2) {
      keep[at] = 1;
      stack.push([first, at], [at, last]);
    }
  }
  const out = points.filter((_, i) => keep[i] === 1);
  return out;
}

/** Drops repeated neighbours; a polyline of one distinct point is dropped by the caller. */
export function dedupe(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || last.xUm !== p.xUm || last.yUm !== p.yUm) out.push(p);
  }
  return out;
}

/** A dashed line as real pen-down pieces (the renderer's fold dash: 3 mm on, 2 mm off). */
export function dashes(from: Point, to: Point, onUm: number, offUm: number): Point[][] {
  const dx = to.xUm - from.xUm;
  const dy = to.yUm - from.yUm;
  const length = Math.sqrt(dx * dx + dy * dy);
  if (length === 0) return [];
  const out: Point[][] = [];
  const at = (d: number): Point => ({ xUm: Math.round(from.xUm + (dx * d) / length), yUm: Math.round(from.yUm + (dy * d) / length) });
  for (let d = 0; d < length; d += onUm + offUm) out.push([at(d), at(Math.min(length, d + onUm))]);
  return out;
}

/**
 * Horizontal hatching inside closed contours by the nonzero rule, one line every `spacingUm`,
 * each span shortened by `endInsetUm` at both ends so the stroke stays inside the shape.
 */
export function hatchFill(contours: readonly (readonly Point[])[], spacingUm: number, endInsetUm: number): Point[][] {
  let top = Infinity;
  let bottom = -Infinity;
  for (const c of contours) for (const p of c) {
    top = Math.min(top, p.yUm);
    bottom = Math.max(bottom, p.yUm);
  }
  if (!Number.isFinite(top) || spacingUm <= 0) return [];
  const out: Point[][] = [];
  for (let y = top + spacingUm / 2; y < bottom; y += spacingUm) {
    const crossings: { x: number; dir: number }[] = [];
    for (const c of contours) {
      for (let i = 0; i + 1 < c.length; i++) {
        const a = c[i]!;
        const b = c[i + 1]!;
        if (a.yUm === b.yUm) continue;
        const up = a.yUm < b.yUm;
        const lo = up ? a : b;
        const hi = up ? b : a;
        if (y < lo.yUm || y >= hi.yUm) continue;
        crossings.push({ x: lo.xUm + ((y - lo.yUm) * (hi.xUm - lo.xUm)) / (hi.yUm - lo.yUm), dir: up ? 1 : -1 });
      }
    }
    crossings.sort((p, q) => p.x - q.x || p.dir - q.dir);
    let winding = 0;
    let spanStart = 0;
    const row = Math.round(y);
    for (const c of crossings) {
      const before = winding;
      winding += c.dir;
      if (before === 0 && winding !== 0) spanStart = c.x;
      else if (before !== 0 && winding === 0) {
        const x0 = Math.round(spanStart + endInsetUm);
        const x1 = Math.round(c.x - endInsetUm);
        if (x1 > x0) out.push([{ xUm: x0, yUm: row }, { xUm: x1, yUm: row }]);
      }
    }
  }
  return out;
}

export const distance = (a: Point, b: Point) => {
  const dx = b.xUm - a.xUm;
  const dy = b.yUm - a.yUm;
  return Math.sqrt(dx * dx + dy * dy);
};

export function polylineLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) total += distance(points[i]!, points[i + 1]!);
  return total;
}
