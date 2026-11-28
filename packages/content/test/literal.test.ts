// MP-CNT-002 keep-as-literal: repeated application reaches a source with no keep-as-literal
// diagnostics, changes nothing but added backslashes, and renders the original characters.
import { describe, expect, test } from 'bun:test';
import { compileMarkdown, keepAsLiteral, type InertNode } from '../src';

const HASH = 'IlAesMKn572b6moEGl3e5XpcI33VMPwHbgWtD10SPQ0';

const textOf = (nodes: readonly InertNode[]): string =>
  nodes.map((n) => (n.type === 'text' ? n.value : n.tag === 'img' ? n.attrs.alt ?? '' : textOf(n.children))).join('');

/** Applies keep-as-literal to the first such diagnostic until none is left. */
function settle(source: string, assets: string[] = []) {
  let current = source;
  for (let round = 0; round < 50; round++) {
    const result = compileMarkdown(current, assets);
    const next = result.ok ? undefined : result.diagnostics.find((d) => d.action === 'keep-as-literal');
    if (!next) return { source: current, result, rounds: round };
    current = keepAsLiteral(current, next);
  }
  throw new Error(`did not settle: ${JSON.stringify(current)}`);
}

/** True when `edited` is `original` with only backslashes inserted. */
function onlyBackslashesAdded(original: string, edited: string): boolean {
  let i = 0;
  for (const c of edited) {
    if (c === original[i]) i++;
    else if (c !== '\\') return false;
  }
  return i === original.length;
}

describe('keep-as-literal settles every construct into text', () => {
  test.each([
    ['strikethrough', 'lead ~~strike~~ end', '~~strike~~'],
    ['a table', 'a | b\n--- | ---\nc | d', 'a | b'],
    ['a table with a code span holding a pipe', 'a | b\n--- | ---\n1 | `x|y`', 'x|y'],
    ['a table with an unmatched backtick', 'a | `b\n--- | ---\n1 | 2', 'a | `b'],
    ['task list checkboxes', '- [ ] task\n- [x] done', '[ ] task'],
    ['a footnote', 'Text[^1].\n\n[^1]: Note.', 'Text[^1].'],
    ['inline math', 'Euler wrote $x^2+y^2=z^2$.', '$x^2+y^2=z^2$'],
    ['display math', '$$\nx\n$$', '$$'],
    ['a text directive', 'See :name[label]{a=b} here', ':name[label]{a=b}'],
    ['a leaf directive', '::leaf[x]', '::leaf[x]'],
    ['a container directive', ':::box\ncontent\n:::', ':::box'],
    ['an HTML block', '<div>\nraw\n</div>', '<div>'],
    ['inline HTML and a comment', 'inline <b>bold</b> text <!-- c -->', '<b>bold</b> text <!-- c -->'],
    ['HTML in a block quote', '> quoted <span>x</span>\n> more', '<span>x</span>'],
    ['HTML in a list item', '- <div>\n  inside\n  </div>', '<div>'],
    ['a byte order mark before HTML', '\uFEFFlead <b>x</b>', '<b>x</b>'],
  ])('%s', (_name, source, literal) => {
    const settled = settle(source);
    expect(settled.rounds).toBeGreaterThan(0);
    if (!settled.result.ok) throw new Error(JSON.stringify(settled.result.diagnostics));
    expect(onlyBackslashesAdded(source, settled.source)).toBe(true);
    expect(textOf(settled.result.nodes)).toContain(literal);
  });

  test('HTML in image alt text settles into alt text', () => {
    const source = `![x<b>y</b>](asset:${HASH})`;
    const settled = settle(source, [HASH]);
    expect(settled.result).toMatchObject({ ok: true, html: `<p><img data-asset="${HASH}" alt="x&lt;b&gt;y&lt;/b&gt;"></p>` });
  });

  test('characters outside the range and inside code spans are untouched', () => {
    const source = '`<b>` and <b>x</b> and ~~y~~';
    const result = compileMarkdown(source, []);
    if (result.ok) throw new Error('expected diagnostics');
    const raw = result.diagnostics.find((d) => d.code === 'raw-html')!;
    expect(keepAsLiteral(source, raw)).toBe('`<b>` and \\<b>x</b> and ~~y~~');
  });

  test('a footnote definition keeps the link in its text', () => {
    const source = 'Text.\n\n[^1]: See [the site](https://example.com).';
    const settled = settle(source);
    expect(settled.result).toMatchObject({ ok: true });
    expect(settled.source).toBe('Text.\n\n\\[^1]: See [the site](https://example.com).');
  });

  test('an escaped character is not escaped twice', () => {
    const source = '\\<b> <b>';
    const result = compileMarkdown(source, []);
    if (result.ok) throw new Error('expected diagnostics');
    expect(keepAsLiteral(source, result.diagnostics[0]!)).toBe('\\<b> \\<b>');
  });

  test('a diagnostic with another action is refused', () => {
    const result = compileMarkdown('[x](javascript:alert(1))', []);
    if (result.ok) throw new Error('expected diagnostics');
    expect(() => keepAsLiteral('[x](javascript:alert(1))', result.diagnostics[0]!)).toThrow();
  });
});
