import { describe, expect, test } from 'bun:test';
import { checkLink, compileMarkdown, validateInertHtml } from '../src';
import { FIXED, REPORT_INPUTS } from './links';

describe('link policy fixed cases', () => {
  test.each(FIXED.map(([href, expected]) => [JSON.stringify(href), href, expected] as const))('%s', (_name, href, expected) => {
    const result = checkLink(href);
    expect(result.ok ? { ok: true, kind: result.target.kind } : { ok: false }).toEqual(expected);
  });
});

describe('finding 3: the report inputs are refused in HTML', () => {
  const escape = (href: string) => href.replace(/&/g, '&amp;');
  test.each(REPORT_INPUTS.flatMap((href) => [`<a href="${escape(href)}">link</a>`, `<A HREF='${escape(href)}'>link</A>`]))('%p', (html) => {
    expect(validateInertHtml(`<p>${html}</p>`)).toMatchObject({ ok: false, reason: 'unsafe-link' });
  });
});

test('finding 2: a mailto link with credentials is refused in HTML and in Markdown', () => {
  expect(validateInertHtml('<p><a href="mailto://user:secret@example.test/recipient">x</a></p>')).toMatchObject({ ok: false, reason: 'unsafe-link' });
  const compiled = compileMarkdown('[x](mailto://user:secret@example.test/recipient)', []);
  expect(compiled).toMatchObject({ ok: false, diagnostics: [{ code: 'unsafe-link' }] });
});

test('Markdown autolinks to an address compile to mailto links', () => {
  expect(compileMarkdown('<reader@example.com> <mailto:a@b.c>', [])).toMatchObject({
    ok: true,
    html: '<p><a href="mailto:reader@example.com">reader@example.com</a> <a href="mailto:a@b.c">mailto:a@b.c</a></p>',
  });
});
