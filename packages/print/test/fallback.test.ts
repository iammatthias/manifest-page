import { describe, expect, test } from 'bun:test';
import { composeEdition } from '../src/compose';
import type { TextMeasurer } from '../src/measure';
import { createFixtureMeasurer, FIXTURE_FACES } from '../src/testing/fixture-measurer';
import { edition, recipeFor } from './fixtures';
import { contentRuns } from './helpers';

/** The fixture measurer with a Hebrew fallback face: Latin faces lack Hebrew, the fallback has only Hebrew. */
function withHebrewFallback(): TextMeasurer {
  const base = createFixtureMeasurer();
  const hebrew = { ...FIXTURE_FACES[0]!, fontId: 'hebrew', digest: `${'H'.repeat(42)}A`, faceIndex: 0 };
  const isHebrew = (cp: number) => cp >= 0x0590 && cp <= 0x05ff;
  return {
    bundleDigest: base.bundleDigest,
    faces: [...base.faces, hebrew],
    fallbacks: ['hebrew'],
    hasGlyph: (fontId, cp) => (fontId === 'hebrew' ? isHebrew(cp) : !isHebrew(cp)),
    shape: (text, fontId, direction) => {
      const result = base.shape(text, fontId === 'hebrew' ? 'serif' : fontId, direction);
      const wrongFace = (cp: number) => (fontId === 'hebrew' ? !isHebrew(cp) && !/\p{M}/u.test(String.fromCodePoint(cp)) : isHebrew(cp));
      return { ...result, missing: [...text].flatMap((c, i) => (wrongFace(c.codePointAt(0)!) ? [i] : [])) };
    },
  };
}

describe('fallback faces', () => {
  test('a Hebrew word inside Latin text is drawn by the fallback face and nothing is missing', async () => {
    const source = await edition('<p>The word שָׁלוֹם means peace.</p>');
    const c = await composeEdition(source, recipeFor(source, 'A4', 'reading'), { measurer: withHebrewFallback() });
    expect(c.state).toBe('ready');
    expect(c.metrics.missingGlyphs).toBe(0);
    const runs = contentRuns(c.plan);
    const hebrew = runs.find((r) => r.text.includes('ש'))!;
    expect(hebrew.fontDigest).toBe(`${'H'.repeat(42)}A`);
    expect(hebrew.text).toBe('שָׁלוֹם');
    expect(hebrew.direction).toBe('rtl');
    expect(runs.filter((r) => r !== hebrew).every((r) => r.fontDigest !== hebrew.fontDigest)).toBe(true);
    expect(c.plan.fonts.map((f) => f.fontId)).toContain('hebrew');
  });

  test('without hasGlyph the measurer keeps one face and reports the missing characters', async () => {
    const source = await edition('<p>The word שלום means peace.</p>');
    const { hasGlyph: _drop, ...rest } = withHebrewFallback();
    const c = await composeEdition(source, recipeFor(source, 'A4', 'reading'), { measurer: rest });
    expect(c.state).toBe('blocked');
    expect(c.diagnostics.some((d) => d.code === 'MISSING_GLYPH')).toBe(true);
  });
});
