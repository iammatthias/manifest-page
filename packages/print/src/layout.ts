/**
 * One layout candidate: typeset every block at a body size and spacing, flow the blocks into
 * the format's body frames, and build logical pages with covers, folios and colophon.
 *
 * Body frames share the smallest content box width and height among the body pages, anchored
 * at each page's own content box, so every line fits every page's safe area.
 */
import { contentBoxes, pageSize } from './geometry';
import { placeImage, type PlacementSettings, type ResolvedImage } from './images';
import { linePitchUm, milliPtToUm, type FontFace } from './measure';
import { paginate, type FlowBlock, type Pagination } from './paginate';
import type { Block, InlineStyle, TextPiece } from './source';
import type { StyleProfile } from './styles';
import { typeset, type Line, type Shaper } from './typeset';
import type { DrawCommand, Format, GlyphRun, LogicalPage, Paper, Rect, RunPurpose } from './types';

export type Candidate = { bodyMilliPt: number; spacing: 'normal' | 'compact' };

export type Furniture = {
  /** Null for an issue without a publication: its own title is the masthead. */
  publicationTitle: string | null;
  editionTitle: string;
  colophon: string[] | null;
};

export type LayoutContext = {
  paper: Paper;
  format: Format;
  style: StyleProfile;
  lineHeightMillionths: number;
  sheetInsetUm: number;
  panelMarginUm: number;
  showPageNumbers: boolean;
  blocks: readonly Block[];
  /** Pixel size per asset hash. */
  assetSize: (hash: string) => { widthPx: number; heightPx: number };
  placement: (occurrenceId: number) => PlacementSettings;
  furniture: Furniture;
  shaper: Shaper;
  /** Cooperative boundary between blocks. */
  tick: () => Promise<void>;
};

type BlockLayout =
  | { kind: 'lines'; lines: Line[]; xUm: number; marker: Line | null; quote: boolean; indentStepUm: number }
  | { kind: 'image'; slot: { widthUm: number; heightUm: number }; xUm: number; occurrenceId: number; assetHash: string; marker: Line | null; quote: boolean; indentStepUm: number }
  | { kind: 'rule'; heightUm: number; xUm: number; widthUm: number; quote: boolean; indentStepUm: number };

export type CandidateLayout = {
  candidate: Candidate;
  pagination: Pagination;
  layouts: BlockLayout[];
  flow: FlowBlock[];
  /** Blocks moved out of the flow onto the front cover. */
  coverImage: number | null;
  frames: Frames;
  overwide: { nodeIndex: number | null; offset: number }[];
  glyphs: number;
};

export type Frames = {
  maxFrames: number;
  widthUm: number;
  heightUm: number;
  /** Height of frame 0, which is smaller on a reading page under the masthead. */
  firstHeightUm: number;
  firstPage: number;
  boxes: Rect[];
  folioBandUm: number;
  mastheadUm: number;
};

const PLAIN: InlineStyle = { bold: false, italic: false, code: false };
const RULE_WIDTH_UM = 200;

export function fontFor(style: StyleProfile, shaper: Shaper, role: keyof StyleProfile['fonts']): FontFace {
  return shaper.face(style.fonts[role])!;
}

const bodyFont = (style: StyleProfile, shaper: Shaper) => (s: InlineStyle) =>
  fontFor(style, shaper, s.code ? 'mono' : s.bold && s.italic ? 'boldItalic' : s.bold ? 'bold' : s.italic ? 'italic' : 'body');

const furniturePiece = (text: string): TextPiece => ({ kind: 'text', source: null, text, start: 0, end: text.length, style: PLAIN });

/** Center-aligned furniture lines. */
function furnitureLines(
  ctx: LayoutContext,
  texts: readonly string[],
  role: keyof StyleProfile['fonts'],
  sizeMilliPt: number,
  widthUm: number,
  purpose: Exclude<RunPurpose, 'content'>,
): Line[] {
  const face = fontFor(ctx.style, ctx.shaper, role);
  return texts.flatMap(
    (text) =>
      typeset([furniturePiece(text)], {
        widthUm,
        sizeMilliPt,
        lineHeightMillionths: 1_200_000,
        preformatted: false,
        fontFor: () => face,
        color: ctx.style.ink,
        furniturePurpose: purpose,
        align: 'center',
      }, ctx.shaper).lines,
  );
}

