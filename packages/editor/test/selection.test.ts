import { describe, expect, test } from 'bun:test';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { selectionInDoc, editorSelectionOf } from '../src/rich/selection';
import { readSourceSelection, type TextSelectionHost, writeSourceSelection } from '../src/source/selection';
import { DraftSession } from '../src/state/session';
import { ManualScheduler, ScriptedDrafts, draft } from './fakes';
import { press, viewOver } from './keyboard';

describe('undo restores a selected block as selected (F8)', () => {
  test('a rule deleted with Backspace comes back selected', () => {
    const markdown = 'one\n\n---\n\ntwo\n';
    const doc = parseMarkdown(markdown);
    const ruleAt = doc.child(0).nodeSize;
    const view = viewOver(doc, NodeSelection.create(doc, ruleAt));
    const before = editorSelectionOf(view.state.selection);
    press(view, 'Backspace');
    expect(serializeMarkdown(view.state.doc)).toBe('one\n\ntwo\n');
    // Undo reloads the earlier Markdown and the selection recorded before the edit.
    const restored = selectionInDoc(parseMarkdown(markdown), before);
    expect(restored).toBeInstanceOf(NodeSelection);
    expect((restored as NodeSelection).node.type.name).toBe('horizontal_rule');
    expect(restored.from).toBe(ruleAt);
  });

  test('a node selection that no longer fits the document falls back to text', () => {
    const doc = parseMarkdown('one\n');
    const restored = selectionInDoc(doc, { mode: 'write', anchor: 1, head: 4, node: true });
    expect(restored).toBeInstanceOf(TextSelection);
  });

  test('through the session: undo gives back the node selection recorded with the edit', () => {
    const drafts = new ScriptedDrafts(draft('one\n\n---\n\ntwo\n'));
    const session = new DraftSession(drafts.stored, drafts, { scheduler: new ManualScheduler() });
    const selected = { mode: 'write' as const, anchor: 5, head: 6, node: true as const };
    session.edit('one\n\ntwo\n', selected, 'structure');
    session.undo({ mode: 'write', anchor: 5, head: 5 });
    expect(session.state.restore.selection).toEqual(selected);
  });
});

/** A textarea's selection model, as the DOM keeps it. */
function textarea(): TextSelectionHost & { direction: string } {
  const host = {
    selectionStart: 0,
    selectionEnd: 0,
    selectionDirection: 'none' as TextSelectionHost['selectionDirection'],
    get direction() {
      return host.selectionDirection ?? 'none';
    },
    setSelectionRange(start: number, end: number, direction: 'forward' | 'backward' | 'none' = 'none') {
      host.selectionStart = start;
      host.selectionEnd = end;
      host.selectionDirection = direction;
    },
  };
  return host;
}

describe('source undo and redo keep a backward selection backward (F9)', () => {
  test('a backward selection is recorded with its head first and put back backward', () => {
    const host = textarea();
    host.setSelectionRange(6, 10, 'backward');
    const recorded = readSourceSelection(host);
    expect(recorded).toEqual({ mode: 'source', anchor: 10, head: 6 });
    host.setSelectionRange(8, 12, 'forward');
    writeSourceSelection(host, recorded);
    expect([host.selectionStart, host.selectionEnd, host.direction]).toEqual([6, 10, 'backward']);
  });

  test('a forward selection stays forward', () => {
    const host = textarea();
    host.setSelectionRange(6, 10, 'forward');
    writeSourceSelection(host, readSourceSelection(host));
    expect([host.selectionStart, host.selectionEnd, host.direction]).toEqual([6, 10, 'forward']);
  });
});
