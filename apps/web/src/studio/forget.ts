// Remove Studio from this browser: Studio's databases (drafts, publications, editions, the
// publisher record that links this browser to the passkey; the session's; and the older build's database, if any) and Studio's own localStorage keys. The
// passkey stays in the device's password manager, published links keep working, and the offline
// cache of Studio's pages stays, since it holds no writing. The reader host is another origin, so its
// data is out of reach by construction.
//
// This stands in for the engine's `project.delete`, which is not registered yet. When it is, the
// database part moves there; the localStorage part stays Studio's.
import { STUDIO_DATABASE, STUDIO_DATABASE_2 } from '@manifest/adapters-browser';
import { sealUsageQueue } from '../usage/report';
import { clearLogin } from './accounts';
import { departureMark, type Departure } from './delete-account';
import { PASSKEY_VALUE, PASSKEY_VALUE_SHOWN, REMOVED, STUDIO_KEYS, STUDIO_PREFIXES, VERDICTS, studioStorage } from './local-keys';
import { SESSION_DATABASE, sessions } from './session';

/** What a browser gives forgetEverything: its databases, Studio's localStorage and this tab's session. `close` is the caller's. */
export function browserTarget(close: () => void): ForgetTarget {
  let session: Storage | null = null;
  try {
    session = globalThis.sessionStorage ?? null;
  } catch {}
  // The session's own database goes too (DESIGN 32.20): this tab lets go of it first, as of Studio's.
  const both = () => {
    close();
    sessions().close();
  };
  return { indexedDB: globalThis.indexedDB, storage: studioStorage(), session, close: both, lock: () => clearLogin(session) };
}

/** The parts of the browser this touches, so a test can pass its own. */
export type ForgetTarget = {
  indexedDB: Pick<IDBFactory, 'deleteDatabase'>;
  storage: Pick<Storage, 'removeItem' | 'key' | 'length'> | null;
  /** This tab's session storage: what the passkey brought at sign-in goes, and one line says Studio was removed. */
  session: Pick<Storage, 'removeItem' | 'setItem'> | null;
  /** Closes this page's own connection first, so the delete is not blocked by it. */
  close: () => void;
  /** Forgets this tab's login (accounts.ts), once the delete has gone through. */
  lock: () => void;
};

/** The current database first, then the ones earlier builds wrote (nothing migrates from them, but they are the writer's too). */
const DATABASES = [STUDIO_DATABASE_2, 'manifest-studio-publications', STUDIO_DATABASE, SESSION_DATABASE] as const;

export type ForgetResult = { kind: 'removed'; databases: string[]; keys: string[] } | { kind: 'failed'; message: string };

/** The localStorage keys Studio wrote on this origin, and only those. */
export function studioKeysIn(storage: ForgetTarget['storage']): string[] {
  if (!storage) return [];
  const found: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    // The pins (DESIGN 32.20) are among the prefixes: "Remove from this browser" and Delete account remove them.
    if (key && ((STUDIO_KEYS as readonly string[]).includes(key) || STUDIO_PREFIXES.some((prefix) => key.startsWith(prefix)))) found.push(key);
  }
  return found;
}

/**
 * Deletes each database, then removes the keys. While another tab holds the database open, `onBlocked` is called
 * and the delete waits; it completes once that tab lets go (Studio's tabs close their connection
 * when asked, so this is brief unless a tab is frozen). `onDatabasesGone` runs once every database
 * is deleted and before the keys are: from there the removal cannot fail.
 */
export async function forgetEverything(target: ForgetTarget, onBlocked: () => void = () => {}, departure: Departure = 'removed', onDatabasesGone: () => Promise<void> = async () => {}): Promise<ForgetResult> {
  target.close();
  for (const name of DATABASES) {
    const deleted = await new Promise<'ok' | string>((resolve) => {
      let request: IDBOpenDBRequest;
      try {
        request = target.indexedDB.deleteDatabase(name);
      } catch (error) {
        return resolve(String(error));
      }
      request.onblocked = () => onBlocked();
      request.onsuccess = () => resolve('ok');
      request.onerror = () => resolve(request.error?.message ?? 'This browser did not remove the data. Close other Studio tabs.');
    });
    if (deleted !== 'ok') return { kind: 'failed', message: deleted };
  }
  await onDatabasesGone().catch(() => {});
  target.lock();
  // Every account's usage queue goes for good: a send still running writes nothing back (report.ts).
  sealUsageQueue(target.storage, 'all');
  const keys = studioKeysIn(target.storage);
  for (const key of keys) {
    try {
      target.storage?.removeItem(key);
    } catch {}
  }
  try {
    target.session?.removeItem(PASSKEY_VALUE);
    target.session?.removeItem(PASSKEY_VALUE_SHOWN);
    target.session?.removeItem(VERDICTS);
    target.session?.setItem(REMOVED, departureMark(departure));
  } catch {}
  return { kind: 'removed', databases: [...DATABASES], keys };
}

// ---- Other tabs ----

/** Every Studio tab holds this lock, shared, for as long as it is open. */
const TABS = 'manifest.studio.tabs';
let joined = false;

/** Called once when a Studio tab starts: the tab holds a shared lock until it closes. */
export function joinTabs(locks: LockManager | undefined = globalThis.navigator?.locks): void {
  if (joined || !locks) return;
  joined = true;
  void locks.request(TABS, { mode: 'shared' }, () => new Promise<never>(() => {})).catch(() => {});
}

/**
 * Whether another tab of Studio is open in this browser. Deleting the databases waits for it, and a
 * wait cannot be taken back, so removal asks first and issues nothing while another tab holds them.
 * A browser without locks answers false: the delete itself then reports when it is blocked.
 */
export async function otherTabs(locks: LockManager | undefined = globalThis.navigator?.locks): Promise<boolean> {
  if (!locks?.query) return false;
  try {
    const { held = [] } = await locks.query();
    return held.filter((lock) => lock.name === TABS).length > 1;
  } catch {
    return false;
  }
}

