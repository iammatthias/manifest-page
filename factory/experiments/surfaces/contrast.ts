/**
 * Contrast for the surface study, in both schemes. Two kinds of figure:
 *   computed: each direction's own colours read from its CSS file (light-dark() pairs, rgb() with alpha
 *     composited over what lies under it, color-mix() in oklab), WCAG ratio;
 *   measured: from the states strip's pixels (shots/states-*.png, 2x), the field's edge and the
 *     secondary's and the bar's lower edge at rest, against the ground beside them.
 * Text needs 4.5:1. An edge that carries meaning needs 3:1: a field's boundary, a chosen or on part's
 * mark, a switch's slot and knob, a focused field's edge. A button's or a bar's edge carries none (its
 * label says it is a button), so its figure is reported, not required.
 * Run (after shots.ts): bun factory/experiments/surfaces/contrast.ts
 */
import { join } from 'node:path';
import { DIRECTIONS, type Direction } from './overlay';

type Rgba = [number, number, number, number];
type Scheme = 'light' | 'dark';
const here = import.meta.dir;

const tokens = await Bun.file(join(here, '../../../packages/brand/src/tokens.css')).text();

/** The `--name: light-dark(a, b)` declarations of a stylesheet, split by scheme. */
function declarations(css: string): Record<Scheme, Record<string, string>> {
  const out: Record<Scheme, Record<string, string>> = { light: {}, dark: {} };
  for (const m of css.matchAll(/(--[\w-]+):\s*light-dark\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\);/g)) {
    let depth = 0;
    let cut = -1;
    for (let i = 0; i < m[2]!.length; i++) {
      const c = m[2]![i];
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (c === ',' && depth === 0) {
        cut = i;
        break;
      }
    }
    out.light[m[1]!] = m[2]!.slice(0, cut).trim();
    out.dark[m[1]!] = m[2]!.slice(cut + 1).trim();
  }
  return out;
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const unlin = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function toOklab([r, g, b]: Rgba): [number, number, number] {
  const [R, G, B] = [r, g, b].map((v) => lin(v / 255));
  const l = Math.cbrt(0.4122214708 * R! + 0.5363325363 * G! + 0.0514459929 * B!);
  const m = Math.cbrt(0.2119034982 * R! + 0.6806995451 * G! + 0.1073969566 * B!);
  const s = Math.cbrt(0.0883024619 * R! + 0.2817188376 * G! + 0.6299787005 * B!);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]: [number, number, number]): Rgba {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return [...rgb.map((v) => Math.round(Math.min(1, Math.max(0, unlin(v))) * 255)), 1] as Rgba;
}

/** A colour from the forms these files use: #hex, rgb(r g b / a), white, var(--x), color-mix(in oklab, x, y n%). */
function parse(value: string, vars: Record<string, string>): Rgba {
  value = value.trim();
  const v = value.match(/^var\((--[\w-]+)\)$/);
  if (v) return parse(vars[v[1]!] ?? (() => { throw new Error(`no ${v[1]}`); })(), vars);
  if (value === 'white') return [255, 255, 255, 1];
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as Rgba;
  const rgb = value.match(/^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  const mix = value.match(/^color-mix\(in oklab, (.+), (.+?) (\d+)%\)$/);
  if (mix) {
    const [a, b, p] = [toOklab(parse(mix[1]!, vars)), toOklab(parse(mix[2]!, vars)), Number(mix[3]) / 100];
    return fromOklab([0, 1, 2].map((i) => a[i]! * (1 - p) + b[i]! * p) as [number, number, number]);
  }
  throw new Error(`cannot read colour ${value}`);
}

const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => Math.round(top[i]! * top[3] + under[i]! * (1 - top[3]))).concat(1) as Rgba;
const luminance = ([r, g, b]: Rgba) => 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255);
const ratio = (a: Rgba, b: Rgba) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

interface Pair {
  what: string;
  fg: string;
  bg: string;
  under?: string;
  need: number;
}

