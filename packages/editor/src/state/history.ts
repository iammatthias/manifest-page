export type EditMode = 'write' | 'source';

/**
 * A selection in either editor. Write mode counts ProseMirror positions; source mode counts
 * UTF-16 offsets. `anchor` is where the selection started and `head` where it ends, so
 * `head < anchor` is a backward selection. `node` marks a whole block or image selected in
 * Write mode (a rule, a literal block), which a text range cannot stand for.
 */
export interface EditorSelection {
  mode: EditMode;
  anchor: number;
  head: number;
  node?: true;
}

export interface Snapshot {
  markdown: string;
  selection: EditorSelection;
}

/** Typing merges into one undo step; every other kind of edit is its own step (MP-EDT-005). */
export type EditKind = 'typing' | 'format' | 'paste' | 'structure' | 'replace';

const GROUP_DELAY_MS = 500;
const DEPTH = 300;

/**
 * Session undo history over the whole document, shared by write and source mode. It stores
 * Markdown snapshots, so it survives mode changes that rebuild the rich editor or textarea.
 * A restarted session starts empty.
 */
export class EditHistory {
  private done: Snapshot[] = [];
  private undone: Snapshot[] = [];
  private group: { kind: EditKind; mode: EditMode; at: number } | null = null;

  constructor(private readonly now: () => number) {}

  get canUndo(): boolean {
    return this.done.length > 0;
  }
  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** Records an edit. `before` is the document and selection just before it. */
  record(before: Snapshot, kind: EditKind): void {
    const at = this.now();
    const mode = before.selection.mode;
    const merges =
      kind === 'typing' && this.group?.kind === 'typing' && this.group.mode === mode && at - this.group.at < GROUP_DELAY_MS;
    if (!merges) {
      this.done.push(before);
      if (this.done.length > DEPTH) this.done.shift();
    }
    this.group = { kind, mode, at };
    this.undone = [];
  }

  /** Ends the current typing group, for example after a mode change or a click elsewhere. */
  breakGroup(): void {
    this.group = null;
  }

  /** The snapshot undo would return, without moving. */
  peekUndo(): Snapshot | null {
    return this.done.at(-1) ?? null;
  }

  /** The snapshot redo would return, without moving. */
  peekRedo(): Snapshot | null {
    return this.undone.at(-1) ?? null;
  }

  undo(current: Snapshot): Snapshot | null {
    const previous = this.done.pop();
    if (!previous) return null;
    this.undone.push(current);
    this.group = null;
    return previous;
  }

  redo(current: Snapshot): Snapshot | null {
    const next = this.undone.pop();
    if (!next) return null;
    this.done.push(current);
    this.group = null;
    return next;
  }
}

/** The undo kind of a textarea edit, from its InputEvent inputType. */
export function editKindForInput(inputType: string): EditKind {
  if (inputType.startsWith('insertFromPaste') || inputType === 'insertFromDrop') return 'paste';
  if (inputType === 'deleteByCut' || inputType === 'deleteByDrag') return 'structure';
  return 'typing';
}
