import { describe, expect, test } from 'bun:test';
import { composeEdition } from '../src/compose';
import { layoutDigest } from '../src/digest';
import { PrintError } from '../src/errors';
import { composePlot, type PlotComposition, type PlotInput } from '../src/plot/compose';
import { BAYER_4, dither, effectiveColor, linearOf } from '../src/plot/dither';
import { defaultPlotterRecipe, parsePlotterRecipe, PLOT_POLICY } from '../src/plot/recipe';
import { plotSvgFiles } from '../src/plot/svg';
import type { GlyphOutlines, PlotterRecipe, Raster } from '../src/plot/types';
import { createFixtureMeasurer } from '../src/testing/fixture-measurer';
import type { Format, Paper, PrintPlan } from '../src/types';
import { asset, assetHash, edition, prose, readJson, recipeFor } from './fixtures';
import { schemaErrors } from './schema';

/** One synthetic outline for every glyph a plan draws: a box with a curved side, in a 1000-unit em. */
function outlinesFor(plan: PrintPlan): GlyphOutlines {
  const out: GlyphOutlines = {};
  for (const page of plan.pages) for (const c of page.commands) if (c.kind === 'glyphRun') {
    const t = (out[c.fontDigest] ??= { unitsPerEm: 1000, glyphs: {} });
    for (const g of c.glyphs) t.glyphs[g.glyphId] = 'M50 0L450 0Q520 350 450 700L50 700ZM150 200L350 200L350 500L150 500Z';
  }
  return out;
}

const img = asset(64, 48, 3);
const IMG_HASH = await assetHash(img);
/** A left-to-right grey ramp with a transparent right quarter. */
function ramp(width: number, height: number): Raster {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const v = Math.round((x / (width - 1)) * 255);
    rgba.set([v, v, v, x >= (width * 3) / 4 ? 0 : 255], i);
  }
  return { width, height, rgba };
}

async function planFor(html: string, paper: Paper, format: Format, assets = [] as ReturnType<typeof asset>[], overrides = {}) {
  const source = await edition(html, assets);
  const c = await composeEdition(source, recipeFor(source, paper, format, 'literary', overrides), { measurer: createFixtureMeasurer() });
  return { plan: c.plan, digest: await layoutDigest(c.plan), source, recipe: c.recipe };
}

const SHORT = `<h1>Plot test</h1><p>${prose(60)}</p><blockquote><p>${prose(12, 4)}</p></blockquote>`;
const mini = await planFor(SHORT, 'A4', 'mini8', [], { showGuides: true });
const view = (format: Format): 'reading' | 'imposed' => (format === 'reading' ? 'reading' : 'imposed');

function input(p: typeof mini, recipe: Partial<PlotterRecipe> = {}, rasters = new Map<string, Raster>()): PlotInput {
  return { plan: p.plan, layoutDigest: p.digest, sheetInsetUm: 5_000, outlines: outlinesFor(p.plan), rasters, recipe: { ...defaultPlotterRecipe(p.digest, view(p.plan.format)), ...recipe } };
}

const points = (plot: PlotComposition) => plot.pages.flatMap((page) => page.marks.flatMap((m) => (m.kind === 'stipple' ? [m.from, m.to] : m.points).map((pt) => ({ ...pt, page, penId: m.penId }))));