/** The pairs each direction is judged by. A `bg` with alpha lies on `under` (the ground unless named). */
const PAIRS: Record<Direction, Pair[]> = {
  a: [
    { what: 'text on a standing part', fg: '--mp-ink', bg: '--sa-raised', need: 4.5 },
    { what: 'muted text on a standing part', fg: '--mp-ink-muted', bg: '--sa-raised', need: 4.5 },
    { what: 'text on a pressed part', fg: '--mp-ink', bg: '--sa-pressed', need: 4.5 },
    { what: 'text on a pressed control in a bar', fg: '--mp-ink', bg: '--sa-tint-strong', under: '--sa-raised', need: 4.5 },
    { what: 'text on a pressed primary in a bar', fg: '--mp-ink', bg: '--sa-tint-press', under: '--sa-raised', need: 4.5 },
    { what: 'muted text on a pressed part', fg: '--mp-ink-muted', bg: '--sa-pressed', need: 4.5 },
    { what: 'danger text on a standing part', fg: '--mp-danger', bg: '--sa-raised', need: 4.5 },
    { what: 'chosen view in a bar: words on ink', fg: '--mp-ground', bg: '--mp-ink', need: 4.5 },
    { what: 'field edge against the ground (meaning)', fg: '--sa-field-edge', bg: '--mp-ground', need: 3 },
    { what: 'field edge against its fill (meaning)', fg: '--sa-field-edge', bg: '--sa-field', need: 3 },
    { what: 'field edge on a sheet (meaning)', fg: '--sa-field-edge', bg: '--sa-raised', need: 3 },
    { what: 'chosen card ink edge against the ground (meaning)', fg: '--mp-ink', bg: '--mp-ground', need: 3 },
    { what: 'switch knob against its slot (meaning)', fg: '--sa-field-edge', bg: '--sa-field', need: 3 },
    { what: 'primary ink edge, lower half, against the ground', fg: '--sa-ink-bottom', bg: '--mp-ground', need: 0 },
    { what: 'button edge, lower half, against the ground', fg: '--sa-bottom', bg: '--mp-ground', need: 0 },
    { what: 'button edge, upper half, against the ground', fg: '--sa-top', bg: '--mp-ground', need: 0 },
  ],
  b: [
    { what: 'text on paper, top of the gradient', fg: '--mp-ink', bg: '--sb-top', need: 4.5 },
    { what: 'text on paper, foot of the gradient', fg: '--mp-ink', bg: '--sb-bottom', need: 4.5 },
    { what: 'muted text on paper, foot', fg: '--mp-ink-muted', bg: '--sb-bottom', need: 4.5 },
    { what: 'text on pressed paper', fg: '--mp-ink', bg: '--sb-press-top', need: 4.5 },
    { what: 'primary words on ink, top', fg: '--mp-ground', bg: '--sb-ink-top', need: 4.5 },
    { what: 'primary words on ink, foot', fg: '--mp-ground', bg: '--sb-ink-bottom', need: 4.5 },
    { what: 'primary words on ink under the pointer (in a bar, the palest)', fg: '--mp-ground', bg: 'color-mix(in oklab, var(--sb-ink-bottom), var(--mp-ground) 14%)', need: 4.5 },
    { what: 'primary words on ink pressed (in a bar)', fg: '--mp-ground', bg: 'color-mix(in oklab, var(--sb-ink-bottom), var(--mp-ground) 24%)', need: 4.5 },
    { what: 'primary words on ink under the pointer (alone), top', fg: '--mp-ground', bg: 'color-mix(in oklab, var(--sb-ink-top), var(--mp-ground) 10%)', need: 4.5 },
    { what: 'danger text on paper, foot', fg: '--mp-danger', bg: '--sb-bottom', need: 4.5 },
    { what: 'text on a pressed control in a bar', fg: '--mp-ink', bg: '--sb-tint-strong', under: '--sb-bottom', need: 4.5 },
    { what: 'field edge against the ground (meaning)', fg: '--sb-field-edge', bg: '--mp-ground', need: 3 },
    { what: 'field edge against its fill (meaning)', fg: '--sb-field-edge', bg: '--sb-field', need: 3 },
    { what: 'field edge on a sheet (meaning)', fg: '--sb-field-edge', bg: '--sb-top', need: 3 },
    { what: 'chosen card ink edge against pressed paper (meaning)', fg: '--mp-ink', bg: '--sb-press-top', need: 3 },
    { what: 'switch slot edge against the ground (meaning)', fg: '--sb-field-edge', bg: '--mp-ground', need: 3 },
    { what: 'paper contact line against the ground', fg: '--sb-contact', bg: '--mp-ground', need: 0 },
  ],
  c: [
    { what: 'text on a tone over the ground', fg: '--mp-ink', bg: '--sc-tone', need: 4.5 },
    { what: 'text on a pressed tone', fg: '--mp-ink', bg: '--sc-tone-press', need: 4.5 },
    { what: 'text on a tone over a panel', fg: '--mp-ink', bg: '--sc-tone', under: '--mp-sunken', need: 4.5 },
    { what: 'muted text on sheet glass (over bare ground only)', fg: '--mp-ink-muted', bg: '--sc-glass-sheet', need: 4.5 },
    { what: 'text on bar glass (over bare ground only)', fg: '--mp-ink', bg: '--sc-glass', need: 4.5 },
    { what: 'primary words on ink', fg: '--mp-ground', bg: '--mp-ink', need: 4.5 },
    { what: 'primary words on ink under the pointer', fg: '--mp-ground', bg: 'color-mix(in oklab, var(--mp-ink), var(--mp-ground) 14%)', need: 4.5 },
    { what: 'primary words on ink pressed', fg: '--mp-ground', bg: 'color-mix(in oklab, var(--mp-ink), var(--mp-ground) 26%)', need: 4.5 },
    { what: 'muted text on a pressed tone', fg: '--mp-ink-muted', bg: '--sc-tone-press', need: 4.5 },
    { what: 'danger text on a tone', fg: '--mp-danger', bg: '--sc-tone', need: 4.5 },
    { what: 'field foot line against the field (meaning)', fg: '--sc-field-edge', bg: '--sc-field', need: 3 },
    { what: 'field foot line against the ground (meaning)', fg: '--sc-field-edge', bg: '--mp-ground', need: 3 },
    { what: 'field foot line on a sheet (meaning)', fg: '--sc-field-edge', bg: '--sc-glass-sheet', need: 3 },
    { what: 'switch slot against the ground (meaning)', fg: '--sc-field-edge', bg: '--mp-ground', need: 3 },
    { what: 'switch knob against its slot (meaning)', fg: '--mp-ground', bg: '--sc-field-edge', need: 3 },
    { what: 'chosen card ink edge against a pressed tone (meaning)', fg: '--mp-ink', bg: '--sc-tone-press', need: 3 },
    { what: 'a tone against the ground (the control’s shape)', fg: '--sc-tone', bg: '--mp-ground', need: 0 },
  ],
};

