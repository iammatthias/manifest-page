// The author service compiles only through its injected compiler, and draft saves never wait for it.
import { describe, expect, test } from 'bun:test';
import type { CompileOutcome } from '../src';
import { compileWithin } from '../src/compile';
import { compileInProcess } from '../src/in-process';
import { world } from './harness';

/** A compiler that records its calls and never finishes, like a Worker stuck on a hostile draft. */
function stuckCompiler() {
  const calls: string[] = [];
  const aborted: boolean[] = [];
  const compile = (markdown: string, _assets: readonly string[], signal: AbortSignal) => {
    calls.push(markdown);
    signal.addEventListener('abort', () => aborted.push(true));
    return new Promise<CompileOutcome>(() => {});
  };
  return { compile, calls, aborted };
}

describe('draft operations do not compile', () => {
  test('draft.create, draft.write and draft.read return while a compile would never finish', async () => {
    const stuck = stuckCompiler();
    const w = await world({ compile: stuck.compile });
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, '# One');
    const written = await w.data('draft.write', {
      projectId: w.projectId,
      draftId: draft.id,
      expectedRevision: draft.revision,
      title: 'One',
      markdown: '# One\n\n<b>raw</b>',
    });
    const read = await w.data('draft.read', { projectId: w.projectId, draftId: draft.id });
    expect(read.draft.markdown).toBe('# One\n\n<b>raw</b>');
    expect(written.draft.revision).toBe(read.draft.revision);
    expect(stuck.calls).toEqual([]);
  });

  test('a draft over the source budget is saved and reported without compiling', async () => {
    const stuck = stuckCompiler();
    const w = await world({ compile: stuck.compile });
    const publication = await w.publication();
    const markdown = `${'>'.repeat(40)} deep`;
    const created = await w.data('draft.create', { projectId: w.projectId, publicationId: publication.publicationId, expectedRevision: (await w.data('publisher.read', { projectId: w.projectId })).projectRevision, title: 'Deep', markdown });
    expect(created.draft.markdown).toBe(markdown);
    expect(created.diagnostics.map((d) => d.code)).toEqual(['limit-exceeded']);
    expect(stuck.calls).toEqual([]);
  });
});

describe('edition.prepare uses the injected compiler', () => {
  test('a compile that times out is a retryable PROCESSING_LIMIT', async () => {
    const w = await world({ compile: async () => ({ kind: 'timed-out' }) });
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId);
    const error = await w.error('edition.prepare', {
      projectId: w.projectId,
      draftId: draft.id,
      expectedRevision: draft.revision,
      selection: { publications: [], featuredEditionId: null, newEdition: { position: 'last', featured: false }, includeExistingSources: false },
      includeSource: false,
      outputFormat: 'url',
    });
    expect(error).toMatchObject({ code: 'PROCESSING_LIMIT', retryable: true, limitDetails: { allowed: 10_000, unit: 'milliseconds' } });
  });

  test('a compiler that cannot start is an internal error, not a blocker', async () => {
    const w = await world({ compile: async () => ({ kind: 'unavailable' }) });
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId);
    const prepared = await w.call('edition.prepare', {
      projectId: w.projectId,
      draftId: draft.id,
      expectedRevision: draft.revision,
      selection: { publications: [], featuredEditionId: null, newEdition: { position: 'last', featured: false }, includeExistingSources: false },
      includeSource: false,
      outputFormat: 'url',
    });
    expect(prepared).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR', retryable: true } });
  });

  test('prepare compiles the stored draft text exactly once', async () => {
    const calls: string[] = [];
    const w = await world({ compile: (markdown, assets, signal) => (calls.push(markdown), compileInProcess(markdown, assets, signal)) });
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, '# Issue\n\nText.');
    expect((await w.prepare(draft.id)).state).toBe('ready');
    expect(calls).toEqual(['# Issue\n\nText.']);
  });
});

test('draft.write completes while edition.prepare waits on the compiler', async () => {
  let started!: () => void;
  const compiling = new Promise<void>((resolve) => (started = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const w = await world({
    compile: async (markdown, assets, signal) => {
      started();
      await released;
      return compileInProcess(markdown, assets, signal);
    },
  });
  const publication = await w.publication();
  const draft = await w.draft(publication.publicationId, '# Issue\n\nText.');
  const preparing = w.prepare(draft.id);
  await compiling;
  const written = await w.data('draft.write', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, title: 'Issue', markdown: '# Issue\n\nMore.' });
  expect(written.draft.revision).toBe(draft.revision + 1);
  release();
  expect((await preparing).state).toBe('ready');
});

describe('compileWithin', () => {
  test('stops a compiler that never settles at the deadline and aborts its signal', async () => {
    const stuck = stuckCompiler();
    const started = performance.now();
    const outcome = await compileWithin(stuck.compile, 'x', [], 50);
    expect(outcome).toEqual({ kind: 'timed-out' });
    expect(stuck.aborted).toEqual([true]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  test('a compiler that rejects when aborted, as the Worker client does, still reports the timeout', async () => {
    const rejecting = (_m: string, _a: readonly string[], signal: AbortSignal) =>
      new Promise<CompileOutcome>((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError'))));
    expect(await compileWithin(rejecting, 'x', [], 20)).toEqual({ kind: 'timed-out' });
  });

  test('passes a finished compile through', async () => {
    const outcome = await compileWithin(compileInProcess, '# a', [], 1_000);
    expect(outcome).toMatchObject({ kind: 'compiled', result: { ok: true } });
  });
});
