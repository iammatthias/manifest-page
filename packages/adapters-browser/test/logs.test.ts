// SYNTHETIC data: heads, rows and signatures here are shape-valid fabrications; nothing verifies a
// signature in the storage layer. The captured database (fixtures/v1-studio.json) was written by
// core's version 1 path with the seeded software authenticator.
import { headHash, recordHash2, type Head, type PublicationRecord2 } from '@manifest/protocol/v2';
import { describe, expect, test } from 'bun:test';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import type { ProjectLogPort } from '../../core/src/ports/log';
import {
  newLocalId,
  openStudio,
  STUDIO_DATABASE,
  STUDIO_DATABASE_2,
  studioMigrations,
  studioMigrationsV2,
  type HashedRecord,
  type LogRow,
  type ProjectStore,
  type PublicationLogState,
} from '../src';
import type { LogCommitInput, PublicationCommitInput } from '../src/storage/logs';
import { identityRow, storedIdentityRow } from '../src/storage/local-data';
import { b64, draftInput, failure, founded, hashedRecord, identityRowOf, publicationInput, seeded, value } from './fixtures';
import { dumpStores, restoreV1Studio, v1Studio } from './v1-studio';

// Fails to compile when the store stops satisfying the port core declares.
const logPort = (project: ProjectStore): ProjectLogPort => project;

const NAMES = ['logs', 'logRows', 'headPreparations', 'headReceipts', 'identities'];

/** The version 2 database's stores, read with raw calls. */
const dump2 = (factory: IDBFactory) => dumpStores(factory, STUDIO_DATABASE_2);

describe('the captured version 1 database', () => {
  test('opening with the version 2 list opens the new database: none of the old data is read, and the old database is left as it was', async () => {
    const factory = await restoreV1Studio();
    const before = await dumpStores(factory);
    expect(before.version).toBe(3);
    const store = value(await openStudio({ factory, channel: null, migrations: studioMigrationsV2 }));
    expect(value(await store.listProjects())).toEqual([]);
    expect(value(await store.project(v1Studio.projectId as never).load())).toBeNull();
    const record = (v1Studio.stores.find((s) => s.name === 'records')!.entries[0]![1] as HashedRecord).hash;
    expect(value(await store.getRecord(record))).toBeNull();
    store.close();
    expect(await dumpStores(factory)).toEqual(before);
    const fresh = await dump2(factory);
    expect(fresh.version).toBe(4);
    for (const name of NAMES) expect(fresh.stores[name]).toEqual([]);
  });

  test('every project, publisher, publication, draft, snapshot, receipt, preparation and record reads back equal through the store', async () => {
    const factory = await restoreV1Studio();
    const store = value(await openStudio({ factory, channel: null, migrations: studioMigrations }));
    const project = store.project(v1Studio.projectId as never);
    const raw = (name: string) => v1Studio.stores.find((s) => s.name === name)!.entries.map(([, v]) => v);
    expect(value(await store.listProjects())).toEqual(raw('projects') as never);
    expect(value(await project.load())!.publisher).toEqual(raw('publishers')[0] as never);
    const byKey = (rows: unknown[], key: string) => [...rows].sort((x, y) => String((x as never)[key]).localeCompare(String((y as never)[key])));
    expect(byKey(value(await project.listPublications()), 'publicationId')).toEqual(byKey(raw('publications'), 'publicationId'));
    const drafts = value(await project.listDrafts());
    expect(byKey(drafts, 'id')).toEqual(byKey(raw('drafts'), 'id'));
    expect(drafts.filter((d) => d.publicationId === null).map((d) => d.id)).toEqual([v1Studio.drafts.unbound] as never);
    for (const snapshot of raw('snapshots') as { hash: string }[]) expect(value(await project.loadSnapshot(snapshot.hash))).toEqual(snapshot as never);
    for (const receipt of raw('receipts') as { requestId: string; preparationId: string }[]) {
      expect(value(await project.loadReceipt(receipt.requestId))).toEqual(receipt as never);
      expect(value(await project.loadReceiptOfPreparation(receipt.preparationId))).toEqual(receipt as never);
    }
    expect(value(await project.loadPreparation(v1Studio.pendingPreparationId))!.preparationId).toBe(v1Studio.pendingPreparationId);
    for (const record of raw('records') as HashedRecord[]) expect(value(await store.getRecord(record.hash))).toEqual(record);
    store.close();
  });

  test('opening with the version 3 list still works and has no log port', async () => {
    const factory = await restoreV1Studio();
    const store = value(await openStudio({ factory, channel: null, migrations: studioMigrations }));
    const project = store.project(v1Studio.projectId as never);
    expect(value(await project.listPublications())).toHaveLength(2);
    expect(failure(await project.listLogs(), 'storage-error').error).toMatchObject({ reason: 'unavailable' });
    store.close();
    expect((await dumpStores(factory)).version).toBe(3);
  });

  test('a version 3 build still opens the old database after the version 2 one was opened beside it', async () => {
    const factory = await restoreV1Studio();
    value(await openStudio({ factory, channel: null, migrations: studioMigrationsV2 })).close();
    const before = await dumpStores(factory);
    const old = value(await openStudio({ factory, channel: null, migrations: studioMigrations }));
    expect(value(await old.listProjects())).toHaveLength(1);
    old.close();
    expect(await dumpStores(factory, STUDIO_DATABASE)).toEqual(before);
  });
});

