/**
 * Boundary parsers for the two portable print inputs: a PrintRecipe (a .manifest-print file
 * or an API parameter) and content-free ProofSettings. They enforce print.schema.json exactly
 * (closed objects, integer ranges, the format-dependent type floor) plus the semantic checks
 * the owner's reference applies: the 64 KiB canonical bound, unique image occurrences and the
 * edition/document binding. Everything past this file trusts the types.
 */
import { isHash } from '@manifest/content/reader';
import { parseProtocolJson } from '@manifest/protocol';
import { canonicalBytes } from './digest';
import { invalid, overLimit, PrintError } from './errors';
import { isValidPageCount } from './geometry';
import { PRINT_POLICY } from './policy';
import type { Format, Hash, ImagePlacement, PrintRecipe, ProofSettings } from './types';

type Fields = Record<string, unknown>;

const PAPERS = ['A4', 'A3'] as const;

function object(value: unknown, path: string, keys: readonly string[]): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid('INVALID_RECIPE', 'expected an object', path);
  const fields = value as Fields;
  for (const key of Object.keys(fields)) {
    if (!keys.includes(key)) invalid('INVALID_RECIPE', `unknown field ${JSON.stringify(key.slice(0, 40))}`, `${path}/${key.slice(0, 40)}`);
  }
  for (const key of keys) if (!Object.hasOwn(fields, key)) invalid('INVALID_RECIPE', `missing field ${key}`, `${path}/${key}`);
  return fields;
}

function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) invalid('INVALID_RECIPE', 'expected an integer', path);
  const n = value as number;
  if (n < min || n > max) invalid('INVALID_RECIPE', `expected an integer from ${min} to ${max}`, path);
  return n;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') invalid('INVALID_RECIPE', 'expected a boolean', path);
  return value as boolean;
}

function oneOf<T extends string>(value: unknown, path: string, options: readonly T[], code = 'INVALID_RECIPE'): T {
  if (typeof value !== 'string' || !(options as readonly string[]).includes(value)) {
    invalid(code, `expected one of ${options.join(', ')}`, path);
  }
  return value as T;
}

function constant<T>(value: unknown, path: string, expected: T): T {
  if (value !== expected) invalid('INVALID_RECIPE', `expected ${JSON.stringify(expected)}`, path);
  return expected;
}

function hash(value: unknown, path: string): Hash {
  if (typeof value !== 'string' || !isHash(value)) invalid('INVALID_RECIPE', 'expected a full Base64url SHA-256 hash', path);
  return value as Hash;
}

function array(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value)) invalid('INVALID_RECIPE', 'expected an array', path);
  const items = value as unknown[];
  if (items.length > max) overLimit('SIZE_LIMIT', path, items.length, max, 'items', `at most ${max} items`);
  return items;
}

const PLACEMENT_KEYS = ['occurrenceId', 'assetHash', 'fit', 'focalXMillionths', 'focalYMillionths', 'zoomMillionths'] as const;

function placement(value: unknown, path: string): ImagePlacement {
  const f = object(value, path, PLACEMENT_KEYS);
  return {
    occurrenceId: integer(f.occurrenceId, `${path}/occurrenceId`, 0, 255),
    assetHash: hash(f.assetHash, `${path}/assetHash`),
    fit: oneOf(f.fit, `${path}/fit`, ['contain', 'cover'] as const),
    focalXMillionths: integer(f.focalXMillionths, `${path}/focalXMillionths`, 0, 1_000_000),
    focalYMillionths: integer(f.focalYMillionths, `${path}/focalYMillionths`, 0, 1_000_000),
    zoomMillionths: integer(f.zoomMillionths, `${path}/zoomMillionths`, 1_000_000, 4_000_000),
  };
}

const RECIPE_KEYS = [
  'v',
  'kind',
  'editionHash',
  'documentHash',
  'paper',
  'format',
  'style',
  'bodyMilliPt',
  'lineHeightMillionths',
  'sheetInsetUm',
  'panelMarginUm',
  'showPageNumbers',
  'showGuides',
  'includeColophon',
  'imagePlacements',
  'acknowledgedWarnings',
] as const;

export type RecipeBinding = { editionHash: Hash; documentHash: Hash };

