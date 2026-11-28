import { describe, expect, test } from 'bun:test';
import { edition, prose, recipeFor } from '../../print/test/fixtures';
import { readRecipeFile, recipeFileName, recipeFileText } from '../src/recipe-file';

describe('.manifest-print files', () => {
  test('a saved recipe opens again against the same verified edition', async () => {
    const source = await edition(`<p>${prose(20)}</p>`);
    const recipe = recipeFor(source, 'A3', 'booklet', 'gallery');
    expect(readRecipeFile(recipeFileText(recipe), source.binding)).toEqual({ ok: true, recipe });
    expect(recipeFileName(recipe, 'Field notes: spring')).toBe('field-notes-spring-a3-booklet.manifest-print');
  });

  test('a recipe for another edition is refused, not adapted', async () => {
    const a = await edition(`<p>${prose(20, 1)}</p>`);
    const b = await edition(`<p>${prose(20, 2)}</p>`);
    expect(readRecipeFile(recipeFileText(recipeFor(a, 'A4', 'mini8')), b.binding)).toMatchObject({ ok: false, error: { diagnosticCode: 'SOURCE_MISMATCH' } });
  });

  test('a file that is not a recipe, or carries extra settings, is refused with a typed error', async () => {
    const source = await edition(`<p>${prose(20)}</p>`);
    expect(readRecipeFile('not json', source.binding)).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    const extra = JSON.stringify({ ...recipeFor(source, 'A4', 'mini8'), stylesheet: 'https://example.com/a.css' });
    expect(readRecipeFile(extra, source.binding)).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    const fraction = recipeFileText(recipeFor(source, 'A4', 'mini8')).replace('"sheetInsetUm": 5000', '"sheetInsetUm": 5000.5');
    expect(readRecipeFile(fraction, source.binding).ok).toBe(false);
  });
});
