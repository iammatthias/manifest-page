import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { compileMarkdown } from '@manifest/content';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import { editRandomText, outcome as outcomeOf, untouchedFindingText } from './edit';
import { random } from './generate';

type Case = { name: string; markdown: string; assets: string[]; html?: string; diagnostics?: unknown[] };

const DIR = new URL('../../../fixtures/markdown/', import.meta.url);
const cases: Case[] = readdirSync(DIR)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({ name: file.slice(0, -5), ...JSON.parse(readFileSync(new URL(file, DIR), 'utf8')) }));

/** What publishing makes of a source: the signed HTML, or the blocking findings in order. */
export function outcome(markdown: string, assets: readonly string[]) {
  const compiled = compileMarkdown(markdown, assets);
  if (compiled.ok) return { html: compiled.html };
  return { findings: compiled.diagnostics.map((d) => [d.code, d.code === 'unsupported-syntax' ? d.construct : null]) };
}

/** The source text under each finding, which a rich round trip must keep byte for byte. */
function findingText(markdown: string, assets: readonly string[]): string[] {
  const compiled = compileMarkdown(markdown, assets);
  if (compiled.ok) return [];
  return compiled.diagnostics
    .filter((d) => d.code === 'raw-html' || d.code === 'unsupported-syntax')
    .map((d) => markdown.slice(d.range.start.offset, d.range.end.offset));
}

const literalBlocks = (markdown: string) => {
  let count = 0;
  parseMarkdown(markdown).descendants((node) => void (node.type === schema.nodes.literal_block && count++));
  return count;
};

describe('the fixture corpus compiles the same after a rich round trip', () => {
  test('the corpus is the full fixture set', () => expect(cases.length).toBe(79));

  test.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const written = serializeMarkdown(parseMarkdown(c.markdown));
    expect(outcome(written, c.assets)).toEqual(outcome(c.markdown, c.assets));
    for (const text of findingText(c.markdown, c.assets)) expect(written).toContain(text);
    // A second round trip writes the same bytes.
    expect(serializeMarkdown(parseMarkdown(written))).toBe(written);
  });

  // Guards against a vacuous pass: compiling fixtures go through the real serializer, not a literal copy.
  test.each(cases.filter((c) => c.html !== undefined).map((c) => [c.name, c] as const))('%s is fully editable in Write mode', (_name, c) => {
    expect(literalBlocks(c.markdown)).toBe(0);
  });
});

// One keystroke in a random block of each fixture: publishing must make of it what the same
// keystroke typed into the source makes, and every finding elsewhere keeps its source.
describe('a real edit in each fixture changes only the block it was made in', () => {
  test.each(cases.map((c, i) => [c.name, c, i] as const))('%s', (_name, c, i) => {
    const r = random(i + 1);
    for (let attempt = 0; attempt < 3; attempt++) {
      const edit = editRandomText(c.markdown, r);
      if (!edit) return;
      expect(outcomeOf(edit.written, c.assets)).toEqual(outcomeOf(edit.expected, c.assets));
      for (const text of untouchedFindingText(edit.expected, c.assets, edit.at)) expect(edit.written).toContain(text);
    }
  });
});
