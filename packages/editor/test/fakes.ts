import type { Scheduler } from '../src/state/autosave';
import type { Draft, DraftContent, DraftId, DraftService, Revision, SaveResult } from '../src/services';

/** A scheduler driven by `advance`, so timing tests never wait on real time. */
export class ManualScheduler implements Scheduler {
  now = 0;
  private tasks: Array<{ at: number; callback: () => void; handle: number }> = [];
  private nextHandle = 1;
  setTimeout(callback: () => void, ms: number): unknown {
    const handle = this.nextHandle++;
    this.tasks.push({ at: this.now + ms, callback, handle });
    return handle;
  }
  clearTimeout(handle: unknown): void {
    this.tasks = this.tasks.filter((task) => task.handle !== handle);
  }
  advance(ms: number): void {
    const until = this.now + ms;
    for (;;) {
      const due = this.tasks.filter((task) => task.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.tasks = this.tasks.filter((task) => task !== due);
      this.now = due.at;
      due.callback();
    }
    this.now = until;
  }
}

export const id = (value: string) => value as DraftId;
export const rev = (value: number) => value as Revision;
export const draft = (markdown: string, revision = 1, title = 'Title'): Draft => ({ id: id('d1'), title, markdown, revision: rev(revision) });

/** An in-memory store whose saves stay pending until the test settles them. */
export class ScriptedDrafts implements DraftService {
  stored: Draft;
  calls: Array<{ content: DraftContent; expected: Revision; settle: (result?: SaveResult) => void }> = [];
  constructor(initial: Draft) {
    this.stored = initial;
  }
  load = async () => this.stored;
  list = async () => [{ id: this.stored.id, title: this.stored.title, excerpt: '' }];
  create = async (content: DraftContent): Promise<Draft> => ({ ...content, id: id('d2'), revision: rev(1) });
  save(_id: DraftId, content: DraftContent, expected: Revision): Promise<SaveResult> {
    return new Promise((resolve) => {
      this.calls.push({
        content,
        expected,
        settle: (result) => {
          if (result) return resolve(result);
          if (expected !== this.stored.revision) return resolve({ kind: 'conflict', current: this.stored });
          this.stored = { ...this.stored, ...content, revision: rev(this.stored.revision + 1) };
          resolve({ kind: 'saved', revision: this.stored.revision });
        },
      });
    });
  }
  /** Settles the oldest pending save and lets its continuation run. */
  async settle(result?: SaveResult): Promise<void> {
    const call = this.calls.shift();
    if (!call) throw new Error('no pending save');
    call.settle(result);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
}