// A shape-valid log state for one publication, with real hashes where the store checks them.
async function logState(publicationId: string, size: number, tag: number, newest: string | null) {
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
  const publicationRecord: HashedRecord = { hash: await recordHash2(publication), record: publication as never };
  const head: Head = {
    v: 2,
    kind: 'head',
    publisherId: b64(32, 1),
    publicationId,
    publicationHash: publicationRecord.hash,
    revision: 1,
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
  return { state, publicationRecord, headHash: await headHash(head) };
}

const edition = (title: string, extra: Record<string, unknown> = {}) =>
  hashedRecord({ v: 1, kind: 'edition', title, ...extra } as never);

/** One commit of one publication with the identity row at serial `expected + 1`. */
const commitOf = (publication: PublicationCommitInput, expected: number | null, extra: Partial<LogCommitInput> = {}): LogCommitInput => ({
  publications: [publication],
  identity: { expected, row: identityRowOf((expected ?? 0) + 1) },
  ...extra,
});

async function appendOne(project: ProjectStore, publicationId: string, expectedHead: string | null, n: number, expectedIdentity: number | null, extra?: Partial<PublicationCommitInput>) {
  const e = await edition(`Issue ${n}`);
  const next = await logState(publicationId, n, (n % 200) + 1, e.hash);
  const publication: PublicationCommitInput = {
    publicationId,
    expectedHead,
    state: next.state,
    rows: [{ sequence: n, editionHash: e.hash }],
    records: [e, next.publicationRecord],
    ...extra,
  };
  return { commit: commitOf(publication, expectedIdentity), publication, next, edition: e };
}

test('a stored identity row that lists a close with no proof is read without it; a written one must carry its proof (MP2-196)', () => {
  const stored = { v: 3, serial: 4, closed: [b64(32, 9)], passkey: 'stale' };
  expect(storedIdentityRow.parse(stored)).toEqual({ v: 3, serial: 4, closed: [], passkey: 'stale', unread: null });
  expect(() => identityRow.parse(stored)).toThrow();
});

describe('commitLog', () => {
  test('writes records, row, state and settings together, advances the project revision and announces', async () => {
    const env = await seeded({ v2: true });
    const v4 = env.store;
    const project = env.project;
    const before = value(await project.load())!.metadata.revision;
    const { commit, next, edition: e } = await appendOne(project, env.publicationId, null, 1, null);
    const result = value(await project.commitLog(commit));
    expect(result).toEqual({ projectRevision: before + 1, receipt: null, replayed: false });
    expect(value(await project.loadIdentity())).toEqual(commit.identity.row);
    expect(value(await project.loadLog(env.publicationId))).toEqual(next.state);
    expect(value(await project.listLogs())).toEqual([next.state]);
    expect(value(await project.readRows(env.publicationId, 1, 5))).toEqual(commit.publications[0]!.rows);
    expect(value(await v4.getRecord(e.hash))).toEqual(e);
    expect(value(await project.loadPublication(env.publicationId))).toMatchObject({ head: e.hash, frozenPublicationHash: next.publicationRecord.hash, settingsRevision: 0 });
    expect(env.announced.at(-1)).toMatchObject({ projectRevision: before + 1 });
    v4.close();
  });

  test('refuses a stale expectedHead, project revision, draft revision or settings revision and writes nothing', async () => {
    const env = await seeded({ v2: true });
    const v4 = env.store;
    const project = env.project;
    const draft = draftInput(env.publicationId);
    value(await project.saveDraft(draft, null));
    const first = await appendOne(project, env.publicationId, null, 1, null);
    value(await project.commitLog(first.commit));
    const snapshot = async () => (await dump2(env.factory)).stores;
    const projectRevision = value(await project.load())!.metadata.revision;
    const output = { editionId: null, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 9), selectedEditionId: null } as const;
    const publish = (over: Record<string, unknown> = {}) => ({ publicationId: env.publicationId, requestId: newLocalId(), preparationId: b64(32, 30), projectRevision, draft: { id: draft.id, revision: 0 }, settingsRevision: 0, output, ...over });
    const second = await appendOne(project, env.publicationId, first.next.headHash, 2, 1);

    const withHead = (commit: LogCommitInput, expectedHead: string | null): LogCommitInput => ({ ...commit, publications: [{ ...commit.publications[0]!, expectedHead }] });
    const attempts: [string, LogCommitInput][] = [
      ['head', withHead(second.commit, null)],
      ['head', withHead(second.commit, b64(32, 99))],
      ['project', { ...second.commit, publish: publish({ projectRevision: projectRevision - 1 }) }],
      ['draft', { ...second.commit, publish: publish({ draft: { id: draft.id, revision: 4 } }) }],
      ['settings', { ...second.commit, publish: publish({ settingsRevision: 3 }) }],
    ];
    const before = await snapshot();
    for (const [, attempt] of attempts) {
      expect(failure(await project.commitLog(attempt), 'conflict').conflict.code).toBe('STALE_PREPARATION');
    }
    expect(await snapshot()).toEqual(before);
    // The same writer with the right head succeeds.
    expect(value(await project.commitLog(second.commit)).replayed).toBe(false);
    v4.close();
  });

  test('a publish writes the receipt, consumes the preparation and replays by request or preparation', async () => {
    const env = await seeded({ v2: true });
    const v4 = env.store;
    const project = env.project;
    const prepared = await appendOne(project, env.publicationId, null, 1, null);
    const preparationId = b64(32, 31);
    value(
      await project.saveHeadPreparation({
        preparationId,
        binding: {
          headHash: prepared.next.headHash,
          publicationId: env.publicationId,
          draftId: null,
          draftRevision: null,
          projectRevision: value(await project.load())!.metadata.revision,
          settingsRevision: 0,
          authorityHash: b64(32, 5),
          expectedHead: null,
          policyVersion: 'manifest-policy-1',
          outputFormat: 'url',
        },
        records: prepared.publication.records,
        next: prepared.next.state,
        rows: prepared.publication.rows,
        createdAt: '2026-11-22T10:00:00.000Z',
      }),
    );
    expect(value(await project.loadHeadPreparation(preparationId))!.preparationId).toBe(preparationId);
    const requestId = newLocalId();
    const publish = {
      publicationId: env.publicationId,
      requestId,
      preparationId,
      projectRevision: value(await project.load())!.metadata.revision,
      draft: null,
      settingsRevision: 0,
      output: { editionId: prepared.edition.hash, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 9), selectedEditionId: prepared.edition.hash },
    } as const;
    const committed = value(await project.commitLog({ ...prepared.commit, publish }));
    expect(committed.receipt).toMatchObject({ requestId, preparationId, headHash: prepared.next.headHash, publicationId: env.publicationId, committedRevision: committed.projectRevision });
    expect(value(await project.loadHeadPreparation(preparationId))).toBeNull();
    expect(value(await project.loadHeadReceipt(requestId))).toEqual(committed.receipt!);
    expect(value(await project.loadHeadReceiptOfPreparation(preparationId))).toEqual(committed.receipt!);

    const revision = value(await project.load())!.metadata.revision;
    const again = value(await project.commitLog({ ...prepared.commit, publish }));
    expect(again).toMatchObject({ replayed: true, receipt: committed.receipt });
    const aliased = value(await project.commitLog({ ...prepared.commit, publish: { ...publish, requestId: newLocalId() } }));
    expect(aliased.replayed).toBe(true);
    expect(value(await project.load())!.metadata.revision).toBe(revision);
    const reused = failure(await project.commitLog({ ...prepared.commit, publish: { ...publish, preparationId: b64(32, 32) } }), 'conflict');
    expect(reused.conflict.code).toBe('REQUEST_CONFLICT');
    v4.close();
  });

  test('refuses a row that exists with another hash, and a state for another publication', async () => {
    const env = await seeded({ v2: true });
    const v4 = env.store;
    const project = env.project;
    const first = await appendOne(project, env.publicationId, null, 1, null);
    value(await project.commitLog(first.commit));
    const other = await edition('Another first');
    const clash = await logState(env.publicationId, 2, 7, other.hash);
    const attempt = commitOf({ publicationId: env.publicationId, expectedHead: first.next.headHash, state: clash.state, rows: [{ sequence: 1, editionHash: other.hash }], records: [other] }, 1);
    expect(failure(await project.commitLog(attempt), 'conflict').conflict.code).toBe('INVALID_PROOF');
    expect(value(await project.readRows(env.publicationId, 1, 1))).toEqual(first.publication.rows);
    expect(failure(await project.commitLog(commitOf({ ...first.publication, publicationId: b64(32, 77) }, 1)), 'invalid').invalid.code).toBe('INVALID_ARGUMENT');
    // A record under a hash it does not have is refused before the transaction.
    const forged = commitOf({ ...first.publication, expectedHead: first.next.headHash, records: [{ hash: b64(32, 8), record: first.edition.record }] }, 1);
    expect(failure(await project.commitLog(forged), 'invalid').invalid.code).toBe('INVALID_ARGUMENT');
    v4.close();
  });

  test('a commit on a 300-row log appends one row and writes a bounded set of values', async () => {
    const env = await seeded({ v2: true });
    const v4 = env.store;
    const project = env.project;
    const rows: LogRow[] = [];
    const records: HashedRecord[] = [];
    for (let n = 1; n <= 300; n += 1) {
      const e = await edition(`Issue ${n}`);
      records.push(e);
      rows.push({ sequence: n, editionHash: e.hash });
    }
    const big = await logState(env.publicationId, 300, 3, rows[299]!.editionHash);
    value(await project.commitLog(commitOf({ publicationId: env.publicationId, expectedHead: null, state: big.state, rows, records: [...records, big.publicationRecord] }, null)));
    expect(value(await project.readRows(env.publicationId, 1, 300))).toHaveLength(300);

    const writes: string[] = [];
    const put = IDBObjectStore.prototype.put;
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      writes.push(`put ${this.name}`);
      return put.apply(this, args);
    };
    IDBObjectStore.prototype.delete = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['delete']>) {
      writes.push(`delete ${this.name}`);
      return remove.apply(this, args);
    };
    try {
      const next = await appendOne(project, env.publicationId, big.headHash, 301, 1);
      value(await project.commitLog(next.commit));
    } finally {
      IDBObjectStore.prototype.put = put;
      IDBObjectStore.prototype.delete = remove;
    }
    // One row, the new edition record (the publication record is already stored), the log state, the publication settings, the identity row and the project.
    expect(writes.sort()).toEqual(['put identities', 'put logRows', 'put logs', 'put projects', 'put publications', 'put records']);
    expect(value(await project.readRows(env.publicationId, 300, 301)).map((r) => r.sequence)).toEqual([300, 301]);
    v4.close();
  });

  test('without the log stores every log call fails as unavailable and writes nothing', async () => {
    const env = await seeded();
    const result = failure(await env.project.commitLog(commitOf({ publicationId: env.publicationId, expectedHead: null, state: (await logState(env.publicationId, 0, 1, null)).state, rows: [], records: [] }, null)), 'storage-error');
    expect(result.error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', reason: 'unavailable' });
    expect(logPort).toBeFunction();
  });
});