const linesHeight = (lines: readonly Line[]) => lines.reduce((s, l) => s + l.heightUm, 0);

/**
 * Publication and edition titles, centred. The title starts at the style's masthead scale and
 * steps down by tenths, never below 8 pt, until both fit `maxHeightUm`.
 */
function mastheadLines(ctx: LayoutContext, body: number, widthUm: number, maxHeightUm: number) {
  const { publicationTitle, editionTitle } = ctx.furniture;
  const edition = publicationTitle === null ? [] : furnitureLines(ctx, [editionTitle], 'heading', Math.max(8_000, Math.round((body * 1_250_000) / 1_000_000)), widthUm, 'folio');
  let size = Math.round((body * ctx.style.mastheadScale) / 1_000_000);
  for (;;) {
    const title = furnitureLines(ctx, [publicationTitle ?? editionTitle], 'masthead', size, widthUm, 'folio');
    if (linesHeight(title) + linesHeight(edition) <= maxHeightUm || size <= 8_000) return [...title, ...edition];
    size = Math.max(8_000, Math.floor((size * 9) / 10));
  }
}

export function frameGeometry(ctx: LayoutContext, body: number): Frames {
  const pages = ctx.format === 'mini8' ? 8 : ctx.format === 'booklet' ? 32 : 64;
  const boxes = contentBoxes(ctx.paper, ctx.format, pages, ctx.sheetInsetUm, ctx.panelMarginUm);
  const bodyPages = ctx.format === 'mini8' ? [2, 3, 4, 5, 6, 7] : ctx.format === 'booklet' ? [2, 3] : [1];
  const usable = bodyPages.map((p) => boxes[p - 1]);
  if (usable.some((b) => b === null) || boxes.some((b) => b === null)) {
    return { maxFrames: 0, widthUm: 0, heightUm: 0, firstHeightUm: 0, firstPage: 1, boxes: [], folioBandUm: 0, mastheadUm: 0 };
  }
  const real = boxes as Rect[];
  const widthUm = Math.min(...usable.map((b) => b!.widthUm));
  const fullHeight = Math.min(...usable.map((b) => b!.heightUm));
  const folioBandUm = ctx.showPageNumbers ? linePitchUm(ctx.style.folioMilliPt, 1_200_000) + linePitchUm(body, 500_000) : 0;
  const heightUm = Math.max(0, fullHeight - folioBandUm);
  const mastheadUm = ctx.format === 'reading' ? linesHeight(mastheadLines(ctx, body, widthUm, Math.floor(heightUm * 0.3))) + linePitchUm(body, ctx.lineHeightMillionths) : 0;
  return {
    maxFrames: ctx.format === 'mini8' ? 6 : ctx.format === 'booklet' ? 30 : 64,
    widthUm,
    heightUm,
    firstHeightUm: Math.max(0, heightUm - mastheadUm),
    firstPage: ctx.format === 'reading' ? 1 : 2,
    boxes: real,
    folioBandUm,
    mastheadUm,
  };
}

