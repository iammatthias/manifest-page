// DESIGN 32.18, 32.19, 32.20 and 33.2: Studio's session records, one per account, and the keys a tab
// holds in memory, found by session, with a fake clock, an in-memory store and a fake channel standing
// for two tabs. The accounts are local project ids, 'A' and 'B'. SOFTWARE FIXTURES: every PRF output here
// is synthetic (a filled byte array), so nothing is a passkey ceremony, a provider or a device, and
// neither IndexedDB nor BroadcastChannel is exercised (Bun has neither's browser form).
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url } from '../../packages/protocol/src';
import { NO_VALUE, deriveValueKey, openValue, packValue } from '../../packages/protocol/src/v2';
import { PROFILE } from '../../packages/protocol/test/software-authenticator';
import { makeAuthor } from '../../packages/protocol/test/v2/value-fixtures';
import {
  ACTIVITY_EVENTS,
  READ_AWAY_MS,
  READ_CAP_MS,
  createSessions,
  indexedDbStore,
  memoryStore,
  type SessionChannel,
  type SessionMessage,
  type SessionStore,
  type Sessions,
} from '../../apps/web/src/studio/session';

const MIN = 60_000;
const T = 1_800_000_000_000;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Two or more tabs on one BroadcastChannel: a message reaches every endpoint but the one that posted it. */
function hub() {
  const handlers = new Set<(message: SessionMessage) => void>();
  return (): SessionChannel => {
    let mine: ((message: SessionMessage) => void) | null = null;
    return {
      post: (message) => handlers.forEach((h) => h !== mine && h(message)),
      listen(handler) {
        mine = handler;
        handlers.add(handler);
        return () => void handlers.delete(handler);
      },
    };
  };
}

/** The record `store` holds for account `project`, or null. */
const recordOf = async (store: SessionStore, project: string) => (await store.all()).find((s) => s.projectId === project) ?? null;

/** A synthetic PRF output for passkey `n`, and the key a read of it derives. */
const keyOf = (n: number) => deriveValueKey(new Uint8Array(32).fill(n));
/** One passkey read for account `project`, handing the session the key the caller derived. */
async function read(s: Sessions, n = 1, digest: Uint8Array = NO_VALUE, project = 'A') {
  return s.completeRead(project, { credentialId: `cred${n}`, keyId: encodeBase64Url(new Uint8Array(32).fill(n)), key: await keyOf(n) }, digest);
}
function tabs(clock = { t: T }) {
  const store = memoryStore();
  const channel = hub();
  const make = () => createSessions({ store, channel: channel(), now: () => clock.t });
  return { clock, store, a: make(), b: make(), make };
}

describe('N1a: a tap after the read lapsed asks nothing', () => {
  test('a read made at T, last activity a minute later, and a tap two hours on: lapsed', async () => {
    const { a, clock } = tabs();
    const session = await read(a);
    expect(a.tapCheck({ session: session.id }, 'cred1')).toBe('ok');
    clock.t = T + MIN;
    a.noteActivity();
    await a.idle();
    clock.t = T + 2 * 60 * MIN;
    expect(a.tapCheck({ session: session.id }, 'cred1')).toBe('lapsed');
    expect(a.snapshot('A')).toBeNull();
  });

  test('steady activity does not outlive the 8 hour cap', async () => {
    const { a, clock } = tabs();
    const session = await read(a);
    for (let at = 10; at < 480; at += 10) {
      clock.t = T + at * MIN;
      a.noteActivity();
      await a.idle();
      expect(a.tapCheck({ session: session.id }, 'cred1')).toBe('ok');
    }
    clock.t = T + READ_CAP_MS;
    expect(a.tapCheck({ session: session.id }, 'cred1')).toBe('lapsed');
  });

  test('a lapsed or changed answer is not activity, and none or changed are told apart', async () => {
    const { a, clock } = tabs();
    expect(a.tapCheck({ session: 'x' }, 'cred1')).toBe('none');
    const session = await read(a);
    expect(a.tapCheck({ session: 'another' }, 'cred1')).toBe('changed');
    expect(a.tapCheck({ session: session.id }, 'cred2')).toBe('changed');
    clock.t = T + READ_AWAY_MS;
    expect(a.tapCheck({ session: session.id }, 'cred1')).toBe('lapsed');
    expect(a.mirror('A')?.activeAt).toBe(T);
  });
});

