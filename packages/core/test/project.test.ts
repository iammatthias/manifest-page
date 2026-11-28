// SYNTHETIC passkeys: see software-credentials.ts.
//
// Project backup and restore across separate in-memory browsers (DATA.md MP-LOC-004 to
// MP-LOC-008): what a restore brings back, that publishing continues after it, how it merges
// into a browser that already holds the publisher, and deletion with its scope digest.
import { describe, expect, test } from 'bun:test';
import type { LocalId } from '@manifest/adapters-browser';
import type { ChallengeInput } from '@manifest/protocol';
import { IDBObjectStore } from 'fake-indexeddb';
import { SignerError } from '../src';
import type { CredentialPort } from '../src/credentials';
import { inspect, verified } from './harness';
import { applyMerge, backup, browser, contents, custodyWorld, guard, previewMerge, publishNext, restoreNew, revisionOf } from './custody-world';

/** A writer with two editions, a second passkey added between them, and a draft with no publication. */
async function writerWithHistory() {
  const setup = await custodyWorld();
  const { w } = setup;
  const { publicationId } = await w.publication();
  const first = await publishNext(w, w.projectId, publicationId, 'River');
  const added = await w.data('publisher.addCredential', { ...(await guard(w, w.projectId)), label: 'Security key' });
  const second = await publishNext(w, w.projectId, publicationId, 'Heron');
  await w.data('draft.create', { projectId: w.projectId, publicationId: null, expectedRevision: await revisionOf(w, w.projectId), title: 'Loose', markdown: '# Loose\n\nNo home yet.' });
  return { ...setup, publicationId, first, second, added };
}