describe('plotter recipe', () => {
  const base = defaultPlotterRecipe(mini.digest, 'imposed');
  test('the limits table equals spec/policy.json printExport', () => {
    expect(PLOT_POLICY).toEqual(readJson('policy.json').printExport);
  });
  test('the default recipe matches the schema and parses unchanged', () => {
    expect(schemaErrors('print-export', 'PlotterRecipe', base)).toBeNull();
    expect(parsePlotterRecipe(structuredClone(base))).toEqual(base);
  });
  const two = { ...base, pens: [{ penId: 1, label: 'Black', color: '#000000', widthUm: 300 }, { penId: 2, label: 'Red', color: '#C8102E', widthUm: 500 }], penOrder: [2, 1] };
  test('an explicit two-pen palette and order is accepted (PC-120)', () => {
    expect(schemaErrors('print-export', 'PlotterRecipe', two)).toBeNull();
    expect(parsePlotterRecipe(two).penOrder).toEqual([2, 1]);
  });
  const nine = { ...base, pens: Array.from({ length: 9 }, (_, i) => ({ penId: (i % 8) + 1, label: `P${i}`, color: '#000000', widthUm: 300 })), penOrder: [1, 2, 3, 4, 5, 6, 7, 8] };
  const refused: [string, unknown][] = [
    ['more than eight pens (PC-123)', nine],
    ['duplicate pen identifiers (PC-124)', { ...two, pens: [two.pens[0], { ...two.pens[1], penId: 1 }] }],
    ['a missing pen-order entry (PC-125)', { ...two, penOrder: [1] }],
    ['a repeated pen-order entry (PC-126)', { ...two, penOrder: [1, 1] }],
    ['a colour outside #RRGGBB (PC-127)', { ...base, pens: [{ ...base.pens[0], color: 'red' }] }],
    ['cells narrower than a pen (PC-128)', { ...two, cellPitchUm: 400 }],
    ['marks shorter than 100 µm (PC-130)', { ...base, minimumMarkLengthUm: 99 }],
    ['coverage above one (PC-131)', { ...base, maximumCoverageMillionths: 1_000_001 }],
    ['a simplification as wide as a pen (PC-132)', { ...base, simplifyToleranceUm: 300 }],
    ['an image URL (PC-141)', { ...base, imageUrl: 'https://example.com/a.png' }],
    ['a device command (PC-142)', { ...base, hpgl: 'PU0,0;' }],
    ['no view (PC-146)', (({ view: _, ...rest }) => rest)(base)],
    ['a pen wider than 1.5 mm', { ...base, pens: [{ ...base.pens[0], widthUm: 1_501 }] }],
  ];
  for (const [name, value] of refused) {
    test(`refuses ${name}`, () => {
      expect(() => parsePlotterRecipe(value)).toThrow(PrintError);
    });
  }
  test('cells exactly as wide as the widest pen are accepted (PC-129)', () => {
    expect(parsePlotterRecipe({ ...two, cellPitchUm: 500 }).cellPitchUm).toBe(500);
  });
});

describe('a mini on A4', async () => {
  const plot = await composePlot(input(mini));
  test('one plot page the size of the landscape sheet', () => {
    expect(plot.pages.map((p) => [p.widthUm, p.heightUm])).toEqual([[297_000, 210_000]]);
  });
  test('every stroke envelope lies inside the printable region and every coordinate is an integer', () => {
    const half = 150;
    for (const p of points(plot)) {
      expect(Number.isInteger(p.xUm) && Number.isInteger(p.yUm)).toBe(true);
      expect(p.xUm - half).toBeGreaterThanOrEqual(5_000);
      expect(p.yUm - half).toBeGreaterThanOrEqual(5_000);
      expect(p.xUm + half).toBeLessThanOrEqual(297_000 - 5_000);
      expect(p.yUm + half).toBeLessThanOrEqual(210_000 - 5_000);
    }
  });
  test('the preparation matches the schema', () => {
    const prep = { plotterJobId: '12345678-1234-4234-8234-123456789abc', printJobId: '12345678-1234-4234-8234-123456789abd', layoutDigest: plot.layoutDigest, view: 'imposed', recipeDigest: plot.recipeDigest, plotDigest: plot.plotDigest, algorithmVersion: plot.algorithmVersion, recipe: plot.recipe, state: 'ready', metrics: plot.metrics, diagnostics: plot.diagnostics };
    expect(schemaErrors('print-export', 'PlotterPreparation', prep)).toBeNull();
    expect(schemaErrors('print-export', 'PlotterPage', plot.pages[0])).toBeNull();
  });
  test('the same plan and recipe give the same digest and the same SVG bytes', async () => {
    const again = await composePlot(input(mini));
    expect(again.plotDigest).toBe(plot.plotDigest);
    const meta = { title: 'Plot test', source: mini.source.binding, paper: 'A4' as const, format: 'mini8' as const };
    expect(plotSvgFiles(again, meta, 'combined')[0]!.text).toBe(plotSvgFiles(plot, meta, 'combined')[0]!.text);
  });
  test('the nearest-first order travels no further than the source order, and both are reported', () => {
    expect(plot.metrics.travelUm).toBeLessThanOrEqual(plot.metrics.originalTravelUm);
    expect(plot.metrics.durationIsEstimate).toBe(true);
    expect(plot.metrics.penLifts).toBe(plot.metrics.marks);
  });
  test('fold guides are dashes of at most 3 mm and the slit is one solid stroke', () => {
    const short = plot.pages[0]!.marks.filter((m) => m.kind === 'polyline' && m.points.length === 2 && (m.points[0]!.xUm === m.points[1]!.xUm || m.points[0]!.yUm === m.points[1]!.yUm));
    const slit = short.find((m) => m.kind === 'polyline' && m.points[0]!.yUm === 105_000 && Math.abs(m.points[1]!.xUm - m.points[0]!.xUm) === 148_500);
    expect(slit).toBeDefined();
    const vertical = short.filter((m) => m.kind === 'polyline' && m.points[0]!.xUm === 74_250);
    expect(vertical.length).toBeGreaterThan(20);
    for (const m of vertical) if (m.kind === 'polyline') expect(Math.abs(m.points[1]!.yUm - m.points[0]!.yUm)).toBeLessThanOrEqual(3_000);
  });
});

