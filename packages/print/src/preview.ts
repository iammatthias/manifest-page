/**
 * What print.preview, print.proof and print.open consume: bounded windows over one frozen
 * plan, the Preparation record, and the output gate. Nothing here re-paginates; every view is
 * a slice of the accepted plan.
 */
import type { AssetRecord } from '@manifest/protocol';
import type { Composition } from './compose';
import { invalid, PrintError } from './errors';
import { PRINT_POLICY } from './policy';
import type { ProofComposition } from './proof';
import type { Format, Hash, LogicalPage, Preparation, PreviewView, PrintPlan, SheetSide } from './types';

export type Preview = {
  printJobId: string;
  layoutDigest: Hash;
  view: PreviewView;
  offset: number;
  totalItems: number;
  pages: LogicalPage[];
  sheetSides: SheetSide[];
  fonts: PrintPlan['fonts'];
  assets: AssetRecord[];
};

/**
 * At most four logical pages, or four sheet sides with the pages they place. The window is a copy:
 * what a caller does to it never reaches the accepted plan that preview and print share (MP-PRT-016).
 */
export function previewWindow(
  plan: PrintPlan,
  request: { printJobId: string; layoutDigest: Hash; view: PreviewView; offset: number; limit: number },
  assets: ReadonlyMap<Hash, AssetRecord> = new Map(),
): Preview {
  const { view, offset, limit } = request;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > PRINT_POLICY.previewPageLimit) invalid('PREVIEW_LIMIT', 'a preview holds 1 to 4 items', '/limit');
  const totalItems = view === 'reading' ? plan.pages.length : plan.sheetSides.length;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= totalItems) invalid('PREVIEW_OFFSET', 'the preview offset is past the last item', '/offset');
  const sheetSides = view === 'imposed' ? plan.sheetSides.slice(offset, offset + limit) : [];
  const numbers = view === 'reading' ? plan.pages.slice(offset, offset + limit).map((p) => p.pageNumber) : sheetSides.flatMap((s) => s.panels.map((p) => p.pageNumber));
  const pages = [...new Set(numbers)].sort((a, b) => a - b).map((n) => plan.pages[n - 1]!);
  const referenced = new Set(pages.flatMap((p) => p.commands.flatMap((c) => (c.kind === 'raster' ? [c.assetHash] : []))));
  return structuredClone({
    printJobId: request.printJobId,
    layoutDigest: request.layoutDigest,
    view,
    offset,
    totalItems,
    pages,
    sheetSides,
    fonts: plan.fonts,
    assets: [...referenced].sort().flatMap((h) => {
      const a = assets.get(h);
      return a ? [a] : [];
    }),
  });
}

/** Physical reading output needs a reading-format job; a folded job's panels are never stretched to a sheet. */
export function requirePhysicalView(format: Format, view: PreviewView): void {
  if (view === 'reading' && format !== 'reading') {
    throw new PrintError({
      code: 'INVALID_ARGUMENT',
      message: 'Prepare and preview a reading-format job.',
      fieldPath: 'view',
      diagnosticCode: 'READING_FORMAT_REQUIRED',
      resolution: 'prepare-reading-format',
    });
  }
}

export type OutputGate =
  | { ok: true }
  | { ok: false; reason: 'blocked' }
  | { ok: false; reason: 'acknowledgement-required'; warningIds: Hash[] };

/** Ordinary output needs a ready plan and every severe warning acknowledged in the recipe. */
export function outputGate(preparation: Pick<Preparation, 'state' | 'diagnostics'>): OutputGate {
  if (preparation.state !== 'ready') return { ok: false, reason: 'blocked' };
  const pending = preparation.diagnostics.filter((d) => d.requiresAcknowledgement && !d.acknowledged).map((d) => d.warningId!);
  return pending.length > 0 ? { ok: false, reason: 'acknowledgement-required', warningIds: pending } : { ok: true };
}

/** The print.prepare / print.proof response body for a composition held under `printJobId`. */
export function toPreparation(composition: Composition | ProofComposition, printJobId: string, binding: Preparation['source'] = null): Preparation {
  const common = {
    printJobId,
    state: composition.state,
    recipeDigest: composition.recipeDigest,
    layoutDigest: composition.layoutDigest,
    fontBundleDigest: composition.fontBundleDigest,
    engineVersion: composition.engineVersion,
    styleVersion: composition.styleVersion,
    metrics: composition.metrics,
  };
  if ('settings' in composition) {
    return { ...common, kind: 'proof', source: null, recipe: null, proofSettings: composition.settings, diagnostics: [] };
  }
  if (!binding) invalid('SOURCE_REQUIRED', 'an edition preparation needs its source binding');
  return { ...common, kind: 'edition', source: binding, recipe: composition.recipe, proofSettings: null, diagnostics: composition.diagnostics };
}