export async function layoutCandidate(ctx: LayoutContext, candidate: Candidate, glyphBudget: number): Promise<CandidateLayout> {
  const { style, shaper } = ctx;
  const body = candidate.bodyMilliPt;
  const frames = frameGeometry(ctx, body);
  const pitch = linePitchUm(body, ctx.lineHeightMillionths);
  const token = (millionths: number) => Math.round((pitch * millionths * (candidate.spacing === 'compact' ? 1 : 2)) / 2_000_000);
  const em = milliPtToUm(body);
  const indentStepUm = Math.round((em * style.indentEmMillionths) / 1_000_000);
  const font = bodyFont(style, shaper);
  const layouts: BlockLayout[] = [];
  const flow: FlowBlock[] = [];
  const overwide: CandidateLayout['overwide'] = [];
  let glyphs = 0;
  const coverImage = style.imageLedCover && ctx.format !== 'reading' && ctx.blocks[0]?.kind === 'image' ? 0 : null;

  const markerLine = (marker: string | null): Line | null => {
    if (marker === null) return null;
    const face = font(PLAIN);
    return typeset([furniturePiece(marker)], {
      widthUm: frames.widthUm,
      sizeMilliPt: body,
      lineHeightMillionths: ctx.lineHeightMillionths,
      preformatted: false,
      fontFor: () => face,
      color: style.ink,
      furniturePurpose: 'folio',
      align: 'start',
    }, shaper).lines[0] ?? null;
  };

  for (const [i, block] of ctx.blocks.entries()) {
    if (i % 16 === 0) await ctx.tick();
    const indent = Math.min(block.ctx.indent * indentStepUm, Math.floor(frames.widthUm / 2));
    const width = Math.max(1, frames.widthUm - indent);
    const quote = block.ctx.quote > 0 && style.quoteRule;
    if (block.kind === 'image') {
      const { widthPx, heightPx } = ctx.assetSize(block.assetHash);
      const natural = Math.max(1, Math.round((width * heightPx) / widthPx));
      const cap = Math.max(1, Math.floor((frames.heightUm * style.imageMaxHeightMillionths) / 1_000_000));
      const slot = { widthUm: width, heightUm: Math.min(natural, cap, Math.max(1, frames.heightUm)) };
      layouts.push({ kind: 'image', slot, xUm: indent, occurrenceId: block.occurrenceId, assetHash: block.assetHash, marker: markerLine(block.marker), quote, indentStepUm });
      flow.push({ gapBeforeUm: i === 0 ? 0 : token(style.figureGapMillionths), units: i === coverImage ? [] : [slot.heightUm], splittable: false, keepWithNext: false });
      continue;
    }
    if (block.kind === 'rule') {
      layouts.push({ kind: 'rule', heightUm: pitch, xUm: indent, widthUm: width, quote, indentStepUm });
      flow.push({ gapBeforeUm: token(style.figureGapMillionths), units: [pitch], splittable: false, keepWithNext: false });
      continue;
    }
    const heading = block.kind === 'heading';
    const size = heading ? Math.max(body, Math.round((body * style.headingScale[block.level - 1]!) / 1_000_000)) : body;
    const headingFace = fontFor(style, shaper, 'heading');
    const result = typeset(block.inlines, {
      widthUm: width,
      sizeMilliPt: size,
      lineHeightMillionths: heading ? style.headingLineHeightMillionths : ctx.lineHeightMillionths,
      preformatted: block.kind === 'code',
      fontFor: heading ? (s) => (s.code ? font(s) : headingFace) : font,
      color: style.ink,
      furniturePurpose: 'folio',
      align: 'start',
    }, shaper);
    overwide.push(...result.overwide);
    let lines = result.lines;
    const marker = markerLine(block.marker);
    if (lines.length === 0 && marker) lines = [{ heightUm: marker.heightUm, baselineUm: marker.baselineUm, widthUm: 0, runs: [], invisible: false }];
    for (const line of lines) for (const run of line.runs) glyphs += run.glyphs.length;
    if (glyphs > glyphBudget) return { candidate, pagination: { placements: [], framesUsed: 0, overflow: null, relaxations: [] }, layouts, flow, coverImage, frames, overwide, glyphs };
    layouts.push({ kind: 'lines', lines, xUm: indent, marker, quote, indentStepUm });
    const invisible = lines.every((l) => l.invisible);
    flow.push({
      gapBeforeUm: i === 0 || invisible ? 0 : heading ? token(style.headingGapMillionths) : token(style.paragraphGapMillionths),
      units: lines.map((l) => l.heightUm),
      splittable: !heading,
      keepWithNext: heading,
    });
  }
  const pagination = paginate(flow, (f) => (f === 0 ? frames.firstHeightUm : frames.heightUm), frames.maxFrames);
  return { candidate, pagination, layouts, flow, coverImage, frames, overwide, glyphs };
}

