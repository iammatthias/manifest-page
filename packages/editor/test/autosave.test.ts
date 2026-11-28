import { describe, expect, test } from 'bun:test';
import { Autosave } from '../src/state/autosave';
import { ManualScheduler, ScriptedDrafts, draft, rev } from './fakes';

function setup(markdown = 'a\n') {
  const scheduler = new ManualScheduler();
  const drafts = new ScriptedDrafts(draft(markdown));
  const autosave = new Autosave(drafts.stored, drafts, scheduler);
  return { scheduler, drafts, autosave };
}

describe('autosave', () => {
  test('saves the latest content once after 300 ms of quiet', async () => {
    const { scheduler, drafts, autosave } = setup();
    autosave.update({ title: 'Title', markdown: 'ab\n' });
    scheduler.advance(200);
    autosave.update({ title: 'Title', markdown: 'abc\n' });
    scheduler.advance(299);
    expect(drafts.calls).toHaveLength(0);
    expect(autosave.state.status).toBe('dirty');
    scheduler.advance(1);
    expect(drafts.calls.map((call) => call.content.markdown)).toEqual(['abc\n']);
    expect(autosave.state.status).toBe('saving');
  });

  test('shows Saved only after the service confirms', async () => {
    const { scheduler, drafts, autosave } = setup();
    autosave.update({ title: 'Title', markdown: 'b\n' });
    scheduler.advance(300);
    expect(autosave.state.status).toBe('saving');
    await drafts.settle();
    expect(autosave.state).toEqual({ status: 'saved', revision: rev(2) });
  });

  test('an edit during a save is saved next with the new revision, never concurrently', async () => {
    const { scheduler, drafts, autosave } = setup();
    autosave.update({ title: 'Title', markdown: 'b\n' });
    scheduler.advance(300);
    autosave.update({ title: 'Title', markdown: 'bc\n' });
    scheduler.advance(300);
    expect(drafts.calls).toHaveLength(1);
    await drafts.settle();
    // The late confirmation is for older content, so it must not read as Saved.
    expect(autosave.state.status).toBe('saving');
    expect(drafts.calls.map((call) => [call.content.markdown, call.expected])).toEqual([['bc\n', rev(2)]]);
    await drafts.settle();
    expect(autosave.state).toEqual({ status: 'saved', revision: rev(3) });
  });

  test('flush saves immediately and resolves with the outcome for the latest content', async () => {
    const { drafts, autosave } = setup();
    autosave.update({ title: 'New', markdown: 'b\n' });
    const flushed = autosave.flush();
    expect(drafts.calls).toHaveLength(1);
    await drafts.settle();
    expect(await flushed).toEqual({ status: 'saved', revision: rev(2) });
    expect(drafts.stored.title).toBe('New');
  });

  test('flush with nothing pending resolves Saved without a save', async () => {
    const { drafts, autosave } = setup();
    expect(await autosave.flush()).toEqual({ status: 'saved', revision: rev(1) });
    expect(drafts.calls).toHaveLength(0);
  });

  test('a failure keeps the text, stays visibly failed, and the next edit retries', async () => {
    const { scheduler, drafts, autosave } = setup();
    autosave.update({ title: 'Title', markdown: 'unsaved\n' });
    scheduler.advance(300);
    await drafts.settle({ kind: 'failed', message: 'Storage is full' });
    expect(autosave.state).toEqual({ status: 'failed', revision: rev(1), message: 'Storage is full' });
    expect(autosave.content.markdown).toBe('unsaved\n');
    autosave.update({ title: 'Title', markdown: 'unsaved!\n' });
    expect(autosave.state.status).toBe('failed');
    scheduler.advance(300);
    await drafts.settle();
    expect(autosave.state.status).toBe('saved');
    expect(drafts.stored.markdown).toBe('unsaved!\n');
  });

  test('a thrown service error counts as a failure', async () => {
    const scheduler = new ManualScheduler();
    const drafts = new ScriptedDrafts(draft('a\n'));
    drafts.save = () => Promise.reject(new Error('IndexedDB closed'));
    const autosave = new Autosave(drafts.stored, drafts, scheduler);
    autosave.update({ title: 'Title', markdown: 'b\n' });
    expect(await autosave.flush()).toMatchObject({ status: 'failed', message: 'IndexedDB closed' });
  });

  test('a conflict stops autosave and never overwrites the other version', async () => {
    const { scheduler, drafts, autosave } = setup();
    drafts.stored = { ...drafts.stored, markdown: 'other tab\n', revision: rev(5) };
    autosave.update({ title: 'Title', markdown: 'mine\n' });
    scheduler.advance(300);
    await drafts.settle();
    expect(autosave.state).toMatchObject({ status: 'conflict', current: { markdown: 'other tab\n' } });
    autosave.update({ title: 'Title', markdown: 'mine, more\n' });
    scheduler.advance(1000);
    expect(await autosave.flush()).toMatchObject({ status: 'conflict' });
    expect(drafts.calls).toHaveLength(0);
    expect(drafts.stored.markdown).toBe('other tab\n');
    expect(autosave.content.markdown).toBe('mine, more\n');
  });

  test('a conflict resolves by adopting the stored version', async () => {
    const { scheduler, drafts, autosave } = setup();
    drafts.stored = { ...drafts.stored, markdown: 'other tab\n', revision: rev(5) };
    autosave.update({ title: 'Title', markdown: 'mine\n' });
    scheduler.advance(300);
    await drafts.settle();
    expect(autosave.adoptCurrent()).toEqual({ title: 'Title', markdown: 'other tab\n' });
    expect(autosave.state).toEqual({ status: 'saved', revision: rev(5) });
  });

  test('a conflict resolves by knowingly overwriting with the local text', async () => {
    const { scheduler, drafts, autosave } = setup();
    drafts.stored = { ...drafts.stored, markdown: 'other tab\n', revision: rev(5) };
    autosave.update({ title: 'Title', markdown: 'mine\n' });
    scheduler.advance(300);
    await drafts.settle();
    const done = autosave.overwriteCurrent();
    expect(drafts.calls[0]!.expected).toBe(rev(5));
    await drafts.settle();
    expect(await done).toEqual({ status: 'saved', revision: rev(6) });
    expect(drafts.stored.markdown).toBe('mine\n');
  });

  test('rebase adopts a revision the host wrote over the same content, and later saves name it', async () => {
    const { scheduler, drafts, autosave } = setup();
    expect(autosave.rebase({ title: 'Title', markdown: 'a\n' }, rev(7))).toBe(true);
    expect(autosave.state).toEqual({ status: 'saved', revision: rev(7) });
    drafts.stored = { ...drafts.stored, revision: rev(7) };
    autosave.update({ title: 'Title', markdown: 'ab\n' });
    scheduler.advance(300);
    expect(drafts.calls.map((call) => call.expected)).toEqual([rev(7)]);
  });

  test('rebase is refused while an edit is pending or the content differs', () => {
    const { autosave } = setup();
    expect(autosave.rebase({ title: 'Title', markdown: 'other\n' }, rev(7))).toBe(false);
    autosave.update({ title: 'Title', markdown: 'ab\n' });
    expect(autosave.rebase({ title: 'Title', markdown: 'a\n' }, rev(7))).toBe(false);
    expect(autosave.state.revision).toBe(rev(1));
  });
});

