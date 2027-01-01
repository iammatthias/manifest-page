// Finding 1a (codex-content-conformance.md) and F2 (claude-f0ef663.md): hostile Markdown is refused
// before parsing, quickly, and nothing that compiles today is refused by the pre-scan.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { CASES } from '../bench/pathological';
import { checkSourceBudget, compileMarkdown, SOURCE_UTF8_BYTES } from '../src';
import { compileUnbounded } from '../src/markdown/compile';

const timed = (markdown: string) => {
  const started = performance.now();
  const result = compileMarkdown(markdown, []);
  return { result, ms: performance.now() - started };
};

describe('the inputs the reviews named return limit-exceeded in well under a second', () => {
  const refused = Object.keys(CASES).filter((name) => !/distinct headings|link openers/.test(name));
  test.each(refused)('%s', (name) => {
    const { result, ms } = timed(CASES[name]!());
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'limit-exceeded' }] });
    expect(ms).toBeLessThan(500);
  });
});

describe('diagnostics name the place the limit was crossed', () => {
  test.each([
    ['block quotes', `a\n\n${'>'.repeat(40)} x`, 3],
    ['list markers', `a\n\n${'- '.repeat(17)}x`, 3],
    ['indented lists', Array.from({ length: 40 }, (_, i) => `${'  '.repeat(i)}- a`).join('\n'), 17],
    ['emphasis', `a\n\n${'*a '.repeat(40)}b${' a*'.repeat(40)}`, 3],
    ['unpaired closers', `a\n\n${'a_ '.repeat(40_000)}`, 3],
  ])('%s', (_name, markdown, line) => {
    const diagnostic = checkSourceBudget(markdown);
    expect(diagnostic).toMatchObject({ code: 'limit-exceeded', action: 'edit-source' });
    expect(diagnostic!.range.start.line).toBe(line);
  });

  test('a source over the byte limit is refused without parsing', () => {
    const { result, ms } = timed('a'.repeat(SOURCE_UTF8_BYTES + 1));
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'limit-exceeded' }] });
    expect(ms).toBeLessThan(200);
  });

  test('the byte limit counts UTF-8 bytes', () => {
    // Inside a fence, so the text is not counted toward the HTML limit.
    const fenced = (n: number) => '```\n' + 'é'.repeat(n) + '\n```';
    expect(checkSourceBudget(fenced((SOURCE_UTF8_BYTES - 8) / 2))).toBeNull();
    expect(checkSourceBudget(fenced((SOURCE_UTF8_BYTES - 8) / 2 + 1))).toMatchObject({ code: 'limit-exceeded' });
  });

  test('more letters and digits than the HTML limit holds are refused as too long, as the compiler would', () => {
    const prose = 'lorem ipsum dolor sit amet\n\n'.repeat(12_000);
    expect(checkSourceBudget(prose)).toMatchObject({ code: 'limit-exceeded', message: expect.stringContaining('too long to publish') });
    expect(compileUnbounded(prose, [])).toMatchObject({ ok: false, diagnostics: [{ code: 'limit-exceeded' }] });
    expect(checkSourceBudget('[a]: https://example.com/' + 'x'.repeat(300_000) + '\n')).toBeNull();
  });
});

describe('a lower bound on output nodes refuses large drafts before parsing', () => {
  test.each([
    ['one-line paragraphs', 'a\n\n'.repeat(20_001)],
    ['list items', '- a\n'.repeat(10_001)],
    ['thematic breaks', '***\n'.repeat(20_001)],
  ])('%s', (_name, markdown) => {
    expect(checkSourceBudget(markdown)).toMatchObject({ code: 'limit-exceeded' });
    expect(compileUnbounded(markdown, []).ok).toBe(false);
  });

  test.each([
    ['paragraphs just under the limit', 'a\n\n'.repeat(9_999)],
    ['lazy lines inside one quote', '> a\nb\n'.repeat(2_000)],
    ['many quoted lines', '> a\n'.repeat(30_000)],
    ['numbered lines that cannot start a list', 'Timeline\n' + '1987. a\n'.repeat(25_000)],
    ['link definitions', '[a]: https://example.com\n\n'.repeat(25_000)],
  ])('%s are not refused, and compile', (_name, markdown) => {
    expect(checkSourceBudget(markdown)).toBeNull();
    expect(compileUnbounded(markdown, []).ok).toBe(true);
  });
});

describe('the work bound holds across the whole draft, not per paragraph', () => {
  test.each([
    ['unpaired closers in many paragraphs', ('a_ '.repeat(8_000) + '\n\n').repeat(12)],
    ['lazy lines in many quotes', ('> a\n' + 'b\n'.repeat(4_000) + '\n').repeat(12)],
  ])('%s', (_name, markdown) => {
    const started = performance.now();
    expect(checkSourceBudget(markdown)).toMatchObject({ code: 'limit-exceeded' });
    expect(performance.now() - started).toBeLessThan(500);
  });

  test('many short lazy paragraphs are not refused', () => {
    expect(checkSourceBudget('> a\nb\n\n'.repeat(2_000))).toBeNull();
  });
});

const N = (n: number) => '*a '.repeat(n) + 'b' + ' a*'.repeat(n);
const P = '```a`\n';

