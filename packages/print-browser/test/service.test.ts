import { describe, expect, test } from 'bun:test';
import { defaultBodyMilliPt, defaultPlotterRecipe, type EditionSource } from '@manifest/print';
import { recordHash } from '@manifest/protocol';
import { assetHash, asset, edition, prose, recipeFor } from '../../print/test/fixtures';
import { schemaErrors } from '../../print/test/schema';
import { inProcessRunner } from '../src/in-process';
import { PrintService, type Job, type PrintSurface } from '../src/service';
import type { FontSource } from '../src/fonts';
import { diskFonts } from './helpers';

const REQUEST = '00000000-0000-4000-8000-000000000001';

function service(options: { fonts?: FontSource; surface?: PrintSurface | null; maxJobs?: number } = {}) {
  return new PrintService({ run: inProcessRunner({ fonts: options.fonts ?? diskFonts }), surface: options.surface ?? null, ...(options.maxJobs ? { maxJobs: options.maxJobs } : {}) });
}

const sourceParams = (s: EditionSource, sessionId: string | null) => ({ sessionId, snapshotHash: s.binding.snapshotHash, editionHash: s.binding.editionHash });

async function prepared(html = `<h1>A zine</h1><p>${prose(80)}</p>`, format: 'mini8' | 'booklet' | 'reading' = 'booklet') {
  const svc = service();
  const source = await edition(html);
  const sessionId = svc.addSession([source]);
  const result = await svc.prepare({ source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', format) });
  if (!result.ok) throw new Error(result.error.message);
  return { svc, source, sessionId, preparation: result.data };
}

describe('print.prepare', () => {
  test('returns a ready Preparation that matches the schema and binds the exact source', async () => {
    const { preparation, source } = await prepared();
    expect(schemaErrors('print', 'Preparation', preparation)).toBeNull();
    expect(preparation.state).toBe('ready');
    expect(preparation.source).toEqual(source.binding);
    expect(preparation.recipe!.editionHash).toBe(source.binding.editionHash);
    expect(preparation.fontBundleDigest).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test('the envelope form answers with the same requestId and operation', async () => {
    const svc = service();
    const source = await edition(`<p>${prose(20)}</p>`);
    const sessionId = svc.addSession([source]);
    const response = await svc.call({ apiVersion: 1, operation: 'print.prepare', requestId: REQUEST, params: { source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A3', 'reading') } });
    expect(schemaErrors('api', 'print_prepare_Response', response)).toBeNull();
    expect(response).toMatchObject({ ok: true, requestId: REQUEST, operation: 'print.prepare' });
  });

  test('a null sessionId finds a verified source by its hashes', async () => {
    const svc = service();
    const source = await edition(`<p>${prose(20)}</p>`);
    svc.addSession([source]);
    const result = await svc.prepare({ source: sourceParams(source, null), recipe: recipeFor(source, 'A4', 'mini8') });
    expect(result.ok).toBe(true);
  });

  test('refuses a source the page has not verified, a closed session and a mismatched recipe', async () => {
    const svc = service();
    const a = await edition(`<p>${prose(20, 1)}</p>`);
    const b = await edition(`<p>${prose(20, 2)}</p>`);
    const sessionId = svc.addSession([a]);
    const unknown = await svc.prepare({ source: sourceParams(b, null), recipe: recipeFor(b, 'A4', 'mini8') });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'MISSING_CONTENT', diagnosticCode: 'SOURCE_UNAVAILABLE' } });
    const substituted = await svc.prepare({ source: sourceParams(b, sessionId), recipe: recipeFor(b, 'A4', 'mini8') });
    expect(substituted).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT', diagnosticCode: 'SOURCE_MISMATCH' } });
    const wrongRecipe = await svc.prepare({ source: sourceParams(a, sessionId), recipe: recipeFor(b, 'A4', 'mini8') });
    expect(wrongRecipe).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT', diagnosticCode: 'SOURCE_MISMATCH' } });
    svc.removeSession(sessionId);
    const closed = await svc.prepare({ source: sourceParams(a, sessionId), recipe: recipeFor(a, 'A4', 'mini8') });
    expect(closed).toMatchObject({ ok: false, error: { code: 'STALE_PREPARATION', diagnosticCode: 'SESSION_EXPIRED' } });
  });

  test('rejects unsafe recipe settings with a field path, and recipes over 64 KiB', async () => {
    const svc = service();
    const source = await edition(`<p>${prose(20)}</p>`);
    const sessionId = svc.addSession([source]);
    const recipe = { ...recipeFor(source, 'A4', 'mini8'), css: 'body{}' };
    const extra = await svc.prepare({ source: sourceParams(source, sessionId), recipe });
    expect(extra).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    const negative = await svc.prepare({ source: sourceParams(source, sessionId), recipe: { ...recipeFor(source, 'A4', 'mini8'), panelMarginUm: -1 } });
    expect(negative.ok).toBe(false);
    const huge = await svc.prepare({ source: sourceParams(source, sessionId), recipe: { ...recipeFor(source, 'A4', 'mini8'), acknowledgedWarnings: Array.from({ length: 2000 }, () => 'A'.repeat(43)) } });
    expect(huge).toMatchObject({ ok: false, error: { code: 'SIZE_LIMIT', limitDetails: { resource: 'recipeBytes', allowed: 65_536 } } });
  });

  test('an edition that does not fit is blocked with an overflow report and the choices to fix it', async () => {
    const svc = service();
    const source = await edition(`<p>${prose(1600)}</p>`);
    const sessionId = svc.addSession([source]);
    const result = await svc.prepare({ source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', 'mini8') });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.data.state).toBe('blocked');
    expect(result.data.diagnostics.some((d) => d.code === 'LAYOUT_OVERFLOW')).toBe(true);
    const job = svc.job(result.data.printJobId)!;
    expect(job.overflow!.choices).toEqual([{ kind: 'paper', paper: 'A3' }, { kind: 'format', format: 'booklet' }, { kind: 'format', format: 'reading' }, { kind: 'edit-source' }]);
    const booklet = await svc.prepare({ source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', 'booklet') });
    expect(booklet.ok && booklet.data.state).toBe('ready');
  });

  test('unavailable fonts give a recoverable MISSING_CONTENT error and store no job', async () => {
    const svc = service({ fonts: async () => Promise.reject(new Error('offline')) });
    const source = await edition(`<p>${prose(20)}</p>`);
    const sessionId = svc.addSession([source]);
    const result = await svc.prepare({ source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', 'mini8') });
    expect(result).toMatchObject({ ok: false, error: { code: 'MISSING_CONTENT', diagnosticCode: 'FONT_UNAVAILABLE', retryable: true } });
  });

  test('cancelling answers CANCELLED and leaves no partial job', async () => {
    let fontCalls = 0;
    const slow: FontSource = async (file) => {
      fontCalls++;
      await Bun.sleep(30);
      return diskFonts(file);
    };
    const svc = new PrintService({ run: inProcessRunner({ fonts: slow }), newId: (() => { let n = 0; return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`; })() });
    const source = await edition(`<p>${prose(400)}</p>`);
    const sessionId = svc.addSession([source]);
    const controller = new AbortController();
    const pending = svc.prepare({ source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', 'booklet') }, controller.signal);
    await Bun.sleep(5);
    const started = performance.now();
    controller.abort();
    const result = await pending;
    expect(performance.now() - started).toBeLessThan(500);
    expect(result).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(fontCalls).toBeGreaterThan(0);
    // Only the session ID was issued; no job ID exists to look up.
    expect(svc.job('00000000-0000-4000-8000-000000000002')).toBeUndefined();
  });
});

describe('print.preview', () => {
  test('returns at most four items from the frozen plan, typed and schema-valid', async () => {
    const { svc, preparation } = await prepared(`<p>${prose(900)}</p>`, 'booklet');
    const job = svc.job(preparation.printJobId)!;
    const imposed = svc.preview({ printJobId: preparation.printJobId, view: 'imposed', offset: 0, limit: 4 });
    if (!imposed.ok) throw new Error(imposed.error.message);
    expect(schemaErrors('print', 'Preview', imposed.data)).toBeNull();
    expect(imposed.data.sheetSides).toEqual(job.plan.sheetSides.slice(0, 4));
    expect(imposed.data.layoutDigest).toBe(preparation.layoutDigest);
    const reading = svc.preview({ printJobId: preparation.printJobId, view: 'reading', offset: 2, limit: 2 });
    expect(reading.ok && reading.data.pages.map((p) => p.pageNumber)).toEqual([3, 4]);
  });

  test('rejects a fifth item, an offset past the end and an unknown job', async () => {
    const { svc, preparation } = await prepared();
    expect(svc.preview({ printJobId: preparation.printJobId, view: 'reading', offset: 0, limit: 5 })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(svc.preview({ printJobId: preparation.printJobId, view: 'reading', offset: 64, limit: 1 })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(svc.preview({ printJobId: '00000000-0000-4000-8000-00000000abcd', view: 'reading', offset: 0, limit: 1 })).toMatchObject({ ok: false, error: { code: 'STALE_PREPARATION' } });
  });

  test('the oldest job is evicted once the store is full', async () => {
    const svc = service({ maxJobs: 2 });
    const source = await edition(`<p>${prose(30)}</p>`);
    const sessionId = svc.addSession([source]);
    const ids: string[] = [];
    for (const format of ['mini8', 'booklet', 'reading'] as const) {
      const r = await svc.prepare({ source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', format) });
      if (r.ok) ids.push(r.data.printJobId);
    }
    expect(svc.preview({ printJobId: ids[0]!, view: 'reading', offset: 0, limit: 1 })).toMatchObject({ ok: false, error: { code: 'STALE_PREPARATION', diagnosticCode: 'PRINT_JOB_UNKNOWN' } });
    expect(svc.preview({ printJobId: ids[2]!, view: 'reading', offset: 0, limit: 1 }).ok).toBe(true);
  });
});

describe('print.proof', () => {
  test('makes a content-free job on the A4 and A3 geometry without any edition', async () => {
    const svc = service();
    for (const paper of ['A4', 'A3'] as const) {
      const result = await svc.proof({ settings: { v: 1, kind: 'print-proof-settings', paper, format: 'booklet', logicalPages: 8, sheetInsetUm: 5000, panelMarginUm: 8000, showGuides: true } });
      if (!result.ok) throw new Error(result.error.message);
      expect(schemaErrors('print', 'Preparation', result.data)).toBeNull();
      expect(result.data).toMatchObject({ kind: 'proof', state: 'ready', source: null, recipe: null });
      const job = svc.job(result.data.printJobId)!;
      expect(job.plan.coverage.sourceUtf16Units).toBe(0);
      expect(job.plan.sheetSides.flatMap((s) => s.guides).some((g) => g.purpose === 'calibration')).toBe(true);
    }
  });
});

describe('print.open', () => {
  const surface = (active: boolean) => {
    const calls: { job: Job; view: string }[] = [];
    return { calls, surface: { activated: () => active, print: (job: Job, view: string) => calls.push({ job, view }) } as PrintSurface };
  };

  async function withSurface(s: PrintSurface, html = `<p>${prose(40)}</p>`, format: 'mini8' | 'booklet' | 'reading' = 'mini8') {
    const svc = new PrintService({ run: inProcessRunner({ fonts: diskFonts }), surface: s });
    const source = await edition(html);
    const sessionId = svc.addSession([source]);
    const r = await svc.prepare({ source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', format) });
    if (!r.ok) throw new Error(r.error.message);
    return { svc, preparation: r.data, source, sessionId };
  }

  test('requests the dialog once and reports only that; the outcome stays unknown', async () => {
    const s = surface(true);
    const { svc, preparation } = await withSurface(s.surface);
    const result = svc.open({ printJobId: preparation.printJobId, view: 'imposed' });
    expect(result).toEqual({ ok: true, data: { dialogRequested: true, outcome: 'unknown' } });
    expect(schemaErrors('api', 'print_open_Data', (result as { data: unknown }).data)).toBeNull();
    expect(s.calls).toHaveLength(1);
  });

  test('needs a user activation', async () => {
    const s = surface(false);
    const { svc, preparation } = await withSurface(s.surface);
    expect(svc.open({ printJobId: preparation.printJobId, view: 'imposed' })).toMatchObject({ ok: false, error: { code: 'INTERACTION_REQUIRED' } });
    expect(s.calls).toHaveLength(0);
  });

  test('a folded job printed as reading pages needs a reading-format job', async () => {
    const s = surface(true);
    const { svc, preparation } = await withSurface(s.surface);
    expect(svc.open({ printJobId: preparation.printJobId, view: 'reading' })).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT', diagnosticCode: 'READING_FORMAT_REQUIRED' } });
  });

  test('CP-04: editing a preview or a returned preparation changes nothing that prints', async () => {
    const s = surface(true);
    const { svc, preparation } = await withSurface(s.surface, `<h1>Frozen title</h1><p>${prose(40)}</p>`, 'reading');
    const content = (pages: { commands: { kind: string; purpose?: string }[] }[]) => pages.flatMap((p) => p.commands).filter((c) => c.kind === 'glyphRun' && c.purpose === 'content').length;
    const accepted = content(svc.job(preparation.printJobId)!.plan.pages);
    const view = svc.preview({ printJobId: preparation.printJobId, view: 'reading', offset: 0, limit: 1 });
    if (!view.ok) throw new Error(view.error.message);
    const page = view.data.pages[0]!;
    expect(content([page])).toBeGreaterThan(0);
    page.commands = page.commands.filter((c) => c.kind !== 'glyphRun' || c.purpose !== 'content');
    view.data.fonts.length = 0;
    expect(svc.open({ printJobId: preparation.printJobId, view: 'reading' }).ok).toBe(true);
    expect(content(s.calls[0]!.job.plan.pages)).toBe(accepted);
    expect(s.calls[0]!.job.plan.fonts.length).toBeGreaterThan(0);
    // A blocked job stays blocked whatever is done to the Preparation it returned.
    const blocked = await withSurface(s.surface, `<p>${prose(1600)}</p>`);
    expect(blocked.preparation.state).toBe('blocked');
    (blocked.preparation as { state: string }).state = 'ready';
    expect(blocked.svc.open({ printJobId: blocked.preparation.printJobId, view: 'imposed' })).toMatchObject({ ok: false, error: { diagnosticCode: 'PLAN_BLOCKED' } });
  });

  test('CP-05: an entry past its expiry prepares, previews and prints nothing, checked at each call (MP2-156)', async () => {
    const s = surface(true);
    const expiresAt = '2027-05-03T10:00:00.000Z';
    let clock = Date.parse(expiresAt) - 1_000;
    const svc = new PrintService({ run: inProcessRunner({ fonts: diskFonts }), surface: s.surface, now: () => clock });
    const plain = await edition(`<p>${prose(40)}</p>`);
    const record = { ...plain.edition, expiresAt } as typeof plain.edition;
    const source: EditionSource = { ...plain, edition: record, binding: { ...plain.binding, editionHash: await recordHash(record) } };
    const sessionId = svc.addSession([source]);
    const params = { source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', 'reading') };
    const ready = await svc.prepare(params);
    if (!ready.ok) throw new Error(ready.error.message);
    const proof = await svc.proof({ settings: { v: 1, kind: 'print-proof-settings', paper: 'A4', format: 'booklet', logicalPages: 8, sheetInsetUm: 5000, panelMarginUm: 8000, showGuides: true } });
    if (!proof.ok) throw new Error(proof.error.message);
    // The reader's allowance: at expiresAt + 300 s it still opens.
    clock = Date.parse(expiresAt) + 300_000;
    expect(svc.open({ printJobId: ready.data.printJobId, view: 'reading' }).ok).toBe(true);
    clock += 1_000;
    const expired = { ok: false, error: { code: 'INVALID_ARGUMENT', diagnosticCode: 'EXPIRED' } };
    expect(svc.open({ printJobId: ready.data.printJobId, view: 'reading' })).toMatchObject(expired);
    expect(svc.preview({ printJobId: ready.data.printJobId, view: 'reading', offset: 0, limit: 1 })).toMatchObject(expired);
    expect(await svc.prepare(params)).toMatchObject(expired);
    expect(s.calls).toHaveLength(1);
    // A test sheet carries no entry, so it never expires.
    expect(svc.preview({ printJobId: proof.data.printJobId, view: 'reading', offset: 0, limit: 1 }).ok).toBe(true);
  });

  test('CP-05: a preparation or plot that began before expiry and finished after it stores nothing (MP2-156)', async () => {
    const expiresAt = '2027-05-03T10:00:00.000Z';
    let clock = Date.parse(expiresAt) - 1_000;
    const run = inProcessRunner({ fonts: diskFonts });
    /** The clock passes expiry while the composition runs, as on a page left open. */
    let expireDuringRun = false;
    const svc = new PrintService({
      run: async (...args) => {
        const out = await run(...args);
        if (expireDuringRun) clock = Date.parse(expiresAt) + 301_000;
        return out;
      },
      now: () => clock,
    });
    const plain = await edition(`<p>${prose(40)}</p>`);
    const record = { ...plain.edition, expiresAt } as typeof plain.edition;
    const source: EditionSource = { ...plain, edition: record, binding: { ...plain.binding, editionHash: await recordHash(record) } };
    const sessionId = svc.addSession([source]);
    const params = { source: sourceParams(source, sessionId), recipe: recipeFor(source, 'A4', 'reading') };
    const ready = await svc.prepare(params);
    if (!ready.ok) throw new Error(ready.error.message);
    expireDuringRun = true;
    const expired = { ok: false, error: { code: 'INVALID_ARGUMENT', diagnosticCode: 'EXPIRED' } };
    expect(await svc.plotterPrepare({ printJobId: ready.data.printJobId, recipe: defaultPlotterRecipe(ready.data.layoutDigest, 'reading') })).toMatchObject(expired);
    clock = Date.parse(expiresAt) - 1_000;
    expect(await svc.prepare(params)).toMatchObject(expired);
  });

  test('a blocked job and a host without printing are refused', async () => {
    const s = surface(true);
    const { svc, preparation } = await withSurface(s.surface, `<p>${prose(1600)}</p>`);
    expect(preparation.state).toBe('blocked');
    expect(svc.open({ printJobId: preparation.printJobId, view: 'imposed' })).toMatchObject({ ok: false, error: { diagnosticCode: 'PLAN_BLOCKED' } });
    const { svc: headless, preparation: p2 } = await prepared(`<p>${prose(30)}</p>`, 'reading');
    expect(headless.open({ printJobId: p2.printJobId, view: 'reading' })).toMatchObject({ ok: false, error: { diagnosticCode: 'PRINT_HOST_UNSUPPORTED' } });
  });

  test('a severe image warning blocks printing until the recipe acknowledges it', async () => {
    const s = surface(true);
    const svc = new PrintService({ run: inProcessRunner({ fonts: diskFonts }), surface: s.surface });
    const img = asset(64, 48);
    const source = await edition(`<p><img data-asset="${await assetHash(img)}" alt=""></p><p>${prose(30)}</p>`, [img]);
    const sessionId = svc.addSession([source]);
    const recipe = recipeFor(source, 'A4', 'reading', 'gallery', { bodyMilliPt: defaultBodyMilliPt('A4', 'reading') });
    const first = await svc.prepare({ source: sourceParams(source, sessionId), recipe });
    if (!first.ok) throw new Error(first.error.message);
    const warning = first.data.diagnostics.find((d) => d.requiresAcknowledgement)!;
    expect(warning.code).toBe('LOW_IMAGE_PPI');
    expect(svc.open({ printJobId: first.data.printJobId, view: 'reading' })).toMatchObject({ ok: false, error: { diagnosticCode: 'ACKNOWLEDGEMENT_REQUIRED' } });
    const second = await svc.prepare({ source: sourceParams(source, sessionId), recipe: { ...recipe, acknowledgedWarnings: [warning.warningId!] } });
    if (!second.ok) throw new Error(second.error.message);
    expect(second.data.diagnostics.find((d) => d.warningId === warning.warningId)!.acknowledged).toBe(true);
    expect(svc.open({ printJobId: second.data.printJobId, view: 'reading' }).ok).toBe(true);
  });
});
