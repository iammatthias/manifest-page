import { decodeBase64Url, sha256 } from '@manifest/protocol';
import { isHash } from './policy';
import type { Hash } from './tree';

/**
 * The branding catalog: CONTENT.md MP-CNT-006 as widened by factory/amendments.md (2026-11-23) and
 * DESIGN.md section 28. The first three grounds, three typefaces and two layouts are the spec's, in
 * the spec tables' order; `defaultBranding` picks only among those.
 */
export const PALETTE_ORDER = ['paper', 'night', 'newsprint', 'wheat', 'sage', 'mist', 'clay', 'dusk', 'deep', 'ember'] as const;
export const TYPEFACE_ORDER = ['serif', 'sans', 'mono', 'display', 'book', 'gazette'] as const;
export const LAYOUT_ORDER = ['column', 'folio', 'broadsheet', 'margin', 'cover', 'chapbook', 'card', 'letter'] as const;

/** A named ground. */
export type GroundName = (typeof PALETTE_ORDER)[number];
export type Typeface = (typeof TYPEFACE_ORDER)[number];
export type Layout = (typeof LAYOUT_ORDER)[number];
export type Scheme = 'light' | 'dark';

/** An uppercase six-digit RGB color such as "#B53F39". Never interpreted as CSS syntax. */
export type Accent = `#${string}`;

/** What `palette` signs: a named ground, or the ground's own colour. */
export type Palette = GroundName | Accent;

export type Branding = {
  readonly version: 1;
  readonly palette: Palette;
  readonly typeface: Typeface;
  readonly layout: Layout;
  readonly accent: Accent;
  readonly publisherMark: boolean;
};

export type PaletteTokens = { readonly background: Accent; readonly foreground: Accent; readonly muted: Accent; readonly border: Accent };
/** A named ground also says which scheme it is and which named ground stands for it in the other scheme. */
export type NamedGround = PaletteTokens & { readonly scheme: Scheme; readonly counterpart: GroundName };

export const PALETTES: Readonly<Record<GroundName, NamedGround>> = {
  paper: { background: '#F4F0E6', foreground: '#1C1B18', muted: '#56534C', border: '#9D9789', scheme: 'light', counterpart: 'night' },
  night: { background: '#121615', foreground: '#ECEFE9', muted: '#B4BDB6', border: '#647268', scheme: 'dark', counterpart: 'paper' },
  newsprint: { background: '#FCFCF7', foreground: '#202020', muted: '#585858', border: '#999990', scheme: 'light', counterpart: 'night' },
  wheat: { background: '#EFE3C8', foreground: '#2A2212', muted: '#5A4E36', border: '#9C8E6C', scheme: 'light', counterpart: 'dusk' },
  sage: { background: '#E4EADF', foreground: '#1B241D', muted: '#4B564C', border: '#869385', scheme: 'light', counterpart: 'night' },
  mist: { background: '#E4EBF2', foreground: '#18212B', muted: '#495665', border: '#8493A3', scheme: 'light', counterpart: 'deep' },
  clay: { background: '#F2E2D8', foreground: '#2B1C16', muted: '#604D46', border: '#A38D84', scheme: 'light', counterpart: 'ember' },
  dusk: { background: '#1A1815', foreground: '#F5F3F0', muted: '#B8B1A7', border: '#7A7266', scheme: 'dark', counterpart: 'wheat' },
  deep: { background: '#121926', foreground: '#E8EDF5', muted: '#ADB8C9', border: '#62708A', scheme: 'dark', counterpart: 'mist' },
  ember: { background: '#221512', foreground: '#F4EAE3', muted: '#C6B3A9', border: '#806A60', scheme: 'dark', counterpart: 'clay' },
};

/** Font stacks, every one the platform's own: no page fetches a face. `oldstyle` is the book serif each system has (Noto Serif where it has none). */
export const FONT_STACKS = {
  georgia: 'Georgia, Times New Roman, serif',
  system: 'system-ui, sans-serif',
  mono: 'ui-monospace, monospace',
  oldstyle: 'Iowan Old Style, Palatino Linotype, Palatino, Book Antiqua, Georgia, serif',
} as const;
export type FontName = keyof typeof FONT_STACKS;

/** A typeface is a pairing: a face for the title and headings, a face for the text, and the title's weight. */
export type TypefaceTokens = { readonly heading: FontName; readonly body: FontName; readonly titleWeight: number };

export const TYPEFACES: Readonly<Record<Typeface, TypefaceTokens>> = {
  serif: { heading: 'georgia', body: 'georgia', titleWeight: 400 },
  sans: { heading: 'system', body: 'system', titleWeight: 600 },
  mono: { heading: 'mono', body: 'mono', titleWeight: 500 },
  display: { heading: 'oldstyle', body: 'system', titleWeight: 400 },
  book: { heading: 'oldstyle', body: 'georgia', titleWeight: 400 },
  gazette: { heading: 'system', body: 'georgia', titleWeight: 700 },
};

