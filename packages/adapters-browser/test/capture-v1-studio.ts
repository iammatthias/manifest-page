// Writes fixtures/v1-studio.json: every object store of a version 3 Studio database written by the
// version 1 path of the core service (the build before protocol version 2). Run once and commit
// the JSON; tests read it and never regenerate it:
//
//   bun packages/adapters-browser/test/capture-v1-studio.ts
//
// SYNTHETIC signer: world() signs with the seeded software authenticator of core's test/deterministic.ts.
// A side branch cannot be made through the service (a publication's head only moves forward), so
// this script rewinds the publication's head and the project's selected snapshot with raw
// IndexedDB writes, which is what a restore of an older backup leaves behind. The service then
// publishes a second edition on the older head.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultSelection, world } from '../../core/test/harness';

const w = await world({ seed: 'fixtures/v1-studio' });
const db: IDBDatabase = (w.store as unknown as { db: IDBDatabase }).db;
const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const project = w.store.project(w.projectId);
const must = <T>(outcome: { kind: string; value?: T }): T => {
  if (outcome.kind !== 'ok') throw new Error(`store failed: ${JSON.stringify(outcome)}`);
  return outcome.value as T;
};

async function publishNew(publicationId: string, title: string, markdown: string) {
  const draft = await w.draft(publicationId, markdown, title);
  const result = await w.publish((await w.ready(draft.id)).preparationId);
  if (!result.ok) throw new Error(`publish failed: ${JSON.stringify(result.error)}`);
  const state = must(await project.load()) as { metadata: { selectedSnapshotHash: string } };
  return { draftId: draft.id, editionId: result.data.editionId, snapshotHash: state.metadata.selectedSnapshotHash };
}

// Publication one: four editions, then a fifth that is later abandoned to a side branch.
const one = (await w.publication('Field Notes')).publicationId;
const chain = [];
for (const n of [1, 2, 3, 4]) chain.push(await publishNew(one, `Issue ${n}`, `# Issue ${n}\n\nWe walked ${n} miles to the river.`));
const abandoned = await publishNew(one, 'Issue 5, first try', '# Issue 5\n\nThis edition lost the branch.');

// Rewind to edition four (raw writes, one transaction), then publish another edition on it.
const four = chain[3]!;
{
  const tx = db.transaction(['publications', 'projects'], 'readwrite');
  const pubKey = [w.projectId, one];
  const publication = await done(tx.objectStore('publications').get(pubKey));
  tx.objectStore('publications').put({ ...publication, head: four.editionId }, pubKey);
  const metadata = await done(tx.objectStore('projects').get(w.projectId));
  tx.objectStore('projects').put({ ...metadata, selectedSnapshotHash: four.snapshotHash }, w.projectId);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
const winner = await publishNew(one, 'Issue 5', '# Issue 5\n\nThis edition kept the head.');

// Publication two: two editions.
const two = (await w.publication('Night Shift')).publicationId;
const second = [await publishNew(two, 'Night one', '# Night one\n\nThe press hums.'), await publishNew(two, 'Night two', '# Night two\n\nThe press stops.')];

// An unbound draft, a bound draft, and a pending preparation that was never published.
const unbound = (await w.data('draft.create', { projectId: w.projectId, publicationId: null, expectedRevision: (await w.data('publisher.read', { projectId: w.projectId })).projectRevision, title: 'Loose notes', markdown: '# Loose notes' })).draft;
const bound = await w.draft(two, '# Night three\n\nStill a draft.', 'Night three');
const prepared = await w.draft(one, '# Issue 6\n\nPrepared, never published.', 'Issue 6');
const pending = await w.ready(prepared.id);

const stores = [];
for (const name of [...db.objectStoreNames].sort()) {
  const store = db.transaction(name).objectStore(name);
  const keys = await done(store.getAllKeys());
  const values = await done(store.getAll());
  const indexes = [...store.indexNames].map((index) => {
    const { keyPath, unique, multiEntry } = store.index(index);
    return { name: index, keyPath, unique, multiEntry };
  });
  stores.push({ name, indexes, entries: keys.map((key, i) => [key, values[i]]) });
}

const dump = {
  database: db.name,
  version: db.version,
  projectId: w.projectId,
  publisherId: w.publisherId,
  publications: {
    one: { publicationId: one, chain: [...chain, winner].map((e) => e.editionId), sideBranch: [abandoned.editionId], head: winner.editionId, snapshotHash: winner.snapshotHash },
    two: { publicationId: two, chain: second.map((e) => e.editionId), sideBranch: [], head: second[1]!.editionId, snapshotHash: second[1]!.snapshotHash },
  },
  drafts: { unbound: unbound.id, bound: bound.id, preparedForPending: prepared.id },
  pendingPreparationId: pending.preparationId,
  stores,
};
writeFileSync(join(import.meta.dir, 'fixtures/v1-studio.json'), `${JSON.stringify(dump, null, 1)}\n`);
console.log(`wrote v1-studio.json: ${stores.map((s) => `${s.name} ${s.entries.length}`).join(', ')}`);
