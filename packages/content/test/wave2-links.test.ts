// Regression cases from codex-wave2-conformance.md findings 5 to 7 and claude-wave2.md findings 4 to 6.
import { describe, expect, test } from 'bun:test';
import { domainToUnicode } from 'node:url';
import { checkLink, compileMarkdown, validateInertHtml } from '../src';

const codes = (markdown: string) => {
  const result = compileMarkdown(markdown, []);
  return result.ok ? [] : result.diagnostics.map((d) => d.code);
};

describe('mailto links follow RFC 6068 section 2 in HTML and in Markdown too', () => {
  test.each([
    'mailto:a@example.test?subject',
    'mailto:joe@example.com?cc=bob@example.com?body=hello',
    'mailto:Mike&family@example.org',
    'mailto:%FF@example.test',
    'mailto:a/b@example.com',
    'mailto:x@y.z?nonsense',
  ])('%s is refused', (href) => {
    expect(validateInertHtml(`<p><a href="${href.replaceAll('&', '&amp;')}">x</a></p>`)).toMatchObject({ ok: false, reason: 'unsafe-link' });
    expect(codes(`[x](${href})`)).toEqual(['unsafe-link']);
  });

  test.each(['mailto:%22a..b%22@example.org', 'mailto:a@%5B127.0.0.1%5D', 'mailto:Mike%26family@example.org'])('%s is accepted', (href) => {
    expect(validateInertHtml(`<p><a href="${href}">x</a></p>`).ok).toBe(true);
    expect(codes(`[x](${href})`)).toEqual([]);
  });
});

test('a port written with leading zeros compiles to the link the parser resolves', () => {
  expect(compileMarkdown('[x](https://example.com:000443/)', [])).toMatchObject({ ok: true, html: '<p><a href="https://example.com:000443/">x</a></p>' });
  expect(new URL('https://example.com:000443/').href).toBe('https://example.com/');
});

test('no accepted host label is one the URL parser rewrites, across every code point', () => {
  const pct = (s: string) => [...new TextEncoder().encode(s)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
  const remapped: string[] = [];
  let accepted = 0;
  for (let cp = 0x80; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const c = String.fromCodePoint(cp);
    const href = `https://x${pct(c)}.test/`;
    if (!checkLink(href).ok) continue;
    accepted++;
    if (domainToUnicode(new URL(href).hostname) !== `x${c}.test`) remapped.push(`U+${cp.toString(16).toUpperCase()}`);
  }
  expect(remapped).toEqual([]);
  // The rule refuses only remapped labels: most letters of most scripts are still accepted.
  expect(accepted).toBeGreaterThan(140_000);
});

describe('a control character in a link destination is refused, however it is written', () => {
  test.each([
    ['a raw NUL in angle brackets', '[x](<https://example.com/a\u0000b>)'],
    ['a raw NUL in a bare destination', '[x](https://example.com/a\u0000b)'],
    ['a raw NUL in a definition', '[x][r]\n\n[r]: https://example.com/a\u0000b'],
    ['a raw NUL in an autolink', '<https://example.com/a\u0000b>'],
    ['&#x7F;', '[x](https://example.com/a&#x7F;b)'],
    ['&#x01;', '[x](https://example.com/a&#x01;b)'],
    ['&#0; in angle brackets', '[x](<https://example.com/a&#0;b>)'],
    ['&#x9F;', '[x](https://example.com/a&#x9F;b)'],
    ['&#0; in a definition', '[x][r]\n\n[r]: <https://example.com/a&#0;b>'],
    ['a surrogate reference', '[x](https://example.com/a&#xD800;b)'],
    ['a noncharacter reference', '[x](https://example.com/a&#xFFFF;b)'],
  ])('%s', (_name, markdown) => {
    expect(codes(markdown)).toEqual(['unsafe-link']);
  });

  test('elsewhere a replaced character is an invalid-character diagnostic at its place', () => {
    for (const markdown of ['text \u0000 here', 'text &#0; here', '`co\u0000de`']) {
      const result = compileMarkdown(markdown, []);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.diagnostics.map((d) => d.code)).toEqual(['invalid-character']);
        expect(markdown.slice(result.diagnostics[0]!.range.start.offset, result.diagnostics[0]!.range.end.offset)).toMatch(/^(\u0000|&#0;)$/);
      }
    }
  });

  test('U+FFFD that the author wrote, and an escaped reference, are not rewrites', () => {
    expect(codes('[x](https://example.com/a&#xFFFD;b)')).toEqual([]);
    expect(codes('[x](https://example.com/a�b)')).toEqual([]);
    expect(codes('[x](https://example.com/a\\&#0;b)')).toEqual([]);
  });
});
