import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { sheetSize, type LogicalPage, type PrintPlan } from '@manifest/print';
import { asset, assetHash, edition, prose, recipeFor } from '../../print/test/fixtures';
import { describeSheet, pageText } from '../src/describe';
import { buildPrintView } from '../src/print-view';
import { glyphScale, mm, panelTransform, renderPage, renderSheet, toDom, type RenderContext, type SvgNode } from '../src/render';
import { inProcessRunner } from '../src/in-process';
import { PrintService, type Job } from '../src/service';
import { diskFonts } from './helpers';

async function job(format: 'mini8' | 'booklet' | 'reading', paper: 'A4' | 'A3', html: string, assets = [] as Parameters<typeof edition>[1]): Promise<Job> {
  const svc = new PrintService({ run: inProcessRunner({ fonts: diskFonts }) });
  const source = await edition(html, assets);
  const sessionId = svc.addSession([source]);
  const r = await svc.prepare({ source: { sessionId, ...source.binding, documentHash: undefined } as never, recipe: recipeFor(source, paper, format, 'literary', { showGuides: true }) });
  if (!r.ok) throw new Error(r.error.message);
  return svc.job(r.data.printJobId)!;
}

const ctx = (j: Job, image: RenderContext['image'] = () => 'blob:test'): RenderContext => ({ outlines: j.outlines, image, idPrefix: 't' });
const all = (n: SvgNode, tag: string): SvgNode[] => [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => all(c, tag))];
const pagesOf = (plan: PrintPlan) => new Map(plan.pages.map((p) => [p.pageNumber, p]));

/** Applies an SVG transform list of translate/rotate/scale to a point. */
function apply(transform: string, x: number, y: number): [number, number] {
  const ops = [...transform.matchAll(/(translate|rotate|scale)\(([^)]*)\)/g)].map((m) => [m[1]!, m[2]!.split(/[ ,]+/).map(Number)] as const);
  for (const [op, a] of ops.reverse()) {
    if (op === 'translate') [x, y] = [x + a[0]!, y + (a[1] ?? 0)];
    if (op === 'scale') [x, y] = [x * a[0]!, y * (a[1] ?? a[0]!)];
    if (op === 'rotate') {
      const r = (a[0]! * Math.PI) / 180;
      [x, y] = [Math.round(x * Math.cos(r) - y * Math.sin(r)), Math.round(x * Math.sin(r) + y * Math.cos(r))];
    }
  }
  return [x, y];
}

describe('pages', () => {
  test('a page is its plan size in millimetres, with one outline per glyph at the plan position', async () => {
    const j = await job('reading', 'A3', `<h1>Title</h1><p>${prose(120)}</p>`);
    const page = j.plan.pages[0]!;
    const svg = renderPage(page, ctx(j), 'Page 1');
    expect(svg.attrs).toMatchObject({ width: '297mm', height: '420mm', viewBox: '0 0 297000 420000' });
    const runs = page.commands.filter((c) => c.kind === 'glyphRun');
    const groups = all(svg, 'g').filter((g) => g.attrs['data-purpose']);
    expect(groups).toHaveLength(runs.length);
    runs.forEach((run, i) => {
      const uses = groups[i]!.children;
      expect(uses).toHaveLength(run.glyphs.length);
      const k = glyphScale(run.fontSizeMilliPt, j.outlines[run.fontDigest]!.unitsPerEm);
      run.glyphs.forEach((g, n) => expect(uses[n]!.attrs['transform']).toBe(`translate(${g.xUm} ${g.yUm}) scale(${k} -${k})`));
    });
    const defined = new Set(all(svg, 'path').map((p) => p.attrs['id']));
    expect(all(svg, 'use').every((u) => defined.has(u.attrs['href']!.slice(1)))).toBe(true);
  });

  test('the glyph scale is micrometres per font unit at the run size', () => {
    expect(Number(glyphScale(10_000, 1000))).toBeCloseTo((10 * 25_400) / 72 / 1000, 7);
  });

  test('an image is the plan’s retained crop painted into the plan’s box', async () => {
    const img = asset(800, 600);
    const j = await job('reading', 'A4', `<p><img data-asset="${await assetHash(img)}" alt=""></p><p>${prose(40)}</p>`, [img]);
    const raster = j.plan.pages.flatMap((p) => p.commands).find((c) => c.kind === 'raster')!;
    const page = j.plan.pages.find((p) => p.commands.includes(raster))!;
    const nested = all(renderPage(page, ctx(j), 'p'), 'svg').find((n) => n.attrs['data-occurrence'] !== undefined)!;
    const { box, sourceCrop: c } = raster;
    expect(nested.attrs).toMatchObject({ x: String(box.xUm), y: String(box.yUm), width: String(box.widthUm), height: String(box.heightUm), viewBox: `${c.xMillionths} ${c.yMillionths} ${c.widthMillionths} ${c.heightMillionths}` });
    expect(nested.children[0]!.attrs['href']).toBe('blob:test');
    const missing = renderPage(page, ctx(j, () => null), 'p');
    expect(all(missing, 'rect').some((r) => r.attrs['data-missing-image'] === String(raster.occurrenceId))).toBe(true);
  });
});

