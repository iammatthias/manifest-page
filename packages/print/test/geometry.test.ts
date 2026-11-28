import { describe, expect, test } from 'bun:test';
import {
  bookletPageCount,
  contentBoxes,
  impose,
  miniGuides,
  pageSize,
  printInstructions,
  safePanelBox,
  sheetGuides,
  sheetSize,
} from '../src/geometry';
import type { Format, Paper } from '../src/types';
import * as oracle from './oracle';
import { schemaErrors } from './schema';

const PAPERS: Paper[] = ['A4', 'A3'];
const FORMATS: Format[] = ['mini8', 'booklet', 'reading'];

/**
 * Saddle-stitched booklet, derived from the leaf structure rather than the spec formula: the
 * first half of the pages sits on right-hand halves (odd on fronts, even on backs), the second
 * half mirrors it, and page p belongs to sheet min(ceil(p/2), ceil((N+1-p)/2)).
 */
function bookletTable(n: number): Map<string, number[]> {
  const table = new Map<string, number[]>();
  for (let p = 1; p <= n; p++) {
    const firstHalf = p <= n / 2;
    const q = firstHalf ? p : n + 1 - p;
    const sheet = Math.ceil(q / 2);
    const front = q % 2 === 1;
    // Fronts: first-half odd pages on the right, mirrored ones on the left. Backs the opposite way.
    const slot = front ? (firstHalf ? 1 : 0) : firstHalf ? 0 : 1;
    const key = `${sheet}/${front ? 'front' : 'back'}`;
    const row = table.get(key) ?? [0, 0];
    row[slot] = p;
    table.set(key, row);
  }
  return table;
}

describe('dimensions (PC-057 to PC-063)', () => {
  test('pages and sheets match PRINT.md MP-PRT-002 exactly', () => {
    expect(pageSize('A4', 'mini8')).toEqual({ widthUm: 74_250, heightUm: 105_000 });
    expect(pageSize('A3', 'mini8')).toEqual({ widthUm: 105_000, heightUm: 148_500 });
    expect(pageSize('A4', 'booklet')).toEqual({ widthUm: 148_500, heightUm: 210_000 });
    expect(pageSize('A3', 'booklet')).toEqual({ widthUm: 210_000, heightUm: 297_000 });
    expect(pageSize('A4', 'reading')).toEqual({ widthUm: 210_000, heightUm: 297_000 });
    expect(pageSize('A3', 'reading')).toEqual({ widthUm: 297_000, heightUm: 420_000 });
    expect(sheetSize('A4', 'mini8')).toEqual({ widthUm: 297_000, heightUm: 210_000 });
  });
  test('every page size agrees with the reference page_geometry', () => {
    for (const paper of PAPERS) {
      for (const format of FORMATS) {
        const [pw, ph, sw, sh] = oracle.page_geometry(paper, format);
        expect(pageSize(paper, format)).toEqual({ widthUm: pw, heightUm: ph });
        expect(sheetSize(paper, format)).toEqual({ widthUm: sw, heightUm: sh });
      }
    }
  });
});

describe('imposition agrees with the reference for every case (PC-037 to PC-056)', () => {
  const cases: [Paper, Format, number][] = [];
  for (const paper of PAPERS) {
    cases.push([paper, 'mini8', 8]);
    for (let n = 4; n <= 32; n += 4) cases.push([paper, 'booklet', n]);
    for (let n = 1; n <= 64; n++) cases.push([paper, 'reading', n]);
  }
  test.each(cases)('%s %s %i pages', (paper, format, pages) => {
    const sides = impose(paper, format, pages);
    expect(sides).toEqual(oracle.impose(paper, format, pages) as never);
    for (const side of sides) {
      expect(schemaErrors('print', 'SheetSide', side)).toBeNull();
      for (const p of side.panels) {
        expect(p.box.xUm + p.box.widthUm).toBeLessThanOrEqual(side.widthUm);
        expect(p.box.yUm + p.box.heightUm).toBeLessThanOrEqual(side.heightUm);
      }
    }
    const order = sides.flatMap((s) => s.panels.map((p) => p.pageNumber)).sort((a, b) => a - b);
    expect(order).toEqual(Array.from({ length: pages }, (_, i) => i + 1));
  });
  test('out-of-range counts are refused', () => {
    expect(() => impose('A4', 'booklet', 36)).toThrow();
    expect(() => impose('A4', 'booklet', 6)).toThrow();
    expect(() => impose('A4', 'reading', 65)).toThrow();
    expect(() => impose('A4', 'reading', 0)).toThrow();
    expect(() => impose('A4', 'mini8', 7)).toThrow();
  });
});

