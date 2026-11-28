/**
 * Content-free numbered proofs (MP-PRT-018). A proof goes through the same imposition and
 * safe-area geometry as an edition: each logical page shows its number large, an upright
 * arrow, its sheet and side, and its safe area; each sheet side carries the printable
 * boundary, a 100 mm ruler and, when guides are on, the fold and cut marks.
 */
import { canonicalBytes, layoutDigest, proofDigest } from './digest';
import { type CancelSignal, type PrintLimits, makeTicker, resolveLimits } from './compose';
import { invalid, PrintError } from './errors';
import { contentBoxes, impose, pageSize, printInstructions, sheetGuides, sheetSize, type PrintInstructions } from './geometry';
import type { TextMeasurer } from './measure';
import { parseProofSettings } from './parse';
import { ENGINE_VERSION, PRINT_POLICY } from './policy';
import { Shaper, typeset } from './typeset';
import type { DrawCommand, FontRef, Hash, LogicalPage, Metrics, PrintPlan, ProofSettings, Rule, SheetSide } from './types';

export const PROOF_STYLE_VERSION = `${PRINT_POLICY.profileVersion}:proof/1`;
const PROOF_FONTS = { number: 'sans-bold', label: 'sans' } as const;
const INK = '#000000';
const SAFE = '#808080';

export type ProofComposition = {
  state: 'ready';
  plan: PrintPlan;
  settings: ProofSettings;
  recipeDigest: Hash;
  layoutDigest: Hash;
  fontBundleDigest: Hash;
  engineVersion: string;
  styleVersion: string;
  metrics: Metrics;
  instructions: PrintInstructions;
};

const rule = (purpose: Rule['purpose'], x1: number, y1: number, x2: number, y2: number, widthUm = 200, color = INK): Rule => ({
  kind: 'rule',
  purpose,
  from: { xUm: x1, yUm: y1 },
  to: { xUm: x2, yUm: y2 },
  widthUm,
  color,
});

/** A 100 mm ruler with a tick every 10 mm, inside the printable area near the bottom edge. */
export function calibrationRuler(side: { widthUm: number; heightUm: number }, sheetInsetUm: number): Rule[] {
  const length = 100_000;
  const x0 = Math.floor((side.widthUm - length) / 2);
  const y = side.heightUm - sheetInsetUm - 1_000;
  const rules = [rule('calibration', x0, y, x0 + length, y, 150)];
  for (let mm = 0; mm <= 100; mm += 10) {
    const tick = mm % 50 === 0 ? 3_000 : 1_500;
    rules.push(rule('calibration', x0 + mm * 1_000, y - tick, x0 + mm * 1_000, y, 150));
  }
  return rules;
}

/** The printable boundary: the sheet inset as four trim-purpose rules. */
function printableBoundary(side: { widthUm: number; heightUm: number }, inset: number): Rule[] {
  const [l, t, r, b] = [inset, inset, side.widthUm - inset, side.heightUm - inset];
  return [rule('trim', l, t, r, t, 100, SAFE), rule('trim', r, t, r, b, 100, SAFE), rule('trim', r, b, l, b, 100, SAFE), rule('trim', l, b, l, t, 100, SAFE)];
}

