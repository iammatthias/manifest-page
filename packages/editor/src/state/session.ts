import { hasDocument, isPrepared, prepareSource } from '../markdown/analysis';
import { findUnsupportedSyntax } from '../markdown/unsupported';
import type { AnalysisService, Draft, DraftContent, DraftId, DraftService, Revision } from '../services';
import { Autosave, type SaveState, type Scheduler, realScheduler } from './autosave';
import { EditHistory, type EditKind, type EditorSelection, type Snapshot } from './history';
import { type Mode, type ModeState, initialMode, transitionMode, visibleMode } from './mode';

export interface SessionState {
  id: DraftId;
  title: string;
  markdown: string;
  mode: ModeState;
  save: SaveState;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * Bumped whenever the document changes from outside the active editor (undo, redo, a conflict
   * reload). The editor then reloads `markdown` and applies `selection`.
   */
  restore: { version: number; selection: EditorSelection | null };
  /** A source is being read off the page before Write mode, undo or the findings can use it. */
  reading: boolean;
}

export interface SessionOptions {
  scheduler?: Scheduler;
  now?: () => number;
  /**
   * Reads large sources off the page thread. With it, entering Write mode, undo into Write mode
   * and the findings while correcting source wait for the read instead of parsing on the page.
   */
  analysis?: AnalysisService;
}

/** How long source edits pause before the findings are read again. */
const FINDINGS_DELAY_MS = 300;

/**
 * One open draft: its text, mode, undo history and autosave. Plain TypeScript so every
 * transition is testable without a DOM; the Svelte workspace subscribes to it.
 */
export class DraftSession {
  private readonly autosave: Autosave;
  private readonly history: EditHistory;
  private markdown: string;
  private title: string;
  private mode: ModeState;
  private restore: SessionState['restore'] = { version: 0, selection: null };
  /** Source the writer already agreed to convert, so Write mode does not ask again. */
  private acknowledged: string | null = null;
  private listeners = new Set<(state: SessionState) => void>();
  private snapshot: SessionState;
  /** Reads sources off the page thread. Dropped for good once it answers that it cannot start. */
  private analysis: AnalysisService | undefined;
  private readonly scheduler: Scheduler;
  /** The read in progress, for one source, and what to do with it. */
  private reading: { markdown: string; abort: AbortController; then: () => void; follows: boolean } | null = null;
  private findingsTimer: unknown = null;

  /**
   * Opens a draft after reading its source off the page thread, so the constructor's findings
   * and Write mode's first parse are ready. Without `analysis` it is the constructor.
   */
  static async open(draft: Draft, service: DraftService, options: SessionOptions = {}, signal?: AbortSignal): Promise<DraftSession> {
    if (!options.analysis) return new DraftSession(draft, service, options);
    const prepared = await prepareSource(draft.markdown, options.analysis, signal ?? new AbortController().signal);
    if (prepared === 'prepared') return new DraftSession(draft, service, options);
    // A service that cannot start is not kept: the session reads on the page.
    const { analysis: _cannotStart, ...withoutAnalysis } = options;
    return new DraftSession(draft, service, withoutAnalysis);
  }

  constructor(
    draft: Draft,
    service: DraftService,
    options: SessionOptions = {},
  ) {
    this.markdown = draft.markdown;
    this.title = draft.title;
    this.analysis = options.analysis;
    this.scheduler = options.scheduler ?? realScheduler;
    this.autosave = new Autosave(draft, service, this.scheduler);
    this.history = new EditHistory(options.now ?? (() => performance.now()));
    this.mode = initialMode(findUnsupportedSyntax(draft.markdown));
    this.autosave.subscribe(() => this.emit());
    this.snapshot = this.build();
  }

  get state(): SessionState {
    return this.snapshot;
  }

  /** The newest text, saved or not, for copy or export after a failure. */
  get content(): DraftContent {
    return { title: this.title, markdown: this.markdown };
  }

