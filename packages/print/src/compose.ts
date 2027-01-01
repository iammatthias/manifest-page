/**
 * Edition composition (print.prepare's engine half): verify the source binding, build the
 * content model, search at most 64 layout candidates, and freeze the chosen one into a
 * PrintPlan with its preflight diagnostics, metrics and digests.
 *
 * The result is `ready` with an accepted plan, or `blocked` with the best attempt and an
 * explicit overflow or preflight report. A blocked attempt is never an accepted plan: its
 * coverage is incomplete or it violates a hard constraint.
 */
import { validateInertHtml } from '@manifest/content/reader';
import { decodeBase64Url, recordHash, type AssetRecord, type DocumentRecord, type EditionRecord, type PublicationRecord } from '@manifest/protocol';
import { canonicalBytes, layoutDigest, recipeDigest, warningDigest, warningProjection } from './digest';
import { invalid, overLimit, PrintError } from './errors';
import { impose, printInstructions, sheetGuides, type PrintInstructions } from './geometry';
import { DEFAULT_PLACEMENT, effectivePpiMilli, imageQuality, printedSize } from './images';
import { buildPages, frameGeometry, layoutCandidate, type Candidate, type CandidateLayout, type LayoutContext } from './layout';
import type { TextMeasurer } from './measure';
import { normalizeRecipe, parseRecipe } from './parse';
import { ENGINE_VERSION, PRINT_POLICY } from './policy';
import { buildSourceModel, type Block, type SourceModel } from './source';
import { bodyFloorMilliPt, STYLES, styleVersion } from './styles';
import { Shaper } from './typeset';
import type { Diagnostic, Format, Hash, ImageMetric, LogicalPage, Metrics, Paper, PrintPlan, PrintRecipe, SourceBinding, SourceRange } from './types';

export type CancelSignal = { readonly aborted: boolean };

export type PrintLimits = {
  glyphs: number;
  layoutCandidates: number;
  planBytes: number;
  layoutDeadlineMs: number;
};

export type EngineOptions = {
  measurer: TextMeasurer;
  signal?: CancelSignal;
  /** Milliseconds clock for the composition deadline. */
  now?: () => number;
  /** Yields to the host between blocks so a cancel request can arrive. */
  yieldControl?: () => Promise<void>;
  limits?: Partial<PrintLimits>;
  /** Called after each layout candidate is measured, with how many of at most `total` are done. */
  onProgress?: (done: number, total: number) => void;
};

/** A verified edition, as the reader pipeline hands it over. */
export type EditionSource = {
  binding: SourceBinding;
  edition: EditionRecord;
  publication: PublicationRecord;
  /** An issue without a publication (DESIGN 34.8): the paper names the issue alone, with no number. */
  alone?: boolean;
  document: DocumentRecord;
  assets: readonly AssetRecord[];
};

export type OverflowChoice =
  | { kind: 'paper'; paper: Paper }
  | { kind: 'format'; format: Format }
  | { kind: 'edit-source' };

export type OverflowReport = {
  /** The first block that did not fit, and where it starts in the source. */
  firstBlock: { blockIndex: number; kind: Block['kind']; sourceRange: SourceRange | null; occurrenceId: number | null };
  /** Height of the content left over, at the best candidate's settings. */
  deficitUm: number;
  deficitPages: number;
  /** Every source range and image left unplaced. Placed plus these equals the source. */
  ranges: SourceRange[];
  imageOccurrenceIds: number[];
  /** Node indexes of horizontal rules left unplaced; they have no text range. */
  ruleNodeIndexes: number[];
  /** Choices the spec allows, from the smallest change to the largest. Each needs a new preparation. */
  choices: OverflowChoice[];
};

export type Composition = {
  state: 'ready' | 'blocked';
  /** The accepted plan when ready; the best attempt when blocked. */
  plan: PrintPlan;
  recipe: PrintRecipe;
  recipeDigest: Hash;
  layoutDigest: Hash;
  fontBundleDigest: Hash;
  engineVersion: string;
  styleVersion: string;
  metrics: Metrics;
  diagnostics: Diagnostic[];
  overflow: OverflowReport | null;
  instructions: PrintInstructions;
};

const MAX_DIAGNOSTICS = 1024;

