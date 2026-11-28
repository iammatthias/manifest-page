/**
 * The plot of one accepted print plan (MP-PEX-006 to MP-PEX-011). Every sheet side the plan
 * prints becomes one plot page of the same size, drawn from the same placements: glyphs are the
 * outlines of the plan's own shaped glyphs, rules are strokes, guides are real dashes, images
 * are dithered into hatch or stipple marks. Each mark belongs to one pen, every stroke envelope
 * (centre line plus half the pen width) stays inside the sheet's printable region, and limits
 * stop the work as soon as they are passed, before any file is built.
 */
import { domainDigest } from '../digest';
import { invalid, overLimit, PrintError } from '../errors';
import { milliPtToUm } from '../measure';
import type { Color, Diagnostic, GlyphRun, Hash, PanelPlacement, Point, PrintPlan, RasterBox, Rect, Rule, SheetSide } from '../types';
import { dither, effectiveColor, linearOf, type Rgb } from './dither';
import { clipPolyline, dashes, dedupe, FLATTEN_TOLERANCE_UM, flattenPath, hatchFill, inset, placeInPanel, polylineLength, rotateAbout, simplify } from './geometry';
import { nearestOrder, travelOf, type Stroke } from './order';
import { PLOT_ALGORITHM_VERSION, PLOT_DOMAINS, PLOT_POLICY, plotterRecipeDigest, requireOutlinedText } from './recipe';
import type { GlyphOutlines, Pen, PlotMark, PlotterMetrics, PlotterPage, PlotterRecipe, Raster } from './types';
import { darkestPen, dotCircles, toneOf } from './dots';
import type { Treatment } from '@manifest/protocol';

export type PlotLimits = { marks: number; segments: number; sampleCells: number; deadlineMs: number };

export type PlotInput = {
  plan: PrintPlan;
  layoutDigest: Hash;
  /** The print recipe's sheet inset: the sheet's printable boundary. */
  sheetInsetUm: number;
  outlines: GlyphOutlines;
  /** Decoded asset pixels by asset hash. An image whose pixels are missing blocks the plot. */
  rasters: ReadonlyMap<Hash, Raster>;
  /** Each image's treatment (DESIGN.md MP2-171); absent is a photo. Dots are drawn as circles. */
  treatments?: ReadonlyMap<Hash, Treatment>;
  recipe: PlotterRecipe;
};

export type PlotOptions = {
  signal?: { readonly aborted: boolean };
  now?: () => number;
  yieldControl?: () => Promise<void>;
  limits?: Partial<PlotLimits>;
};

export type PlotComposition = {
  recipe: PlotterRecipe;
  recipeDigest: Hash;
  plotDigest: Hash;
  layoutDigest: Hash;
  algorithmVersion: string;
  pages: PlotterPage[];
  /** Marks that are registration crosses, which the SVG writer puts in their own group. */
  registrationMarkIds: number[];
  metrics: PlotterMetrics;
  diagnostics: Diagnostic[];
};

const REGISTRATION_ARM_UM = 4_000;
const REGISTRATION_OFFSET_UM = 3_000;
const FOLD_DASH = [3_000, 2_000] as const;

type PenStroke = Stroke & { penId: number; stipple: boolean; registration: boolean };

const diagnostic = (code: string, severity: Diagnostic['severity'], message: string, fieldPath: string | null = null, occurrenceId: number | null = null): Diagnostic => ({
  code,
  message,
  severity,
  fieldPath,
  occurrenceId,
  warningId: null,
  requiresAcknowledgement: false,
  acknowledged: false,
});

/** The plot's sheet sides: physical sheets for folded formats, pages for the reading format. */
function plotSides(plan: PrintPlan, recipe: PlotterRecipe): SheetSide[] {
  if (plan.format === 'booklet') {
    throw new PrintError({ code: 'INVALID_ARGUMENT', message: 'A booklet is printed on both sides. Plot a mini or pages in order.', diagnosticCode: 'DUPLEX_PLOT_UNSUPPORTED', fieldPath: '/recipe/view', resolution: 'choose-single-sided-format' });
  }
  if (recipe.view === 'reading' && plan.format !== 'reading') {
    throw new PrintError({ code: 'INVALID_ARGUMENT', message: 'Choose Pages to plot pages in order.', diagnosticCode: 'READING_FORMAT_REQUIRED', fieldPath: '/recipe/view', resolution: 'prepare-reading-format' });
  }
  return plan.sheetSides;
}