describe('an account’s one record, shared by tabs', () => {
  test('a tab opened after the read finds the stored session after load()', async () => {
    const { a, make } = tabs();
    const session = await read(a);
    const b = make();
    expect(b.mirror('A')).toBeNull();
    await b.load();
    expect(b.mirror('A')).toMatchObject({ id: session.id, credentialId: 'cred1', readAt: T });
    // A tab that only loaded the record holds no key, so it offers no snapshot.
    expect(b.snapshot('A')).toBeNull();
    expect(a.snapshot('A')?.id).toBe(session.id);
  });

  test('ending in one tab ends it in the other, through the channel', async () => {
    const { a, b } = tabs();
    await read(a);
    await b.load();
    const heard: Array<string | null> = [];
    b.onChange((change) => heard.push(change.id));
    await a.end('A');
    await settle();
    expect(b.mirror('A')).toBeNull();
    expect(heard).toEqual([null]);
  });

  test('a newer read replaces the session and the other tab hears the new id', async () => {
    const { a, b } = tabs();
    const first = await read(a, 1);
    await b.load();
    const heard: Array<string | null> = [];
    b.onChange((change) => heard.push(change.id));
    const second = await read(a, 2);
    await settle();
    expect(second.id).not.toBe(first.id);
    expect(heard).toEqual([second.id]);
    expect(b.tapCheck({ session: first.id }, 'cred1')).toBe('changed');
  });

  test('N4b: a write sealed under a session since replaced does not move the stored session', async () => {
    const { a, b, store } = tabs();
    const first = await read(a, 1);
    await b.load();
    const second = await read(b, 2, new Uint8Array(32).fill(7));
    await a.noteWrite(first.id, { asked: true, written: true, committed: true, digest: new Uint8Array(32).fill(9) });
    const stored = await recordOf(store, 'A');
    expect(stored?.id).toBe(second.id);
    expect([...stored!.digest]).toEqual([...new Uint8Array(32).fill(7)]);
    expect(stored!.wroteSinceRead).toBe(false);
    expect(a.mirror('A')?.id).toBe(second.id);
  });

  test('a committed write moves the digest and never the read time; a write the passkey refused ends the session', async () => {
    const { a, clock, store } = tabs();
    const session = await read(a);
    clock.t = T + 5 * MIN;
    await a.noteWrite(session.id, { asked: true, written: true, committed: true, digest: new Uint8Array(32).fill(3) });
    expect(await recordOf(store, 'A')).toMatchObject({ readAt: T, wroteSinceRead: true });
    expect([...(await recordOf(store, 'A'))!.digest]).toEqual([...new Uint8Array(32).fill(3)]);
    await a.noteWrite(session.id, { asked: false, written: null, committed: true, digest: new Uint8Array(32).fill(4) });
    expect([...(await recordOf(store, 'A'))!.digest]).toEqual([...new Uint8Array(32).fill(3)]);
    await a.noteWrite(session.id, { asked: true, written: false, committed: true, digest: new Uint8Array(32).fill(5) });
    expect(await recordOf(store, 'A')).toBeNull();
    expect(a.mirror('A')).toBeNull();
  });
});

