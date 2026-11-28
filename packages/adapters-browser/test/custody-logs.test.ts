// SYNTHETIC data: heads, rows and signatures here are shape-valid fabrications; the storage layer
// verifies hashes, not signatures (core's restore does, see packages/core/test/backup-v2.test.ts).
//
// Version 2 logs in the custody methods: readArchive carries each project's logs and rows (only
// when the database has the log stores), and commitImport writes them with the rest of a restore
// in one transaction, with the head hash the next commitLog compares.
import { recordHash } from '@manifest/protocol';
import { headHash, recordHash2, type Head, type PublicationRecord2 } from '@manifest/protocol/v2';
import { describe, expect, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { newLocalId, openStudio, studioMigrationsV2, type HashedRecord, type PublicationLogState, type StudioStore } from '../src';
import type { ImportCommit } from '../src/storage/custody';
import { b64, failure, hashedRecord, identityRowOf, seeded, value } from './fixtures';

async function logState(publicationId: string, size: number, tag: number, newest: string) {
  const publication: PublicationRecord2 = {
    v: 2,
    kind: 'publication',
    publisherId: b64(32, 1),
    publicationId,
    seed: b64(32, 4),
    revision: 1,
    previous: null,
    title: 'Field Notes',
    description: 'A zine about walking.',
    branding: { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#AA3300', publisherMark: true },
  };
  const record: HashedRecord = { hash: await recordHash2(publication), record: publication as never };
  const head: Head = {
    v: 2,
    kind: 'head',
    publisherId: b64(32, 1),
    publicationId,
    publicationHash: record.hash,
    revision: size,
    size,
    root: b64(32, tag),
    createdAt: '2026-11-22T10:00:00.000Z',
  };
  const state: PublicationLogState = {
    continuation: { v: 3, head, authorization: null, publication, edge: [b64(32, tag)], newest },
    held: { from: 0, previous: null, pieces: [] },
    origin: { kind: 'published' },
    proven: null,
    vouched: null,
  };
  return { state, record, headHash: await headHash(head) };
}

/** A version 2 Studio with one log of one edition, and the archive of its project. */
async function withLog() {
  const env = await seeded({ v2: true });
  const v4 = env.store;
  const projectId = env.projectId;
  const project = env.project;
  const edition = await hashedRecord({ v: 1, kind: 'edition', title: 'Issue 1' } as never);
  const log = await logState(env.publicationId, 1, 9, edition.hash);
  const row = identityRowOf(1);
  value(await project.commitLog({ publications: [{ publicationId: env.publicationId, expectedHead: null, state: log.state, rows: [{ sequence: 1, editionHash: edition.hash }], records: [edition, log.record] }], identity: { expected: null, row } }));
  return { v4, projectId, project, edition, log, row, publicationId: env.publicationId };
}

/** What a restore of that project's archive into `projectId` writes. */
async function importOf(source: StudioStore, projectId: string, extra: Partial<ImportCommit>): Promise<ImportCommit> {
  const archive = value(await source.readArchive(projectId))!;
  return {
    target: { kind: 'new', metadata: { ...archive.metadata, id: newLocalId(), revision: 1 } },
    publisher: archive.publisher,
    publications: archive.publications,
    drafts: [],
    records: [],
    authorities: archive.authorities,
    snapshots: [],
    receipt: { importReceiptId: newLocalId(), checksum: b64(32, 1), importedAt: '2026-11-22T10:00:00.000Z', strategy: 'new', source: { projectId: projectId as never, revision: archive.metadata.revision }, renamedDrafts: [], receipts: [] },
    ...extra,
  };
}

describe('readArchive', () => {
  test('carries every log and its rows when the database has log stores', async () => {
    const { v4, projectId, log, edition, publicationId } = await withLog();
    const archive = value(await v4.readArchive(projectId))!;
    expect(archive.logs).toEqual([log.state]);
    expect(archive.logRows).toEqual([{ publicationId, rows: [{ sequence: 1, editionHash: edition.hash }] }]);
    v4.close();
  });

  test('carries the identity row, or null while the project has none', async () => {
    const { v4, projectId, row } = await withLog();
    expect(value(await v4.readArchive(projectId))!.identity).toEqual(row);
    const bare = value(await v4.createProject('Bare'));
    expect(value(await v4.readArchive(bare.id))!.identity).toBeNull();
    v4.close();
  });

  test('leaves them out when it does not', async () => {
    const env = await seeded();
    const archive = value(await env.store.readArchive(value(await env.store.listProjects())[0]!.id))!;
    expect('logs' in archive || 'logRows' in archive).toBe(false);
  });
});

describe('commitImport with logs', () => {
  test('writes the identity row, which the next commitLog compares by serial', async () => {
    const { v4, projectId, log, edition, publicationId, row } = await withLog();
    const destination = value(await openStudio({ factory: new IDBFactory(), channel: null, migrations: studioMigrationsV2 }));
    const commit = await importOf(v4, projectId, { records: [edition, log.record], logs: [log.state], logRows: [{ publicationId, rows: [{ sequence: 1, editionHash: edition.hash }] }], identity: row });
    const { projectId: restored } = value(await destination.commitImport(commit));
    const project = destination.project(restored as never);
    expect(value(await project.loadIdentity())).toEqual(row);

    const second = await hashedRecord({ v: 1, kind: 'edition', title: 'Issue 2' } as never);
    const next = await logState(publicationId, 2, 10, second.hash);
    const publication = { publicationId, expectedHead: log.headHash, state: next.state, rows: [{ sequence: 2, editionHash: second.hash }], records: [second, next.record] };
    const stale = failure(await project.commitLog({ publications: [publication], identity: { expected: null, row: identityRowOf(1) } }), 'conflict');
    expect(stale.conflict).toMatchObject({ code: 'STALE_PREPARATION', reason: 'identity-moved' });
    value(await project.commitLog({ publications: [publication], identity: { expected: row.serial, row: identityRowOf(row.serial + 1) } }));
    expect(value(await project.loadIdentity())!.serial).toBe(row.serial + 1);
    destination.close();
  });

  test('without an identity row it leaves none, and a malformed one is refused with nothing written', async () => {
    const { v4, projectId, log, edition, publicationId, row } = await withLog();
    const destination = value(await openStudio({ factory: new IDBFactory(), channel: null, migrations: studioMigrationsV2 }));
    const logs = { records: [edition, log.record], logs: [log.state], logRows: [{ publicationId, rows: [{ sequence: 1, editionHash: edition.hash }] }] };
    const { projectId: restored } = value(await destination.commitImport(await importOf(v4, projectId, logs)));
    expect(value(await destination.project(restored as never).loadIdentity())).toBeNull();
    const malformed = await importOf(v4, projectId, { ...logs, identity: { ...row, serial: 0 } });
    expect(failure(await destination.commitImport(malformed), 'invalid').invalid.code).toBe('INVALID_ARGUMENT');
    expect(value(await destination.listProjects())).toHaveLength(1);
    destination.close();
  });

  test('writes the log, its rows and the head hash a later commitLog compares, with the records', async () => {
    const { v4, projectId, log, edition, publicationId, row } = await withLog();
    const destination = value(await openStudio({ factory: new IDBFactory(), channel: null, migrations: studioMigrationsV2 }));
    const commit = await importOf(v4, projectId, { records: [edition, log.record], logs: [log.state], logRows: [{ publicationId, rows: [{ sequence: 1, editionHash: edition.hash }] }], identity: row });
    const { projectId: restored } = value(await destination.commitImport(commit));
    const project = destination.project(restored as never);
    expect(value(await project.loadLog(publicationId))).toEqual(log.state);
    expect(value(await project.readRows(publicationId, 1, 9))).toEqual([{ sequence: 1, editionHash: edition.hash }]);
    expect(value(await destination.getRecord(edition.hash))).toEqual(edition);

    // The stored head hash lets the next commit through: a second edition appends.
    const second = await hashedRecord({ v: 1, kind: 'edition', title: 'Issue 2' } as never);
    const next = await logState(publicationId, 2, 10, second.hash);
    const appended = await project.commitLog({ publications: [{ publicationId, expectedHead: log.headHash, state: next.state, rows: [{ sequence: 2, editionHash: second.hash }], records: [second, next.record] }], identity: { expected: 1, row: identityRowOf(2) } });
    expect(appended.kind).toBe('ok');
    expect(value(await project.loadLog(publicationId))).toEqual(next.state);
  });

  test('refuses logs in a database that has no log stores, and writes nothing', async () => {
    const { v4, projectId, log, edition, publicationId } = await withLog();
    const plain = value(await openStudio({ factory: new IDBFactory(), channel: null }));
    const commit = await importOf(v4, projectId, { records: [edition, log.record], logs: [log.state], logRows: [{ publicationId, rows: [{ sequence: 1, editionHash: edition.hash }] }] });
    expect(failure(await plain.commitImport(commit), 'storage-error').error).toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(value(await plain.listProjects())).toEqual([]);
  });

  test('refuses rows that belong to no log written with them, a row that differs from a stored one, and a record under another hash', async () => {
    const { v4, projectId, log, edition, publicationId } = await withLog();
    const destination = value(await openStudio({ factory: new IDBFactory(), channel: null, migrations: studioMigrationsV2 }));
    const rows = [{ sequence: 1, editionHash: edition.hash }];
    const stray = await importOf(v4, projectId, { records: [edition, log.record], logs: [], logRows: [{ publicationId, rows }] });
    expect(failure(await destination.commitImport(stray), 'invalid').invalid.reason).toContain('log rows');
    expect(value(await destination.listProjects())).toEqual([]);

    // Into the project that already holds the log: the log is replaced, a different row at a stored sequence is not.
    const clash = await importOf(v4, projectId, { target: { kind: 'merge', projectId, expectedRevision: value(await v4.project(projectId).load())!.metadata.revision, selectedSnapshotHash: null }, publisher: null, records: [], logs: [log.state], logRows: [{ publicationId, rows: [{ sequence: 1, editionHash: b64(32, 77) }] }] });
    expect(failure(await v4.commitImport(clash), 'conflict').conflict.code).toBe('INVALID_PROOF');
    expect(value(await v4.project(projectId).readRows(publicationId, 1, 1))).toEqual(rows);

    const forged: HashedRecord = { hash: await recordHash({ v: 1, kind: 'edition', title: 'Other' } as never), record: edition.record };
    const wrong = await importOf(v4, projectId, { records: [forged], logs: [], logRows: [] });
    expect(failure(await destination.commitImport(wrong), 'invalid').invalid.reason).toContain('does not have that hash');
  });

  test('a merge commit replaces a log whole and adds the rows it lacks', async () => {
    const { v4, projectId, edition, publicationId } = await withLog();
    const second = await hashedRecord({ v: 1, kind: 'edition', title: 'Issue 2' } as never);
    const next = await logState(publicationId, 2, 10, second.hash);
    const revision = value(await v4.project(projectId).load())!.metadata.revision;
    const commit = await importOf(v4, projectId, {
      target: { kind: 'merge', projectId, expectedRevision: revision, selectedSnapshotHash: null },
      publisher: null,
      records: [second, next.record],
      logs: [next.state],
      logRows: [{ publicationId, rows: [{ sequence: 1, editionHash: edition.hash }, { sequence: 2, editionHash: second.hash }] }],
    });
    value(await v4.commitImport(commit));
    const project = v4.project(projectId);
    expect(value(await project.loadLog(publicationId))).toEqual(next.state);
    expect(value(await project.readRows(publicationId, 1, 2)).map((r) => r.sequence)).toEqual([1, 2]);
  });
});
