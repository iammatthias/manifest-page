/**
 * Colour arithmetic for a publication's look (DESIGN.md section 28): the ground Studio suggests for a
 * picked accent, the ink a ground carries, and the accent moved in lightness until it is readable
 * on the ground in front of it. Everything works in OKLCH (Björn Ottosson's OKLab, 2020) and is
 * deterministic: the same hex in gives the same hex out. test/fixtures/colour.json pins the output.
 *
 * Only the accent and the ground colour are signed. Nothing here is part of the link format: a
 * reader that computed a slightly different ink or shade would still show the signed colours.
 */
import { contrastRatio, type Accent, type PaletteTokens, type Scheme } from './branding';

export type Lch = { l: number; c: number; h: number };
export type Ground = PaletteTokens & { readonly scheme: Scheme };

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function toOklch(hex: Accent): Lch {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = toLinear(((n >> 16) & 255) / 255), g = toLinear(((n >> 8) & 255) / 255), b = toLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

function linearOf({ l: L, c, h }: Lch): [number, number, number] {
  const A = c * Math.cos((h * Math.PI) / 180), B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

const inGamut = (rgb: readonly number[]) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);

/** The sRGB hex of an OKLCH colour. A colour outside sRGB keeps its lightness and hue and loses chroma until it fits. */
export function fromOklch(lch: Lch): Accent {
  const want = { ...lch, l: Math.min(1, Math.max(0, lch.l)) };
  let rgb = linearOf(want);
  if (!inGamut(rgb)) {
    let lo = 0, hi = want.c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(linearOf({ ...want, c: mid }))) lo = mid; else hi = mid;
    }
    rgb = linearOf({ ...want, c: lo });
  }
  const byte = (v: number) => Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, '0');
  return `#${rgb.map(byte).join('').toUpperCase()}`;
}

/** Whether dark marks are what reads on this ground. */
const wantsDarkMarks = (bg: Accent) => contrastRatio('#000000', bg) >= contrastRatio('#FFFFFF', bg);

/**
 * The picked colour, readable on `bg`: unchanged when it already reaches `min`, else the same hue
 * moved in lightness (towards black on a light ground, towards white on a dark one) by the least
 * amount that reaches `min`. Chroma is kept where sRGB has it.
 */
export function adjust(colour: Accent, bg: Accent, min: number): Accent {
  if (contrastRatio(colour, bg) >= min) return colour;
  const from = toOklch(colour);
  const end = wantsDarkMarks(bg) ? 0 : 1;
  let pass = end, fail = from.l;
  for (let i = 0; i < 20; i++) {
    const mid = (pass + fail) / 2;
    if (contrastRatio(fromOklch({ ...from, l: mid }), bg) >= min) pass = mid; else fail = mid;
  }
  return fromOklch({ ...from, l: pass });
}

/** The colour of text set on a block filled with `fill`: the better of the two given, else black or white. */
export function onFill(fill: Accent, candidates: readonly Accent[]): Accent {
  const best = (list: readonly Accent[]) => list.reduce((a, b) => (contrastRatio(b, fill) > contrastRatio(a, fill) ? b : a));
  const own = best(candidates);
  return contrastRatio(own, fill) >= 4.5 ? own : best(['#000000', '#FFFFFF']);
}

/**
 * Ink, small text and border for a background. Ink is at least 7:1 and small text at least 6:1 (8:1 on
 * a dark ground) whenever the background allows it; on a mid-tone that allows neither they are black
 * or white, which is at least 4.58:1 on any colour.
 */
export function tonesFor(bg: Accent): Ground {
  const { c, h } = toOklch(bg);
  const light = wantsDarkMarks(bg);
  // A ground with no chroma has no hue to hand on, so its tones are grey too.
  const tone = (l: number, chroma: number) => fromOklch({ l, c: c < 0.003 ? 0 : Math.min(chroma, c * 1.5), h });
  return {
    scheme: light ? 'light' : 'dark',
    background: bg,
    foreground: adjust(tone(light ? 0.22 : 0.945, 0.03), bg, 7),
    muted: adjust(tone(light ? 0.47 : 0.78, 0.03), bg, light ? 6 : 8),
    border: tone(light ? 0.66 : 0.54, 0.035),
  };
}

/**
 * The Tint rule: the ground takes the accent's hue, a tenth of its chroma up to a cap (the chroma of
 * the paper ground), and a fixed lightness per scheme. A grey accent gives a grey ground; no hue is
 * invented for a colour that has none. It is Studio's suggestion, not a rule of the format.
 */
const TINT = { light: { l: 0.955, cap: 0.013 }, dark: { l: 0.2, cap: 0.012 } } as const;
const TINT_SHARE = 0.1;

/** The ground Studio suggests for an accent, in one scheme. */
export function deriveGround(accent: Accent, scheme: Scheme): Ground {
  const from = toOklch(accent);
  const { l, cap } = TINT[scheme];
  return tonesFor(fromOklch({ l, c: Math.min(cap, from.c * TINT_SHARE), h: from.h }));
}

/**
 * A ground from a colour the person chose. A mid-tone cannot carry 7:1 text in any ink, so its
 * lightness moves away from the middle until ink reaches 7:1; hue and chroma stay.
 */
export function groundFromColour(colour: Accent): Ground {
  const from = toOklch(colour);
  const step = from.l >= 0.6 ? 0.005 : -0.005;
  for (let l = from.l; l >= 0 && l <= 1; l += step) {
    const ground = tonesFor(fromOklch({ ...from, l }));
    if (contrastRatio(ground.foreground, ground.background) >= 7 && contrastRatio(ground.muted, ground.background) >= 4.5) return ground;
  }
  return tonesFor(step > 0 ? '#FFFFFF' : '#000000');
}

/** The same ground in the other scheme: hue kept, chroma held to what a ground carries, lightness set to the scheme's. */
export function counterpartOf(ground: Ground): Ground {
  const from = toOklch(ground.background);
  const to = TINT[ground.scheme === 'light' ? 'dark' : 'light'];
  return tonesFor(fromOklch({ l: to.l, c: Math.min(from.c, to.cap), h: from.h }));
}

/**
 * The colour of a filled block (a cover, a band). The picked colour as is when it stands apart
 * from the ground (OKLab distance of 0.1 or more), else the adjusted shade, so a near-white pick
 * on a light ground still shows.
 */
export function fillFor(colour: Accent, bg: Accent): Accent {
  const a = toOklch(colour), b = toOklch(bg);
  const rad = Math.PI / 180;
  const distance = Math.hypot(a.l - b.l, a.c * Math.cos(a.h * rad) - b.c * Math.cos(b.h * rad), a.c * Math.sin(a.h * rad) - b.c * Math.sin(b.h * rad));
  return distance >= 0.1 ? colour : adjust(colour, bg, 4.5);
}

/**
 * How a picked accent is shown on a ground. There is one adjusted shade, the picked hue at 4.5:1.
 * Text takes it when the picked colour is under 4.5:1; rules, the drop cap, the sun and images
 * take it when the picked colour is under 3:1.
 */
export type Shades = { readonly text: Accent; readonly mark: Accent; readonly fill: Accent; readonly onFill: Accent };
export function shadesFor(colour: Accent, ground: Pick<PaletteTokens, 'background' | 'foreground'>): Shades {
  const picked = contrastRatio(colour, ground.background);
  const adjusted = adjust(colour, ground.background, 4.5);
  const fill = fillFor(colour, ground.background);
  return { text: picked >= 4.5 ? colour : adjusted, mark: picked >= 3 ? colour : adjusted, fill, onFill: onFill(fill, [ground.background, ground.foreground]) };
}
