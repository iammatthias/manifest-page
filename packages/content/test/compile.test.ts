import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { compileMarkdown, hasVisibleContent, validateInertHtml } from '../src';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../../spec/conformance/fixtures/${name}`, import.meta.url), 'utf8'));

test('the conformance source compiles to the conformance document except for the heading id', () => {
  // document.canonical.json names its heading "zine-title"; ids here come from heading text.
  const compiled = compileMarkdown(fixture('source.canonical.json').text, []);
  if (!compiled.ok) throw new Error('did not compile');
  expect(compiled.html).toBe(fixture('document.canonical.json').html.replace('zine-title', 'zine-fixture'));
});

describe('budgets reached through Markdown return diagnostics', () => {
  test.each([
    ['bytes', 'x'.repeat(262_200)],
    ['nodes', 'a  \n'.repeat(10_001)],
  ])('%s', (_name, markdown) => {
    const result = compileMarkdown(markdown, []);
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'limit-exceeded' }] });
  });
});

test('accepts assets as any iterable and reports the referenced ones', () => {
  const hash = 'InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0';
  const result = compileMarkdown(`![a](asset:${hash}) ![b](asset:${hash})`, new Set([hash]));
  expect(result).toMatchObject({ ok: true, assetHashes: [hash] });
});

test('visible content distinguishes an empty body from a publishable one', () => {
  const visible = (markdown: string) => {
    const result = compileMarkdown(markdown, []);
    if (!result.ok) throw new Error('did not compile');
    return hasVisibleContent(result.nodes);
  };
  expect(visible('')).toBe(false);
  expect(visible('#\n')).toBe(false);
  expect(visible('---\n')).toBe(true);
  expect(visible('Hello\n')).toBe(true);
});

test('generated Markdown never makes the compiler throw, and what compiles is reader-valid', () => {
  const pieces = [
    '#', '##', ' ', '\n', '\n\n', '\r\n', '>', '- ', '1. ', '0. ', '  ', '    ', '*', '_', '**', '`', '```', '~~~', '~', '[', ']', '(',
    ')', '<', '>', '!', '&amp;', '&#0;', '&#13;', '&#12;', '\\', '|', '---', '$$', ':::', ':x[', '{', '}', '"', 'text', 'é', '😀',
    'https://example.com', 'javascript:', 'asset:', 'mailto:a@b.c', '#zine-a', '<div>', '<!--', '\t', '\u0000', '[^1]', '[x]: ',
  ];
  let seed = 0x5eed;
  const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31);
  for (let run = 0; run < 3_000; run++) {
    const length = 1 + (next() % 24);
    const markdown = Array.from({ length }, () => pieces[next() % pieces.length]).join('');
    const result = compileMarkdown(markdown, []);
    if (result.ok) expect(validateInertHtml(result.html).ok).toBe(true);
    else expect(result.diagnostics.length).toBeGreaterThan(0);
  }
});

describe('pathological nesting returns a depth diagnostic instead of overflowing the stack', () => {
  test.each([
    ['block quotes', `${'>'.repeat(30_000)} x`],
    ['emphasis', `${'*a '.repeat(1_000)}b${' a*'.repeat(1_000)}`],
    ['lists', `${'- '.repeat(500)}x`],
  ])('%s', (_name, markdown) => {
    const result = compileMarkdown(markdown, []);
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'limit-exceeded' }] });
  });
});

test('many headings with the same text compile in linear time', () => {
  const source = '# a\n\n'.repeat(8_000);
  const started = performance.now();
  const result = compileMarkdown(source, []);
  const elapsed = performance.now() - started;
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.html).toContain('<h1 id="zine-a">');
    expect(result.html).toContain('<h1 id="zine-a-8000">');
  }
  expect(elapsed).toBeLessThan(1500);
});
