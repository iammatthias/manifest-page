/**
 * The print page: the publication's name and the edition's title, the sheet as large as the
 * screen allows, and one action. Print sits top right with Export beside it; Options and Steps
 * float at the bottom. Every settings change asks print.prepare for a new plan; the stage, the
 * print view and a plot only ever show a complete, frozen job, and while a new plan is pending
 * the old one is marked out of date and Print is off. Nothing here claims paper was printed or
 * plotted: after Print the page simply returns to ready.
 */
import { createMark, menu, seedFromIdentity } from '@manifest/brand';
import {
  defaultBodyMilliPt,
  defaultPlotterRecipe,
  defaultRecipe,
  outputGate,
  PRINT_POLICY,
  shortFingerprint,
  type EditionSource,
  type Hash,
  type ImagePlacement,
  type PlotterRecipe,
  type PrintRecipe,
  type ProofSettings,
} from '@manifest/print';
import { buildPrintView, readRecipeFile, recipeFileName, recipeFileText, RECIPE_MEDIA_TYPE, storedZip, type Job, type PlotJob, type PrintApiError, type PrintService } from '@manifest/print-browser';
import { decodeBase64Url } from '@manifest/protocol';
import { choiceLabel, diagnosticLine, doesNotFit, errorLine, plotSummary, progressLine, summary, WRONG_PAPER } from './copy';
import { h, icon, notice } from './dom';
import { createOptions, PALETTES, PAPER, PAPER_COLORS, type PlotSettings, type Settings } from './options';
import { createStage, type ImageUrls, type View } from './stage';
import { createSteps } from './steps';

export type PageContext = {
  root: HTMLElement;
  output: HTMLElement;
  service: PrintService;
  sessionId: string;
  source: EditionSource;
  images: ImageUrls;
  readerLink: string;
  /** The entry expired (MP2-156): the page gives way to the expired line. Called when the service refuses EXPIRED. */
  expired: () => void;
};

type Mode = 'edition' | 'proof';
type PlotState = { key: string; job: PlotJob } | { key: string; error: PrintApiError } | null;

