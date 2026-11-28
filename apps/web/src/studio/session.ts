// The session (DESIGN 32.5 MP2-223, 32.16 MP2-227, 32.18, 32.19, 32.20, 33.2): a passkey read starts a
// session, and the key that authenticates the value stored on the passkey is derived from that read's
// PRF result and held in this tab's memory. This file holds the rules for how long a read counts, the
// one record of each account's session (an account is a local project), the tab-to-tab traffic about
// them, and the keys. Nothing here asks for a
// passkey: the callers (passkey.ts, later) make the prompts, derive the key and hand the answers in.
// No DOM global is read at the top level, so the unit tests import it under Bun.
import { encodeBase64Url } from '@manifest/protocol';
import { sealValue, valueMacInput, type ValueSealKey } from '@manifest/protocol/v2';

// ---- The rules, as pure functions (tests/unit/vouched-scan.test.ts pins them) ----

/** Trades a day-long tab against a stale read: a working day in one tab reads once, a tab left overnight reads again. */
export const READ_CAP_MS = 8 * 60 * 60_000;
/** Trades a meal or a call inside one draft against a write made on a read that lacks what was done on another device meanwhile. */
export const READ_AWAY_MS = 30 * 60_000;
/** `activeAt` moves at most this often. */
const ACTIVITY_STEP_MS = 60_000;

/**
 * What counts as the person being here (32.18 N8). `input` and `compositionupdate` cover dictation and
 * an input method, `wheel` and `scroll` a trackpad, `focusin` a screen reader. `pointermove` is left
 * out on purpose: an engine may send it under a resting cursor, which would keep a session alive for
 * a person who left.
 */
export const ACTIVITY_EVENTS = ['keydown', 'input', 'compositionupdate', 'pointerdown', 'touchstart', 'touchmove', 'wheel', 'scroll', 'focusin'] as const;

/** `awayFor` is the longest gap between two activities since the read. A clock that went backwards proves nothing. */
export const readIsFresh = (at: { readAt: number; awayFor: number; now: number }): boolean => at.now >= at.readAt && at.now - at.readAt < READ_CAP_MS && at.awayFor < READ_AWAY_MS;

/** What the next write is built on: the passkey that was read, the name of the value it held, and when. */
export type Basis = { credentialId: string; digest: string; readAt: number };

/** A read always sets the basis, whatever was made of the value it found. */
export const afterRead = (credentialId: string, digest: string, now: number): Basis => ({ credentialId, digest, readAt: now });

/** A write moves the name and never the time. Null: this browser no longer knows what the passkey holds, so the session ends. */
export function afterWrite(basis: Basis, write: { asked: boolean; written: boolean | null; committed: boolean; digest: string }): Basis | null {
  if (!write.asked) return basis;
  return write.written === true && write.committed ? { ...basis, digest: write.digest } : null;
}

export type CopyState = 'current' | 'stale' | 'ahead' | 'unsupported';

/** What "Remove from this browser" shows first, and "Delete account" after its one prompt (32.18). A read is offered, never forced. */
export function beforeLeaving(at: { fresh: boolean; copy: CopyState | null; readFailed: boolean; wroteSinceRead: boolean }): 'offer-read' | 'warn' | 'note' | 'go' {
  if (at.readFailed || at.copy === 'stale' || at.copy === 'ahead' || at.copy === 'unsupported') return 'warn';
  if (!at.fresh || at.copy === null) return 'offer-read';
  return at.wroteSinceRead ? 'note' : 'go';
}

// ---- The shapes ----

/** The stored record. It holds no key: the key is in memory only (see `createSessions`). */
export type Session = {
  id: string; // 16 random bytes, base64url, drawn by `completeRead`
  projectId: string; // the account whose read this is
  credentialId: string; // the passkey that was read
  keyId: string;
  keyCheck: Uint8Array; // which key this read derived (16 bytes); public, as it is written into every value
  digest: Uint8Array; // the name of the value the read found, or of the value this session last wrote
  readAt: number; // the read; no write moves it
  activeAt: number; // the last activity noted
  awayFor: number; // the longest gap between two activities since the read
  wroteSinceRead: boolean;
};