const lines: string[] = ['# Computed (WCAG ratio; "need 0" is reported, not required)'];
let failures = 0;
for (const key of DIRECTIONS) {
  const own = declarations(tokens + (await Bun.file(join(here, `${key}.css`)).text()));
  for (const scheme of ['light', 'dark'] as const) {
    const vars = own[scheme];
    const colour = (name: string, under?: Rgba): Rgba => {
      const c = parse(name.startsWith('--') ? `var(${name})` : name, vars);
      return c[3] < 1 ? over(c, under ?? parse('var(--mp-ground)', vars)) : c;
    };
    for (const p of PAIRS[key]) {
      const under = p.under ? colour(p.under) : undefined;
      const bg = colour(p.bg, under);
      const fg = colour(p.fg, bg);
      const r = ratio(fg, bg);
      const bad = p.need > 0 && r < p.need;
      if (bad) failures++;
      lines.push(`${key.toUpperCase()} ${scheme.padEnd(5)} ${r.toFixed(2).padStart(6)}:1 ${bad ? 'FAIL' : p.need ? 'ok  ' : '    '} ${p.what}`);
    }
  }
}

/** One column of pixels, as RGB, from a PNG (ImageMagick). */
async function column(path: string, x: number, y0: number, y1: number): Promise<Rgba[]> {
  const out = await new Response(Bun.spawn(['magick', path, '-crop', `1x${y1 - y0}+${x}+${y0}`, '-depth', '8', 'txt:-']).stdout).text();
  return [...out.matchAll(/: \((\d+),(\d+),(\d+)/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3]), 1]);
}

lines.push('', '# Measured from the states strip at 2x (strongest pixel of the edge against the ground 6 px outside it)');
const rects = (await Bun.file(join(here, 'shots/strip-rects.json')).json()) as Record<string, { x: number; y: number; width: number; height: number }>;
for (const key of ['now', ...DIRECTIONS]) {
  for (const scheme of ['light', 'dark'] as const) {
    const path = join(here, `shots/states-${key}-${scheme}.png`);
    const parts: string[] = [];
    for (const [label, edge] of [['Field', 'top'], ['Field', 'bottom'], ['Secondary', 'bottom'], ['Bar', 'bottom']] as const) {
      const r = rects[label]!;
      const x = Math.round((r.x + r.width / 2) * 2);
      const at = Math.round((edge === 'top' ? r.y : r.y + r.height) * 2);
      const px = await column(path, x, at - 16, at + 16);
      const ground = edge === 'top' ? px[0]! : px[px.length - 1]!;
      const best = Math.max(...px.slice(10, 22).map((p) => ratio(p, ground)));
      parts.push(`${label.toLowerCase()} ${edge} ${best.toFixed(2)}`);
    }
    lines.push(`${key.padEnd(3)} ${scheme.padEnd(5)} ${parts.join(', ')}`);
  }
}
lines.push('', failures ? `${failures} required pairs under their minimum` : 'every required pair meets its minimum');
console.log(lines.join('\n'));
await Bun.write(join(here, 'shots/contrast.txt'), `${lines.join('\n')}\n`);
if (failures) process.exitCode = 1;