describe('activity', () => {
  test('a 30 minute gap ends the session and a 29 minute gap keeps it', async () => {
    for (const [gap, stays] of [[29, true], [30, false]] as const) {
      const { a, clock, store } = tabs();
      await read(a);
      clock.t = T + gap * MIN;
      a.noteActivity();
      await a.idle();
      expect(a.mirror('A') !== null).toBe(stays);
      expect((await recordOf(store, 'A')) !== null).toBe(stays);
    }
  });

  test('activeAt moves at most once a minute and remembers the longest gap', async () => {
    const { a, clock } = tabs();
    await read(a);
    clock.t = T + 20 * MIN;
    a.noteActivity();
    clock.t = T + 20 * MIN + 30_000;
    a.noteActivity();
    await a.idle();
    expect(a.mirror('A')).toMatchObject({ activeAt: T + 20 * MIN, awayFor: 20 * MIN });
  });

  test('N8a, behavior: only trusted events while the page is visible count, in the capture phase', async () => {
    const { a, clock } = tabs();
    await read(a);
    const added: Array<[string, boolean]> = [];
    let handler: ((event: Event) => void) | undefined;
    const target = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (type: string, h: unknown, options: unknown) => (added.push([type, (options as { capture: boolean }).capture]), (handler = h as (event: Event) => void)),
      removeEventListener: () => {},
    };
    const stop = a.watchActivity(target as unknown as Document);
    expect(added.map(([type]) => type)).toEqual([...ACTIVITY_EVENTS]);
    expect(added.every(([, capture]) => capture)).toBe(true);
    clock.t = T + 5 * MIN;
    handler!({ isTrusted: false } as Event);
    await a.idle();
    expect(a.mirror('A')?.activeAt).toBe(T);
    target.visibilityState = 'hidden';
    handler!({ isTrusted: true } as Event);
    await a.idle();
    expect(a.mirror('A')?.activeAt).toBe(T);
    target.visibilityState = 'visible';
    handler!({ isTrusted: true } as Event);
    await a.idle();
    expect(a.mirror('A')?.activeAt).toBe(T + 5 * MIN);
    stop();
  });
});

describe('storage that fails', () => {
  const broken: SessionStore = { all: () => Promise.reject(new Error('x')), put: () => Promise.reject(new Error('x')), delete: () => Promise.reject(new Error('x')), update: () => Promise.reject(new Error('x')), close: () => {} };

  test('a store whose every method rejects still gives a working in-memory session', async () => {
    const clock = { t: T };
    const s = createSessions({ store: broken, channel: hub()(), now: () => clock.t });
    await s.load();
    const session = await read(s);
    expect(s.tapCheck({ session: session.id }, 'cred1')).toBe('ok');
    await s.noteWrite(session.id, { asked: true, written: true, committed: true, digest: new Uint8Array(32).fill(2) });
    expect(s.snapshot('A')?.digest[0]).toBe(2);
    expect(s.holdsKey('A')).toBe(true);
    await s.end('A');
    expect(s.mirror('A')).toBeNull();
    expect(s.holdsKey('A')).toBe(false);
  });

  test('where IndexedDB does not exist (Bun, a blocked browser) the same holds', async () => {
    const s = createSessions({ store: indexedDbStore(), channel: hub()(), now: () => T });
    await s.load();
    const session = await read(s);
    expect(s.snapshot('A')?.id).toBe(session.id);
  });
});

