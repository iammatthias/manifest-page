import type { Diagnostic as ContentDiagnostic } from '@manifest/content';
import type { Node } from 'prosemirror-model';
import type { AnalysisOutcome, AnalysisService } from '../services';
import { known } from './memo';
import { readMarkdown, wholeLiteral } from './parse';
import { writeInSteps } from './serialize';
import { schema } from './schema';
import { compilerDiagnostics, refusal } from './unsupported';

/** How long a Worker may read one source, as the bundle-processing ceiling in policy.json. */
export const ANALYSIS_DEADLINE_MS = 10_000;

/** Everything Write mode needs from a source, as data a Worker can post. */
export function analyzeSource(markdown: string): AnalysisOutcome {
  const diagnostics = compilerDiagnostics(markdown);
  const parsed = readMarkdown(markdown, diagnostics);
  return { kind: 'read', diagnostics, refused: refusal(markdown), doc: parsed.doc.toJSON(), spans: parsed.spans };
}

/**
 * One message of an outcome. A megabyte of document arrives as many small messages, so receiving
 * it never holds the page for long: each message is decoded as a task of its own.
 */
export type OutcomePart =
  | { part: 'whole'; outcome: AnalysisOutcome }
  | { part: 'head'; diagnostics: readonly ContentDiagnostic[]; refused: ContentDiagnostic | null }
  | { part: 'blocks'; content: unknown[] }
  | { part: 'spans'; spans: AnalysisOutcomeRead['spans'] }
  | { part: 'end' };

type AnalysisOutcomeRead = Extract<AnalysisOutcome, { kind: 'read' }>;

/** Blocks or spans per message. */
const PART_SIZE = 500;

export function postInParts(outcome: AnalysisOutcome, post: (part: OutcomePart) => void): void {
  if (outcome.kind !== 'read') return post({ part: 'whole', outcome });
  post({ part: 'head', diagnostics: outcome.diagnostics, refused: outcome.refused });
  const content = ((outcome.doc as { content?: unknown[] }).content ?? []) as unknown[];
  for (let i = 0; i < content.length; i += PART_SIZE) post({ part: 'blocks', content: content.slice(i, i + PART_SIZE) });
  for (let i = 0; i < outcome.spans.length; i += PART_SIZE * 4) post({ part: 'spans', spans: outcome.spans.slice(i, i + PART_SIZE * 4) });
  post({ part: 'end' });
}

/** Reads on the page thread: for tests, and for hosts without Workers. */
export const inlineAnalysis: AnalysisService = {
  analyze: async (markdown, signal) => {
    if (signal.aborted) throw new DOMException('Analysis cancelled', 'AbortError');
    return analyzeSource(markdown);
  },
};

/**
 * An AnalysisService over a fresh Worker per source, stopped when the result arrives, when the
 * caller aborts, or at the deadline. `spawn` constructs the Worker from the engine's module
 * `markdown/analysis-worker.ts`, which the host's bundler serves from its own origin.
 */
export function workerAnalysis(spawn: () => Worker, deadline = ANALYSIS_DEADLINE_MS): AnalysisService {
  return {
    analyze: (markdown, signal) =>
      new Promise<AnalysisOutcome>((resolve, reject) => {
        if (signal.aborted) return reject(new DOMException('Analysis cancelled', 'AbortError'));
        let worker: Worker;
        try {
          worker = spawn();
        } catch {
          return resolve({ kind: 'unavailable' });
        }
        const finish = (settle: () => void) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          worker.terminate();
          settle();
        };
        const onAbort = () => finish(() => reject(new DOMException('Analysis cancelled', 'AbortError')));
        const timer = setTimeout(() => finish(() => resolve({ kind: 'timed-out' })), deadline);
        let head: Extract<OutcomePart, { part: 'head' }> | null = null;
        const content: unknown[] = [];
        const spans: AnalysisOutcomeRead['spans'][number][] = [];
        worker.addEventListener('message', ({ data }: MessageEvent<OutcomePart>) => {
          if (data.part === 'whole') finish(() => resolve(data.outcome));
          else if (data.part === 'head') head = data;
          else if (data.part === 'blocks') for (const block of data.content) content.push(block);
          else if (data.part === 'spans') for (const span of data.spans) spans.push(span);
          else if (head) {
            const { diagnostics, refused } = head;
            finish(() => resolve({ kind: 'read', diagnostics, refused, doc: { type: 'doc', content }, spans }));
          }
        });
        // A Worker that started and then threw failed on this source; reading it on the page would too, or freeze.
        worker.addEventListener('error', () => finish(() => resolve({ kind: 'failed' })));
        signal.addEventListener('abort', onAbort, { once: true });
        worker.postMessage(markdown);
      }),
  };
}

