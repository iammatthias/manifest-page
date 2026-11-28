/**
 * A publication's branding resolved into the colours a surface draws (DESIGN.md section 28). The
 * reader, Studio's previews and the print page all go through here, so they agree.
 */
import { PALETTES, isGroundName, type Accent, type Branding, type GroundName, type Layout, type Palette, type Scheme, type Typeface } from './branding';
import { counterpartOf, shadesFor, tonesFor, type Ground, type Shades } from './colour';

/** What the reader asked for: the publication's own ground, or a light or dark one. */
export type ColorMode = 'publication' | 'light' | 'dark';

/** A ground as shown. `name` is the catalog name when it has one. */
export type ShownGround = Ground & { readonly name: GroundName | null };

/**
 * The ground a `palette` value names. A signed colour is shown exactly as signed, with the ink that
 * reads best on it; Studio only signs a colour whose ink reaches 7:1.
 */
export function groundOf(palette: Palette): ShownGround {
  if (isGroundName(palette)) {
    const { background, foreground, muted, border, scheme } = PALETTES[palette];
    return { name: palette, background, foreground, muted, border, scheme };
  }
  return { name: null, ...tonesFor(palette) };
}

/** The ground in front of the reader: the publication's own, or its counterpart when the reader asked for the other scheme. */
export function groundShown(palette: Palette, mode: ColorMode = 'publication'): ShownGround {
  const own = groundOf(palette);
  if (mode === 'publication' || mode === own.scheme) return own;
  return own.name === null ? { name: null, ...counterpartOf(own) } : groundOf(PALETTES[own.name].counterpart);
}

export type ResolvedLook = {
  readonly ground: ShownGround;
  readonly typeface: Typeface;
  readonly layout: Layout;
  /** The accent as each use shows it on `ground`. */
  readonly accent: Shades;
};

/** Everything a surface needs to draw `branding`, on the ground the reader asked for. */
export function resolveLook(branding: Pick<Branding, 'palette' | 'typeface' | 'layout' | 'accent'>, mode: ColorMode = 'publication'): ResolvedLook {
  const ground = groundShown(branding.palette, mode);
  return { ground, typeface: branding.typeface, layout: branding.layout, accent: shadesFor(branding.accent, ground) };
}

const PAPER = { background: '#FFFFFF', foreground: '#000000' } as const;
/** The accent on white paper (A4): as picked when it has 3:1 against white, else the same hue at 4.5:1. */
export const accentOnPaper = (accent: Accent): Accent => shadesFor(accent, PAPER).mark;

export type { Scheme };
