import { describe, expect, test } from 'bun:test';
import { IDBObjectStore } from 'fake-indexeddb';
import { newLocalId, type HashedRecord, type HashedSnapshot, type Preparation, type PublicationCommit } from '../src';
import { b64, draftInput, failure, founded, hashedRecord, hashedSnapshot, seeded, value } from './fixtures';

async function prepared() {
  const env = await seeded();
  const draft = draftInput(env.publicationId);
  value(await env.project.saveDraft(draft, null));
  const projectRevision = value(await env.project.load())!.metadata.revision;
  const edition: HashedRecord = await hashedRecord({ v: 1, kind: 'edition', title: 'Issue one' } as never);
  const certificate = (await founded()).certificate;
  const snapshot: HashedSnapshot = await hashedSnapshot({
    snapshot: { v: 1, kind: 'snapshot', sequence: 1 },
    authorization: { ...certificate.approvals[0]!, purpose: 'snapshot' },
    authorityChain: [certificate],
    recordProofs: [{ hash: edition.hash, proof: { index: 0, siblings: [] } }],
  } as never);
  const preparation: Preparation = {
    preparationId: b64(32, 22),
    binding: {
      snapshotHash: snapshot.hash,
      draftId: draft.id,
      draftRevision: 0,
      projectRevision,
      settingsRevisions: [{ publicationId: env.publicationId, revision: 0 }],
      authorityHash: b64(32, 23),
      expectedHead: null,
      policyVersion: 'manifest-policy-1',
      outputFormat: 'url',
    },
    records: [edition],
    snapshot: snapshot.stored.snapshot,
    createdAt: '2026-11-21T10:00:00.000Z',
  };
  value(await env.project.savePreparation(preparation));
  const commit: PublicationCommit = {
    preparationId: preparation.preparationId,
    requestId: newLocalId(),
    expected: { projectRevision, draft: { id: draft.id, revision: 0 }, publications: [{ publicationId: env.publicationId, settingsRevision: 0, head: null }] },
    records: [edition],
    snapshot,
    heads: [{ publicationId: env.publicationId, head: snapshot.hash, frozenPublicationHash: b64(32, 24) }],
    output: { editionId: edition.hash, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 25), selectedEditionId: edition.hash },
  };
  return { ...env, draft, commit, preparation, projectRevision };
}

