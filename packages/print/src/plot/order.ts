/**
 * Travel reduction within one pen (MP-PEX-009): greedy nearest next mark from the sheet origin,
 * found through a coarse grid so 100,000 marks stay fast. A mark may be drawn backwards only
 * when the recipe allows it; ties go to the earlier mark, then to the forward direction, so the
 * order is deterministic. Marks are never joined: each one stays its own pen-down stroke.
 */
import type { Point } from '../types';
import { distance } from './geometry';

export type Stroke = { points: Point[] };

const CELL_UM = 8_000;
const ORIGIN: Point = { xUm: 0, yUm: 0 };

/** Pen-up distance from the origin through the strokes in this order. */
export function travelOf(strokes: readonly Stroke[]): number {
  let at = ORIGIN;
  let total = 0;
  for (const s of strokes) {
    total += distance(at, s.points[0]!);
    at = s.points[s.points.length - 1]!;
  }
  return total;
}

export function nearestOrder<T extends Stroke>(strokes: readonly T[], allowReversal: boolean): T[] {
  const n = strokes.length;
  if (n < 2) return strokes.slice();
  type Entry = { index: number; reversed: boolean; at: Point };
  const grid = new Map<number, Entry[]>();
  const key = (cx: number, cy: number) => cx * 100_003 + cy;
  const cellOf = (p: Point) => [Math.floor(p.xUm / CELL_UM), Math.floor(p.yUm / CELL_UM)] as const;
  let maxCell = 0;
  const add = (e: Entry) => {
    const [cx, cy] = cellOf(e.at);
    maxCell = Math.max(maxCell, cx, cy);
    const k = key(cx, cy);
    const list = grid.get(k);
    if (list) list.push(e);
    else grid.set(k, [e]);
  };
  for (let i = 0; i < n; i++) {
    const pts = strokes[i]!.points;
    add({ index: i, reversed: false, at: pts[0]! });
    if (allowReversal) add({ index: i, reversed: true, at: pts[pts.length - 1]! });
  }
  const used = new Uint8Array(n);
  const out: T[] = [];
  let at = ORIGIN;
  for (let placed = 0; placed < n; placed++) {
    const [cx, cy] = cellOf(at);
    let best: Entry | null = null;
    let bestD = Infinity;
    for (let ring = 0; ring <= maxCell + 1; ring++) {
      // Any point in ring r is at least (r - 1) cells away; stop once that exceeds the best.
      if (best && (ring - 1) * CELL_UM > bestD) break;
      const visit = (x: number, y: number) => {
        const list = grid.get(key(x, y));
        if (!list) return;
        for (const e of list) {
          if (used[e.index]) continue;
          const d = distance(at, e.at);
          if (d < bestD || (d === bestD && best && (e.index < best.index || (e.index === best.index && !e.reversed)))) {
            best = e;
            bestD = d;
          }
        }
      };
      if (ring === 0) visit(cx, cy);
      else {
        for (let x = cx - ring; x <= cx + ring; x++) {
          visit(x, cy - ring);
          visit(x, cy + ring);
        }
        for (let y = cy - ring + 1; y <= cy + ring - 1; y++) {
          visit(cx - ring, y);
          visit(cx + ring, y);
        }
      }
    }
    const chosen = best!;
    used[chosen.index] = 1;
    const s = strokes[chosen.index]!;
    const placedStroke = chosen.reversed ? ({ ...s, points: s.points.slice().reverse() } as T) : s;
    out.push(placedStroke);
    at = placedStroke.points[placedStroke.points.length - 1]!;
  }
  return out;
}
