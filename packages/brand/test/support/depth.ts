// The arithmetic of depth.css: what colour a control's light and its shadow reach at its edge, so the
// contrast of a boundary made of shadow alone can be stated as a number.
import { contrast, parseColor, readTokens, type Rgba, type Scheme } from './css';

const tokens = readTokens();
export const token = (name: string, scheme: Scheme) => {
  const found = tokens[scheme].get(name);
  if (found === undefined) throw new Error(`--${name} has no ${scheme} value`);
  return found;
};

/** The standard normal distribution's share below z, to within 1e-7. */
export function below(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * k - 1.453152027) * k + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return 0.5 * (1 + Math.sign(z) * erf);
}

const px = (name: string) => Number.parseFloat(token(name, 'light'));
const alpha = (text: string) => Number(/\/\s*([\d.]+)\)$/.exec(text)?.[1] ?? 1);
const solid = (text: string) => parseColor(text.replace(/\s*\/\s*[\d.]+\)$/, ')'));
const over = (top: Rgba, a: number, under: Rgba): Rgba => ({ r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 });

/**
 * How much of a shadow's colour is left `distance` px from the edge it is cast across, on the side it
 * falls: a shadow moved `offset` px and blurred `offset * blurPer` px (a Gaussian of half that).
 */
const cover = (offset: number, blurPer: number, distance: number) => (offset === 0 ? 0 : below((offset - distance) / ((offset * blurPer) / 2)));

export type Pair = 'ordinary' | 'float';
/** A part's place (depth.css): its --mp-depth, and how far its soft pair reaches at depth 1. */
export interface Place {
  depth: number;
  reach: 'mp-reach' | 'mp-reach-small';
}

/** The opacity of one colour's tight and soft layers together, `distance` px past the edge. */
function strength(place: Place, tight: string, soft: string, distance: number): number {
  const size = Math.abs(place.depth);
  const edge = alpha(tight) * cover(Math.min(2, size), 1, distance);
  const wide = alpha(soft) * cover(size * px(place.reach), 2, distance);
  return 1 - (1 - edge) * (1 - wide);
}

const names = (pair: Pair) =>
  pair === 'float' ? { lit: 'mp-float-lit', litEdge: 'mp-float-lit-edge', shade: 'mp-shade', shadeEdge: 'mp-float-shade-edge' } : { lit: 'mp-lit', litEdge: 'mp-lit-edge', shade: 'mp-shade', shadeEdge: 'mp-shade-edge' };

/**
 * The two halves of a control's edge, each as the colour of the pixel nearest the edge (its centre half
 * a pixel away) on a straight side: the lit half and the shaded half. `under` is what they are drawn
 * on: the ground outside a standing control, the control's own face inside a pushed-in one.
 */
export function edge(scheme: Scheme, place: Place, under: Rgba, pair: Pair = 'ordinary'): { lit: Rgba; shade: Rgba } {
  const name = names(pair);
  const lit = strength(place, token(name.litEdge, scheme), token(name.lit, scheme), 0.5);
  const shade = strength(place, token(name.shadeEdge, scheme), token(name.shade, scheme), 0.5);
  return { lit: over(solid(token(name.litEdge, scheme)), lit, under), shade: over(solid(token(name.shadeEdge, scheme)), shade, under) };
}

/** The contrast of each half of the edge against what it is drawn on. */
export function edgeContrast(scheme: Scheme, place: Place, under: Rgba, pair: Pair = 'ordinary'): { lit: number; shade: number } {
  const { lit, shade } = edge(scheme, place, under, pair);
  return { lit: contrast(lit, under), shade: contrast(shade, under) };
}

/** What a pushed-in part draws behind text `inset` px from its top and left edges, and from its bottom and right. */
export function behindText(scheme: Scheme, place: Place, face: Rgba, inset: number): { shaded: Rgba; lit: Rgba } {
  const shade = 1 - (1 - strength(place, token('mp-shade-edge', scheme), token('mp-shade', scheme), inset)) ** 2;
  const lit = 1 - (1 - strength(place, token('mp-lit-edge', scheme), token('mp-lit', scheme), inset)) ** 2;
  return { shaded: over(solid(token('mp-shade-edge', scheme)), shade, face), lit: over(solid(token('mp-lit-edge', scheme)), lit, face) };
}

/** Every place a part takes, as depth.css states it. */
export const PLACES = {
  'secondary, rest': { depth: 1, reach: 'mp-reach' },
  'secondary, hover': { depth: 0.4, reach: 'mp-reach' },
  'secondary, pressed or on': { depth: -1, reach: 'mp-reach' },
  'primary, rest': { depth: 1, reach: 'mp-reach' },
  'primary, hover': { depth: 0.4, reach: 'mp-reach' },
  'primary, pressed': { depth: -1, reach: 'mp-reach' },
  'field': { depth: -1, reach: 'mp-reach' },
  'field, focused': { depth: -2, reach: 'mp-reach' },
  'icon control, hover': { depth: 0.7, reach: 'mp-reach-small' },
  'icon control, pressed or on': { depth: -1, reach: 'mp-reach-small' },
  "switch's knob": { depth: 0.7, reach: 'mp-reach-small' },
  'bar': { depth: 1, reach: 'mp-reach' },
  "field's bar": { depth: -1, reach: 'mp-reach' },
  "field's bar, focused": { depth: -2, reach: 'mp-reach' },
} as const satisfies Record<string, Place>;
