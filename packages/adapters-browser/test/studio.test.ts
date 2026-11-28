import { recordHash } from '@manifest/protocol';
import { describe, expect, test } from 'bun:test';
import { IDBObjectStore } from 'fake-indexeddb';
import { b64, draftInput, environment, failure, founded, publicationInput, seeded, value } from './fixtures';

describe('founded publisher', () => {
  test('survives closing and reopening the database', async () => {
    const env = environment();
    const studio = await env.studio();
    const input = await founded();
    const result = value(await studio.commitFoundedPublisher(input, { project: 'new', label: 'Press' }));
    expect(result.created).toBe(true);
    studio.close();

    const reopened = await env.studio();
    const loaded = value(await reopened.project(result.projectId).load());
    expect(loaded?.metadata.revision).toBe(1);
    expect(loaded?.publisher).toEqual({
      publisherId: input.publisher.publisherId,
      publisherHash: await recordHash(input.publisher),
      displayLabel: 'Night Shift Press',
      userHandle: input.userHandle,
      selectedAuthorityHash: await recordHash(input.certificate.body),
      credentials: [{ keyId: input.publisher.foundingKey.keyId, label: 'This Mac', transports: ['internal'] }],
    });
    expect(value(await reopened.getRecord(await recordHash(input.publisher)))?.record).toEqual(input.publisher);
    expect(value(await reopened.getAuthority(await recordHash(input.certificate.body)))?.certificate).toEqual(input.certificate);
  });

  test('a second commit of the same publisher leaves one publisher and writes nothing', async () => {
    const env = environment();
    const studio = await env.studio();
    const input = await founded();
    const first = value(await studio.commitFoundedPublisher(input, { project: 'new', label: 'Press' }));
    const again = value(await studio.commitFoundedPublisher(input, { project: 'new', label: 'Press' }));
    expect(again).toMatchObject({ projectId: first.projectId, projectRevision: 1, created: false });
    const projects = value(await studio.listProjects());
    expect(projects.map((p) => p.id)).toEqual([first.projectId]);
    expect(env.announced).toHaveLength(1);
  });

  test('founds into an existing empty project under its revision guard', async () => {
    const env = environment();
    const studio = await env.studio();
    const empty = value(await studio.createProject('Empty'));
    const input = await founded();
    const stale = failure(await studio.commitFoundedPublisher(input, { project: 'existing', projectId: empty.id, expectedRevision: 3 }), 'conflict');
    expect(stale.conflict).toMatchObject({ reason: 'stale-revision', expected: 3, actual: 0 });
    const result = value(await studio.commitFoundedPublisher(input, { project: 'existing', projectId: empty.id, expectedRevision: 0 }));
    expect(result).toMatchObject({ projectId: empty.id, projectRevision: 1, created: true });

    const other = await founded();
    const occupied = failure(await studio.commitFoundedPublisher(other, { project: 'existing', projectId: empty.id, expectedRevision: 1 }), 'conflict');
    expect(occupied.conflict).toMatchObject({ reason: 'occupied', publisherId: input.publisher.publisherId });
  });

  test('rejects a certificate for another publisher', async () => {
    const env = environment();
    const studio = await env.studio();
    const input = await founded();
    const other = await founded();
    const mixed = { ...input, certificate: other.certificate };
    failure(await studio.commitFoundedPublisher(mixed, { project: 'new', label: 'Press' }), 'invalid');
    expect(value(await studio.listProjects())).toEqual([]);
  });
});