export function resolveLimits(limits: Partial<PrintLimits> = {}): PrintLimits {
  return {
    glyphs: limits.glyphs ?? PRINT_POLICY.glyphs,
    layoutCandidates: Math.min(limits.layoutCandidates ?? PRINT_POLICY.layoutCandidates, PRINT_POLICY.layoutCandidates),
    planBytes: limits.planBytes ?? PRINT_POLICY.planBytes,
    layoutDeadlineMs: limits.layoutDeadlineMs ?? PRINT_POLICY.layoutDeadlineMs,
  };
}

/** Cooperative boundary: honours cancellation and the deadline, and yields to the host now and then. */
export function makeTicker(options: EngineOptions, limits: PrintLimits) {
  const now = options.now ?? Date.now;
  const started = now();
  let lastYield = started;
  const check = () => {
    if (options.signal?.aborted) throw new PrintError({ code: 'CANCELLED', message: 'print preparation was cancelled', retryable: true });
    const elapsed = now() - started;
    if (elapsed > limits.layoutDeadlineMs) {
      overLimit('PROCESSING_LIMIT', 'layoutDeadline', Math.ceil(elapsed), limits.layoutDeadlineMs, 'milliseconds', 'composition took longer than its deadline');
    }
  };
  const tick = async () => {
    check();
    if (now() - lastYield >= 8) {
      await (options.yieldControl ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0))))();
      lastYield = now();
      check();
    }
  };
  return { check, tick };
}

const diagnostic = (d: Partial<Diagnostic> & Pick<Diagnostic, 'code' | 'message' | 'severity'>): Diagnostic => ({
  fieldPath: null,
  occurrenceId: null,
  warningId: null,
  requiresAcknowledgement: false,
  acknowledged: false,
  ...d,
});

