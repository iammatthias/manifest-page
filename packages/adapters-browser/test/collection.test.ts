import { describe, expect, test } from 'bun:test';
import { COLLECTION_DATABASE, DEFAULT_PREFERENCES, STUDIO_DATABASE, type HashedRecord, type HashedSnapshot, type LocalId } from '../src';
import { b64, draftInput, environment, failure, founded, hashedRecord, hashedSnapshot, seeded, value } from './fixtures';

async function bundle(seed: number, records: HashedRecord[]): Promise<HashedSnapshot> {
  const input = await founded();
  return hashedSnapshot({
    snapshot: { v: 1, kind: 'snapshot', sequence: seed },
    authorization: { ...input.certificate.approvals[0]!, purpose: 'snapshot' },
    authorityChain: [input.certificate],
    recordProofs: records.map((r, index) => ({ hash: r.hash, proof: { index, siblings: [] } })),
  });
}

const edition = (seed: number) => hashedRecord({ v: 1, kind: 'edition', n: seed } as never);

describe('reader collection', () => {
  test('saves verified bundles, deduplicating records by full hash', async () => {
    const env = environment();
    const collection = await env.collection();
    const shared = await edition(1);
    const first = value(await collection.saveBundle({ snapshot: await bundle(1, [shared]), records: [shared], selectedEditionId: null, label: 'one' }, 0));
    const second = value(
      await collection.saveBundle({ snapshot: await bundle(2, [shared, await edition(2)]), records: [shared, await edition(2)], selectedEditionId: shared.hash, label: 'two' }, 1),
    );
    expect(second.revision).toBe(2);
    collection.close();

    const reopened = await env.collection();
    const state = value(await reopened.read());
    expect(state.metadata).toEqual({ label: '', revision: 2, preferencesRevision: 0 });
    expect(state.items.map((i) => i.label).sort()).toEqual(['one', 'two']);
    expect(value(await reopened.getRecord(shared.hash))).toEqual(shared);
    expect(value(await reopened.getSnapshot(first.item.snapshotHash))?.stored.snapshot).toEqual({ v: 1, kind: 'snapshot', sequence: 1 });
  });

  test('a record under the hash of another record is refused before anything is written', async () => {
    const env = environment();
    const collection = await env.collection();
    const original = await edition(1);
    value(await collection.saveBundle({ snapshot: await bundle(1, [original]), records: [original], selectedEditionId: null, label: 'one' }, 0));
    const forged: HashedRecord = { hash: original.hash, record: { v: 1, kind: 'edition', n: 999 } as never };
    const forgedSnapshot = await bundle(2, [forged]);
    const result = failure(await collection.saveBundle({ snapshot: forgedSnapshot, records: [forged], selectedEditionId: null, label: 'forged' }, 1), 'invalid');
    expect(result.invalid.reason).toContain(original.hash);
    expect(value(await collection.read()).items).toHaveLength(1);
    expect(value(await collection.getSnapshot(forgedSnapshot.hash))).toBeNull();
    expect(value(await collection.getRecord(original.hash))).toEqual(original);
    expect(env.announced).toHaveLength(1);
  });

  test('F7 repro: a forged record saved first cannot lock out the genuine bundle', async () => {
    const env = environment();
    const collection = await env.collection();
    const genuine = await edition(1);
    const forged: HashedRecord = { hash: genuine.hash, record: { v: 1, kind: 'edition', n: 999 } as never };
    failure(await collection.saveBundle({ snapshot: await bundle(1, [forged]), records: [forged], selectedEditionId: null, label: 'forged' }, 0), 'invalid');
    expect(value(await collection.getRecord(genuine.hash))).toBeNull();
    expect(value(await collection.read()).items).toEqual([]);
    value(await collection.saveBundle({ snapshot: await bundle(1, [genuine]), records: [genuine], selectedEditionId: null, label: 'genuine' }, 0));
    expect(value(await collection.getRecord(genuine.hash))).toEqual(genuine);
  });

  test('removal and preferences follow their own revisions', async () => {
    const env = environment();
    const collection = await env.collection();
    const saved = value(await collection.saveBundle({ snapshot: await bundle(1, [await edition(1)]), records: [await edition(1)], selectedEditionId: null, label: 'one' }, 0));
    failure(await collection.removeItem(saved.item.id, 0), 'conflict');
    expect(value(await collection.removeItem(saved.item.id, 1))).toMatchObject({ revision: 2 });

    const dark = { ...DEFAULT_PREFERENCES, colorMode: 'dark' as const };
    expect(value(await collection.setPreferences(dark, 0))).toEqual({ preferencesRevision: 1 });
    expect(failure(await collection.setPreferences(DEFAULT_PREFERENCES, 0), 'conflict').conflict).toMatchObject({ reason: 'stale-revision', actual: 1 });
    failure(await collection.setPreferences({ ...dark, textScale: 300 }, 1), 'invalid');
    const state = value(await collection.read());
    expect(state).toMatchObject({ preferences: dark, metadata: { revision: 2, preferencesRevision: 1 }, items: [] });
    expect(env.announced.map((m) => m.database)).toEqual(['collection', 'collection', 'collection']);
  });

  test('reader and Studio databases are separate', async () => {
    const env = await seeded();
    value(await env.project.saveDraft(draftInput(env.publicationId), null));
    const collection = await env.collection();
    expect(value(await collection.read()).items).toEqual([]);
    const record = await edition(1);
    value(await collection.saveBundle({ snapshot: await bundle(1, [record]), records: [record], selectedEditionId: null, label: 'one' }, 0));

    expect(value(await env.store.getRecord(record.hash))).toBeNull();
    const publisherHash = value(await env.project.load())!.publisher!.publisherHash;
    expect(value(await env.store.getRecord(publisherHash))).not.toBeNull();
    expect(value(await collection.getRecord(publisherHash))).toBeNull();
    const raw = await new Promise<IDBDatabase>((resolve) => {
      const request = env.factory.open(COLLECTION_DATABASE);
      request.onsuccess = () => resolve(request.result);
    });
    expect([...raw.objectStoreNames].sort()).toEqual(['items', 'metadata', 'records', 'snapshots']);
    raw.close();
    const databases = (await env.factory.databases()).map((d) => d.name).sort();
    expect(databases).toEqual([COLLECTION_DATABASE, STUDIO_DATABASE].sort());
  });

  test('removal deletes the records no remaining item reaches and keeps shared and listed ones', async () => {
    const env = environment();
    const collection = await env.collection();
    const shared = await edition(1);
    const onlyFirst = await edition(2);
    // The second item is sparse: its manifest lists edition 3, whose record only the first item carries.
    const listed = await edition(3);
    const manifest = await hashedRecord({
      v: 1,
      kind: 'manifest',
      publications: [{ publicationHash: b64(32, 201), editions: [{ editionHash: listed.hash }] }],
    } as never);
    const first = value(
      await collection.saveBundle({ snapshot: await bundle(1, [shared, onlyFirst, listed]), records: [shared, onlyFirst, listed], selectedEditionId: null, label: 'one' }, 0),
    );
    const second = value(
      await collection.saveBundle({ snapshot: await bundle(2, [shared, manifest]), records: [shared, manifest], selectedEditionId: null, label: 'two' }, 1),
    );
    value(await collection.setPosition(onlyFirst.hash, 400));

    const removed = value(await collection.removeItem(first.item.id, 2));
    expect(removed.revision).toBe(3);
    expect(removed.reclaimedBytes).toBeGreaterThan(0);
    expect(value(await collection.getRecord(onlyFirst.hash))).toBeNull();
    expect(value(await collection.getRecord(shared.hash))).toEqual(shared);
    expect(value(await collection.getRecord(listed.hash))).toEqual(listed);
    expect(value(await collection.getSnapshot(first.item.snapshotHash))).toBeNull();
    expect(value(await collection.getSnapshot(second.item.snapshotHash))).not.toBeNull();
    expect(value(await collection.getPosition(onlyFirst.hash))).toBeNull();
  });

  test('reading positions are kept per edition without touching the revision', async () => {
    const env = environment();
    const collection = await env.collection();
    const record = await edition(1);
    expect(value(await collection.getPosition(record.hash))).toBeNull();
    expect(value(await collection.setPosition(record.hash, 625)).permille).toBe(625);
    expect(value(await collection.getPosition(record.hash))?.permille).toBe(625);
    failure(await collection.setPosition(record.hash, 1001), 'invalid');
    failure(await collection.setPosition('not a hash', 10), 'invalid');
    expect(value(await collection.read()).metadata).toEqual({ label: '', revision: 0, preferencesRevision: 0 });
    expect(env.announced).toHaveLength(0);
  });

  test('exported contents import into an empty collection and merge into a full one', async () => {
    const source = await environment().collection();
    const shared = await edition(1);
    const first = value(await source.saveBundle({ snapshot: await bundle(1, [shared]), records: [shared], selectedEditionId: shared.hash, label: 'one' }, 0));
    const second = await edition(2);
    value(await source.saveBundle({ snapshot: await bundle(2, [shared, second]), records: [shared, second], selectedEditionId: null, label: 'two' }, 1));
    const contents = value(await source.exportContents([first.item.id]));
    expect(contents.items.map((i) => i.label)).toEqual(['one']);
    expect(contents.snapshots.map((s) => s.hash)).toEqual([first.item.snapshotHash]);
    expect(contents.records).toEqual([shared]);
    failure(await source.exportContents(['00000000-0000-4000-8000-000000000000']), 'conflict');

    const env = environment();
    const target = await env.collection();
    const dark = { ...DEFAULT_PREFERENCES, colorMode: 'dark' as const };
    const imported = value(await target.importContents({ ...contents, preferences: dark }, 0));
    expect(imported).toMatchObject({ revision: 1, addedRecords: 1, addedSnapshots: 1 });
    expect(imported.addedItems.map((i) => i.id)).toEqual([first.item.id]);
    expect(value(await target.read())).toMatchObject({ preferences: dark, metadata: { revision: 1, preferencesRevision: 1 } });

    // The same file again adds nothing; an item ID already in use with another snapshot gets a new one.
    const again = value(await target.importContents({ ...contents, preferences: null }, 1));
    expect(again).toMatchObject({ revision: 2, addedRecords: 0, addedSnapshots: 0, addedItems: [] });
    const other = await bundle(3, [shared]);
    const clash = value(await target.importContents({ items: [{ ...contents.items[0]!, snapshotHash: other.hash }], snapshots: [other], records: [shared], preferences: null }, 2));
    expect(clash.addedItems).toHaveLength(1);
    expect(clash.addedItems[0]!.id).not.toBe(first.item.id);
    expect(value(await target.read()).items).toHaveLength(2);
  });

  test('an import with a stale revision stores nothing', async () => {
    const env = environment();
    const collection = await env.collection();
    const original = await edition(1);
    value(await collection.saveBundle({ snapshot: await bundle(1, [original]), records: [original], selectedEditionId: null, label: 'one' }, 0));
    const fresh = await edition(5);
    const snapshot = await bundle(9, [fresh]);
    const item = { id: '11111111-1111-4111-8111-111111111111' as LocalId, snapshotHash: snapshot.hash, selectedEditionId: null, savedAt: '2026-11-21T10:00:00.000Z', label: 'x' };
    failure(await collection.importContents({ items: [item], snapshots: [snapshot], records: [fresh], preferences: null }, 0), 'conflict');
    expect(value(await collection.getRecord(fresh.hash))).toBeNull();
    expect(value(await collection.getSnapshot(snapshot.hash))).toBeNull();
    expect(value(await collection.read()).items).toHaveLength(1);
  });

  test('an import with a record under the wrong hash is refused and stores nothing', async () => {
    const env = environment();
    const collection = await env.collection();
    const original = await edition(1);
    value(await collection.saveBundle({ snapshot: await bundle(1, [original]), records: [original], selectedEditionId: null, label: 'one' }, 0));
    const forged: HashedRecord = { hash: original.hash, record: { v: 1, kind: 'edition', n: 999 } as never };
    const fresh = await edition(5);
    const snapshot = await bundle(9, [fresh, forged]);
    const item = { id: '11111111-1111-4111-8111-111111111111' as LocalId, snapshotHash: snapshot.hash, selectedEditionId: null, savedAt: '2026-11-21T10:00:00.000Z', label: 'x' };
    const refused = failure(await collection.importContents({ items: [item], snapshots: [snapshot], records: [fresh, forged], preferences: null }, 1), 'invalid');
    expect(refused.invalid.reason).toContain(original.hash);
    const wrongSnapshot: HashedSnapshot = { hash: snapshot.hash, stored: (await bundle(10, [fresh])).stored };
    failure(await collection.importContents({ items: [{ ...item, snapshotHash: wrongSnapshot.hash }], snapshots: [wrongSnapshot], records: [fresh], preferences: null }, 1), 'invalid');
    expect(value(await collection.getRecord(fresh.hash))).toBeNull();
    expect(value(await collection.getRecord(original.hash))).toEqual(original);
    expect(value(await collection.getSnapshot(snapshot.hash))).toBeNull();
    expect(value(await collection.read())).toMatchObject({ items: [{ label: 'one' }], metadata: { revision: 1 } });
  });
});