describe('drafts', () => {
  test('save and load with revisions; each save advances the project revision', async () => {
    const { project, publicationId, store, studio } = await seeded();
    const draft = draftInput(publicationId);
    expect(value(await project.saveDraft(draft, null))).toEqual({ revision: 0, projectRevision: 3 });
    expect(value(await project.saveDraft({ ...draft, markdown: '# Hello again' }, 0))).toEqual({ revision: 1, projectRevision: 4 });
    store.close();
    const reopened = await studio();
    const loaded = value(await reopened.project(project.projectId).loadDraft(draft.id));
    expect(loaded).toMatchObject({ ...draft, markdown: '# Hello again', revision: 1 });
  });

  test('a draft saves with no publication in a project with no publisher, and binds later', async () => {
    const env = environment();
    const studio = await env.studio();
    const empty = value(await studio.createProject(''));
    const project = studio.project(empty.id);
    const draft = draftInput(null);
    expect(value(await project.saveDraft(draft, null))).toEqual({ revision: 0, projectRevision: 1 });
    expect(value(await project.loadDraft(draft.id))).toMatchObject({ publicationId: null, revision: 0 });

    const missing = failure(await project.saveDraft({ ...draft, publicationId: b64(32, 3) }, 0), 'conflict');
    expect(missing.conflict).toMatchObject({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'publication' } });
    value(await studio.commitFoundedPublisher(await founded(), { project: 'existing', projectId: empty.id, expectedRevision: 1 }));
    value(await project.savePublication(publicationInput(), null));
    expect(value(await project.saveDraft({ ...draft, publicationId: publicationInput().publicationId }, 0))).toEqual({ revision: 1, projectRevision: 4 });
    expect(value(await project.loadDraft(draft.id))).toMatchObject({ publicationId: publicationInput().publicationId, revision: 1 });
  });

  test('a stale revision returns a conflict and leaves stored data unchanged', async () => {
    const { project, publicationId, announced } = await seeded();
    const draft = draftInput(publicationId);
    value(await project.saveDraft(draft, null));
    value(await project.saveDraft({ ...draft, markdown: 'second' }, 0));
    const before = { draft: value(await project.loadDraft(draft.id)), project: value(await project.load()) };
    const count = announced.length;

    const result = failure(await project.saveDraft({ ...draft, markdown: 'stale tab' }, 0), 'conflict');
    expect(result.conflict).toEqual({
      code: 'STALE_REVISION',
      reason: 'stale-revision',
      target: { object: 'draft', projectId: project.projectId, draftId: draft.id },
      expected: 0,
      actual: 1,
    });
    expect(value(await project.loadDraft(draft.id))).toEqual(before.draft);
    expect(value(await project.load())).toEqual(before.project);
    expect(announced).toHaveLength(count);
  });

  test('creating a draft that already exists is a conflict', async () => {
    const { project, publicationId } = await seeded();
    const draft = draftInput(publicationId);
    value(await project.saveDraft(draft, null));
    expect(failure(await project.saveDraft(draft, null), 'conflict').conflict).toMatchObject({ expected: null, actual: 0 });
  });

  test('a draft for an unknown publication is refused', async () => {
    const { project } = await seeded();
    const result = failure(await project.saveDraft(draftInput(publicationInput('B'.repeat(43)).publicationId), null), 'conflict');
    expect(result.conflict).toMatchObject({ reason: 'missing', target: { object: 'publication' } });
    expect(value(await project.listDrafts())).toEqual([]);
  });

  test('two interleaved writers on the same draft: exactly one wins', async () => {
    const env = await seeded();
    const draft = draftInput(env.publicationId);
    value(await env.project.saveDraft(draft, null));
    // A second tab: its own connection to the same database.
    const otherTab = (await env.studio()).project(env.project.projectId);

    const [a, b] = await Promise.all([
      env.project.saveDraft({ ...draft, markdown: 'tab A' }, 0),
      otherTab.saveDraft({ ...draft, markdown: 'tab B' }, 0),
    ]);
    const kinds = [a.kind, b.kind].sort();
    expect(kinds).toEqual(['conflict', 'ok']);
    const winner = a.kind === 'ok' ? 'tab A' : 'tab B';
    expect(value(await otherTab.loadDraft(draft.id))).toMatchObject({ markdown: winner, revision: 1 });
  });
});

