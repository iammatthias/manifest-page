/**
 * The print TextMeasurer: real font metrics and OpenType shaping from fontkit, which is plain
 * JavaScript, so it runs under `script-src 'self'` and gives the same numbers in Bun and every
 * browser. Script and direction are set by the caller's text, never by the host's locale.
 *
 * fontkit returns right-to-left runs in visual order; they are reversed to logical order here.
 * Clusters are rebuilt from each glyph's code points: a ligature spans the characters it
 * draws, and a mark or a glyph with no code points joins the cluster before it, so a line can
 * never break between a letter and its accent.
 */
import * as fontkit from 'fontkit';
import type { Direction, FontFace, Hash, ShapedGlyph, ShapeResult, TextMeasurer } from '@manifest/print';
import { fileDigest, fileForFont, type FontFileEntry } from './fonts';

type Loaded = { face: FontFace; font: fontkit.Font };

/** OpenType script tags by code point range, for the scripts the bundle supports. */
const SCRIPTS: [number, number, string][] = [
  [0x0041, 0x005a, 'latn'],
  [0x0061, 0x007a, 'latn'],
  [0x00c0, 0x024f, 'latn'],
  [0x0370, 0x03ff, 'grek'],
  [0x0400, 0x052f, 'cyrl'],
  [0x0590, 0x05ff, 'hebr'],
  [0x0600, 0x06ff, 'arab'],
  [0x0750, 0x077f, 'arab'],
  [0x08a0, 0x08ff, 'arab'],
  [0x1e00, 0x1eff, 'latn'],
  [0x1f00, 0x1fff, 'grek'],
  [0x1100, 0x11ff, 'hang'],
  [0x3040, 0x30ff, 'kana'],
  [0x3130, 0x318f, 'hang'],
  [0x3400, 0x4dbf, 'hani'],
  [0x4e00, 0x9fff, 'hani'],
  [0xac00, 0xd7af, 'hang'],
  [0xfb1d, 0xfb4f, 'hebr'],
  [0xfb50, 0xfdff, 'arab'],
  [0xfe70, 0xfeff, 'arab'],
];

/** The script of the first character with one, else Latin. */
export function scriptOf(text: string): string {
  for (const char of text) {
    const cp = char.codePointAt(0)!;
    const hit = SCRIPTS.find(([a, b]) => cp >= a && cp <= b);
    if (hit) return hit[2];
  }
  return 'latn';
}

const isInt = (n: number) => (Number.isInteger(n) ? n : Math.round(n));

/** Builds a measurer over already verified font files, keyed by engine font ID. */
export function createMeasurer(files: ReadonlyMap<string, Uint8Array>, bundleDigest: Hash, fallbacks: readonly string[]): FontMeasurer {
  return new FontMeasurer(files, bundleDigest, fallbacks);
}

export class FontMeasurer implements TextMeasurer {
  readonly faces: FontFace[] = [];
  private readonly byId = new Map<string, Loaded>();
  private readonly byDigest = new Map<Hash, Loaded>();
  private readonly paths = new Map<string, string>();

  constructor(
    files: ReadonlyMap<string, Uint8Array>,
    readonly bundleDigest: Hash,
    readonly fallbacks: readonly string[],
  ) {
    const parsed = new Map<string, fontkit.Font>();
    for (const [fontId, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const entry: FontFileEntry = fileForFont(fontId);
      const font = parsed.get(entry.id) ?? (fontkit.create(bytes as Buffer) as fontkit.Font);
      parsed.set(entry.id, font);
      const face: FontFace = {
        fontId,
        digest: fileDigest(entry),
        faceIndex: 0,
        unitsPerEm: font.unitsPerEm,
        ascent: font.ascent,
        descent: -font.descent,
      };
      const loaded = { face, font };
      this.faces.push(face);
      this.byId.set(fontId, loaded);
      this.byDigest.set(face.digest, loaded);
    }
  }

  hasGlyph(fontId: string, codePoint: number): boolean {
    return this.byId.get(fontId)?.font.hasGlyphForCodePoint(codePoint) ?? false;
  }

  shape(text: string, fontId: string, direction: Direction): ShapeResult {
    const loaded = this.byId.get(fontId);
    if (!loaded) throw new Error(`font ${fontId} is not loaded`);
    if (text.length === 0) return { glyphs: [], missing: [] };
    const run = loaded.font.layout(text, [], scriptOf(text), undefined, direction);
    const order = run.glyphs.map((glyph, i) => ({ glyph, position: run.positions[i]! }));
    if (direction === 'rtl') order.reverse();

    // Each glyph's start in UTF-16 units, from the code points it draws.
    const starts: number[] = [];
    let offset = 0;
    for (const { glyph } of order) {
      starts.push(offset);
      for (const cp of glyph.codePoints) offset += cp > 0xffff ? 2 : 1;
    }
    const glyphs: ShapedGlyph[] = [];
    const missing: number[] = [];
    let clusterStart = 0;
    for (let i = 0; i < order.length; i++) {
      const { glyph, position } = order[i]!;
      const joins = i > 0 && (glyph.codePoints.length === 0 || glyph.isMark);
      if (!joins) clusterStart = Math.min(starts[i]!, text.length);
      if (glyph.id === 0 && !joins) missing.push(clusterStart);
      glyphs.push({
        glyphId: glyph.id,
        advance: isInt(position.xAdvance),
        clusterStart,
        clusterEnd: 0,
        ...(position.xOffset ? { xOffset: isInt(position.xOffset) } : {}),
        ...(position.yOffset ? { yOffset: isInt(position.yOffset) } : {}),
      });
    }
    // A cluster ends where the next one starts; the last ends at the end of the text.
    let end = text.length;
    for (let i = glyphs.length - 1; i >= 0; i--) {
      const g = glyphs[i]!;
      g.clusterEnd = end;
      if (i === 0 || glyphs[i - 1]!.clusterStart !== g.clusterStart) end = g.clusterStart;
    }
    return { glyphs, missing };
  }

  /** The glyph outline as SVG path data in font units, y up. Numbers are written to two decimals at most. */
  outline(digest: Hash, glyphId: number): string {
    const key = `${digest}:${glyphId}`;
    const cached = this.paths.get(key);
    if (cached !== undefined) return cached;
    const loaded = this.byDigest.get(digest);
    if (!loaded) throw new Error('outline for a font that is not loaded');
    const n = (v: number) => String(Math.round(v * 100) / 100);
    const letters = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' } as const;
    const d = loaded.font
      .getGlyph(glyphId)
      .path.commands.map((c) => letters[c.command] + c.args.map(n).join(' '))
      .join('');
    this.paths.set(key, d);
    return d;
  }
}