export type LayoutTokens = {
  /** The text column's width in em of the body size. */
  readonly measure: number;
  readonly lineHeight: number;
  /** Where the head sits on the column. */
  readonly align: 'start' | 'center';
  /** How the page is built: letter signs the name at the end, broadsheet groups the body into runs between headings. */
  readonly structure: 'plain' | 'letter' | 'runs';
};

export const LAYOUTS: Readonly<Record<Layout, LayoutTokens>> = {
  column: { measure: 30, lineHeight: 1.65, align: 'start', structure: 'plain' },
  folio: { measure: 32, lineHeight: 1.6, align: 'center', structure: 'plain' },
  broadsheet: { measure: 31, lineHeight: 1.55, align: 'start', structure: 'runs' },
  margin: { measure: 31, lineHeight: 1.65, align: 'start', structure: 'plain' },
  cover: { measure: 31, lineHeight: 1.65, align: 'start', structure: 'plain' },
  chapbook: { measure: 30, lineHeight: 1.6, align: 'center', structure: 'plain' },
  card: { measure: 30, lineHeight: 1.6, align: 'start', structure: 'plain' },
  letter: { measure: 31, lineHeight: 1.7, align: 'start', structure: 'letter' },
};

export const MIN_SIDE_PADDING_PX = 16;
/** The local reader text-size preference, in integer percent. */
export const READER_SIZE_PERCENT = { min: 80, max: 200 } as const;
export const TEXT_ACCENT_MINIMUM_CONTRAST = 4.5;

const ACCENT_PATTERN = /^#[0-9A-F]{6}$/;
const BRANDING_KEYS = ['version', 'palette', 'typeface', 'layout', 'accent', 'publisherMark'] as const;

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

export const isColour = (value: unknown): value is Accent => typeof value === 'string' && ACCENT_PATTERN.test(value);
export const isGroundName = (value: unknown): value is GroundName => isOneOf(PALETTE_ORDER, value);

/** Strictly parses an untrusted branding object: exactly the six fields, each in its catalog. */
export function parseBranding(value: unknown): { ok: true; branding: Branding } | { ok: false; field: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, field: '' };
  const record = value as Record<string, unknown>;
  const extra = Object.keys(record).find((key) => !(BRANDING_KEYS as readonly string[]).includes(key));
  if (extra !== undefined) return { ok: false, field: extra };
  const { version, palette, typeface, layout, accent, publisherMark } = record;
  if (version !== 1) return { ok: false, field: 'version' };
  if (!isGroundName(palette) && !isColour(palette)) return { ok: false, field: 'palette' };
  if (!isOneOf(TYPEFACE_ORDER, typeface)) return { ok: false, field: 'typeface' };
  if (!isOneOf(LAYOUT_ORDER, layout)) return { ok: false, field: 'layout' };
  if (!isColour(accent)) return { ok: false, field: 'accent' };
  if (typeof publisherMark !== 'boolean') return { ok: false, field: 'publisherMark' };
  return { ok: true, branding: { version, palette, typeface, layout, accent, publisherMark } };
}

const hex = (byte: number) => byte.toString(16).toUpperCase().padStart(2, '0');

/** The spec's own catalog (MP-CNT-006). `defaultBranding` indexes these, so a wider catalog never moves a default. */
const SPEC_PALETTES = ['paper', 'night', 'newsprint'] as const;
const SPEC_TYPEFACES = ['serif', 'sans', 'mono'] as const;
const SPEC_LAYOUTS = ['column', 'folio'] as const;

/**
 * MP-CNT-007 default: SHA-256 of "manifest:branding:1", NUL, and the raw 32-byte
 * publicationId picks palette, typeface, layout and accent. publisherMark defaults to true.
 */
export async function defaultBranding(publicationId: Hash): Promise<Branding> {
  if (!isHash(publicationId)) throw new RangeError('publicationId must be a full hash');
  const prefix = new TextEncoder().encode('manifest:branding:1\u0000');
  const input = new Uint8Array(prefix.length + 32);
  input.set(prefix);
  input.set(decodeBase64Url(publicationId), prefix.length);
  const digest = await sha256(input);
  const byte = (index: number) => digest[index]!;
  return {
    version: 1,
    palette: SPEC_PALETTES[byte(0) % 3]!,
    typeface: SPEC_TYPEFACES[byte(1) % 3]!,
    layout: SPEC_LAYOUTS[byte(2) % 2]!,
    accent: `#${hex(byte(3))}${hex(byte(4))}${hex(byte(5))}`,
    publisherMark: true,
  };
}

function relativeLuminance(color: Accent): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG 2 contrast ratio between two #RRGGBB colors, from 1 to 21. */
export function contrastRatio(a: Accent, b: Accent): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