/** The copy a click handler may read without waiting. */
export type Mirror = { id: string; credentialId: string; readAt: number; activeAt: number; awayFor: number } | null;

/** What core's port hands a prepare (DESIGN 32.20, `SessionSnapshot`). The key never crosses the port. */
export type Snapshot = {
  readonly id: string;
  readonly credentialId: string;
  readonly keyId: string;
  readonly keyCheck: Uint8Array;
  readonly digest: Uint8Array;
};

/** What a read hands `completeRead`: `key` was derived from the read's PRF result by the caller. */
export type SessionRead = { credentialId: string; keyId: string; key: ValueSealKey };

/** What a write reports once its tap is over (the inputs of `afterWrite`, with the digest as bytes). */
export type WriteResult = { asked: boolean; written: boolean | null; committed: boolean; digest: Uint8Array };

/** A prepared write names the session it was packed under. `previous` is the name it is built on. */
export type SessionWrite = { session: string; previous: Uint8Array; stream: Uint8Array };

/** `keyless`: the session matches and counts, and this tab holds no key for it (a reload, another tab's read). */
export type TapCheck = 'ok' | 'none' | 'changed' | 'lapsed' | 'keyless';

// ---- Storage ----

/**
 * One record per account, keyed by its project id (33.2). `update` is a compare-and-set: it applies
 * `change` to that account's stored session only when that session's id is `id`, and writes what
 * `change` returns (null deletes the record). It resolves to the session after, or null when nothing
 * matched or the record was deleted. A browser holds a few accounts, so a tab reads them all at once.
 */
export type SessionStore = {
  all(): Promise<Session[]>;
  put(session: Session): Promise<void>;
  delete(projectId: string): Promise<void>;
  update(projectId: string, id: string, change: (session: Session) => Session | null): Promise<Session | null>;
  /** Lets go of this tab's connection, so the database can be deleted (forget.ts). */
  close(): void;
};

export function memoryStore(initial: Session[] = []): SessionStore {
  const held = new Map(initial.map((s) => [s.projectId, s]));
  return {
    all: async () => [...held.values()],
    put: async (session) => void held.set(session.projectId, session),
    delete: async (projectId) => void held.delete(projectId),
    update: async (projectId, id, change) => {
      const found = held.get(projectId);
      if (found?.id !== id) return null;
      const next = change(found);
      if (next) held.set(projectId, next);
      else held.delete(projectId);
      return next;
    },
    close: () => {},
  };
}

/** Its own database, so the records never share a database with Studio's data (and its upgrades). */
export const SESSION_DATABASE = 'manifest-studio-session';
const OBJECT_STORE = 'session';

/**
 * The record in IndexedDB, as it is: it holds numbers, strings and bytes only. Every
 * failure rejects; `createSessions` answers any rejection by carrying on in memory for the life of
 * the tab (a private window or blocked storage never reaches a caller as an error).
 */