/** Moves runs from line-relative to page coordinates. */
function translate(run: GlyphRun, dx: number, baseline: number): GlyphRun {
  return { ...run, sourceRange: run.sourceRange && { ...run.sourceRange }, glyphs: run.glyphs.map((g) => ({ ...g, xUm: g.xUm + dx, yUm: baseline + g.yUm })) };
}

export type BuiltImage = { occurrenceId: number; assetHash: string; resolved: ResolvedImage; pageNumber: number };

export type BuiltPages = {
  pages: LogicalPage[];
  images: BuiltImage[];
  colophonPlaced: boolean;
  /** The cover or reading masthead runs past the first page's content box. */
  mastheadOverflow: boolean;
  /** Body frames used, before padding. */
  bodyPages: number;
};

export function buildPages(ctx: LayoutContext, layout: CandidateLayout, includeColophon: boolean): BuiltPages {
  const { style, format, paper } = ctx;
  const { frames, pagination } = layout;
  const body = layout.candidate.bodyMilliPt;
  const size = pageSize(paper, format);
  const used = pagination.framesUsed;
  const images: BuiltImage[] = [];
  const colophon = includeColophon ? ctx.furniture.colophon : null;
  const colophonLines = colophon ? furnitureLines(ctx, colophon, 'furniture', Math.max(8_000, style.folioMilliPt), frames.widthUm, 'colophon') : [];

  let pageCount: number;
  if (format === 'mini8') pageCount = 8;
  else if (format === 'booklet') pageCount = 4 * Math.ceil((Math.max(used, 1) + 2) / 4);
  else pageCount = Math.max(1, used);
  const commands: DrawCommand[][] = Array.from({ length: pageCount }, () => []);
  const box = (page: number) => frames.boxes[page - 1]!;

  const image = (occurrenceId: number, assetHash: string, slot: Rect, page: number) => {
    const { widthPx, heightPx } = ctx.assetSize(assetHash);
    const resolved = placeImage(widthPx, heightPx, slot, ctx.placement(occurrenceId));
    commands[page - 1]!.push({ kind: 'raster', occurrenceId, assetHash, slotBox: resolved.slotBox, box: resolved.box, sourceCrop: resolved.sourceCrop, rotation: 0 });
    images.push({ occurrenceId, assetHash, resolved, pageNumber: page });
  };
  const putLines = (page: number, lines: readonly Line[], x: number, top: number) => {
    let y = top;
    for (const line of lines) {
      for (const run of line.runs) commands[page - 1]!.push(translate(run, x, y + line.baselineUm));
      y += line.heightUm;
    }
    return y;
  };

  /** A list marker sits in the indent, a quarter em before the block, never left of the content box. */
  const putMarker = (page: number, marker: Line, boxLeft: number, blockLeft: number, baseline: number) => {
    const x = Math.max(boxLeft, blockLeft - marker.widthUm - Math.round(milliPtToUm(body) / 4));
    for (const run of marker.runs) commands[page - 1]!.push(translate(run, x, baseline));
  };

  // Front cover, or the reading masthead.
  const first = box(1);
  const masthead = mastheadLines(ctx, body, frames.widthUm, format === 'reading' ? Math.floor(frames.heightUm * 0.3) : Math.floor(first.heightUm / 2));
  const mastheadBottom = putLines(1, masthead, first.xUm, first.yUm);
  if (format !== 'reading' && layout.coverImage !== null) {
    const block = layout.layouts[layout.coverImage];
    if (block?.kind === 'image') {
      const gap = linePitchUm(body, ctx.lineHeightMillionths);
      const top = mastheadBottom + gap;
      const height = first.yUm + first.heightUm - top;
      if (height > 0) image(block.occurrenceId, block.assetHash, { xUm: first.xUm, yUm: top, widthUm: first.widthUm, heightUm: height }, 1);
    }
  }

  // Body frames.
  const frameTop = (frame: number) => (frame === 0 && format === 'reading' ? frames.mastheadUm : 0);
  for (const p of pagination.placements) {
    const page = frames.firstPage + p.frame;
    const b = box(page);
    const layoutBlock = layout.layouts[p.block]!;
    const x = b.xUm + layoutBlock.xUm;
    const top = b.yUm + frameTop(p.frame) + p.yUm;
    let bottom = top;
    if (layoutBlock.kind === 'lines') {
      const lines = layoutBlock.lines.slice(p.from, p.to);
      bottom = putLines(page, lines, x, top);
      if (p.from === 0 && layoutBlock.marker && lines.length > 0) putMarker(page, layoutBlock.marker, b.xUm, x, top + lines[0]!.baselineUm);
    } else if (layoutBlock.kind === 'image') {
      if (p.to > p.from) {
        image(layoutBlock.occurrenceId, layoutBlock.assetHash, { xUm: x, yUm: top, widthUm: layoutBlock.slot.widthUm, heightUm: layoutBlock.slot.heightUm }, page);
        bottom = top + layoutBlock.slot.heightUm;
        if (layoutBlock.marker) putMarker(page, layoutBlock.marker, b.xUm, x, top + layoutBlock.marker.baselineUm);
      }
    } else {
      const y = top + Math.floor(layoutBlock.heightUm / 2);
      commands[page - 1]!.push({ kind: 'rule', purpose: 'content', from: { xUm: x, yUm: y }, to: { xUm: x + layoutBlock.widthUm, yUm: y }, widthUm: RULE_WIDTH_UM, color: style.rule });
      bottom = top + layoutBlock.heightUm;
    }
    if (layoutBlock.quote && bottom > top) {
      const rx = Math.max(b.xUm, x - Math.round(layoutBlock.indentStepUm / 2));
      commands[page - 1]!.push({ kind: 'rule', purpose: 'content', from: { xUm: rx, yUm: top }, to: { xUm: rx, yUm: bottom }, widthUm: 300, color: style.rule });
    }
  }

  // Colophon: the back cover, or after the last reading page's content.
  let colophonPlaced = false;
  if (colophonLines.length > 0) {
    const height = linesHeight(colophonLines);
    if (format === 'reading') {
      const lastFrame = Math.max(0, used - 1);
      const lastPage = frames.firstPage + lastFrame;
      const b = box(Math.min(lastPage, pageCount));
      const usedInLast = pagination.placements.filter((p) => p.frame === lastFrame).reduce((most, p) => {
        const flowBlock = layout.flow[p.block]!;
        return Math.max(most, p.yUm + flowBlock.units.slice(p.from, p.to).reduce((s, u) => s + u, 0));
      }, 0);
      const capacity = lastFrame === 0 ? frames.firstHeightUm : frames.heightUm;
      if (capacity - usedInLast >= height + linePitchUm(body, ctx.lineHeightMillionths)) {
        putLines(lastPage, colophonLines, b.xUm, b.yUm + frameTop(lastFrame) + capacity - height);
        colophonPlaced = true;
      } else if (pageCount < 64) {
        commands.push([]);
        pageCount++;
        const nb = box(pageCount);
        putLines(pageCount, colophonLines, nb.xUm, nb.yUm + frames.heightUm - height);
        colophonPlaced = true;
      }
    } else {
      const b = box(pageCount);
      putLines(pageCount, colophonLines, b.xUm, b.yUm + b.heightUm - height);
      colophonPlaced = true;
    }
  }

  // Folios on body pages that carry content.
  const pages: LogicalPage[] = commands.map((list, i) => {
    const pageNumber = i + 1;
    const isCover = format !== 'reading' && (pageNumber === 1 || pageNumber === pageCount);
    if (ctx.showPageNumbers && !isCover && list.length > 0) {
      const b = box(pageNumber);
      const folio = furnitureLines(ctx, [String(pageNumber)], 'furniture', style.folioMilliPt, b.widthUm, 'folio');
      putLines(pageNumber, folio, b.xUm, b.yUm + b.heightUm - linesHeight(folio));
    }
    return { pageNumber, widthUm: size.widthUm, heightUm: size.heightUm, contentBox: { ...box(pageNumber) }, blank: list.length === 0, commands: list };
  });
  return { pages, images, colophonPlaced, mastheadOverflow: mastheadBottom > first.yUm + first.heightUm, bodyPages: used };
}

