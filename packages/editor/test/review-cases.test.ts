import { describe, expect, test } from 'bun:test';
import { EditorState, TextSelection } from 'prosemirror-state';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import cases from './fixtures/review-appendix-a.json';
import { outcome } from './edit';
import { HASH } from './generate';

const result = (markdown: string) => outcome(markdown, [HASH]);

// The conformance review's Appendix A: every source whose meaning a rich round trip or an
// unrelated edit changed (footnote definitions lost, list boundaries moved).
describe('the review’s round-trip counterexamples keep their meaning', () => {
  test.each(cases.map((c) => [c.name, c.source] as const))('%s: round trip', (_name, source) => {
    expect(result(serializeMarkdown(parseMarkdown(source)))).toEqual(result(source));
  });

  test.each(cases.filter((c) => c.source.endsWith('Editing')).map((c) => [c.name, c.source] as const))('%s: typing in the last paragraph', (_name, source) => {
    const doc = parseMarkdown(source);
    const state = EditorState.create({ doc, selection: TextSelection.atEnd(doc) });
    const written = serializeMarkdown(state.apply(state.tr.insertText('!')).doc);
    expect(result(written)).toEqual(result(`${source}!`));
  });
});