describe('the key lives in this tab only (DESIGN 32.20 D6)', () => {
  test('a reloaded tab (a second instance that loaded the record) is keyless: no snapshot, no tap, no seal, no verify', async () => {
    const { a, make } = tabs();
    const session = await read(a);
    const reloaded = make();
    await reloaded.load();
    expect(reloaded.mirror('A')?.id).toBe(session.id);
    expect(reloaded.holdsKey('A')).toBe(false);
    expect(reloaded.snapshot('A')).toBeNull();
    expect(reloaded.tapCheck({ session: session.id }, 'cred1')).toBe('keyless');
    await expect(reloaded.seal({ session: session.id, previous: NO_VALUE, stream: new Uint8Array(4) })).rejects.toThrow('keyless');
    const key = await keyOf(1);
    const input = new Uint8Array([1, 2, 3]);
    expect(await reloaded.verify('A', input, await key.tag(input))).toBe(false);
    // The tab that read still has everything.
    expect(a.tapCheck({ session: session.id }, 'cred1')).toBe('ok');
    expect(a.snapshot('A')).toMatchObject({ id: session.id, credentialId: 'cred1' });
  });

  test('verify is true for a tag of the read key and false for another key’s, and false once the session ends', async () => {
    const { a } = tabs();
    await read(a, 1);
    const input = new Uint8Array([9, 8, 7]);
    expect(await a.verify('A', input, await (await keyOf(1)).tag(input))).toBe(true);
    expect(await a.verify('A', input, await (await keyOf(2)).tag(input))).toBe(false);
    await a.end('A');
    expect(a.holdsKey('A')).toBe(false);
    expect(await a.verify('A', input, await (await keyOf(1)).tag(input))).toBe(false);
  });

  test('another tab’s read drops this tab’s key, and its write then answers changed', async () => {
    const { a, b } = tabs();
    const first = await read(a, 1);
    await b.load();
    const second = await read(b, 2);
    await settle();
    expect(a.mirror('A')?.id).toBe(second.id);
    expect(a.holdsKey('A')).toBe(false);
    expect(a.tapCheck({ session: first.id }, 'cred1')).toBe('changed');
    expect(b.holdsKey('A')).toBe(true);
    expect(b.tapCheck({ session: second.id }, 'cred2')).toBe('ok');
  });

  test('the record in the store holds no key material: strings, numbers, booleans and at most 32 bytes', async () => {
    const { a, store } = tabs();
    await read(a);
    await a.noteWrite((await recordOf(store, 'A'))!.id, { asked: true, written: true, committed: true, digest: new Uint8Array(32).fill(5) });
    const stored = (await recordOf(store, 'A')) as unknown as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(['activeAt', 'awayFor', 'credentialId', 'digest', 'id', 'keyCheck', 'keyId', 'projectId', 'readAt', 'wroteSinceRead']);
    for (const [name, value] of Object.entries(stored)) {
      const ok = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || (value instanceof Uint8Array && value.length <= 32);
      expect([name, ok]).toEqual([name, true]);
    }
    expect(stored['keyCheck']).toHaveLength(16);
    expect(stored['id']).toHaveLength(22);
  });
});

describe('a refresh already in flight does not undo a read', () => {
  test('a get that resolves late with the previous record leaves the key and the new session in place', async () => {
    const inner = memoryStore();
    let release: (() => void) | null = null;
    const late: SessionStore = { ...inner, all: async () => { const before = await inner.all(); await new Promise<void>((resolve) => (release = resolve)); return before; } };
    const a = createSessions({ store: late, channel: hub()(), now: () => T });
    const loading = a.load();
    await settle();
    const session = await read(a);
    release!();
    await loading;
    expect(a.holdsKey('A')).toBe(true);
    expect(a.tapCheck({ session: session.id }, 'cred1')).toBe('ok');
  });
});

describe('seal (SOFTWARE FIXTURES: a synthetic PRF output, not a passkey ceremony)', () => {
  test('the sealed value opens under the protocol’s reader with the same key, and carries the key check and previous', async () => {
    const { a } = tabs();
    const author = await makeAuthor();
    const state = await author.state([await author.held(await author.publication(1), 2)], { signed: false });
    state.publications = state.publications.map((p) => ({ ...p, vouchers: [0] }));
    const { bytes: stream } = await packValue(state, 1 << 20, 8);
    const session = await read(a, 1);
    const value = await a.seal({ session: session.id, previous: NO_VALUE, stream });
    expect(value[0]).toBe(8);
    expect([...value.subarray(1, 17)]).toEqual([...session.keyCheck]);
    const opened = await openValue(value, { profile: PROFILE, held: { publisher: author.publisher, authorityChain: author.authorityChain }, key: await keyOf(1), readBy: () => author.keyId });
    expect(opened).toMatchObject({ ok: true, authorizedBy: author.keyId });
    // Another passkey's key does not open it.
    const other = await openValue(value, { profile: PROFILE, held: { publisher: author.publisher, authorityChain: author.authorityChain }, key: await keyOf(2), readBy: () => author.keyId });
    expect(other).toMatchObject({ ok: false, refusal: 'value-key' });
  });

  test('seal rejects once the session was replaced, in this tab or another, and with no key', async () => {
    const { a, b } = tabs();
    const first = await read(a, 1);
    await b.load();
    await read(b, 2);
    await settle();
    await expect(a.seal({ session: first.id, previous: NO_VALUE, stream: new Uint8Array(4) })).rejects.toThrow('session-changed');
    const fresh = tabs();
    await expect(fresh.a.seal({ session: 'none', previous: NO_VALUE, stream: new Uint8Array(4) })).rejects.toThrow('session-changed');
  });
});