describe('pens', () => {
  test('black text goes to the black pen; an unused pen is reported, not drawn', async () => {
    const pens = [{ penId: 1, label: 'Red', color: '#C8102E', widthUm: 300 }, { penId: 2, label: 'Black', color: '#000000', widthUm: 300 }];
    const plot = await composePlot(input(mini, { pens, penOrder: [1, 2] }));
    expect(new Set(plot.pages[0]!.marks.map((m) => m.penId))).toEqual(new Set([1, 2]));
    // Only guides (the first pen in the order) are red; every glyph is black.
    const red = plot.pages[0]!.marks.filter((m) => m.penId === 1);
    expect(red.every((m) => m.kind === 'polyline' && m.points.length === 2)).toBe(true);
    const unused = await composePlot(input(await planFor(SHORT, 'A4', 'mini8', [], { showGuides: false }), { pens, penOrder: [1, 2] }));
    expect(unused.diagnostics.map((d) => d.code)).toContain('PEN_UNUSED');
  });
  test('registration crosses are drawn by every pen at the same places', async () => {
    const pens = [{ penId: 1, label: 'Black', color: '#000000', widthUm: 300 }, { penId: 2, label: 'Blue', color: '#1F4E9E', widthUm: 300 }];
    const p = await planFor(SHORT, 'A4', 'mini8', [], { showGuides: false });
    const plot = await composePlot(input(p, { pens, penOrder: [1, 2], registrationMarks: true }));
    const blue = plot.pages[0]!.marks.filter((m) => m.penId === 2);
    expect(blue).toHaveLength(8);
    const key = (m: (typeof blue)[number]) => (m.kind === 'polyline' ? m.points.map((q) => `${q.xUm},${q.yUm}`).sort().join(' ') : '');
    const black = new Set(plot.pages[0]!.marks.filter((m) => m.penId === 1).map(key));
    for (const m of blue) expect(black.has(key(m))).toBe(true);
  });
  test('a wider pen moves every point further from the edge', async () => {
    const plot = await composePlot(input(mini, { pens: [{ penId: 1, label: 'Thick', color: '#000000', widthUm: 1_500 }], cellPitchUm: 1_500 }));
    for (const p of points(plot)) expect(p.xUm).toBeGreaterThanOrEqual(5_750);
  });
});