describe('the identity row and multi-publication commits', () => {
  async function opened() {
    const env = await seeded({ v2: true });
    return { env, v5: env.store, project: env.project };
  }
  const snapshot = async (factory: IDBFactory) => (await dump2(factory)).stores;

  test('a commit on a stale identity serial is refused as identity-moved and writes nothing; the right serial succeeds', async () => {
    const { env, v5, project } = await opened();
    const first = await appendOne(project, env.publicationId, null, 1, null);
    value(await project.commitLog(first.commit));
    const second = await appendOne(project, env.publicationId, first.next.headHash, 2, 1);
    const before = await snapshot(env.factory);
    for (const expected of [null, 0, 2]) {
      const stale = failure(await project.commitLog({ ...second.commit, identity: { expected, row: identityRowOf(5) } }), 'conflict');
      expect(stale.conflict).toMatchObject({ code: 'STALE_PREPARATION', reason: 'identity-moved', target: { object: 'identity' } });
    }
    expect(await snapshot(env.factory)).toEqual(before);
    expect(value(await project.loadIdentity())!.serial).toBe(1);
    value(await project.commitLog(second.commit));
    expect(value(await project.loadIdentity())!.serial).toBe(2);
    v5.close();
  });

  test('a stale head is reported as stale-preparation, not identity-moved', async () => {
    const { env, v5, project } = await opened();
    const first = await appendOne(project, env.publicationId, null, 1, null);
    value(await project.commitLog(first.commit));
    const stale = await appendOne(project, env.publicationId, b64(32, 99), 2, 1);
    expect(failure(await project.commitLog(stale.commit), 'conflict').conflict).toMatchObject({ code: 'STALE_PREPARATION', reason: 'stale-preparation' });
    v5.close();
  });

  test('refuses a serial that is not past the expected one, a publication named twice, and a publish whose publication is not in the commit', async () => {
    const { env, v5, project } = await opened();
    const first = await appendOne(project, env.publicationId, null, 1, null);
    const before = await snapshot(env.factory);
    const invalidOf = async (commit: LogCommitInput) => failure(await project.commitLog(commit), 'invalid').invalid.code;
    expect(await invalidOf({ ...first.commit, identity: { expected: 1, row: identityRowOf(1) } })).toBe('INVALID_ARGUMENT');
    expect(await invalidOf({ ...first.commit, identity: { expected: 3, row: identityRowOf(3) } })).toBe('INVALID_ARGUMENT');
    expect(await invalidOf({ ...first.commit, identity: { expected: 3, row: identityRowOf(2) } })).toBe('INVALID_ARGUMENT');
    expect(await invalidOf({ ...first.commit, identity: { expected: null, row: { ...identityRowOf(1), v: 1 } as never } })).toBe('INVALID_ARGUMENT');
    expect(await invalidOf({ ...first.commit, remove: [env.publicationId] })).toBe('INVALID_ARGUMENT');
    expect(await invalidOf({ ...first.commit, publications: [first.publication, first.publication] })).toBe('INVALID_ARGUMENT');
    const output = { editionId: null, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 9), selectedEditionId: null } as const;
    const publish = { publicationId: b64(32, 77), requestId: newLocalId(), preparationId: b64(32, 30), projectRevision: 0, draft: null, settingsRevision: 0, output };
    expect(await invalidOf({ ...first.commit, publish })).toBe('INVALID_ARGUMENT');
    expect(await snapshot(env.factory)).toEqual(before);
    v5.close();
  });

  test('a commit naming two publications writes both logs or neither', async () => {
    const { env, v5, project } = await opened();
    const second = publicationInput(b64(32, 9));
    value(await project.savePublication(second, null));
    const one = await appendOne(project, env.publicationId, null, 1, null);
    const two = await appendOne(project, second.publicationId, null, 1, null);
    const both = (over: Partial<PublicationCommitInput> = {}, expected: number | null = null): LogCommitInput => ({
      publications: [one.publication, { ...two.publication, ...over }],
      identity: { expected, row: identityRowOf((expected ?? 0) + 1) },
    });
    const before = await snapshot(env.factory);
    expect(failure(await project.commitLog(both({ expectedHead: b64(32, 99) })), 'conflict').conflict).toMatchObject({ reason: 'stale-preparation' });
    expect(failure(await project.commitLog(both({}, 4)), 'conflict').conflict).toMatchObject({ reason: 'identity-moved' });
    expect(await snapshot(env.factory)).toEqual(before);
    expect(value(await project.listLogs())).toEqual([]);

    value(await project.commitLog(both()));
    expect(value(await project.listLogs())).toHaveLength(2);
    expect(value(await project.loadLog(env.publicationId))).toEqual(one.next.state);
    expect(value(await project.loadLog(second.publicationId))).toEqual(two.next.state);
    expect(value(await project.loadIdentity())!.serial).toBe(1);
    v5.close();
  });

  test('dropRowsAfter removes the rows past n and writes the new rows at those sequences; without it they are refused as record-mismatch', async () => {
    const { env, v5, project } = await opened();
    const rows: LogRow[] = [];
    const records: HashedRecord[] = [];
    for (let n = 1; n <= 3; n += 1) {
      const e = await edition(`Issue ${n}`);
      records.push(e);
      rows.push({ sequence: n, editionHash: e.hash });
    }
    const three = await logState(env.publicationId, 3, 3, rows[2]!.editionHash);
    value(await project.commitLog(commitOf({ publicationId: env.publicationId, expectedHead: null, state: three.state, rows, records: [...records, three.publicationRecord] }, null)));

    // A losing fork: edition 2 and 3 are replaced by two others on top of kept row 1.
    const fork = [await edition('Fork 2'), await edition('Fork 3')];
    const forkRows: LogRow[] = fork.map((e, i) => ({ sequence: i + 2, editionHash: e.hash }));
    const next = await logState(env.publicationId, 3, 4, fork[1]!.hash);
    const forkCommit = (extra: Partial<PublicationCommitInput>) =>
      commitOf({ publicationId: env.publicationId, expectedHead: three.headHash, state: next.state, rows: forkRows, records: [...fork, next.publicationRecord], ...extra }, 1);
    const before = await snapshot(env.factory);
    const refused = failure(await project.commitLog(forkCommit({})), 'conflict');
    expect(refused.conflict).toMatchObject({ code: 'INVALID_PROOF', reason: 'record-mismatch' });
    expect(await snapshot(env.factory)).toEqual(before);

    value(await project.commitLog(forkCommit({ dropRowsAfter: 1 })));
    expect(value(await project.readRows(env.publicationId, 1, 10))).toEqual([rows[0]!, ...forkRows]);
    expect(value(await project.loadLog(env.publicationId))).toEqual(next.state);
    v5.close();
  });

  test('dropRowsAfter past the last row drops nothing, and a negative one is refused', async () => {
    const { env, v5, project } = await opened();
    const first = await appendOne(project, env.publicationId, null, 1, null);
    value(await project.commitLog(first.commit));
    const second = await appendOne(project, env.publicationId, first.next.headHash, 2, 1, { dropRowsAfter: 1 });
    value(await project.commitLog(second.commit));
    expect(value(await project.readRows(env.publicationId, 1, 5)).map((r) => r.sequence)).toEqual([1, 2]);
    const bad = await appendOne(project, env.publicationId, second.next.headHash, 3, 2, { dropRowsAfter: -1 });
    expect(failure(await project.commitLog(bad.commit), 'invalid').invalid.code).toBe('INVALID_ARGUMENT');
    v5.close();
  });
});

