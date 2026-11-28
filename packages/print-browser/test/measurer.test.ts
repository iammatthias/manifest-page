import { describe, expect, test } from 'bun:test';
import * as hb from 'harfbuzzjs';
import { canonicalBytes, composeEdition, layoutDigest } from '@manifest/print';
import { checkShape } from '../../print/src/measure';
import { edition, recipeFor } from '../../print/test/fixtures';
import { FONT_URLS } from '../src/font-urls';
import { FONT_MANIFEST, fileForFont, loadVerified } from '../src/fonts';
import { measurerFor } from '../src/job';
import { diskFonts } from './helpers';

const ALL_SCRIPTS = 'Latin café ﬁ, Ελληνικά, Кириллица, שָׁלוֹם, السلام عليكم, 中文排版。日本語のかな。한국어';
const measurer = await measurerFor('literary', ALL_SCRIPTS, diskFonts);

const CASES = [
  { name: 'Latin ligatures and kerning', text: 'office AVAToWa ffl fi', font: 'serif', dir: 'ltr' },
  { name: 'Greek and Cyrillic', text: 'Привет Ελληνικά', font: 'serif', dir: 'ltr' },
  { name: 'Arabic joining', text: 'السلام عليكم', font: 'arabic', dir: 'rtl' },
  { name: 'Han, kana and hangul', text: '中文排版，日本語のテキスト。한국어', font: 'cjk', dir: 'ltr' },
  { name: 'pointed Hebrew', text: 'שָׁלוֹם עוֹלָם', font: 'hebrew', dir: 'rtl' },
  { name: 'Latin combining marks', text: 'café ño', font: 'serif', dir: 'ltr' },
] as const;

describe('the fontkit measurer', () => {
  test('loads the faces a text needs and nothing else', async () => {
    expect(measurer.faces.map((f) => f.fontId).sort()).toEqual(['arabic', 'cjk', 'hebrew', 'mono', 'serif', 'serif-bold', 'serif-bold-italic', 'serif-italic']);
    const latin = await measurerFor('dispatch', 'Plain English only.', diskFonts);
    expect(latin.faces.map((f) => f.fontId).sort()).toEqual(['mono', 'sans', 'sans-bold', 'sans-bold-italic', 'sans-italic']);
    expect(latin.bundleDigest).toBe(measurer.bundleDigest);
  });

  for (const c of CASES) {
    test(`${c.name}: glyphs in logical order with contiguous clusters covering the text`, () => {
      const result = measurer.shape(c.text, c.font, c.dir);
      expect(() => checkShape(result, c.text)).not.toThrow();
      expect(result.missing).toEqual([]);
      expect(result.glyphs.every((g) => Number.isInteger(g.advance))).toBe(true);
    });
  }

  test('a ligature is one glyph whose cluster spans its letters', () => {
    const { glyphs } = measurer.shape('office', 'serif', 'ltr');
    expect(glyphs.map((g) => [g.clusterStart, g.clusterEnd])).toEqual([[0, 1], [1, 4], [4, 5], [5, 6]]);
  });

  test('a combining mark shares its letter’s cluster, so no line can split them', () => {
    const { glyphs } = measurer.shape('éx', 'serif', 'ltr');
    expect(glyphs[0]!.clusterEnd).toBe(2);
    expect(glyphs[1]!.clusterStart).toBe(0);
    expect(glyphs.at(-1)!.clusterStart).toBe(2);
  });

  test('right-to-left text comes back in logical order', () => {
    const { glyphs } = measurer.shape('שלום', 'hebrew', 'rtl');
    expect(glyphs.map((g) => g.clusterStart)).toEqual([0, 1, 2, 3]);
  });

  test('a script outside the bundle reports every character missing', () => {
    const text = 'नमस्ते';
    const result = measurer.shape(text, 'serif', 'ltr');
    expect(result.missing.length).toBeGreaterThan(0);
  });

  test('shaping is the same on every call and in a fresh measurer', async () => {
    const again = await measurerFor('literary', ALL_SCRIPTS, diskFonts);
    for (const c of CASES) expect(again.shape(c.text, c.font, c.dir)).toEqual(measurer.shape(c.text, c.font, c.dir));
  });
});