describe('33.2: one record per account, and a tab’s keys found by session (the model’s session sequences)', () => {
  test('a read in another account’s tab leaves this account’s record, key and armed write as they were (build review 32’s L3)', async () => {
    const { a, b, store } = tabs();
    const mine = await read(a, 1, NO_VALUE, 'A');
    await b.load();
    // While A's prompt is open in tab a, tab b reads B's passkey.
    const theirs = await read(b, 2, NO_VALUE, 'B');
    await settle();
    expect(a.tapCheck({ session: mine.id }, 'cred1')).toBe('ok');
    expect((await a.seal({ session: mine.id, previous: NO_VALUE, stream: new Uint8Array(4) }))[0]).toBe(8);
    expect([a.snapshot('A')?.id, a.snapshot('B'), b.snapshot('B')?.id, b.snapshot('A')]).toEqual([mine.id, null, theirs.id, null]);
    expect([(await recordOf(store, 'A'))?.id, (await recordOf(store, 'B'))?.id]).toEqual([mine.id, theirs.id]);
  });

  test('a key is found by the session a write names, never by its account: a read of the same account in another tab leaves this tab keyless for it', async () => {
    const { a, b } = tabs();
    const first = await read(a, 1);
    await b.load();
    const second = await read(b, 2);
    await settle();
    expect(a.mirror('A')?.id).toBe(second.id);
    expect(a.snapshot('A')).toBeNull();
    await expect(a.seal({ session: second.id, previous: NO_VALUE, stream: new Uint8Array(4) })).rejects.toThrow('keyless');
    await expect(a.seal({ session: first.id, previous: NO_VALUE, stream: new Uint8Array(4) })).rejects.toThrow('session-changed');
  });

  test('ending one account’s session (its Lock) ends it in every tab, and the other account’s record and key stay byte for byte', async () => {
    const { a, b, store } = tabs();
    await read(a, 1, NO_VALUE, 'A');
    const other = await read(b, 2, NO_VALUE, 'B');
    await a.load();
    await b.load();
    const kept = await recordOf(store, 'B');
    const heard: Array<[string, string | null]> = [];
    b.onChange((change) => heard.push([change.projectId, change.id]));
    await a.end('A');
    await settle();
    expect([a.mirror('A'), b.mirror('A'), await recordOf(store, 'A')]).toEqual([null, null, null]);
    expect(heard).toEqual([['A', null]]);
    expect(await recordOf(store, 'B')).toEqual(kept);
    expect(b.snapshot('B')?.id).toBe(other.id);
    expect(a.mirror('B')?.id).toBe(other.id);
  });

  test('activity moves the session of the account the tab shows, and no other account’s', async () => {
    const { a, b, clock, store, make } = tabs();
    await read(a, 1, NO_VALUE, 'A');
    await read(b, 2, NO_VALUE, 'B');
    await a.load();
    clock.t = T + 5 * MIN;
    a.noteActivity();
    await a.idle();
    expect([(await recordOf(store, 'A'))?.activeAt, (await recordOf(store, 'B'))?.activeAt]).toEqual([T + 5 * MIN, T]);
    // A tab shows the account it read, or the one it is told it shows after a reload.
    const reloaded = make();
    await reloaded.load();
    reloaded.show('B');
    clock.t = T + 10 * MIN;
    reloaded.noteActivity();
    await reloaded.idle();
    expect(reloaded.mirror('B')?.activeAt).toBe(T + 10 * MIN);
    expect((await recordOf(store, 'A'))?.activeAt).toBe(T + 5 * MIN);
  });

  test('Note A: a tab holds the keys of one account, so the one epoch that drops a stale refresh drops none it needs (build review 33)', async () => {
    // The review's run: tab t reads A, then B; tab v reads B; t's refresh of v's message is in flight when t reads A again.
    const shared = memoryStore();
    let release: (() => void) | null = null;
    let holding = false;
    const held: SessionStore = { ...shared, all: async () => { const rows = await shared.all(); if (holding) await new Promise<void>((r) => (release = r)); return rows; } };
    let deliver: ((message: SessionMessage) => void) | null = null;
    const t = createSessions({ store: held, channel: { post() {}, listen: (h) => ((deliver = h), () => {}) }, now: () => T });
    const v = createSessions({ store: shared, channel: { post: (m) => deliver?.(m), listen: () => () => {} }, now: () => T });
    await read(t, 1, NO_VALUE, 'A');
    const replaced = await read(t, 2, NO_VALUE, 'B');
    expect([t.holdsKey('A'), t.holdsKey('B')]).toEqual([false, true]);
    holding = true;
    await read(v, 3, NO_VALUE, 'B');
    holding = false;
    await read(t, 4, NO_VALUE, 'A');
    (release as unknown as () => void)();
    await settle();
    expect(t.snapshot('B')?.id).not.toBe(replaced.id);
    expect([t.holdsKey('A'), t.holdsKey('B'), t.snapshot('B')]).toEqual([true, false, null]);
  });

  test('a message from a tab of the build before, which names no account, changes nothing here', async () => {
    const channel = hub();
    const store = memoryStore();
    const a = createSessions({ store, channel: channel(), now: () => T });
    const old = channel();
    old.listen(() => {});
    const session = await read(a);
    old.post({ kind: 'changed' } as unknown as SessionMessage);
    await settle();
    expect(a.snapshot('A')?.id).toBe(session.id);
    // A broken store would have moved the tab to memory for good: the record is still shared.
    expect((await recordOf(store, 'A'))?.id).toBe(session.id);
  });
});