describe('reachability', () => {
  async function withAsset() {
    const env = await seeded({ v2: true });
    const v4 = env.store;
    const project = env.project;
    const asset = await hashedRecord({ v: 1, kind: 'asset', mediaType: 'image/png', alt: 'a river' } as never);
    const draft = draftInput(env.publicationId);
    const saved = value(await project.saveDraft(draft, null));
    const withAsset = { ...draft, assetHashes: [asset.hash] };
    const attached = value(await project.saveDraftAssets(withAsset, saved.revision, { add: [asset], release: [] }));
    return { env, v4, project, asset, draft, attached };
  }
  const publishWith = async (project: ProjectStore, publicationId: string, assetHash: string) => {
    const document = await hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>hi</p>' } as never);
    const e = await edition('Issue 1', { documentHash: document.hash, assetHashes: [assetHash], sourceHash: null });
    const next = await logState(publicationId, 1, 2, e.hash);
    value(await project.commitLog(commitOf({ publicationId, expectedHead: null, state: next.state, rows: [{ sequence: 1, editionHash: e.hash }], records: [e, document, next.publicationRecord] }, null)));
  };

  test('an asset used by a published version 2 edition survives detaching it from the draft', async () => {
    const { env, v4, project, asset, draft, attached } = await withAsset();
    await publishWith(project, env.publicationId, asset.hash);
    const detached = value(await project.saveDraftAssets({ ...draft, assetHashes: [] }, attached.revision, { add: [], release: [asset.hash] }));
    expect(detached.reclaimedBytes).toBe(0);
    expect(value(await v4.getRecord(asset.hash))).toEqual(asset);
    v4.close();
  });

  test('control: with no log naming it, detaching deletes the asset', async () => {
    const { v4, project, asset, draft, attached } = await withAsset();
    const detached = value(await project.saveDraftAssets({ ...draft, assetHashes: [] }, attached.revision, { add: [], release: [asset.hash] }));
    expect(detached.reclaimedBytes).toBeGreaterThan(0);
    expect(value(await v4.getRecord(asset.hash))).toBeNull();
    v4.close();
  });

  test('deleting a draft removes it and the asset only it names, and keeps one a published edition names', async () => {
    const control = await withAsset();
    const gone = value(await control.project.deleteDraft(control.draft.id, control.attached.revision));
    expect(gone.reclaimedBytes).toBeGreaterThan(0);
    expect(value(await control.project.loadDraft(control.draft.id))).toBeNull();
    expect(value(await control.v4.getRecord(control.asset.hash))).toBeNull();
    expect(failure(await control.project.deleteDraft(control.draft.id, control.attached.revision), 'conflict').conflict.reason).toBe('missing');
    control.v4.close();

    const { env, v4, project, asset, draft, attached } = await withAsset();
    await publishWith(project, env.publicationId, asset.hash);
    expect(failure(await project.deleteDraft(draft.id, attached.revision + 1), 'conflict').conflict.reason).toBe('stale-revision');
    expect(value(await project.deleteDraft(draft.id, attached.revision)).reclaimedBytes).toBe(0);
    expect(value(await v4.getRecord(asset.hash))).toEqual(asset);
    v4.close();
  });

  test('a head preparation keeps the records it names', async () => {
    const { env, v4, project, asset, draft, attached } = await withAsset();
    const next = await logState(env.publicationId, 1, 2, asset.hash);
    value(
      await project.saveHeadPreparation({
        preparationId: b64(32, 40),
        binding: { headHash: next.headHash, publicationId: env.publicationId, draftId: null, draftRevision: null, projectRevision: 0, settingsRevision: 0, authorityHash: b64(32, 5), expectedHead: null, policyVersion: 'p', outputFormat: 'url' },
        records: [asset],
        next: next.state,
        rows: [{ sequence: 1, editionHash: asset.hash }],
        createdAt: '2026-11-22T10:00:00.000Z',
      }),
    );
    value(await project.saveDraftAssets({ ...draft, assetHashes: [] }, attached.revision, { add: [], release: [asset.hash] }));
    expect(value(await v4.getRecord(asset.hash))).toEqual(asset);
    v4.close();
  });

  test('deleting the project removes its logs, and records another project still names survive', async () => {
    const { env, v4, project, asset } = await withAsset();
    await publishWith(project, env.publicationId, asset.hash);
    const projectId = project.projectId;
    const other = value(await v4.createProject('Other'));
    const otherDraft = draftInput(null);
    const saved = value(await v4.project(other.id).saveDraft(otherDraft, null));
    value(await v4.project(other.id).saveDraftAssets({ ...otherDraft, assetHashes: [asset.hash] }, saved.revision, { add: [asset], release: [] }));
    const revision = value(await project.load())!.metadata.revision;
    value(await v4.deleteProject(projectId, revision));
    const after = await dump2(env.factory);
    for (const name of NAMES) expect(after.stores[name]).toEqual([]);
    expect(value(await v4.getRecord(asset.hash))).toEqual(asset);
    expect(after.stores.records!.map(([k]) => k)).toEqual([asset.hash]);
    v4.close();
  });
});

