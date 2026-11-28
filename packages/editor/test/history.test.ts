import { describe, expect, test } from 'bun:test';
import { type EditKind, type EditorSelection, editKindForInput } from '../src/state/history';
import { DraftSession } from '../src/state/session';
import { ManualScheduler, ScriptedDrafts, draft } from './fakes';

const at = (mode: 'write' | 'source', anchor: number, head = anchor): EditorSelection => ({ mode, anchor, head });

function open(markdown: string) {
  const scheduler = new ManualScheduler();
  const drafts = new ScriptedDrafts(draft(markdown));
  const session = new DraftSession(drafts.stored, drafts, { scheduler, now: () => scheduler.now });
  return { scheduler, drafts, session };
}

describe('undo and redo restore content and selection through each kind of edit and mode change', () => {
  // Each step: the edit, where the caret was just before it, its kind, and a mode change first.
  const steps: Array<{ markdown: string; before: EditorSelection; kind: EditKind; mode?: 'write' | 'source' }> = [
    { markdown: 'One **two**\n', before: at('write', 5, 8), kind: 'format' },
    { markdown: 'One **two**\n\nPasted text.\n', before: at('write', 9), kind: 'paste' },
    { markdown: '- One **two**\n\nPasted text.\n', before: at('source', 0), kind: 'structure', mode: 'source' },
    { markdown: '- One **two**\n\nPasted text, typed.\n', before: at('source', 27), kind: 'typing' },
    { markdown: '- One **two**\n\n## Pasted text, typed.\n', before: at('write', 12), kind: 'format', mode: 'write' },
  ];

  test('every step undoes to the content and caret before it, and redoes forward', () => {
    const { session } = open('One two\n');
    const history = [{ markdown: 'One two\n' }];
    for (const step of steps) {
      if (step.mode) session.requestMode(step.mode);
      session.edit(step.markdown, step.before, step.kind);
      history.push({ markdown: step.markdown });
    }
    for (let i = steps.length - 1; i >= 0; i--) {
      session.undo(at('write', 1));
      expect(session.state.markdown).toBe(history[i]!.markdown);
      expect(session.state.restore.selection).toEqual(steps[i]!.before);
    }
    expect(session.state.canUndo).toBe(false);
    for (const step of steps) session.redo(at('source', 0));
    expect(session.state.markdown).toBe(steps.at(-1)!.markdown);
    expect(session.state.canRedo).toBe(false);
  });

  test('typing in different modes never merges into one step', () => {
    const { session } = open('a\n');
    session.edit('ab\n', at('write', 2), 'typing');
    session.requestMode('source');
    session.edit('abc\n', at('source', 2), 'typing');
    session.undo(at('source', 3));
    expect(session.state.markdown).toBe('ab\n');
  });

  test('a source rewrite outside the editors (keep as text, a local image) is one undo step', () => {
    const { session } = open('Hello <b>x</b>\n');
    session.confirmConversion();
    session.replaceSource('Hello \\<b>x\\</b>\n', at('write', 3));
    expect(session.state.markdown).toBe('Hello \\<b>x\\</b>\n');
    expect(session.state.restore.version).toBe(1);
    session.undo(at('write', 3));
    expect(session.state.markdown).toBe('Hello <b>x</b>\n');
    expect(session.state.restore.selection).toEqual(at('write', 3));
  });

  test('keeping the last finding as text closes the conversion question', () => {
    const { session } = open('Hello <b>x</b>\n');
    expect(session.state.mode.kind).toBe('confirmingWrite');
    session.replaceSource('Hello \\<b>x\\</b>\n', at('source', 0));
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'source' });
  });

});

describe('Markdown source edits are classified for undo by their input type', () => {
  test.each([
    ['insertFromPaste', 'paste'],
    ['insertFromPasteAsQuotation', 'paste'],
    ['insertFromDrop', 'paste'],
    ['deleteByCut', 'structure'],
    ['deleteByDrag', 'structure'],
    ['insertText', 'typing'],
    ['deleteContentBackward', 'typing'],
    ['insertLineBreak', 'typing'],
  ] as const)('%s', (inputType, kind) => expect(editKindForInput(inputType)).toBe(kind));
});
