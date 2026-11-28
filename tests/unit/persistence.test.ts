import { describe, expect, test } from 'bun:test';
import {
  persistenceMessage,
  pressureMessage,
  pressureOf,
  requestPersistentStorage,
  keepWork,
  shouldRequestPersistence,
  storageNotes,
  storagePressure,
} from '../../apps/web/src/studio/persistence';

const MIB = 1024 * 1024;

describe('persistent storage request', () => {
  test('asks once, and only after meaningful work', () => {
    expect(shouldRequestPersistence({ kind: 'draft-saved', hasText: false }, false)).toBe(false);
    expect(shouldRequestPersistence({ kind: 'draft-saved', hasText: true }, false)).toBe(true);
    expect(shouldRequestPersistence({ kind: 'publisher-created' }, false)).toBe(true);
    expect(shouldRequestPersistence({ kind: 'edition-published' }, false)).toBe(true);
    expect(shouldRequestPersistence({ kind: 'edition-published' }, true)).toBe(false);
  });

  test('reports what the browser answered', async () => {
    let asked = 0;
    const answer = (persist: boolean, persisted = false) => ({
      persisted: async () => persisted,
      persist: async () => (asked++, persist),
    });
    expect(await requestPersistentStorage(answer(true))).toBe('granted');
    expect(await requestPersistentStorage(answer(false))).toBe('denied');
    expect(asked).toBe(2);
    expect(await requestPersistentStorage(answer(false, true))).toBe('granted');
    expect(asked).toBe(2);
  });

  test('a browser without the API, or one that throws, is unsupported', async () => {
    expect(await requestPersistentStorage(undefined)).toBe('unsupported');
    expect(await requestPersistentStorage({})).toBe('unsupported');
    expect(await requestPersistentStorage({ persist: () => Promise.reject(new Error('blocked')) })).toBe('unsupported');
  });

  test('no message calls browser storage a backup or promises it lasts', () => {
    for (const result of ['granted', 'denied', 'unsupported'] as const) {
      expect(persistenceMessage(result)).not.toMatch(/\b(backed up|forever|permanent|safe)\b/i);
    }
    expect(persistenceMessage('denied')).toBe('This browser may delete drafts.');
  });
});

describe('storage pressure', () => {
  test('classifies the estimate', () => {
    expect(pressureOf(undefined)).toEqual({ kind: 'unknown' });
    expect(pressureOf({ usage: 10, quota: 0 })).toEqual({ kind: 'unknown' });
    expect(pressureOf({ usage: 100 * MIB, quota: 1000 * MIB }).kind).toBe('ok');
    expect(pressureOf({ usage: 800 * MIB, quota: 1000 * MIB }).kind).toBe('low');
    expect(pressureOf({ usage: 960 * MIB, quota: 1000 * MIB }).kind).toBe('critical');
    expect(pressureOf({ usage: 30 * MIB, quota: 60 * MIB }).kind).toBe('low');
    expect(pressureOf({ usage: 55 * MIB, quota: 60 * MIB }).kind).toBe('critical');
  });

  test('warns with the numbers and an export, and says nothing when there is room', async () => {
    expect(pressureMessage(pressureOf({ usage: 100 * MIB, quota: 1000 * MIB }))).toBeNull();
    expect(pressureMessage(pressureOf({ usage: 800 * MIB, quota: 1000 * MIB }))).toBe(
      'Storage is running low: 800 MB of 1000 MB used.',
    );
    expect(pressureMessage(pressureOf({ usage: 960 * MIB, quota: 1000 * MIB }))).toContain('New saves may fail.');
    expect(await storagePressure({ estimate: async () => ({ usage: 1, quota: 1000 * MIB }) })).toEqual({ kind: 'ok', usage: 1, quota: 1000 * MIB });
    expect(await storagePressure({ estimate: () => Promise.reject(new Error('no')) })).toEqual({ kind: 'unknown' });
  });
});

describe('what home says about storage', () => {
  test('a browser that may delete drafts is a plain line, and only nearly full storage is urgent', async () => {
    // No storage API in this test runtime: the browser's answer is "unsupported".
    await keepWork({ kind: 'publisher-created' });
    expect(await storageNotes({ estimate: async () => ({ usage: MIB, quota: 1000 * MIB }) })).toEqual([{ text: 'This browser may delete drafts.', urgent: false }]);
    // A fresh page load re-reads the pressure after 30 seconds; the estimate passed here is the first reading.
    const low = await storageNotes({ estimate: async () => ({ usage: 800 * MIB, quota: 1000 * MIB }) });
    expect(low.map((note) => note.urgent)).toEqual([false, false]);
    const notes = await storageNotes({ estimate: async () => ({ usage: 960 * MIB, quota: 1000 * MIB }) });
    expect(notes.map((note) => note.urgent)).toEqual([false, true]);
    expect(notes[1]!.text).toContain('New saves may fail.');
  });
});