/** The publisher fingerprint as Studio shows it: the first six bytes in hex groups of four. */
export function shortFingerprint(id: string): string {
  const hex = Array.from(decodeBase64Url(id).subarray(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
  return (hex.match(/.{4}/g) ?? []).join(' ');
}

async function verifySource(source: EditionSource, recipe: PrintRecipe) {
  const { binding, edition } = source;
  const mismatch = (fieldPath: string) =>
    new PrintError({ code: 'INVALID_ARGUMENT', message: 'the supplied records do not match the source binding', diagnosticCode: 'SOURCE_MISMATCH', fieldPath, resolution: 'open-matching-edition' });
  if ((await recordHash(edition)) !== binding.editionHash) throw mismatch('/source/editionHash');
  if (edition.documentHash !== binding.documentHash || (await recordHash(source.document)) !== binding.documentHash) throw mismatch('/source/documentHash');
  if ((await recordHash(source.publication)) !== edition.publicationHash) throw mismatch('/source/publicationHash');
  if (recipe.editionHash !== binding.editionHash || recipe.documentHash !== binding.documentHash) {
    throw new PrintError({ code: 'INVALID_ARGUMENT', message: 'the recipe is bound to a different edition or document', diagnosticCode: 'SOURCE_MISMATCH', fieldPath: '/recipe/editionHash', resolution: 'open-matching-edition' });
  }
  const assets = new Map<string, AssetRecord>();
  for (const asset of source.assets) assets.set(await recordHash(asset), asset);
  return assets;
}

/**
 * Candidates in preference order (score manifest-print-score/1): larger body size first, and at
 * one size normal spacing before compact. Sizes step down 0.25 pt from the recipe's size and
 * always end on the floor.
 */
function candidates(recipe: PrintRecipe): Candidate[] {
  const floor = bodyFloorMilliPt(recipe.style, recipe.format);
  const sizes: number[] = [];
  for (let size = Math.min(recipe.bodyMilliPt, STYLES[recipe.style].bodyMaxMilliPt); size >= floor; size -= 250) sizes.push(size);
  if (sizes.at(-1) !== floor) sizes.push(floor);
  return sizes.flatMap((bodyMilliPt) => [
    { bodyMilliPt, spacing: 'normal' as const },
    { bodyMilliPt, spacing: 'compact' as const },
  ]);
}

function overflowChoices(paper: Paper, format: Format): OverflowChoice[] {
  const choices: OverflowChoice[] = [];
  if (paper === 'A4') choices.push({ kind: 'paper', paper: 'A3' });
  if (format === 'mini8') choices.push({ kind: 'format', format: 'booklet' });
  if (format !== 'reading') choices.push({ kind: 'format', format: 'reading' });
  choices.push({ kind: 'edit-source' });
  return choices;
}

function overflowReport(layout: CandidateLayout, model: SourceModel, paper: Paper, format: Format): OverflowReport | null {
  const over = layout.pagination.overflow;
  if (!over) return null;
  const ranges: SourceRange[] = [];
  const images: number[] = [];
  const rules: number[] = [];
  let deficit = 0;
  let firstRange: SourceRange | null = null;
  for (let b = over.block; b < layout.layouts.length; b++) {
    const block = layout.layouts[b]!;
    const from = b === over.block ? over.unit : 0;
    const flow = layout.flow[b]!;
    deficit += (b === over.block && from > 0 ? 0 : flow.gapBeforeUm) + flow.units.slice(from).reduce((s, u) => s + u, 0);
    if (block.kind === 'lines') {
      for (const line of block.lines.slice(from)) {
        for (const run of line.runs) {
          if (!run.sourceRange) continue;
          firstRange ??= run.sourceRange;
          ranges.push({ ...run.sourceRange });
        }
      }
    } else if (block.kind === 'image') {
      images.push(block.occurrenceId);
    } else {
      const source = model.blocks[b]!;
      if (source.kind === 'rule') rules.push(source.nodeIndex);
    }
  }
  const source = model.blocks[over.block]!;
  const height = Math.max(1, layout.frames.heightUm);
  return {
    firstBlock: {
      blockIndex: over.block,
      kind: source.kind,
      sourceRange: firstRange,
      occurrenceId: source.kind === 'image' ? source.occurrenceId : null,
    },
    deficitUm: deficit,
    deficitPages: Math.ceil(deficit / height),
    ranges: mergeRanges(ranges),
    imageOccurrenceIds: images,
    ruleNodeIndexes: rules,
    choices: overflowChoices(paper, format),
  };
}

/** Sorted, with adjacent ranges of one node joined. */
export function mergeRanges(ranges: readonly SourceRange[]): SourceRange[] {
  const sorted = [...ranges].sort((a, b) => a.nodeIndex - b.nodeIndex || a.startUtf16 - b.startUtf16);
  const merged: SourceRange[] = [];
  for (const r of sorted) {
    const last = merged.at(-1);
    if (last && last.nodeIndex === r.nodeIndex && last.endUtf16 === r.startUtf16) last.endUtf16 = r.endUtf16;
    else merged.push({ ...r });
  }
  return merged;
}

export function planCoverage(pages: readonly LogicalPage[], model: SourceModel) {
  const ranges: SourceRange[] = [];
  const images: number[] = [];
  for (const page of pages) {
    for (const c of page.commands) {
      if (c.kind === 'glyphRun' && c.sourceRange) ranges.push(c.sourceRange);
      if (c.kind === 'raster') images.push(c.occurrenceId);
    }
  }
  const merged = mergeRanges(ranges);
  return {
    textNodes: model.textNodes.length,
    sourceUtf16Units: model.sourceUtf16Units,
    coveredUtf16Units: merged.reduce((s, r) => s + r.endUtf16 - r.startUtf16, 0),
    imageOccurrences: model.images.length,
    coveredImageOccurrences: new Set(images).size,
    sourceRanges: merged,
    imageOccurrenceIds: [...new Set(images)].sort((a, b) => a - b),
  };
}

export async function composeEdition(source: EditionSource, recipeInput: unknown, options: EngineOptions): Promise<Composition> {
  const limits = resolveLimits(options.limits);
  const ticker = makeTicker(options, limits);
  const recipe = normalizeRecipe(parseRecipe(recipeInput));
  const assets = await verifySource(source, recipe);
  ticker.check();

  const validated = validateInertHtml(source.document.html);
  if (!validated.ok) throw new PrintError({ code: 'UNSAFE_CONTENT', message: 'the document does not pass the content policy', diagnosticCode: validated.reason });
  const model = buildSourceModel(validated.nodes);
  const listed = new Set(source.edition.assetHashes);
  const missing = [...new Set(model.images.map((i) => i.assetHash))].filter((h) => !assets.has(h));
  const unlisted = model.images.find((i) => !listed.has(i.assetHash));
  if (unlisted) {
    throw new PrintError({ code: 'UNSAFE_CONTENT', message: 'the document uses an asset the edition does not list', diagnosticCode: 'ASSET_NOT_LISTED', fieldPath: `/document/nodes/${unlisted.nodeIndex}` });
  }
  if (missing.length > 0) throw new PrintError({ code: 'MISSING_CONTENT', message: `${missing.length} image asset(s) are not available`, diagnosticCode: 'MISSING_ASSET', resolution: 'load-missing-assets' }, missing);

  const placements = new Map(recipe.imagePlacements.map((p) => [p.occurrenceId, p]));
  for (const [i, p] of recipe.imagePlacements.entries()) {
    const occurrence = model.images[p.occurrenceId];
    if (!occurrence || occurrence.assetHash !== p.assetHash) invalid('IMAGE_PLACEMENT_MISMATCH', 'an image setting names an occurrence this edition does not have', `/recipe/imagePlacements/${i}`);
  }

  const style = STYLES[recipe.style];
  const missingFonts = [...new Set(Object.values(style.fonts))].filter((id) => !options.measurer.faces.some((f) => f.fontId === id));
  if (missingFonts.length > 0) {
    throw new PrintError({ code: 'MISSING_CONTENT', message: `the print fonts are not loaded: ${missingFonts.join(', ')}`, diagnosticCode: 'FONT_UNAVAILABLE', resolution: 'load-print-fonts' });
  }
  const shaper = new Shaper(options.measurer, ticker.check);
  const { edition, publication, binding } = source;
  const ctx: LayoutContext = {
    paper: recipe.paper,
    format: recipe.format,
    style,
    lineHeightMillionths: recipe.lineHeightMillionths,
    sheetInsetUm: recipe.sheetInsetUm,
    panelMarginUm: recipe.panelMarginUm,
    showPageNumbers: recipe.showPageNumbers,
    blocks: model.blocks,
    assetSize: (hash) => {
      const asset = assets.get(hash)!;
      return { widthPx: asset.width, heightPx: asset.height };
    },
    placement: (id) => placements.get(id) ?? DEFAULT_PLACEMENT,
    furniture: {
      publicationTitle: source.alone ? null : publication.title,
      editionTitle: edition.title,
      // What a reader of the paper sees: the entry's number, the publisher's fingerprint and the entry's own short code.
      colophon: [...(source.alone ? [edition.title] : [publication.title, `No. ${edition.sequence}`]), `Fingerprint ${shortFingerprint(edition.publisherId)}`, `Issue ${shortFingerprint(binding.editionHash)}`, 'manifest.page'],
    },
    shaper,
    tick: ticker.tick,
  };
  if (frameGeometry(ctx, recipe.bodyMilliPt).maxFrames === 0) {
    invalid('NO_PRINTABLE_AREA', 'the sheet inset and panel margin leave no printable area', '/recipe/panelMarginUm');
  }

  // Search: the preferred candidate, then the floor (if that overflows the edition cannot fit),
  // then bisection for the most preferred candidate that fits. Fit is treated as monotone in
  // preference order; at most `layoutCandidates` layouts are evaluated.
  const list = candidates(recipe);
  const results = new Map<number, CandidateLayout>();
  // The search measures the preferred size, the floor, then bisects between them.
  const most = Math.min(limits.layoutCandidates, list.length <= 1 ? 1 : 2 + Math.ceil(Math.log2(list.length)));
  const evaluate = async (index: number) => {
    const known = results.get(index);
    if (known) return known;
    await ticker.tick();
    const layout = await layoutCandidate(ctx, list[index]!, limits.glyphs);
    if (layout.glyphs > limits.glyphs) overLimit('PROCESSING_LIMIT', 'glyphs', layout.glyphs, limits.glyphs, 'items', 'the edition needs more shaped glyphs than a print plan allows');
    results.set(index, layout);
    options.onProgress?.(Math.min(results.size, most), most);
    return layout;
  };
  const fits = (layout: CandidateLayout) => layout.pagination.overflow === null;
  let layout = await evaluate(0);
  if (!fits(layout) && list.length > 1 && results.size < limits.layoutCandidates) {
    const floor = await evaluate(list.length - 1);
    layout = floor;
    if (fits(floor)) {
      // Invariant: lo does not fit, hi fits.
      let lo = 0;
      let hi = list.length - 1;
      while (hi - lo > 1 && results.size < limits.layoutCandidates) {
        const mid = (lo + hi) >> 1;
        if (fits(await evaluate(mid))) hi = mid;
        else lo = mid;
      }
      layout = results.get(hi)!;
    }
  }
  const evaluated = results.size;
  const built = buildPages(ctx, layout, recipe.includeColophon);
  ticker.check();

  const fontBundleDigest = options.measurer.bundleDigest;
  const sv = styleVersion(recipe.style);
  const used = new Map<string, { fontId: string; digest: Hash; faceIndex: number }>();
  let glyphCount = 0;
  for (const page of built.pages) {
    for (const c of page.commands) {
      if (c.kind !== 'glyphRun') continue;
      glyphCount += c.glyphs.length;
      const face = options.measurer.faces.find((f) => f.digest === c.fontDigest && f.faceIndex === c.faceIndex)!;
      used.set(face.fontId, { fontId: face.fontId, digest: face.digest, faceIndex: face.faceIndex });
    }
  }
  if (glyphCount > limits.glyphs) overLimit('PROCESSING_LIMIT', 'glyphs', glyphCount, limits.glyphs, 'items', 'the edition needs more shaped glyphs than a print plan allows');
  if (used.size === 0) {
    const face = shaper.face(style.fonts.body)!;
    used.set(face.fontId, { fontId: face.fontId, digest: face.digest, faceIndex: face.faceIndex });
  }

  const pageCount = built.pages.length;
  const sides = impose(recipe.paper, recipe.format, pageCount).map((side) => ({
    ...side,
    guides: recipe.showGuides ? sheetGuides(recipe.paper, recipe.format) : [],
  }));
  const plan: PrintPlan = {
    v: 1,
    kind: 'print-plan',
    jobKind: 'edition',
    documentHash: binding.documentHash,
    recipeDigest: await recipeDigest(recipe),
    fontBundleDigest,
    engineVersion: ENGINE_VERSION,
    styleVersion: sv,
    paper: recipe.paper,
    format: recipe.format,
    fonts: [...used.values()].sort((a, b) => (a.fontId < b.fontId ? -1 : a.fontId > b.fontId ? 1 : 0)),
    pages: built.pages,
    sheetSides: sides,
    coverage: planCoverage(built.pages, model),
  };
  const planBytes = canonicalBytes(plan).length;
  if (planBytes > limits.planBytes) overLimit('PROCESSING_LIMIT', 'planBytes', planBytes, limits.planBytes, 'bytes', 'the print plan is larger than its bound');

  // Preflight.
  const diagnostics: Diagnostic[] = [];
  const overflow = overflowReport(layout, model, recipe.paper, recipe.format);
  if (overflow) {
    diagnostics.push(diagnostic({
      code: 'LAYOUT_OVERFLOW',
      severity: 'error',
      message: `The issue does not fit ${recipe.paper} ${recipe.format} at ${layout.candidate.bodyMilliPt / 1000} pt: about ${overflow.deficitPages} more page(s) needed, ${(overflow.deficitUm / 1000).toFixed(1)} mm of content left over. Choose larger paper, another format, or edit the edition.`,
      fieldPath: overflow.firstBlock.sourceRange ? `/document/nodes/${overflow.firstBlock.sourceRange.nodeIndex}` : null,
      occurrenceId: overflow.firstBlock.occurrenceId,
    }));
  }
  for (const m of shaper.missing.slice(0, 64)) {
    diagnostics.push(diagnostic({
      code: 'MISSING_GLYPH',
      severity: 'error',
      message: 'A character cannot be printed and is left out.',
      fieldPath: m.nodeIndex === null ? '/furniture' : `/document/nodes/${m.nodeIndex}/${m.offset}`,
    }));
  }
  for (const o of layout.overwide.slice(0, 64)) {
    diagnostics.push(diagnostic({
      code: 'UNBREAKABLE_OVERFLOW',
      severity: 'error',
      message: 'A single character is wider than the text column.',
      fieldPath: o.nodeIndex === null ? '/furniture' : `/document/nodes/${o.nodeIndex}/${o.offset}`,
    }));
  }
  if (built.mastheadOverflow) {
    diagnostics.push(diagnostic({ code: 'MASTHEAD_OVERFLOW', severity: 'error', message: 'The titles do not fit the first page.' }));
  }
  if (layout.candidate.bodyMilliPt < recipe.bodyMilliPt && !overflow) {
    diagnostics.push(diagnostic({ code: 'FIT_SIZE_REDUCED', severity: 'info', message: `Body text set at ${layout.candidate.bodyMilliPt / 1000} pt to fit.`, fieldPath: '/recipe/bodyMilliPt' }));
  }
  for (const r of layout.pagination.relaxations.slice(0, 64)) {
    diagnostics.push(diagnostic({ code: 'KEEP_RELAXED', severity: 'info', message: 'A block taller than a page was split.' }));
  }
  if (recipe.includeColophon && !built.colophonPlaced && !overflow) {
    diagnostics.push(diagnostic({ code: 'COLOPHON_OMITTED', severity: 'info', message: 'The colophon did not fit within the page limit.', fieldPath: '/recipe/includeColophon' }));
  }
  if (recipe.sheetInsetUm < PRINT_POLICY.defaultSheetInsetUm || recipe.panelMarginUm < PRINT_POLICY.defaultPanelMarginUm[recipe.format]) {
    diagnostics.push(diagnostic({ code: 'CALIBRATION_ADVISED', severity: 'warning', message: 'Margins are below the defaults and may clip. Print a test sheet first.', fieldPath: '/recipe/sheetInsetUm' }));
  }

  // Image resolution and warnings.
  const acknowledged = new Set(recipe.acknowledgedWarnings);
  const issued = new Set<Hash>();
  const imageMetrics: ImageMetric[] = [];
  for (const img of built.images) {
    const asset = assets.get(img.assetHash)!;
    const printed = printedSize(asset);
    const ppi = effectivePpiMilli(printed.width, printed.height, img.resolved.sourceCrop, img.resolved.box);
    const quality = imageQuality(ppi);
    let warningId: Hash | null = null;
    if (quality !== 'normal') {
      const code = quality === 'severe' ? 'LOW_IMAGE_PPI' : 'IMAGE_PPI_BELOW_TARGET';
      warningId = await warningDigest({
        sourceHash: binding.editionHash,
        recipeProjection: warningProjection(recipe),
        diagnosticCode: code,
        sourceOccurrence: img.occurrenceId,
        affectedGeometry: img.resolved.box,
        fontBundleDigest,
        engineVersion: ENGINE_VERSION,
        styleVersion: sv,
      });
      issued.add(warningId);
      const ppiText = (Math.floor(ppi / 100) / 10).toFixed(1);
      diagnostics.push(diagnostic({
        code,
        severity: 'warning',
        message:
          quality === 'severe'
            ? `Image ${img.occurrenceId} prints at ${ppiText} ppi. Below 150 ppi needs an acknowledgment before printing. Use a smaller box or a wider crop.`
            : `Image ${img.occurrenceId} prints at ${ppiText} ppi, below 200 ppi.`,
        fieldPath: `/recipe/imagePlacements`,
        occurrenceId: img.occurrenceId,
        warningId,
        requiresAcknowledgement: quality === 'severe',
        acknowledged: acknowledged.has(warningId),
      }));
    }
    imageMetrics.push({
      occurrenceId: img.occurrenceId,
      assetHash: img.assetHash,
      sourceWidthPx: asset.width,
      sourceHeightPx: asset.height,
      crop: img.resolved.sourceCrop,
      printedWidthUm: img.resolved.box.widthUm,
      printedHeightUm: img.resolved.box.heightUm,
      effectivePpiMilli: ppi,
      quality,
      acknowledged: warningId !== null && acknowledged.has(warningId),
    });
  }
  for (const id of recipe.acknowledgedWarnings) {
    if (!issued.has(id)) {
      diagnostics.push(diagnostic({ code: 'STALE_ACKNOWLEDGEMENT', severity: 'info', message: 'An acknowledgment no longer matches any warning and has no effect.', warningId: id, fieldPath: '/recipe/acknowledgedWarnings' }));
    }
  }

  const blocked = diagnostics.some((d) => d.severity === 'error');
  const metrics: Metrics = {
    logicalPages: pageCount,
    sheetSides: sides.length,
    sheets: Math.max(...sides.map((s) => s.sheetNumber)),
    blankPages: built.pages.filter((p) => p.blank).length,
    glyphs: glyphCount,
    imageOccurrences: model.images.length,
    layoutCandidates: Math.max(1, evaluated),
    planBytes,
    previewRasterBytes: 0,
    minimumBodyMilliPt: layout.candidate.bodyMilliPt,
    missingGlyphs: shaper.missing.length,
    overflowItems: overflow ? overflow.ranges.length + overflow.imageOccurrenceIds.length + overflow.ruleNodeIndexes.length : 0,
    imageMetrics: imageMetrics.sort((a, b) => a.occurrenceId - b.occurrenceId),
  };
  return {
    state: blocked ? 'blocked' : 'ready',
    plan,
    recipe,
    recipeDigest: plan.recipeDigest,
    layoutDigest: await layoutDigest(plan),
    fontBundleDigest,
    engineVersion: ENGINE_VERSION,
    styleVersion: sv,
    metrics,
    diagnostics: diagnostics.slice(0, MAX_DIAGNOSTICS),
    overflow,
    instructions: printInstructions(recipe.paper, recipe.format, pageCount),
  };
}
