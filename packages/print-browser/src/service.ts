/**
 * The four core print operations (API.md section 12, MP-PRT-020) over verified sources the
 * host registers. Jobs hold one frozen plan each and live in memory only; a job is stored
 * only from a complete result, so a cancelled or failed preparation leaves nothing behind.
 * The store is bounded: the oldest job is dropped first, and asking for it afterwards is a
 * STALE_PREPARATION error.
 */
import { treatmentOf } from '@manifest/protocol';
import {
  outputGate,
  PLOT_POLICY,
  plotSvgFiles,
  type PlotComposition,
  type PlotterPreparation,
  type PlotterPreview,
  type SvgExport,
  type SvgFile,
  previewWindow,
  PRINT_POLICY,
  PrintError,
  requirePhysicalView,
  toPreparation,
  type EditionSource,
  type Hash,
  type OverflowReport,
  type Preparation,
  type Preview,
  type PreviewView,
  type PrintInstructions,
  type PrintPlan,
} from '@manifest/print';
import { encodeBase64Url, sha256, type AssetRecord } from '@manifest/protocol';
import { isExpired } from '@manifest/protocol/v2';
import { apiError, type PrintApiError } from './errors';
import type { Outlines } from './job';
import type { JobRunner } from './runner';

export type Result<T> = { ok: true; data: T } | { ok: false; error: PrintApiError };

export type PrepareParams = { source: { sessionId: string | null; snapshotHash: Hash; editionHash: Hash }; recipe: unknown };
export type PreviewParams = { printJobId: string; view: PreviewView; offset: number; limit: number };
export type ProofParams = { settings: unknown };
export type OpenParams = { printJobId: string; view: PreviewView };
export type OpenData = { dialogRequested: true; outcome: 'unknown' };
export type PlotterPrepareParams = { printJobId: string; recipe: unknown };
export type PlotterPreviewParams = { plotterJobId: string; penIds: number[]; offset: number; limit: number };
export type PlotterExportParams = { plotterJobId: string; mode: 'combined' | 'perColor' };

/** A prepared plot: its wire record and the plot it froze, bound to one print job's layout. */
export type PlotJob = { id: string; printJob: Job; preparation: PlotterPreparation; plot: PlotComposition };

/** The operations this service answers. The plotter ones are the optional GX2 extension (print-export.operations.json). */
export const PRINT_OPERATIONS = ['print.prepare', 'print.preview', 'print.proof', 'print.open'] as const;
export const PLOTTER_OPERATIONS = ['plotter.prepare', 'plotter.preview', 'plotter.exportSvg'] as const;

/** A prepared job: its wire Preparation plus what the page needs to draw and explain it. */
export type Job = {
  id: string;
  preparation: Preparation;
  plan: PrintPlan;
  outlines: Outlines;
  assets: ReadonlyMap<Hash, AssetRecord>;
  instructions: PrintInstructions;
  overflow: OverflowReport | null;
  source: EditionSource | null;
};

/** The browser's native print, as the service needs it. */
export type PrintSurface = {
  /** Whether the page holds a transient user activation, which `print()` needs. */
  activated(): boolean;
  /** Builds the print view of `job` and requests the native dialog, synchronously. */
  print(job: Job, view: PreviewView): void;
};