describe('refusals', () => {
  test('a booklet is two-sided and is not plotted', async () => {
    const booklet = await planFor(SHORT, 'A4', 'booklet');
    expect(composePlot(input(booklet))).rejects.toMatchObject({ record: { diagnosticCode: 'DUPLEX_PLOT_UNSUPPORTED' } });
  });
  test('reading view on a mini needs a reading-format job', async () => {
    expect(composePlot({ ...input(mini), recipe: defaultPlotterRecipe(mini.digest, 'reading') })).rejects.toMatchObject({ record: { diagnosticCode: 'READING_FORMAT_REQUIRED' } });
  });
  test('a recipe for another layout is refused', async () => {
    const other = (await planFor(SHORT, 'A3', 'mini8')).digest;
    expect(composePlot({ ...input(mini), recipe: defaultPlotterRecipe(other, 'imposed') })).rejects.toMatchObject({ record: { diagnosticCode: 'STALE_LAYOUT' } });
  });
  test('single-line text needs a bundled font, which the first release does not have', async () => {
    expect(composePlot(input(mini, { textTreatment: { mode: 'singleLine', fontDigest: mini.digest, fill: 'none' } }))).rejects.toMatchObject({ record: { diagnosticCode: 'SINGLE_LINE_FONT_UNAVAILABLE' } });
  });
  test('too many marks stop the plot with PROCESSING_LIMIT before any file exists', async () => {
    expect(composePlot(input(mini), { limits: { marks: 50 } })).rejects.toMatchObject({ record: { code: 'PROCESSING_LIMIT', limitDetails: { resource: 'plotMarks', allowed: 50 } } });
    expect(composePlot(input(mini), { limits: { segments: 200 } })).rejects.toMatchObject({ record: { code: 'PROCESSING_LIMIT', limitDetails: { resource: 'plotSegments' } } });
  });
  test('a cancel is honoured at the next boundary', async () => {
    expect(composePlot(input(mini), { signal: { aborted: true } })).rejects.toMatchObject({ record: { code: 'CANCELLED' } });
  });
});

describe('text treatment', () => {
  test('filled letters add hatching inside the outlines and warn about the cost', async () => {
    const outline = await composePlot(input(mini));
    const filled = await composePlot(input(mini, { textTreatment: { mode: 'outlines', fontDigest: null, fill: 'hatch' } }));
    expect(filled.metrics.marks).toBeGreaterThan(outline.metrics.marks * 2);
    expect(filled.diagnostics.map((d) => d.code)).toContain('TEXT_FILL_COST');
  });
});

