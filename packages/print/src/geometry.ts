/**
 * Exact A4/A3 sheet, page and imposition geometry (PRINT.md MP-PRT-002 to MP-PRT-006,
 * MP-PRT-015). Every length is an integer micrometre and every division below is exact for
 * both papers, so nothing is rounded.
 */
import { PRINT_POLICY } from './policy';
import type { Format, PanelPlacement, Paper, Rect, Rule, SheetSide } from './types';

export type Size = { widthUm: number; heightUm: number };

/** Portrait paper size. */
export function paperSize(paper: Paper): Size {
  const [widthUm, heightUm] = PRINT_POLICY.paperSizesUm[paper];
  return { widthUm, heightUm };
}

/** The physical sheet as it is imposed: landscape for mini8 and booklet, portrait for reading. */
export function sheetSize(paper: Paper, format: Format): Size {
  const portrait = paperSize(paper);
  return format === 'reading' ? portrait : { widthUm: portrait.heightUm, heightUm: portrait.widthUm };
}

/** One logical page: a quarter-by-half panel, half a landscape sheet, or the full portrait sheet. */
export function pageSize(paper: Paper, format: Format): Size {
  const sheet = sheetSize(paper, format);
  switch (format) {
    case 'mini8':
      return { widthUm: sheet.widthUm / 4, heightUm: sheet.heightUm / 2 };
    case 'booklet':
      return { widthUm: sheet.widthUm / 2, heightUm: sheet.heightUm };
    case 'reading':
      return sheet;
  }
}

/** Logical page counts each format accepts. */
export function isValidPageCount(format: Format, pages: number): boolean {
  if (!Number.isSafeInteger(pages)) return false;
  switch (format) {
    case 'mini8':
      return pages === 8;
    case 'booklet':
      return pages >= 4 && pages <= PRINT_POLICY.bookletPages && pages % 4 === 0;
    case 'reading':
      return pages >= 1 && pages <= PRINT_POLICY.logicalPages;
  }
}

/** N = 4 × ceil(n / 4) for a measured requirement of n booklet pages, covers included. */
export const bookletPageCount = (measured: number) => 4 * Math.ceil(Math.max(measured, 1) / 4);

/** Top row 7 6 5 4 rotated 180 degrees, bottom row 8 1 2 3 upright (MP-PRT-004). */
export const MINI8_ROWS = [
  [7, 6, 5, 4],
  [8, 1, 2, 3],
] as const;

/**
 * Page-to-sheet mapping. Panel boxes are in sheet coordinates; the panel's rotation turns the
 * upright logical page about its own centre. Guides are added separately by `sheetGuides`.
 */
export function impose(paper: Paper, format: Format, pages: number): SheetSide[] {
  if (!isValidPageCount(format, pages)) throw new RangeError(`${format} cannot hold ${pages} logical pages`);
  const page = pageSize(paper, format);
  const sheet = sheetSize(paper, format);
  const panel = (pageNumber: number, column: number, row: number, rotation: 0 | 180 = 0): PanelPlacement => ({
    pageNumber,
    box: { xUm: column * page.widthUm, yUm: row * page.heightUm, widthUm: page.widthUm, heightUm: page.heightUm },
    rotation,
  });
  const side = (sheetNumber: number, face: 'front' | 'back', panels: PanelPlacement[]): SheetSide => ({
    sheetNumber,
    side: face,
    widthUm: sheet.widthUm,
    heightUm: sheet.heightUm,
    panels,
    guides: [],
  });
  switch (format) {
    case 'mini8':
      return [
        side(
          1,
          'front',
          MINI8_ROWS.flatMap((row, r) => row.map((pageNumber, c) => panel(pageNumber, c, r, r === 0 ? 180 : 0))),
        ),
      ];
    case 'booklet': {
      const sides: SheetSide[] = [];
      for (let i = 0; i < pages / 4; i++) {
        sides.push(side(i + 1, 'front', [panel(pages - 2 * i, 0, 0), panel(1 + 2 * i, 1, 0)]));
        sides.push(side(i + 1, 'back', [panel(2 + 2 * i, 0, 0), panel(pages - 1 - 2 * i, 1, 0)]));
      }
      return sides;
    }
    case 'reading':
      return Array.from({ length: pages }, (_, i) => side(i + 1, 'front', [panel(i + 1, 0, 0)]));
  }
}

export const FOLD_COLOR = '#808080';
export const CUT_COLOR = '#000000';
export const FOLD_WIDTH_UM = 200;
export const CUT_WIDTH_UM = 300;

const rule = (purpose: Rule['purpose'], x1: number, y1: number, x2: number, y2: number): Rule => ({
  kind: 'rule',
  purpose,
  from: { xUm: x1, yUm: y1 },
  to: { xUm: x2, yUm: y2 },
  widthUm: purpose === 'cut' ? CUT_WIDTH_UM : FOLD_WIDTH_UM,
  color: purpose === 'cut' ? CUT_COLOR : FOLD_COLOR,
});

/** The mini8 creases and slit in sheet coordinates. */
export function miniGuides(paper: Paper) {
  const { widthUm: w, heightUm: h } = sheetSize(paper, 'mini8');
  return {
    verticalFolds: [w / 4, w / 2, (3 * w) / 4],
    horizontalFold: h / 2,
    slit: { from: { xUm: w / 4, yUm: h / 2 }, to: { xUm: (3 * w) / 4, yUm: h / 2 } },
  };
}