/** The pen nearest a plan colour in linear light; ties go to the earlier pen in the order. */
function penChooser(recipe: PlotterRecipe) {
  const ordered = recipe.penOrder.map((id) => recipe.pens.find((p) => p.penId === id)!);
  const cache = new Map<Color, Pen>();
  return (color: Color): Pen => {
    const hit = cache.get(color);
    if (hit) return hit;
    const c = linearOf(color);
    let best = ordered[0]!;
    let bestD = Infinity;
    for (const pen of ordered) {
      const p = linearOf(pen.color);
      const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = pen;
      }
    }
    cache.set(color, best);
    return best;
  };
}

export async function composePlot(input: PlotInput, options: PlotOptions = {}): Promise<PlotComposition> {
  const { plan, recipe } = input;
  const limits: PlotLimits = { marks: PLOT_POLICY.plotMarks, segments: PLOT_POLICY.plotSegments, sampleCells: PLOT_POLICY.plotSampleCells, deadlineMs: PLOT_POLICY.plotDeadlineMs, ...options.limits };
  const now = options.now ?? (() => Date.now());
  const started = now();
  if (recipe.layoutDigest !== input.layoutDigest) invalid('STALE_LAYOUT', 'The layout changed. Prepare the plot again.', '/recipe/layoutDigest');
  requireOutlinedText(recipe);
  const sides = plotSides(plan, recipe);

  const penFor = penChooser(recipe);
  const ordered = recipe.penOrder.map((id) => recipe.pens.find((p) => p.penId === id)!);
  const paper = linearOf(recipe.paperColor);
  const diagnostics: Diagnostic[] = [];
  let marks = 0;
  let segments = 0;
  let sampleCells = 0;
  let work = 0;

  const checkpoint = async () => {
    if (options.signal?.aborted) throw new PrintError({ code: 'CANCELLED', message: 'The plot was cancelled.' });
    if (now() - started > limits.deadlineMs) overLimit('PROCESSING_LIMIT', 'plotDeadline', now() - started, limits.deadlineMs, 'milliseconds', 'Preparing the plot took more than 30 seconds. Try fewer pages or plain outlined letters.');
    await (options.yieldControl ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0))))();
  };

  // What to change when a limit is passed: the costliest choice first, then the edition itself.
  const remedy = recipe.textTreatment.fill === 'hatch' ? 'Use outlined letters.' : plan.pages.some((p) => p.commands.some((c) => c.kind === 'raster')) ? 'Use larger image cells, or leave images out.' : 'This issue is too long to plot as one job.';
  const pages: { side: SheetSide; strokes: PenStroke[] }[] = [];
  for (const side of sides) {
    const sheet: Rect = { xUm: 0, yUm: 0, widthUm: side.widthUm, heightUm: side.heightUm };
    const drawable = inset(sheet, input.sheetInsetUm) ?? sheet;
    const bounds = new Map<number, Rect | null>(recipe.pens.map((p) => [p.penId, inset(drawable, Math.ceil(p.widthUm / 2))]));
    const strokes: PenStroke[] = [];

    const add = (pen: Pen, points: readonly Point[], stipple = false, registration = false) => {
      const box = bounds.get(pen.penId);
      if (!box) return;
      for (const piece of clipPolyline(dedupe(points), box)) {
        const simple = stipple ? piece : simplify(piece, recipe.simplifyToleranceUm);
        if (simple.length < 2) continue;
        marks++;
        segments += simple.length - 1;
        if (marks > limits.marks) overLimit('PROCESSING_LIMIT', 'plotMarks', marks, limits.marks, 'items', `The plot needs more than ${limits.marks.toLocaleString('en')} separate lines, the most one plot can hold. ${remedy}`);
        if (segments > limits.segments) overLimit('PROCESSING_LIMIT', 'plotSegments', segments, limits.segments, 'items', `The plot needs more than ${limits.segments.toLocaleString('en')} line segments, the most one plot can hold. ${remedy}`);
        strokes.push({ points: simple, penId: pen.penId, stipple, registration });
      }
    };

    for (const panel of side.panels) {
      const page = plan.pages[panel.pageNumber - 1];
      if (!page) continue;
      for (const command of page.commands) {
        if (command.kind === 'glyphRun') glyphs(command, panel, input.outlines, penFor(command.color), recipe, add);
        else if (command.kind === 'rule') rule(command, (p) => placeInPanel(p, panel), penFor(command.color), add);
        else {
          sampleCells +=
            input.treatments?.get(command.assetHash)?.kind === 'dots'
              ? dotsImage(command, panel, input.rasters, recipe, ordered, add, diagnostics, sampleCells, limits.sampleCells)
              : image(command, panel, input.rasters, recipe, ordered, paper, add, diagnostics, sampleCells, limits.sampleCells);
        }
        if (++work % 400 === 0) await checkpoint();
      }
    }
    const guidePen = ordered[0]!;
    for (const guide of side.guides) rule(guide, (p) => p, guidePen, add);
    if (recipe.registrationMarks) for (const pen of ordered) for (const cross of registration(drawable)) add(pen, cross, false, true);
    pages.push({ side, strokes });
    await checkpoint();
  }

  // Order within each pen, pens in the recipe's order, and number the marks.
  let originalTravel = 0;
  let travel = 0;
  let draw = 0;
  let colorChanges = 0;
  const out: PlotterPage[] = [];
  let markId = 0;
  const registrationMarkIds: number[] = [];
  for (const [i, { side, strokes }] of pages.entries()) {
    const pageMarks: PlotMark[] = [];
    let pensOnPage = 0;
    for (const pen of ordered) {
      const mine = strokes.filter((s) => s.penId === pen.penId);
      if (mine.length === 0) continue;
      pensOnPage++;
      originalTravel += travelOf(mine);
      const sorted = recipe.pathOrder === 'nearest' ? nearestOrder(mine, recipe.allowReversal) : mine;
      travel += travelOf(sorted);
      for (const s of sorted) {
        draw += polylineLength(s.points);
        if (s.registration) registrationMarkIds.push(markId);
        pageMarks.push(
          s.stipple
            ? { kind: 'stipple', markId: markId++, penId: pen.penId, from: s.points[0]!, to: s.points[s.points.length - 1]! }
            : { kind: 'polyline', markId: markId++, penId: pen.penId, points: s.points },
        );
      }
    }
    colorChanges += Math.max(0, pensOnPage - 1);
    out.push({ pageNumber: i + 1, widthUm: side.widthUm, heightUm: side.heightUm, marks: pageMarks });
  }

  for (const pen of ordered) {
    if (!out.some((p) => p.marks.some((m) => m.penId === pen.penId))) diagnostics.push(diagnostic('PEN_UNUSED', 'info', `${pen.label} draws nothing on this plot.`, '/recipe/pens'));
  }
  if (recipe.textTreatment.fill === 'hatch') diagnostics.push(diagnostic('TEXT_FILL_COST', 'warning', 'Filled letters take many more lines and much longer to plot.', '/recipe/textTreatment/fill'));
  const smallest = smallestText(plan);
  const widest = Math.max(...recipe.pens.map((p) => p.widthUm));
  if (smallest !== null && widest * 8 > milliPtToUm(smallest)) {
    diagnostics.push(diagnostic('TEXT_TOO_SMALL_FOR_PEN', 'warning', `Text as small as ${smallest / 1000} pt may fill in with a ${widest / 1000} mm pen. A finer pen keeps it readable.`, '/recipe/pens'));
  }

  const speed = recipe.speedModel;
  const penLifts = marks;
  const estimatedDurationMilliseconds = Math.round((draw / speed.drawUmPerSecond + travel / speed.travelUmPerSecond) * 1000 + penLifts * speed.liftMilliseconds + colorChanges * speed.penChangeMilliseconds);
  const estimatedSvgBytes = estimateSvgBytes(out, ordered.length);
  if (estimatedSvgBytes > PLOT_POLICY.svgTotalBytes) overLimit('PROCESSING_LIMIT', 'svgTotalBytes', estimatedSvgBytes, PLOT_POLICY.svgTotalBytes, 'bytes', 'The plot files would be larger than 20 MiB. Plot fewer pages, or lower the image density.');
  const metrics: PlotterMetrics = {
    pages: out.length,
    pens: ordered.length,
    marks,
    segments,
    sampleCells,
    originalTravelUm: Math.round(originalTravel),
    travelUm: Math.round(travel),
    drawUm: Math.round(draw),
    penLifts,
    colorChanges,
    estimatedDurationMilliseconds,
    durationIsEstimate: true,
    estimatedSvgBytes,
  };
  const recipeDigest = await plotterRecipeDigest(recipe);
  const plotDigest = await domainDigest(PLOT_DOMAINS.plot, { algorithmVersion: PLOT_ALGORITHM_VERSION, layoutDigest: input.layoutDigest, recipeDigest, pages: out });
  return { recipe, recipeDigest, plotDigest, layoutDigest: input.layoutDigest, algorithmVersion: PLOT_ALGORITHM_VERSION, pages: out, registrationMarkIds, metrics, diagnostics };
}