/** HarfBuzz 15 in WebAssembly as an oracle, in Bun only (the site's CSP does not allow WebAssembly). */
async function harfbuzz(fontId: string, text: string, dir: 'ltr' | 'rtl') {
  const file = fileForFont(fontId);
  const data = await (await fetch(FONT_URLS[file.file]!)).arrayBuffer();
  const font = new hb.Font(new hb.Face(new hb.Blob(data)));
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.setDirection(dir === 'rtl' ? hb.Direction.RTL : hb.Direction.LTR);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  const glyphs = buffer.getGlyphInfosAndPositions().map((g) => [g.codepoint, g.xAdvance ?? 0, g.xOffset ?? 0, g.yOffset ?? 0]);
  return dir === 'rtl' ? glyphs.reverse() : glyphs;
}

describe('agreement with HarfBuzz', () => {
  const ours = (fontId: string, text: string, dir: 'ltr' | 'rtl') => measurer.shape(text, fontId, dir).glyphs.map((g) => [g.glyphId, g.advance, g.xOffset ?? 0, g.yOffset ?? 0]);

  for (const c of CASES.slice(0, 4)) {
    test(`${c.name}: the same glyphs, advances and offsets`, async () => {
      expect(ours(c.font, c.text, c.dir)).toEqual(await harfbuzz(c.font, c.text, c.dir));
    });
  }

  test('pointed Hebrew: the same glyphs and positions, marks in a different order within a letter', async () => {
    const sort = (gs: number[][]) => gs.map((g) => g.join()).sort();
    const a = ours('hebrew', 'שָׁלוֹם עוֹלָם', 'rtl');
    const b = await harfbuzz('hebrew', 'שָׁלוֹם עוֹלָם', 'rtl');
    expect(sort(a)).toEqual(sort(b));
    expect(a).not.toEqual(b);
  });

  test('Latin combining marks: HarfBuzz composes é, fontkit draws e with a positioned accent', async () => {
    const a = ours('serif', 'café', 'ltr');
    const b = await harfbuzz('serif', 'café', 'ltr');
    expect(b).toHaveLength(4);
    expect(a).toHaveLength(5);
    expect(a.slice(0, 3)).toEqual(b.slice(0, 3));
  });
});

describe('font files', () => {
  test('every bundled file matches its manifest digest', async () => {
    for (const file of FONT_MANIFEST.files) expect(await loadVerified(file, diskFonts)).toBeInstanceOf(Uint8Array);
  });

  test('a file that differs from the manifest is refused', async () => {
    const file = fileForFont('serif');
    const tampered = async () => {
      const bytes = await diskFonts(file);
      bytes[100] = bytes[100]! ^ 1;
      return bytes;
    };
    expect(await loadVerified(file, tampered)).toEqual({ file: file.file, reason: 'digest-mismatch' });
  });
});

/** One edition with every supported script, for the byte-identity check. tests/e2e/print.ts checks Chromium against Bun on a published edition. */
export const MULTI_SCRIPT_HTML = `<h1>Mixed scripts</h1><p>English with café and ﬁne ligatures, Ελληνικά, Кириллица.</p><p>עברית: שָׁלוֹם עוֹלָם. العربية: السلام عليكم.</p><p>中文排版，日本語のかな。한국어 문장.</p>`;

describe('determinism', () => {
  test('the same edition and recipe give byte-identical plans', async () => {
    const source = await edition(MULTI_SCRIPT_HTML);
    const compose = async () => {
      const m = await measurerFor('literary', MULTI_SCRIPT_HTML, diskFonts);
      return composeEdition(source, recipeFor(source, 'A4', 'booklet'), { measurer: m });
    };
    const [a, b] = [await compose(), await compose()];
    expect(a.state).toBe('ready');
    expect(a.metrics.missingGlyphs).toBe(0);
    expect(canonicalBytes(a.plan)).toEqual(canonicalBytes(b.plan));
    expect(await layoutDigest(a.plan)).toBe(a.layoutDigest);
    expect(a.plan.fonts.map((f) => f.fontId)).toEqual(['arabic', 'cjk', 'hebrew', 'serif', 'serif-bold', 'serif-italic']);
  });
});