/** Whether Write mode can show this source, and map the caret over it, without reading it. */
export function hasDocument(markdown: string): boolean {
  const entry = known.get(markdown);
  return !!entry?.doc && (!!entry.spans || !!entry.blocks);
}

/** Whether Write mode can open this source, findings included, without reading it on the page. */
export function isPrepared(markdown: string): boolean {
  return hasDocument(markdown) && !!known.get(markdown)!.diagnostics;
}

/** The finding for a source that took longer than the deadline to read, or that the reader failed on. */
export function timedOut(markdown: string, failed = false): ContentDiagnostic {
  const lines = markdown.split(/\r\n|\r|\n/);
  return {
    code: 'limit-exceeded',
    message: failed ? 'Writing could not read this draft. Use Markdown.' : 'This draft took too long to read. Use Markdown.',
    action: 'edit-source',
    range: { start: { line: 1, column: 1, offset: 0 }, end: { line: lines.length, column: lines.at(-1)!.length + 1, offset: markdown.length } },
  };
}

/**
 * Reads a source off the page thread and keeps the result, so the synchronous calls Write mode
 * makes next (`findUnsupportedSyntax`, `parseMarkdown`, the caret mapping) find it ready. The
 * document is rebuilt from JSON a few blocks at a time, yielding to the page between them.
 * Rejects with an AbortError when `signal` aborts.
 *
 * `unavailable` means the service could not start (no Worker on this host): nothing was read, and
 * asking again gives the same answer, so the caller reads on the page instead.
 */
export type Prepared = 'prepared' | 'unavailable';

export async function prepareSource(markdown: string, service: AnalysisService, signal: AbortSignal): Promise<Prepared> {
  if (isPrepared(markdown)) return 'prepared';
  const outcome = await service.analyze(markdown, signal);
  if (outcome.kind === 'unavailable') return 'unavailable';
  if (outcome.kind === 'timed-out' || outcome.kind === 'failed') {
    const refused = timedOut(markdown, outcome.kind === 'failed');
    known.add(markdown, { diagnostics: [refused], refused, ...wholeLiteral(markdown), blocks: undefined });
    return 'prepared';
  }
  const doc = await fromJSON(outcome.doc, signal);
  known.add(markdown, { diagnostics: outcome.diagnostics, refused: outcome.refused, doc, spans: outcome.spans, blocks: undefined });
  // The first keystroke would otherwise write every block at once.
  await warmWriter(doc, signal);
  return 'prepared';
}

async function warmWriter(doc: Node, signal: AbortSignal): Promise<void> {
  const steps = writeInSteps(doc);
  let started = performance.now();
  while (!steps.next().done) {
    if (performance.now() - started > SLICE_MS) {
      await yieldToPage();
      if (signal.aborted) return;
      started = performance.now();
    }
  }
}

/** A slice of page time: rebuilding stops to let input through after this long. */
const SLICE_MS = 8;

async function fromJSON(json: unknown, signal: AbortSignal): Promise<Node> {
  const children = ((json as { content?: unknown[] }).content ?? []) as unknown[];
  const built: Node[] = [];
  let started = performance.now();
  for (const child of children) {
    built.push(schema.nodeFromJSON(child));
    if (performance.now() - started > SLICE_MS) {
      await yieldToPage();
      if (signal.aborted) throw new DOMException('Analysis cancelled', 'AbortError');
      started = performance.now();
    }
  }
  return schema.nodes.doc.create(null, built);
}

/** Lets pending input and rendering run before continuing. */
function yieldToPage(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });
}