type Add = (pen: Pen, points: readonly Point[], stipple?: boolean, registration?: boolean) => void;

/** Each glyph's outline contours, placed exactly where the plan puts the glyph, then into the panel. */
function glyphs(run: GlyphRun, panel: PanelPlacement, outlines: GlyphOutlines, pen: Pen, recipe: PlotterRecipe, add: Add) {
  const table = outlines[run.fontDigest];
  if (!table) throw new PrintError({ code: 'MISSING_CONTENT', message: 'A letter shape is missing. Reload the page.', diagnosticCode: 'FONT_UNAVAILABLE', resolution: 'load-print-fonts', retryable: true });
  const k = (run.fontSizeMilliPt * 25_400) / (table.unitsPerEm * 72_000);
  const tolerance = FLATTEN_TOLERANCE_UM / k;
  for (const g of run.glyphs) {
    const d = table.glyphs[g.glyphId];
    if (d === undefined) throw new PrintError({ code: 'MISSING_CONTENT', message: 'A letter shape is missing. Reload the page.', diagnosticCode: 'MISSING_GLYPH', resolution: 'load-print-fonts', retryable: true });
    const contours = flattenPath(d, tolerance).map((c) => c.map((p) => placeInPanel({ xUm: Math.round(g.xUm + p.x * k), yUm: Math.round(g.yUm - p.y * k) }, panel)));
    for (const c of contours) add(pen, c);
    if (recipe.textTreatment.fill === 'hatch') for (const line of hatchFill(contours, pen.widthUm, Math.ceil(pen.widthUm / 2))) add(pen, line);
  }
}

