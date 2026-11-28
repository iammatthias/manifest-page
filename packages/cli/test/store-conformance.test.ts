// One suite, two stores: the command line's project directory and Studio's IndexedDB store
// (fake-indexeddb). Each case runs against both, so the file store cannot again accept what the
// browser adapter refuses (codex-signer-conformance SC-09, SC-10). Every value is synthetic.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LogCommit, LogPublicationCommit, Outcome, ProjectLogPort, PublicationCommit, PublicationLogState, StudioStorePort } from '@manifest/core';
import { headHash, recordHash2, type Head, type PublicationRecord2 } from '@manifest/protocol/v2';
import { studioMigrationsV2 } from '../../adapters-browser/src';
import { S, STUDIO_DATABASE, STUDIO_DATABASE_2 } from '../../adapters-browser/src/storage/studio';
import { b64, draftInput, environment, founded, hashedRecord, hashedSnapshot, identityRowOf, publicationInput } from '../../adapters-browser/test/fixtures';
import { ProjectDirectory } from '../src/store';

const now = () => '2026-11-21T10:00:00.000Z';
function value<T>(outcome: Outcome<T>): T {
  if (outcome.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(outcome)}`);
  return outcome.value;
}
type Founded = Awaited<ReturnType<typeof founded>>;
/** The collections a project keeps, by the name each store uses. */
type Collection = 'project' | 'publisher' | 'publications' | 'drafts' | 'preparations' | 'receipts' | 'snapshots' | 'records' | 'authorities';

type Opened = {
  store: StudioStorePort;
  projectId: string;
  found: (f: Founded) => Promise<Outcome<unknown>>;
  /** Writes a value straight to disk, past every check, as damage or a hand edit would. */
  corrupt: (collection: Collection, key: string, value: unknown) => Promise<void>;
  createProject: (label: string) => Promise<Outcome<unknown>>;
};

/** The two stores, each opened for one protocol version: the directory with that version's port, Studio's database with that version's migrations. */
const subjectsFor = (protocol: 1 | 2): { name: string; open: () => Promise<Opened> }[] => [
  {
    name: 'project directory',
    async open() {
      const projectId = crypto.randomUUID();
      const directory = new ProjectDirectory(mkdtempSync(join(tmpdir(), 'manifest-conformance-')), now, protocol);
      value(directory.init(projectId, 'Review'));
      return {
        store: directory,
        projectId,
        found: (f) =>
          directory.commitFoundedPublisher(
            { publisher: f.publisher, certificate: f.certificate, userHandle: f.userHandle, credentialId: f.publisher.foundingKey.credentialId, vaultReference: 'credential:synthetic' },
            { adapter: 'software-credential', vault: 'memory (test only)', credentialId: f.publisher.foundingKey.credentialId, profile: 'production' },
          ),
        async corrupt(collection, key, item) {
          const state = JSON.parse(readFileSync(directory.file, 'utf8'));
          if (collection === 'project' || collection === 'publisher') state[collection] = item;
          else state[collection][key] = item;
          writeFileSync(directory.file, JSON.stringify(state));
        },
        createProject: async (label) => new ProjectDirectory(mkdtempSync(join(tmpdir(), 'manifest-conformance-')), now, protocol).init(crypto.randomUUID(), label),
      };
    },
  },
  {
    name: 'Studio IndexedDB store',
    async open() {
      const env = environment();
      const studio = await env.studio(protocol === 2 ? { now, migrations: studioMigrationsV2 } : { now });
      const { id: projectId } = value(await studio.createProject('Review'));
      const stores: Record<Collection, string> = {
        project: S.projects,
        publisher: S.publishers,
        publications: S.publications,
        drafts: S.drafts,
        preparations: S.preparations,
        receipts: S.receipts,
        snapshots: S.snapshots,
        records: S.records,
        authorities: S.authorities,
      };
      const keyOf = (collection: Collection, key: string): IDBValidKey =>
        collection === 'project' || collection === 'publisher' ? projectId : collection === 'records' || collection === 'authorities' ? key : [projectId, key];
      return {
        store: studio,
        projectId,
        found: (f) => studio.commitFoundedPublisher(f, { project: 'existing', projectId, expectedRevision: 0 }),
        async corrupt(collection, key, item) {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const open = env.factory.open(protocol === 2 ? STUDIO_DATABASE_2 : STUDIO_DATABASE);
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction([stores[collection]], 'readwrite');
            tx.objectStore(stores[collection]).put(item, keyOf(collection, key));
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          db.close();
        },
        createProject: (label) => studio.createProject(label),
      };
    },
  },
];

const DRAFT_ID = '11111111-1111-4111-8111-111111111111';

/** A commit a preparation for one existing publication would make, at project revision 1. */
async function publicationCommit(publicationId: string): Promise<PublicationCommit> {
  const record = await hashedRecord({ v: 1, kind: 'edition', title: 'Synthetic storage probe' });
  const { certificate } = await founded();
  const snapshot = await hashedSnapshot({
    snapshot: { v: 1, kind: 'snapshot', sequence: 1 },
    authorization: { ...certificate.approvals[0]!, purpose: 'snapshot' },
    authorityChain: [certificate],
    recordProofs: [{ hash: record.hash, proof: { index: 0, siblings: [] } }],
  });
  return {
    preparationId: b64(32, 22),
    requestId: crypto.randomUUID(),
    expected: { projectRevision: 1, draft: null, publications: [{ publicationId, settingsRevision: 0, head: null }] },
    records: [record],
    snapshot,
    heads: [{ publicationId, head: snapshot.hash, frozenPublicationHash: b64(32, 24) }],
    output: { editionId: record.hash, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 25), selectedEditionId: record.hash },
  };
}

describe.each([1, 2] as const)('protocol version %d', (protocol) => describe.each(subjectsFor(protocol))('$name', ({ open }) => {
  test('valid writes succeed and a stale revision is refused', async () => {
    const { store, projectId } = await open();
    const project = store.project(projectId);
    value(await project.savePublication(publicationInput(), null));
    const draft = draftInput(null, DRAFT_ID as never);
    expect(value(await project.saveDraft(draft, null)).revision).toBe(0);
    expect((await project.saveDraft({ ...draft, markdown: 'stale' }, 5)).kind).toBe('conflict');
    expect(value(await project.loadDraft(DRAFT_ID))!.markdown).toBe(draft.markdown);
  });

  const writes: [string, (o: Opened) => Promise<Outcome<unknown>>][] = [
    ['a project label of 161 characters', (o) => o.createProject('a'.repeat(161))],
    ['a draft id that is not a UUIDv4', (o) => o.store.project(o.projectId).saveDraft({ ...draftInput(null), id: 'invalid' }, null)],
    ['a draft title of 161 characters', (o) => o.store.project(o.projectId).saveDraft({ ...draftInput(null), title: 'a'.repeat(161) }, null)],
    ['draft Markdown over 1 MiB', (o) => o.store.project(o.projectId).saveDraft({ ...draftInput(null), markdown: 'a'.repeat(1_048_577) }, null)],
    ['a draft with four assets', (o) => o.store.project(o.projectId).saveDraft({ ...draftInput(null), assetHashes: Array(4).fill(b64(32)) }, null)],
    ['a draft with an unknown field', (o) => o.store.project(o.projectId).saveDraft({ ...draftInput(null), secret: 'unexpected' } as never, null)],
    ['a publication with an empty title', (o) => o.store.project(o.projectId).savePublication({ ...publicationInput(), title: '' }, null)],
    ['a publication with an unknown palette', (o) => o.store.project(o.projectId).savePublication({ ...publicationInput(), branding: { ...publicationInput().branding, palette: 'custom' as never } }, null)],
    ['a preparation with only its id', (o) => o.store.project(o.projectId).savePreparation({ preparationId: b64(32) } as never)],
    ['a certificate for another publisher', async (o) => { const f = await founded(); f.certificate.body.publisherId = b64(32, 90); return o.found(f); }],
    ['an epoch-zero certificate with a previous authority', async (o) => { const f = await founded(); (f.certificate.body as { previous: string | null }).previous = b64(32, 90); return o.found(f); }],
    ['a malformed user handle', async (o) => { const f = await founded(); f.userHandle = 'bad'; return o.found(f); }],
  ];
  test.each(writes)('refuses %s', async (_name, write) => {
    const outcome = await write(await open());
    expect(outcome.kind).toBe('invalid');
  });

  async function withPublication() {
    const opened = await open();
    const publication = publicationInput();
    value(await opened.store.project(opened.projectId).savePublication(publication, null));
    return { ...opened, project: opened.store.project(opened.projectId), commit: await publicationCommit(publication.publicationId) };
  }

  test('commits a publication whose head the preparation observed', async () => {
    const { project, commit } = await withPublication();
    expect(value(await project.commitPublication(commit)).replayed).toBe(false);
  });

  test('refuses a head the expected publications do not cover, and writes nothing', async () => {
    const { project, commit } = await withPublication();
    const outcome = await project.commitPublication({ ...commit, expected: { ...commit.expected, publications: [] } });
    expect(outcome.kind).toBe('conflict');
    expect(outcome.kind === 'conflict' && outcome.conflict.code).toBe('STALE_PREPARATION');
    expect(value(await project.loadPublication(commit.heads[0]!.publicationId))!.head).toBeNull();
    expect(value(await project.loadReceipt(commit.requestId))).toBeNull();
  });

  test.each([
    ['a malformed output digest', (c: PublicationCommit) => ({ ...c, output: { ...c.output, outputDigest: 'bad' } })],
    ['a malformed authorization signature', (c: PublicationCommit) => ({ ...c, snapshot: { ...c.snapshot, stored: { ...c.snapshot.stored, authorization: { ...c.snapshot.stored.authorization, signature: 'bad' } } } })],
  ])('refuses a commit with %s', async (_name, change) => {
    const { project, commit } = await withPublication();
    expect((await project.commitPublication(change(commit))).kind).toBe('invalid');
  });

  const reads: [Collection, string, (o: Opened) => Promise<Outcome<unknown>>][] = [
    ['project', '', (o) => o.store.project(o.projectId).load()],
    ['publisher', '', (o) => o.store.project(o.projectId).load()],
    ['publications', b64(32), (o) => o.store.project(o.projectId).loadPublication(b64(32))],
    ['drafts', DRAFT_ID, (o) => o.store.project(o.projectId).loadDraft(DRAFT_ID)],
    ['preparations', b64(32), (o) => o.store.project(o.projectId).loadPreparation(b64(32))],
    ['receipts', DRAFT_ID, (o) => o.store.project(o.projectId).loadReceipt(DRAFT_ID)],
    ['snapshots', b64(32), (o) => o.store.project(o.projectId).loadSnapshot(b64(32))],
    ['records', b64(32), (o) => o.store.getRecord(b64(32))],
    ['authorities', b64(32), (o) => o.store.getAuthority(b64(32))],
  ];
  test.each(reads)('reports a damaged %s as unavailable storage', async (collection, key, read) => {
    const opened = await open();
    const project = value(await opened.store.project(opened.projectId).load())!.metadata;
    await opened.corrupt(collection, key, collection === 'project' ? { ...project, revision: -1 } : { bad: true });
    const outcome = await read(opened);
    expect(outcome.kind).toBe('storage-error');
    expect(outcome.kind === 'storage-error' && outcome.error.code).toBe('STORAGE_UNAVAILABLE');
  });
}));

// ---- The log port: the same cases against both stores (adapters-browser/test/logs.test.ts) ----

type HashedRecord2 = Awaited<ReturnType<typeof hashedRecord>>;

/** A shape-valid log state for one publication, with real hashes where a store checks them. */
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
  const publicationRecord: HashedRecord2 = { hash: await recordHash2(publication), record: publication as never };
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

const edition = (title: string) => hashedRecord({ v: 1, kind: 'edition', title } as never);

/** An identity row at `serial`: no publication listed. Each commit raises the serial by one. */
const identityRowAt = identityRowOf;
const identityStep = (expected: number | null) => ({ expected, row: identityRowAt((expected ?? 0) + 1) });

/** The `n`th edition of a publication as one commit; the identity serial is `expectedIdentity` (default: the commit before this one, by `n`). */
async function append(publicationId: string, expectedHead: string | null, n: number, extra: Partial<LogCommit> = {}, expectedIdentity: number | null = n > 1 ? n - 1 : null) {
  const e = await edition(`Issue ${n}`);
  const next = await logState(publicationId, n, (n % 200) + 1, e.hash);
  const pub: LogPublicationCommit = { publicationId, expectedHead, state: next.state, rows: [{ sequence: n, editionHash: e.hash }], records: [e, next.publicationRecord] };
  const commit: LogCommit = { publications: [pub], identity: identityStep(expectedIdentity), ...extra };
  return { commit, pub, rows: pub.rows, records: pub.records, next, edition: e };
}
/** The commit with its one publication's fields changed. */
const patched = (commit: LogCommit, patch: Partial<LogPublicationCommit>): LogCommit => ({ ...commit, publications: [{ ...commit.publications[0]!, ...patch }] });
const conflictOf = (outcome: Outcome<unknown>) => (outcome.kind === 'conflict' ? outcome.conflict : null);

const failureOf = (outcome: Outcome<unknown>) => (outcome.kind === 'ok' ? null : outcome.kind === 'conflict' ? outcome.conflict.code : outcome.kind === 'invalid' ? outcome.invalid.code : outcome.error.code);

describe.each(subjectsFor(2))('head logs in the $name', ({ open }) => {
  async function withPublication() {
    const opened = await open();
    const publication = publicationInput();
    const project = opened.store.project(opened.projectId);
    value(await project.savePublication(publication, null));
    const log: ProjectLogPort = project.log!();
    const revision = async () => value(await project.load())!.metadata.revision;
    return { ...opened, project, log, publicationId: publication.publicationId, revision };
  }
  /** Everything a failed commit must leave alone. */
  const observe = async (w: Awaited<ReturnType<typeof withPublication>>) => ({
    revision: await w.revision(),
    log: value(await w.log.loadLog(w.publicationId)),
    rows: value(await w.log.readRows(w.publicationId, 0, 1_000_000)),
    publication: value(await w.project.loadPublication(w.publicationId)),
    identity: value(await w.log.loadIdentity()),
  });

  test('a commit writes the records, row, state and settings together and advances the project revision', async () => {
    const w = await withPublication();
    const before = await w.revision();
    const { commit, next, edition: e } = await append(w.publicationId, null, 1);
    expect(value(await w.log.commitLog(commit))).toEqual({ projectRevision: before + 1, receipt: null, replayed: false });
    expect(value(await w.log.loadLog(w.publicationId))).toEqual(next.state);
    expect(value(await w.log.listLogs())).toEqual([next.state]);
    expect(value(await w.log.readRows(w.publicationId, 1, 5))).toEqual(commit.publications[0]!.rows);
    expect(value(await w.log.loadIdentity())).toEqual(commit.identity.row);
    expect(value(await w.store.getRecord(e.hash))).toEqual(e);
    expect(value(await w.project.loadPublication(w.publicationId))).toMatchObject({ head: e.hash, frozenPublicationHash: next.publicationRecord.hash, settingsRevision: 0 });
  });

  test('a stale expected head, project revision, draft revision or settings revision is STALE_PREPARATION and writes nothing', async () => {
    const w = await withPublication();
    const draft = draftInput(w.publicationId, DRAFT_ID as never);
    value(await w.project.saveDraft(draft, null));
    const first = await append(w.publicationId, null, 1);
    value(await w.log.commitLog(first.commit));
    const revision = await w.revision();
    const output = { editionId: null, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 9), selectedEditionId: null } as const;
    const publish = (over: Record<string, unknown> = {}) => ({ requestId: crypto.randomUUID(), preparationId: b64(32, 30), publicationId: w.publicationId, projectRevision: revision, draft: { id: draft.id, revision: 0 }, settingsRevision: 0, output, ...over }) as never;
    const second = await append(w.publicationId, first.next.headHash, 2);
    const attempts: LogCommit[] = [
      patched(second.commit, { expectedHead: null }),
      patched(second.commit, { expectedHead: b64(32, 99) }),
      { ...second.commit, publish: publish({ projectRevision: revision - 1 }) },
      { ...second.commit, publish: publish({ draft: { id: draft.id, revision: 4 } }) },
      { ...second.commit, publish: publish({ settingsRevision: 3 }) },
    ];
    const before = await observe(w);
    for (const attempt of attempts) expect(failureOf(await w.log.commitLog(attempt))).toBe('STALE_PREPARATION');
    expect(await observe(w)).toEqual(before);
    expect(value(await w.log.commitLog(second.commit)).replayed).toBe(false);
  });

  test('a publish writes the receipt, consumes the preparation, and replays by request or by preparation', async () => {
    const w = await withPublication();
    const prepared = await append(w.publicationId, null, 1);
    const preparationId = b64(32, 31);
    const binding = {
      headHash: prepared.next.headHash,
      publicationId: w.publicationId,
      draftId: null,
      draftRevision: null,
      projectRevision: await w.revision(),
      settingsRevision: 0,
      authorityHash: b64(32, 5),
      expectedHead: null,
      policyVersion: 'manifest-policy-1',
      outputFormat: 'url',
    } as const;
    const preparation = { preparationId, binding, records: prepared.records, next: prepared.next.state, rows: prepared.rows, createdAt: '2026-11-22T10:00:00.000Z' };
    value(await w.log.saveHeadPreparation(preparation));
    value(await w.log.saveHeadPreparation(preparation));
    expect(value(await w.log.loadHeadPreparation(preparationId))).toEqual(preparation);
    expect(value(await w.log.loadHeadPreparation(b64(32, 77)))).toBeNull();

    const requestId = crypto.randomUUID();
    const publish = {
      publicationId: w.publicationId,
      requestId,
      preparationId,
      projectRevision: binding.projectRevision,
      draft: null,
      settingsRevision: 0,
      output: { editionId: prepared.edition.hash, outputFormat: 'url', outputBytes: 'H4sI', outputDigest: b64(32, 9), selectedEditionId: prepared.edition.hash },
    } as const;
    const committed = value(await w.log.commitLog({ ...prepared.commit, publish }));
    expect(committed.receipt).toMatchObject({ requestId, preparationId, headHash: prepared.next.headHash, publicationId: w.publicationId, committedRevision: committed.projectRevision });
    expect(value(await w.log.loadHeadPreparation(preparationId))).toBeNull();
    expect(value(await w.log.loadHeadReceipt(requestId))).toEqual(committed.receipt!);
    expect(value(await w.log.loadHeadReceiptOfPreparation(preparationId))).toEqual(committed.receipt!);

    const revision = await w.revision();
    expect(value(await w.log.commitLog({ ...prepared.commit, publish }))).toMatchObject({ replayed: true, receipt: committed.receipt });
    expect(value(await w.log.commitLog({ ...prepared.commit, publish: { ...publish, requestId: crypto.randomUUID() } })).replayed).toBe(true);
    expect(await w.revision()).toBe(revision);
    const reused = await w.log.commitLog({ ...prepared.commit, publish: { ...publish, preparationId: b64(32, 32) } });
    expect(failureOf(reused)).toBe('REQUEST_CONFLICT');
  });

  test('a row that exists with another hash, a state for another publication and a forged record hash are refused', async () => {
    const w = await withPublication();
    const first = await append(w.publicationId, null, 1);
    value(await w.log.commitLog(first.commit));
    const other = await edition('Another first');
    const clash = await logState(w.publicationId, 2, 7, other.hash);
    const before = await observe(w);
    const attempt: LogCommit = {
      publications: [{ publicationId: w.publicationId, expectedHead: first.next.headHash, state: clash.state, rows: [{ sequence: 1, editionHash: other.hash }], records: [other] }],
      identity: identityStep(1),
    };
    expect(failureOf(await w.log.commitLog(attempt))).toBe('INVALID_PROOF');
    expect(failureOf(await w.log.commitLog(patched(first.commit, { publicationId: b64(32, 77) })))).toBe('INVALID_ARGUMENT');
    const forged = patched(first.commit, { expectedHead: first.next.headHash, records: [{ hash: b64(32, 8), record: first.edition.record }] });
    expect(failureOf(await w.log.commitLog(forged))).toBe('INVALID_ARGUMENT');
    expect(await observe(w)).toEqual(before);
    expect(value(await w.log.readRows(w.publicationId, 1, 1))).toEqual(first.rows);
  });

  test('an identity serial that is not the stored one is STALE_PREPARATION identity-moved and writes nothing', async () => {
    const w = await withPublication();
    const first = await append(w.publicationId, null, 1);
    // No row is stored yet: `expected: 2` names one that does not exist.
    const ahead = await append(w.publicationId, null, 1, {}, 2);
    const before = await observe(w);
    expect(before.identity).toBeNull();
    expect(conflictOf(await w.log.commitLog(ahead.commit))).toMatchObject({ code: 'STALE_PREPARATION', reason: 'identity-moved', target: { object: 'identity' } });
    expect(await observe(w)).toEqual(before);
    value(await w.log.commitLog(first.commit));

    // The row is stored at serial 1: null (no row) and 5 are both wrong, and a publication head match does not excuse them.
    const second = await append(w.publicationId, first.next.headHash, 2);
    const stored = await observe(w);
    for (const expected of [null, 5]) {
      const moved = { ...second.commit, identity: identityStep(expected) };
      expect(conflictOf(await w.log.commitLog(moved))).toMatchObject({ code: 'STALE_PREPARATION', reason: 'identity-moved', target: { object: 'identity' } });
    }
    expect(await observe(w)).toEqual(stored);
    value(await w.log.commitLog(second.commit));
    expect(value(await w.log.loadIdentity())!.serial).toBe(2);
  });

  test('an identity serial that does not move forward is refused', async () => {
    const w = await withPublication();
    const first = await append(w.publicationId, null, 1);
    const before = await observe(w);
    expect(failureOf(await w.log.commitLog({ ...first.commit, identity: { expected: null, row: identityRowAt(0) } }))).toBe('INVALID_ARGUMENT');
    expect(failureOf(await w.log.commitLog({ ...first.commit, identity: { expected: 3, row: identityRowAt(3) } }))).toBe('INVALID_ARGUMENT');
    expect(await observe(w)).toEqual(before);
  });

  test('rows past dropRowsAfter are removed before the new rows are appended, and a log that keeps its head keeps its rows', async () => {
    const w = await withPublication();
    let head: string | null = null;
    const original: string[] = [];
    for (let n = 1; n <= 3; n += 1) {
      const step = await append(w.publicationId, head, n);
      value(await w.log.commitLog(step.commit));
      head = step.next.headHash;
      original.push(step.edition.hash);
    }
    // A fork republished on top of the kept head: edition 2 is replaced and edition 3 is gone.
    const fork = await edition('Issue 2, the other branch');
    const next = await logState(w.publicationId, 2, 77, fork.hash);
    const forked = { publications: [{ publicationId: w.publicationId, expectedHead: head, state: next.state, rows: [{ sequence: 2, editionHash: fork.hash }], records: [fork, next.publicationRecord], dropRowsAfter: 1 }], identity: identityStep(3) };
    const before = await observe(w);
    // Refused commits drop nothing.
    expect(failureOf(await w.log.commitLog({ ...forked, identity: identityStep(2) }))).toBe('STALE_PREPARATION');
    expect(failureOf(await w.log.commitLog(patched(forked, { expectedHead: b64(32, 99) })))).toBe('STALE_PREPARATION');
    expect(await observe(w)).toEqual(before);
    value(await w.log.commitLog(forked));
    expect(value(await w.log.readRows(w.publicationId, 0, 10))).toEqual([
      { sequence: 1, editionHash: original[0]! },
      { sequence: 2, editionHash: fork.hash },
    ]);
    expect(value(await w.log.loadLog(w.publicationId))).toEqual(next.state);
  });

  test('one commit writes every publication it names, or none', async () => {
    const w = await withPublication();
    const otherId = b64(32, 41);
    value(await w.project.savePublication(publicationInput(otherId), null));
    const a = await append(w.publicationId, null, 1);
    const b = await append(otherId, null, 1);
    const both: LogCommit = { publications: [a.pub, b.pub], identity: identityStep(null) };
    const before = { ...(await observe(w)), other: value(await w.log.loadLog(otherId)), otherRows: value(await w.log.readRows(otherId, 0, 99)) };
    const stale: LogCommit = { ...both, publications: [a.pub, { ...b.pub, expectedHead: b64(32, 98) }] };
    expect(failureOf(await w.log.commitLog(stale))).toBe('STALE_PREPARATION');
    expect(failureOf(await w.log.commitLog({ ...both, publications: [a.pub, a.pub] }))).toBe('INVALID_ARGUMENT');
    expect({ ...(await observe(w)), other: value(await w.log.loadLog(otherId)), otherRows: value(await w.log.readRows(otherId, 0, 99)) }).toEqual(before);
    value(await w.log.commitLog(both));
    expect(value(await w.log.listLogs()).map((l) => l.continuation.head.publicationId).sort()).toEqual([w.publicationId, otherId].sort());
    expect(value(await w.log.readRows(otherId, 1, 1))).toEqual(b.rows);
  });

  test('pruneEditions marks rows and drops what no unpruned edition, draft or preparation names, without a revision or an identity serial', async () => {
    const w = await withPublication();
    const doc = (html: string) => hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html });
    const shared = await doc('<p>shared</p>');
    const own = await doc('<p>own</p>');
    const asset = await hashedRecord({ v: 1, kind: 'asset', mediaType: 'image/png', width: 1, height: 1, byteLength: 1, data: 'AA' } as never);
    const named = (title: string, documentHash: string, assetHashes: string[] = []) =>
      hashedRecord({ v: 1, kind: 'edition', title, documentHash, assetHashes, sourceHash: null, expiresAt: '2026-11-22T10:00:00.000Z' } as never);
    const editions = [await named('One', shared.hash), await named('Two', shared.hash), await named('Three', own.hash, [asset.hash])];
    let head: string | null = null;
    for (const [i, e] of editions.entries()) {
      const next = await logState(w.publicationId, i + 1, i + 2, e.hash);
      const records = [e, next.publicationRecord, ...(i < 2 ? [shared] : [own, asset])];
      const row = { sequence: i + 1, editionHash: e.hash, expiresAt: '2026-11-22T10:00:00.000Z' };
      value(await w.log.commitLog({ publications: [{ publicationId: w.publicationId, expectedHead: head, state: next.state, rows: [row], records }], identity: identityStep(i === 0 ? null : i) }));
      head = next.headHash;
    }
    // A draft that shows the image keeps it past the edition that named it.
    value(await w.project.saveDraft({ ...draftInput(w.publicationId, DRAFT_ID as never), assetHashes: [asset.hash] }, null));
    const before = { revision: await w.revision(), identity: value(await w.log.loadIdentity()) };
    const has = async (hash: string) => value(await w.store.getRecord(hash)) !== null;
    const at = (n: number) => ({ sequence: n, editionHash: editions[n - 1]!.hash });

    expect(value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [at(2)] }))).toEqual({ rows: 1, records: 1 });
    // Edition 1 still names the shared document.
    expect([await has(editions[1]!.hash), await has(shared.hash), await has(editions[0]!.hash)]).toEqual([false, true, true]);
    expect(value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [at(1), at(3)] }))).toEqual({ rows: 2, records: 4 });
    // The draft is separate and untouched: the image stays, the document nothing names goes.
    expect([await has(shared.hash), await has(own.hash), await has(asset.hash), await has(editions[2]!.hash)]).toEqual([false, false, true, false]);
    const rows = value(await w.log.readRows(w.publicationId, 1, 3));
    expect(rows).toEqual(editions.map((e, i) => ({ sequence: i + 1, editionHash: e.hash, expiresAt: '2026-11-22T10:00:00.000Z', content: 'pruned' })));
    expect({ revision: await w.revision(), identity: value(await w.log.loadIdentity()) }).toEqual(before);
    // Twice is once, and a row named with another hash is left alone.
    expect(value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [at(1), at(3), { sequence: 2, editionHash: b64(32, 90) }] }))).toEqual({ rows: 0, records: 0 });
    expect(value(await w.log.readRows(w.publicationId, 1, 3))).toEqual(rows);
  });

  test('deletionsMade lists only what a prune with the cause deleted-here named: never a row a commit wrote marked deleted, never a signed deletion, and a dropped fork takes its rows (MP2-213)', async () => {
    const w = await withPublication();
    expect(value(await w.log.deletionsMade(w.publicationId))).toEqual([]);
    const made: Array<{ sequence: number; editionHash: string }> = [];
    let head: string | null = null;
    for (let n = 1; n <= 4; n++) {
      const step = await append(w.publicationId, head, n);
      // Row 3 arrives already marked deleted, as a row from outside could be.
      value(await w.log.commitLog(n === 3 ? patched(step.commit, { rows: [{ ...step.rows[0]!, content: 'deleted' }], records: [step.next.publicationRecord] }) : step.commit));
      head = step.next.headHash;
      made.push(step.rows[0]!);
    }
    expect(value(await w.log.deletionsMade(w.publicationId))).toEqual([]);
    // A deletion a signed head names marks the row and joins nothing.
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [made[1]!], cause: 'signed-deletion' }));
    expect(value(await w.log.readRows(w.publicationId, 2, 2))[0]!.content).toBe('deleted');
    expect(value(await w.log.deletionsMade(w.publicationId))).toEqual([]);
    // A deletion made here joins, in sequence order, and twice is once. So does one over a row already marked.
    for (const row of [made[3]!, made[0]!, made[0]!, made[2]!]) value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [row], cause: 'deleted-here' }));
    const here = [made[0]!.editionHash, made[2]!.editionHash, made[3]!.editionHash];
    expect(value(await w.log.deletionsMade(w.publicationId))).toEqual(here);
    // An expiry sweep leaves the list as it is.
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [] }));
    expect(value(await w.log.deletionsMade(w.publicationId))).toEqual(here);
    // A losing fork drops rows past 2: the deletions at 3 and 4 go with their rows.
    const fork = await edition('Issue 3, the other branch');
    const next = await logState(w.publicationId, 3, 77, fork.hash);
    value(await w.log.commitLog({ publications: [{ publicationId: w.publicationId, expectedHead: head, state: next.state, rows: [{ sequence: 3, editionHash: fork.hash, content: 'deleted' }], records: [next.publicationRecord], dropRowsAfter: 2 }], identity: identityStep(4) }));
    expect(value(await w.log.deletionsMade(w.publicationId))).toEqual([made[0]!.editionHash]);
  });

  test('revive holds a pruned row live again under its own hash, and leaves a deleted or live row as it is (M7)', async () => {
    const w = await withPublication();
    const expiresAt = '2026-12-01T00:00:00.000Z';
    let head: string | null = null;
    const made: Array<{ sequence: number; editionHash: string; expiresAt: string }> = [];
    for (let n = 1; n <= 3; n++) {
      const e = await edition(`Issue ${n}`);
      const next = await logState(w.publicationId, n, n + 1, e.hash);
      const row = { sequence: n, editionHash: e.hash, expiresAt };
      value(await w.log.commitLog({ publications: [{ publicationId: w.publicationId, expectedHead: head, state: next.state, rows: [row], records: [e, next.publicationRecord] }], identity: identityStep(n === 1 ? null : n - 1) }));
      head = next.headHash;
      made.push(row);
    }
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [made[0]!, made[1]!] }));
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [made[2]!], cause: 'signed-deletion' }));
    expect(value(await w.log.earliestExpiry(w.publicationId))).toBeNull();
    const state = value(await w.log.loadLog(w.publicationId))!;
    const again = (rows: typeof made, serial: number) => w.log.commitLog({ publications: [{ publicationId: w.publicationId, expectedHead: head, state, rows: [], records: [], revive: rows }], identity: identityStep(serial) });
    expect((await again([{ ...made[0]!, editionHash: b64(32, 91) }], 3)).kind).not.toBe('ok');
    value(await again([made[0]!, made[2]!], 3));
    expect(value(await w.log.readRows(w.publicationId, 1, 3))).toEqual([made[0]!, { ...made[1]!, content: 'pruned' }, { ...made[2]!, content: 'deleted' }]);
    expect(value(await w.log.earliestExpiry(w.publicationId))).toBe(expiresAt);
  });

  test('earliestExpiry is the soonest expiresAt of the unpruned rows, kept by commits and prunes', async () => {
    const w = await withPublication();
    const times = ['2026-12-01T00:00:00.000Z', '2026-11-25T00:00:00.000Z', undefined] as const;
    expect(value(await w.log.earliestExpiry(w.publicationId))).toBeNull();
    let head: string | null = null;
    const made: Array<{ sequence: number; editionHash: string }> = [];
    for (const [i, expiresAt] of times.entries()) {
      const e = await edition(`Issue ${i + 1}`);
      const next = await logState(w.publicationId, i + 1, i + 2, e.hash);
      const row = { sequence: i + 1, editionHash: e.hash, ...(expiresAt ? { expiresAt } : {}) };
      value(await w.log.commitLog({ publications: [{ publicationId: w.publicationId, expectedHead: head, state: next.state, rows: [row], records: [e, next.publicationRecord] }], identity: identityStep(i === 0 ? null : i) }));
      head = next.headHash;
      made.push(row);
      expect(value(await w.log.earliestExpiry(w.publicationId))).toBe(i === 0 ? times[0] : '2026-11-25T00:00:00.000Z');
    }
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [made[1]!] }));
    expect(value(await w.log.earliestExpiry(w.publicationId))).toBe('2026-12-01T00:00:00.000Z');
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [made[0]!] }));
    expect(value(await w.log.earliestExpiry(w.publicationId))).toBeNull();
    // An empty prune still refreshes the bound, so a sweep that found nothing due stops looking.
    expect(value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [] }))).toEqual({ rows: 0, records: 0 });
  });

  test('a preparation that can no longer publish and holds the pruned entry’s text goes with it; one that still could stays', async () => {
    const w = await withPublication();
    const document = await hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>fading</p>' });
    const e = await hashedRecord({ v: 1, kind: 'edition', title: 'Fading', documentHash: document.hash, assetHashes: [], sourceHash: null, expiresAt: '2026-11-22T10:00:00.000Z' } as never);
    const next = await logState(w.publicationId, 1, 2, e.hash);
    value(await w.log.commitLog({ publications: [{ publicationId: w.publicationId, expectedHead: null, state: next.state, rows: [{ sequence: 1, editionHash: e.hash, expiresAt: '2026-11-22T10:00:00.000Z' }], records: [e, document, next.publicationRecord] }], identity: identityStep(null) }));
    const preparation = (id: number, expectedHead: string | null) =>
      ({
        preparationId: b64(32, id),
        binding: { headHash: b64(32, id + 1), publicationId: w.publicationId, draftId: null, draftRevision: null, projectRevision: 1, settingsRevision: 0, authorityHash: b64(32, 5), expectedHead, policyVersion: 'test', outputFormat: 'url' },
        records: [document],
        next: next.state,
        rows: [],
        createdAt: now(),
      }) as never;
    // One extends the head before the edition (a second prepare of the same text, left behind), one extends the head there is now.
    value(await w.log.saveHeadPreparation(preparation(60, null)));
    value(await w.log.saveHeadPreparation(preparation(62, next.headHash)));
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [{ sequence: 1, editionHash: e.hash }] }));
    expect(value(await w.log.loadHeadPreparation(b64(32, 60)))).toBeNull();
    expect(value(await w.log.loadHeadPreparation(b64(32, 62)))).not.toBeNull();
    // The one that could still publish names the document, so the document stays for it.
    expect(value(await w.store.getRecord(document.hash))).not.toBeNull();
    expect(value(await w.store.getRecord(e.hash))).toBeNull();
  });

  test('a head receipt of a pruned edition goes with it, since it holds the whole link', async () => {
    const w = await withPublication();
    const e = await edition('Issue 1');
    const next = await logState(w.publicationId, 1, 2, e.hash);
    const draft = value(await w.project.saveDraft(draftInput(w.publicationId, DRAFT_ID as never), null));
    const requestId = crypto.randomUUID();
    const preparationId = b64(32, 77);
    value(await w.log.saveHeadPreparation({
      preparationId,
      binding: { headHash: next.headHash, publicationId: w.publicationId, draftId: DRAFT_ID, draftRevision: draft.revision, projectRevision: await w.revision(), settingsRevision: 0, authorityHash: b64(32, 5), expectedHead: null, policyVersion: 'test', outputFormat: 'url' },
      records: [e, next.publicationRecord],
      next: next.state,
      rows: [{ sequence: 1, editionHash: e.hash }],
      createdAt: now(),
    } as never));
    const published = {
      publicationId: w.publicationId,
      requestId,
      preparationId,
      projectRevision: await w.revision(),
      draft: { id: DRAFT_ID, revision: draft.revision },
      settingsRevision: 0,
      output: { editionId: e.hash, outputFormat: 'url' as const, outputBytes: 'AAAA', outputDigest: b64(32, 8), selectedEditionId: e.hash },
    };
    value(await w.log.commitLog({ publications: [{ publicationId: w.publicationId, expectedHead: null, state: next.state, rows: [{ sequence: 1, editionHash: e.hash }], records: [e, next.publicationRecord] }], identity: identityStep(null), publish: published as never }));
    expect(value(await w.log.loadHeadReceipt(requestId))).not.toBeNull();
    value(await w.log.pruneEditions({ publicationId: w.publicationId, editions: [{ sequence: 1, editionHash: e.hash }] }));
    expect(value(await w.log.loadHeadReceipt(requestId))).toBeNull();
  });

  test('a commit for a publication with no local settings is refused', async () => {
    const w = await withPublication();
    const stranger = await append(b64(32, 66), null, 1);
    expect(failureOf(await w.log.commitLog(stranger.commit))).toBe('STALE_REVISION');
    expect(value(await w.log.loadLog(b64(32, 66)))).toBeNull();
  });
});

describe('head logs in the project directory', () => {
  async function directory() {
    const dir = mkdtempSync(join(tmpdir(), 'manifest-logs-'));
    const projectId = crypto.randomUUID();
    const store = new ProjectDirectory(dir, now, 2);
    value(store.init(projectId, 'Logs'));
    const publication = publicationInput();
    value(await store.project(projectId).savePublication(publication, null));
    return { store, dir, projectId, log: store.project(projectId).log!(), publicationId: publication.publicationId };
  }

  test('an append to a 300-row log adds one row and one edition record and leaves every stored row and record as it was', async () => {
    const { store, log, projectId, publicationId } = await directory();
    const rows = [];
    const records = [];
    for (let n = 1; n <= 300; n += 1) {
      const e = await edition(`Issue ${n}`);
      records.push(e);
      rows.push({ sequence: n, editionHash: e.hash });
    }
    const big = await logState(publicationId, 300, 3, rows[299]!.editionHash);
    value(await log.commitLog({ publications: [{ publicationId, expectedHead: null, state: big.state, rows, records: [...records, big.publicationRecord] }], identity: identityStep(null) }));
    const read = () => JSON.parse(readFileSync(store.file, 'utf8'));
    const before = read();
    const next = await append(publicationId, big.headHash, 301, {}, 1);
    value(await log.commitLog(next.commit));
    const after = read();
    expect(after.logRows[publicationId]).toEqual([...before.logRows[publicationId], next.rows[0]]);
    expect(Object.keys(after.records).filter((h) => !(h in before.records))).toEqual([next.edition.hash]);
    for (const [hash, record] of Object.entries(before.records)) expect(after.records[hash]).toEqual(record);
    expect(Object.keys(after.logs)).toEqual([publicationId]);
    expect(after.project.revision).toBe(before.project.revision + 1);
    expect(after.headReceipts).toBeUndefined();
    expect(value(await log.readRows(publicationId, 300, 301)).map((r) => r.sequence)).toEqual([300, 301]);
    expect(value(await store.project(projectId).loadPublication(publicationId))!.head).toBe(next.edition.hash);
  });

  test('a list an earlier build derived from the rows is never read as deletions made here, and a log with no list has none (MP2-213)', async () => {
    const { store, log, publicationId } = await directory();
    const first = await append(publicationId, null, 1);
    value(await log.commitLog(first.commit));
    value(await log.pruneEditions({ publicationId, editions: [first.rows[0]!], cause: 'signed-deletion' }));
    const state = JSON.parse(readFileSync(store.file, 'utf8'));
    delete state.logs[publicationId].made;
    state.logs[publicationId].deleted = [{ sequence: 1, editionHash: first.edition.hash }];
    writeFileSync(store.file, JSON.stringify(state));
    expect(value(await log.readRows(publicationId, 1, 1))[0]!.content).toBe('deleted');
    expect(value(await log.deletionsMade(publicationId))).toEqual([]);
  });

  test('what a commit wrote is read back by a fresh store on the same directory, and a damaged log reads as unavailable', async () => {
    const { store, dir, projectId, publicationId, log } = await directory();
    const first = await append(publicationId, null, 1);
    value(await log.commitLog(first.commit));
    const reopened = new ProjectDirectory(dir, now, 2).project(projectId).log!();
    expect(value(await reopened.loadLog(publicationId))).toEqual(first.next.state);
    const state = JSON.parse(readFileSync(store.file, 'utf8'));
    state.logRows[publicationId] = [{ sequence: 2, editionHash: first.edition.hash }, { sequence: 1, editionHash: first.edition.hash }];
    writeFileSync(store.file, JSON.stringify(state));
    const damaged = await reopened.loadLog(publicationId);
    expect(damaged.kind === 'storage-error' && damaged.error.code).toBe('STORAGE_UNAVAILABLE');
  });

  test('a file an earlier build wrote (a log of continuation version 1) is reported as unavailable storage and left untouched; nothing migrates from it', async () => {
    const { store, projectId, publicationId } = await directory();
    const log = store.project(projectId).log!();
    const current = await logState(publicationId, 1, 2, b64(32, 12));
    const head = current.state.continuation.head;
    const legacyHead = { ...head, publisherHash: b64(32, 2), authorityHash: b64(32, 5) };
    const legacy = { state: { ...current.state, continuation: { v: 1, head: legacyHead, authorization: null, publication: current.state.continuation.publication, edge: [b64(32, 2)], newest: b64(32, 12) } }, headHash: b64(32, 15) };
    const file = JSON.parse(readFileSync(store.file, 'utf8'));
    writeFileSync(store.file, JSON.stringify({ ...file, logs: { [publicationId]: legacy } }));
    const written = readFileSync(store.file, 'utf8');

    for (const read of [() => log.loadLog(publicationId), () => log.listLogs(), () => log.loadIdentity()]) {
      const damaged = await read();
      expect(damaged.kind === 'storage-error' && damaged.error.code).toBe('STORAGE_UNAVAILABLE');
    }
    const e = await edition('Issue 1');
    const next = await logState(publicationId, 1, 3, e.hash);
    const replace = (expectedHead: string | null): LogCommit => ({ publications: [{ publicationId, expectedHead, state: next.state, rows: [{ sequence: 1, editionHash: e.hash }], records: [e, next.publicationRecord] }], identity: identityStep(null) });
    for (const expectedHead of [null, legacy.headHash]) {
      const refused = await log.commitLog(replace(expectedHead));
      expect(refused.kind).toBe('storage-error');
    }
    expect(readFileSync(store.file, 'utf8')).toBe(written);
  });

  test('releasing a draft asset keeps one a published edition or a head preparation names', async () => {
    const { store, log, projectId, publicationId } = await directory();
    const project = store.project(projectId);
    const asset = await hashedRecord({ v: 1, kind: 'asset', mediaType: 'image/png', alt: 'a river' } as never);
    const document = await hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>hi</p>' } as never);
    const draft = draftInput(publicationId, DRAFT_ID as never);
    const saved = value(await project.saveDraft(draft, null));
    const attached = value(await project.saveDraftAssets({ ...draft, assetHashes: [asset.hash] }, saved.revision, { add: [asset], release: [] }));
    const e = await hashedRecord({ v: 1, kind: 'edition', title: 'Issue 1', documentHash: document.hash, assetHashes: [asset.hash], sourceHash: null } as never);
    const next = await logState(publicationId, 1, 2, e.hash);
    value(await log.commitLog({ publications: [{ publicationId, expectedHead: null, state: next.state, rows: [{ sequence: 1, editionHash: e.hash }], records: [e, document, next.publicationRecord] }], identity: identityStep(null) }));
    const detached = value(await project.saveDraftAssets({ ...draft, assetHashes: [] }, attached.revision, { add: [], release: [asset.hash] }));
    expect(detached.reclaimedBytes).toBe(0);
    expect(value(await store.getRecord(asset.hash))).toEqual(asset);
  });

    test('removes it and the asset only it names, and keeps one a published edition names', async () => {
      const { store, log, projectId, publicationId } = await directory();
      const project = store.project(projectId);
      const asset = await hashedRecord({ v: 1, kind: 'asset', mediaType: 'image/png', alt: 'a river' } as never);
      const document = await hashedRecord({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>hi</p>' } as never);
      const draft = draftInput(publicationId, DRAFT_ID as never);
      const saved = value(await project.saveDraft(draft, null));
      const attached = value(await project.saveDraftAssets({ ...draft, assetHashes: [asset.hash] }, saved.revision, { add: [asset], release: [] }));
      expect((await project.deleteDraft(DRAFT_ID, attached.revision + 1)).kind).toBe('conflict');

      const e = await hashedRecord({ v: 1, kind: 'edition', title: 'Issue 1', documentHash: document.hash, assetHashes: [asset.hash], sourceHash: null } as never);
      const next = await logState(publicationId, 1, 2, e.hash);
      value(await log.commitLog({ publications: [{ publicationId, expectedHead: null, state: next.state, rows: [{ sequence: 1, editionHash: e.hash }], records: [e, document, next.publicationRecord] }], identity: identityStep(null) }));
      expect(value(await project.deleteDraft(DRAFT_ID, attached.revision)).reclaimedBytes).toBe(0);
      expect(value(await project.loadDraft(DRAFT_ID))).toBeNull();
      expect(value(await store.getRecord(asset.hash))).toEqual(asset);
      expect((await project.deleteDraft(DRAFT_ID, attached.revision)).kind).toBe('conflict');
    });

    test('deletes an asset nothing else names', async () => {
      const { store, projectId, publicationId } = await directory();
      const project = store.project(projectId);
      const asset = await hashedRecord({ v: 1, kind: 'asset', mediaType: 'image/png', alt: 'a river' } as never);
      const draft = draftInput(publicationId, DRAFT_ID as never);
      const saved = value(await project.saveDraft(draft, null));
      const attached = value(await project.saveDraftAssets({ ...draft, assetHashes: [asset.hash] }, saved.revision, { add: [asset], release: [] }));
      expect(value(await project.deleteDraft(DRAFT_ID, attached.revision)).reclaimedBytes).toBeGreaterThan(0);
      expect(value(await store.getRecord(asset.hash))).toBeNull();
    });
});

// ---- The directory opened for the older format: no log data is written, and a migrated file is refused ----

describe('the project directory opened for the older format', () => {
  const V2_KEYS = ['logs', 'logRows', 'headPreparations', 'headReceipts', 'identity'];
  const open = () => {
    const dir = mkdtempSync(join(tmpdir(), 'manifest-conformance-'));
    const projectId = crypto.randomUUID();
    value(new ProjectDirectory(dir, now, 1).init(projectId, 'Review'));
    return { dir, projectId };
  };

  test('it has no log port, so a write cannot make a log key, and it says nothing is moved', async () => {
    const { dir, projectId } = open();
    const store = new ProjectDirectory(dir, now, 1);
    expect(store.project(projectId).log).toBeUndefined();
    expect(store.movedToVersion2()).toBe(false);
    const publication = publicationInput();
    value(await store.project(projectId).savePublication(publication, null));
    value(await store.project(projectId).saveDraft(draftInput(publication.publicationId, DRAFT_ID as never), null));
    const file = JSON.parse(readFileSync(store.file, 'utf8'));
    for (const key of V2_KEYS) expect(file).not.toHaveProperty(key);
  });

  test('a current-format directory exposes the log port, and what it commits is refused by the older format, not reported damaged', async () => {
    const { dir, projectId } = open();
    const v2 = new ProjectDirectory(dir, now, 2);
    const publication = publicationInput();
    value(await v2.project(projectId).savePublication(publication, null));
    expect(v2.project(projectId).log).toBeDefined();
    const first = await append(publication.publicationId, null, 1);
    value(await v2.project(projectId).log!().commitLog(first.commit));

    const v1 = new ProjectDirectory(dir, now, 1);
    expect(v1.movedToVersion2()).toBe(true);
    const before = readFileSync(v1.file, 'utf8');
    const read = await v1.listProjects();
    expect(read.kind === 'storage-error' && read.error).toEqual({ code: 'STORAGE_UNAVAILABLE', reason: 'moved-to-version-2' });
    const write = await v1.project(projectId).saveDraft(draftInput(publication.publicationId, DRAFT_ID as never), null);
    expect(write.kind === 'storage-error' && write.error.reason).toBe('moved-to-version-2');
    expect(readFileSync(v1.file, 'utf8')).toBe(before);
    expect((await v2.listProjects()).kind).toBe('ok');
  });

  test('empty log collections hold nothing the older format cannot read', async () => {
    const { dir, projectId } = open();
    const store = new ProjectDirectory(dir, now, 1);
    const file = JSON.parse(readFileSync(store.file, 'utf8'));
    writeFileSync(store.file, JSON.stringify({ ...file, logs: {}, logRows: {}, headPreparations: {}, headReceipts: {} }));
    expect(store.movedToVersion2()).toBe(false);
    expect((await store.listProjects()).kind).toBe('ok');
    expect(projectId).toBeTruthy();
  });
});
