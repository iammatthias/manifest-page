/**
 * The plotter recipe at the boundary (MP-PEX-004, MP-PEX-005, MP-PEX-011): closed objects and
 * integer ranges exactly as print-export.schema.json states them, then the checks the schema
 * cannot express (spec/print-contract-validation.json PC-124, PC-125, PC-128, PC-132). Past
 * this file the recipe is trusted.
 */
import { isHash } from '@manifest/content/reader';
import { domainDigest } from '../digest';
import { invalid, PrintError } from '../errors';
import type { Hash, PreviewView } from '../types';
import type { ImageDitherSettings, Pen, PlotterRecipe, SpeedModel, TextTreatment } from './types';

/** The bounds from spec/policy.json `printExport`; test/plot-recipe.test.ts checks them against the file. */
export const PLOT_POLICY = {
  scope: 'stretch',
  pdfBytes: 20_971_520,
  svgTotalBytes: 20_971_520,
  svgFiles: 512,
  pens: 8,
  penWidthMinUm: 100,
  penWidthMaxUm: 1_500,
  minimumMarkLengthUm: 100,
  plotMarks: 100_000,
  plotSegments: 500_000,
  plotSampleCells: 1_000_000,
  plotDeadlineMs: 30_000,
  cancelAckMs: 500,
  directDeviceControl: false,
} as const;

export const PLOT_ALGORITHM_VERSION = 'manifest-plot/1';
export const PLOT_DOMAINS = { recipe: 'manifest:plot-recipe:1', plot: 'manifest:plot:1' } as const;

/** A named speed model for duration estimates (MP-PEX-007). The numbers are a guess at a hobby pen plotter, labelled as such. */
export const GENERIC_SPEED: SpeedModel = { id: 'generic-pen-plotter-estimate-1', drawUmPerSecond: 25_000, travelUmPerSecond: 75_000, liftMilliseconds: 200, penChangeMilliseconds: 30_000 };

type Fields = Record<string, unknown>;
const bad = (message: string, path: string): never => invalid('INVALID_PLOT_RECIPE', message, path);

function object(value: unknown, path: string, keys: readonly string[]): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) bad('expected an object', path);
  const fields = value as Fields;
  for (const key of Object.keys(fields)) if (!keys.includes(key)) bad(`unknown field ${JSON.stringify(key.slice(0, 40))}`, `${path}/${key.slice(0, 40)}`);
  for (const key of keys) if (!Object.hasOwn(fields, key)) bad(`missing field ${key}`, `${path}/${key}`);
  return fields;
}
function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) bad(`expected an integer from ${min} to ${max}`, path);
  return value as number;
}
function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') bad('expected a boolean', path);
  return value as boolean;
}
function oneOf<T extends string>(value: unknown, path: string, options: readonly T[]): T {
  if (typeof value !== 'string' || !options.includes(value as T)) bad(`expected one of ${options.join(', ')}`, path);
  return value as T;
}
function text(value: unknown, path: string, max: number): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > max) bad(`expected text of 1 to ${max} characters`, path);
  return value as string;
}
function color(value: unknown, path: string): string {
  if (typeof value !== 'string' || !/^#[0-9A-F]{6}$/.test(value)) bad('expected a colour as #RRGGBB in upper case', path);
  return value as string;
}
function hash(value: unknown, path: string): Hash {
  if (typeof value !== 'string' || !isHash(value)) bad('expected a hash', path);
  return value as Hash;
}
function list(value: unknown, path: string, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) bad(`expected a list of ${min} to ${max} items`, path);
  return value as unknown[];
}

function pen(value: unknown, path: string): Pen {
  const f = object(value, path, ['penId', 'label', 'color', 'widthUm']);
  return {
    penId: integer(f['penId'], `${path}/penId`, 1, 8),
    label: text(f['label'], `${path}/label`, 80),
    color: color(f['color'], `${path}/color`),
    widthUm: integer(f['widthUm'], `${path}/widthUm`, PLOT_POLICY.penWidthMinUm, PLOT_POLICY.penWidthMaxUm),
  };
}