/** A rule as one stroke, or parallel strokes when it is wider than the pen; fold guides as dashes. */
function rule(r: Rule, place: (p: Point) => Point, pen: Pen, add: Add) {
  const from = place(r.from);
  const to = place(r.to);
  if (r.purpose === 'fold') {
    for (const dash of dashes(from, to, FOLD_DASH[0], FOLD_DASH[1])) add(pen, dash);
    return;
  }
  const count = Math.max(1, Math.ceil(r.widthUm / pen.widthUm));
  const horizontal = Math.abs(to.yUm - from.yUm) <= Math.abs(to.xUm - from.xUm);
  for (let i = 0; i < count; i++) {
    const offset = Math.round((i - (count - 1) / 2) * Math.min(pen.widthUm, r.widthUm / count));
    const shift = (p: Point): Point => (horizontal ? { xUm: p.xUm, yUm: p.yUm + offset } : { xUm: p.xUm + offset, yUm: p.yUm });
    add(pen, [shift(from), shift(to)]);
  }
}

/** Corner crosses just inside the printable region, drawn by every pen so registration can be checked. */
function registration(drawable: Rect): Point[][] {
  const out: Point[][] = [];
  const o = REGISTRATION_OFFSET_UM + REGISTRATION_ARM_UM;
  for (const x of [drawable.xUm + o, drawable.xUm + drawable.widthUm - o]) {
    for (const y of [drawable.yUm + o, drawable.yUm + drawable.heightUm - o]) {
      out.push([{ xUm: x - REGISTRATION_ARM_UM, yUm: y }, { xUm: x + REGISTRATION_ARM_UM, yUm: y }]);
      out.push([{ xUm: x, yUm: y - REGISTRATION_ARM_UM }, { xUm: x, yUm: y + REGISTRATION_ARM_UM }]);
    }
  }
  return out;
}

