import { IDBFactory } from 'fake-indexeddb';
import dumped from './fixtures/v1-studio.json';

export type StoreDump = { name: string; indexes: { name: string; keyPath: string; unique: boolean; multiEntry: boolean }[]; entries: [IDBValidKey, unknown][] };
export type V1Studio = {
  database: string;
  version: number;
  projectId: string;
  publisherId: string;
  publications: Record<'one' | 'two', { publicationId: string; chain: string[]; sideBranch: string[]; head: string; snapshotHash: string }>;
  drafts: { unbound: string; bound: string; preparedForPending: string };
  pendingPreparationId: string;
  stores: StoreDump[];
};

/** The captured database (capture-v1-studio.ts): a version 3 Studio written by the version 1 path. */
export const v1Studio = dumped as unknown as V1Studio;

export const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Recreates the captured version 3 database in a fresh fake IndexedDB, with raw calls only. */
export async function restoreV1Studio(factory: IDBFactory = new IDBFactory()): Promise<IDBFactory> {
  const open = factory.open(v1Studio.database, v1Studio.version);
  open.onupgradeneeded = () => {
    for (const store of v1Studio.stores) {
      const created = open.result.createObjectStore(store.name);
      for (const { name, keyPath, unique, multiEntry } of store.indexes) created.createIndex(name, keyPath, { unique, multiEntry });
    }
  };
  const db = await done(open);
  const tx = db.transaction(v1Studio.stores.map((s) => s.name), 'readwrite');
  for (const store of v1Studio.stores) for (const [key, value] of store.entries) tx.objectStore(store.name).put(value, key);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  db.close();
  return factory;
}

/** Every object store of a Studio database (the version 1 one by default) as keys and values, read with raw calls. */
export async function dumpStores(factory: IDBFactory, database: string = v1Studio.database): Promise<{ version: number; stores: Record<string, [IDBValidKey, unknown][]> }> {
  const db = await done(factory.open(database));
  const stores: Record<string, [IDBValidKey, unknown][]> = {};
  for (const name of [...db.objectStoreNames].sort()) {
    const store = db.transaction(name).objectStore(name);
    const keys = await done(store.getAllKeys());
    const values = await done(store.getAll());
    stores[name] = keys.map((key, i) => [key, values[i]]);
  }
  const version = db.version;
  db.close();
  return { version, stores };
}