/** Fold and cut marks for one sheet side. Reading pages have none. */
export function sheetGuides(paper: Paper, format: Format): Rule[] {
  const { widthUm: w, heightUm: h } = sheetSize(paper, format);
  switch (format) {
    case 'mini8': {
      const g = miniGuides(paper);
      return [
        ...g.verticalFolds.map((x) => rule('fold', x, 0, x, h)),
        rule('fold', 0, g.horizontalFold, g.slit.from.xUm, g.horizontalFold),
        rule('fold', g.slit.to.xUm, g.horizontalFold, w, g.horizontalFold),
        rule('cut', g.slit.from.xUm, g.slit.from.yUm, g.slit.to.xUm, g.slit.to.yUm),
      ];
    }
    case 'booklet':
      return [rule('fold', w / 2, 0, w / 2, h)];
    case 'reading':
      return [];
  }
}

/**
 * The valid content region of one panel, in the upright logical page's own coordinates: the
 * panel inset by `panelMarginUm`, intersected with the sheet inset by `sheetInsetUm`, then
 * mapped back through the panel rotation. Null when nothing printable remains.
 */
export function safePanelBox(side: Size, panel: PanelPlacement, sheetInsetUm: number, panelMarginUm: number): Rect | null {
  const { xUm: x, yUm: y, widthUm: w, heightUm: h } = panel.box;
  const left = Math.max(x + panelMarginUm, sheetInsetUm);
  const top = Math.max(y + panelMarginUm, sheetInsetUm);
  const right = Math.min(x + w - panelMarginUm, side.widthUm - sheetInsetUm);
  const bottom = Math.min(y + h - panelMarginUm, side.heightUm - sheetInsetUm);
  if (right <= left || bottom <= top) return null;
  const widthUm = right - left;
  const heightUm = bottom - top;
  switch (panel.rotation) {
    case 0:
      return { xUm: left - x, yUm: top - y, widthUm, heightUm };
    case 180:
      return { xUm: w - (right - x), yUm: h - (bottom - y), widthUm, heightUm };
    case 90:
    case 270:
      throw new RangeError('core imposition uses only 0 and 180 degree panels');
  }
}

/** Content boxes for every logical page, indexed by page number minus one. Null when a page has no printable area. */
export function contentBoxes(
  paper: Paper,
  format: Format,
  pages: number,
  sheetInsetUm: number,
  panelMarginUm: number,
): (Rect | null)[] {
  const boxes: (Rect | null)[] = Array.from({ length: pages }, () => null);
  for (const side of impose(paper, format, pages)) {
    for (const panel of side.panels) boxes[panel.pageNumber - 1] = safePanelBox(side, panel, sheetInsetUm, panelMarginUm);
  }
  return boxes;
}

export type Duplex = 'simplex' | 'short-edge';

export type FoldingStep =
  | { step: number; action: 'crease'; guide: 'vertical-quarters' | 'horizontal-center' }
  | { step: number; action: 'cut'; guide: 'slit' }
  | { step: number; action: 'fold'; guide: 'horizontal-center' | 'vertical-center' }
  | { step: number; action: 'open-slit' }
  | { step: number; action: 'close-booklet'; coverPage: 1 }
  | { step: number; action: 'stack-sheets'; outermostFirst: number[] };

/**
 * Printer settings and folding order. The plan schema has no field for these, so they are
 * derived from paper, format and page count, which the plan fixes.
 */
export type PrintInstructions = {
  paper: Paper;
  orientation: 'landscape' | 'portrait';
  /** Always actual size: no fit-to-page, no browser headers or footers, no N-up. */
  scale: 'actual-size';
  duplex: Duplex;
  sheets: number;
  sheetSides: number;
  /** For a printer without automatic duplex: print these sides, turn the stack over on the short edge, then print the backs. */
  manualDuplex: { first: { sheetNumber: number; side: 'front' }[]; second: { sheetNumber: number; side: 'back' }[] } | null;
  folding: FoldingStep[];
};

export function printInstructions(paper: Paper, format: Format, pages: number): PrintInstructions {
  const sides = impose(paper, format, pages);
  const sheets = Math.max(...sides.map((s) => s.sheetNumber));
  const base = { paper, scale: 'actual-size' as const, sheets, sheetSides: sides.length };
  switch (format) {
    case 'mini8':
      return {
        ...base,
        orientation: 'landscape',
        duplex: 'simplex',
        manualDuplex: null,
        folding: [
          { step: 1, action: 'crease', guide: 'vertical-quarters' },
          { step: 2, action: 'crease', guide: 'horizontal-center' },
          { step: 3, action: 'cut', guide: 'slit' },
          { step: 4, action: 'fold', guide: 'horizontal-center' },
          { step: 5, action: 'open-slit' },
          { step: 6, action: 'close-booklet', coverPage: 1 },
        ],
      };
    case 'booklet':
      return {
        ...base,
        orientation: 'landscape',
        duplex: 'short-edge',
        manualDuplex: {
          first: sides.filter((s) => s.side === 'front').map((s) => ({ sheetNumber: s.sheetNumber, side: 'front' as const })),
          second: sides.filter((s) => s.side === 'back').map((s) => ({ sheetNumber: s.sheetNumber, side: 'back' as const })),
        },
        folding: [
          { step: 1, action: 'stack-sheets', outermostFirst: Array.from({ length: sheets }, (_, i) => i + 1) },
          { step: 2, action: 'fold', guide: 'vertical-center' },
        ],
      };
    case 'reading':
      return { ...base, orientation: 'portrait', duplex: 'simplex', manualDuplex: null, folding: [] };
  }
}