function imageSetting(value: unknown, path: string): ImageDitherSettings {
  const f = object(value, path, ['occurrenceId', 'enabled', 'brightnessMillionths', 'contrastMillionths', 'invert']);
  return {
    occurrenceId: integer(f['occurrenceId'], `${path}/occurrenceId`, 0, 255),
    enabled: boolean(f['enabled'], `${path}/enabled`),
    brightnessMillionths: integer(f['brightnessMillionths'], `${path}/brightnessMillionths`, 0, 2_000_000),
    contrastMillionths: integer(f['contrastMillionths'], `${path}/contrastMillionths`, 0, 2_000_000),
    invert: boolean(f['invert'], `${path}/invert`),
  };
}

function textTreatment(value: unknown, path: string): TextTreatment {
  const f = object(value, path, ['mode', 'fontDigest', 'fill']);
  const mode = oneOf(f['mode'], `${path}/mode`, ['outlines', 'singleLine'] as const);
  const fill = oneOf(f['fill'], `${path}/fill`, ['none', 'hatch'] as const);
  if (mode === 'singleLine') {
    const fontDigest = hash(f['fontDigest'], `${path}/fontDigest`);
    if (fill !== 'none') bad('single-line text has no fill', `${path}/fill`);
    return { mode, fontDigest, fill };
  }
  if (f['fontDigest'] !== null) bad('outlined text names no single-line font', `${path}/fontDigest`);
  return { mode, fontDigest: null, fill };
}

function speedModel(value: unknown, path: string): SpeedModel {
  const f = object(value, path, ['id', 'drawUmPerSecond', 'travelUmPerSecond', 'liftMilliseconds', 'penChangeMilliseconds']);
  return {
    id: text(f['id'], `${path}/id`, 80),
    drawUmPerSecond: integer(f['drawUmPerSecond'], `${path}/drawUmPerSecond`, 1, 1_000_000),
    travelUmPerSecond: integer(f['travelUmPerSecond'], `${path}/travelUmPerSecond`, 1, 1_000_000),
    liftMilliseconds: integer(f['liftMilliseconds'], `${path}/liftMilliseconds`, 0, 60_000),
    penChangeMilliseconds: integer(f['penChangeMilliseconds'], `${path}/penChangeMilliseconds`, 0, 3_600_000),
  };
}

const KEYS = ['v', 'kind', 'layoutDigest', 'view', 'pens', 'penOrder', 'paperColor', 'algorithm', 'mark', 'cellPitchUm', 'minimumMarkLengthUm', 'maximumCoverageMillionths', 'imageSettings', 'textTreatment', 'registrationMarks', 'simplifyToleranceUm', 'pathOrder', 'allowReversal', 'speedModel'] as const;

