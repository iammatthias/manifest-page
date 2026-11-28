import { describe, expect, test } from 'bun:test';
import { analyzeSource, inlineAnalysis, isPrepared, prepareSource, workerAnalysis } from '../src/markdown/analysis';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { selectionIn } from '../src/markdown/caret';
import { known } from '../src/markdown/memo';
import { readMarkdown } from '../src/markdown/parse';
import { schema } from '../src/markdown/schema';
import { findUnsupportedSyntax } from '../src/markdown/unsupported';
import type { AnalysisOutcome, AnalysisService } from '../src/services';
import { DraftSession } from '../src/state/session';
import { ManualScheduler, ScriptedDrafts, draft } from './fakes';

const PROSE = 'A quiet morning at the small press. We folded paper and read the stories aloud.\n\n';
const fit = (unit: string, length: number) => unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
/** A source unique to the test, so the memo has never seen it. */
let counter = 0;
const fresh = (body: string) => `Draft ${++counter} ${Math.random()}\n\n${body}`;

/** An analysis service the test answers by hand. */
function manualAnalysis() {
  const pending: Array<{ markdown: string; resolve: (outcome: AnalysisOutcome) => void; signal: AbortSignal }> = [];
  const service: AnalysisService = {
    analyze: (markdown, signal) =>
      new Promise((resolve, reject) => {
        pending.push({ markdown, resolve, signal });
        signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')));
      }),
  };
  const answer = async () => {
    const next = pending.shift()!;
    next.resolve(analyzeSource(next.markdown));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  return { service, pending, answer };
}

function session(markdown: string, analysis: AnalysisService) {
  const scheduler = new ManualScheduler();
  const drafts = new ScriptedDrafts(draft(markdown));
  return { scheduler, session: new DraftSession(drafts.stored, drafts, { scheduler, now: () => scheduler.now, analysis }) };
}

describe('reading a source off the page thread', () => {
  test('prepareSource leaves the findings and the document ready for the synchronous calls', async () => {
    const markdown = fresh(`${fit(PROSE, 20_000)}<b>x</b>\n`);
    expect(isPrepared(markdown)).toBe(false);
    await prepareSource(markdown, inlineAnalysis, new AbortController().signal);
    expect(isPrepared(markdown)).toBe(true);
    expect(parseMarkdown(markdown).eq(readMarkdown(markdown).doc)).toBe(true);
    expect(findUnsupportedSyntax(markdown).map((finding) => finding.kind)).toEqual(['raw-html', 'raw-html']);
  });

  test('a source over the budget is one literal block, never parsed, with a finding that says why', () => {
    const markdown = 'a'.repeat(1_048_577);
    const doc = parseMarkdown(markdown);
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild!.type).toBe(schema.nodes.literal_block);
    expect(findUnsupportedSyntax(markdown).map((finding) => finding.kind)).toEqual(['too-complex']);
    expect(serializeMarkdown(doc)).toBe(`${markdown}\n`);
  });

  test('a source that takes longer than the deadline stays literal (real Worker)', async () => {
    const analysis = workerAnalysis(() => new Worker(new URL('../src/markdown/analysis-worker.ts', import.meta.url).href), 300);
    const slow = fresh(fit('a]', 60_000));
    await prepareSource(slow, analysis, new AbortController().signal);
    expect(parseMarkdown(slow).firstChild!.type).toBe(schema.nodes.literal_block);
    expect(findUnsupportedSyntax(slow)[0]!.kind).toBe('too-complex');
  }, 20_000);

  test('the Worker returns the same document as reading on the page (real Worker)', async () => {
    const analysis = workerAnalysis(() => new Worker(new URL('../src/markdown/analysis-worker.ts', import.meta.url).href));
    const markdown = fresh(`# Title\n\n${fit(PROSE, 30_000)}- one\n- *two* [x](https://example.com)\n\n> quote &amp; more\n`);
    await prepareSource(markdown, analysis, new AbortController().signal);
    const expected = readMarkdown(markdown);
    expect(parseMarkdown(markdown).eq(expected.doc)).toBe(true);
    expect(known.get(markdown)!.spans).toEqual(expected.spans);
  }, 20_000);

  test('aborting a read rejects and keeps nothing', async () => {
    const { service } = manualAnalysis();
    const abort = new AbortController();
    const markdown = fresh('text\n');
    const reading = prepareSource(markdown, service, abort.signal);
    abort.abort();
    await expect(reading).rejects.toThrow();
    expect(isPrepared(markdown)).toBe(false);
  });
});

