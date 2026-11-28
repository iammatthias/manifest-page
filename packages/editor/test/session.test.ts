import { describe, expect, test } from 'bun:test';
import { normalizeMarkdown } from '../src/markdown/adapter';
import type { AnalysisService } from '../src/services';
import type { EditorSelection } from '../src/state/history';
import { visibleMode } from '../src/state/mode';
import { DraftSession } from '../src/state/session';
import { ManualScheduler, ScriptedDrafts, draft, rev } from './fakes';

const src = (anchor = 0, head = anchor): EditorSelection => ({ mode: 'source', anchor, head });
const rich = (anchor = 1, head = anchor): EditorSelection => ({ mode: 'write', anchor, head });

function open(markdown: string) {
  const scheduler = new ManualScheduler();
  const drafts = new ScriptedDrafts(draft(markdown));
  const session = new DraftSession(drafts.stored, drafts, { scheduler, now: () => scheduler.now });
  return { scheduler, drafts, session };
}

describe('mode state machine', () => {
  test('a supported draft opens in Write; Source and Preview round trip back to the edit mode', () => {
    const { session } = open('# Hi\n');
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'write' });
    session.requestMode('source');
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'source' });
    session.requestMode('preview');
    expect(session.state.mode).toEqual({ kind: 'previewing', returnTo: 'source' });
    session.requestMode('write');
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'write' });
  });

  test('a draft with unsupported syntax opens in Source with the findings', () => {
    const { session } = open('<div>x</div>\n');
    expect(session.state.mode).toMatchObject({ kind: 'confirmingWrite', returnTo: 'source' });
    expect(visibleMode(session.state.mode)).toBe('source');
  });

  test('switching to Write over unsupported syntax asks first, and cancel stays in Source', () => {
    const { session } = open('plain\n');
    session.requestMode('source');
    session.edit('plain ~~struck~~\n', src(6), 'typing');
    session.requestMode('write');
    expect(session.state.mode).toMatchObject({ kind: 'confirmingWrite', findings: [{ kind: 'strikethrough' }] });
    session.cancelConversion();
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'source' });
  });

  test('cancelling a conversion requested from Preview returns to Preview', () => {
    const { session } = open('plain\n');
    session.requestMode('source');
    session.edit('<b>x</b>\n', src(), 'typing');
    session.requestMode('preview');
    session.requestMode('write');
    expect(session.state.mode).toMatchObject({ kind: 'confirmingWrite', returnTo: 'preview' });
    session.cancelConversion();
    expect(session.state.mode).toEqual({ kind: 'previewing', returnTo: 'source' });
  });

  test('a confirmed conversion is not asked again for the same source', () => {
    const { session } = open('<b>x</b>\n');
    session.confirmConversion();
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'write' });
    session.requestMode('preview');
    session.requestMode('write');
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'write' });
  });
});

describe('source bytes', () => {
  test('mode changes without a rich edit keep the source bytes exactly', async () => {
    const source = 'Title\r\n=====\r\n\r\n* one\r\n* two   \r\n';
    const { drafts, session } = open(source);
    session.requestMode('source');
    session.requestMode('write');
    session.requestMode('preview');
    session.requestMode('write');
    expect(session.state.markdown).toBe(source);
    expect(await session.flush()).toMatchObject({ status: 'saved' });
    expect(drafts.calls).toHaveLength(0);
    expect(drafts.stored.markdown).toBe(source);
  });

  test('a rich edit replaces the source with its normalized form', () => {
    const { session } = open('* one\r\n');
    session.edit(normalizeMarkdown('* one!\r\n'), rich(6), 'typing');
    expect(session.state.markdown).toBe('- one!\n');
  });
});

