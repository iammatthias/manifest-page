/**
 * One print computation, the same in a browser Worker and in Bun: load and check the fonts the
 * job needs, build the measurer, compose, and collect the outline of every glyph the plan
 * draws so the page can render without a font engine of its own. The result is complete or an
 * error record; nothing partial leaves this function.
 */
import type { Treatment } from '@manifest/protocol';
import {
  composeEdition,
  composePlot,
  parsePlotterRecipe,
  composeProof,
  parseProofSettings,
  parseRecipe,
  PrintError,
  type CancelSignal,
  type Composition,
  type EditionSource,
  type Hash,
  type PrintLimits,
  type PlotComposition,
  type PrintPlan,
  type ProofComposition,
  type Raster,
} from '@manifest/print';
import { decodeBase64Url } from '@manifest/protocol';
import { apiError, type PrintApiError } from './errors';
import { BUNDLE_DIGEST, fallbacksFor, fileForFont, loadVerified, primaryFonts, type FontSource } from './fonts';
import { createMeasurer, type FontMeasurer } from './measurer';

/** An image the plot needs, as its verified asset bytes. */
export type PlotImage = { assetHash: Hash; mediaType: string; data: string; treatment?: Treatment };

export type JobInput =
  | { kind: 'edition'; source: EditionSource; recipe: unknown }
  | { kind: 'proof'; settings: unknown }
  | { kind: 'plot'; plan: PrintPlan; layoutDigest: Hash; sheetInsetUm: number; outlines: Outlines; images: PlotImage[]; recipe: unknown };

/** Turns image bytes into pixels. The Worker uses createImageBitmap and an OffscreenCanvas; a host without one passes none. */
export type ImageDecoder = (bytes: Uint8Array, mediaType: string) => Promise<Raster>;

/** Glyph outlines by font digest: SVG path data in font units (y up), keyed by glyph ID. */
export type Outlines = Record<Hash, { unitsPerEm: number; glyphs: Record<number, string> }>;

export type JobOutput =
  | { ok: true; kind: 'edition'; composition: Composition; outlines: Outlines }
  | { ok: true; kind: 'proof'; composition: ProofComposition; outlines: Outlines }
  | { ok: true; kind: 'plot'; plot: PlotComposition }
  | { ok: false; error: PrintApiError };

export type JobOptions = {
  fonts: FontSource;
  signal?: CancelSignal;
  now?: () => number;
  yieldControl?: () => Promise<void>;
  limits?: Partial<PrintLimits>;
  decodeImage?: ImageDecoder;
  onProgress?: (done: number, total: number) => void;
};

const fontError = (files: string[]) =>
  new PrintError({ code: 'MISSING_CONTENT', message: 'The print fonts did not load. Reload the page.', diagnosticCode: 'FONT_UNAVAILABLE', resolution: 'load-print-fonts', retryable: true });

async function loadFonts(ids: readonly string[], source: FontSource, into: Map<string, Uint8Array>) {
  const failed: string[] = [];
  await Promise.all(
    ids.map(async (id) => {
      const result = await loadVerified(fileForFont(id), source);
      if (result instanceof Uint8Array) into.set(id, result);
      else failed.push(`${result.file} (${result.reason})`);
    }),
  );
  if (failed.length > 0) throw fontError(failed.sort());
}

/** The fonts a job needs, loaded and checked, as a measurer. */
export async function measurerFor(job: Parameters<typeof primaryFonts>[0], text: string, source: FontSource): Promise<FontMeasurer> {
  const digest = await BUNDLE_DIGEST;
  const files = new Map<string, Uint8Array>();
  const primaries = primaryFonts(job);
  await loadFonts(primaries, source, files);
  const probe = createMeasurer(files, digest, []);
  const fallbacks = fallbacksFor(text, (cp) => primaries.some((id) => probe.hasGlyph(id, cp)));
  await loadFonts(fallbacks, source, files);
  return createMeasurer(files, digest, fallbacks);
}

export function outlinesOf(plan: PrintPlan, measurer: FontMeasurer): Outlines {
  const out: Outlines = {};
  for (const page of plan.pages) {
    for (const c of page.commands) {
      if (c.kind !== 'glyphRun') continue;
      const table = (out[c.fontDigest] ??= { unitsPerEm: measurer.faces.find((f) => f.digest === c.fontDigest)!.unitsPerEm, glyphs: {} });
      for (const g of c.glyphs) table.glyphs[g.glyphId] ??= measurer.outline(c.fontDigest, g.glyphId);
    }
  }
  return out;
}

const toRecord = (error: unknown): PrintApiError =>
  error instanceof PrintError ? error.record : apiError('INTERNAL_ERROR', 'Layout failed. Try again.');

export async function runJob(input: JobInput, options: JobOptions): Promise<JobOutput> {
  const engine = {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.yieldControl ? { yieldControl: options.yieldControl } : {}),
    ...(options.limits ? { limits: options.limits } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
  };
  try {
    if (input.kind === 'plot') {
      const recipe = parsePlotterRecipe(input.recipe);
      const rasters = new Map<Hash, Raster>();
      const treatments = new Map<Hash, Treatment>(input.images.flatMap((image) => (image.treatment ? [[image.assetHash, image.treatment] as const] : [])));
      for (const image of input.images) {
        if (!options.decodeImage || rasters.has(image.assetHash)) continue;
        try {
          rasters.set(image.assetHash, await options.decodeImage(decodeBase64Url(image.data), image.mediaType));
        } catch {
          // Left out of the map: the plot then reports this image as unavailable, with its hash.
        }
      }
      const plot = await composePlot(
        { plan: input.plan, layoutDigest: input.layoutDigest, sheetInsetUm: input.sheetInsetUm, outlines: input.outlines, rasters, treatments, recipe },
        { ...(options.signal ? { signal: options.signal } : {}), ...(options.now ? { now: options.now } : {}), ...(options.yieldControl ? { yieldControl: options.yieldControl } : {}) },
      );
      return { ok: true, kind: 'plot', plot };
    }
    if (input.kind === 'proof') {
      parseProofSettings(input.settings);
      const measurer = await measurerFor('proof', '', options.fonts);
      const composition = await composeProof(input.settings, { measurer, ...engine });
      return { ok: true, kind: 'proof', composition, outlines: outlinesOf(composition.plan, measurer) };
    }
    const recipe = parseRecipe(input.recipe);
    const { source } = input;
    const text = [source.document.html, source.edition.title, source.publication.title].join('\n');
    const measurer = await measurerFor(recipe.style, text, options.fonts);
    const composition = await composeEdition(source, input.recipe, { measurer, ...engine });
    return { ok: true, kind: 'edition', composition, outlines: outlinesOf(composition.plan, measurer) };
  } catch (error) {
    return { ok: false, error: toRecord(error) };
  }
}