describe('SVG files', async () => {
  const plot = await composePlot(input(mini, { pens: [{ penId: 1, label: 'Black <b>&', color: '#000000', widthUm: 300 }, { penId: 2, label: 'Red', color: '#C8102E', widthUm: 500 }], penOrder: [1, 2], cellPitchUm: 600, registrationMarks: true }));
  const meta = { title: 'Notes <script>alert(1)</script> & more', source: mini.source.binding, paper: 'A4' as const, format: 'mini8' as const };
  const [file] = plotSvgFiles(plot, meta, 'combined');
  const text = file!.text;
  test('physical size in millimetres and an integer micrometre viewBox', () => {
    expect(text).toContain('width="297mm" height="210mm" viewBox="0 0 297000 210000"');
  });
  test('one Inkscape layer per pen, labelled by its place in the order, with the pen width as stroke width', () => {
    const layers = [...text.matchAll(/<g id="pen-(\d)" inkscape:groupmode="layer" inkscape:label="([^"]*)" fill="none" stroke="(#[0-9A-F]{6})" stroke-width="(\d+)"/g)].map((m) => [m[1], m[2], m[3], m[4]]);
    expect(layers).toEqual([['1', '1 Black &lt;b&gt;&amp; 0.3 mm', '#000000', '300'], ['2', '2 Red 0.5 mm', '#C8102E', '500']]);
  });
  test('only absolute M and L paths: no text, images, scripts, links, transforms or styles', () => {
    const tags = new Set([...text.matchAll(/<([a-zA-Z][\w:-]*)/g)].map((m) => m[1]));
    expect([...tags].sort()).toEqual(['desc', 'g', 'metadata', 'path', 'svg', 'title']);
    for (const bad of ['transform=', 'href', 'style', '<script', 'foreignObject', '<image', '<text', 'url(']) expect(text).not.toContain(bad);
    for (const d of text.matchAll(/ d="([^"]*)"/g)) expect(d[1]).toMatch(/^M\d+ \d+(L\d+ \d+)+$/);
  });
  test('registration crosses sit in a group of their own inside each pen layer', () => {
    for (const n of [1, 2]) {
      const group = new RegExp(`<g id="pen-${n}-registration">\\n((?:<path d="[^"]*"/>\\n){8})</g>`).exec(text);
      expect(group).not.toBeNull();
    }
  });
  test('the title is escaped character data', () => {
    expect(text).toContain('<title>Notes &lt;script&gt;alert(1)&lt;/script&gt; &amp; more</title>');
  });
  test('per-pen files hold exactly the combined file’s paths, and filenames are safe', () => {
    const perColor = plotSvgFiles(plot, meta, 'perColor');
    expect(perColor.map((f) => f.filename)).toEqual(['notes-script-alert-1-script-more-a4-mini-pen-1-black-b.svg', 'notes-script-alert-1-script-more-a4-mini-pen-2-red.svg']);
    const paths = (t: string) => [...t.matchAll(/<path d="[^"]*"\/>/g)].map((m) => m[0]);
    expect(perColor.flatMap((f) => paths(f.text))).toEqual(paths(text));
    expect(perColor.map((f) => f.penId)).toEqual([1, 2]);
  });
  test('the estimate is not below the real size', () => {
    expect(plot.metrics.estimatedSvgBytes).toBeGreaterThanOrEqual(new TextEncoder().encode(text).length - 2_048);
  });
});

describe('images', async () => {
  const html = `<p>${prose(20)}</p><p><img data-asset="${IMG_HASH}" alt="ramp"></p><p>${prose(10, 3)}</p>`;
  const p = await planFor(html, 'A4', 'reading', [img]);
  const rasters = new Map([[IMG_HASH, ramp(64, 48)]]);
  const box = p.plan.pages.flatMap((pg) => pg.commands).find((c) => c.kind === 'raster')!;
  test('dithered marks stay inside the image box, by half the pen width', async () => {
    const plot = await composePlot(input(p, {}, rasters));
    if (box.kind !== 'raster') throw new Error('no image');
    const inBox = points(plot).filter((q) => q.yUm >= box.box.yUm && q.yUm <= box.box.yUm + box.box.heightUm && q.xUm >= box.box.xUm - 1 && q.xUm <= box.box.xUm + box.box.widthUm + 1);
    expect(inBox.length).toBeGreaterThan(10);
    for (const q of inBox) {
      expect(q.xUm).toBeGreaterThanOrEqual(box.box.xUm + 150);
      expect(q.xUm).toBeLessThanOrEqual(box.box.xUm + box.box.widthUm - 150);
    }
    expect(plot.metrics.sampleCells).toBe(Math.floor(box.box.widthUm / 600) * Math.floor(box.box.heightUm / 600));
  });
  test('an image switched off is left out and said so', async () => {
    const plot = await composePlot(input(p, { imageSettings: [{ occurrenceId: 0, enabled: false, brightnessMillionths: 1_000_000, contrastMillionths: 1_000_000, invert: false }] }, rasters));
    expect(plot.diagnostics.map((d) => d.code)).toContain('IMAGE_OMITTED');
    expect(plot.metrics.sampleCells).toBe(0);
  });
  test('missing pixels block the plot with the asset hash', async () => {
    expect(composePlot(input(p))).rejects.toMatchObject({ record: { code: 'MISSING_CONTENT', diagnosticCode: 'IMAGE_UNAVAILABLE' } });
  });
  test('stipple marks are separate short strokes', async () => {
    const plot = await composePlot(input(p, { mark: 'stipple' }, rasters));
    expect(plot.pages.some((pg) => pg.marks.some((m) => m.kind === 'stipple'))).toBe(true);
  });
});

describe('dithering', () => {
  const paper = linearOf('#FFFFFF');
  const black = effectiveColor(paper, linearOf('#000000'), 0.5);
  const red = effectiveColor(paper, linearOf('#C8102E'), 0.5);
  const solid = (r: number, g: number, b: number, a = 255): Raster => ({ width: 8, height: 8, rgba: new Uint8Array(256).map((_, i) => [r, g, b, a][i % 4]!) });
  const job = (raster: Raster, algorithm: 'ordered' | 'floyd-steinberg-serpentine', entries = [paper, black]) => dither({ raster, crop: { xMillionths: 0, yMillionths: 0, widthMillionths: 1_000_000, heightMillionths: 1_000_000 }, cols: 16, rows: 16, paper, entries, settings: { brightnessMillionths: 1_000_000, contrastMillionths: 1_000_000, invert: false }, algorithm });
  for (const algorithm of ['ordered', 'floyd-steinberg-serpentine'] as const) {
    test(`${algorithm}: white is all paper, black is all pen, transparent is paper`, () => {
      expect(job(solid(255, 255, 255), algorithm).every((c) => c === 0)).toBe(true);
      expect(job(solid(0, 0, 0), algorithm).every((c) => c === 1)).toBe(true);
      expect(job(solid(0, 0, 0, 0), algorithm).every((c) => c === 0)).toBe(true);
    });
    test(`${algorithm}: only palette entries come out, and the same input gives the same cells`, () => {
      const raster = ramp(32, 32);
      const a = job(raster, algorithm, [paper, black, red]);
      expect(a.every((c) => c <= 2)).toBe(true);
      expect(job(raster, algorithm, [paper, black, red])).toEqual(a);
    });
    test(`${algorithm}: a grey lighter than the darkest mark is a mixture of paper and pen`, () => {
      const cells = job(solid(220, 220, 220), algorithm);
      const inked = cells.filter((c) => c === 1).length;
      expect(inked).toBeGreaterThan(0);
      expect(inked).toBeLessThan(cells.length);
    });
  }
  test('the Bayer matrix holds each threshold once', () => {
    expect([...BAYER_4].map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i));
  });
});

describe('treated images on the plotter (DESIGN.md MP2-171)', async () => {
  const html = `<p>${prose(20)}</p><p><img data-asset="${IMG_HASH}" alt="ramp"></p><p>${prose(10, 3)}</p>`;
  const p = await planFor(html, 'A4', 'reading', [img]);
  const rasters = new Map([[IMG_HASH, ramp(64, 48)]]);
  const box = p.plan.pages.flatMap((pg) => pg.commands).find((c) => c.kind === 'raster')!;
  if (box.kind !== 'raster') throw new Error('no image');
  const two = { pens: [{ penId: 1, label: 'Red', color: '#C8102E', widthUm: 300 }, { penId: 2, label: 'Black', color: '#000000', widthUm: 300 }], penOrder: [1, 2] };
  const withDots = (recipe: Partial<PlotterRecipe> = {}) => composePlot({ ...input(p, recipe, rasters), treatments: new Map([[IMG_HASH, { kind: 'dots' as const }]]) });
  const inBox = (plot: PlotComposition) => plot.pages.flatMap((page) => page.marks).filter((m) => m.kind === 'polyline' && m.points.every((q) => q.xUm >= box.box.xUm - 1 && q.xUm <= box.box.xUm + box.box.widthUm + 1 && q.yUm >= box.box.yUm - 1 && q.yUm <= box.box.yUm + box.box.heightUm + 1));

  test('dots are closed circles in the darkest pen, one screen of 120 rows across', async () => {
    const plot = await withDots(two);
    const circles = inBox(plot).filter((m) => m.kind === 'polyline' && m.points.length >= 9 && m.points[0]!.xUm === m.points.at(-1)!.xUm && m.points[0]!.yUm === m.points.at(-1)!.yUm);
    expect(circles.length).toBeGreaterThan(100);
    expect(new Set(circles.map((m) => m.penId))).toEqual(new Set([2]));
    const rows = Math.floor(box.box.heightUm / (box.box.widthUm / 120)) + 1;
    expect(plot.metrics.sampleCells).toBeGreaterThanOrEqual(60 * rows);
  });

  test('dark tone makes bigger dots than light tone, and the transparent quarter (paper) none', async () => {
    const plot = await withDots(two);
    const radius = (m: { points: { xUm: number; yUm: number }[] }) => (Math.max(...m.points.map((q) => q.xUm)) - Math.min(...m.points.map((q) => q.xUm))) / 2;
    const marks = inBox(plot) as { points: { xUm: number; yUm: number }[] }[];
    const at = (from: number, to: number) => marks.filter((m) => m.points[0]!.xUm >= box.box.xUm + box.box.widthUm * from && m.points[0]!.xUm < box.box.xUm + box.box.widthUm * to);
    // The ramp runs black (left) to white; its right quarter is transparent, composited over white.
    const left = at(0, 0.2);
    const middle = at(0.4, 0.6);
    expect(left.length).toBeGreaterThan(middle.length);
    expect(Math.max(...left.map(radius))).toBeGreaterThan(Math.max(...middle.map(radius)));
    expect(at(0.8, 1).length).toBe(0);
  });

  test('a dither treatment plots as filled runs, as any picture does', async () => {
    const plot = await composePlot({ ...input(p, {}, rasters), treatments: new Map([[IMG_HASH, { kind: 'dither', method: 'atkinson', tones: 2 } as const]]) });
    expect(plot.metrics.sampleCells).toBe(Math.floor(box.box.widthUm / 600) * Math.floor(box.box.heightUm / 600));
  });
});