export function startPrintPage(ctx: PageContext) {
  const { root, service, source } = ctx;
  const s: Settings = { format: 'mini8', style: 'literary', bodyMilliPt: null, showGuides: true, showPageNumbers: true, includeColophon: true, sheetInsetUm: PRINT_POLICY.defaultSheetInsetUm, panelMarginUm: null, overlays: false };
  const p: PlotSettings = { palette: 'black', widthUm: 300, letters: 'outline', paper: 'white', registration: false, perPen: false, algorithm: 'floyd-steinberg-serpentine', mark: 'hatch' };
  let placements: ImagePlacement[] = [];
  /** Pages on the booklet test sheet; null follows the edition's own booklet. */
  let proofPages: number | null = null;
  let acknowledged: Hash[] = [];
  let mode: Mode = 'edition';
  let pending: AbortController | null = null;
  let plotPending: AbortController | null = null;
  let plotState: PlotState = null;
  /** False from the moment settings change until a new plan is shown: an old plan is never printed for new settings. */
  let fresh = false;
  const jobs: Record<Mode, Job | null> = { edition: null, proof: null };

  const recipe = (): PrintRecipe => ({
    ...defaultRecipe(source.binding, { paper: PAPER, format: s.format, style: s.style }, s.bodyMilliPt ?? defaultBodyMilliPt(PAPER, s.format)),
    showGuides: s.showGuides,
    showPageNumbers: s.showPageNumbers,
    includeColophon: s.includeColophon,
    sheetInsetUm: s.sheetInsetUm,
    panelMarginUm: s.panelMarginUm ?? PRINT_POLICY.defaultPanelMarginUm[s.format],
    imagePlacements: placements,
    acknowledgedWarnings: acknowledged,
  });
  const proofSettings = (): ProofSettings => ({
    v: 1,
    kind: 'print-proof-settings',
    paper: PAPER,
    format: s.format,
    logicalPages: s.format === 'mini8' ? 8 : s.format === 'booklet' ? (proofPages ?? (jobs.edition?.plan.format === 'booklet' ? jobs.edition.plan.pages.length : 8)) : 2,
    sheetInsetUm: s.sheetInsetUm,
    panelMarginUm: s.panelMarginUm ?? PRINT_POLICY.defaultPanelMarginUm[s.format],
    showGuides: true,
  });
  const plotRecipe = (job: Job): PlotterRecipe => {
    const pens = PALETTES[p.palette].pens.map((pen, i) => ({ penId: i + 1, label: pen.label, color: pen.color, widthUm: p.widthUm }));
    return defaultPlotterRecipe(job.preparation.layoutDigest, job.plan.format === 'reading' ? 'reading' : 'imposed', {
      pens,
      paperColor: PAPER_COLORS[p.paper],
      cellPitchUm: Math.max(600, p.widthUm),
      simplifyToleranceUm: Math.min(50, p.widthUm - 1),
      textTreatment: { mode: 'outlines', fontDigest: null, fill: p.letters === 'filled' ? 'hatch' : 'none' },
      registrationMarks: p.registration,
      algorithm: p.algorithm,
      mark: p.mark,
    });
  };

  // ---- Elements ----
  const status = h('p', { class: 'mp-visually-hidden', role: 'status', 'data-part': 'status' });
  const say = (text: string) => (status.textContent = text);
  /** The status for sighted people too: it replaces the summary line for a few seconds. */
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let queuedFlash: string | null = null;
  function flash(text: string) {
    if (pending) {
      queuedFlash = text;
      return;
    }
    clearTimeout(flashTimer);
    summaryLine.textContent = text;
    flashTimer = setTimeout(updateSummary, 4000);
  }

  const stage = createStage(service, ctx.images, (view) => {
    if (view === 'plot') void preparePlot(false);
    updateSummary();
  });

  // Back, Export and Print sit in the shared site header, which the page's markup holds (print.astro).
  const back = h('a', { class: 'mp-corner-control', href: ctx.readerLink, 'data-part': 'back' }, icon('back'), 'Back');
  const exportButton = h('button', { type: 'button', class: 'mp-corner-control', 'data-part': 'export' }, 'Export', icon('caret'));
  const printButton = h('button', { type: 'button', class: 'mp-corner-control mp-corner-primary', 'data-part': 'print', disabled: true }, 'Print');
  const shellHeader = document.querySelector<HTMLElement>('[data-print-header]');
  const shellStart = shellHeader?.querySelector<HTMLElement>('[data-shell-start]');
  const shellEnd = shellHeader?.querySelector<HTMLElement>('[data-shell-end]');
  shellStart?.insertBefore(back, shellStart.firstChild);
  shellEnd?.appendChild(exportButton);
  shellEnd?.appendChild(printButton);
  shellHeader?.setAttribute('data-back', '');
  const plotItem = h('button', { type: 'button', class: 'mp-menu-item', role: 'menuitem', 'data-part': 'export-plot' }, 'Plotter SVG');
  const recipeItem = h('button', { type: 'button', class: 'mp-menu-item', role: 'menuitem', 'data-part': 'export-recipe' }, 'Settings file');
  const exportMenu = h('div', { class: 'mp-menu', id: 'pp-export-menu', popover: 'auto', role: 'menu', 'aria-label': 'Export' }, plotItem, recipeItem);

  const markHolder = h('span', { class: 'pp-mark', 'aria-hidden': 'true' });
  try {
    markHolder.appendChild(createMark(document, seedFromIdentity(decodeBase64Url(source.edition.publicationId)), 24));
  } catch {
    // The mark is decoration; an identity that does not decode leaves it out.
  }
  const testChip = h('p', { class: 'pp-test', hidden: true, 'data-part': 'test-sheet' }, h('span', { class: 'mp-chip' }, 'Test sheet'), h('button', { type: 'button', class: 'mp-button mp-button-text', 'data-part': 'leave-test' }, 'Back to the issue'));
  const head = h(
    'header',
    { class: 'pp-head' },
    source.alone ? null : h('p', { class: 'pp-pub' }, markHolder, source.publication.title),
    h('h1', { class: 'pp-title' }, source.edition.title),
    h('p', { class: 'pp-verdict', 'data-part': 'verdict' }, icon('check'), h('span', {}, 'Signature valid'), h('span', { 'aria-hidden': 'true' }, '·'), h('span', { class: 'pp-fingerprint' }, shortFingerprint(source.edition.publisherId))),
    testChip,
  );
  const alerts = h('div', { class: 'pp-alerts', 'data-part': 'problems' });
  const summaryLine = h('p', { class: 'pp-summary', 'data-part': 'summary' });

  const optionsButton = h('button', { type: 'button', class: 'mp-pill-button', 'data-part': 'options-button' }, icon('settings'), 'Options');
  const stepsButton = h('button', { type: 'button', class: 'mp-pill-button', 'data-part': 'steps-button' }, icon('fold'), 'Steps');
  const dock = h('div', { class: 'mp-pill-dock' }, h('div', { class: 'mp-pill', role: 'group', 'aria-label': 'Print tools' }, optionsButton, stepsButton));

  const options = createOptions({
    change,
    changePlot(patch) {
      Object.assign(p, patch);
      syncControls();
      if (stage.view() === 'plot') void preparePlot(false);
    },
    openRecipe,
    crop: {
      change: (placement) => change({}, [...placements.filter((x) => x.occurrenceId !== placement.occurrenceId), placement].sort((a, b) => a.occurrenceId - b.occurrenceId)),
      reset: (id) => change({}, placements.filter((x) => x.occurrenceId !== id)),
    },
    images: ctx.images,
  });
  options.textSlot.appendChild(stage.text);
  const steps = createSteps((pages) => {
    if (pages !== null && pages !== proofPages) {
      proofPages = pages;
      jobs.proof = null;
    }
    setMode('proof');
  });

  root.replaceChildren(
    h('main', { class: 'pp-main' }, head, alerts, stage.element, stage.bar, summaryLine),
    dock,
    status,
    exportMenu,
    options.dialog,
    steps.dialog,
  );
  menu(exportMenu, exportButton, { side: 'below', align: 'end' });

  // ---- Behaviour ----
  const current = () => jobs[mode];

  function syncControls() {
    options.sync(s, p, mode === 'edition' ? jobs.edition : null);
    testChip.hidden = mode !== 'proof';
    const plottable = (current()?.plan.format ?? s.format) !== 'booklet';
    stage.allowPlot(plottable);
    plotItem.setAttribute('aria-disabled', String(!plottable));
    plotItem.replaceChildren('Plotter SVG', ...(plottable ? [] : [h('span', { class: 'mp-menu-hint' }, 'Not for booklets')]));
  }

  function change(patch: Partial<Settings>, nextPlacements?: ImagePlacement[], nextAcknowledged?: Hash[]) {
    const layoutChanged = Object.keys(patch).some((k) => k !== 'overlays') || nextPlacements !== undefined || nextAcknowledged !== undefined;
    Object.assign(s, patch);
    if ('format' in patch) s.bodyMilliPt = patch.bodyMilliPt ?? null;
    if (nextPlacements) placements = nextPlacements;
    if (nextAcknowledged) acknowledged = nextAcknowledged;
    if ('overlays' in patch) stage.overlays(s.overlays);
    syncControls();
    if (!layoutChanged) return;
    // A job laid out for the old settings is never shown again, in either mode.
    jobs[mode === 'edition' ? 'proof' : 'edition'] = null;
    void prepare();
  }

  function setMode(next: Mode) {
    // A layout still running for the other mode would leave Print off; stop it.
    pending?.abort();
    pending = null;
    mode = next;
    plotState = null;
    stage.showPlot(null);
    syncControls();
    if (jobs[mode]) show();
    else void prepare();
  }

  /** The print view only ever holds a printable, current job; anything else empties it. */
  function clearOutput() {
    ctx.output.replaceChildren();
    delete ctx.output.dataset['printJob'];
    delete ctx.output.dataset['printView'];
  }

  async function prepare() {
    pending?.abort();
    plotPending?.abort();
    const controller = new AbortController();
    pending = controller;
    const forMode = mode;
    fresh = false;
    clearTimeout(flashTimer);
    clearOutput();
    plotState = null;
    stage.showPlot(null);
    root.dataset['state'] = 'preparing';
    stage.stale(true);
    alerts.replaceChildren();
    summaryLine.textContent = progressLine(0, 0);
    say(progressLine(0, 0));
    const cancel = h('button', { type: 'button', class: 'mp-button mp-button-text', 'data-part': 'cancel' }, 'Cancel');
    cancel.addEventListener('click', () => controller.abort());
    summaryLine.appendChild(document.createTextNode(' '));
    summaryLine.appendChild(cancel);
    updatePrint();
    const onProgress = (done: number, total: number) => {
      if (pending !== controller) return;
      summaryLine.firstChild!.textContent = progressLine(done, total);
    };
    const result =
      forMode === 'proof'
        ? await service.proof({ settings: proofSettings() }, controller.signal)
        : await service.prepare({ source: { sessionId: ctx.sessionId, snapshotHash: source.binding.snapshotHash, editionHash: source.binding.editionHash }, recipe: recipe() }, controller.signal, onProgress);
    if (pending !== controller) return;
    pending = null;
    if (!result.ok) return failed(result.error);
    jobs[forMode] = service.job(result.data.printJobId) ?? null;
    if (mode === forMode) show();
  }

  /** True when `error` is the entry's expiry, which ends the page; anything else is the caller's to show. */
  const lapsed = (error: PrintApiError) => (error.diagnosticCode === 'EXPIRED' ? (ctx.expired(), true) : false);

  function failed(error: PrintApiError) {
    if (lapsed(error)) return;
    clearOutput();
    stage.stale(true);
    const wasCancelled = error.code === 'CANCELLED';
    root.dataset['state'] = wasCancelled ? 'cancelled' : 'failed';
    const retry = h('button', { type: 'button', class: 'mp-button mp-button-text', 'data-part': 'prepare' }, 'Try again');
    retry.addEventListener('click', () => void prepare());
    alerts.replaceChildren(notice(wasCancelled ? null : 'error', wasCancelled ? null : 'warning', wasCancelled ? 'Cancelled. Settings kept.' : errorLine(error), retry));
    say(wasCancelled ? 'Cancelled. Settings kept.' : errorLine(error));
    updateSummary();
    updatePrint();
  }

  function show() {
    const job = current();
    if (!job) return;
    stage.stale(false);
    fresh = true;
    root.dataset['state'] = job.preparation.state;
    stage.show(job);
    if (stage.view() === 'plot') {
      // A booklet cannot be plotted: show the sheet instead of waiting on a plot that never comes.
      if (job.plan.format === 'booklet') stage.setView('sheet');
      else void preparePlot(false);
    }
    renderAlerts(job);
    syncControls();
    updateSummary();
    if (queuedFlash) {
      const text = queuedFlash;
      queuedFlash = null;
      flash(text);
    }
    say(job.preparation.state === 'ready' ? (mode === 'proof' ? 'Test sheet ready.' : 'Pages ready.') : (alerts.textContent ?? ''));
    if (outputGate(job.preparation).ok) buildPrintView(ctx.output, job, viewFor(job), (hash) => ctx.images(job, hash));
    else clearOutput();
    updatePrint();
  }

  function updateSummary() {
    const job = current();
    if (pending) return;
    if (!job) {
      summaryLine.textContent = '';
      return;
    }
    if (stage.view() === 'plot' && plotState && 'job' in plotState) {
      const m = plotState.job.preparation.metrics;
      summaryLine.textContent = plotSummary(m.pens, m.marks, m.estimatedDurationMilliseconds);
      return;
    }
    summaryLine.textContent = summary(job.plan.paper, job.plan.format, job.plan.pages.length, job.instructions);
  }

  function renderAlerts(job: Job) {
    const items: HTMLElement[] = [];
    const overflow = job.overflow;
    if (overflow) {
      const buttons = overflow.choices.flatMap((choice) => {
        const label = choiceLabel(choice);
        if (!label || choice.kind !== 'format') return [];
        const b = h('button', { type: 'button', class: 'mp-button', 'data-choice': choice.format }, label);
        b.addEventListener('click', () => change({ format: choice.format, panelMarginUm: null }));
        return [b];
      });
      items.push(h('div', { class: 'pp-alert', 'data-part': 'overflow' }, notice('error', 'warning', doesNotFit(job.plan.paper, job.plan.format, overflow.deficitPages)), h('div', { class: 'pp-choices-row' }, ...buttons)));
    }
    for (const d of job.preparation.diagnostics) {
      if (d.code === 'LAYOUT_OVERFLOW' || d.severity === 'info') continue;
      if (d.requiresAcknowledgement && d.warningId) {
        const id = d.warningId;
        const ack = h('button', { type: 'button', class: 'mp-button mp-button-text', 'aria-pressed': String(d.acknowledged), 'data-part': 'acknowledge' }, d.acknowledged ? 'Undo' : 'Print anyway');
        ack.addEventListener('click', () => {
          flash(d.acknowledged ? 'Print is off.' : 'Print is on.');
          change({}, undefined, d.acknowledged ? acknowledged.filter((w) => w !== id) : [...acknowledged, id]);
        });
        items.push(notice('error', 'warning', diagnosticLine(d, job.preparation.metrics.imageMetrics), ack));
      } else {
        items.push(notice(d.severity === 'error' ? 'error' : null, 'warning', diagnosticLine(d, job.preparation.metrics.imageMetrics)));
      }
    }
    alerts.replaceChildren(...items);
  }

  const viewFor = (job: Job) => (job.plan.format === 'reading' ? 'reading' : 'imposed');

  function updatePrint() {
    const job = current();
    const ok = !!job && pending === null && fresh && outputGate(job.preparation).ok;
    printButton.disabled = !ok;
  }

  // ---- Plot ----
  const plotKey = (job: Job) => JSON.stringify([job.id, p]);

  /** Prepares the plot of the current job unless the same one is ready; resolves to it, or null. */
  async function preparePlot(forExport: boolean): Promise<PlotJob | null> {
    const job = current();
    if (!job || pending || !fresh || job.preparation.state !== 'ready' || job.plan.format === 'booklet') return null;
    const key = plotKey(job);
    if (plotState?.key === key) {
      if ('job' in plotState) return plotState.job;
      if (!forExport) return null;
    }
    plotPending?.abort();
    const controller = new AbortController();
    plotPending = controller;
    stage.showPlot(null);
    summaryLine.textContent = 'Preparing the plot';
    say('Preparing the plot');
    const result = await service.plotterPrepare({ printJobId: job.id, recipe: plotRecipe(job) }, controller.signal);
    if (plotPending !== controller) return null;
    plotPending = null;
    if (!result.ok) {
      if (lapsed(result.error)) return null;
      plotState = { key, error: result.error };
      stage.plotUnavailable();
      alerts.replaceChildren(notice('error', 'warning', errorLine(result.error)));
      say(errorLine(result.error));
      updateSummary();
      return null;
    }
    const plotJob = service.plotJob(result.data.plotterJobId)!;
    plotState = { key, job: plotJob };
    stage.showPlot(plotJob);
    alerts.replaceChildren(...plotJob.preparation.diagnostics.filter((d) => d.severity === 'warning' || d.code === 'PEN_UNUSED').map((d) => notice(null, d.severity === 'warning' ? 'warning' : null, d.message)));
    updateSummary();
    say('Plot ready.');
    return plotJob;
  }

  async function exportPlot() {
    const job = current();
    if (!job || job.plan.format === 'booklet') return;
    if (stage.view() !== 'plot') stage.setView('plot');
    const plotJob = await preparePlot(true);
    if (!plotJob) return;
    const out = await service.plotterExportSvg({ plotterJobId: plotJob.id, mode: p.perPen ? 'perColor' : 'combined' });
    if (!out.ok) {
      if (!lapsed(out.error)) alerts.replaceChildren(notice('error', 'warning', errorLine(out.error)));
      return;
    }
    const files = out.data.files.map((f) => ({ name: f.filename, bytes: decodeBase64Url(f.bytes) }));
    const single = files.length === 1 ? files[0]! : null;
    const name = single ? single.name : files[0]!.name.replace(/(-sheet-\d+)?(-pen-.*)?\.svg$/, '-plot.zip');
    download(name, single ? single.bytes : storedZip(files), single ? 'image/svg+xml' : 'application/zip');
    say(`Saved ${name}.`);
    flash(`Saved ${name}.`);
  }

  function download(name: string, bytes: Uint8Array | string, type: string) {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    const a = h('a', { href: url, download: name, hidden: true, 'data-part': 'download' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /** Resolves with the refusal's line, shown next to the button too, or null when the file was applied. */
  async function openRecipe(file: File): Promise<string | null> {
    const read = readRecipeFile(await file.text(), source.binding);
    if (!read.ok) {
      alerts.replaceChildren(notice('error', 'warning', errorLine(read.error)));
      return errorLine(read.error);
    }
    const r = read.recipe;
    if (r.paper !== PAPER) {
      alerts.replaceChildren(notice('error', 'warning', WRONG_PAPER));
      say(WRONG_PAPER);
      return WRONG_PAPER;
    }
    mode = 'edition';
    change(
      { format: r.format, style: r.style, bodyMilliPt: r.bodyMilliPt, showGuides: r.showGuides, showPageNumbers: r.showPageNumbers, includeColophon: r.includeColophon, sheetInsetUm: r.sheetInsetUm, panelMarginUm: r.panelMarginUm },
      r.imagePlacements,
      r.acknowledgedWarnings,
    );
    flash('Settings file loaded.');
    return null;
  }

  printButton.addEventListener('click', () => {
    const job = current();
    if (!job) return;
    const result = service.open({ printJobId: job.id, view: viewFor(job) });
    if (!result.ok && lapsed(result.error)) return;
    say(result.ok ? 'The print dialog opened.' : errorLine(result.error));
    if (result.ok) flash('The print dialog opened.');
    else alerts.replaceChildren(notice('error', 'warning', errorLine(result.error)));
  });
  plotItem.addEventListener('click', () => {
    if (plotItem.getAttribute('aria-disabled') !== 'true') void exportPlot();
  });
  recipeItem.addEventListener('click', () => {
    const r = jobs.edition?.preparation.recipe ?? recipe();
    download(recipeFileName(r, source.edition.title), recipeFileText(r), RECIPE_MEDIA_TYPE);
    say('Settings file saved.');
    flash('Settings file saved.');
  });
  optionsButton.addEventListener('click', () => options.toggle(optionsButton));
  stepsButton.addEventListener('click', () => {
    const job = current();
    if (job) void steps.open(job.instructions, stepsButton, job.plan.format === 'booklet' ? (proofPages ?? job.plan.pages.length) : null);
  });
  testChip.querySelector('button')!.addEventListener('click', () => setMode('edition'));

  /**
   * Ends the page for good (an entry that expired while open, MP2-156): work in flight is dropped,
   * the print view emptied and the header's controls removed, so nothing it built prints again.
   */
  function stop() {
    pending?.abort();
    pending = null;
    plotPending?.abort();
    plotPending = null;
    jobs.edition = jobs.proof = null;
    plotState = null;
    clearOutput();
    for (const control of [back, exportButton, printButton, exportMenu]) control.remove();
    shellHeader?.removeAttribute('data-back');
  }

  syncControls();
  stage.clear('');
  void prepare();
  return { view: (v: View) => stage.setView(v), stop };
}
