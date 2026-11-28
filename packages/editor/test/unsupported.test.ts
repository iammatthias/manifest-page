import { describe, expect, test } from 'bun:test';
import { normalizeMarkdown, parseMarkdown } from '../src/markdown/adapter';
import { findUnsupportedSyntax } from '../src/markdown/unsupported';

const slice = (source: string, item: { range: { from: number; to: number } }) => source.slice(item.range.from, item.range.to);

describe('unsupported syntax', () => {
  test('raw HTML block and inline HTML have source ranges', () => {
    const source = 'Intro <span>hi</span>.\n\n<div>\nblock\n</div>\n';
    const found = findUnsupportedSyntax(source);
    expect(found.map((item) => [item.kind, slice(source, item)])).toEqual([
      ['raw-html', '<span>'],
      ['raw-html', '</span>'],
      ['raw-html', '<div>\nblock\n</div>'],
    ]);
    expect(found[0]!.range.start).toEqual({ line: 1, column: 7 });
    expect(found[2]!.range.start).toEqual({ line: 3, column: 1 });
    expect(found[2]!.range.end).toEqual({ line: 5, column: 7 });
  });

  test('tables, task lists, strikethrough, footnotes, math and directives', () => {
    const source = [
      '| a | b |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      '- [ ] todo',
      '- [x] done',
      '',
      'Gone ~~soon~~ now[^1].',
      '',
      '[^1]: The note.',
      '',
      '$$',
      'x^2',
      '$$',
      '',
      ':::note',
      'hi',
      ':::',
    ].join('\n');
    const found = findUnsupportedSyntax(source).map((item) => [item.kind, slice(source, item), item.range.start.line]);
    expect(found).toEqual([
      ['table', '| a | b |\n|---|---|\n| 1 | 2 |', 1],
      ['task-list', '[ ]', 5],
      ['task-list', '[x]', 6],
      ['strikethrough', '~~soon~~', 8],
      ['footnote', '[^1]', 8],
      ['footnote', '[^1]: The note.', 10],
      ['math', '$$\nx^2\n$$', 12],
      ['directive', ':::note\nhi\n:::', 16],
    ]);
  });

  test('syntax inside code is ordinary code', () => {
    const source = 'Use `<b>` and `~~x~~`.\n\n```\n<div>\n| a | b |\n|---|---|\n[^1]: no\n```\n\n    <span>indented</span>\n';
    expect(findUnsupportedSyntax(source)).toEqual([]);
  });

  test('ranges index the original source when it uses CRLF', () => {
    const source = 'One.\r\n\r\nTwo <i>x</i>\r\n';
    const [first] = findUnsupportedSyntax(source);
    expect(slice(source, first!)).toBe('<i>');
    expect(first!.range.start).toEqual({ line: 3, column: 5 });
  });

  test('supported documents have no findings', () => {
    expect(findUnsupportedSyntax('# Title\n\n- a\n- b\n\n> quote\n\n![x](asset:abc)\n')).toEqual([]);
  });

  test('rich conversion keeps every unsupported construct byte for byte', () => {
    const source = '<div>kept</div>\n\n| a | b |\n|---|---|\n\n- [ ] todo\n\n~~gone~~ x[^1]\n\n[^1]: The note.\n';
    const literals: string[] = [];
    parseMarkdown(source).descendants((node) => void (node.type.name === 'literal_block' && literals.push(node.attrs['source'])));
    for (const piece of ['<div>kept</div>', '| a | b |', '- [ ] todo', '~~gone~~ x[^1]', '[^1]: The note.']) {
      expect(literals.some((literal) => literal.includes(piece))).toBe(true);
    }
    // After a rich edit the source of each construct survives serialization.
    expect(normalizeMarkdown(source)).toBe(source);
  });
});
