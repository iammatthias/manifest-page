import { describe, expect, test } from 'bun:test';
import { normalizeMarkdown, parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';

// Each case: a source a writer might type, and the normalized form a rich edit writes.
const cases: Array<[string, string, string]> = [
  ['empty document', '', ''],
  ['paragraph', 'Hello, world.', 'Hello, world.\n'],
  ['two paragraphs, CRLF', 'One.\r\n\r\nTwo.\r\n', 'One.\n\nTwo.\n'],
  ['soft break stays a line break', 'One\ntwo', 'One\ntwo\n'],
  ['hard break with spaces', 'One  \ntwo\n', 'One\\\ntwo\n'],
  ['hard break with backslash', 'One\\\ntwo\n', 'One\\\ntwo\n'],
  ['ATX headings 1 to 6', '# A\n## B\n### C\n#### D\n##### E\n###### F', '# A\n\n## B\n\n### C\n\n#### D\n\n##### E\n\n###### F\n'],
  ['setext headings', 'Title\n=====\n\nSub\n---', '# Title\n\n## Sub\n'],
  ['emphasis and strong, nested in source order', '_soft_ and __loud__ and ***both*** and **_both_**', '*soft* and **loud** and *__both__* and **_both_**\n'],
  ['inline code', 'Use `npm` and `` a`b ``.', 'Use `npm` and ``a`b``.\n'],
  ['fenced code with info', '~~~js\nlet a = 1 < 2;\n~~~', '```js\nlet a = 1 < 2;\n```\n'],
  ['indented code becomes fenced', '    code block\n    line two', '```\ncode block\nline two\n```\n'],
  ['code containing a fence', '````\n```\ninner\n```\n````', '````\n```\ninner\n```\n````\n'],
  ['thematic breaks', 'a\n\n---\n\nb\n\n___', 'a\n\n***\n\nb\n\n***\n'],
  ['block quote', '> quoted\n> line\n>\n> second', '> quoted\n> line\n>\n> second\n'],
  ['star and plus bullets', '* one\n* two', '- one\n- two\n'],
  ['ordered list with paren', '3) three\n4) four', '3. three\n4. four\n'],
  ['nested lists', '- a\n  1. one\n  2. two\n- b\n  - deep', '- a\n  1. one\n  2. two\n- b\n  - deep\n'],
  ['loose list', '- a\n\n- b', '- a\n\n- b\n'],
  ['adjacent lists stay separate', '- a\n\n* b', '- a\n\n* b\n'],
  ['inline link with title', '[site](https://example.com "Home")', '[site](https://example.com "Home")\n'],
  ['reference link', '[site][r]\n\n[r]: https://example.com', '[site](https://example.com)\n'],
  ['autolink', '<https://example.com>', '[https://example.com](https://example.com)\n'],
  ['formatted link text stays one link', '[**bold** link](https://example.com)', '[**bold** link](https://example.com)\n'],
  ['bold link stays outside the link', '**[a](https://example.com)**', '**[a](https://example.com)**\n'],
  ['asset image', '![A hill](asset:sha256-abc "Dawn")', '![A hill](asset:sha256-abc "Dawn")\n'],
  ['unicode, emoji and RTL', 'Café ☕ — שלום עולם', 'Café ☕ — שלום עולם\n'],
  ['literal markdown characters', 'a \\*b\\* c \\_d\\_', 'a \\*b\\* c \\_d\\_\n'],
  ['raw HTML stays as written', 'x <b>y</b> &amp; z\n\nnext *one*', 'x <b>y</b> &amp; z\n\nnext *one*\n'],
  ['escaped entity stays literal', 'a \\&amp; b', 'a \\&amp; b\n'],
];

describe('Markdown round trip', () => {
  for (const [name, source, normalized] of cases) {
    test(name, () => {
      expect(normalizeMarkdown(source)).toBe(normalized);
      // A second round trip is stable.
      expect(normalizeMarkdown(normalized)).toBe(normalized);
    });
  }

  test('raw HTML is a literal block that keeps its bytes', () => {
    const doc = parseMarkdown('x <b>y</b>\r\n');
    expect(doc.firstChild!.type.name).toBe('literal_block');
    expect(doc.textContent).toBe('');
    expect(doc.firstChild!.attrs['source']).toBe('x <b>y</b>');
  });

  test('serialized output uses LF only and ends with one newline', () => {
    const out = serializeMarkdown(parseMarkdown('# T\r\n\r\npara\r\n\r\n\r\n'));
    expect(out).toBe('# T\n\npara\n');
    expect(out.includes('\r')).toBe(false);
  });
});
