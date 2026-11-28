import type { Diagnostic as ContentDiagnostic } from '@manifest/content';
import type { Node } from 'prosemirror-model';

/**
 * Where a top-level block's Markdown starts, as the writer put it: `pos` and `size` in the
 * document, `from` in the source, and the block's own `text`.
 */
export interface WrittenBlock {
  pos: number;
  size: number;
  from: number;
  text: string;
}

/** What the engine knows about one exact source, so no step computes it twice. */
export interface Known {
  /** The compiler's diagnostics, every local image counted as present. */
  diagnostics?: readonly ContentDiagnostic[];
  /** Why Write mode leaves the whole source as written (the budget, or the deadline), or null. */
  refused?: ContentDiagnostic | null;
  /** The document read from it, with leaf spans (a parse) or block offsets (a write). */
  doc?: Node | undefined;
  spans?: readonly import('./parse').SourceSpan[] | undefined;
  blocks?: readonly WrittenBlock[] | undefined;
}

/**
 * A small store of recent sources, newest last. Opening a draft, undo, a mode change and the
 * caret mapping all ask about the same few sources; a parse or compile of up to a megabyte runs
 * once per source instead of once per caller. Entries are keyed by the exact string.
 */
class Memo {
  private entries = new Map<string, Known>();
  constructor(private readonly size: number) {}

  get(source: string): Known | undefined {
    const known = this.entries.get(source);
    if (known) {
      this.entries.delete(source);
      this.entries.set(source, known);
    }
    return known;
  }

  add(source: string, known: Known): Known {
    const merged = { ...this.entries.get(source), ...known };
    this.entries.delete(source);
    this.entries.set(source, merged);
    while (this.entries.size > this.size) this.entries.delete(this.entries.keys().next().value!);
    return merged;
  }
}

/** Sized for the undo steps a writer walks back through, not for the whole history. */
export const known = new Memo(64);