/** Parses an untrusted plotter recipe. Throws INVALID_ARGUMENT with a field path. */
export function parsePlotterRecipe(value: unknown): PlotterRecipe {
  const f = object(value, '/recipe', KEYS);
  if (f['v'] !== 1) bad('expected version 1', '/recipe/v');
  if (f['kind'] !== 'plotter-recipe') bad('expected kind plotter-recipe', '/recipe/kind');
  const pens = list(f['pens'], '/recipe/pens', 1, PLOT_POLICY.pens).map((p, i) => pen(p, `/recipe/pens/${i}`));
  const penOrder = list(f['penOrder'], '/recipe/penOrder', 1, PLOT_POLICY.pens).map((p, i) => integer(p, `/recipe/penOrder/${i}`, 1, 8));
  if (new Set(penOrder).size !== penOrder.length) bad('pen order has a repeated pen', '/recipe/penOrder');
  const ids = pens.map((p) => p.penId);
  if (new Set(ids).size !== ids.length || ids.length !== penOrder.length || !penOrder.every((id) => ids.includes(id))) bad('pen identifiers and the pen order must name the same pens once each', '/recipe/penOrder');
  const widest = Math.max(...pens.map((p) => p.widthUm));
  const narrowest = Math.min(...pens.map((p) => p.widthUm));
  const cellPitchUm = integer(f['cellPitchUm'], '/recipe/cellPitchUm', 100, 420_000);
  if (cellPitchUm < widest) bad('the cell pitch is smaller than a selected pen', '/recipe/cellPitchUm');
  const simplifyToleranceUm = integer(f['simplifyToleranceUm'], '/recipe/simplifyToleranceUm', 0, 1_499);
  if (simplifyToleranceUm >= narrowest) bad('the simplification tolerance must be smaller than every selected pen', '/recipe/simplifyToleranceUm');
  const imageSettings = list(f['imageSettings'], '/recipe/imageSettings', 0, 256).map((s, i) => imageSetting(s, `/recipe/imageSettings/${i}`));
  if (new Set(imageSettings.map((s) => s.occurrenceId)).size !== imageSettings.length) bad('an image occurrence has two settings', '/recipe/imageSettings');
  return {
    v: 1,
    kind: 'plotter-recipe',
    layoutDigest: hash(f['layoutDigest'], '/recipe/layoutDigest'),
    view: oneOf(f['view'], '/recipe/view', ['reading', 'imposed'] as const) as PreviewView,
    pens,
    penOrder,
    paperColor: color(f['paperColor'], '/recipe/paperColor'),
    algorithm: oneOf(f['algorithm'], '/recipe/algorithm', ['ordered', 'floyd-steinberg-serpentine'] as const),
    mark: oneOf(f['mark'], '/recipe/mark', ['hatch', 'stipple'] as const),
    cellPitchUm,
    minimumMarkLengthUm: integer(f['minimumMarkLengthUm'], '/recipe/minimumMarkLengthUm', PLOT_POLICY.minimumMarkLengthUm, 420_000),
    maximumCoverageMillionths: integer(f['maximumCoverageMillionths'], '/recipe/maximumCoverageMillionths', 0, 1_000_000),
    imageSettings: imageSettings.sort((a, b) => a.occurrenceId - b.occurrenceId),
    textTreatment: textTreatment(f['textTreatment'], '/recipe/textTreatment'),
    registrationMarks: boolean(f['registrationMarks'], '/recipe/registrationMarks'),
    simplifyToleranceUm,
    pathOrder: oneOf(f['pathOrder'], '/recipe/pathOrder', ['source', 'nearest'] as const),
    allowReversal: boolean(f['allowReversal'], '/recipe/allowReversal'),
    speedModel: speedModel(f['speedModel'], '/recipe/speedModel'),
  };
}

/** One black 0.3 mm pen on white paper, outlined letters, nearest-first path order. */
export function defaultPlotterRecipe(layoutDigest: Hash, view: PreviewView, patch: Partial<Omit<PlotterRecipe, 'v' | 'kind' | 'layoutDigest' | 'view'>> = {}): PlotterRecipe {
  const pens = patch.pens ?? [{ penId: 1, label: 'Black', color: '#000000', widthUm: 300 }];
  const widest = Math.max(...pens.map((p) => p.widthUm));
  return {
    v: 1,
    kind: 'plotter-recipe',
    layoutDigest,
    view,
    pens,
    penOrder: pens.map((p) => p.penId),
    paperColor: '#FFFFFF',
    algorithm: 'floyd-steinberg-serpentine',
    mark: 'hatch',
    cellPitchUm: Math.max(widest, 600),
    minimumMarkLengthUm: 300,
    maximumCoverageMillionths: 1_000_000,
    imageSettings: [],
    textTreatment: { mode: 'outlines', fontDigest: null, fill: 'none' },
    registrationMarks: false,
    simplifyToleranceUm: 50,
    pathOrder: 'nearest',
    allowReversal: true,
    speedModel: GENERIC_SPEED,
    ...patch,
  };
}

export const plotterRecipeDigest = (recipe: PlotterRecipe) => domainDigest(PLOT_DOMAINS.recipe, recipe);

/** The first release draws text as outlines of the plan's own glyphs; no single-line font is bundled. */
export function requireOutlinedText(recipe: PlotterRecipe): void {
  if (recipe.textTreatment.mode === 'singleLine') {
    throw new PrintError({
      code: 'INVALID_ARGUMENT',
      message: 'No single-line font is bundled. Plot the letters as outlines.',
      diagnosticCode: 'SINGLE_LINE_FONT_UNAVAILABLE',
      fieldPath: '/recipe/textTreatment/mode',
      resolution: 'use-outlined-text',
    });
  }
}
