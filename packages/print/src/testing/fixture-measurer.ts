/**
 * A deterministic stand-in for real font metrics, for tests and provisional layout only. It
 * is not a shaper: widths come from character classes, clusters join combining marks, ZWJ
 * sequences and variation selectors to their base. A plan made with it identifies itself
 * through the fixture bundle digest, so it can never pass for a real-font layout.
 */
import type { FontFace, ShapedGlyph, ShapeResult, TextMeasurer } from '../measure';
import type { Direction, Hash } from '../types';

const digest = (c: string): Hash => `${c.repeat(42)}A`;

export const FIXTURE_BUNDLE_DIGEST = digest('F');

const face = (fontId: string, file: string, faceIndex: number): FontFace => ({
  fontId,
  digest: digest(file),
  faceIndex,
  unitsPerEm: 1000,
  ascent: 800,
  descent: 200,
});

export const FIXTURE_FACES: readonly FontFace[] = [
  face('serif', 's', 0),
  face('serif-italic', 's', 1),
  face('serif-bold', 's', 2),
  face('serif-bold-italic', 's', 3),
  face('sans', 'n', 0),
  face('sans-italic', 'n', 1),
  face('sans-bold', 'n', 2),
  face('sans-bold-italic', 'n', 3),
  face('mono', 'm', 0),
  face('mono-bold', 'm', 1),
];

const JOINS = /[\p{M}‍︎️]/u;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u;

function advanceOf(char: string, mono: boolean, bold: boolean): number {
  if (char === '\n') return 0;
  if (char === '\t') return mono ? 2400 : 1000;
  if (mono) return 600;
  let units: number;
  if (char === ' ') units = 250;
  else if (WIDE.test(char)) units = 1000;
  else if (/\p{Lu}/u.test(char)) units = 650;
  else if (/\p{Nd}/u.test(char)) units = 550;
  else if (/\p{L}/u.test(char)) units = 500;
  else units = 300;
  return bold ? units + 50 : units;
}

export type FixtureMeasurerOptions = {
  /** Code points the fixture fonts lack. Defaults to the Private Use Area. */
  missing?: (codePoint: number) => boolean;
  /** Called on every shape request; tests use it to observe or interrupt layout. */
  onShape?: () => void;
  /** Fonts to leave out, to simulate an unavailable face. */
  omitFonts?: readonly string[];
};

export function createFixtureMeasurer(options: FixtureMeasurerOptions = {}): TextMeasurer {
  const missing = options.missing ?? ((cp: number) => cp >= 0xe000 && cp <= 0xf8ff);
  const faces = FIXTURE_FACES.filter((f) => !options.omitFonts?.includes(f.fontId));
  return {
    bundleDigest: FIXTURE_BUNDLE_DIGEST,
    faces,
    shape(text: string, fontId: string, _direction: Direction): ShapeResult {
      options.onShape?.();
      const mono = fontId.startsWith('mono');
      const bold = fontId.includes('bold');
      const glyphs: ShapedGlyph[] = [];
      const absent: number[] = [];
      const points = [...text];
      let offset = 0;
      let clusterStart = 0;
      let pending: { cp: number; advance: number }[] = [];
      const flush = (end: number) => {
        if (pending.length === 0) return;
        const base = pending[0]!;
        if (missing(base.cp)) absent.push(clusterStart);
        for (const [i, p] of pending.entries()) {
          const glyph: ShapedGlyph = { glyphId: missing(p.cp) ? 0 : (p.cp % 65_534) + 1, advance: i === 0 ? base.advance : 0, clusterStart, clusterEnd: end };
          // Combining marks sit back over the base and above it, as a shaper would position them.
          if (i > 0 && /\p{M}/u.test(String.fromCodePoint(p.cp))) Object.assign(glyph, { xOffset: -Math.floor(base.advance / 2), yOffset: 650 });
          glyphs.push(glyph);
        }
        pending = [];
        clusterStart = end;
      };
      let joinNext = false;
      for (const char of points) {
        const cp = char.codePointAt(0)!;
        if (!(JOINS.test(char) || joinNext)) flush(offset);
        joinNext = char === '‍';
        pending.push({ cp, advance: advanceOf(char, mono, bold) });
        offset += char.length;
      }
      flush(offset);
      return { glyphs, missing: absent };
    },
  };
}
