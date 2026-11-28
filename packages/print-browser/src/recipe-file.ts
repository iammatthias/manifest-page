/**
 * `.manifest-print` files (MP-PRT-019): an unsigned print recipe saved only when the reader
 * asks, and read back only against an edition verified again on this page. A recipe carries no
 * authority; one bound to another edition is refused rather than adapted.
 */
import { parseRecipeText, PrintError, type PrintRecipe, type SourceBinding } from '@manifest/print';
import { apiError, type PrintApiError } from './errors';

export const RECIPE_EXTENSION = '.manifest-print';
export const RECIPE_MEDIA_TYPE = 'application/json';

export function recipeFileText(recipe: PrintRecipe): string {
  return `${JSON.stringify(recipe, null, 2)}\n`;
}

export function recipeFileName(recipe: PrintRecipe, title: string): string {
  const slug = title.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 48) || 'edition';
  return `${slug}-${recipe.paper.toLowerCase()}-${recipe.format}${RECIPE_EXTENSION}`;
}

/** Parses and checks a recipe file against the edition open on the page. */
export function readRecipeFile(text: string, binding: SourceBinding): { ok: true; recipe: PrintRecipe } | { ok: false; error: PrintApiError } {
  try {
    const recipe = parseRecipeText(text);
    if (recipe.editionHash !== binding.editionHash || recipe.documentHash !== binding.documentHash) {
      return { ok: false, error: apiError('INVALID_ARGUMENT', 'This settings file is for another issue. Open that issue’s link first.', { fieldPath: '/editionHash', diagnosticCode: 'SOURCE_MISMATCH', resolution: 'open-matching-edition' }) };
    }
    return { ok: true, recipe };
  } catch (error) {
    if (error instanceof PrintError) return { ok: false, error: error.record };
    return { ok: false, error: apiError('INVALID_ARGUMENT', 'This is not a print settings file.', { diagnosticCode: 'INVALID_RECIPE' }) };
  }
}
