import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { decodeBase64Url } from '@manifest/protocol';
import { defaultPlotterRecipe, type PlotterRecipe } from '@manifest/print';
import { edition, prose, recipeFor } from '../../print/test/fixtures';
import { schemaErrors } from '../../print/test/schema';
import { inProcessRunner } from '../src/in-process';
import { PrintService } from '../src/service';
import { storedZip } from '../src/zip';
import { diskFonts } from './helpers';

const REQUEST = '00000000-0000-4000-8000-000000000002';
const HTML = `<h1>Plotted</h1><p>${prose(70)}</p><ul><li>${prose(6, 2)}</li><li>${prose(5, 3)}</li></ul><blockquote><p>${prose(10, 4)}</p></blockquote><pre><code>fold(sheet)</code></pre>`;

async function plotted(format: 'mini8' | 'booklet' | 'reading', paper: 'A4' | 'A3' = 'A4', patch: Partial<PlotterRecipe> = {}) {
  const svc = new PrintService({ run: inProcessRunner({ fonts: diskFonts }) });
  const source = await edition(HTML);
  const sessionId = svc.addSession([source]);
  const print = await svc.prepare({ source: { sessionId, snapshotHash: source.binding.snapshotHash, editionHash: source.binding.editionHash }, recipe: recipeFor(source, paper, format, 'literary', { showGuides: true }) });
  if (!print.ok) throw new Error(print.error.message);
  const recipe = { ...defaultPlotterRecipe(print.data.layoutDigest, format === 'reading' ? 'reading' : 'imposed'), ...patch };
  const plot = await svc.plotterPrepare({ printJobId: print.data.printJobId, recipe });
  return { svc, print: print.data, plot };
}

const parse = (text: string) => new new Window().DOMParser().parseFromString(text, 'image/svg+xml') as unknown as Document;
const svgText = (b64: string) => new TextDecoder().decode(decodeBase64Url(b64));

describe('plotter operations with the bundled fonts', async () => {
  const { svc, plot } = await plotted('mini8');
  if (!plot.ok) throw new Error(plot.error.message);
  const exported = await svc.plotterExportSvg({ plotterJobId: plot.data.plotterJobId, mode: 'combined' });
  if (!exported.ok) throw new Error(exported.error.message);

  test('prepare, preview and export answer in the schema’s shapes', () => {
    expect(schemaErrors('print-export', 'PlotterPreparation', plot.data)).toBeNull();
    const preview = svc.plotterPreview({ plotterJobId: plot.data.plotterJobId, penIds: [1], offset: 0, limit: 1 });
    expect(preview.ok && schemaErrors('print-export', 'PlotterPreview', preview.data)).toBeNull();
    expect(schemaErrors('print-export', 'SvgExport', exported.data)).toBeNull();
  });

  test('the file is A4 landscape in millimetres, every point inside the printable region by half the pen', () => {
    const doc = parse(svgText(exported.data.files[0]!.bytes));
    const svg = doc.documentElement;
    expect([svg.getAttribute('width'), svg.getAttribute('height'), svg.getAttribute('viewBox')]).toEqual(['297mm', '210mm', '0 0 297000 210000']);
    const paths = [...doc.querySelectorAll('path')];
    expect(paths.length).toBe(plot.data.metrics.marks);
    let points = 0;
    for (const p of paths) {
      for (const [, x, y] of p.getAttribute('d')!.matchAll(/[ML](\d+) (\d+)/g)) {
        points++;
        expect(Number(x)).toBeGreaterThanOrEqual(5_150);
        expect(Number(x)).toBeLessThanOrEqual(291_850);
        expect(Number(y)).toBeGreaterThanOrEqual(5_150);
        expect(Number(y)).toBeLessThanOrEqual(204_850);
      }
    }
    expect(points - paths.length).toBe(plot.data.metrics.segments);
  });

  test('the same edition and recipe export the same bytes', async () => {
    const again = await plotted('mini8');
    if (!again.plot.ok) throw new Error(again.plot.error.message);
    const second = await again.svc.plotterExportSvg({ plotterJobId: again.plot.data.plotterJobId, mode: 'combined' });
    expect(second.ok && second.data.files[0]!.digest).toBe(exported.data.files[0]!.digest);
    expect(again.plot.data.plotDigest).toBe(plot.data.plotDigest);
  });

  test('the envelope form answers plotter operations', async () => {
    const answer = (await svc.call({ apiVersion: 1, operation: 'plotter.exportSvg', requestId: REQUEST, params: { plotterJobId: plot.data.plotterJobId, mode: 'perColor' } })) as { ok: boolean; operation: string };
    expect([answer.ok, answer.operation]).toEqual([true, 'plotter.exportSvg']);
    expect(schemaErrors('print-export', 'plotter_exportSvg_Response', answer)).toBeNull();
  });
});