describe('atomicity', () => {
  test('a transaction that fails partway leaves every store as it was', async () => {
    const env = environment();
    const studio = await env.studio();
    const input = await founded();
    const put = IDBObjectStore.prototype.put;
    let calls = 0;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      calls += 1;
      // records and authorities are queued; fail on the publisher write.
      if (calls === 3) throw new DOMException('injected', 'UnknownError');
      return put.apply(this, args);
    };
    try {
      const result = failure(await studio.commitFoundedPublisher(input, { project: 'new', label: 'Press' }), 'storage-error');
      expect(result.error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', reason: 'unavailable' });
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    expect(calls).toBe(3);
    expect(value(await studio.listProjects())).toEqual([]);
    expect(value(await studio.getRecord(await recordHash(input.publisher)))).toBeNull();
    expect(value(await studio.getAuthority(await recordHash(input.certificate.body)))).toBeNull();
    expect(env.announced).toEqual([]);

    // The same commit succeeds afterwards: nothing partial blocks it.
    expect(value(await studio.commitFoundedPublisher(input, { project: 'new', label: 'Press' })).created).toBe(true);
  });

  test('QuotaExceededError on a write returns STORAGE_QUOTA and saves nothing', async () => {
    const { project, publicationId, announced } = await seeded();
    const draft = draftInput(publicationId);
    const before = value(await project.load());
    const count = announced.length;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'drafts') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    };
    try {
      const result = failure(await project.saveDraft(draft, null), 'storage-error');
      expect(result.error).toEqual({ code: 'STORAGE_QUOTA', reason: 'quota-exceeded', detail: 'QuotaExceededError' });
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    expect(value(await project.load())).toEqual(before);
    expect(value(await project.loadDraft(draft.id))).toBeNull();
    expect(announced).toHaveLength(count);
  });

  test('a quota abort at commit time (transaction error) returns STORAGE_QUOTA', async () => {
    const { project, publicationId, announced } = await seeded();
    const before = value(await project.load());
    const count = announced.length;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = put.apply(this, args);
      // How a browser reports capacity: the transaction aborts with QuotaExceededError.
      if (this.name === 'drafts') (this.transaction as unknown as { _abort(name: string): void })._abort('QuotaExceededError');
      return request;
    };
    try {
      const result = failure(await project.saveDraft(draftInput(publicationId), null), 'storage-error');
      expect(result.error).toMatchObject({ code: 'STORAGE_QUOTA', reason: 'quota-exceeded' });
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    expect(value(await project.load())).toEqual(before);
    expect(announced).toHaveLength(count);
  });
});

describe('change announcements', () => {
  test('fire once per successful commit and never for a failed one', async () => {
    const { project, publicationId, announced } = await seeded();
    expect(announced.map((m) => m.changes.map((c) => c.target.object))).toEqual([['publisher', 'project'], ['publication']]);
    const draft = draftInput(publicationId);
    value(await project.saveDraft(draft, null));
    failure(await project.saveDraft(draft, null), 'conflict');
    value(await project.saveDraft({ ...draft, markdown: 'two' }, 0));
    expect(announced.slice(2)).toEqual([
      { database: 'studio', projectId: project.projectId, projectRevision: 3, changes: [{ target: { object: 'draft', projectId: project.projectId, draftId: draft.id }, revision: 0 }] },
      { database: 'studio', projectId: project.projectId, projectRevision: 4, changes: [{ target: { object: 'draft', projectId: project.projectId, draftId: draft.id }, revision: 1 }] },
    ]);
  });

  test('another tab hears a commit over a real BroadcastChannel', async () => {
    const { factory } = environment();
    const { openStudio } = await import('../src');
    const studio = value(await openStudio({ factory }));
    const listener = new BroadcastChannel('manifest-studio-changes');
    const heard = new Promise<unknown>((resolve) => (listener.onmessage = (event) => resolve(event.data)));
    const created = value(await studio.createProject('Press'));
    expect(await heard).toMatchObject({ database: 'studio', projectId: created.id, projectRevision: 0 });
    listener.close();
    studio.close();
  });
});