export type ServiceOptions = {
  run: JobRunner;
  surface?: PrintSurface | null;
  maxJobs?: number;
  newId?: () => string;
  /** The clock expiry is judged by, in epoch milliseconds (MP2-156). Absent: the machine's, read at each call. */
  now?: () => number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH = /^[A-Za-z0-9_-]{43}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const invalid = (message: string, fieldPath: string, diagnosticCode: string | null = null) => apiError('INVALID_ARGUMENT', message, { fieldPath, diagnosticCode });
const fail = <T>(error: PrintApiError): Result<T> => ({ ok: false, error });

/** The plotter Params objects are closed (print-export.schema.json): an extra key is refused by name. */
function closed(params: Record<string, unknown>, keys: readonly string[], operation: string): PrintApiError | null {
  const extra = Object.keys(params).find((k) => !keys.includes(k));
  if (extra !== undefined) return invalid(`${operation} does not take ${JSON.stringify(extra.slice(0, 40))}.`, `/${extra.slice(0, 40)}`, 'UNKNOWN_PARAMETER');
  const missing = keys.find((k) => !(k in params));
  return missing === undefined ? null : invalid(`${operation} needs ${missing}.`, `/${missing}`);
}

const fromThrown = (error: unknown): PrintApiError => (error instanceof PrintError ? error.record : apiError('INTERNAL_ERROR', 'The print operation failed unexpectedly.'));

export class PrintService {
  private readonly sessions = new Map<string, Map<Hash, EditionSource>>();
  private readonly jobs = new Map<string, Job>();
  private readonly plots = new Map<string, PlotJob>();
  private readonly maxJobs: number;
  private readonly newId: () => string;
  private readonly now: () => number;

  constructor(private readonly options: ServiceOptions) {
    this.maxJobs = options.maxJobs ?? 8;
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * MP2-156: no print job, preview or plot for an entry past its expiry, judged now, at each call and
   * again when a preparation returns, with the reader's allowance. A test sheet has no source and never expires.
   */
  private expired(source: EditionSource | null): PrintApiError | null {
    const expiresAt = (source?.edition as { expiresAt?: string | null } | undefined)?.expiresAt;
    return isExpired(expiresAt, this.now()) ? apiError('INVALID_ARGUMENT', 'This entry has expired, so it cannot be printed.', { fieldPath: '/source', diagnosticCode: 'EXPIRED' }) : null;
  }

  /** Registers the print sources of one verified bundle; the returned ID is the API's `sessionId`. */
  addSession(sources: readonly EditionSource[]): string {
    const id = this.newId();
    this.sessions.set(id, new Map(sources.map((s) => [s.binding.editionHash, s])));
    return id;
  }

  removeSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  /** The stored job, for the page's renderer; undefined once evicted. */
  job(printJobId: string): Job | undefined {
    return this.jobs.get(printJobId);
  }

  private resolveSource(params: PrepareParams['source']): EditionSource | PrintApiError {
    const matches = (s: EditionSource) => s.binding.snapshotHash === params.snapshotHash && s.binding.editionHash === params.editionHash;
    if (params.sessionId !== null) {
      const session = this.sessions.get(params.sessionId);
      if (!session) return apiError('STALE_PREPARATION', 'Open the link again.', { fieldPath: '/source/sessionId', diagnosticCode: 'SESSION_EXPIRED', resolution: 'open-edition' });
      const source = session.get(params.editionHash);
      if (!source || !matches(source)) return invalid('The source does not match the verified issue.', '/source/editionHash', 'SOURCE_MISMATCH');
      return source;
    }
    for (const session of this.sessions.values()) {
      for (const source of session.values()) if (matches(source)) return source;
    }
    return apiError('MISSING_CONTENT', 'Open the issue’s link first.', { fieldPath: '/source', diagnosticCode: 'SOURCE_UNAVAILABLE', resolution: 'open-edition' });
  }

  private store(job: Job) {
    this.jobs.set(job.id, job);
    while (this.jobs.size > this.maxJobs) this.jobs.delete(this.jobs.keys().next().value!);
  }

  private lookup(printJobId: unknown): Job | PrintApiError {
    if (typeof printJobId !== 'string' || !UUID.test(printJobId)) return invalid('The print job ID is not valid.', '/printJobId');
    const job = this.jobs.get(printJobId);
    if (!job) return apiError('STALE_PREPARATION', 'This print job is no longer available. Prepare it again.', { fieldPath: '/printJobId', diagnosticCode: 'PRINT_JOB_UNKNOWN', resolution: 'prepare-again' });
    return this.expired(job.source) ?? job;
  }

  async prepare(params: unknown, signal: AbortSignal = new AbortController().signal, onProgress?: (done: number, total: number) => void): Promise<Result<Preparation>> {
    if (!isObject(params) || !isObject(params['source']) || !('recipe' in params)) return fail(invalid('print.prepare needs a source and a recipe.', '/'));
    const { sessionId, snapshotHash, editionHash } = params['source'];
    if (!(sessionId === null || (typeof sessionId === 'string' && UUID.test(sessionId)))) return fail(invalid('The session ID is not valid.', '/source/sessionId'));
    if (typeof snapshotHash !== 'string' || !HASH.test(snapshotHash)) return fail(invalid('The snapshot hash is not valid.', '/source/snapshotHash'));
    if (typeof editionHash !== 'string' || !HASH.test(editionHash)) return fail(invalid('The issue hash is not valid.', '/source/editionHash'));
    const recipeBytes = new TextEncoder().encode(JSON.stringify(params['recipe']) ?? '').length;
    if (recipeBytes > PRINT_POLICY.recipeBytes) {
      return fail(apiError('SIZE_LIMIT', 'The print recipe is larger than 64 KiB.', { fieldPath: '/recipe', limitDetails: { resource: 'recipeBytes', measured: recipeBytes, allowed: PRINT_POLICY.recipeBytes, unit: 'bytes' } }));
    }
    const source = this.resolveSource({ sessionId, snapshotHash, editionHash });
    if ('code' in source) return fail(source);
    const expired = this.expired(source);
    if (expired) return fail(expired);
    const output = await this.options.run({ kind: 'edition', source, recipe: params['recipe'] }, signal, onProgress);
    if (!output.ok) return fail(output.error);
    // Judged again when the composition returns: one that began before expiry and ended after stores nothing.
    const lapsed = this.expired(source);
    if (lapsed) return fail(lapsed);
    if (output.kind !== 'edition') return fail(apiError('INTERNAL_ERROR', 'The print worker returned the wrong kind of job.'));
    const id = this.newId();
    const preparation = toPreparation(output.composition, id, source.binding);
    const assets = new Map<Hash, AssetRecord>();
    for (const [i, hash] of source.edition.assetHashes.entries()) assets.set(hash, source.assets[i]!);
    this.store({ id, preparation, plan: output.composition.plan, outlines: output.outlines, assets, instructions: output.composition.instructions, overflow: output.composition.overflow, source });
    // A copy: the stored Preparation is what open() gates on, so nothing done to the caller's changes it.
    return { ok: true, data: structuredClone(preparation) };
  }

  async proof(params: unknown, signal: AbortSignal = new AbortController().signal): Promise<Result<Preparation>> {
    if (!isObject(params) || !('settings' in params)) return fail(invalid('print.proof needs settings.', '/settings'));
    const output = await this.options.run({ kind: 'proof', settings: params['settings'] }, signal);
    if (!output.ok) return fail(output.error);
    if (output.kind !== 'proof') return fail(apiError('INTERNAL_ERROR', 'The print worker returned the wrong kind of job.'));
    const id = this.newId();
    const preparation = toPreparation(output.composition, id);
    this.store({ id, preparation, plan: output.composition.plan, outlines: output.outlines, assets: new Map(), instructions: output.composition.instructions, overflow: null, source: null });
    return { ok: true, data: structuredClone(preparation) };
  }

  preview(params: unknown): Result<Preview> {
    if (!isObject(params)) return fail(invalid('print.preview needs parameters.', '/'));
    const job = this.lookup(params['printJobId']);
    if ('code' in job) return fail(job);
    const { view, offset, limit } = params;
    if (view !== 'reading' && view !== 'imposed') return fail(invalid('The view is reading or imposed.', '/view'));
    if (typeof offset !== 'number' || typeof limit !== 'number') return fail(invalid('Offset and limit are integers.', '/offset'));
    try {
      return { ok: true, data: previewWindow(job.plan, { printJobId: job.id, layoutDigest: job.preparation.layoutDigest, view, offset, limit }, job.assets) };
    } catch (error) {
      return fail(fromThrown(error));
    }
  }

  /** The stored plot, for the page's preview; undefined once evicted. */
  plotJob(plotterJobId: string): PlotJob | undefined {
    return this.plots.get(plotterJobId);
  }

  /** plotter.prepare: freezes a plot of one prepared print job's accepted layout (MP-PEX-006 to MP-PEX-011). */
  async plotterPrepare(params: unknown, signal: AbortSignal = new AbortController().signal): Promise<Result<PlotterPreparation>> {
    if (!isObject(params)) return fail(invalid('plotter.prepare needs a print job and a recipe.', '/'));
    const shape = closed(params, ['printJobId', 'recipe'], 'plotter.prepare');
    if (shape) return fail(shape);
    const job = this.lookup(params['printJobId']);
    if ('code' in job) return fail(job);
    if (job.preparation.state !== 'ready') return fail(invalid('This print job is blocked. Resolve its errors and prepare again.', '/printJobId', 'PLAN_BLOCKED'));
    const hashes = [...new Set(job.plan.pages.flatMap((p) => p.commands.flatMap((c) => (c.kind === 'raster' ? [c.assetHash] : []))))].sort();
    const images = hashes.flatMap((assetHash) => {
      const a = job.assets.get(assetHash);
      return a ? [{ assetHash, mediaType: a.mediaType, data: a.data, treatment: treatmentOf(a) }] : [];
    });
    const sheetInsetUm = job.preparation.recipe?.sheetInsetUm ?? job.preparation.proofSettings?.sheetInsetUm ?? PRINT_POLICY.defaultSheetInsetUm;
    const output = await this.options.run({ kind: 'plot', plan: job.plan, layoutDigest: job.preparation.layoutDigest, sheetInsetUm, outlines: job.outlines, images, recipe: params['recipe'] }, signal);
    if (!output.ok) return fail(output.error);
    const lapsed = this.expired(job.source);
    if (lapsed) return fail(lapsed);
    if (output.kind !== 'plot') return fail(apiError('INTERNAL_ERROR', 'The print worker returned the wrong kind of job.'));
    const { plot } = output;
    const id = this.newId();
    const preparation: PlotterPreparation = {
      plotterJobId: id,
      printJobId: job.id,
      layoutDigest: plot.layoutDigest,
      view: plot.recipe.view,
      recipeDigest: plot.recipeDigest,
      plotDigest: plot.plotDigest,
      algorithmVersion: plot.algorithmVersion,
      recipe: plot.recipe,
      state: plot.diagnostics.some((d) => d.severity === 'error') ? 'blocked' : 'ready',
      metrics: plot.metrics,
      diagnostics: plot.diagnostics,
    };
    this.plots.set(id, { id, printJob: job, preparation, plot });
    while (this.plots.size > this.maxJobs) this.plots.delete(this.plots.keys().next().value!);
    return { ok: true, data: preparation };
  }

  private plotLookup(plotterJobId: unknown): PlotJob | PrintApiError {
    if (typeof plotterJobId !== 'string' || !UUID.test(plotterJobId)) return invalid('The plotter job ID is not valid.', '/plotterJobId');
    const plot = this.plots.get(plotterJobId);
    if (!plot) return apiError('STALE_PREPARATION', 'This plot is no longer available. Prepare it again.', { fieldPath: '/plotterJobId', diagnosticCode: 'PLOT_JOB_UNKNOWN', resolution: 'prepare-again' });
    return this.expired(plot.printJob.source) ?? plot;
  }

  /** plotter.preview: at most four plot pages, only the chosen pens' marks. */
  plotterPreview(params: unknown): Result<PlotterPreview> {
    if (!isObject(params)) return fail(invalid('plotter.preview needs parameters.', '/'));
    const shape = closed(params, ['plotterJobId', 'penIds', 'offset', 'limit'], 'plotter.preview');
    if (shape) return fail(shape);
    const plotJob = this.plotLookup(params['plotterJobId']);
    if ('code' in plotJob) return fail(plotJob);
    const { penIds, offset, limit } = params;
    const recipe = plotJob.plot.recipe;
    if (!Array.isArray(penIds) || penIds.length < 1 || penIds.length > PLOT_POLICY.pens || new Set(penIds).size !== penIds.length || !penIds.every((id) => recipe.pens.some((p) => p.penId === id))) return fail(invalid('Choose one or more of the recipe’s pens.', '/penIds'));
    const total = plotJob.plot.pages.length;
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > PRINT_POLICY.previewPageLimit) return fail(invalid('A preview holds 1 to 4 pages.', '/limit'));
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset >= total) return fail(invalid('The offset is past the last page.', '/offset'));
    const chosen = new Set(penIds as number[]);
    return {
      ok: true,
      data: {
        plotterJobId: plotJob.id,
        plotDigest: plotJob.plot.plotDigest,
        view: recipe.view,
        offset,
        totalPages: total,
        pens: recipe.pens,
        penOrder: recipe.penOrder,
        paperColor: recipe.paperColor,
        pages: plotJob.plot.pages.slice(offset, offset + limit).map((p) => ({ ...p, marks: p.marks.filter((m) => chosen.has(m.penId)) })),
      },
    };
  }

  /** plotter.exportSvg: the plot's SVG files with their digests. Nothing is saved; the host offers the bytes for download. */
  async plotterExportSvg(params: unknown): Promise<Result<SvgExport>> {
    if (!isObject(params)) return fail(invalid('plotter.exportSvg needs parameters.', '/'));
    const shape = closed(params, ['plotterJobId', 'mode'], 'plotter.exportSvg');
    if (shape) return fail(shape);
    const plotJob = this.plotLookup(params['plotterJobId']);
    if ('code' in plotJob) return fail(plotJob);
    const mode = params['mode'];
    if (mode !== 'combined' && mode !== 'perColor') return fail(invalid('The mode is combined or perColor.', '/mode'));
    const { plan } = plotJob.printJob;
    const title = plotJob.printJob.source?.edition.title ?? 'test sheet';
    let outputs;
    try {
      outputs = plotSvgFiles(plotJob.plot, { title, source: plotJob.printJob.source?.binding ?? null, paper: plan.paper, format: plan.format }, mode);
    } catch (error) {
      return fail(fromThrown(error));
    }
    const encoder = new TextEncoder();
    const files: SvgFile[] = await Promise.all(
      outputs.map(async (o) => {
        const bytes = encoder.encode(o.text);
        return { filename: o.filename, mediaType: 'image/svg+xml' as const, bytes: encodeBase64Url(bytes), byteLength: bytes.length, digest: encodeBase64Url(await sha256(bytes)), pageNumber: o.pageNumber, penId: o.penId };
      }),
    );
    return {
      ok: true,
      data: {
        plotterJobId: plotJob.id,
        plotDigest: plotJob.plot.plotDigest,
        source: plotJob.printJob.source?.binding ?? null,
        layoutDigest: plotJob.plot.layoutDigest,
        view: plotJob.plot.recipe.view,
        recipe: plotJob.plot.recipe,
        mode,
        files,
        totalByteLength: files.reduce((n, f) => n + f.byteLength, 0),
      },
    };
  }

  /** Requests the native print dialog. Success means only that: what the printer did is unknown. */
  open(params: unknown): Result<OpenData> {
    if (!isObject(params)) return fail(invalid('print.open needs parameters.', '/'));
    const job = this.lookup(params['printJobId']);
    if ('code' in job) return fail(job);
    const view = params['view'];
    if (view !== 'reading' && view !== 'imposed') return fail(invalid('The view is reading or imposed.', '/view'));
    const surface = this.options.surface;
    if (!surface) return fail(invalid('This host cannot open a print dialog.', '/view', 'PRINT_HOST_UNSUPPORTED'));
    const gate = outputGate(job.preparation);
    if (!gate.ok && gate.reason === 'blocked') return fail(invalid('This print job is blocked. Resolve its errors and prepare again.', '/printJobId', 'PLAN_BLOCKED'));
    if (!gate.ok) return fail(invalid('Confirm the low-resolution warning first.', '/recipe/acknowledgedWarnings', 'ACKNOWLEDGEMENT_REQUIRED'));
    try {
      requirePhysicalView(job.plan.format, view);
    } catch (error) {
      return fail(fromThrown(error));
    }
    if (!surface.activated()) return fail(apiError('INTERACTION_REQUIRED', 'Printing needs a click or key press on the page.', { diagnosticCode: 'USER_ACTIVATION_REQUIRED' }));
    try {
      surface.print(job, view);
    } catch {
      return fail(apiError('INTERNAL_ERROR', 'The print dialog did not open. Try again.', { diagnosticCode: 'PRINT_HOST_UNSUPPORTED' }));
    }
    return { ok: true, data: { dialogRequested: true, outcome: 'unknown' } };
  }

  /** The versioned request envelope (MP-API-002) for the four print operations and the three plotter ones. */
  async call(request: unknown, signal?: AbortSignal): Promise<unknown> {
    const r = isObject(request) ? request : {};
    const operation = typeof r['operation'] === 'string' ? r['operation'] : '';
    const requestId = typeof r['requestId'] === 'string' ? r['requestId'] : '';
    const envelope = <T>(result: Result<T>) => (result.ok ? { apiVersion: 1, operation, requestId, ok: true, data: result.data } : { apiVersion: 1, operation, requestId, ok: false, error: result.error });
    if (r['apiVersion'] !== 1) return envelope(fail(apiError('UNSUPPORTED_VERSION', 'Only API version 1 is supported.', { fieldPath: '/apiVersion' })));
    if (!UUID.test(requestId)) return envelope(fail(invalid('The request ID is not a UUID.', '/requestId')));
    switch (operation) {
      case 'print.prepare':
        return envelope(await this.prepare(r['params'], signal));
      case 'print.proof':
        return envelope(await this.proof(r['params'], signal));
      case 'print.preview':
        return envelope(this.preview(r['params']));
      case 'print.open':
        return envelope(this.open(r['params']));
      case 'plotter.prepare':
        return envelope(await this.plotterPrepare(r['params'], signal));
      case 'plotter.preview':
        return envelope(this.plotterPreview(r['params']));
      case 'plotter.exportSvg':
        return envelope(await this.plotterExportSvg(r['params']));
      default:
        return envelope(fail(invalid('Unknown print operation.', '/operation')));
    }
  }
}
