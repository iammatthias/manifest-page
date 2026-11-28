import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalBytes, proofDigest } from '../src/digest';
import { PrintError } from '../src/errors';
import { impose } from '../src/geometry';
import { PRINT_POLICY } from '../src/policy';
import { previewWindow, toPreparation } from '../src/preview';
import { composeProof } from '../src/proof';
import { createFixtureMeasurer } from '../src/testing/fixture-measurer';
import type { Format, Paper, SheetSide } from '../src/types';
import { asset, assetHash, edition, prose, readJson, recipeFor } from './fixtures';
import { checkInsideContentBoxes, composeChecked, JOB } from './helpers';
import * as oracle from './oracle';
import { schemaErrors } from './schema';

const settings = (paper: Paper, format: Format, logicalPages: number, showGuides = true) => ({
  v: 1,
  kind: 'print-proof-settings',
  paper,
  format,
  logicalPages,
  sheetInsetUm: 5000,
  panelMarginUm: PRINT_POLICY.defaultPanelMarginUm[format],
  showGuides,
});

describe('content-free proofs', () => {
  const cases: [Paper, Format, number][] = [];
  for (const paper of ['A4', 'A3'] as const) cases.push([paper, 'mini8', 8], [paper, 'booklet', 4], [paper, 'booklet', 12], [paper, 'reading', 2]);
  test.each(cases)('%s %s %i pages uses the edition imposition and carries a 100 mm ruler', async (paper, format, pages) => {
    const proof = await composeProof(settings(paper, format, pages), { measurer: createFixtureMeasurer() });
    const plan = proof.plan;
    expect(schemaErrors('print', 'PrintPlan', plan)).toBeNull();
    expect(schemaErrors('print', 'Preparation', toPreparation(proof, JOB))).toBeNull();
    expect(() => oracle.validate_plan(plan as never, canonicalBytes(plan).length)).not.toThrow();
    expect(plan.sheetSides.map((s): SheetSide => ({ ...s, guides: [] }))).toEqual(impose(paper, format, pages));
    expect(plan.jobKind).toBe('proof');
    expect(plan.documentHash).toBeNull();
    expect(proof.recipeDigest).toBe(await proofDigest(proof.settings));
    checkInsideContentBoxes(plan);
    for (const side of plan.sheetSides) {
      const ruler = side.guides.filter((g) => g.purpose === 'calibration' && g.from.yUm === g.to.yUm);
      expect(ruler).toHaveLength(1);
      expect(ruler[0]!.to.xUm - ruler[0]!.from.xUm).toBe(100_000);
      expect(side.guides.filter((g) => g.purpose === 'calibration' && g.from.xUm === g.to.xUm)).toHaveLength(11);
      expect(side.guides.length).toBeLessThanOrEqual(32);
      expect(side.guides.some((g) => g.purpose === 'trim')).toBe(true);
      if (format === 'mini8') expect(side.guides.some((g) => g.purpose === 'cut')).toBe(true);
      for (const g of side.guides) expect(g.from.yUm).toBeLessThanOrEqual(side.heightUm - 5000);
    }
    for (const page of plan.pages) {
      const texts = page.commands.flatMap((c) => (c.kind === 'glyphRun' ? [c.text] : []));
      const side = plan.sheetSides.find((s) => s.panels.some((p) => p.pageNumber === page.pageNumber))!;
      expect(texts.join('')).toContain(String(page.pageNumber));
      expect(texts.join('').replace(/\s+/g, ' ')).toContain(`Sheet ${side.sheetNumber} ${side.side}`);
      expect(page.commands.every((c) => c.kind !== 'glyphRun' || (c.purpose === 'proof' && c.sourceRange === null))).toBe(true);
    }
  });
  test('proofs need no publication and refuse bad settings', async () => {
    expect(composeProof(settings('A4', 'booklet', 6), { measurer: createFixtureMeasurer() })).rejects.toBeInstanceOf(PrintError);
    expect(composeProof({ ...settings('A4', 'mini8', 8), editionHash: 'A'.repeat(43) }, { measurer: createFixtureMeasurer() })).rejects.toBeInstanceOf(PrintError);
  });
  test('guides off removes fold and cut marks but keeps the ruler', async () => {
    const proof = await composeProof(settings('A4', 'mini8', 8, false), { measurer: createFixtureMeasurer() });
    expect(schemaErrors('print', 'PrintPlan', proof.plan)).toBeNull();
    const guides = proof.plan.sheetSides[0]!.guides;
    expect(guides.some((g) => g.purpose === 'fold' || g.purpose === 'cut')).toBe(false);
    expect(guides.some((g) => g.purpose === 'calibration')).toBe(true);
  });
});

describe('preview windows', () => {
  const img = asset(300, 200, 4);
  test('reading and imposed windows are bounded slices of the frozen plan', async () => {
    const source = await edition(`<p>${prose(900)}</p><p><img data-asset="${await assetHash(img)}"></p><p>${prose(400, 2)}</p>`, [img]);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'booklet'));
    const assets = new Map([[await assetHash(img), img]]);
    const total = c.plan.pages.length;
    for (let offset = 0; offset < total; offset += 4) {
      const reading = previewWindow(c.plan, { printJobId: JOB, layoutDigest: c.layoutDigest, view: 'reading', offset, limit: 4 }, assets);
      expect(schemaErrors('print', 'Preview', reading)).toBeNull();
      expect(reading.pages).toEqual(c.plan.pages.slice(offset, offset + 4));
      expect(reading.sheetSides).toEqual([]);
      expect(reading.totalItems).toBe(total);
    }
    const imposed = previewWindow(c.plan, { printJobId: JOB, layoutDigest: c.layoutDigest, view: 'imposed', offset: 0, limit: 4 }, assets);
    expect(schemaErrors('print', 'Preview', imposed)).toBeNull();
    expect(imposed.sheetSides).toEqual(c.plan.sheetSides.slice(0, 4));
    expect(imposed.pages.map((p) => p.pageNumber)).toEqual([...new Set(imposed.sheetSides.flatMap((s) => s.panels.map((p) => p.pageNumber)))].sort((a, b) => a - b));
    const withImage = imposed.pages.some((p) => p.commands.some((x) => x.kind === 'raster'));
    expect(imposed.assets.length).toBe(withImage ? 1 : 0);
    expect(() => previewWindow(c.plan, { printJobId: JOB, layoutDigest: c.layoutDigest, view: 'reading', offset: 0, limit: 5 })).toThrow(PrintError);
    expect(() => previewWindow(c.plan, { printJobId: JOB, layoutDigest: c.layoutDigest, view: 'reading', offset: total, limit: 1 })).toThrow(PrintError);
  });
});

describe('package boundaries', () => {
  test('the print policy table equals spec/policy.json', () => {
    expect(PRINT_POLICY).toEqual(readJson('policy.json').print);
  });
  test('no DOM, storage, credential or framework globals in src', () => {
    // Globals only: a property such as `source.document` or an object key is not a global.
    const forbidden = /(?<![.\w])(document|window|navigator|localStorage|sessionStorage|indexedDB|HTMLElement|requestAnimationFrame|CanvasRenderingContext2D|OffscreenCanvas|fetch)\b(?!\s*[:?]\s)|from ['"](react|astro|svelte|vue)/;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.ts')) files.push(path);
      }
    };
    walk(join(import.meta.dir, '../src'));
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "''");
      expect(forbidden.exec(code)?.[0] ?? null, file).toBeNull();
    }
  });
});
