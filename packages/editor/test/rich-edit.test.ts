import { describe, expect, test } from 'bun:test';
import { compileMarkdown } from '@manifest/content';
import { EditorState } from 'prosemirror-state';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';

/** One keystroke in Write mode: insert text at the end of the first paragraph, then save. */
function typeAtEnd(markdown: string, text: string): string {
  const state = EditorState.create({ doc: parseMarkdown(markdown) });
  const end = state.doc.firstChild!.nodeSize - 1;
  return serializeMarkdown(state.apply(state.tr.insertText(text, end)).doc);
}

const html = (markdown: string) => {
  const compiled = compileMarkdown(markdown, []);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.html;
};

describe('a rich edit changes only what was typed (the audit’s cases)', () => {
  test('a formatted link stays one link', () => {
    const written = typeAtEnd('[**bold** link](https://example.com)\n\nNext.\n', '!');
    expect(html(written)).toBe('<p><a href="https://example.com"><strong>bold</strong> link</a>!</p><p>Next.</p>');
  });

  test('soft breaks stay line breaks in paragraphs the writer did not touch', () => {
    const written = typeAtEnd('Edited\n\nline one\nline two\n', ' here');
    expect(html(written)).toBe('<p>Edited here</p><p>line one\nline two</p>');
  });

  test('typing next to a soft break keeps it', () => {
    const written = typeAtEnd('line one\nline two\n', '.');
    expect(html(written)).toBe('<p>line one\nline two.</p>');
  });
});