describe('33.11: the session database moves to version 2', () => {
  test('the upgrade deletes version 1’s one record unread, and the store then keeps one record per account (fake-indexeddb)', async () => {
    const { IDBFactory } = await import('../../packages/adapters-browser/node_modules/fake-indexeddb');
    const before = (globalThis as { indexedDB?: unknown }).indexedDB;
    (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
    try {
      await new Promise<void>((resolve, reject) => {
        const opened = indexedDB.open('manifest-studio-session', 1);
        opened.onupgradeneeded = () => void opened.result.createObjectStore('session');
        opened.onsuccess = () => {
          const tx = opened.result.transaction('session', 'readwrite');
          tx.objectStore('session').put({ id: 'old', credentialId: 'cred1' }, 'current');
          tx.oncomplete = () => (opened.result.close(), resolve());
        };
        opened.onerror = () => reject(opened.error);
      });
      const store = indexedDbStore();
      expect(await store.all()).toEqual([]);
      const s = createSessions({ store, channel: hub()(), now: () => T });
      const a = await read(s, 1, NO_VALUE, 'A');
      const b = await read(s, 2, NO_VALUE, 'B');
      expect((await store.all()).map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
      await s.end('A');
      expect([await recordOf(store, 'A'), (await recordOf(store, 'B'))?.id]).toEqual([null, b.id]);
      store.close();
    } finally {
      (globalThis as { indexedDB?: unknown }).indexedDB = before;
    }
  });
});