  subscribe(listener: (state: SessionState) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  /** An edit made in the active editor. `before` is the selection just before it. */
  edit(markdown: string, before: EditorSelection, kind: EditKind): void {
    if (markdown === this.markdown) return;
    // Typing during a read for undo or a reload wins: the read would land over the new text.
    if (this.reading && !this.reading.follows) {
      this.reading.abort.abort();
      this.reading = null;
    }
    this.history.record({ markdown: this.markdown, selection: before }, kind);
    this.markdown = markdown;
    if (this.mode.kind === 'confirmingWrite') this.refreshFindings();
    this.autosave.update(this.content);
    this.emit();
  }

  /**
   * Findings follow the source as the writer corrects it; with none left, the question closes.
   * With an analysis service they are read once typing pauses, off the page thread.
   */
  private refreshFindings(): void {
    if (!this.analysis || isPrepared(this.markdown)) {
      if (this.mode.kind !== 'confirmingWrite') return;
      const findings = this.findings();
      this.mode = findings.length ? { ...this.mode, findings } : { kind: 'editing', mode: 'source' };
      return;
    }
    if (this.findingsTimer !== null) this.scheduler.clearTimeout(this.findingsTimer);
    this.findingsTimer = this.scheduler.setTimeout(() => {
      this.findingsTimer = null;
      this.read(this.markdown, () => this.refreshFindings(), true);
    }, FINDINGS_DELAY_MS);
  }

  /**
   * Reads `markdown` off the page, then runs `then` unless another read or an edit replaced this
   * one. A read for the current source that the writer edits meanwhile starts again.
   */
  private read(markdown: string, then: () => void, follows = false): void {
    if (!this.analysis || isPrepared(markdown)) return then();
    this.reading?.abort.abort();
    const abort = new AbortController();
    const current = { markdown, abort, then, follows };
    this.reading = current;
    this.emit();
    prepareSource(markdown, this.analysis, abort.signal).then(
      (prepared) => {
        // A service that cannot start read nothing and never will: without it every read below runs
        // on the page, as in a session built with no service. Asking it again would loop forever.
        if (prepared === 'unavailable') this.analysis = undefined;
        if (this.reading !== current) return;
        this.reading = null;
        if (follows && this.markdown !== markdown) this.read(this.markdown, then, true);
        else then();
        this.emit();
      },
      () => {
        if (this.reading === current) this.reading = null;
        this.emit();
      },
    );
  }

  /**
   * Replaces the whole source as one undo step, for rewrites made outside the editors: keeping
   * a finding as literal, or pointing an image at a local copy. The editors reload from it.
   */
  replaceSource(markdown: string, current: EditorSelection): void {
    if (markdown === this.markdown) return;
    this.afterReading(markdown, () => {
      this.history.record({ markdown: this.markdown, selection: current }, 'replace');
      if (this.mode.kind === 'confirmingWrite') {
        this.markdown = markdown;
        this.refreshFindings();
      }
      this.travel({ markdown, selection: current });
    });
  }

  setTitle(title: string): void {
    if (title === this.title) return;
    this.title = title;
    this.autosave.update(this.content);
    this.emit();
  }

  /** Changes mode. Leaving a mode flushes pending edits (MP-EDT-001). */
  requestMode(mode: Mode): void {
    // Write mode reads the source first; a large one is read off the page, and the mode changes after.
    if (mode === 'write' && this.analysis && !isPrepared(this.markdown) && !(this.mode.kind === 'editing' && this.mode.mode === 'write')) {
      return this.read(this.markdown, () => this.requestMode('write'), true);
    }
    if (mode !== 'write' && this.reading) {
      this.reading.abort.abort();
      this.reading = null;
    }
    const before = visibleMode(this.mode);
    this.mode = transitionMode(this.mode, { type: 'request', mode, findings: () => this.findings() });
    this.afterModeChange(before);
  }

  confirmConversion(): void {
    if (this.mode.kind !== 'confirmingWrite') return;
    this.acknowledged = this.markdown;
    const before = visibleMode(this.mode);
    this.mode = transitionMode(this.mode, { type: 'confirmConversion' });
    this.afterModeChange(before);
  }

  cancelConversion(): void {
    const before = visibleMode(this.mode);
    this.mode = transitionMode(this.mode, { type: 'cancelConversion' });
    this.afterModeChange(before);
  }

  undo(current: EditorSelection): void {
    const target = this.history.peekUndo();
    if (target) this.afterReading(target.markdown, () => this.travel(this.history.undo({ markdown: this.markdown, selection: current })));
  }

  redo(current: EditorSelection): void {
    const target = this.history.peekRedo();
    if (target) this.afterReading(target.markdown, () => this.travel(this.history.redo({ markdown: this.markdown, selection: current })));
  }

  /**
   * Runs `then` now, or, when Write mode would have to parse a large `markdown` on the page,
   * after reading it off the page. An edit in the meantime cancels it.
   */
  private afterReading(markdown: string, then: () => void): void {
    if (this.analysis && visibleMode(this.mode) === 'write' && !hasDocument(markdown)) this.read(markdown, then);
    else then();
  }

  /** Ends the current typing group, so the next keystroke starts a new undo step. */
  breakUndoGroup(): void {
    this.history.breakGroup();
  }

  flush(): Promise<SaveState> {
    return this.autosave.flush();
  }

  /** Conflict: load the stored version. The writer's text stays one undo step away. */
  adoptStoredVersion(current: EditorSelection): void {
    const before: Snapshot = { markdown: this.markdown, selection: current };
    const adopted = this.autosave.adoptCurrent();
    if (!adopted) return;
    if (adopted.markdown !== this.markdown) this.history.record(before, 'replace');
    this.title = adopted.title;
    this.travel({ markdown: adopted.markdown, selection: { mode: current.mode, anchor: 0, head: 0 } }, false);
  }

  /** Conflict: save this tab's text over the stored version, knowingly. */
  /** The host stored this draft's saved content at a new revision (see Autosave.rebase). */
  rebase(content: DraftContent, revision: Revision): boolean {
    return this.autosave.rebase(content, revision);
  }

  keepMine(): Promise<SaveState> {
    return this.autosave.overwriteCurrent();
  }

  dispose(): void {
    this.reading?.abort.abort();
    if (this.findingsTimer !== null) this.scheduler.clearTimeout(this.findingsTimer);
    this.autosave.dispose();
    this.listeners.clear();
  }

  private findings() {
    return this.markdown === this.acknowledged ? [] : findUnsupportedSyntax(this.markdown);
  }

  private afterModeChange(before: Mode): void {
    if (visibleMode(this.mode) !== before) {
      this.history.breakGroup();
      void this.autosave.flush();
    }
    this.emit();
  }

  private travel(target: Snapshot | null, save = true): void {
    if (!target) return;
    this.markdown = target.markdown;
    this.restore = { version: this.restore.version + 1, selection: target.selection };
    if (save) this.autosave.update(this.content);
    this.emit();
  }

  private build(): SessionState {
    return {
      id: this.autosave.id,
      title: this.title,
      markdown: this.markdown,
      mode: this.mode,
      save: this.autosave.state,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      restore: this.restore,
      reading: this.reading !== null,
    };
  }

  private emit(): void {
    this.snapshot = this.build();
    for (const listener of this.listeners) listener(this.snapshot);
  }
}