describe('backup and restore in another browser', () => {
  test('restores the same drafts, publications, editions and passkey history, and the next edition follows the last', async () => {
    const { w, first, second } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    expect(file.filename).toMatch(/^field-notes-\d{4}-\d{2}-\d{2}\.manifest-project$/);
    expect(file.byteLength).toBe(Buffer.from(file.bytes, 'base64url').length);

    const other = await browser(w);
    const { preview, applied } = await restoreNew(other, file.bytes);
    expect(preview.conflicts).toEqual([]);
    expect(preview.publisherIds).toEqual([w.publisherId]);
    expect(preview.counts).toMatchObject({ drafts: 3, publications: 1, snapshots: 2 });
    expect(preview.diagnostics.map((d) => d.code)).toContain('backup-holds-no-passkey');
    expect(applied.projectId).not.toBe(w.projectId);

    const here = await contents(w, w.projectId);
    const there = await contents(other, applied.projectId!);
    expect(there).toEqual(here);
    expect(there.drafts.some((d) => d.publicationId === null)).toBe(true);
    expect(there.chain).toHaveLength(2);

    // Imported receipts are history: they never replay a publish.
    expect(await other.store.project(applied.projectId as LocalId).loadReceipt(second.receiptId)).toEqual({ kind: 'ok', value: null });

    // The writer still has the passkey, so publishing continues where the last edition left off.
    const third = await publishNext(other, applied.projectId!, here.publications[0]!.publicationId, 'Kingfisher');
    const inspected = verified(await inspect({ form: 'url', url: third.url! }));
    const edition = inspected.verified.records.get(third.editionId!);
    expect(edition?.kind === 'edition' && edition.previous).toBe(second.editionId);
    expect(inspected.verified.bundle.authorityChain).toEqual(there.chain);
    expect(verified(await inspect({ form: 'url', url: first.url! })).verified.publisherId).toBe(w.publisherId);
  });

  test('restoring as a new project where the publisher already is reports the project to restore into', async () => {
    const { w } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    const preview = await w.data('project.import', { bytes: file.bytes, mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
    expect(preview.summary.conflicts).toEqual([expect.objectContaining({ kind: 'id', localId: w.projectId, identity: w.publisherId })]);
    const refused = await w.error('project.import', { bytes: file.bytes, mode: 'apply', destinationProjectId: null, expectedRevision: 0, previewDigest: preview.summary.previewDigest, strategy: 'new' });
    expect([refused.code, refused.diagnosticCode]).toEqual(['IMPORT_CONFLICT', 'conflict-id']);

    // Merging the same backup back changes nothing a writer can see.
    const before = await contents(w, w.projectId);
    const merge = await previewMerge(w, file.bytes, w.projectId);
    expect(merge.conflicts).toEqual([]);
    const applied = await applyMerge(w, file.bytes, w.projectId, merge.previewDigest);
    expect(applied.ok).toBe(true);
    expect(await contents(w, w.projectId)).toEqual(before);
  });
});

describe('merging into a browser that signed in first', () => {
  /** A second browser where "Use a passkey you already have" rebuilt the publisher at epoch zero. */
  async function signedIn(w: Awaited<ReturnType<typeof writerWithHistory>>['w'], host: Parameters<typeof browser>[1] = {}) {
    const other = await browser(w, host);
    const { chain } = await contents(w, w.projectId);
    const { publisher } = await w.data('publisher.read', { projectId: w.projectId });
    const record = await w.store.getRecord(publisher!.publisherHash);
    if (record.kind !== 'ok' || record.value?.record.kind !== 'publisher') throw new Error('no publisher record');
    const founded = await other.store.commitFoundedPublisher(
      { publisher: record.value.record, certificate: chain[0]!, userHandle: publisher!.userHandle, displayLabel: '', credential: { label: '', transports: [] } },
      { project: 'new', label: '' },
    );
    if (founded.kind !== 'ok') throw new Error('not founded');
    return { other, projectId: founded.value.projectId };
  }

  test('a backup whose passkey history extends this one advances it, and the drafts written here stay', async () => {
    const { w, publicationId, second } = await writerWithHistory();
    const { other, projectId } = await signedIn(w);
    await other.data('draft.create', { projectId, publicationId: null, expectedRevision: await revisionOf(other, projectId), title: 'Written here', markdown: '# Here\n' });
    const file = await backup(w, w.projectId);

    const preview = await previewMerge(other, file.bytes, projectId);
    expect(preview.conflicts).toEqual([]);
    expect(preview.diagnostics.map((d) => d.code)).toEqual(['backup-holds-no-passkey', 'passkey-history-newer']);
    const applied = await applyMerge(other, file.bytes, projectId, preview.previewDigest);
    expect(applied.ok).toBe(true);

    const merged = await contents(other, projectId);
    const original = await contents(w, w.projectId);
    expect(merged.chain).toEqual(original.chain);
    expect(merged.publications).toEqual(original.publications);
    expect(merged.drafts.map((d) => d.title).sort()).toEqual([...original.drafts.map((d) => d.title), 'Written here'].sort());

    const next = await publishNext(other, projectId, publicationId, 'Merged');
    const edition = verified(await inspect({ form: 'url', url: next.url! })).verified.records.get(next.editionId!);
    expect(edition?.kind === 'edition' && edition.previous).toBe(second.editionId);
  });

  test('passkey histories that went different ways block the merge and change nothing', async () => {
    const { w, credentials } = await writerWithHistory();
    const { other, projectId } = await signedIn(w, { credentials: credentials.port });
    await other.data('publisher.addCredential', { ...(await guard(other, projectId)), label: 'Added in this browser' });
    const before = await contents(other, projectId);
    const file = await backup(w, w.projectId);

    const preview = await previewMerge(other, file.bytes, projectId);
    expect(preview.conflicts.map((c) => [c.kind, c.identity])).toEqual([['authority', (await contents(w, w.projectId)).publisher!.selectedAuthorityHash]]);
    const refused = await applyMerge(other, file.bytes, projectId, preview.previewDigest);
    expect(refused.ok ? null : [refused.error.code, refused.error.diagnosticCode]).toEqual(['IMPORT_CONFLICT', 'conflict-authority']);
    expect(await contents(other, projectId)).toEqual(before);
  });
});

describe('merge conflicts', () => {
  test('a draft changed in both places is kept twice, and changed publication settings block the merge', async () => {
    const { w } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    const other = await browser(w);
    const { applied } = await restoreNew(other, file.bytes);
    const projectId = applied.projectId!;
    const [first] = (await other.data('draft.list', { projectId, publicationId: null, cursor: null, limit: 50 })).items;
    const { draft } = await other.data('draft.read', { projectId, draftId: first!.id });
    await other.data('draft.write', { projectId, draftId: draft.id, expectedRevision: draft.revision, title: draft.title, markdown: `${draft.markdown}\n\nEdited in the second browser.` });

    const preview = await previewMerge(other, file.bytes, projectId);
    expect(preview.conflicts.map((c) => [c.kind, c.localId])).toEqual([['draft', draft.id]]);
    const merged = await applyMerge(other, file.bytes, projectId, preview.previewDigest);
    expect(merged.ok).toBe(true);
    const titles = (await other.data('draft.list', { projectId, publicationId: null, cursor: null, limit: 50 })).items.filter((d) => d.title === draft.title);
    expect(titles).toHaveLength(2);

    const [publication] = (await other.data('publication.list', { projectId, cursor: null, limit: 50 })).items;
    await other.data('publication.update', {
      projectId,
      publicationId: publication!.publicationId,
      expectedRevision: publication!.settingsRevision,
      title: 'Renamed here',
      description: publication!.description,
      branding: publication!.branding,
      rssEnabled: false,
    });
    const blocked = await previewMerge(other, file.bytes, projectId);
    expect(blocked.conflicts.map((c) => c.kind)).toContain('settings');
    const before = await contents(other, projectId);
    const refused = await applyMerge(other, file.bytes, projectId, blocked.previewDigest);
    expect(refused.ok ? null : refused.error.code).toBe('IMPORT_CONFLICT');
    expect(await contents(other, projectId)).toEqual(before);
  });

  test('apply is bound to its preview: a moved destination or another file is refused', async () => {
    const { w } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    const other = await browser(w);
    const { applied } = await restoreNew(other, file.bytes);
    const projectId = applied.projectId!;
    const preview = await previewMerge(other, file.bytes, projectId);
    const revision = await revisionOf(other, projectId);
    await other.data('draft.create', { projectId, publicationId: null, expectedRevision: revision, title: 'Moved', markdown: '' });
    const stale = await other.error('project.import', { bytes: file.bytes, mode: 'apply', destinationProjectId: projectId, expectedRevision: revision, previewDigest: preview.previewDigest, strategy: 'merge' });
    expect(stale.code).toBe('STALE_REVISION');
    const mismatch = await other.error('project.import', {
      bytes: file.bytes,
      mode: 'apply',
      destinationProjectId: projectId,
      expectedRevision: revision + 1,
      previewDigest: preview.previewDigest,
      strategy: 'merge',
    });
    expect([mismatch.code, mismatch.fieldPath]).toEqual(['INVALID_ARGUMENT', '/params/previewDigest']);
  });
});

describe('project.list, project.open and project.delete', () => {
  test('lists every project newest first with a cursor bound to their revisions', async () => {
    const { w } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    const { w: other } = await custodyWorld();
    const { applied } = await restoreNew(other, file.bytes);
    const firstPage = await other.data('project.list', { cursor: null, limit: 1 });
    expect(firstPage.items.map((p) => p.projectId)).toEqual([applied.projectId!]);
    const secondPage = await other.data('project.list', { cursor: firstPage.nextCursor, limit: 1 });
    expect(secondPage.items.map((p) => p.projectId)).toEqual([other.projectId]);
    expect(secondPage.nextCursor).toBeNull();
    await other.data('draft.create', { projectId: other.projectId, publicationId: null, expectedRevision: await revisionOf(other, other.projectId), title: '', markdown: '' });
    expect((await other.error('project.list', { cursor: firstPage.nextCursor, limit: 1 })).code).toBe('INVALID_CURSOR');
  });

  test('deletes exactly the opened scope with its records, keeps what other projects use, and the backup restores again', async () => {
    const { w } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    const { w: other } = await custodyWorld();
    const { applied } = await restoreNew(other, file.bytes);
    const projectId = applied.projectId!;
    const opened = await other.data('project.open', { projectId });
    expect(opened).toMatchObject({ publisherId: w.publisherId, publicationCount: 1, draftCount: 3, snapshotCount: 2 });

    const stale = await other.error('project.delete', { projectId, expectedRevision: opened.revision + 1, scopeDigest: opened.scopeDigest });
    expect(stale.code).toBe('STALE_REVISION');
    const wrong = await other.error('project.delete', { projectId, expectedRevision: opened.revision, scopeDigest: 'A'.repeat(43) });
    expect([wrong.code, wrong.fieldPath]).toEqual(['INVALID_ARGUMENT', '/params/scopeDigest']);

    const removed = await other.data('project.delete', { projectId, expectedRevision: opened.revision, scopeDigest: opened.scopeDigest });
    expect(removed.removed).toBe(true);
    expect(removed.reclaimedBytes).toBeGreaterThan(0);
    expect((await other.error('project.open', { projectId })).diagnosticCode).toBe('project-not-found');
    const restored = (await contents(w, w.projectId)).publisher!;
    expect(await other.store.getRecord(restored.publisherHash)).toEqual({ kind: 'ok', value: null });
    expect(await other.store.getAuthority(restored.selectedAuthorityHash)).toEqual({ kind: 'ok', value: null });

    // The other project and its records stay.
    const own = (await contents(other, other.projectId)).publisher!;
    const ownRecord = await other.store.getRecord(own.publisherHash);
    expect(ownRecord.kind === 'ok' && ownRecord.value !== null).toBe(true);
    expect(await other.data('project.open', { projectId: other.projectId })).toMatchObject({ publisherId: other.publisherId });

    // Deleting the local copy does not touch the file: it restores again.
    expect((await restoreNew(other, file.bytes)).applied.projectId).not.toBe(projectId);
  });
});

describe('after a restore on a device that holds only some passkeys', () => {
  test('publishing asks for the passkey the backup used first; choosing the one here makes publish and add work', async () => {
    const { w, credentials, publicationId, foundingKeyId } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    const second = (await contents(w, w.projectId)).keys.find((k) => k.keyId !== foundingKeyId)!.keyId;
    // This device holds only the added passkey.
    const onlySecond = async (input: ChallengeInput) => {
      if (input.keyId !== second) throw new SignerError('unavailable');
      return credentials.signer(input);
    };
    const port: CredentialPort = {
      create: (request) => credentials.port.create(request),
      prove: async (input, credentialId) => {
        if (input.keyId !== second && input.purpose === 'authority') throw new SignerError('unavailable');
        return credentials.port.prove(input, credentialId);
      },
    };
    const other = await browser(w, { signer: onlySecond, credentials: port });
    const { applied } = await restoreNew(other, file.bytes);
    const projectId = applied.projectId!;
    await expect(publishNext(other, projectId, publicationId, 'Asks for the first')).rejects.toThrow('PASSKEY_UNAVAILABLE');

    expect(await other.store.preferCredential(projectId, second)).toEqual({ kind: 'ok', value: null });
    expect((await contents(other, projectId)).keys[0]).toEqual({ keyId: second, active: true, usedLast: true });
    const next = await publishNext(other, projectId, publicationId, 'Signed here');
    expect(verified(await inspect({ form: 'url', url: next.url! })).verified.bundle.authorization.keyId).toBe(second);
    expect((await other.call('publisher.addCredential', { ...(await guard(other, projectId)), label: 'Third' })).ok).toBe(true);
  });
});

describe('a merge from a backup that is ahead', () => {
  test('continues from the backup head, so the next edition does not fork', async () => {
    const { w, publicationId } = await writerWithHistory();
    const older = await backup(w, w.projectId);
    const other = await browser(w);
    const { applied } = await restoreNew(other, older.bytes);
    const later = await publishNext(w, w.projectId, publicationId, 'Later');
    const newer = await backup(w, w.projectId);

    const preview = await previewMerge(other, newer.bytes, applied.projectId!);
    expect(preview.conflicts).toEqual([]);
    expect((await applyMerge(other, newer.bytes, applied.projectId!, preview.previewDigest)).ok).toBe(true);
    const next = await publishNext(other, applied.projectId!, publicationId, 'After the merge');
    const edition = verified(await inspect({ form: 'url', url: next.url! })).verified.records.get(next.editionId!);
    expect(edition?.kind === 'edition' && edition.previous).toBe(later.editionId);
  });
});

describe('a storage fault during the commit changes nothing', () => {
  async function failing<T>(store: string, run: () => Promise<T>): Promise<T> {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === store) throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    };
    try {
      return await run();
    } finally {
      IDBObjectStore.prototype.put = put;
    }
  }

  test('a restore whose commit fails leaves the browser empty, and the retry restores', async () => {
    const { w } = await writerWithHistory();
    const file = await backup(w, w.projectId);
    const other = await browser(w);
    const preview = await other.data('project.import', { bytes: file.bytes, mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
    const apply = { bytes: file.bytes, mode: 'apply' as const, destinationProjectId: null, expectedRevision: 0, previewDigest: preview.summary.previewDigest, strategy: 'new' as const };
    const failed = await failing('imports', () => other.error('project.import', apply));
    expect(failed.code).toBe('STORAGE_QUOTA');
    expect(await other.store.listProjects()).toEqual({ kind: 'ok', value: [] });
    expect(await other.store.getRecord((await contents(w, w.projectId)).publisher!.publisherHash)).toEqual({ kind: 'ok', value: null });
    expect((await other.data('project.import', apply)).mode).toBe('apply');
  });

  test('an addition whose commit fails keeps the pending passkey, and the retry finishes with it', async () => {
    const { w, credentials } = await custodyWorld();
    const before = await contents(w, w.projectId);
    const expected = await guard(w, w.projectId);
    const failed = await failing('publishers', () => w.error('publisher.addCredential', { ...expected, label: 'Key' }));
    expect(failed.code).toBe('STORAGE_QUOTA');
    expect(await contents(w, w.projectId)).toEqual(before);
    const pending = await w.store.loadPendingCredential(w.projectId);
    expect(pending.kind === 'ok' && pending.value !== null).toBe(true);
    credentials.calls.length = 0;
    expect((await w.call('publisher.addCredential', { ...(await guard(w, w.projectId)), label: 'Key' })).ok).toBe(true);
    expect(credentials.calls.map((c) => c.kind)).toEqual(['prove', 'prove']);
  });
});