export function indexedDbStore(): SessionStore {
  let opened: Promise<IDBDatabase> | null = null;
  let connection: IDBDatabase | null = null;
  const close = () => {
    connection?.close();
    connection = opened = null;
  };
  const open = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      // Version 2 (33.11): one record per account. Version 1's one record, `current`, is dropped unread with its store.
      const request = indexedDB.open(SESSION_DATABASE, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (db.objectStoreNames.contains(OBJECT_STORE)) db.deleteObjectStore(OBJECT_STORE);
        db.createObjectStore(OBJECT_STORE);
      };
      request.onsuccess = () => {
        connection = request.result;
        connection.onversionchange = close;
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('blocked'));
    }).catch((error) => {
      opened = null;
      throw error;
    }));
  /** Runs `work` inside one transaction and resolves with what it left in `after` once the transaction completed. */
  async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (value: T | null) => void) => void): Promise<T | null> {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(OBJECT_STORE, mode);
      let after: T | null = null;
      work(tx.objectStore(OBJECT_STORE), (value) => void (after = value));
      tx.oncomplete = () => resolve(after);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }
  /** Whether the database exists, without making it: a tab that only looks writes nothing before a passkey (the gate stores nothing of its own). */
  const exists = async () => {
    if (opened) return true;
    const list = (indexedDB as { databases?: () => Promise<Array<{ name?: string }>> }).databases;
    return list ? (await list.call(indexedDB)).some((db) => db.name === SESSION_DATABASE) : true;
  };
  return {
    all: async () =>
      ((await exists()) && (await transact<Session[]>('readonly', (store, done) => {
        const request = store.getAll();
        request.onsuccess = () => done(request.result as Session[]);
      }))) || [],
    put: async (session) => void (await transact('readwrite', (store) => void store.put(session, session.projectId))),
    delete: async (projectId) => {
      if (await exists()) await transact('readwrite', (store) => void store.delete(projectId));
    },
    update: (projectId, id, change) =>
      transact<Session>('readwrite', (store, done) => {
        const request = store.get(projectId);
        request.onsuccess = () => {
          const found = request.result as Session | undefined;
          if (!found || found.id !== id) return;
          const next = change(found);
          if (next) {
            store.put(next, projectId);
            done(next);
          } else store.delete(projectId);
        };
      }),
    close,
  };
}

// ---- Tabs ----

/** What a tab tells the others: an account's stored session changed (a read, a lapse, a write that moved its digest, an end). */
export type SessionMessage = { projectId: string };
export type SessionChannel = { post(message: SessionMessage): void; listen(handler: (message: SessionMessage) => void): () => void };

const CHANNEL_NAME = 'manifest-studio-session';

/** A BroadcastChannel never delivers to the object that posted, only to the other tabs. */
export function broadcastChannel(): SessionChannel {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  return {
    post: (message) => channel.postMessage(message),
    listen(handler) {
      const on = (event: MessageEvent) => handler(event.data as SessionMessage);
      channel.addEventListener('message', on);
      return () => channel.removeEventListener('message', on);
    },
  };
}

// ---- The sessions ----

export type Sessions = ReturnType<typeof createSessions>;