describe('codex-wave2 finding 8 and claude-wave2 finding 3: documents the compiler accepts are not refused', () => {
  test.each([
    ['33 literal brackets', '['.repeat(33) + 'a' + ']'.repeat(33)],
    ['an interval in 40 brackets', 'Interval ' + '['.repeat(40) + '0, 1' + ']'.repeat(40) + ' closed.'],
    ['a link around 33 literal brackets', '[' + '['.repeat(33) + 'a' + ']'.repeat(33) + '](https://example.com)'],
    ['2,001 lazy quote lines', '> a\n' + 'b\n'.repeat(2_001)],
    ['2,001 lazy list lines', '- a\n' + 'b\n'.repeat(2_001)],
    ['1,500 unmatched * and _ markers', '*a '.repeat(1_500) + 'b' + ' a_'.repeat(1_500)],
    ['1,500 unmatched _ and * markers', '_a '.repeat(1_500) + 'b' + ' a*'.repeat(1_500)],
  ])('%s', (_name, markdown) => {
    expect(checkSourceBudget(markdown)).toBeNull();
    expect(compileMarkdown(markdown, [])).toMatchObject({ ok: true });
  });
});

describe('claude-wave2 finding 1 and the codex-wave2 note: superlinear inputs are refused before parsing', () => {
  const fill = (unit: string, bytes = 100_000) => unit.repeat(Math.floor(bytes / unit.length));
  let ticks = '';
  for (let k = 1; ticks.length < 1_040_000; k++) ticks += '`'.repeat(k) + 'a';
  test.each([
    ['a] repeated', fill('a]')],
    ['a_ repeated', fill('a_ ')],
    ['[ (]( repeated', fill('[ (](')],
    ['a**b c* repeated', fill('a**b c* ')],
    ['[ a_ repeated', fill('[ a_')],
    ['~a repeated', fill('~a')],
    ['a = setext headings repeated', fill('a\n=\n')],
    ['backtick runs of every length to 1 MB', ticks],
    ['[a](b repeated to 1 MB', fill('[a](b', 1_040_000)],
    ['[a](<b repeated to 1 MB', fill('[a](<b', 1_040_000)],
    ['nested emphasis after an invalid fence', P + N(6_500)],
    ['lazy lines after an invalid fence', P + '\n> a\n' + 'b\n'.repeat(40_000)],
    ['separate block quotes', fill('> a\n\n', 200_000)],
    ['unclosed declarations', fill('!a<')],
    ['escaped backticks', fill('\\``')],
    ['words after an unclosed bracket', '[ ' + fill('lorem ipsum dolor sit amet ', 400_000)],
  ])('%s', (_name, markdown) => {
    const { result, ms } = timed(markdown);
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'limit-exceeded' }] });
    expect(ms).toBeLessThan(1_000);
  });

  test('compileInProcess, the compiler for the CLI and tests, runs the same pre-scan', async () => {
    const { compileInProcess } = await import('../../core/src/in-process');
    const started = performance.now();
    const compiled = await compileInProcess(fill('a]'), [], new AbortController().signal);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(compiled).toMatchObject({ kind: 'compiled', result: { ok: false, diagnostics: [{ code: 'limit-exceeded' }] } });
  });
});

describe('the pre-scan does not refuse ordinary text', () => {
  test.each([
    ['nesting at the limit', `${'>'.repeat(30)} x`],
    ['quote markers inside a fence', '```\n' + `${'>'.repeat(200)}\n`.repeat(3) + '```\n'],
    ['quote markers in indented code', `    ${'>'.repeat(200)}\n`],
    ['many emphasis pairs', '*a* _b_ **c** '.repeat(5_000)],
    ['unclosed openers only', '*args '.repeat(5_000)],
    ['snake case', 'a_b_c '.repeat(10_000)],
    ['a thematic break of many markers', '- '.repeat(4_000)],
    ['star thematic breaks', '* * *\n\n'.repeat(1_000)],
    ['emphasis markers in code spans', `\`${'*a '.repeat(100)}\` ${'a* '.repeat(100)}`],
    ['escaped markers', '\\*a '.repeat(2_000) + 'b' + ' a\\*'.repeat(2_000)],
    ['brackets at the limit', `${'['.repeat(32)}a${']'.repeat(32)}`],
    ['a long paragraph after a stray bracket', '[ ' + 'lorem ipsum dolor sit amet '.repeat(1_500)],
    ['a code fence whose info string has a backtick is text', '```a`\n' + '*a* '.repeat(5_000)],
    ['many separate quotes', '> a\n\n'.repeat(2_000)],
    ['many setext headings', 'Title\n=====\n\nText.\n\n'.repeat(1_000)],
    ['many links', '[a](https://example.com) '.repeat(5_000)],
    ['prices', '$5 and $10 '.repeat(1_000)],
  ])('%s', (_name, markdown) => {
    expect(checkSourceBudget(markdown)).toBeNull();
  });

  test('no corpus fixture that compiles is refused', () => {
    const dir = new URL('../../../fixtures/markdown/', import.meta.url);
    let compiled = 0;
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      const fixture = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
      if (!('html' in fixture)) continue;
      const { markdown } = fixture;
      expect([file, checkSourceBudget(markdown)]).toEqual([file, null]);
      compiled++;
    }
    expect(compiled).toBeGreaterThan(0);
  });

  test('no generated input that the compiler accepts is refused by the pre-scan', () => {
    const pieces = ['*', '_', '**', '`', '[', ']', '(', ')', '>', '- ', '1. ', '\n', '\n\n', '    ', '  ', 'a', ' ', '\\', '```', '!', '<', '#'];
    let seed = 0x0b0d9e7;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31);
    for (let run = 0; run < 5_000; run++) {
      const markdown = Array.from({ length: 1 + (next() % 80) }, () => pieces[next() % pieces.length]).join('');
      if (checkSourceBudget(markdown) !== null) expect([markdown, compileUnbounded(markdown, []).ok]).toEqual([markdown, false]);
    }
  });
});