describe('the session waits for a read instead of parsing on the page', () => {
  test('open reads the draft before the session decides its mode', async () => {
    const manual = manualAnalysis();
    const markdown = fresh('x <!-- c --> y\n');
    const drafts = new ScriptedDrafts(draft(markdown));
    const opening = DraftSession.open(drafts.stored, drafts, { scheduler: new ManualScheduler(), analysis: manual.service });
    expect(manual.pending.map((p) => p.markdown)).toEqual([markdown]);
    await manual.answer();
    expect((await opening).state.mode.kind).toBe('confirmingWrite');
  });

  test('entering Write after a source edit reads first, then changes mode', async () => {
    const manual = manualAnalysis();
    const markdown = fresh('one\n');
    await prepareSource(markdown, inlineAnalysis, new AbortController().signal);
    const { session: s } = session(markdown, manual.service);
    s.requestMode('source');
    s.edit(`${markdown}two\n`, { mode: 'source', anchor: 0, head: 0 }, 'typing');
    s.requestMode('write');
    expect(s.state.mode).toEqual({ kind: 'editing', mode: 'source' });
    expect(s.state.reading).toBe(true);
    await manual.answer();
    expect(s.state.mode).toEqual({ kind: 'editing', mode: 'write' });
    expect(s.state.reading).toBe(false);
  });

  test('typing during the read for Write reads the newer text before changing mode', async () => {
    const manual = manualAnalysis();
    const markdown = fresh('one\n');
    await prepareSource(markdown, inlineAnalysis, new AbortController().signal);
    const { session: s } = session(markdown, manual.service);
    s.requestMode('source');
    s.edit(`${markdown}a\n`, { mode: 'source', anchor: 0, head: 0 }, 'typing');
    s.requestMode('write');
    s.edit(`${markdown}ab\n`, { mode: 'source', anchor: 0, head: 0 }, 'typing');
    await manual.answer();
    expect(s.state.mode.kind).toBe('editing');
    expect(manual.pending.map((p) => p.markdown)).toEqual([`${markdown}ab\n`]);
    await manual.answer();
    expect(s.state.mode).toEqual({ kind: 'editing', mode: 'write' });
  });

  test('undo into Write waits for the read; typing first cancels it and keeps the history', async () => {
    const manual = manualAnalysis();
    const markdown = fresh('one\n');
    await prepareSource(markdown, inlineAnalysis, new AbortController().signal);
    const { session: s } = session(markdown, manual.service);
    s.requestMode('source');
    s.edit(`${markdown}two\n`, { mode: 'source', anchor: 0, head: 0 }, 'structure');
    s.requestMode('write');
    await manual.answer();
    // The first source is prepared; make the undo target unknown to force a read.
    s.edit(`${markdown}two\nthree\n`, { mode: 'write', anchor: 1, head: 1 }, 'structure');
    const target = `${markdown}two\n`;
    known.add(target, { doc: undefined, spans: undefined, blocks: undefined });
    s.undo({ mode: 'write', anchor: 1, head: 1 });
    expect(s.state.markdown).toBe(`${markdown}two\nthree\n`);
    expect(s.state.reading).toBe(true);
    s.edit(`${markdown}two\nthree!\n`, { mode: 'write', anchor: 1, head: 1 }, 'structure');
    expect(s.state.reading).toBe(false);
    // The cancelled undo moved nothing: undo now goes back one edit.
    known.add(`${markdown}two\nthree\n`, readMarkdown(`${markdown}two\nthree\n`));
    s.undo({ mode: 'write', anchor: 1, head: 1 });
    expect(s.state.markdown).toBe(`${markdown}two\nthree\n`);
  });

  test('findings while correcting source are read after typing pauses', async () => {
    const manual = manualAnalysis();
    const markdown = fresh('x <!-- c --> y\n');
    await prepareSource(markdown, inlineAnalysis, new AbortController().signal);
    const { session: s, scheduler } = session(markdown, manual.service);
    expect(s.state.mode.kind).toBe('confirmingWrite');
    s.edit(markdown.replace('<!-- c -->', 'c'), { mode: 'source', anchor: 0, head: 0 }, 'typing');
    expect(manual.pending).toEqual([]);
    scheduler.advance(300);
    expect(manual.pending.length).toBe(1);
    await manual.answer();
    expect(s.state.mode).toEqual({ kind: 'editing', mode: 'source' });
  });
});