/** Parse an already-decoded recipe value. With `binding`, a recipe for other bytes is SOURCE_MISMATCH. */
export function parseRecipe(value: unknown, binding?: RecipeBinding): PrintRecipe {
  const f = object(value, '', RECIPE_KEYS);
  const format = oneOf(f.format, '/format', PRINT_POLICY.formats);
  const floor = PRINT_POLICY.bodyFloorMilliPt[format];
  const placements = array(f.imagePlacements, '/imagePlacements', PRINT_POLICY.imageOccurrences).map((p, i) =>
    placement(p, `/imagePlacements/${i}`),
  );
  const seen = new Set<number>();
  for (const [i, p] of placements.entries()) {
    if (seen.has(p.occurrenceId)) invalid('INVALID_RECIPE', 'duplicate image occurrence', `/imagePlacements/${i}/occurrenceId`);
    seen.add(p.occurrenceId);
  }
  const acknowledged = array(f.acknowledgedWarnings, '/acknowledgedWarnings', 256).map((h, i) =>
    hash(h, `/acknowledgedWarnings/${i}`),
  );
  if (new Set(acknowledged).size !== acknowledged.length) invalid('INVALID_RECIPE', 'duplicate acknowledgment', '/acknowledgedWarnings');
  const recipe: PrintRecipe = {
    v: constant(f.v, '/v', 1),
    kind: constant(f.kind, '/kind', 'print-recipe'),
    editionHash: hash(f.editionHash, '/editionHash'),
    documentHash: hash(f.documentHash, '/documentHash'),
    paper: oneOf(f.paper, '/paper', PAPERS, 'UNSUPPORTED_PAPER'),
    format,
    style: oneOf(f.style, '/style', PRINT_POLICY.styles),
    bodyMilliPt: integer(f.bodyMilliPt, '/bodyMilliPt', floor, 24_000),
    lineHeightMillionths: integer(f.lineHeightMillionths, '/lineHeightMillionths', 1_200_000, 2_000_000),
    sheetInsetUm: integer(f.sheetInsetUm, '/sheetInsetUm', 0, 30_000),
    panelMarginUm: integer(f.panelMarginUm, '/panelMarginUm', 0, 30_000),
    showPageNumbers: boolean(f.showPageNumbers, '/showPageNumbers'),
    showGuides: boolean(f.showGuides, '/showGuides'),
    includeColophon: boolean(f.includeColophon, '/includeColophon'),
    imagePlacements: placements,
    acknowledgedWarnings: acknowledged,
  };
  const bytes = canonicalBytes(recipe).length;
  if (bytes > PRINT_POLICY.recipeBytes) overLimit('SIZE_LIMIT', 'recipe', bytes, PRINT_POLICY.recipeBytes, 'bytes', 'recipe exceeds 64 KiB');
  if (binding && (recipe.editionHash !== binding.editionHash || recipe.documentHash !== binding.documentHash)) {
    throw new PrintError({
      code: 'INVALID_ARGUMENT',
      message: 'the recipe is bound to a different edition or document',
      diagnosticCode: 'SOURCE_MISMATCH',
      fieldPath: recipe.editionHash !== binding.editionHash ? '/editionHash' : '/documentHash',
      resolution: 'open-matching-edition',
    });
  }
  return recipe;
}

/** Parse a .manifest-print file's text. The byte bound applies before any JSON work. */
export function parseRecipeText(text: string, binding?: RecipeBinding): PrintRecipe {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > PRINT_POLICY.recipeBytes) overLimit('SIZE_LIMIT', 'recipe', bytes, PRINT_POLICY.recipeBytes, 'bytes', 'recipe exceeds 64 KiB');
  let value: unknown;
  try {
    value = parseProtocolJson(text);
  } catch {
    return invalid('INVALID_RECIPE', 'the recipe is not canonical-subset JSON (integers only, no duplicates)', '');
  }
  return parseRecipe(value, binding);
}

/** Recipe normal form: placements ordered by occurrence, acknowledgments sorted. Digests use this form. */
export function normalizeRecipe(recipe: PrintRecipe): PrintRecipe {
  return {
    ...recipe,
    imagePlacements: [...recipe.imagePlacements].sort((a, b) => a.occurrenceId - b.occurrenceId),
    acknowledgedWarnings: [...recipe.acknowledgedWarnings].sort(),
  };
}

const PROOF_KEYS = ['v', 'kind', 'paper', 'format', 'logicalPages', 'sheetInsetUm', 'panelMarginUm', 'showGuides'] as const;

export function parseProofSettings(value: unknown): ProofSettings {
  const f = object(value, '', PROOF_KEYS);
  const format: Format = oneOf(f.format, '/format', PRINT_POLICY.formats);
  const settings: ProofSettings = {
    v: constant(f.v, '/v', 1),
    kind: constant(f.kind, '/kind', 'print-proof-settings'),
    paper: oneOf(f.paper, '/paper', PAPERS, 'UNSUPPORTED_PAPER'),
    format,
    logicalPages: integer(f.logicalPages, '/logicalPages', 1, PRINT_POLICY.logicalPages),
    sheetInsetUm: integer(f.sheetInsetUm, '/sheetInsetUm', 0, 30_000),
    panelMarginUm: integer(f.panelMarginUm, '/panelMarginUm', 0, 30_000),
    showGuides: boolean(f.showGuides, '/showGuides'),
  };
  if (!isValidPageCount(format, settings.logicalPages)) {
    invalid('PAGE_COUNT_UNSUPPORTED', format === 'mini8' ? 'mini8 has exactly 8 pages' : 'booklets have 4 to 32 pages in multiples of 4', '/logicalPages');
  }
  return settings;
}

/** Default recipe for an edition: the policy margins and the style's default body size. */
export function defaultRecipe(
  binding: RecipeBinding,
  choice: { paper: PrintRecipe['paper']; format: Format; style: PrintRecipe['style'] },
  bodyMilliPt: number,
): PrintRecipe {
  return {
    v: 1,
    kind: 'print-recipe',
    editionHash: binding.editionHash,
    documentHash: binding.documentHash,
    paper: choice.paper,
    format: choice.format,
    style: choice.style,
    bodyMilliPt,
    lineHeightMillionths: 1_400_000,
    sheetInsetUm: PRINT_POLICY.defaultSheetInsetUm,
    panelMarginUm: PRINT_POLICY.defaultPanelMarginUm[choice.format],
    showPageNumbers: true,
    showGuides: false,
    includeColophon: true,
    imagePlacements: [],
    acknowledgedWarnings: [],
  };
}
