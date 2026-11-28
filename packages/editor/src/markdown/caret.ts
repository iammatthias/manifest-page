import { shownOffset } from '../source/splice';
import type { EditMode, EditorSelection } from '../state/history';
import { known, type WrittenBlock } from './memo';
import { type SourceSpan, parseWithSpans } from './parse';

/** The source offset for a document position, from the leaf spans of a parse. */
export function sourceOffsetAt(spans: readonly SourceSpan[], pos: number): number {
  // Between two leaves, the one whose source is its text gives the exact offset.
  const exact = spans.find((span) => span.exact && pos >= span.pos && pos <= span.pos + span.size);
  if (exact) return exact.from + (pos - exact.pos);
  let best: { distance: number; offset: number } | null = null;
  for (const span of spans) {
    if (pos >= span.pos && pos <= span.pos + span.size) {
      const inside = pos - span.pos;
      return span.exact ? span.from + inside : inside === 0 ? span.from : span.to;
    }
    const distance = pos < span.pos ? span.pos - pos : pos - (span.pos + span.size);
    if (!best || distance < best.distance) best = { distance, offset: pos < span.pos ? span.from : span.to };
  }
  return best?.offset ?? 0;
}

/** The document position for a source offset. Offsets in syntax go to the nearest text. */
export function docPositionAt(spans: readonly SourceSpan[], offset: number): number {
  const exact = spans.find((span) => span.exact && offset >= span.from && offset <= span.to);
  if (exact) return exact.pos + Math.min(offset - exact.from, exact.size);
  let best: { distance: number; pos: number } | null = null;
  for (const span of spans) {
    if (offset >= span.from && offset <= span.to) {
      if (span.exact) return span.pos + Math.min(offset - span.from, span.size);
      return offset - span.from <= span.to - offset ? span.pos : span.pos + span.size;
    }
    const distance = offset < span.from ? span.from - offset : offset - span.to;
    if (!best || distance < best.distance) best = { distance, pos: offset < span.from ? span.pos : span.pos + span.size };
  }
  return best?.pos ?? 1;
}

/** The offset in `original` of a position in its shown text (the textarea folds CRLF to LF). */
function originalOffset(original: string, shown: number): number {
  let offset = 0;
  for (let count = 0; count < shown && offset < original.length; count++) {
    offset += original[offset] === '\r' && original[offset + 1] === '\n' ? 2 : 1;
  }
  return offset;
}

/**
 * Moves a selection to the other editor over the same Markdown, so switching between Write and
 * Markdown source keeps the caret where the writer left it (MP-EDT-012). Source selections count
 * the textarea's shown offsets; Write selections count document positions.
 */
export function selectionIn(markdown: string, selection: EditorSelection, mode: EditMode): EditorSelection {
  if (selection.mode === mode) return selection;
  // A node selection becomes the range of its source, and comes back as text.
  const located = locate(markdown);
  const map = (at: number) =>
    mode === 'write' ? located.toDoc(originalOffset(markdown, at)) : shownOffset(markdown, located.toSource(at));
  return { mode, anchor: map(selection.anchor), head: map(selection.head) };
}

interface Located {
  toDoc(offset: number): number;
  toSource(pos: number): number;
}

/**
 * Maps between a source and its document. For a large draft written in Write mode, only the
 * top-level block under the position is read again, so a mode change costs one block.
 */
function locate(markdown: string): Located {
  const blocks = known.get(markdown)?.blocks;
  if (!blocks || blocks.length === 0) {
    const { spans } = parseWithSpans(markdown);
    return { toDoc: (offset) => docPositionAt(spans, offset), toSource: (pos) => sourceOffsetAt(spans, pos) };
  }
  const by = <K extends 'pos' | 'from'>(key: K, value: number) => {
    let low = 0;
    let high = blocks.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (blocks[mid]![key] <= value) low = mid;
      else high = mid - 1;
    }
    return blocks[low]!;
  };
  // Each block was written on its own, so it reads back on its own.
  const inner = (block: WrittenBlock) => parseWithSpans(block.text).spans;
  return {
    toDoc: (offset) => {
      const block = by('from', offset);
      return block.pos + Math.min(docPositionAt(inner(block), Math.min(offset - block.from, block.text.length)), block.size);
    },
    toSource: (pos) => {
      const block = by('pos', pos);
      return block.from + Math.min(sourceOffsetAt(inner(block), Math.max(0, pos - block.pos)), block.text.length);
    },
  };
}
