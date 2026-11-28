import type { Draft, DraftContent, DraftId, DraftService, Revision } from '../services';

export interface Scheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realScheduler: Scheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const QUIET_INTERVAL_MS = 300;

/** What the writer sees. Saved appears only after the service confirms (MP-ARC-009). */
export type SaveState =
  | { status: 'saved'; revision: Revision }
  | { status: 'dirty'; revision: Revision }
  | { status: 'saving'; revision: Revision }
  | { status: 'failed'; revision: Revision; message: string }
  | { status: 'conflict'; revision: Revision; current: Draft };

type Phase =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'failed'; message: string }
  | { kind: 'conflict'; current: Draft };

const sameContent = (a: DraftContent, b: DraftContent) => a.title === b.title && a.markdown === b.markdown;

/**
 * Saves the latest complete draft content after a quiet interval, one save at a time, with
 * compare-and-set on the last confirmed revision. A failure keeps the text in memory; a conflict
 * stops autosave until the writer chooses how to resolve it (MP-ARC-009, MP-ARC-010).
 */
export class Autosave {
  private confirmed: { content: DraftContent; revision: Revision };
  private latest: DraftContent;
  private phase: Phase = { kind: 'idle' };
  private timer: unknown = null;
  private wanted = false;
  private running: Promise<void> | null = null;
  private listeners = new Set<(state: SaveState) => void>();
  private readonly draftId: DraftId;

  constructor(
    draft: Draft,
    private readonly service: DraftService,
    private readonly scheduler: Scheduler = realScheduler,
  ) {
    this.confirmed = { content: { title: draft.title, markdown: draft.markdown }, revision: draft.revision };
    this.latest = this.confirmed.content;
    this.draftId = draft.id;
  }

  get id(): DraftId {
    return this.draftId;
  }

  get state(): SaveState {
    const revision = this.confirmed.revision;
    switch (this.phase.kind) {
      case 'conflict':
        return { status: 'conflict', revision, current: this.phase.current };
      case 'saving':
        return { status: 'saving', revision };
      case 'failed':
        return { status: 'failed', revision, message: this.phase.message };
      case 'idle':
        return sameContent(this.latest, this.confirmed.content) ? { status: 'saved', revision } : { status: 'dirty', revision };
    }
  }

  /** The newest content, saved or not. Always available for copy or export. */
  get content(): DraftContent {
    return this.latest;
  }

  subscribe(listener: (state: SaveState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  update(content: DraftContent): void {
    if (sameContent(content, this.latest)) return;
    this.latest = content;
    if (this.phase.kind !== 'conflict') {
      this.cancelTimer();
      this.timer = this.scheduler.setTimeout(() => {
        this.timer = null;
        void this.requestSave();
      }, QUIET_INTERVAL_MS);
    }
    this.emit();
  }

  /** Saves pending content now and resolves with the outcome for the latest content. */
  flush(): Promise<SaveState> {
    this.cancelTimer();
    return this.requestSave();
  }

  /** Conflict resolution: take the stored version and drop local changes. Returns it for the editor. */
  adoptCurrent(): DraftContent | null {
    if (this.phase.kind !== 'conflict') return null;
    const { current } = this.phase;
    this.confirmed = { content: { title: current.title, markdown: current.markdown }, revision: current.revision };
    this.latest = this.confirmed.content;
    this.phase = { kind: 'idle' };
    this.emit();
    return this.latest;
  }

  /** Conflict resolution: keep local content and save it over the stored version, knowingly. */
  overwriteCurrent(): Promise<SaveState> {
    if (this.phase.kind !== 'conflict') return Promise.resolve(this.state);
    const { current } = this.phase;
    this.confirmed = { content: { title: current.title, markdown: current.markdown }, revision: current.revision };
    this.phase = { kind: 'idle' };
    return this.flush();
  }

  /**
   * The host stored the confirmed content again at a new revision, for example to move the draft to a
   * publication. Later saves name that revision. Refused (false) unless nothing is pending or saving
   * and the stored content is exactly the confirmed content.
   */
  rebase(content: DraftContent, revision: Revision): boolean {
    if (this.phase.kind !== 'idle' || this.timer !== null || this.running) return false;
    if (!sameContent(content, this.confirmed.content) || !sameContent(this.latest, this.confirmed.content)) return false;
    this.confirmed = { content, revision };
    this.emit();
    return true;
  }

  dispose(): void {
    this.cancelTimer();
    this.listeners.clear();
  }

  private requestSave(): Promise<SaveState> {
    if (this.phase.kind === 'conflict') return Promise.resolve(this.state);
    this.wanted = true;
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running.then(() => this.state);
  }

  private async run(): Promise<void> {
    while (this.wanted && this.phase.kind !== 'conflict') {
      this.wanted = false;
      if (sameContent(this.latest, this.confirmed.content)) {
        this.phase = { kind: 'idle' };
        continue;
      }
      const content = this.latest;
      this.phase = { kind: 'saving' };
      this.emit();
      const result = await this.service
        .save(this.draftId, content, this.confirmed.revision)
        .catch((error: unknown) => ({ kind: 'failed' as const, message: error instanceof Error ? error.message : String(error) }));
      if (result.kind === 'saved') {
        this.confirmed = { content, revision: result.revision };
        this.phase = { kind: 'idle' };
      } else if (result.kind === 'conflict') {
        this.cancelTimer();
        this.phase = { kind: 'conflict', current: result.current };
      } else {
        this.phase = { kind: 'failed', message: result.message };
        break;
      }
    }
    this.emit();
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }

  private emit(): void {
    const state = this.state;
    for (const listener of this.listeners) listener(state);
  }
}