/** Dithers one image into marks; returns the number of cells sampled. */
/** A dots image (dots.ts): the reader's screen as circles in the darkest pen, each dot one sampled cell. */
function dotsImage(
  r: RasterBox,
  panel: PanelPlacement,
  rasters: ReadonlyMap<Hash, Raster>,
  recipe: PlotterRecipe,
  ordered: readonly Pen[],
  add: Add,
  diagnostics: Diagnostic[],
  sampledSoFar: number,
  cellLimit: number,
): number {
  const settings = recipe.imageSettings.find((s) => s.occurrenceId === r.occurrenceId);
  if (settings && !settings.enabled) {
    diagnostics.push(diagnostic('IMAGE_OMITTED', 'info', `Image ${r.occurrenceId + 1} is left out of the plot.`, '/recipe/imageSettings', r.occurrenceId));
    return 0;
  }
  const raster = rasters.get(r.assetHash);
  if (!raster) throw new PrintError({ code: 'MISSING_CONTENT', message: `The pixels of image ${r.occurrenceId + 1} could not be read.`, diagnosticCode: 'IMAGE_UNAVAILABLE', resolution: 'omit-image-or-retry', retryable: true }, [r.assetHash]);
  const pen = darkestPen(ordered);
  const { rings, dots } = dotCircles(toneOf(raster, r.sourceCrop), r.box, pen, settings?.invert ?? false);
  if (sampledSoFar + dots > cellLimit) overLimit('PROCESSING_LIMIT', 'plotSampleCells', sampledSoFar + dots, cellLimit, 'items', 'The images need more than 1,000,000 cells at this density. Choose a larger cell size.');
  const place = (p: Point) => placeInPanel(rotateAbout(p, r.box, r.rotation), panel);
  for (const ring of rings) add(pen, ring.map(place));
  return dots;
}