describe('booklet order for every size and both papers', () => {
  for (const paper of PAPERS) {
    for (let n = 4; n <= 32; n += 4) {
      test(`${paper} ${n} pages matches the leaf-derived table`, () => {
        const table = bookletTable(n);
        const sides = impose(paper, 'booklet', n);
        expect(sides).toHaveLength(n / 2);
        for (const side of sides) {
          expect(side.panels.map((p) => p.pageNumber)).toEqual(table.get(`${side.sheetNumber}/${side.side}`)!);
          expect(side.panels.map((p) => p.rotation)).toEqual([0, 0]);
          expect(side.panels[0]!.box.xUm).toBe(0);
          expect(side.panels[1]!.box.xUm).toBe(side.widthUm / 2);
        }
        // Inverse reconstruction: unfolding the nested stack reads 1..N.
        const reading: number[] = [];
        for (let s = 1; s <= n / 4; s++) {
          const front = sides.find((x) => x.sheetNumber === s && x.side === 'front')!;
          const back = sides.find((x) => x.sheetNumber === s && x.side === 'back')!;
          reading.push(front.panels[1]!.pageNumber, back.panels[0]!.pageNumber);
        }
        for (let s = n / 4; s >= 1; s--) {
          const front = sides.find((x) => x.sheetNumber === s && x.side === 'front')!;
          const back = sides.find((x) => x.sheetNumber === s && x.side === 'back')!;
          reading.push(back.panels[1]!.pageNumber, front.panels[0]!.pageNumber);
        }
        expect(reading).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      });
    }
  }
  test('the four-page booklet is [4,1]/[2,3] and the eight-page one nests (PC-065)', () => {
    expect(impose('A4', 'booklet', 4).map((s) => s.panels.map((p) => p.pageNumber))).toEqual([[4, 1], [2, 3]]);
    expect(impose('A4', 'booklet', 8).map((s) => s.panels.map((p) => p.pageNumber))).toEqual([[8, 1], [2, 7], [6, 3], [4, 5]]);
  });
  test('measured page needs pad to a multiple of four', () => {
    expect([1, 2, 3, 4, 5, 8, 9, 29, 32].map(bookletPageCount)).toEqual([4, 4, 4, 4, 8, 8, 12, 32, 32]);
  });
  test('duplex is short-edge with front and back passes for manual duplex', () => {
    const i = printInstructions('A3', 'booklet', 12);
    expect(i).toMatchObject({ duplex: 'short-edge', orientation: 'landscape', sheets: 3, sheetSides: 6, scale: 'actual-size' });
    expect(i.manualDuplex!.first.map((s) => s.sheetNumber)).toEqual([1, 2, 3]);
    expect(i.manualDuplex!.second.every((s) => s.side === 'back')).toBe(true);
    expect(i.folding).toEqual([
      { step: 1, action: 'stack-sheets', outermostFirst: [1, 2, 3] },
      { step: 2, action: 'fold', guide: 'vertical-center' },
    ]);
  });
});

