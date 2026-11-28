// The editor engine as Write mode drives it, on a bare page, for the page-thread benchmark.
// Built twice by bench.ts: against this checkout and against the base commit. Newer APIs are
// looked up by name, so the same file builds against both.
import { htmlToMarkdown, keepAsLiteral } from '@manifest/content';
import { EditorState, Selection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import * as adapter from '../../src/markdown/adapter';
import * as plugins from '../../src/rich/plugins';
import type { Draft, DraftId, DraftService, Revision } from '../../src/services';
import * as sessionModule from '../../src/state/session';

const engine = { ...adapter, ...plugins, ...sessionModule } as Record<string, any>;

const drafts: DraftService = {
  load: async () => {
    throw new Error('unused');
  },
  save: async (_id, _content, expected) => ({ kind: 'saved', revision: (expected + 1) as Revision }),
  create: async () => {
    throw new Error('unused');
  },
  list: async () => [],
};

/**
 * The longest stretch the page thread went without answering a message, while `work` ran. A
 * MessageChannel ping-pong answers within a millisecond on an idle thread, so the gap is the
 * longest task: synchronous work cannot hide from it, and work moved off the thread does not count.
 */
async function longestBlock<T>(work: () => Promise<T> | T): Promise<{ block: number; total: number; value: T }> {
  const channel = new MessageChannel();
  let last = performance.now();
  let longest = 0;
  let running = true;
  channel.port1.onmessage = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (running) channel.port2.postMessage(0);
  };
  channel.port2.postMessage(0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const start = performance.now();
  last = start;
  longest = 0;
  const value = await work();
  // Let a pending tick land, so a block at the very end is measured too.
  await new Promise((resolve) => setTimeout(resolve, 30));
  running = false;
  longest = Math.max(longest, performance.now() - 30 - last);
  return { block: longest, total: performance.now() - start - 30, value };
}

const analysis = () => {
  // `?sync` measures the engine as today's components call it, without the analysis service.
  if (location.search.includes('sync')) return undefined;
  const create = engine['workerAnalysis'];
  return create ? create(() => new Worker('./analysis-worker.js', { type: 'module' })) : undefined;
};

let view: EditorView | null = null;
let session: any = null;

/**
 * Opens a draft in Write mode in two measured steps: the engine (the session with its findings,
 * and the document) and then ProseMirror's view over it, which is DOM and layout work.
 */
async function open(markdown: string) {
  const host = document.getElementById('host')!;
  view?.destroy();
  const draft: Draft = { id: 'bench' as DraftId, title: 'Bench', markdown, revision: 1 as Revision };
  const service = analysis();
  const engineStep = await longestBlock(async () => {
    session = engine['DraftSession'].open && service ? await engine['DraftSession'].open(draft, drafts, { analysis: service }) : new engine['DraftSession'](draft, drafts);
    const doc = engine['parseMarkdown'](markdown);
    return { doc, mode: session.state.mode.kind as string };
  });
  const { doc } = engineStep.value;
  const viewStep = await longestBlock(() => {
    const callbacks = { undo() {}, redo() {}, openLink() {}, pasted() {}, conversions: () => ({ htmlToMarkdown, keepAsLiteral }), analysis: () => service };
    const state = EditorState.create({ doc, selection: Selection.atStart(doc), plugins: engine['richPlugins'](callbacks) });
    view = new EditorView(host, {
      state,
      dispatchTransaction(tr) {
        const before = view!.state;
        const next = before.apply(tr);
        view!.updateState(next);
        if (tr.docChanged) session.edit(engine['serializeMarkdown'](next.doc), { mode: 'write', anchor: before.selection.anchor, head: before.selection.head }, 'typing');
      },
    });
    return null;
  });
  return {
    block: engineStep.block,
    total: engineStep.total,
    view: { block: viewStep.block, total: viewStep.total },
    value: { mode: engineStep.value.mode, blocks: doc.childCount, literal: countLiteral(doc), prepared: !!engine['isPrepared']?.(markdown) },
  };
}

function countLiteral(doc: any): number {
  let count = 0;
  doc.descendants((node: any) => void (node.type.name === 'literal_block' && count++));
  return count;
}

/** One typed character at the end of the document, or in the middle. */
async function keystroke(where: 'end' | 'middle') {
  const v = view!;
  const doc = v.state.doc;
  const target = where === 'end' ? Selection.atEnd(doc) : Selection.near(doc.resolve(Math.floor(doc.content.size / 2)));
  v.dispatch(v.state.tr.setSelection(target));
  return longestBlock(() => {
    v.dispatch(v.state.tr.insertText('x'));
    return session.state.markdown.length;
  });
}

/** Pastes clipboard HTML at the caret through the editor's own paste handling. */
async function paste(html: string, text: string) {
  const v = view!;
  v.dispatch(v.state.tr.setSelection(TextSelection.atEnd(v.state.doc)));
  const before = v.state.doc.content.size;
  return longestBlock(async () => {
    const event = { clipboardData: { getData: (type: string) => (type === 'text/html' ? html : type === 'text/plain' ? text : ''), types: ['text/html', 'text/plain'] }, preventDefault() {} };
    const handled = v.someProp('handlePaste', (handle: any) => handle(v, event, null));
    // An async paste lands later: wait for the document to change, up to the deadline.
    for (let waited = 0; v.state.doc.content.size === before && waited < 60_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    return { handled: !!handled, grew: v.state.doc.content.size - before };
  });
}

/**
 * Undo of the last keystroke, as the editor does it: the session moves back (after a read, if
 * it needs one) and Write mode rebuilds its state from that Markdown.
 */
async function undo() {
  const v = view!;
  return longestBlock(async () => {
    const before = session.state.markdown;
    session.undo({ mode: 'write', anchor: v.state.selection.anchor, head: v.state.selection.head });
    for (let waited = 0; session.state.markdown === before && waited < 60_000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    const doc = engine['parseMarkdown'](session.state.markdown);
    v.updateState(EditorState.create({ doc, selection: Selection.atEnd(doc), plugins: v.state.plugins }));
    return session.state.markdown.length;
  });
}

/** How long the host converter alone takes on the page for `html`. */
function convertOnly(html: string) {
  const start = performance.now();
  const { markdown } = htmlToMarkdown(html);
  return { ms: performance.now() - start, length: markdown.length };
}

Object.assign(window, { bench: { open, keystroke, paste, undo, convertOnly } });
