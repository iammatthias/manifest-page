import { describe, expect, test } from 'bun:test';
import { composeEdition, type EngineOptions } from '../src/compose';
import { PrintError } from '../src/errors';
import { outputGate, toPreparation } from '../src/preview';
import { createFixtureMeasurer } from '../src/testing/fixture-measurer';
import { asset, assetHash, edition, prose, recipeFor } from './fixtures';
import { composeChecked, JOB } from './helpers';
import { schemaErrors } from './schema';

const failure = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (e) {
    if (e instanceof PrintError) {
      expect(schemaErrors('api', 'Error', e.record)).toBeNull();
      return e;
    }
    throw e;
  }
  throw new Error('expected a PrintError');
};
const compose = (source: Awaited<ReturnType<typeof edition>>, recipe: unknown, options: Partial<EngineOptions> = {}) =>
  composeEdition(source, recipe, { measurer: createFixtureMeasurer(), ...options });

describe('cancellation and the deadline', () => {
  test('an abort raised mid-layout stops at the next boundary with CANCELLED', async () => {
    const signal = { aborted: false };
    let calls = 0;
    const source = await edition(`<p>${prose(3000)}</p>`.repeat(4));
    const measurer = createFixtureMeasurer({ onShape: () => void (++calls === 20 && (signal.aborted = true)) });
    const e = await failure(compose(source, recipeFor(source, 'A4', 'booklet'), { measurer, signal }));
    expect(e.code).toBe('CANCELLED');
    expect(calls).toBeLessThan(40);
  });
  test('a cancel from the host is acknowledged within 500 ms', async () => {
    const source = await edition(Array.from({ length: 150 }, (_, i) => `<p>${prose(250, i)}</p>`).join(''));
    const controller = new AbortController();
    let cancelledAt = 0;
    setTimeout(() => {
      cancelledAt = Date.now();
      controller.abort();
    }, 30);
    const e = await failure(compose(source, recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: 24_000 }), { signal: controller.signal }));
    expect(e.code).toBe('CANCELLED');
    expect(cancelledAt).toBeGreaterThan(0);
    expect(Date.now() - cancelledAt).toBeLessThan(500);
  });
  test('exceeding the composition deadline is PROCESSING_LIMIT in milliseconds', async () => {
    let clock = 0;
    const source = await edition(`<p>${prose(2000)}</p>`);
    const e = await failure(compose(source, recipeFor(source, 'A4', 'booklet'), { now: () => (clock += 1000) }));
    expect(e.code).toBe('PROCESSING_LIMIT');
    expect(e.record.limitDetails).toMatchObject({ resource: 'layoutDeadline', allowed: 15_000, unit: 'milliseconds' });
  });
});

describe('resource budgets', () => {
  test('shaped glyphs above the budget stop layout', async () => {
    const source = await edition(`<p>${prose(400)}</p>`);
    const e = await failure(compose(source, recipeFor(source, 'A3', 'reading'), { limits: { glyphs: 1000 } }));
    expect(e.record.limitDetails).toMatchObject({ resource: 'glyphs', allowed: 1000 });
  });
  test('a plan larger than its byte bound is refused', async () => {
    const source = await edition(`<p>${prose(400)}</p>`);
    const e = await failure(compose(source, recipeFor(source, 'A3', 'reading'), { limits: { planBytes: 10_000 } }));
    expect(e.record.limitDetails).toMatchObject({ resource: 'planBytes', unit: 'bytes' });
  });
  test('the candidate budget caps the search and can only shrink', async () => {
    const source = await edition(`<p>${prose(900, 4)}</p>`);
    const recipe = recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: 24_000 });
    const capped = await composeChecked(source, recipe, { limits: { layoutCandidates: 3 } });
    expect(capped.metrics.layoutCandidates).toBe(3);
    expect(capped.state).toBe('ready');
    const open = await composeChecked(source, recipe, { limits: { layoutCandidates: 500 } });
    const full = await composeChecked(source, recipe);
    expect(open.metrics).toEqual(full.metrics);
    expect(full.metrics.layoutCandidates).toBeLessThanOrEqual(64);
  });
  test('256 image occurrences are accepted and the 257th is refused', async () => {
    const img = asset(10, 10, 9);
    const tag = `<img data-asset="${await assetHash(img)}">`;
    const ok = await edition(`<p>${tag.repeat(256)}</p>`, [img]);
    const c = await composeChecked(ok, recipeFor(ok, 'A3', 'reading'));
    expect(c.metrics.imageOccurrences).toBe(256);
    const over = await edition(`<p>${tag.repeat(257)}</p>`, [img]);
    const e = await failure(compose(over, recipeFor(over, 'A3', 'reading')));
    expect(e.code).toBe('SIZE_LIMIT');
  });
});