describe('undo and redo across modes', () => {
  test('one history spans source and rich edits, restoring content and selection', () => {
    const { scheduler, session } = open('a\n');
    session.requestMode('source');
    session.edit('ab\n', src(1), 'typing');
    scheduler.advance(10);
    session.edit('abc\n', src(2), 'typing');
    session.requestMode('write');
    session.edit('**abc**\n', rich(1, 4), 'format');

    session.undo(rich(1, 4));
    expect(session.state.markdown).toBe('abc\n');
    expect(session.state.restore.selection).toEqual(rich(1, 4));
    // The two source keystrokes were one typing group.
    session.undo(rich(1));
    expect(session.state.markdown).toBe('a\n');
    expect(session.state.restore.selection).toEqual(src(1));
    expect(session.state.canUndo).toBe(false);

    session.redo(src(1));
    expect(session.state.markdown).toBe('abc\n');
    session.redo(rich(1));
    expect(session.state.markdown).toBe('**abc**\n');
    expect(session.state.canRedo).toBe(false);
  });

  test('typing pauses longer than the group delay are separate steps', () => {
    const { scheduler, session } = open('a\n');
    session.edit('ab\n', rich(2), 'typing');
    scheduler.advance(600);
    session.edit('abc\n', rich(3), 'typing');
    session.undo(rich(4));
    expect(session.state.markdown).toBe('ab\n');
  });

  test('a mode change ends the typing group', () => {
    const { session } = open('a\n');
    session.requestMode('source');
    session.edit('ab\n', src(1), 'typing');
    session.requestMode('preview');
    session.requestMode('source');
    session.edit('abc\n', src(2), 'typing');
    session.undo(src(3));
    expect(session.state.markdown).toBe('ab\n');
  });

  test('a new edit clears redo', () => {
    const { session } = open('a\n');
    session.edit('ab\n', rich(), 'typing');
    session.undo(rich());
    session.edit('ax\n', rich(), 'paste');
    expect(session.state.canRedo).toBe(false);
  });

  test('a restarted session begins with empty history over the saved draft', async () => {
    const { drafts, session } = open('a\n');
    session.edit('ab\n', rich(), 'typing');
    const flushed = session.flush();
    await drafts.settle();
    await flushed;
    const restarted = new DraftSession(await drafts.load(), drafts, { scheduler: new ManualScheduler() });
    expect(restarted.state).toMatchObject({ markdown: 'ab\n', canUndo: false, canRedo: false });
  });

  test('undo is saved like any other edit', () => {
    const { scheduler, drafts, session } = open('a\n');
    session.edit('ab\n', rich(), 'typing');
    session.undo(rich());
    scheduler.advance(300);
    expect(drafts.calls).toHaveLength(0);
    expect(session.state.save.status).toBe('saved');
  });
});

describe('saving', () => {
  test('a mode change flushes pending edits at once', () => {
    const { drafts, session } = open('a\n');
    session.edit('ab\n', rich(), 'typing');
    session.requestMode('source');
    expect(drafts.calls.map((call) => call.content.markdown)).toEqual(['ab\n']);
  });

  test('title edits are saved with the body', async () => {
    const { scheduler, drafts, session } = open('a\n');
    session.setTitle('A new zine');
    scheduler.advance(300);
    await drafts.settle();
    expect(drafts.stored).toMatchObject({ title: 'A new zine', markdown: 'a\n', revision: rev(2) });
  });

  test('a conflict can load the stored version and the writer text stays one undo away', async () => {
    const { scheduler, drafts, session } = open('a\n');
    drafts.stored = { ...drafts.stored, markdown: 'theirs\n', revision: rev(9) };
    session.edit('mine\n', rich(), 'typing');
    scheduler.advance(300);
    await drafts.settle();
    expect(session.state.save.status).toBe('conflict');
    session.adoptStoredVersion(rich());
    expect(session.state.markdown).toBe('theirs\n');
    expect(session.state.save).toEqual({ status: 'saved', revision: rev(9) });
    session.undo(rich());
    expect(session.state.markdown).toBe('mine\n');
  });
});

describe('conversion findings follow source edits', () => {
  test('fixing the source updates the findings and closes the question when none are left', () => {
    const { session } = open('<b>x</b> ~~y~~\n');
    expect(session.state.mode).toMatchObject({ kind: 'confirmingWrite', findings: [{ kind: 'raw-html' }, { kind: 'raw-html' }, { kind: 'strikethrough' }] });
    session.edit('**x** ~~y~~\n', src(0), 'typing');
    expect(session.state.mode).toMatchObject({ kind: 'confirmingWrite', findings: [{ kind: 'strikethrough' }] });
    session.edit('**x** y\n', src(0), 'typing');
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'source' });
  });
});

describe('an analysis service that cannot start', () => {
  test('is asked once, then the session reads on the page: Writing opens and nothing loops', async () => {
    let asked = 0;
    const analysis: AnalysisService = {
      analyze: async () => {
        asked += 1;
        // A session that asks again and again would never let this test end: stop it and fail below.
        if (asked > 5) throw new Error('the session keeps asking a service that cannot start');
        return { kind: 'unavailable' };
      },
    };
    const scheduler = new ManualScheduler();
    const drafts = new ScriptedDrafts(draft('plain\n'));
    const session = new DraftSession(drafts.stored, drafts, { scheduler, now: () => scheduler.now, analysis });
    session.requestMode('source');
    // A source no session has read, so Writing has to read it first.
    session.edit('words the page has not read before, 7f3a91\n', src(5), 'typing');
    session.requestMode('write');
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    expect(asked).toBe(1);
    expect(session.state.mode).toEqual({ kind: 'editing', mode: 'write' });
  });
});
