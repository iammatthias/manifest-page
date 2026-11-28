import { classify, DamagedValue, ok, storageError, type Outcome, type StorageError } from './outcome';
import { ShapeError, type Shape } from './shape';

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** Promise-based access to one IndexedDB transaction. Every read is validated against its shape. */
export class Tx {
  constructor(readonly raw: IDBTransaction) {}

  private parse<T>(store: string, shape: Shape<T>, value: unknown): T {
    try {
      return shape.parse(value);
    } catch (error) {
      if (error instanceof ShapeError) throw new DamagedValue(store, error);
      throw error;
    }
  }

  async get<T>(store: string, key: IDBValidKey, shape: Shape<T>): Promise<T | undefined> {
    const value = await request(this.raw.objectStore(store).get(key));
    return value === undefined ? undefined : this.parse(store, shape, value);
  }

  async getAll<T>(store: string, shape: Shape<T>, range?: IDBKeyRange): Promise<T[]> {
    const values = await request(this.raw.objectStore(store).getAll(range));
    return values.map((value) => this.parse(store, shape, value));
  }

  /** Returns the primary key and value of the first entry whose index key matches. */
  async getByIndex<T>(store: string, index: string, key: IDBValidKey, shape: Shape<T>) {
    const primaryKey = await request(this.raw.objectStore(store).index(index).getKey(key));
    if (primaryKey === undefined) return undefined;
    const value = await this.get(store, primaryKey, shape);
    return value === undefined ? undefined : { primaryKey, value };
  }

  /** Every value whose index key equals `key`. */
  async getAllByIndex<T>(store: string, index: string, key: IDBValidKey, shape: Shape<T>): Promise<T[]> {
    const values = await request(this.raw.objectStore(store).index(index).getAll(key));
    return values.map((value) => this.parse(store, shape, value));
  }

  async put(store: string, value: unknown, key?: IDBValidKey): Promise<void> {
    await request(this.raw.objectStore(store).put(value, key));
  }

  async delete(store: string, key: IDBValidKey): Promise<void> {
    await request(this.raw.objectStore(store).delete(key));
  }
}

/** All keys [prefix, ...] of a compound-keyed store. */
export const under = (prefix: string) => IDBKeyRange.bound([prefix], [prefix, []]);

/**
 * Runs body in one transaction. The transaction commits only when body returns ok and
 * IndexedDB reports complete; any other result or failure aborts every write. The body must
 * await only IndexedDB requests, or the transaction commits early.
 */
export async function transact<T>(
  db: IDBDatabase,
  stores: readonly string[],
  mode: IDBTransactionMode,
  body: (tx: Tx) => Promise<Outcome<T>>,
): Promise<Outcome<T>> {
  let raw: IDBTransaction;
  try {
    raw = db.transaction(stores, mode);
  } catch (error) {
    return storageError(classify(error));
  }
  type Finished = { committed: true } | { committed: false; error: DOMException | null };
  const finished = new Promise<Finished>((resolve) => {
    raw.oncomplete = () => resolve({ committed: true });
    raw.onabort = () => resolve({ committed: false, error: raw.error });
  });
  const committedEarly: StorageError = { code: 'INTERNAL_ERROR', reason: 'transaction-failed', detail: 'committed before abort' };
  /** Aborts and returns the transaction's own error, if it had one. */
  const abort = async (): Promise<{ escaped: StorageError } | { error: DOMException | null }> => {
    try {
      raw.abort();
    } catch {
      // Already finishing; `finished` says how.
    }
    const end = await finished;
    return end.committed ? { escaped: committedEarly } : { error: end.error };
  };

  let result: Outcome<T>;
  try {
    result = await body(new Tx(raw));
  } catch (thrown) {
    const end = await abort();
    return storageError('escaped' in end ? end.escaped : classify(end.error ?? thrown));
  }
  if (result.kind !== 'ok') {
    if (mode === 'readonly') return result;
    const end = await abort();
    return 'escaped' in end ? storageError(end.escaped) : result;
  }
  const end = await finished;
  return end.committed ? result : storageError(classify(end.error ?? { name: 'AbortError' }));
}

export type Migration = (db: IDBDatabase, tx: Tx) => void | Promise<void>;

/** A database name and its migrations; migrations[n] upgrades version n to n + 1. */
export interface DatabaseSchema {
  readonly name: string;
  readonly migrations: readonly Migration[];
}

const nameOf = (error: unknown) => (error instanceof Error || error instanceof DOMException ? error.name : 'unknown');

function peekVersion(factory: IDBFactory, name: string): Promise<number | null> {
  return new Promise((resolve) => {
    try {
      const r = factory.open(name);
      r.onsuccess = () => {
        resolve(r.result.version);
        r.result.close();
      };
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Why a connection closed itself: another tab opened the database at a higher version, or deleted it. */
export type Closed = { code: 'STORAGE_UNAVAILABLE'; reason: 'closed'; detail: 'upgraded' | 'deleted' };

/**
 * Opens schema at its latest version, running pending migrations inside the single
 * versionchange transaction so a failure rolls all of them back. A database written by a
 * newer schema is left untouched. The connection closes itself when another tab upgrades or
 * deletes it, and then reports why to `onClose`.
 */
export function openDatabase(factory: IDBFactory | undefined, schema: DatabaseSchema, onClose: (closed: Closed) => void = () => {}): Promise<Outcome<IDBDatabase>> {
  const version = schema.migrations.length;
  if (!factory) return Promise.resolve(storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'unavailable', detail: 'no IndexedDB' }));
  let open: IDBOpenDBRequest;
  try {
    open = factory.open(schema.name, version);
  } catch (error) {
    return Promise.resolve(storageError(classify(error)));
  }
  return new Promise((resolve) => {
    let settled = false;
    let migrationFailure: StorageError | null = null;
    const settle = (outcome: Outcome<IDBDatabase>) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };

    open.onblocked = () =>
      settle(storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'blocked', detail: 'another tab holds an older version open' }));
    open.onupgradeneeded = (event) => {
      const raw = open.transaction!;
      if (settled) {
        raw.abort();
        return;
      }
      const db = open.result;
      const tx = new Tx(raw);
      void (async () => {
        let step = event.oldVersion;
        try {
          for (; step < version; step += 1) await schema.migrations[step]!(db, tx);
        } catch (error) {
          migrationFailure = {
            code: 'STORAGE_UNAVAILABLE',
            reason: 'migration-failed',
            fromVersion: event.oldVersion,
            toVersion: step + 1,
            detail: error instanceof DamagedValue ? `damaged ${error.store}` : nameOf(error),
          };
          try {
            raw.abort();
          } catch {
            // The transaction already ended; onerror reports it.
          }
        }
      })();
    };
    open.onsuccess = () => {
      const db = open.result;
      if (settled) {
        db.close();
        return;
      }
      db.onversionchange = (event) => {
        db.close();
        onClose({ code: 'STORAGE_UNAVAILABLE', reason: 'closed', detail: event.newVersion === null ? 'deleted' : 'upgraded' });
      };
      settle(ok(db));
    };
    open.onerror = () => {
      const error = open.error;
      if (migrationFailure) settle(storageError(migrationFailure));
      else if (error?.name === 'VersionError') {
        void peekVersion(factory, schema.name).then((foundVersion) =>
          settle(storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'newer-schema', supportedVersion: version, foundVersion })),
        );
      } else settle(storageError(classify(error)));
    };
  });
}