describe('a closed publication is removed whole', () => {
  test('its log, rows, receipts, preparations, settings and drafts go; records another publication or project still names survive', async () => {
    const env = await seeded({ v2: true });
    const { store, project, publicationId } = env;
    const other = publicationInput(b64(32, 9));
    value(await project.savePublication(other, null));
    // Closed: one edition naming a shared asset and its own document, a draft, a head receipt and a stale preparation.
    const shared = await hashedRecord({ v: 1, kind: 'asset', mediaType: 'image/png', alt: 'shared' } as never);
    const own = await hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>own</p>' } as never);
    const e = await edition('Closed 1', { documentHash: own.hash, assetHashes: [shared.hash], sourceHash: null });
    const closed = await logState(publicationId, 1, 2, e.hash);
    const revision = value(await project.load())!.metadata.revision;
    const output = { editionId: e.hash, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 9), selectedEditionId: e.hash } as const;
    const publish = { publicationId, requestId: newLocalId(), preparationId: b64(32, 50), projectRevision: revision, draft: null, settingsRevision: 0, output };
    value(await project.commitLog(commitOf({ publicationId, expectedHead: null, state: closed.state, rows: [{ sequence: 1, editionHash: e.hash }], records: [e, own, shared, closed.publicationRecord] }, null, { publish })));
    const draft = draftInput(publicationId);
    value(await project.saveDraft(draft, null));
    value(
      await project.saveHeadPreparation({
        preparationId: b64(32, 51),
        binding: { headHash: b64(32, 52), publicationId, draftId: null, draftRevision: null, projectRevision: 0, settingsRevision: 0, authorityHash: b64(32, 5), expectedHead: closed.headHash, policyVersion: 'p', outputFormat: 'url' },
        records: [own],
        next: closed.state,
        rows: [],
        createdAt: '2026-11-22T10:00:00.000Z',
      }),
    );
    // Kept: another publication whose edition names the shared asset, and another project's draft naming it too.
    const keptEdition = await edition('Kept 1', { documentHash: b64(32, 60), assetHashes: [shared.hash], sourceHash: null });
    const kept = await logState(other.publicationId, 1, 3, keptEdition.hash);
    value(await project.commitLog(commitOf({ publicationId: other.publicationId, expectedHead: null, state: kept.state, rows: [{ sequence: 1, editionHash: keptEdition.hash }], records: [keptEdition, kept.publicationRecord] }, 1)));

    // A commit cannot write and remove the same publication.
    expect(failure(await project.commitLog({ publications: [{ publicationId, expectedHead: closed.headHash, state: closed.state, rows: [], records: [] }], identity: { expected: 2, row: identityRowOf(3) }, remove: [publicationId] }), 'invalid').invalid.code).toBe('INVALID_ARGUMENT');
    // A stale identity serial removes nothing.
    const before = (await dump2(env.factory)).stores;
    expect(failure(await project.commitLog({ publications: [], identity: { expected: 1, row: identityRowOf(2) }, remove: [publicationId] }), 'conflict').conflict).toMatchObject({ reason: 'identity-moved' });
    expect((await dump2(env.factory)).stores).toEqual(before);

    value(await project.commitLog({ publications: [], identity: { expected: 2, row: identityRowOf(3) }, remove: [publicationId] }));
    expect(value(await project.loadLog(publicationId))).toBeNull();
    expect(value(await project.readRows(publicationId, 1, 10))).toEqual([]);
    expect(value(await project.loadHeadReceipt(publish.requestId))).toBeNull();
    expect(value(await project.loadHeadPreparation(b64(32, 51)))).toBeNull();
    expect(value(await project.loadPublication(publicationId))).toBeNull();
    expect(value(await project.loadDraft(draft.id))).toBeNull();
    expect(value(await store.getRecord(e.hash))).toBeNull();
    expect(value(await store.getRecord(own.hash))).toBeNull();
    expect(value(await store.getRecord(closed.publicationRecord.hash))).toBeNull();
    // What the other publication names stays, and so does its log.
    expect(value(await store.getRecord(shared.hash))).toEqual(shared);
    expect(value(await project.loadLog(other.publicationId))).toEqual(kept.state);
    expect(value(await project.loadIdentity())!.serial).toBe(3);
    store.close();
  });

  test('removing a publication with no log drops its settings and drafts', async () => {
    const env = await seeded({ v2: true });
    const draft = draftInput(env.publicationId);
    value(await env.project.saveDraft(draft, null));
    value(await env.project.commitLog({ publications: [], identity: { expected: null, row: identityRowOf(1) }, remove: [env.publicationId] }));
    expect(value(await env.project.loadPublication(env.publicationId))).toBeNull();
    expect(value(await env.project.loadDraft(draft.id))).toBeNull();
    env.store.close();
  });
});

