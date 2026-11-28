import { describe, expect, test } from 'bun:test';
import { holdUpdates, reportUnsavedWork, safeToReload, workState, type Moment } from '../../apps/web/src/studio/update';

const moment = (over: Partial<Moment>): Moment => ({ surface: 'studio', unsaved: false, held: 0, hidden: false, showsPublication: false, ...over });

describe('when a tab of an older build reloads', () => {
  test('Studio never reloads with unsaved input, even when hidden', () => {
    expect(safeToReload(moment({ unsaved: true, hidden: true }))).toBe(false);
  });

  test('nothing reloads during a passkey prompt or a publish', () => {
    expect(safeToReload(moment({ held: 1, hidden: true }))).toBe(false);
    expect(safeToReload(moment({ surface: 'reader', held: 1 }))).toBe(false);
  });

  test('Studio reloads only while hidden, with its draft saved', () => {
    expect(safeToReload(moment({}))).toBe(false);
    expect(safeToReload(moment({ hidden: true }))).toBe(true);
  });

  test('the reader reloads at once when it shows no publication, and otherwise only while hidden', () => {
    expect(safeToReload(moment({ surface: 'reader' }))).toBe(true);
    expect(safeToReload(moment({ surface: 'reader', showsPublication: true }))).toBe(false);
    expect(safeToReload(moment({ surface: 'reader', showsPublication: true, hidden: true }))).toBe(true);
  });

  test('a hold lasts until its work settles, whether it succeeds or fails', async () => {
    let finish!: () => void;
    let fail!: (error: Error) => void;
    const done = holdUpdates(new Promise<void>((resolve) => (finish = resolve)));
    const refused = holdUpdates(new Promise<void>((_, reject) => (fail = reject)));
    expect(workState().held).toBe(2);
    finish();
    await done;
    fail(new Error('cancelled'));
    await refused.catch(() => {});
    expect(workState().held).toBe(0);
  });

  test('the unsaved state follows what Studio reports', () => {
    reportUnsavedWork(true);
    expect(workState().unsaved).toBe(true);
    reportUnsavedWork(false);
    expect(workState().unsaved).toBe(false);
  });
});
