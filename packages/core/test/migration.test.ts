// SYNTHETIC signer: the dump was written with the seeded authenticator of test/deterministic.ts.
//
// A Studio database written by the build at ed97617 (migration/base-v1.json, made by
// migration/dump-base.ts from that build's own code) opens in this build, keeps every draft's
// publication, publishes the preparation the old build left, and takes drafts with no publication.
import { describe, expect, test } from 'bun:test';
import { openStudio, STUDIO_DATABASE, studioMigrations, type StudioStore } from '@manifest/adapters-browser';
import { IDBFactory } from 'fake-indexeddb';
import { AuthorService, type DataOf, type OperationName, type ParamsOf } from '../src';
import { compileInProcess } from '../src/in-process';
import { deterministicAuthenticator } from './deterministic';
import { conform, defaultSelection, inspect, PRODUCTION_READER, verified } from './harness';
import dumped from './migration/base-v1.json';
import { PROFILE } from './software-authenticator';

type Dump = {
  database: string;
  version: number;
  stores: { name: string; indexes: { name: string; keyPath: string; unique: boolean; multiEntry: boolean }[]; entries: [IDBValidKey, unknown][] }[];
};

const base = dumped as unknown as Dump & { projectId: string; publicationId: string; editionId: string; drafts: { published: string; pending: string } };

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Writes the dump into a fresh factory at its own version, with raw IndexedDB calls only. */
async function restore(dump: Dump): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const open = factory.open(dump.database, dump.version);
  open.onupgradeneeded = () => {
    for (const store of dump.stores) {
      const created = open.result.createObjectStore(store.name);
      for (const { name, keyPath, unique, multiEntry } of store.indexes) created.createIndex(name, keyPath, { unique, multiEntry });
    }
  };
  const db = await done(open);
  const tx = db.transaction(dump.stores.map((s) => s.name), 'readwrite');
  for (const store of dump.stores) for (const [key, value] of store.entries) tx.objectStore(store.name).put(value, key);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  db.close();
  return factory;
}

const rawVersion = async (factory: IDBFactory) => {
  const db = await done(factory.open(STUDIO_DATABASE));
  const version = db.version;
  db.close();
  return version;
};

function serviceOver(store: StudioStore) {
  const authenticator = deterministicAuthenticator('migration/base-v1');
  const service = new AuthorService({
    format: 1,
    store,
    signer: (input) => authenticator.prove(input),
    profile: PROFILE,
    compile: compileInProcess,
    readerOrigin: PRODUCTION_READER,
    now: () => '2026-11-22T10:00:00.000Z',
    random: (length) => crypto.getRandomValues(new Uint8Array(length)),
  });
  async function data<Op extends OperationName>(operation: Op, params: ParamsOf<Op>): Promise<DataOf[Op]> {
    const request = { apiVersion: 1 as const, operation, requestId: crypto.randomUUID(), params };
    const response = await service.call(request);
    conform(operation, request, response);
    if (!response.ok) throw new Error(`${operation} failed: ${JSON.stringify(response.error)}`);
    return response.data;
  }
  return data;
}

describe('a database written by the build at ed97617', () => {
  test('opens at the current version with every draft keeping its publication', async () => {
    const factory = await restore(base);
    expect(await rawVersion(factory)).toBe(1);
    const opened = await openStudio({ factory, channel: null });
    if (opened.kind !== 'ok') throw new Error(`did not open: ${JSON.stringify(opened)}`);
    expect(await rawVersion(factory)).toBe(studioMigrations.length);
    const data = serviceOver(opened.value);
    const projectId = base.projectId;

    const { items: drafts } = await data('draft.list', { projectId, publicationId: null, cursor: null, limit: 50 });
    expect(drafts.map((d) => [d.id, d.publicationId]).sort()).toEqual(
      [
        [base.drafts.published, base.publicationId],
        [base.drafts.pending, base.publicationId],
      ].sort(),
    );
    const { items: publications } = await data('publication.list', { projectId, cursor: null, limit: 50 });
    expect(publications).toEqual([expect.objectContaining({ publicationId: base.publicationId, head: base.editionId })]);
    expect((await data('publisher.read', { projectId })).publisher).not.toBeNull();
    opened.value.close();
  });

  test('publishes the preparation the old build left, then takes a draft with no publication', async () => {
    const factory = await restore(base);
    const opened = await openStudio({ factory, channel: null });
    if (opened.kind !== 'ok') throw new Error('did not open');
    const data = serviceOver(opened.value);
    const projectId = base.projectId;
    const preparationId = base.stores.find((s) => s.name === 'preparations')!.entries[0]![1] as { preparationId: string };

    expect((await data('preparation.read', { projectId, preparationId: preparationId.preparationId })).state).toBe('ready');
    const published = await data('edition.publish', { projectId, preparationId: preparationId.preparationId });
    const inspection = verified(await inspect({ form: 'url', url: published.url! }));
    expect(inspection.verified.selectedEdition).toBe(published.editionId);

    const revision = (await data('publisher.read', { projectId })).projectRevision;
    const { draft } = await data('draft.create', { projectId, publicationId: null, expectedRevision: revision, title: 'Next', markdown: '# Next\n\nLater.' });
    expect(draft.publicationId).toBeNull();
    const bound = await data('draft.write', { projectId, draftId: draft.id, expectedRevision: draft.revision, title: draft.title, markdown: draft.markdown, publicationId: base.publicationId });
    const prepared = await data('edition.prepare', {
      projectId,
      draftId: draft.id,
      expectedRevision: bound.draft.revision,
      selection: defaultSelection(),
      includeSource: false,
      outputFormat: 'url',
    });
    expect(prepared.state).toBe('ready');
    opened.value.close();

    // The old build only knows version 1, so it refuses the upgraded database instead of reading a
    // draft with no publication as damaged.
    const old = await openStudio({ factory, channel: null, migrations: studioMigrations.slice(0, 1) });
    expect(old).toMatchObject({ kind: 'storage-error', error: { code: 'STORAGE_UNAVAILABLE', reason: 'newer-schema', supportedVersion: 1 } });
  });
});