describe('a large draft written in Write mode', () => {
  test('reads back as the very document that wrote it, and the caret maps by block', () => {
    const doc = readMarkdown(fresh(`# Head\n\n${fit(PROSE, 40_000)}- a &amp; b\n- **c**\n`)).doc;
    const markdown = serializeMarkdown(doc);
    expect(markdown.length).toBeGreaterThan(16_384);
    expect(parseMarkdown(markdown)).toBe(doc);
    // Positions inside text: between two blocks either neighbour's edge is a right answer.
    const positions = Array.from({ length: Math.floor(doc.content.size / 97) }, (_, i) => 1 + i * 97).filter((pos) => {
      const $pos = doc.resolve(pos);
      return $pos.parent.isTextblock && $pos.parentOffset > 0 && $pos.parentOffset < $pos.parent.content.size;
    });
    const map = () => positions.map((pos) => selectionIn(markdown, { mode: 'write', anchor: pos, head: pos }, 'source').head);
    const viaBlocks = map();
    const reference = readMarkdown(markdown);
    known.add(markdown, { doc: reference.doc, spans: reference.spans, blocks: undefined });
    expect(viaBlocks).toEqual(map());
  });
});

describe('undo in a large draft written in Write mode', () => {
  test('goes back without a read: the earlier document was kept when it was written', async () => {
    const manual = manualAnalysis();
    const markdown = fresh(fit(PROSE, 40_000));
    await prepareSource(markdown, inlineAnalysis, new AbortController().signal);
    const { session: s } = session(markdown, manual.service);
    expect(s.state.mode).toEqual({ kind: 'editing', mode: 'write' });
    const doc = parseMarkdown(markdown);
    const typed = (text: string, from: typeof doc) => from.copy(from.content.replaceChild(0, from.child(0).copy(from.child(0).content.addToEnd(schema.text(text)))));
    const first = typed('a', doc);
    s.edit(serializeMarkdown(first), { mode: 'write', anchor: 1, head: 1 }, 'structure');
    const second = typed('b', first);
    s.edit(serializeMarkdown(second), { mode: 'write', anchor: 1, head: 1 }, 'structure');
    s.undo({ mode: 'write', anchor: 1, head: 1 });
    expect(manual.pending).toEqual([]);
    expect(s.state.reading).toBe(false);
    expect(s.state.markdown).toBe(serializeMarkdown(first));
    expect(parseMarkdown(s.state.markdown)).toBe(first);
  });
});

describe('a Worker that fails on a source', () => {
  test('leaves the source literal instead of reading it on the page', async () => {
    const failing: AnalysisService = { analyze: async () => ({ kind: 'failed' }) };
    const markdown = fresh('a\\]'.repeat(100));
    await prepareSource(markdown, failing, new AbortController().signal);
    expect(parseMarkdown(markdown).firstChild!.type).toBe(schema.nodes.literal_block);
    expect(findUnsupportedSyntax(markdown)[0]!.kind).toBe('too-complex');
  });
});