describe('closed parameters', async () => {
  const { svc, print, plot } = await plotted('mini8');
  if (!plot.ok) throw new Error(plot.error.message);
  test('a view beside the recipe is refused, so only the committed recipe view counts (PC-145)', async () => {
    const result = await svc.plotterPrepare({ printJobId: print.printJobId, recipe: plot.data.recipe, view: 'reading' });
    expect(result.ok ? null : [result.error.code, result.error.fieldPath]).toEqual(['INVALID_ARGUMENT', '/view']);
  });
  test('a recipe without its view is refused (PC-146)', async () => {
    const { view: _, ...noView } = plot.data.recipe;
    const result = await svc.plotterPrepare({ printJobId: print.printJobId, recipe: noView });
    expect(result.ok ? null : result.error.fieldPath).toBe('/recipe/view');
  });
  test('an image URL or a device command in the recipe is refused (PC-141, PC-142)', async () => {
    for (const extra of [{ imageUrl: 'https://example.com/a.png' }, { hpgl: 'PU0,0;' }]) {
      const result = await svc.plotterPrepare({ printJobId: print.printJobId, recipe: { ...plot.data.recipe, ...extra } });
      expect(result.ok ? null : result.error.code).toBe('INVALID_ARGUMENT');
    }
  });
  test('preview and export refuse unknown keys too', async () => {
    const preview = svc.plotterPreview({ plotterJobId: plot.data.plotterJobId, penIds: [1], offset: 0, limit: 1, raster: true });
    const exported = await svc.plotterExportSvg({ plotterJobId: plot.data.plotterJobId, mode: 'combined', path: '/tmp/x.svg' });
    expect([preview.ok, exported.ok]).toEqual([false, false]);
  });
});

describe('formats and papers', () => {
  for (const [format, paper, size] of [['mini8', 'A3', ['420mm', '297mm']], ['reading', 'A4', ['210mm', '297mm']], ['reading', 'A3', ['297mm', '420mm']]] as const) {
    test(`${format} on ${paper} plots at ${size.join(' × ')}`, async () => {
      const { svc, plot } = await plotted(format, paper);
      if (!plot.ok) throw new Error(plot.error.message);
      const out = await svc.plotterExportSvg({ plotterJobId: plot.data.plotterJobId, mode: 'combined' });
      if (!out.ok) throw new Error(out.error.message);
      const svg = parse(svgText(out.data.files[0]!.bytes)).documentElement;
      expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual([...size]);
      expect(out.data.files).toHaveLength(plot.data.metrics.pages);
    });
  }
  test('a booklet is refused because it is printed on both sides', async () => {
    const { plot } = await plotted('booklet');
    expect(plot.ok ? null : plot.error.diagnosticCode).toBe('DUPLEX_PLOT_UNSUPPORTED');
  });
});

test('the stored ZIP of several files is read back by unzip', () => {
  const zip = storedZip([{ name: 'a.svg', bytes: new TextEncoder().encode('<svg/>') }, { name: 'b.svg', bytes: new TextEncoder().encode('<svg>2</svg>') }]);
  const dir = mkdtempSync(join(tmpdir(), 'plot-zip-'));
  writeFileSync(join(dir, 'plot.zip'), zip);
  const run = Bun.spawnSync(['unzip', '-t', join(dir, 'plot.zip')]);
  expect(run.exitCode).toBe(0);
  expect(new TextDecoder().decode(run.stdout)).toContain('No errors detected');
});
