import { describe, expect, test } from 'bun:test';
import { compileMarkdown } from '@manifest/content';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import { findUnsupportedSyntax } from '../src/markdown/unsupported';
import { editRandomText, outcome as editOutcomeOf, untouchedFindingText } from './edit';
import { HASH, blockContent, meaning, random, sourceBlocks } from './generate';

const editOutcome = (markdown: string) => editOutcomeOf(markdown, [HASH]);

const { nodes } = schema;

function outcome(markdown: string) {
  const compiled = compileMarkdown(markdown, [HASH]);
  if (compiled.ok) return { html: compiled.html };
  return { findings: compiled.diagnostics.map((d) => [d.code, d.code === 'unsupported-syntax' ? d.construct : null]) };
}

describe('generated Markdown compiles the same after a rich round trip', () => {
  const CASES = 800;
  test(`${CASES} generated sources`, () => {
    // Guards against a vacuous pass: most blocks must go through the serializer, not stay literal.
    let blocks = 0;
    let literal = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const source = sourceBlocks(random(seed), 0);
      const doc = parseMarkdown(source);
      doc.forEach((node) => {
        // Reference definitions kept beside a literal block are references, not content.
        if (node.type === nodes.literal_block && /^\s*\[[^\]]+\]:/.test(node.attrs['source']) && !/\n\s*\n(?!\s*\[)/.test(node.attrs['source'])) return;
        blocks++;
        if (node.type === nodes.literal_block) literal++;
      });
      const written = serializeMarkdown(doc);
      const context = `seed ${seed}: ${JSON.stringify(source)} -> ${JSON.stringify(written)}`;
      expect(outcome(written), context).toEqual(outcome(source));
      expect(serializeMarkdown(parseMarkdown(written)), context).toBe(written);
    }
    console.info(`generated sources: ${blocks - literal} of ${blocks} top-level blocks editable in Write mode`);
    expect((blocks - literal) / blocks).toBeGreaterThan(0.55);
  }, 60_000);
});

// Documents as Write mode can make them: any marks on any text, breaks anywhere, any nesting.
describe('documents built in Write mode keep their meaning when saved as Markdown', () => {
  const CASES = 800;
  test(`${CASES} generated documents`, () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const doc = nodes.doc.create(null, blockContent(random(seed), 0, 1 + random(seed).int(4)));
      const written = serializeMarkdown(doc);
      const again = parseMarkdown(written);
      const context = `seed ${seed}: ${JSON.stringify(written)}`;
      expect(findUnsupportedSyntax(written), context).toEqual([]);
      let literal = 0;
      again.descendants((node) => void (node.type === nodes.literal_block && literal++));
      expect(literal, context).toBe(0);
      expect(meaning(again), context).toEqual(meaning(doc));
      // Writing is stable once read back. (Inside a quote micromark can loosen a nested list
      // once, so the second write may differ in list spacing only; the third never does.)
      const settled = serializeMarkdown(again);
      expect(serializeMarkdown(parseMarkdown(settled)), context).toBe(settled);
    }
  }, 60_000);
});

describe('a real edit changes only the block it was made in', () => {
  const CASES = 800;
  test(`${CASES} generated sources, one keystroke in a random block`, () => {
    let edits = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const r = random(seed + 10_000);
      const source = sourceBlocks(r, 0);
      const edit = editRandomText(source, r);
      if (!edit) continue;
      edits++;
      const context = `seed ${seed}: ${JSON.stringify(source)} at ${edit.at} -> ${JSON.stringify(edit.written)}`;
      expect(editOutcome(edit.written), context).toEqual(editOutcome(edit.expected));
      for (const text of untouchedFindingText(edit.expected, [HASH], edit.at)) expect(edit.written, context).toContain(text);
    }
    expect(edits).toBeGreaterThan(CASES / 3);
  }, 60_000);
});

// Short documents of definitions, footnotes, lists with wide markers and indented blocks, the
// shapes whose neighbours a rich edit used to move (the review's F1 and F2).
describe('a real edit keeps definitions and list boundaries it did not touch', () => {
  const FRAGMENTS = ['[^a]: note', '[r]: https://example.com', '  [r]: https://example.com', '+  a', '-   b\n-   c', '1.  one', '  *a*_b_', '*a*_b_', '  # *a*_b_', 'text [r]', '> quote', 'Editing words'];
  test('2000 composed documents, one keystroke in a random block', () => {
    let edits = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const r = random(seed + 20_000);
      const source = Array.from({ length: 2 + r.int(4) }, () => r.pick(FRAGMENTS)).join(r.pick(['\n\n', '\n\n\n']));
      const edit = editRandomText(source, r);
      if (!edit) continue;
      edits++;
      const context = `seed ${seed}: ${JSON.stringify(source)} at ${edit.at} -> ${JSON.stringify(edit.written)}`;
      expect(editOutcome(edit.written), context).toEqual(editOutcome(edit.expected));
      for (const text of untouchedFindingText(edit.expected, [HASH], edit.at)) expect(edit.written, context).toContain(text);
    }
    expect(edits).toBeGreaterThan(1000);
  }, 60_000);
});
