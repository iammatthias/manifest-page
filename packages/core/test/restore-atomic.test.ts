// SYNTHETIC passkeys: software keys stand in for the passkey (see v2/support.ts).
// CS-01 (factory/reviews/codex-core-signing.md): an explicit apply commits atomically (spec/API.md,
// project.import). A restore whose file brings a new publication and a counting close of one held
// here takes both or neither; a storage failure while removing the closed publication leaves nothing applied.
import { expect, test } from 'bun:test';
import { IDBObjectStore } from 'fake-indexeddb';
import { backup, restoreNew } from './custody-world';
import { freshV2, mergeFile } from './backup-support';
import { commitWith, publishNext2, v2World } from './v2/support';

/** B restored Gone from A; A then closes Gone with a signature, publishes Arrived, and backs up. */
async function closeAndArrive() {
  const a = await v2World();
  const gone = await a.publication('Gone');
  await publishNext2(a, a.authenticator, gone.publicationId, 'G1');
  const b = await freshV2(a);
  const projectId = (await restoreNew(b.caller, (await backup(a, a.projectId)).bytes)).applied.projectId!;
  await commitWith(a, a.authenticator, (await a.data2('publication.prepareClose', { projectId: a.projectId, publicationId: gone.publicationId })).ceremony!);
  const arrived = await a.publication('Arrived');
  await publishNext2(a, a.authenticator, arrived.publicationId, 'A1');
  const file = await backup(a, a.projectId);
  const shelf = async () => {
    const r = await b.side(projectId).data2('publication.list', { projectId, cursor: null, limit: 50 });
    return { titles: r.items.map((p) => p.title).sort(), revision: r.projectRevision };
  };
  return { b, projectId, file, shelf };
}

test('a failure while removing the closed publication leaves the restore unapplied, and a retry applies it whole', async () => {
  const { b, projectId, file, shelf } = await closeAndArrive();
  expect(await shelf()).toEqual({ titles: ['Gone'], revision: 1 });
  const remove = IDBObjectStore.prototype.delete;
  let tripped = false;
  IDBObjectStore.prototype.delete = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['delete']>) {
    if (!tripped && this.name === 'logs') {
      tripped = true;
      throw new DOMException('review: interrupt close transaction', 'UnknownError');
    }
    return remove.apply(this, args);
  };
  let result: Awaited<ReturnType<typeof mergeFile>>;
  try {
    result = await mergeFile(b.caller, file.bytes, projectId);
  } finally {
    IDBObjectStore.prototype.delete = remove;
  }
  expect(tripped).toBe(true);
  expect(result.apply?.ok === false && result.apply.error.code).toBe('STORAGE_UNAVAILABLE');
  expect(await shelf()).toEqual({ titles: ['Gone'], revision: 1 });

  const retry = await mergeFile(b.caller, file.bytes, projectId);
  expect(retry.apply?.ok).toBe(true);
  expect(await shelf()).toEqual({ titles: ['Arrived'], revision: 2 });
});
