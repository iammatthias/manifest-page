// Writes base-v1.json: the raw contents of a Studio database written by an older build's own
// code, for migration.test.ts. Run it against a checkout of that build:
//
//   git worktree add --detach /tmp/base ed97617 && (cd /tmp/base && bun install)
//   bun packages/core/test/migration/dump-base.ts /tmp/base
//
// SYNTHETIC signer: the older build's seeded test world (test/deterministic.ts) signs.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2];
if (!base) throw new Error('usage: bun dump-base.ts <checkout of the older build>');
const commit = execFileSync('git', ['-C', base, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const { world, defaultSelection } = await import(join(base, 'packages/core/test/harness.ts'));

const w = await world({ seed: 'migration/base-v1' });
const { publicationId } = await w.publication('Field Notes');
const published = await w.draft(publicationId, '# Issue one\n\nWe walked to the river.', 'Issue one');
const result = await w.publish((await w.ready(published.id)).preparationId);
if (!result.ok) throw new Error(`publish failed: ${JSON.stringify(result.error)}`);
const pending = await w.draft(publicationId, '# Issue two\n\nWe walked back.', 'Issue two');
const editionId = result.data.editionId;
await w.ready(pending.id, {
  selection: defaultSelection({ publications: [{ publicationId, editionIds: [editionId], contentEditionIds: [], head: null }] }),
});

const db: IDBDatabase = (w.store as unknown as { db: IDBDatabase }).db;
const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const stores = [];
for (const name of [...db.objectStoreNames].sort()) {
  const store = db.transaction(name).objectStore(name);
  const keys = await done(store.getAllKeys());
  const values = await done(store.getAll());
  const indexes = [...store.indexNames].map((index) => {
    const { keyPath, unique, multiEntry } = store.index(index);
    return { name: index, keyPath, unique, multiEntry };
  });
  stores.push({ name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes, entries: keys.map((key, i) => [key, values[i]]) });
}

const dump = { database: db.name, version: db.version, commit, projectId: w.projectId, publicationId, editionId, drafts: { published: published.id, pending: pending.id }, stores };
writeFileSync(join(import.meta.dir, 'base-v1.json'), `${JSON.stringify(dump, null, 2)}\n`);
console.log(`wrote base-v1.json from ${commit}: ${stores.map((s) => `${s.name} ${s.entries.length}`).join(', ')}`);
