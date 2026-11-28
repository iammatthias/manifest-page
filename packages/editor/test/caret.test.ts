import { describe, expect, test } from 'bun:test';
import { parseMarkdown } from '../src/markdown/adapter';
import { selectionIn } from '../src/markdown/caret';

/** The text right after a Write position, read from the document. */
const docTextAt = (markdown: string, pos: number) => parseMarkdown(markdown).textBetween(pos, Math.min(pos + 5, parseMarkdown(markdown).content.size - 1), '|');
const caret = (mode: 'write' | 'source', at: number) => ({ mode, anchor: at, head: at });

describe('the caret maps between Write and Markdown source', () => {
  const cases: Array<[string, string, string]> = [
    ['plain paragraph', 'Hello world.\n', 'world'],
    ['inside bold', 'An **honest calendar** here.\n', 'calen'],
    ['second paragraph', 'One.\n\nTwo words.\n', 'words'],
    ['list item', '- first\n- second item\n', 'item'],
    ['quote continuation', '> line one\n> line two\n', 'two'],
    ['heading', '## A heading\n\nBody.\n', 'heading'],
    ['code block', '```js\nlet a = 1;\n```\n', 'a = 1'],
    ['after a soft break', 'top line\nnext line\n', 'next'],
    ['CRLF source', 'One.\r\n\r\nTwo words.\r\n', 'words'],
  ];
  test.each(cases)('%s', (_name, markdown, word) => {
    const shown = markdown.replace(/\r\n?/g, '\n');
    const offset = shown.indexOf(word);
    const write = selectionIn(markdown, caret('source', offset), 'write');
    expect(docTextAt(markdown, write.head).startsWith(word.slice(0, 4))).toBe(true);
    // And back: the source caret lands where it started.
    expect(selectionIn(markdown, write, 'source').head).toBe(offset);
  });

  test('a selection keeps both ends', () => {
    const markdown = 'Read the *almanac* before frost.\n';
    const from = markdown.indexOf('almanac');
    const write = selectionIn(markdown, { mode: 'source', anchor: from, head: from + 7 }, 'write');
    expect(parseMarkdown(markdown).textBetween(write.anchor, write.head)).toBe('almanac');
  });

  test('a caret in syntax goes to the nearest text', () => {
    const markdown = 'A **bold** word.\n';
    const write = selectionIn(markdown, caret('source', markdown.indexOf('**')), 'write');
    expect(docTextAt(markdown, write.head).startsWith('bold')).toBe(true);
  });

  test('a caret in a literal block lands on that block', () => {
    const markdown = 'Intro.\n\n| a | b |\n|---|---|\n\nAfter.\n';
    const write = selectionIn(markdown, caret('source', markdown.indexOf('| b')), 'write');
    const doc = parseMarkdown(markdown);
    expect(doc.resolve(write.head).nodeAfter?.type.name).toBe('literal_block');
  });
});

// The review's F7 cases: a word selected in source, beside syntax the parser decodes or strips,
// selects the same word in Write, and maps back to the same source range.
describe('selections around decoded and normalized source', () => {
  const cases: Array<[string, string]> = [
    ['character reference', 'alpha &amp; beta gamma\n'],
    ['escape', 'alpha \\* beta gamma\n'],
    ['indented code', '    alpha\n    beta gamma\n'],
    ['CRLF fenced code', '```\r\nalpha\r\nbeta gamma\r\n```\r\n'],
    ['fence info naming the word', '```beta\nbeta gamma\n```\n'],
    ['fenced code in a quote', '> ```\n> alpha\n> beta gamma\n> ```\n'],
    ['astral numeric reference', 'x &#x1F600; beta\n'],
    ['named reference', 'a &copy; beta\n'],
    ['unknown name kept as text', 'a &zine; beta\n'],
  ];
  test.each(cases)('%s', (_name, markdown) => {
    const shown = markdown.replace(/\r\n?/g, '\n');
    const from = shown.lastIndexOf('beta');
    const doc = parseMarkdown(markdown);
    let expected: [number, number] | null = null;
    doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes('beta')) expected = [pos + node.text!.lastIndexOf('beta'), pos + node.text!.lastIndexOf('beta') + 4];
    });
    const write = selectionIn(markdown, { mode: 'source', anchor: from, head: from + 4 }, 'write');
    expect([write.anchor, write.head]).toEqual(expected!);
    const back = selectionIn(markdown, write, 'source');
    expect([back.anchor, back.head]).toEqual([from, from + 4]);
  });
});
