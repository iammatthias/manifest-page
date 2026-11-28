// MP-CNT-002 pasted HTML: parsed as data, converted to supported Markdown, active content and
// remote media dropped with a summary. Bun has no DOM, so these tests also show none is needed.
import { describe, expect, test } from 'bun:test';
import { compileMarkdown, htmlToMarkdown, type InertNode } from '../src';

const textOf = (nodes: readonly InertNode[]): string => nodes.map((n) => (n.type === 'text' ? n.value : textOf(n.children))).join('');

function compiled(markdown: string) {
  const result = compileMarkdown(markdown, []);
  if (!result.ok) throw new Error(`${JSON.stringify(markdown)}: ${JSON.stringify(result.diagnostics)}`);
  return result;
}

describe('supported structure converts to Markdown', () => {
  test.each([
    ['a paragraph', '<p>Hello world</p>', 'Hello world\n'],
    ['headings', '<h1>Title</h1><h3>Part</h3>', '# Title\n\n### Part\n'],
    ['bold and italic', '<p><b>bold</b> and <em>soft</em></p>', '**bold** and *soft*\n'],
    ['spaces inside formatting move outside', '<p>a<b> b </b>c</p>', 'a **b** c\n'],
    ['nested formatting of one kind', '<p><b>a <strong>b</strong></b></p>', '**a b**\n'],
    ['a link', '<p><a href="https://example.com/a b">site</a></p>', '[site](https://example.com/a%20b)\n'],
    ['a mailto link', '<a href="mailto:a@example.com">mail</a>', '[mail](mailto:a@example.com)\n'],
    ['lists', '<ul><li>one</li><li>two<ol start="3"><li>three</li></ol></li></ul>', '- one\n- two\n\n  3. three\n'],
    ['a block quote', '<blockquote><p>a</p><p>b</p></blockquote>', '> a\n>\n> b\n'],
    ['code', '<p>run <code>ls -a</code></p><pre><code class="language-sh">echo `x`\n</code></pre>', 'run `ls -a`\n\n```sh\necho `x`\n```\n'],
    ['a rule and a line break', '<p>a<br>b</p><hr>', 'a\\\nb\n\n---\n'],
    ['text that looks like Markdown', '<p># not *a* [heading](x) 1. &amp; |t| ~s~ $m$ <b>&lt;i&gt;</b></p>', '\\# not \\*a\\* \\[heading\\](x) 1. \\& \\|t\\| \\~s\\~ \\$m\\$ **\\<i>**\n'],
    ['line-start markers', '<p>1. one</p><p>- two</p><p>&gt; three</p><p>::four</p>', '1\\. one\n\n\\- two\n\n\\> three\n\n\\::four\n'],
    ['a heading ending in #', '<h2>Learn C #</h2>', '## Learn C \\#\n'],
    ['whitespace collapses', '<p>  a \n\t b  </p>', 'a b\n'],
    ['nothing', '', ''],
  ])('%s', (_name, html, markdown) => {
    expect(htmlToMarkdown(html).markdown).toBe(markdown);
    compiled(markdown);
  });

  test('escaped text renders as the original characters', () => {
    const text = '# not *a* [b](c) 1. & |t| ~s~ $m$ <i> `q` \\ _u_';
    const { markdown } = htmlToMarkdown(`<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`);
    expect(textOf(compiled(markdown).nodes)).toBe(text);
  });
});

describe('active content and remote media are dropped and summarized', () => {
  test('scripts, styles and frames leave no text behind', () => {
    const result = htmlToMarkdown('<p>a<script>alert(1)</script>b</p><style>p{color:red}</style><iframe src="https://x.example"></iframe><svg><text>s</text></svg>');
    expect(result.markdown).toBe('ab\n');
    expect(result.dropped).toEqual([{ kind: 'active-content', count: 4 }]);
  });

  test('images, form controls, unsafe links and tables are counted', () => {
    const result = htmlToMarkdown(
      '<p><img src="https://x.example/a.png" alt="a"><input value="v"><a href="javascript:alert(1)">click</a> <a href="#top">top</a></p>' +
        '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>',
    );
    expect(result.markdown).toBe('click top\n\nA B\n\n1 2\n');
    expect(Object.fromEntries(result.dropped.map((d) => [d.kind, d.count]))).toEqual({
      'remote-media': 1,
      'form-control': 1,
      'unsafe-link': 2,
      'table-layout': 1,
    });
  });

  test('event handler and style attributes never reach the output', () => {
    const { markdown } = htmlToMarkdown('<p onclick="alert(1)" style="color:red"><a href="https://example.com" onmouseover="x()">x</a></p>');
    expect(markdown).toBe('[x](https://example.com)\n');
  });
});

describe('the output stays within the compiler budgets', () => {
  test.each([
    ['nested quotes', `${'<blockquote>'.repeat(5_000)}deep${'</blockquote>'.repeat(5_000)}`],
    ['nested lists', `${'<ul><li>'.repeat(3_000)}deep${'</li></ul>'.repeat(3_000)}`],
    ['nested formatting', `<p>${'<b><i><span>'.repeat(3_000)}deep</p>`],
    ['nested divs', `${'<div>'.repeat(20_000)}deep`],
  ])('%s', (_name, html) => {
    const { markdown } = htmlToMarkdown(html);
    expect(textOf(compiled(markdown).nodes)).toContain('deep');
  });

  test('text past the walk depth is still escaped', () => {
    const { markdown } = htmlToMarkdown(`${'<div>'.repeat(300)}&lt;b&gt; *x* [y](z)`);
    expect(textOf(compiled(markdown).nodes)).toBe('<b> *x* [y](z)');
  });

  test('generated HTML always converts to Markdown that compiles with no diagnostics', () => {
    const pieces = [
      '<p>', '</p>', '<div>', '</div>', '<b>', '</b>', '<i>', '</i>', '<em>', '<strong>', '<code>', '</code>', '<pre>', '</pre>', '<br>',
      '<hr>', '<ul>', '<ol start="0">', '<li>', '</li>', '</ul>', '</ol>', '<blockquote>', '</blockquote>', '<h2>', '</h2>', '<a href="https://example.com/(x)">',
      '<a href="javascript:x">', '<a>', '</a>', '<img src=x>', '<script>', '</script>', '<style>', '<table><tr><td>', '</td></tr></table>',
      '<!-- c -->', 'text', ' ', '\n', '*', '_', '`', '``', '[', ']', '(', ')', '<', '&lt;', '&amp;', '&nbsp;', '#', '>', '- ', '1.', '|',
      '~', '$', ':', '\\', '!', '=', '+', '\u0001', '\uFFFF', 'é', '😀', '<input>', '<svg><a href="https://x">', '</svg>',
    ];
    let seed = 0x9a57e;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31);
    for (let run = 0; run < 4_000; run++) {
      const html = Array.from({ length: 1 + (next() % 30) }, () => pieces[next() % pieces.length]).join('');
      const { markdown } = htmlToMarkdown(html);
      const result = compileMarkdown(markdown, []);
      if (!result.ok) throw new Error(`${JSON.stringify(html)} gave ${JSON.stringify(markdown)}: ${JSON.stringify(result.diagnostics)}`);
      expect(markdown).not.toMatch(/<script|onclick|javascript:/i);
    }
  });
});
