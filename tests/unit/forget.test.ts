// Remove everything from this browser: exactly what it deletes, and what it leaves.
import { describe, expect, test } from 'bun:test';
import { forgetEverything, joinTabs, otherTabs, type ForgetTarget } from '../../apps/web/src/studio/forget';

/** A Storage holding `entries`, recording removals. */
function storage(entries: Record<string, string>) {
  const data = new Map(Object.entries(entries));
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (key: string) => void data.delete(key),
  };
}

/** An IDBFactory whose delete succeeds, fails, or stays blocked, recording the names asked for. */
function factory(outcome: 'success' | 'error' | 'blocked') {
  const deleted: string[] = [];
  return {
    deleted,
    deleteDatabase(name: string) {
      deleted.push(name);
      const request = { onsuccess: null as null | (() => void), onerror: null as null | (() => void), onblocked: null as null | (() => void), error: { message: 'refused' } };
      setTimeout(() => {
        if (outcome === 'error') return request.onerror?.();
        if (outcome === 'blocked') request.onblocked?.();
        // A blocked delete completes once the other tab lets go.
        setTimeout(() => request.onsuccess?.(), outcome === 'blocked' ? 20 : 0);
      }, 0);
      return request as unknown as IDBOpenDBRequest;
    },
  };
}

const HELD = {
  'manifest.studio.last-draft': 'd1',
  'manifest.studio.last-publication': 'p1',
  'manifest.persistence-answer': 'denied',
  'manifest.studio.start.project-a': '{"name":"Valley"}',
  'manifest.studio.start.project-b': '{"name":"Hill"}',
  // Not Studio's: the reader's Display choices share the key space only on a shared origin, and a
  // site's other keys are none of Studio's business.
  'manifest.display': '{"scale":1}',
  'other.key': 'x',
};

describe('forgetEverything', () => {
  test("deletes Studio's databases and exactly its own localStorage keys, after closing this page's connection", async () => {
    const order: string[] = [];
    const idb = factory('success');
    const held = storage(HELD);
    const target: ForgetTarget = { indexedDB: { deleteDatabase: (name) => (order.push('delete'), idb.deleteDatabase(name)) }, storage: held, close: () => order.push('close'), lock: () => order.push('lock'), session: null };
    const result = await forgetEverything(target);
    expect(order).toEqual(['close', 'delete', 'delete', 'delete', 'delete', 'lock']);
    expect(idb.deleted).toEqual(['manifest-studio-identity', 'manifest-studio-publications', 'manifest-studio-author', 'manifest-studio-session']);
    expect(result).toEqual({
      kind: 'removed',
      databases: ['manifest-studio-identity', 'manifest-studio-publications', 'manifest-studio-author', 'manifest-studio-session'],
      keys: ['manifest.studio.last-draft', 'manifest.studio.last-publication', 'manifest.persistence-answer', 'manifest.studio.start.project-a', 'manifest.studio.start.project-b'],
    });
    expect([...held.data.keys()]).toEqual(['manifest.display', 'other.key']);
  });

  test('a delete held by another tab says so, waits, and then removes the keys', async () => {
    const held = storage(HELD);
    let blocked = 0;
    const result = await forgetEverything({ indexedDB: factory('blocked'), storage: held, close: () => {}, lock: () => {}, session: null }, () => blocked++);
    expect(blocked).toBe(4);
    expect(result.kind).toBe('removed');
    expect([...held.data.keys()]).toEqual(['manifest.display', 'other.key']);
  });

  test('a refused delete fails with the reason and keeps the keys', async () => {
    const held = storage(HELD);
    const result = await forgetEverything({ indexedDB: factory('error'), storage: held, close: () => {}, lock: () => {}, session: null });
    expect(result).toEqual({ kind: 'failed', message: 'refused' });
    expect(held.data.size).toBe(Object.keys(HELD).length);
  });

  test("clears what the passkey brought into this tab's session and leaves one line that Studio was removed", async () => {
    const session = new Map([
      ['manifest.studio.passkey-value', '{"kind":"identity"}'],
      ['manifest.studio.passkey-value-shown', '{"kind":"identity"}'],
      ['manifest.studio.unlocked', 'p'],
    ]);
    await forgetEverything({
      indexedDB: factory('success'),
      storage: null,
      close: () => {},
      lock: () => session.delete('manifest.studio.unlocked'),
      session: { removeItem: (key) => void session.delete(key), setItem: (key, value) => void session.set(key, value) },
    });
    expect([...session]).toEqual([['manifest.studio.removed', '1']]);
  });

  test('works where localStorage is blocked', async () => {
    expect(await forgetEverything({ indexedDB: factory('success'), storage: null, close: () => {}, lock: () => {}, session: null })).toEqual({ kind: 'removed', databases: ['manifest-studio-identity', 'manifest-studio-publications', 'manifest-studio-author', 'manifest-studio-session'], keys: [] });
  });
});

/** A LockManager holding `names` as held locks. */
const locks = (...names: string[]) => ({ query: async () => ({ held: names.map((name) => ({ name })) }) }) as unknown as LockManager;

describe('otherTabs', () => {
  test('is true when more than this tab holds the Studio lock, and false for this tab alone', async () => {
    expect(await otherTabs(locks('manifest.studio.tabs'))).toBe(false);
    expect(await otherTabs(locks('manifest.studio.tabs', 'manifest.studio.tabs'))).toBe(true);
    expect(await otherTabs(locks('another.lock', 'another.lock'))).toBe(false);
  });

  test('is false where the browser has no locks, so the delete itself reports a block', async () => {
    expect(await otherTabs(undefined)).toBe(false);
    expect(await otherTabs({} as LockManager)).toBe(false);
  });

  test('a tab holds one shared lock for as long as it is open, and asks for it once', () => {
    const asked: unknown[] = [];
    const manager = { request: (...args: unknown[]) => (asked.push(args.slice(0, 2)), new Promise(() => {})) } as unknown as LockManager;
    joinTabs(manager);
    joinTabs(manager);
    expect(asked).toEqual([['manifest.studio.tabs', { mode: 'shared' }]]);
  });
});