function image(
  r: RasterBox,
  panel: PanelPlacement,
  rasters: ReadonlyMap<Hash, Raster>,
  recipe: PlotterRecipe,
  ordered: readonly Pen[],
  paper: Rgb,
  add: Add,
  diagnostics: Diagnostic[],
  sampledSoFar: number,
  cellLimit: number,
): number {
  const settings = recipe.imageSettings.find((s) => s.occurrenceId === r.occurrenceId) ?? { occurrenceId: r.occurrenceId, enabled: true, brightnessMillionths: 1_000_000, contrastMillionths: 1_000_000, invert: false };
  if (!settings.enabled) {
    diagnostics.push(diagnostic('IMAGE_OMITTED', 'info', `Image ${r.occurrenceId + 1} is left out of the plot.`, '/recipe/imageSettings', r.occurrenceId));
    return 0;
  }
  const raster = rasters.get(r.assetHash);
  if (!raster) throw new PrintError({ code: 'MISSING_CONTENT', message: `The pixels of image ${r.occurrenceId + 1} could not be read.`, diagnosticCode: 'IMAGE_UNAVAILABLE', resolution: 'omit-image-or-retry', retryable: true }, [r.assetHash]);
  const pitch = recipe.cellPitchUm;
  const cols = Math.floor(r.box.widthUm / pitch);
  const rows = Math.floor(r.box.heightUm / pitch);
  if (cols < 1 || rows < 1) return 0;
  if (sampledSoFar + cols * rows > cellLimit) overLimit('PROCESSING_LIMIT', 'plotSampleCells', sampledSoFar + cols * rows, cellLimit, 'items', 'The images need more than 1,000,000 cells at this density. Choose a larger cell size.');
  const widest = Math.max(...ordered.map((p) => p.widthUm));
  const coverageOf = (pen: Pen) => {
    const length = recipe.mark === 'hatch' ? pitch : Math.max(recipe.minimumMarkLengthUm, pen.widthUm);
    const area = (pen.widthUm * length) / (pitch * pitch);
    return Math.min(area, 1, recipe.maximumCoverageMillionths / 1_000_000);
  };
  const entries: Rgb[] = [paper, ...ordered.map((pen) => effectiveColor(paper, linearOf(pen.color), coverageOf(pen)))];
  const cells = dither({ raster, crop: r.sourceCrop, cols, rows, paper, entries, settings, algorithm: recipe.algorithm });
  if (recipe.mark === 'stipple' && recipe.minimumMarkLengthUm + widest > pitch) {
    diagnostics.push(diagnostic('MARK_OVERLAP', 'warning', `Stipple marks overlap at this cell size. Use cells of at least ${(recipe.minimumMarkLengthUm + widest) / 1000} mm.`, '/recipe/cellPitchUm', r.occurrenceId));
  }
  // Cells sit centred in the box; marks are made in the box, turned with the raster, then placed in the panel.
  const x0 = r.box.xUm + Math.floor((r.box.widthUm - cols * pitch) / 2);
  const y0 = r.box.yUm + Math.floor((r.box.heightUm - rows * pitch) / 2);
  const place = (p: Point) => placeInPanel(rotateAbout(p, r.box, r.rotation), panel);
  for (let row = 0; row < rows; row++) {
    const y = y0 + row * pitch + Math.floor(pitch / 2);
    let col = 0;
    while (col < cols) {
      const entry = cells[row * cols + col]!;
      if (entry === 0) {
        col++;
        continue;
      }
      const pen = ordered[entry - 1]!;
      const half = Math.ceil(pen.widthUm / 2);
      if (recipe.mark === 'stipple') {
        const cx = x0 + col * pitch + Math.floor(pitch / 2);
        const l = Math.max(recipe.minimumMarkLengthUm, 1);
        add(pen, [place({ xUm: cx - Math.floor(l / 2), yUm: y }), place({ xUm: cx + Math.ceil(l / 2), yUm: y })], true);
        col++;
        continue;
      }
      // Hatch: a run of cells for the same pen is one stroke, its ends inside the run by half the pen.
      let end = col + 1;
      while (end < cols && cells[row * cols + end] === entry) end++;
      let a = x0 + col * pitch + half;
      let b = x0 + end * pitch - half;
      if (b - a < recipe.minimumMarkLengthUm) {
        const mid = Math.floor((a + b) / 2);
        a = Math.max(r.box.xUm + half, mid - Math.floor(recipe.minimumMarkLengthUm / 2));
        b = Math.min(r.box.xUm + r.box.widthUm - half, a + recipe.minimumMarkLengthUm);
      }
      if (b > a) add(pen, [place({ xUm: a, yUm: y }), place({ xUm: b, yUm: y })]);
      col = end;
    }
  }
  return cols * rows;
}

function smallestText(plan: PrintPlan): number | null {
  let smallest: number | null = null;
  for (const page of plan.pages) for (const c of page.commands) if (c.kind === 'glyphRun' && c.purpose === 'content' && (smallest === null || c.fontSizeMilliPt < smallest)) smallest = c.fontSizeMilliPt;
  return smallest;
}

const digits = (n: number) => String(n).length;

/** The byte length of the path data the SVG writer will emit, plus a fixed allowance per page and pen. */
export function estimateSvgBytes(pages: readonly PlotterPage[], pens: number): number {
  let total = 0;
  for (const page of pages) {
    total += 2_048 + pens * 256;
    for (const m of page.marks) {
      const pts = m.kind === 'stipple' ? [m.from, m.to] : m.points;
      total += 14; // <path d=""/>\n
      for (const p of pts) total += 2 + digits(p.xUm) + digits(p.yUm);
    }
  }
  return total;
}