describe('sheets', () => {
  test('mini: eight panels, top row 7 6 5 4 turned 180 degrees about their own centres, bottom row 8 1 2 3 upright', async () => {
    const j = await job('mini8', 'A4', `<p>${prose(200)}</p>`);
    const side = j.plan.sheetSides[0]!;
    const svg = renderSheet(side, pagesOf(j.plan), ctx(j), 'sheet');
    expect(svg.attrs).toMatchObject({ width: '297mm', height: '210mm' });
    const panels = svg.children.filter((c) => c.attrs['data-page']);
    expect(panels.map((p) => p.attrs['data-page'])).toEqual(['7', '6', '5', '4', '8', '1', '2', '3']);
    for (const [i, p] of side.panels.entries()) {
      const t = panels[i]!.attrs['transform']!;
      expect(t).toBe(panelTransform(p));
      const { xUm: x, yUm: y, widthUm: w, heightUm: h } = p.box;
      // The page's top-left corner lands on the panel's top-left upright, or bottom-right when turned.
      expect(apply(t, 0, 0)).toEqual(p.rotation === 180 ? [x + w, y + h] : [x, y]);
      expect(apply(t, w, h)).toEqual(p.rotation === 180 ? [x, y] : [x + w, y + h]);
    }
    expect(describeSheet(side, j.plan).replaceAll(' (blank)', '')).toBe('Sheet 1, front: top row, left to right: pages 7, 6, 5 and 4, upside down; bottom row, left to right: pages 8, 1, 2 and 3.');
  });

  test('guides are drawn at the plan’s fold and cut positions: the slit runs from a quarter to three quarters', async () => {
    for (const paper of ['A4', 'A3'] as const) {
      const j = await job('mini8', paper, `<p>${prose(60)}</p>`);
      const side = j.plan.sheetSides[0]!;
      const lines = all(renderSheet(side, pagesOf(j.plan), ctx(j), 's'), 'line');
      expect(lines.map((l) => [l.attrs['x1'], l.attrs['y1'], l.attrs['x2'], l.attrs['y2'], l.attrs['data-purpose']])).toEqual(
        side.guides.map((g) => [g.from.xUm, g.from.yUm, g.to.xUm, g.to.yUm, g.purpose].map(String)),
      );
      const cut = lines.find((l) => l.attrs['data-purpose'] === 'cut')!;
      const { widthUm, heightUm } = sheetSize(paper, 'mini8');
      expect([cut.attrs['x1'], cut.attrs['x2'], cut.attrs['y1']]).toEqual([String(widthUm / 4), String((3 * widthUm) / 4), String(heightUm / 2)]);
    }
  });

  test('a 16-page booklet: each sheet side holds its pair at the plan positions, nothing turned', async () => {
    const j = await job('booklet', 'A4', `<p>${prose(5400)}</p>`);
    expect(j.plan.pages).toHaveLength(16);
    const pairs = j.plan.sheetSides.map((s) => s.panels.map((p) => p.pageNumber));
    expect(pairs).toEqual([[16, 1], [2, 15], [14, 3], [4, 13], [12, 5], [6, 11], [10, 7], [8, 9]]);
    for (const side of j.plan.sheetSides) {
      const svg = renderSheet(side, pagesOf(j.plan), ctx(j), 's');
      expect(svg.attrs['viewBox']).toBe(`0 0 ${side.widthUm} ${side.heightUm}`);
      const panels = svg.children.filter((c) => c.attrs['data-page']);
      expect(panels.map((p) => p.attrs['transform'])).toEqual(side.panels.map((p) => `translate(${p.box.xUm} ${p.box.yUm})`));
    }
    expect(describeSheet(j.plan.sheetSides[1]!, j.plan).replaceAll(' (blank)', '')).toBe('Sheet 1, back: pages 2 and 15, left to right.');
  });

  test('size labels in millimetres are exact for both papers', () => {
    expect(mm(148_500)).toBe('148.5mm');
    expect(mm(74_250)).toBe('74.25mm');
  });
});

describe('DOM output', () => {
  test('the print view has one element per sheet side, and glyph IDs never repeat across sheets', async () => {
    const window = new Window();
    const doc = window.document as unknown as Document;
    const j = await job('booklet', 'A4', `<p>${prose(5400)}</p>`);
    const container = doc.createElement('div');
    buildPrintView(container, j, 'imposed', () => 'blob:test');
    expect(container.querySelectorAll('.mp-print-sheet.mp-page-a4-landscape')).toHaveLength(j.plan.sheetSides.length);
    const ids = [...container.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const uses = [...container.querySelectorAll('use')];
    expect(uses.length).toBeGreaterThan(0);
    for (const use of uses) expect(use.closest('svg')!.querySelector(`[id="${use.getAttribute('href')!.slice(1)}"]`)).not.toBeNull();
  });

  test('attribute values stay data: markup in a label is never parsed', async () => {
    const window = new Window();
    const doc = window.document as unknown as Document;
    const el = toDom({ tag: 'svg', attrs: { 'aria-label': '<img src=x onerror=alert(1)>' }, children: [{ tag: 'title', attrs: {}, children: [], text: '<b>not bold</b>' }] }, doc);
    expect(el.getAttribute('aria-label')).toBe('<img src=x onerror=alert(1)>');
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('title')!.textContent).toBe('<b>not bold</b>');
    expect(el.querySelector('b')).toBeNull();
  });

  test('a page’s reading text follows the source order', async () => {
    const j = await job('reading', 'A4', '<h1>First heading</h1><p>One <strong>strong</strong> sentence.</p><p>Second paragraph.</p>');
    const body = j.plan.pages.map((p: LogicalPage) => pageText(p).content).join('\n');
    expect(body).toContain('One strong sentence.\nSecond paragraph.');
    expect(body.indexOf('First heading')).toBeLessThan(body.indexOf('One strong'));
  });
});
