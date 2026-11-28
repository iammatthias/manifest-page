import { describe, expect, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { openStudio, STUDIO_DATABASE, studioMigrations, type Migration } from '../src';
import { draftInput, environment, failure, seeded, value } from './fixtures';

const rawOpen = (factory: IDBFactory, version?: number) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = version === undefined ? factory.open(STUDIO_DATABASE) : factory.open(STUDIO_DATABASE, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** The current schema version, and the test-only one after it. */
const LATEST = studioMigrations.length;
const NEXT = LATEST + 1;

/** Test-only next version: copies every draft's title into a new index store. */
const v2: Migration = async (db, tx) => {
  db.createObjectStore('draftTitles');
  const drafts = tx.raw.objectStore('drafts');
  const keys = await new Promise<IDBValidKey[]>((resolve) => {
    const request = drafts.getAllKeys();
    request.onsuccess = () => resolve(request.result);
  });
  for (const key of keys) {
    const draft = await new Promise<{ title: string }>((resolve) => {
      const request = drafts.get(key);
      request.onsuccess = () => resolve(request.result);
    });
    await tx.put('draftTitles', draft.title, key);
  }
};

describe('opening', () => {
  test('a database written by a newer schema returns newer-schema and keeps its data', async () => {
    const env = await seeded();
    value(await env.project.saveDraft(draftInput(env.publicationId), null));
    env.store.close();
    // A newer build upgraded the database.
    const newer = value(await openStudio({ factory: env.factory, channel: null, migrations: [...studioMigrations, v2] }));
    newer.close();

    const result = failure(await openStudio({ factory: env.factory, channel: null }), 'storage-error');
    expect(result.error).toEqual({ code: 'STORAGE_UNAVAILABLE', reason: 'newer-schema', supportedVersion: LATEST, foundVersion: NEXT });

    const db = await rawOpen(env.factory);
    expect(db.version).toBe(NEXT);
    const count = await new Promise<number>((resolve) => {
      const request = db.transaction('drafts').objectStore('drafts').count();
      request.onsuccess = () => resolve(request.result);
    });
    expect(count).toBe(1);
    db.close();
  });

  test('an upgrade blocked by another tab returns blocked', async () => {
    const env = environment();
    const { factory } = env;
    (await env.studio()).close();
    const old = await rawOpen(factory, LATEST); // An old tab that ignores versionchange.
    const result = failure(await openStudio({ factory, channel: null, migrations: [...studioMigrations, v2] }), 'storage-error');
    expect(result.error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', reason: 'blocked' });
    old.close();
    // The abandoned upgrade must not run once the old tab lets go.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const raw = await rawOpen(factory);
    expect(raw.version).toBe(LATEST);
    raw.close();
  });

  test('an open that throws returns unavailable', async () => {
    const refusing = { open: () => { throw new DOMException('denied', 'SecurityError'); } } as unknown as IDBFactory;
    expect(failure(await openStudio({ factory: refusing }), 'storage-error').error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', reason: 'unavailable' });
  });

  test('an open request that fails returns unavailable', async () => {
    const failing = {
      open() {
        const request = { error: new DOMException('disk', 'UnknownError') } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror?.(new Event('error')));
        return request;
      },
    } as unknown as IDBFactory;
    expect(failure(await openStudio({ factory: failing }), 'storage-error').error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', reason: 'unavailable' });
  });

  test('no IndexedDB at all returns unavailable', async () => {
    const saved = globalThis.indexedDB;
    // @ts-expect-error simulate a platform without IndexedDB
    delete globalThis.indexedDB;
    try {
      expect(failure(await openStudio({ channel: null }), 'storage-error').error.reason).toBe('unavailable');
    } finally {
      if (saved) globalThis.indexedDB = saved;
    }
  });

  test('a connection closed by an upgrade in another tab reports closed', async () => {
    const env = await seeded();
    value(await openStudio({ factory: env.factory, channel: null, migrations: [...studioMigrations, v2] })).close();
    const result = failure(await env.project.saveDraft(draftInput(env.publicationId), null), 'storage-error');
    expect(result.error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', reason: 'closed' });
  });

  test('the store tells its page when an upgrade or a delete in another tab closed it', async () => {
    const factory = new IDBFactory();
    const heard: unknown[] = [];
    value(await openStudio({ factory, channel: null, onClose: (closed) => heard.push(closed) }));
    value(await openStudio({ factory, channel: null, migrations: [...studioMigrations, v2] })).close();
    expect(heard).toEqual([{ code: 'STORAGE_UNAVAILABLE', reason: 'closed', detail: 'upgraded' }]);

    value(await openStudio({ factory, channel: null, migrations: [...studioMigrations, v2], onClose: (closed) => heard.push(closed) }));
    await new Promise((resolve) => (factory.deleteDatabase(STUDIO_DATABASE).onsuccess = resolve));
    expect(heard[1]).toEqual({ code: 'STORAGE_UNAVAILABLE', reason: 'closed', detail: 'deleted' });
  });
});

describe('migrations', () => {
  test('the current version to a test-only next version runs and preserves data', async () => {
    const env = await seeded();
    const draft = draftInput(env.publicationId);
    value(await env.project.saveDraft(draft, null));
    env.store.close();

    const upgraded = value(await openStudio({ factory: env.factory, channel: null, migrations: [...studioMigrations, v2] }));
    expect(value(await upgraded.project(env.project.projectId).loadDraft(draft.id))).toMatchObject(draft);
    upgraded.close();
    const raw = await rawOpen(env.factory);
    expect(raw.version).toBe(NEXT);
    const title = await new Promise((resolve) => {
      const request = raw.transaction('draftTitles').objectStore('draftTitles').get([env.project.projectId, draft.id]);
      request.onsuccess = () => resolve(request.result);
    });
    expect(title).toBe(draft.title);
    raw.close();
  });

  test('a migration that fails partway rolls back to the current version with data intact', async () => {
    const env = await seeded();
    const draft = draftInput(env.publicationId);
    value(await env.project.saveDraft(draft, null));
    env.store.close();

    const broken: Migration = async (db, tx) => {
      await v2(db, tx); // Writes the new store, then fails.
      throw new Error('precondition failed');
    };
    const result = failure(await openStudio({ factory: env.factory, channel: null, migrations: [...studioMigrations, broken] }), 'storage-error');
    expect(result.error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', reason: 'migration-failed', fromVersion: LATEST, toVersion: NEXT });

    const raw = await rawOpen(env.factory);
    expect(raw.version).toBe(LATEST);
    expect([...raw.objectStoreNames]).not.toContain('draftTitles');
    raw.close();
    const reopened = await env.studio();
    expect(value(await reopened.project(env.project.projectId).loadDraft(draft.id))).toMatchObject(draft);
  });

  test('damaged stored data is reported, not replaced', async () => {
    const env = await seeded();
    const draft = draftInput(env.publicationId);
    value(await env.project.saveDraft(draft, null));
    env.store.close();
    const db = await rawOpen(env.factory, LATEST);
    const key = [env.project.projectId, draft.id];
    await new Promise((resolve) => {
      const request = db.transaction('drafts', 'readwrite').objectStore('drafts').put({ id: draft.id, markdown: 42 }, key);
      request.onsuccess = resolve;
    });
    db.close();

    const reopened = await env.studio();
    const project = reopened.project(env.project.projectId);
    expect(failure(await project.loadDraft(draft.id), 'storage-error').error).toMatchObject({ reason: 'damaged', store: 'drafts' });
    expect(failure(await project.saveDraft(draft, 0), 'storage-error').error).toMatchObject({ reason: 'damaged' });
    const raw = await rawOpen(env.factory, LATEST);
    const stored = await new Promise((resolve) => {
      const request = raw.transaction('drafts').objectStore('drafts').get(key);
      request.onsuccess = () => resolve(request.result);
    });
    expect(stored).toEqual({ id: draft.id, markdown: 42 });
    raw.close();
  });
});