describe('mini8 (PC-060 to PC-066)', () => {
  for (const paper of PAPERS) {
    test(`${paper} cells, rotations and reconstruction`, () => {
      const [side] = impose(paper, 'mini8', 8);
      const { widthUm: pw, heightUm: ph } = pageSize(paper, 'mini8');
      expect(side!.panels.map((p) => [p.pageNumber, p.rotation])).toEqual([[7, 180], [6, 180], [5, 180], [4, 180], [8, 0], [1, 0], [2, 0], [3, 0]]);
      // Reconstruct reading order from cell positions: bottom row left to right is 8 1 2 3,
      // top row read right to left (it is upside down) continues 4 5 6 7.
      const at = (col: number, row: number) => side!.panels.find((p) => p.box.xUm === col * pw && p.box.yUm === row * ph)!;
      expect([1, 2, 3].map((c) => at(c, 1).pageNumber)).toEqual([1, 2, 3]);
      expect([3, 2, 1, 0].map((c) => at(c, 0).pageNumber)).toEqual([4, 5, 6, 7]);
      expect(at(0, 1).pageNumber).toBe(8);
      expect(side!.panels.reduce((s, p) => s + p.box.widthUm * p.box.heightUm, 0)).toBe(side!.widthUm * side!.heightUm);
    });
    test(`${paper} creases and slit match the reference`, () => {
      expect(miniGuides(paper)).toEqual(oracle.mini_guides(paper));
      const guides = sheetGuides(paper, 'mini8');
      const cut = guides.filter((g) => g.purpose === 'cut');
      expect(cut).toHaveLength(1);
      expect([cut[0]!.from, cut[0]!.to]).toEqual([oracle.mini_guides(paper).slit.from, oracle.mini_guides(paper).slit.to]);
      for (const g of guides) expect(schemaErrors('print', 'Rule', g)).toBeNull();
    });
  }
  test('slit positions are 74.25 to 222.75 mm on A4 and 105 to 315 mm on A3', () => {
    expect(miniGuides('A4').slit).toEqual({ from: { xUm: 74_250, yUm: 105_000 }, to: { xUm: 222_750, yUm: 105_000 } });
    expect(miniGuides('A3').slit).toEqual({ from: { xUm: 105_000, yUm: 148_500 }, to: { xUm: 315_000, yUm: 148_500 } });
  });
  test('the hardware inset intersects the panel margin before rotation (PC-066)', () => {
    const [side] = impose('A4', 'mini8', 8);
    expect(safePanelBox(side!, side!.panels[0]!, 5000, 4000)).toEqual({ xUm: 4000, yUm: 4000, widthUm: 65250, heightUm: 96000 });
  });
  test('folding order: crease, cut the slit, fold, open, close with page 1 outside', () => {
    expect(printInstructions('A4', 'mini8', 8).folding.map((s) => s.action)).toEqual(['crease', 'crease', 'cut', 'fold', 'open-slit', 'close-booklet']);
    expect(printInstructions('A4', 'mini8', 8)).toMatchObject({ duplex: 'simplex', sheets: 1, orientation: 'landscape' });
  });
});

describe('safe areas agree with the reference for every page', () => {
  const settings = [
    [5000, 4000],
    [0, 0],
    [12000, 3000],
    [5000, 15000],
  ];
  for (const paper of PAPERS) {
    for (const format of FORMATS) {
      const pages = format === 'mini8' ? 8 : format === 'booklet' ? 16 : 3;
      for (const [inset, margin] of settings) {
        test(`${paper} ${format} inset ${inset} margin ${margin}`, () => {
          const boxes = contentBoxes(paper, format, pages, inset!, margin!);
          for (const side of oracle.impose(paper, format, pages)) {
            for (const panel of side.panels) {
              expect(boxes[panel.pageNumber - 1]).toEqual(oracle.safe_panel_box(side, panel, inset!, margin!));
            }
          }
        });
      }
    }
  }
  test('margins that consume the panel leave no printable area', () => {
    expect(contentBoxes('A4', 'mini8', 8, 5000, 40000).every((b) => b === null)).toBe(true);
  });
});
