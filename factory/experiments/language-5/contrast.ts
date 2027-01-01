/**
 * The contrast of every pair a direction's rules depend on, computed from directions.ts in both
 * schemes: text at 4.5:1, an edge with meaning at 3:1. A translucent colour is laid over the fill it
 * sits on first. Writes shots/contrast.json for build.ts and prints the pairs that fail.
 * Run: bun factory/experiments/language-5/contrast.ts
 */
import { join } from 'node:path';
import { DIRECTIONS, type Direction } from './directions';

type Rgba = [number, number, number, number];

function parse(colour: string): Rgba {
  if (colour === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{6})$/i.exec(colour);
  if (hex) return [parseInt(hex[1]!.slice(0, 2), 16), parseInt(hex[1]!.slice(2, 4), 16), parseInt(hex[1]!.slice(4, 6), 16), 1];
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(colour);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4])];
  throw new Error(`cannot read ${colour}`);
}

const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Rgba;
const channel = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgba) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
export const ratio = (a: Rgba, b: Rgba) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** [what, foreground token, the fills it sits on from the page up, the least it must reach] */
const PAIRS: [string, string, string[], number][] = [
  ['Ink on the ground', '--mp-ink', ['--mp-ground'], 4.5],
  ['Ink on a panel', '--mp-ink', ['--mp-sunken'], 4.5],
  ['Ink on a secondary', '--mp-ink', ['--mp-ground', '--mp-paper'], 4.5],
  ['Ink on a secondary on a panel', '--mp-ink', ['--mp-sunken', '--mp-paper'], 4.5],
  ['Ink on a secondary, hovered', '--mp-ink', ['--mp-ground', '--mp-paper-hover'], 4.5],
  ['Ink on a secondary, pressed', '--mp-ink', ['--mp-ground', '--mp-paper-pressed'], 4.5],
  ['Ink on a sheet', '--mp-ink', ['--mp-paper-sheet'], 4.5],
  ['Ink on a part in a bar, pressed', '--mp-ink', ['--mp-ground', '--mp-paper', '--mp-tint-strong'], 4.5],
  ['Ink on a field', '--mp-ink', ['--mp-field'], 4.5],
  ['Muted on the ground', '--mp-ink-muted', ['--mp-ground'], 4.5],
  ['Muted on a panel', '--mp-ink-muted', ['--mp-sunken'], 4.5],
  ['Muted on a sheet', '--mp-ink-muted', ['--mp-paper-sheet'], 4.5],
  ['Muted on a secondary', '--mp-ink-muted', ['--mp-ground', '--mp-paper'], 4.5],
  ['Muted on a part in a bar, hovered', '--mp-ink-muted', ['--mp-ground', '--mp-paper', '--mp-tint'], 4.5],
  ['Danger on the ground', '--mp-danger', ['--mp-ground'], 4.5],
  ['Danger on a sheet', '--mp-danger', ['--mp-paper-sheet'], 4.5],
  ['Danger on a secondary', '--mp-danger', ['--mp-ground', '--mp-paper'], 4.5],
  ['Danger on a secondary, pressed', '--mp-danger', ['--mp-ground', '--mp-paper-pressed'], 4.5],
  ['Success on the ground', '--mp-success', ['--mp-ground'], 4.5],
  ['Success on a sheet', '--mp-success', ['--mp-paper-sheet'], 4.5],
  ['Primary label, rest', 'primaryLabel', ['--mp-ink-paper'], 4.5],
  ['Primary label, hovered', 'primaryLabel', ['--mp-ink-paper-hover'], 4.5],
  ['Primary label, pressed in a bar', 'primaryLabel', ['--mp-ink-flat-pressed'], 4.5],
  ['Chosen view’s label on ink', '--mp-ground', ['--mp-ink'], 4.5],
  ['Field edge on the ground', '--mp-field-edge', ['--mp-ground'], 3],
  ['Field edge on a panel', '--mp-field-edge', ['--mp-sunken'], 3],
  ['Field edge on a sheet', '--mp-field-edge', ['--mp-paper-sheet'], 3],
  ['Field edge on its fill', '--mp-field-edge', ['--mp-field'], 3],
  ['Disabled dashed edge on the ground', '--mp-edge', ['--mp-ground'], 3],
  ['Disabled dashed edge on a sheet', '--mp-edge', ['--mp-paper-sheet'], 3],
  ['Focus ring on the ground', '--mp-focus', ['--mp-ground'], 3],
  ['Focus ring on a panel', '--mp-focus', ['--mp-sunken'], 3],
  ['Focus ring on a sheet', '--mp-focus', ['--mp-paper-sheet'], 3],
  ['Primary against the ground', '--mp-ink-paper', ['--mp-ground'], 3],
  ['Primary against a sheet', '--mp-ink-paper', ['--mp-paper-sheet'], 3],
];

export interface Measured {
  what: string;
  need: number;
  light: number;
  dark: number;
}

export function measure(d: Direction): Measured[] {
  const colour = (token: string, scheme: 0 | 1) => parse(token === 'primaryLabel' ? d.primaryLabel[scheme] : d.colours[token]![scheme]);
  return PAIRS.map(([what, fg, fills, need]) => {
    const [light, dark] = ([0, 1] as const).map((scheme) => {
      const under = fills.map((f) => colour(f, scheme)).reduce((below, top) => over(top, below));
      return ratio(over(colour(fg, scheme), under), under);
    }) as [number, number];
    return { what, need, light, dark };
  });
}

if (import.meta.main) {
  const all = Object.fromEntries(DIRECTIONS.map((d) => [d.key, measure(d)]));
  await Bun.write(join(import.meta.dir, 'shots', 'contrast.json'), JSON.stringify(all, null, 1));
  let failed = 0;
  for (const d of DIRECTIONS)
    for (const m of all[d.key]!)
      for (const scheme of ['light', 'dark'] as const)
        if (m[scheme] < m.need) {
          failed++;
          console.log(`FAIL ${d.name}: ${m.what}, ${scheme}: ${m[scheme].toFixed(2)} < ${m.need}`);
        }
  console.log(failed ? `${failed} pairs fail` : 'every pair passes in every direction');
}