describe('pruneEditions for a deletion', () => {
  async function twoRows() {
    const env = await seeded({ v2: true });
    const docs = [
      await hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>1</p>' } as never),
      await hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>2</p>' } as never),
    ];
    const one = await edition('One', { documentHash: docs[0]!.hash, assetHashes: [], sourceHash: null, expiresAt: '2027-01-01T00:00:00.000Z' });
    const two = await edition('Two', { documentHash: docs[1]!.hash, assetHashes: [], sourceHash: null, expiresAt: '2027-02-01T00:00:00.000Z' });
    const rows: LogRow[] = [
      { sequence: 1, editionHash: one.hash, expiresAt: '2027-01-01T00:00:00.000Z' },
      { sequence: 2, editionHash: two.hash, expiresAt: '2027-02-01T00:00:00.000Z' },
    ];
    const state = await logState(env.publicationId, 2, 4, two.hash);
    value(await env.project.commitLog(commitOf({ publicationId: env.publicationId, expectedHead: null, state: state.state, rows, records: [one, two, ...docs, state.publicationRecord] }, null)));
    return { env, one, two, docs, rows };
  }

  test('marks the row deleted, drops its records, and the earliest expiry bound ignores it', async () => {
    const { env, one, docs, rows } = await twoRows();
    expect(value(await env.project.earliestExpiry(env.publicationId))).toBe('2027-01-01T00:00:00.000Z');
    const revision = value(await env.project.load())!.metadata.revision;
    expect(value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [rows[0]!], cause: 'deleted-here' }))).toEqual({ rows: 1, records: 2 });
    expect(value(await env.project.readRows(env.publicationId, 1, 2))).toEqual([{ ...rows[0]!, content: 'deleted' }, rows[1]!]);
    expect(value(await env.store.getRecord(one.hash))).toBeNull();
    expect(value(await env.store.getRecord(docs[0]!.hash))).toBeNull();
    expect(value(await env.project.earliestExpiry(env.publicationId))).toBe('2027-02-01T00:00:00.000Z');
    // No identity row or project revision moves: no ceremony goes stale.
    expect(value(await env.project.load())!.metadata.revision).toBe(revision);
    // Again is the same as once.
    expect(value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [rows[0]!], cause: 'deleted-here' }))).toEqual({ rows: 0, records: 0 });
    env.store.close();
  });

  test('deletionsMade lists only what a prune with the cause deleted-here named: never a row a commit wrote marked deleted, never a signed deletion, and a dropped fork takes its rows (MP2-213)', async () => {
    const env = await seeded({ v2: true });
    const editions = [await edition('One'), await edition('Two'), await edition('Three'), await edition('Four')];
    // Row 3 arrives already marked deleted, as a row from outside could be.
    const rows: LogRow[] = editions.map((e, i) => ({ sequence: i + 1, editionHash: e.hash, ...(i === 2 ? { content: 'deleted' as const } : {}) }));
    const four = await logState(env.publicationId, 4, 3, editions[3]!.hash);
    expect(value(await env.project.deletionsMade(env.publicationId))).toEqual([]);
    value(await env.project.commitLog(commitOf({ publicationId: env.publicationId, expectedHead: null, state: four.state, rows, records: [editions[0]!, editions[1]!, editions[3]!, four.publicationRecord] }, null)));
    expect(value(await env.project.deletionsMade(env.publicationId))).toEqual([]);
    // A deletion a signed head names marks the row and joins nothing.
    value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [rows[1]!], cause: 'signed-deletion' }));
    expect(value(await env.project.readRows(env.publicationId, 2, 2))[0]!.content).toBe('deleted');
    expect(value(await env.project.deletionsMade(env.publicationId))).toEqual([]);
    // A deletion made here joins, in sequence order, and twice is once. So does one over a row already marked.
    for (const row of [rows[3]!, rows[0]!, rows[0]!, rows[2]!]) value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [row], cause: 'deleted-here' }));
    expect(value(await env.project.deletionsMade(env.publicationId))).toEqual([editions[0]!.hash, editions[2]!.hash, editions[3]!.hash]);
    // An expiry sweep leaves the list as it is.
    value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [] }));
    expect(value(await env.project.deletionsMade(env.publicationId))).toEqual([editions[0]!.hash, editions[2]!.hash, editions[3]!.hash]);
    // A losing fork drops rows past 2: the deletions at 3 and 4 go with their rows.
    const fork = await edition('Fork 3');
    const next = await logState(env.publicationId, 3, 4, fork.hash);
    value(await env.project.commitLog(commitOf({ publicationId: env.publicationId, expectedHead: four.headHash, state: next.state, rows: [{ sequence: 3, editionHash: fork.hash, content: 'deleted' }], records: [next.publicationRecord], dropRowsAfter: 2 }, 1)));
    expect(value(await env.project.deletionsMade(env.publicationId))).toEqual([editions[0]!.hash]);
    env.store.close();
  });

  test('deleted wins over an earlier pruned, and a later prune does not turn it back', async () => {
    const { env, rows } = await twoRows();
    expect(value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [rows[0]!] })).rows).toBe(1);
    expect(value(await env.project.readRows(env.publicationId, 1, 1))[0]!.content).toBe('pruned');
    expect(value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [rows[0]!], cause: 'deleted-here' })).rows).toBe(1);
    expect(value(await env.project.readRows(env.publicationId, 1, 1))[0]!.content).toBe('deleted');
    expect(value(await env.project.pruneEditions({ publicationId: env.publicationId, editions: [rows[0]!] })).rows).toBe(0);
    expect(value(await env.project.readRows(env.publicationId, 1, 1))[0]!.content).toBe('deleted');
    env.store.close();
  });
});

describe('founding with an unapproved epoch 0', () => {
  test('an epoch-0 certificate with no approval is accepted (DESIGN 24.12) and reads back as stored', async () => {
    const env = await seeded({ v2: true });
    const bare = await founded({ bare: true });
    const committed = value(await env.store.commitFoundedPublisher(bare, { project: 'new', label: 'Bare' }));
    const stored = value(await env.store.getAuthority(committed.publisher.selectedAuthorityHash));
    expect(stored!.certificate).toEqual(bare.certificate);
    expect(stored!.certificate.approvals).toEqual([]);
    env.store.close();
  });

  test('a later epoch with no approval is refused by the shape only where the chain verifier would refuse it: founding is epoch 0 only', async () => {
    const env = await seeded({ v2: true });
    const bare = await founded({ bare: true });
    const later = { ...bare, certificate: { ...bare.certificate, body: { ...bare.certificate.body, epoch: 1, previous: b64(32, 2) } } };
    expect(failure(await env.store.commitFoundedPublisher(later, { project: 'new', label: 'Later' }), 'invalid').invalid.code).toBe('INVALID_ARGUMENT');
    env.store.close();
  });
});
