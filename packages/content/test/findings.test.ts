// Regression cases for factory/reviews/codex-content-conformance.md findings 4 to 9.
import { describe, expect, test } from 'bun:test';
import { compileMarkdown, validateInertHtml } from '../src';

const HASH = 'IlAesMKn572b6moEGl3e5XpcI33VMPwHbgWtD10SPQ0';

const diagnosticsOf = (markdown: string, assets: string[] = []) => {
  const result = compileMarkdown(markdown, assets);
  return result.ok ? [] : result.diagnostics;
};
const htmlOf = (markdown: string, assets: string[] = []) => {
  const result = compileMarkdown(markdown, assets);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.html;
};
const selected = (markdown: string) => diagnosticsOf(markdown).map((d) => markdown.slice(d.range.start.offset, d.range.end.offset));

describe('finding 4: raw HTML inside image alt text', () => {
  test.each([
    ['a comment', `![x<!--secret-->y](asset:${HASH})`, '<!--secret-->'],
    ['an element', `![x<b>bold</b>y](asset:${HASH})`, '<b>'],
    ['a reference image', `![x<b>y][r]\n\n[r]: asset:${HASH}`, '<b>'],
  ])('%s gets a raw-html diagnostic with its range', (_name, markdown, first) => {
    const diagnostics = diagnosticsOf(markdown, [HASH]);
    expect(diagnostics.map((d) => d.code)).toContain('raw-html');
    const raw = diagnostics.find((d) => d.code === 'raw-html')!;
    expect(raw.action).toBe('keep-as-literal');
    expect(markdown.slice(raw.range.start.offset, raw.range.end.offset)).toBe(first);
  });

  test('alt text without HTML still compiles', () => {
    expect(htmlOf(`![a < b](asset:${HASH})`, [HASH])).toBe(`<p><img data-asset="${HASH}" alt="a &lt; b"></p>`);
  });
});

describe('finding 5: link characters are checked before the destination is percent-encoded', () => {
  test.each([
    ['an encoded tab', '[x](<https://example.com/a&#x09;b>)'],
    ['a literal tab', '[x](<https://example.com/a\tb>)'],
    ['an encoded line feed', '[x](<https://example.com/a&#x0A;b>)'],
    ['a literal DEL', '[x](<https://example.com/a\u007Fb>)'],
  ])('%s is an unsafe link', (_name, markdown) => {
    expect(diagnosticsOf(markdown).map((d) => d.code)).toEqual(['unsafe-link']);
  });

  test('a space inside an angle-bracket destination is still encoded', () => {
    expect(htmlOf('[x](<https://example.com/a b>)')).toBe('<p><a href="https://example.com/a%20b">x</a></p>');
  });
});

describe('finding 6: single-dollar math', () => {
  test('inline math between single dollars is unsupported syntax', () => {
    const markdown = 'Euler wrote $x^2+y^2=z^2$.';
    expect(diagnosticsOf(markdown).map((d) => ('construct' in d ? d.construct : d.code))).toEqual(['math']);
    expect(selected(markdown)).toEqual(['$x^2+y^2=z^2$']);
  });

  test.each([['$5 and $10'], ['from $5-$10 a night'], ['costs $5.'], ['$ 1 $']])('a price such as %p is plain text', (markdown) => {
    expect(diagnosticsOf(markdown)).toEqual([]);
  });

  test.each([
    ['strikethrough', '$5 ~~x~~ $10', 'strikethrough'],
    ['a directive', '$5 :name[x] $10', 'directive'],
    ['HTML in alt text', `$5 ![x<b>y](asset:${HASH}) $10`, 'raw-html'],
  ])('%s between two prices is still reported', (_name, markdown, expected) => {
    expect(diagnosticsOf(markdown, [HASH]).map((d): string => ('construct' in d ? d.construct : d.code))).toContain(expected);
  });
});

describe('finding 7: a leading byte order mark does not shift diagnostic ranges', () => {
  test.each([
    ['﻿lead ~~strike~~ end', ['~~strike~~']],
    ['﻿lead <b>text</b>', ['<b>', '</b>']],
    ['﻿# a\n\n<div>\n', ['<div>']],
  ])('%p', (markdown, expected) => {
    expect(selected(markdown)).toEqual(expected);
  });

  test('line and column count the mark as a character, like the offset', () => {
    const [diagnostic] = diagnosticsOf('﻿a <b>');
    expect(diagnostic!.range.start).toEqual({ line: 1, column: 4, offset: 3 });
  });
});

describe('finding 8: fenced code keeps a single blank line', () => {
  test.each([
    ['```\n\n```', '<pre><code>\n</code></pre>'],
    ['```\n```', '<pre><code></code></pre>'],
    ['```\n\n\n```', '<pre><code>\n\n</code></pre>'],
    ['- ```\n\n  ```', '<ul><li><pre><code>\n</code></pre></li></ul>'],
    ['```\n', '<pre><code></code></pre>'],
  ])('%p', (markdown, html) => {
    expect(htmlOf(markdown)).toBe(html);
  });
});

describe('finding 9: an ordered list start may have leading zeros', () => {
  test('<ol start="01"> is valid', () => {
    expect(validateInertHtml('<ol start="01"><li>x</li></ol>').ok).toBe(true);
  });
  test.each([['0'], ['00'], ['9007199254740992'], ['+1'], [' 1'], ['1e3']])('start=%p is still rejected', (start) => {
    expect(validateInertHtml(`<ol start="${start}"><li>x</li></ol>`)).toMatchObject({ ok: false, reason: 'invalid-attribute' });
  });
});