export async function composeProof(
  settingsInput: unknown,
  options: { measurer: TextMeasurer; signal?: CancelSignal; now?: () => number; limits?: Partial<PrintLimits> },
): Promise<ProofComposition> {
  const settings = parseProofSettings(settingsInput);
  const limits = resolveLimits(options.limits);
  const ticker = makeTicker(options, limits);
  const shaper = new Shaper(options.measurer, ticker.check);
  const faces = { number: shaper.face(PROOF_FONTS.number), label: shaper.face(PROOF_FONTS.label) };
  if (!faces.number || !faces.label) {
    throw new PrintError({ code: 'MISSING_CONTENT', message: 'the proof fonts are not loaded', diagnosticCode: 'FONT_UNAVAILABLE', resolution: 'load-print-fonts' });
  }
  const { paper, format, logicalPages, sheetInsetUm, panelMarginUm } = settings;
  const size = pageSize(paper, format);
  const boxes = contentBoxes(paper, format, logicalPages, sheetInsetUm, panelMarginUm);
  if (boxes.some((b) => b === null)) invalid('NO_PRINTABLE_AREA', 'the sheet inset and panel margin leave no printable area', '/panelMarginUm');
  const sides = impose(paper, format, logicalPages);
  const where = new Map<number, SheetSide>();
  for (const side of sides) for (const p of side.panels) where.set(p.pageNumber, side);

  const numberSize = Math.min(144_000, Math.floor(((size.heightUm / 4) * 72_000) / 25_400));
  const labelSize = 9_000;
  const line = (text: string, face: NonNullable<typeof faces.number>, sizeMilliPt: number, widthUm: number) =>
    typeset([{ kind: 'text', source: null, text, start: 0, end: text.length, style: { bold: false, italic: false, code: false } }], {
      widthUm,
      sizeMilliPt,
      lineHeightMillionths: 1_200_000,
      preformatted: false,
      fontFor: () => face,
      color: INK,
      furniturePurpose: 'proof',
      align: 'center',
    }, shaper).lines;

  const pages: LogicalPage[] = [];
  for (let n = 1; n <= logicalPages; n++) {
    ticker.check();
    const box = boxes[n - 1]!;
    const side = where.get(n)!;
    const commands: DrawCommand[] = [];
    const cx = box.xUm + Math.floor(box.widthUm / 2);
    // Safe area.
    const [l, t, r, b] = [box.xUm, box.yUm, box.xUm + box.widthUm, box.yUm + box.heightUm];
    commands.push(rule('calibration', l, t, r, t, 100, SAFE), rule('calibration', r, t, r, b, 100, SAFE), rule('calibration', r, b, l, b, 100, SAFE), rule('calibration', l, b, l, t, 100, SAFE));
    // Upright arrow in the top quarter.
    const arrowTop = t + Math.floor(box.heightUm / 12);
    const arrowBottom = t + Math.floor(box.heightUm / 4);
    const head = Math.floor((arrowBottom - arrowTop) / 3);
    commands.push(rule('calibration', cx, arrowBottom, cx, arrowTop, 500), rule('calibration', cx, arrowTop, cx - head, arrowTop + head, 500), rule('calibration', cx, arrowTop, cx + head, arrowTop + head, 500));
    // Large page number, then the sheet and side.
    let y = t + Math.floor(box.heightUm / 3);
    for (const [text, face, sz] of [
      [String(n), faces.number, numberSize],
      [`Sheet ${side.sheetNumber} ${side.side}`, faces.label, labelSize],
    ] as const) {
      for (const ln of line(text, face, sz, box.widthUm)) {
        for (const run of ln.runs) commands.push({ ...run, glyphs: run.glyphs.map((g) => ({ ...g, xUm: g.xUm + box.xUm, yUm: y + ln.baselineUm + g.yUm })) });
        y += ln.heightUm;
      }
    }
    pages.push({ pageNumber: n, widthUm: size.widthUm, heightUm: size.heightUm, contentBox: box, blank: false, commands });
  }

  const sheet = sheetSize(paper, format);
  const sheetSides = sides.map((s) => ({
    ...s,
    guides: [...(settings.showGuides ? sheetGuides(paper, format) : []), ...printableBoundary(sheet, sheetInsetUm), ...calibrationRuler(sheet, sheetInsetUm)],
  }));
  const fonts: FontRef[] = [faces.label, faces.number]
    .map((f) => ({ fontId: f.fontId, digest: f.digest, faceIndex: f.faceIndex }))
    .sort((a, b) => (a.fontId < b.fontId ? -1 : 1));
  const recipeDigest = await proofDigest(settings);
  const plan: PrintPlan = {
    v: 1,
    kind: 'print-plan',
    jobKind: 'proof',
    documentHash: null,
    recipeDigest,
    fontBundleDigest: options.measurer.bundleDigest,
    engineVersion: ENGINE_VERSION,
    styleVersion: PROOF_STYLE_VERSION,
    paper,
    format,
    fonts,
    pages,
    sheetSides,
    coverage: { textNodes: 0, sourceUtf16Units: 0, coveredUtf16Units: 0, imageOccurrences: 0, coveredImageOccurrences: 0, sourceRanges: [], imageOccurrenceIds: [] },
  };
  const planBytes = canonicalBytes(plan).length;
  const glyphs = pages.reduce((s, p) => s + p.commands.reduce((t, c) => t + (c.kind === 'glyphRun' ? c.glyphs.length : 0), 0), 0);
  return {
    state: 'ready',
    plan,
    settings,
    recipeDigest,
    layoutDigest: await layoutDigest(plan),
    fontBundleDigest: options.measurer.bundleDigest,
    engineVersion: ENGINE_VERSION,
    styleVersion: PROOF_STYLE_VERSION,
    metrics: {
      logicalPages,
      sheetSides: sheetSides.length,
      sheets: Math.max(...sheetSides.map((s) => s.sheetNumber)),
      blankPages: 0,
      glyphs,
      imageOccurrences: 0,
      layoutCandidates: 1,
      planBytes,
      previewRasterBytes: 0,
      minimumBodyMilliPt: PRINT_POLICY.bodyFloorMilliPt[format],
      missingGlyphs: shaper.missing.length,
      overflowItems: 0,
      imageMetrics: [],
    },
    instructions: printInstructions(paper, format, logicalPages),
  };
}