describe('source and font failures', () => {
  test('a missing glyph blocks the plan and names its location', async () => {
    const source = await edition('<p>ok  here</p>');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'reading'));
    expect(c.state).toBe('blocked');
    const d = c.diagnostics.find((x) => x.code === 'MISSING_GLYPH')!;
    expect(d.severity).toBe('error');
    expect(d.fieldPath).toMatch(/^\/document\/nodes\/\d+\/3$/);
    expect(c.metrics.missingGlyphs).toBe(1);
    expect(outputGate(toPreparation(c, JOB, source.binding))).toEqual({ ok: false, reason: 'blocked' });
  });
  test('an unloaded font is MISSING_CONTENT with FONT_UNAVAILABLE', async () => {
    const source = await edition('<p>x</p>');
    const e = await failure(compose(source, recipeFor(source, 'A4', 'reading'), { measurer: createFixtureMeasurer({ omitFonts: ['serif-italic'] }) }));
    expect([e.code, e.diagnosticCode]).toEqual(['MISSING_CONTENT', 'FONT_UNAVAILABLE']);
  });
  test('substituted document bytes are SOURCE_MISMATCH', async () => {
    const source = await edition('<p>original</p>');
    const swapped = { ...source, document: { ...source.document, html: '<p>swapped</p>' } };
    const e = await failure(compose(swapped, recipeFor(source, 'A4', 'reading')));
    expect(e.diagnosticCode).toBe('SOURCE_MISMATCH');
  });
  test('a recipe for another edition is SOURCE_MISMATCH', async () => {
    const a = await edition('<p>a</p>');
    const b = await edition('<p>b</p>');
    expect((await failure(compose(a, recipeFor(b, 'A4', 'reading')))).diagnosticCode).toBe('SOURCE_MISMATCH');
  });
  test('missing assets are MISSING_CONTENT with their hashes', async () => {
    const img = asset(50, 50, 2);
    const source = await edition(`<p><img data-asset="${await assetHash(img)}"></p>`, [img]);
    const e = await failure(compose({ ...source, assets: [] }, recipeFor(source, 'A4', 'reading')));
    expect(e.code).toBe('MISSING_CONTENT');
    expect(e.missingHashes).toEqual([await assetHash(img)]);
  });
  test('an image setting for an occurrence the edition lacks is refused', async () => {
    const source = await edition('<p>x</p>');
    const e = await failure(compose(source, recipeFor(source, 'A4', 'reading', 'literary', { imagePlacements: [{ occurrenceId: 0, assetHash: 'A'.repeat(43), fit: 'cover', focalXMillionths: 0, focalYMillionths: 0, zoomMillionths: 1_000_000 }] })));
    expect(e.diagnosticCode).toBe('IMAGE_PLACEMENT_MISMATCH');
  });
  test('a document outside the content policy is UNSAFE_CONTENT', async () => {
    const source = await edition('<p onclick="x()">x</p>');
    expect((await failure(compose(source, recipeFor(source, 'A4', 'reading')))).code).toBe('UNSAFE_CONTENT');
  });
});

describe('image quality warnings', () => {
  const low = asset(200, 200, 5);
  test('a severe warning needs an acknowledgment, and acknowledging keeps its ID', async () => {
    const source = await edition(`<p><img data-asset="${await assetHash(low)}"></p>`, [low]);
    const recipe = recipeFor(source, 'A3', 'reading');
    const first = await composeChecked(source, recipe);
    const warning = first.diagnostics.find((d) => d.code === 'LOW_IMAGE_PPI')!;
    expect(warning).toMatchObject({ severity: 'warning', requiresAcknowledgement: true, acknowledged: false, occurrenceId: 0 });
    expect(first.state).toBe('ready');
    const metric = first.metrics.imageMetrics[0]!;
    // 200 px over the painted width.
    expect(metric.effectivePpiMilli).toBe(Math.floor((200 * 1_000_000 * 25_400) / (1000 * metric.printedWidthUm)));
    expect(metric.quality).toBe('severe');
    expect(outputGate(toPreparation(first, JOB, source.binding))).toEqual({ ok: false, reason: 'acknowledgement-required', warningIds: [warning.warningId!] });

    const second = await composeChecked(source, { ...recipe, acknowledgedWarnings: [warning.warningId!] });
    const again = second.diagnostics.find((d) => d.code === 'LOW_IMAGE_PPI')!;
    expect(again.warningId).toBe(warning.warningId);
    expect(again.acknowledged).toBe(true);
    expect(second.metrics.imageMetrics[0]!.acknowledged).toBe(true);
    expect(second.recipeDigest).not.toBe(first.recipeDigest);
    expect(second.plan.pages).toEqual(first.plan.pages);
    expect(outputGate(toPreparation(second, JOB, source.binding))).toEqual({ ok: true });
  });
  test('a smaller box clears the warning, and the old acknowledgment is reported stale', async () => {
    const source = await edition(`<p><img data-asset="${await assetHash(low)}"></p>`, [low]);
    const first = await composeChecked(source, recipeFor(source, 'A3', 'reading'));
    const id = first.diagnostics.find((d) => d.code === 'LOW_IMAGE_PPI')!.warningId!;
    const mini = await composeChecked(source, recipeFor(source, 'A4', 'mini8', 'literary', { acknowledgedWarnings: [id] }));
    expect(mini.diagnostics.some((d) => d.code === 'LOW_IMAGE_PPI' && d.warningId === id)).toBe(false);
    expect(mini.diagnostics.find((d) => d.code === 'STALE_ACKNOWLEDGEMENT')!.warningId).toBe(id);
  });
  test('margins below the defaults carry a calibration warning', async () => {
    const source = await edition('<p>x</p>');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'booklet', 'literary', { sheetInsetUm: 2000 }));
    expect(c.diagnostics.map((d) => d.code)).toContain('CALIBRATION_ADVISED');
  });
});
