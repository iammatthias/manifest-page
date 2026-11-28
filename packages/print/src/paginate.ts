/**
 * Block flow into fixed-height frames (MP-PRT-009): widows and orphans of two lines when a
 * paragraph has at least four, short paragraphs kept whole, headings kept with the first two
 * lines of what follows, and space above a block dropped at the top of a frame. A rule is
 * relaxed only when a block cannot fit an empty frame, and each relaxation is reported.
 */
export type FlowBlock = {
  /** Space above the block, dropped at the top of a frame. */
  gapBeforeUm: number;
  /** Line or box heights, top to bottom. */
  units: readonly number[];
  splittable: boolean;
  keepWithNext: boolean;
};

export type Placement = {
  frame: number;
  block: number;
  /** Units [from, to) of the block placed in this frame. */
  from: number;
  to: number;
  /** Top of the first placed unit, from the frame top. */
  yUm: number;
};

export type Relaxation = { block: number; rule: 'keep-with-next' | 'widows-orphans' | 'keep-together' };

export type Pagination = {
  placements: Placement[];
  framesUsed: number;
  /** First unit that did not fit within `maxFrames`, or null when everything fits. */
  overflow: { block: number; unit: number } | null;
  relaxations: Relaxation[];
};

const ORPHANS = 2;
const WIDOWS = 2;

const sum = (units: readonly number[], from = 0, to = units.length) => {
  let total = 0;
  for (let i = from; i < to; i++) total += units[i]!;
  return total;
};

/** Frame heights: `frameHeight(i)` for frame i (0-based). */
export function paginate(blocks: readonly FlowBlock[], frameHeight: (frame: number) => number, maxFrames: number): Pagination {
  const placements: Placement[] = [];
  const relaxations: Relaxation[] = [];
  let frame = 0;
  let used = 0;
  let atTop = true;

  const splitsWell = (b: FlowBlock) => b.splittable && b.units.length >= ORPHANS + WIDOWS;
  /** The least of block i that must share a frame with whatever keeps with it, computed back to front. */
  const minLead: number[] = new Array(blocks.length).fill(0);
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i]!;
    minLead[i] =
      b.keepWithNext && i + 1 < blocks.length
        ? sum(b.units) + blocks[i + 1]!.gapBeforeUm + minLead[i + 1]!
        : splitsWell(b)
          ? sum(b.units, 0, ORPHANS)
          : sum(b.units);
  }
  const newFrame = () => {
    frame++;
    used = 0;
    atTop = true;
  };
  const put = (block: number, from: number, to: number, gap: number) => {
    placements.push({ frame, block, from, to, yUm: used + gap });
    used += gap + sum(blocks[block]!.units, from, to);
    atTop = false;
  };

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    let from = 0;
    let continued = false;
    while (from < b.units.length || (b.units.length === 0 && !continued)) {
      if (frame >= maxFrames) {
        const framesUsed = placements.reduce((most, p) => Math.max(most, p.frame + 1), 0);
        return { placements, framesUsed, overflow: { block: i, unit: from }, relaxations };
      }
      const height = frameHeight(frame);
      const room = height - used;
      const gap = atTop || continued ? 0 : b.gapBeforeUm;
      const rest = sum(b.units, from);
      if (b.units.length === 0) {
        put(i, 0, 0, 0);
        break;
      }
      if (b.keepWithNext && !continued) {
        const need = gap + rest + (i + 1 < blocks.length ? blocks[i + 1]!.gapBeforeUm + minLead[i + 1]! : 0);
        if (need > room && !atTop) {
          newFrame();
          continue;
        }
        if (need > room) relaxations.push({ block: i, rule: 'keep-with-next' });
      }
      if (gap + rest <= room) {
        put(i, from, b.units.length, gap);
        break;
      }
      // Lines that fit in this frame.
      let fit = 0;
      let filled = gap;
      while (from + fit < b.units.length && filled + b.units[from + fit]! <= room) filled += b.units[from + fit++]!;
      if (splitsWell(b)) {
        const remaining = b.units.length - from;
        let k = Math.min(fit, remaining - WIDOWS);
        const lead = continued ? 1 : ORPHANS;
        if (k >= lead) {
          put(i, from, from + k, gap);
          from += k;
          continued = true;
          newFrame();
          continue;
        }
        if (!atTop) {
          newFrame();
          continue;
        }
        k = Math.max(1, fit);
        relaxations.push({ block: i, rule: 'widows-orphans' });
        put(i, from, from + k, gap);
        from += k;
        continued = true;
        newFrame();
        continue;
      }
      if (!atTop) {
        newFrame();
        continue;
      }
      // An unsplittable or short block taller than an empty frame.
      if (b.splittable && fit > 0) {
        relaxations.push({ block: i, rule: 'keep-together' });
        put(i, from, from + fit, gap);
        from += fit;
        continued = true;
        newFrame();
        continue;
      }
      relaxations.push({ block: i, rule: 'keep-together' });
      put(i, from, b.units.length, gap);
      break;
    }
  }
  const framesUsed = placements.reduce((most, p) => Math.max(most, p.frame + 1), 0);
  return { placements, framesUsed, overflow: null, relaxations };
}
