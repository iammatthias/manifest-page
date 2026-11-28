// A real Write-mode edit: one letter typed at the end of a piece of text, through ProseMirror.
// The same letter typed at the same place in the source says what publishing should make of it.
import { compileMarkdown } from '@manifest/content';
import { EditorState } from 'prosemirror-state';
import { parseWithSpans, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import type { Random } from './generate';

export function outcome(markdown: string, assets: readonly string[]) {
  const compiled = compileMarkdown(markdown, assets);
  if (compiled.ok) return { html: compiled.html };
  return { findings: compiled.diagnostics.map((d) => [d.code, d.code === 'unsupported-syntax' ? d.construct : null]) };
}

export interface Edited {
  /** The source with the letter typed into it, as a writer in Markdown source would. */
  expected: string;
  /** What Write mode saved after the same keystroke. */
  written: string;
  at: number;
}

/**
 * Types a character at the end of a random text leaf whose source is its text character for
 * character (no entity, escape or link destination to keep in step), or null when there is none.
 * The character is of the same kind as the one before it (`q` after a letter or digit, the same
 * space after a space), so delimiters after it open and close as before.
 */
export function editRandomText(source: string, r: Random): Edited | null {
  const { doc, spans } = parseWithSpans(source);
  const candidates = spans.filter((span) => {
    if (!span.exact || span.size === 0) return false;
    const node = doc.nodeAt(span.pos);
    if (typed(source[span.to - 1]!) === null) return false;
    return !!node?.isText && !node.marks.some((mark) => mark.type === schema.marks.link || mark.type === schema.marks.code);
  });
  if (candidates.length === 0) return null;
  const span = r.pick(candidates);
  const state = EditorState.create({ doc });
  const char = typed(source[span.to - 1]!)!;
  const written = serializeMarkdown(state.apply(state.tr.insertText(char, span.pos + span.size)).doc);
  return { expected: `${source.slice(0, span.to)}${char}${source.slice(span.to)}`, written, at: span.to };
}

const typed = (before: string) => (/[\p{L}\p{N}]/u.test(before) ? 'q' : before === ' ' || before === '\t' ? before : null);

/**
 * The source under each finding the writer did not edit, which Write mode must keep byte for
 * byte: dropping or changing one would change what the untouched block means.
 */
export function untouchedFindingText(markdown: string, assets: readonly string[], editedAt: number): string[] {
  const compiled = compileMarkdown(markdown, assets);
  if (compiled.ok) return [];
  return compiled.diagnostics
    .filter((d) => (d.code === 'raw-html' || d.code === 'unsupported-syntax') && (d.range.end.offset < editedAt || d.range.start.offset > editedAt + 1))
    .map((d) => markdown.slice(d.range.start.offset, d.range.end.offset));
}
