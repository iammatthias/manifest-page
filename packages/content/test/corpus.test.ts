import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { compileMarkdown, serializeInert, validateInertHtml, type DiagnosticCode, type UnsupportedConstruct } from '../src';
import { referenceHtml, withoutHeadingIds } from './reference';

type ExpectedDiagnostic = { code: DiagnosticCode; construct?: UnsupportedConstruct; start: [number, number]; end: [number, number] };
type Case = {
  name: string;
  description: string;
  constructs: string[];
  markdown: string;
  assets: string[];
} & ({ html: string } | { diagnostics: ExpectedDiagnostic[] });

const DIR = new URL('../../../fixtures/markdown/', import.meta.url);
const KEYS = new Set(['description', 'constructs', 'markdown', 'assets', 'html', 'diagnostics']);

const cases: Case[] = readdirSync(DIR)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({ name: file.slice(0, -5), ...JSON.parse(readFileSync(new URL(file, DIR), 'utf8')) }));
const succeeding = cases.filter((c): c is Case & { html: string } => 'html' in c);
const failing = cases.filter((c): c is Case & { diagnostics: ExpectedDiagnostic[] } => 'diagnostics' in c);

describe('fixture schema', () => {
  test.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(Object.keys(c).filter((key) => key !== 'name' && !KEYS.has(key))).toEqual([]);
    expect(typeof c.description).toBe('string');
    expect(typeof c.markdown).toBe('string');
    expect(c.constructs.length).toBeGreaterThan(0);
    expect(Array.isArray(c.assets)).toBe(true);
    expect('html' in c !== 'diagnostics' in c).toBe(true);
  });
});

describe('dialect coverage', () => {
  const covered = (construct: string, outcome: Case[]) => outcome.some((c) => c.constructs.includes(construct));
  const SUPPORTED = [
    'heading', 'paragraph', 'emphasis', 'strong', 'ordered-list', 'unordered-list', 'nested-list', 'loose-list',
    'blockquote', 'inline-code', 'fenced-code', 'indented-code', 'code-literal', 'thematic-break', 'link',
    'link-reference', 'autolink', 'hard-break', 'soft-break', 'image', 'entity', 'escape', 'unicode', 'emoji',
    'rtl', 'long-word', 'empty-document', 'mixed-line-endings', 'extension-lookalike',
  ];
  const EXCLUDED = ['raw-html', 'table', 'task-list', 'strikethrough', 'footnote', 'math', 'directive', 'remote-image', 'unsafe-link'];
  test.each(SUPPORTED)('supported construct %s has a compiling case', (construct) => expect(covered(construct, succeeding)).toBe(true));
  test.each(EXCLUDED)('excluded construct %s has a diagnostic case', (construct) => expect(covered(construct, failing)).toBe(true));
});

describe('compiles to the expected HTML', () => {
  test.each(succeeding.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const result = compileMarkdown(c.markdown, c.assets);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.html).toBe(c.html);
  });
});

describe('expected HTML matches the CommonMark reference renderer under the declared deviations', () => {
  test.each(succeeding.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(withoutHeadingIds(c.html)).toBe(referenceHtml(c.markdown));
  });
});

describe('compiler output is reader-valid and round-trips', () => {
  test.each(succeeding.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const compiled = compileMarkdown(c.markdown, c.assets);
    if (!compiled.ok) throw new Error('did not compile');
    const validated = validateInertHtml(compiled.html);
    if (!validated.ok) throw new Error(`${validated.reason} ${validated.detail}`);
    expect(validated.nodes).toEqual(compiled.nodes);
    expect(serializeInert(validated.nodes)).toBe(compiled.html);
  });
});

describe('yields the expected diagnostics', () => {
  test.each(failing.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const result = compileMarkdown(c.markdown, c.assets);
    if (result.ok) throw new Error(`compiled to ${result.html}`);
    expect(
      result.diagnostics.map((d) => ({
        code: d.code,
        ...('construct' in d ? { construct: d.construct } : {}),
        start: [d.range.start.line, d.range.start.column],
        end: [d.range.end.line, d.range.end.column],
      })),
    ).toEqual(c.diagnostics);
  });
});