export function createSessions({ store: first, channel, now }: { store: SessionStore; channel: SessionChannel; now: () => number }) {
  /** Each account's record as this tab last saw it, by project id. */
  const memory = new Map<string, Session>();
  // THE KEYS ARE HELD IN MEMORY ONLY, per tab: never stored, never posted (DESIGN 32.20 D6). A key that
  // never expires must not sit at rest in the profile, or within reach of a later page that needs no
  // tap to ask for it. Every session record names its key by its check only. A key is found by the
  // session it was derived for, never by its account (33.2), and goes once no account's record here is
  // that session.
  const keys = new Map<string, ValueSealKey>();
  /** The account this tab shows: the one it read, or the one it was told after a reload. Activity moves its session only. */
  let shown: string | null = null;
  let store = first;
  let degraded = false;
  let activity: Promise<unknown> = Promise.resolve();
  const listeners = new Set<(change: { projectId: string; id: string | null }) => void>();

  /** Any storage failure moves this tab to a memory record for good: the session still works here, and tabs no longer share it. */
  async function run<T>(op: (s: SessionStore) => Promise<T>): Promise<T> {
    try {
      return await op(store);
    } catch {
      if (degraded) throw new Error('memory store failed');
      degraded = true;
      store = memoryStore([...memory.values()]);
      return op(store);
    }
  }
  const byId = (id: string) => [...memory.values()].find((s) => s.id === id);
  const adopt = (projectId: string, next: Session | null, key?: ValueSealKey) => {
    const before = memory.get(projectId)?.id ?? null;
    if (next) memory.set(projectId, next);
    else memory.delete(projectId);
    if (next && key) keys.set(next.id, key);
    for (const id of keys.keys()) if (!byId(id)) keys.delete(id);
    if ((next?.id ?? null) !== before) for (const listener of [...listeners]) listener({ projectId, id: next?.id ?? null });
  };
  // A read or an end bumps `epoch`; a refresh that began before it holds an older answer and drops it. One epoch serves every
  // account: a tab holds the key of the one account it read last (ruling 1, held in completeRead), so the refresh it drops is never one it needs.
  let epoch = 0;
  /** Takes every account's stored record: a browser holds a few, and one read of them all is one transaction. */
  const refresh = async () => {
    const began = epoch;
    const stored = await run((s) => s.all());
    if (began !== epoch) return;
    for (const p of new Set([...memory.keys(), ...stored.map((s) => s.projectId)])) adopt(p, stored.find((s) => s.projectId === p) ?? null);
  };
  const post = (projectId: string) => {
    try {
      channel.post({ projectId });
    } catch {
      // A closed channel only means other tabs find out at their next load.
    }
  };
  const awayOf = (s: Session, t: number) => Math.max(s.awayFor, t - s.activeAt);
  const countsAt = (s: Session, t: number) => readIsFresh({ readAt: s.readAt, awayFor: awayOf(s, t), now: t });
  /** The session of `projectId` with this tab's key for it, while its read counts. */
  const live = (projectId: string) => {
    const held = memory.get(projectId);
    const key = held && keys.get(held.id);
    return held && key && countsAt(held, now()) ? { held, key } : null;
  };

  // A message names its account, and the tab reads every record again; one from a tab of the build before (33.11) changes nothing.
  channel.listen(() => void refresh().catch(() => {}));

  /** Applies `change` to the stored session with this id, then takes whatever is stored. Posts when `change` did something. */
  async function update(projectId: string, id: string, change: (s: Session) => Session | null): Promise<void> {
    let changed = false;
    await run((s) =>
      s.update(projectId, id, (current) => {
        const next = change(current);
        changed ||= next !== current;
        return next;
      }),
    );
    await refresh();
    if (changed) post(projectId);
  }

  /** The page took input. At most once a minute it moves the shown account's `activeAt`; a gap that ends the read's count ends that session. */
  function noteActivity(): void {
    const held = shown === null ? undefined : memory.get(shown);
    const t = now();
    if (!held || t - held.activeAt < ACTIVITY_STEP_MS) return;
    const { projectId } = held;
    if (!countsAt(held, t)) adopt(projectId, null);
    else memory.set(projectId, { ...held, activeAt: t, awayFor: awayOf(held, t) });
    const moved = (s: Session): Session | null => {
      const gap = t - s.activeAt;
      if (gap < ACTIVITY_STEP_MS) return s;
      const away = Math.max(s.awayFor, gap);
      return readIsFresh({ readAt: s.readAt, awayFor: away, now: t }) ? { ...s, activeAt: t, awayFor: away } : null;
    };
    activity = activity.then(() => update(projectId, held.id, moved)).catch(() => {});
  }

  return {
    /** A tab starts: take every account's stored record. Each message from another tab reads them again. */
    load: refresh,

    /** Which account this tab shows (after a reload, before any read): activity moves that account's session. */
    show(projectId: string | null): void {
      shown = projectId;
    },

    /**
     * A read of one of `projectId`'s passkeys returned. The caller derived `read.key` from the read's PRF
     * result and verified the read's assertion. The account's record is replaced whole, this tab holds
     * its key and no other account's, and shows that account; the others are told.
     */
    async completeRead(projectId: string, read: SessionRead, digest: Uint8Array): Promise<Session> {
      epoch++;
      shown = projectId;
      const t = now();
      const session: Session = { id: encodeBase64Url(crypto.getRandomValues(new Uint8Array(16))), projectId, credentialId: read.credentialId, keyId: read.keyId, keyCheck: Uint8Array.from(read.key.keyCheck), digest, readAt: t, activeAt: t, awayFor: 0, wroteSinceRead: false };
      keys.clear();
      adopt(projectId, session, read.key);
      await run((s) => s.put(session));
      post(projectId);
      return session;
    },

    mirror: (projectId: string): Mirror => memory.get(projectId) ?? null,

    /** What a prepare for `projectId` may build on: null with no session, when its read no longer counts, or when this tab holds no key for it. The record holds no key. */
    snapshot: (projectId: string): Snapshot | null => live(projectId)?.held ?? null,

    holdsKey: (projectId: string): boolean => keys.has(memory.get(projectId)?.id ?? ''),

    /** Whether the account's session in this tab wrote the passkey since its read ("Remove from this browser" says so first). */
    wroteSinceRead: (projectId: string): boolean => memory.get(projectId)?.wroteSinceRead ?? false,

    /** Whether `tag` is the tag of `input` under the key of `projectId`'s session. False when this tab holds none. */
    async verify(projectId: string, input: Uint8Array, tag: Uint8Array): Promise<boolean> {
      const key = keys.get(memory.get(projectId)?.id ?? '');
      return key ? key.verify(input, tag) : false;
    },

    /** The tap's checks for the session a write names, with no await and no side effect: a lapsed, changed or keyless answer is not activity. */
    tapCheck(write: { session: string }, credentialId: string): TapCheck {
      const held = byId(write.session);
      if (!held) return memory.size === 0 ? 'none' : 'changed';
      if (held.credentialId !== credentialId) return 'changed';
      if (!countsAt(held, now())) return 'lapsed';
      return keys.has(held.id) ? 'ok' : 'keyless';
    },

    /** Seals a write at the tap with the key of the session it names (32.18 N1). Rejects when that session is gone, or this tab holds no key for it. */
    async seal(write: SessionWrite): Promise<Uint8Array> {
      if (!byId(write.session)) throw new Error('session-changed');
      const key = keys.get(write.session);
      if (!key) throw new Error('keyless');
      return sealValue(key.keyCheck, write.previous, await key.tag(valueMacInput(key.keyCheck, write.previous, write.stream)), write.stream);
    },

    /** After a write: the stored session moves its digest, or ends. It checks the id first, so a session since replaced is not touched (32.18 N4). */
    async noteWrite(sessionId: string, result: WriteResult): Promise<void> {
      const held = byId(sessionId);
      if (!held) return;
      const encode = encodeBase64Url;
      await update(held.projectId, sessionId, (s) => {
        if (!result.asked) return s;
        const basis = afterWrite(afterRead(s.credentialId, encode(s.digest), s.readAt), { ...result, digest: encode(result.digest) });
        return basis ? { ...s, digest: result.digest, wroteSinceRead: true } : null;
      });
    },

    noteActivity,

    /** Resolves once the activity writes started so far have settled. */
    idle: () => activity,

    /** Lock, a merge that threw, remove, delete account (L2): that account's record goes in every tab, and this tab's key with it. With no account, every record this tab holds. */
    async end(projectId?: string): Promise<void> {
      epoch++;
      for (const p of projectId === undefined ? [...memory.keys()] : [projectId]) {
        adopt(p, null);
        await run((s) => s.delete(p));
        post(p);
      }
    },

    /** "Remove from this browser", Delete account: after `end`, this tab lets go of the database so forget.ts deletes it. */
    close: () => store.close(),

    /** Called when an account's session id changes or it ends, here or in another tab. Armed ceremonies are kept: each tap checks the session (act.ts), and home lists again (write.ts). */
    onChange(listener: (change: { projectId: string; id: string | null }) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Capture-phase listeners that count only trusted input while the page is visible. Returns the removal. */
    watchActivity(target: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>): () => void {
      const on = (event: Event) => {
        if (event.isTrusted && target.visibilityState === 'visible') noteActivity();
      };
      for (const type of ACTIVITY_EVENTS) target.addEventListener(type, on, { capture: true, passive: true });
      return () => {
        for (const type of ACTIVITY_EVENTS) target.removeEventListener(type, on, { capture: true });
      };
    },
  };
}

let shared: Sessions | null = null;
/** This tab's instance, made on first use. */
export const sessions = (): Sessions => (shared ??= createSessions({ store: indexedDbStore(), channel: broadcastChannel(), now: Date.now }));