describe('publication commit', () => {
  test('preparations do not change the project revision', async () => {
    const { project, projectRevision, preparation } = await prepared();
    expect(value(await project.load())!.metadata.revision).toBe(projectRevision);
    expect(value(await project.loadPreparation(preparation.preparationId))).toEqual(preparation);
  });

  test('writes records, snapshot, head and receipt together', async () => {
    const { project, commit, publicationId, store, projectRevision, preparation } = await prepared();
    const { receipt, replayed } = value(await project.commitPublication(commit));
    expect(replayed).toBe(false);
    expect(receipt).toMatchObject({ requestId: commit.requestId, snapshotHash: commit.snapshot.hash, committedRevision: projectRevision + 1 });
    expect(value(await project.load())!.metadata).toMatchObject({ revision: projectRevision + 1, selectedSnapshotHash: commit.snapshot.hash });
    expect(value(await project.loadPublication(publicationId))).toMatchObject({ head: commit.snapshot.hash, settingsRevision: 0 });
    expect(value(await project.loadSnapshot(commit.snapshot.hash))).toEqual(commit.snapshot);
    expect(value(await store.getRecord(commit.records[0]!.hash))).toEqual(commit.records[0]!);
    expect(value(await project.loadReceipt(commit.requestId))).toEqual(receipt);
    expect(value(await project.loadPreparation(preparation.preparationId))).toBeNull();
  });

  test('repeating a committed request returns the original receipt without writing', async () => {
    const { project, commit, announced } = await prepared();
    const first = value(await project.commitPublication(commit));
    const count = announced.length;
    const again = value(await project.commitPublication(commit));
    expect(again).toEqual({ receipt: first.receipt, replayed: true });
    // A new requestId for the same preparation aliases the same receipt.
    expect(value(await project.commitPublication({ ...commit, requestId: newLocalId() }))).toEqual({ receipt: first.receipt, replayed: true });
    expect(announced).toHaveLength(count);
  });

  test('reusing a requestId for another preparation is REQUEST_CONFLICT', async () => {
    const { project, commit } = await prepared();
    value(await project.commitPublication(commit));
    const reused = failure(await project.commitPublication({ ...commit, preparationId: b64(32, 30) }), 'conflict');
    expect(reused.conflict).toMatchObject({ code: 'REQUEST_CONFLICT', preparationId: commit.preparationId });
  });

  test('a draft edited after preparation makes the commit STALE_PREPARATION and writes nothing', async () => {
    const { project, commit, draft, publicationId, store } = await prepared();
    value(await project.saveDraft({ ...draft, markdown: 'edited in another tab' }, 0));
    const before = value(await project.load());
    const result = failure(await project.commitPublication(commit), 'conflict');
    expect(result.conflict).toMatchObject({ code: 'STALE_PREPARATION' });
    expect(value(await project.load())).toEqual(before);
    expect(value(await project.loadPublication(publicationId))!.head).toBeNull();
    expect(value(await project.loadReceipt(commit.requestId))).toBeNull();
    expect(value(await store.getRecord(commit.records[0]!.hash))).toBeNull();
  });

  test('a fault during the commit leaves the previous project state', async () => {
    const { project, commit, publicationId, store, announced } = await prepared();
    const before = value(await project.load());
    const count = announced.length;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'receipts') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    };
    try {
      expect(failure(await project.commitPublication(commit), 'storage-error').error.code).toBe('STORAGE_QUOTA');
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    expect(value(await project.load())).toEqual(before);
    expect(value(await project.loadPublication(publicationId))!.head).toBeNull();
    expect(value(await project.loadSnapshot(commit.snapshot.hash))).toBeNull();
    expect(value(await store.getRecord(commit.records[0]!.hash))).toBeNull();
    expect(value(await project.loadPreparation(commit.preparationId))).not.toBeNull();
    expect(announced).toHaveLength(count);
    // The same frozen commit succeeds on retry.
    expect(value(await project.commitPublication(commit)).replayed).toBe(false);
  });
});

describe('claimed hashes are recomputed before the transaction (F7)', () => {
  test('a forged record under a genuine hash is refused and the store is unchanged', async () => {
    const { project, store, commit, projectRevision, preparation } = await prepared();
    const genuine = commit.records[0]!;
    const forged = { ...commit, records: [{ hash: genuine.hash, record: { v: 1, kind: 'edition', title: 'Not what was signed' } as never }] };
    const refused = failure(await project.commitPublication(forged), 'invalid');
    expect(refused.invalid.reason).toContain(genuine.hash);
    expect(value(await store.getRecord(genuine.hash))).toBeNull();
    expect(value(await project.loadSnapshot(commit.snapshot.hash))).toBeNull();
    expect(value(await project.load())!.metadata.revision).toBe(projectRevision);
    expect(value(await project.loadPreparation(preparation.preparationId))).toEqual(preparation);
    // The genuine commit still goes through afterwards.
    expect(value(await project.commitPublication(commit)).replayed).toBe(false);
    expect(value(await store.getRecord(genuine.hash))).toEqual(genuine);
  });

  test('a snapshot under a hash that is not its own is refused', async () => {
    const { project, commit, projectRevision } = await prepared();
    const forged = { ...commit, snapshot: { ...commit.snapshot, hash: b64(32, 99) } };
    expect(failure(await project.commitPublication(forged), 'invalid').invalid.reason).toContain(b64(32, 99));
    expect(value(await project.load())!.metadata.revision).toBe(projectRevision);
  });
});
