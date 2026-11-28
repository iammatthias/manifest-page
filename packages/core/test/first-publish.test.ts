// SYNTHETIC signer: see software-authenticator.ts. A fresh AuthorService over the same store
// stands in for a reloaded Studio page: it keeps nothing the previous one held in memory.
//
// The first publish as the Studio screens make it, from a project with no publisher and a draft
// with no publication: found the publisher (StudioStore.commitFoundedPublisher), publication.create,
// draft.write with publicationId, edition.prepare, edition.publish. Each step is cancelled or cut
// off by a reload, then retried, and the end state must be one publisher, one publication and one
// edition.
import { describe, expect, test } from 'bun:test';
import { openStudio, type FoundedPublisher, type LocalId, type StudioStore } from '@manifest/adapters-browser';
import { encodeBase64Url, foundPublisher } from '@manifest/protocol';
import { IDBFactory } from 'fake-indexeddb';
import { AuthorService, type DataOf, type OperationName, type ParamsOf } from '../src';
import { compileInProcess } from '../src/in-process';
import { conform, defaultSelection, inspect, PRODUCTION_READER, verified } from './harness';
import { PROFILE, softwareAuthenticator } from './software-authenticator';

async function freshBrowser() {
  let tick = Date.parse('2026-11-21T10:00:00.000Z');
  const now = () => new Date((tick += 1000)).toISOString();
  const opened = await openStudio({ factory: new IDBFactory(), channel: null, now });
  if (opened.kind !== 'ok') throw new Error('store did not open');
  const store: StudioStore = opened.value;
  const authenticator = await softwareAuthenticator();
  const prompts = { publish: 0, cancelNext: false };

  /** A reloaded page: a new service over the same store and passkey. */
  const boot = () =>
    new AuthorService({
      format: 1,
      store,
      signer: async (input) => {
        prompts.publish++;
        if (prompts.cancelNext) {
          prompts.cancelNext = false;
          throw new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError');
        }
        return authenticator.prove(input);
      },
      profile: PROFILE,
      compile: compileInProcess,
      readerOrigin: PRODUCTION_READER,
      now,
      random: (length) => crypto.getRandomValues(new Uint8Array(length)),
    });

  /** The two enrollment prompts, as apps/web/src/studio/passkey.ts makes them. */
  async function enroll(): Promise<FoundedPublisher> {
    const { publisher, authority, authorityHash } = await foundPublisher(authenticator.publicKey, authenticator.credentialId, now());
    const nonce = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const approval = await authenticator.prove({ purpose: 'authority', commitmentHash: authorityHash, keyId: publisher.foundingKey.keyId, nonce });
    const userHandle = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    return { publisher, certificate: { body: authority, approvals: [approval] }, userHandle, displayLabel: '', credential: { label: '', transports: [] } };
  }

  return { store, boot, enroll, prompts };
}

type Service = AuthorService;

async function call<Op extends OperationName>(service: Service, operation: Op, params: ParamsOf<Op>, requestId: string = crypto.randomUUID()) {
  const request = { apiVersion: 1 as const, operation, requestId, params };
  const response = await service.call(request);
  conform(operation, request, response);
  return response;
}

async function data<Op extends OperationName>(service: Service, operation: Op, params: ParamsOf<Op>, requestId?: string): Promise<DataOf[Op]> {
  const response = await call(service, operation, params, requestId);
  if (!response.ok) throw new Error(`${operation} failed: ${JSON.stringify(response.error)}`);
  return response.data;
}

async function error<Op extends OperationName>(service: Service, operation: Op, params: ParamsOf<Op>, requestId?: string) {
  const response = await call(service, operation, params, requestId);
  if (response.ok) throw new Error(`${operation} unexpectedly succeeded`);
  return response.error;
}

const revisionOf = async (service: Service, projectId: string) => (await data(service, 'publisher.read', { projectId })).projectRevision;

const prepareParams = (projectId: string, draft: { id: string; revision: number }) => ({
  projectId,
  draftId: draft.id,
  expectedRevision: draft.revision,
  selection: defaultSelection(),
  includeSource: false,
  outputFormat: 'url' as const,
});

describe('first publish from a draft with no publication', () => {
  test('first visit: a project with no publisher and a draft with no publication, and what needs a publisher refuses', async () => {
    const browser = await freshBrowser();
    const project = await browser.store.createProject('');
    if (project.kind !== 'ok') throw new Error('project not created');
    const projectId = project.value.id;
    const studio = browser.boot();

    expect(await data(studio, 'publisher.read', { projectId })).toEqual({ publisher: null, selectedAuthorityChain: [], projectRevision: 0 });
    const { draft } = await data(studio, 'draft.create', { projectId, publicationId: null, expectedRevision: 0, title: '', markdown: '' });
    expect(draft).toMatchObject({ publicationId: null, revision: 0 });
    const saved = await data(studio, 'draft.write', { projectId, draftId: draft.id, expectedRevision: 0, title: 'Issue one', markdown: '# Issue one\n\nWritten first.' });
    expect(saved.draft).toMatchObject({ publicationId: null, revision: 1 });
    expect((await data(studio, 'draft.list', { projectId, publicationId: null, cursor: null, limit: 50 })).items).toEqual([
      expect.objectContaining({ id: draft.id, publicationId: null }),
    ]);

    // The draft check comes first, so a writer with neither is told to choose a publication.
    expect(await error(studio, 'edition.prepare', prepareParams(projectId, saved.draft))).toMatchObject({
      code: 'INVALID_ARGUMENT',
      fieldPath: '/params/draftId',
      diagnosticCode: 'draft-has-no-publication',
      resolution: 'choose-publication',
    });
    const publisherId = (await browser.enroll()).publisher.publisherId;
    const create = { projectId, expectedRevision: saved.projectRevision, publisherId, title: 'Field Notes', description: '', branding: null };
    // publication.create is the one operation that reaches the publisher check here: preparing
    // needs a bound draft, and preparation.read and edition.publish need a preparation.
    expect(await error(studio, 'publication.create', create)).toMatchObject({ code: 'PASSKEY_UNAVAILABLE', diagnosticCode: 'no-publisher' });
    expect(browser.prompts.publish).toBe(0);
  });

  test('every step survives a cancel or a reload and a retry, and the result is one publication with one edition', async () => {
    const browser = await freshBrowser();
    const project = await browser.store.createProject('');
    if (project.kind !== 'ok') throw new Error('project not created');
    const projectId = project.value.id;
    let studio = browser.boot();
    let { draft } = await data(studio, 'draft.create', { projectId, publicationId: null, expectedRevision: 0, title: 'Issue one', markdown: '# Issue one\n\nWe walked.' });
    /** An autosave that lands while a step is in progress. */
    const autosave = async (markdown: string) => {
      draft = (await data(studio, 'draft.write', { projectId, draftId: draft.id, expectedRevision: draft.revision, title: draft.title, markdown })).draft;
    };

    // 1. The publisher. A cancelled enrollment prompt returns before anything is committed.
    const cancelled = browser.enroll().then(() => {
      throw new DOMException('cancelled', 'NotAllowedError');
    });
    await expect(cancelled).rejects.toThrow('cancelled');
    expect((await data(studio, 'publisher.read', { projectId })).publisher).toBeNull();

    // An autosave between reading the revision and committing makes the commit stale; nothing is
    // written, and committing the same enrollment again at the new revision works.
    const founded = await browser.enroll();
    const seen = await revisionOf(studio, projectId);
    await autosave('# Issue one\n\nWe walked to the river.');
    const stale = await browser.store.commitFoundedPublisher(founded, { project: 'existing', projectId, expectedRevision: seen });
    expect(stale).toMatchObject({ kind: 'conflict', conflict: { code: 'STALE_REVISION', reason: 'stale-revision' } });
    expect((await data(studio, 'publisher.read', { projectId })).publisher).toBeNull();
    const committed = await browser.store.commitFoundedPublisher(founded, { project: 'existing', projectId, expectedRevision: await revisionOf(studio, projectId) });
    expect(committed).toMatchObject({ kind: 'ok', value: { created: true } });

    // A reload before the screen saw the result: publisher.read shows the publisher, and committing
    // the same enrollment again writes nothing.
    studio = browser.boot();
    const { publisher } = await data(studio, 'publisher.read', { projectId });
    expect(publisher?.publisherId).toBe(founded.publisher.publisherId);
    const again = await browser.store.commitFoundedPublisher(founded, { project: 'existing', projectId, expectedRevision: await revisionOf(studio, projectId) });
    expect(again).toMatchObject({ kind: 'ok', value: { created: false } });
    const publisherId = publisher!.publisherId;

    // 2. The publication. A stale revision writes nothing; the retry creates exactly one.
    const create = { projectId, publisherId, title: 'Field Notes', description: 'Walks.', branding: null };
    const before = await revisionOf(studio, projectId);
    await autosave('# Issue one\n\nWe walked to the river and back.');
    expect(await error(studio, 'publication.create', { ...create, expectedRevision: before })).toMatchObject({ code: 'STALE_REVISION' });
    expect((await data(studio, 'publication.list', { projectId, cursor: null, limit: 50 })).items).toEqual([]);
    const { publication } = await data(studio, 'publication.create', { ...create, expectedRevision: await revisionOf(studio, projectId) });

    // A reload before the draft was bound: the publication is stored and listed, and the screen
    // resumes with it instead of creating another one.
    studio = browser.boot();
    const listed = (await data(studio, 'publication.list', { projectId, cursor: null, limit: 50 })).items;
    expect(listed.map((p) => p.publicationId)).toEqual([publication.publicationId]);
    draft = (await data(studio, 'draft.read', { projectId, draftId: draft.id })).draft;
    expect(draft.publicationId).toBeNull();

    // 3. Binding. A stale revision leaves the draft unbound; the retry binds it.
    const bind = { projectId, draftId: draft.id, title: draft.title, markdown: draft.markdown, publicationId: publication.publicationId };
    expect(await error(studio, 'draft.write', { ...bind, expectedRevision: draft.revision + 1 })).toMatchObject({ code: 'STALE_REVISION' });
    expect((await data(studio, 'draft.read', { projectId, draftId: draft.id })).draft.publicationId).toBeNull();
    await data(studio, 'draft.write', { ...bind, expectedRevision: draft.revision });
    studio = browser.boot();
    draft = (await data(studio, 'draft.read', { projectId, draftId: draft.id })).draft;
    expect(draft.publicationId).toBe(publication.publicationId);

    // 4. Preparing. A preparation left behind by a reload blocks nothing; preparing again works.
    const abandoned = await data(studio, 'edition.prepare', prepareParams(projectId, draft));
    if (abandoned.state === 'blocked') throw new Error('blocked');
    studio = browser.boot();
    const prepared = await data(studio, 'edition.prepare', prepareParams(projectId, draft));
    if (prepared.state === 'blocked') throw new Error('blocked');

    // 5. Publishing. A cancelled passkey prompt publishes nothing and keeps the preparation.
    browser.prompts.cancelNext = true;
    expect(await error(studio, 'edition.publish', { projectId, preparationId: prepared.preparationId })).toMatchObject({ code: 'PASSKEY_CANCELLED' });
    expect((await data(studio, 'publication.list', { projectId, cursor: null, limit: 50 })).items[0]?.head).toBeNull();
    expect((await data(studio, 'preparation.read', { projectId, preparationId: prepared.preparationId })).state).toBe('ready');
    const published = await data(studio, 'edition.publish', { projectId, preparationId: prepared.preparationId });
    expect(browser.prompts.publish).toBe(2);

    // A reload before the screen saw the result: the same preparation under a new requestId returns
    // the stored receipt without another prompt, and preparing the unchanged draft warns that it
    // repeats the edition just published.
    studio = browser.boot();
    const replayed = await data(studio, 'edition.publish', { projectId, preparationId: prepared.preparationId });
    expect(replayed).toEqual(published);
    expect(browser.prompts.publish).toBe(2);
    const repeat = await data(studio, 'edition.prepare', prepareParams(projectId, draft));
    expect(repeat).toMatchObject({
      state: 'ready',
      diagnostics: [{ code: 'repeats-latest-edition', severity: 'warning', message: 'This is the same as No. 1. Publishing it adds an identical issue.' }],
    });

    const publications = (await data(studio, 'publication.list', { projectId, cursor: null, limit: 50 })).items;
    expect(publications).toEqual([expect.objectContaining({ publicationId: publication.publicationId, head: published.editionId })]);
    const inspection = verified(await inspect({ form: 'url', url: published.url! }));
    expect(inspection.verified.selectedEdition).toBe(published.editionId);
    expect(inspection.verified.publisherId).toBe(publisherId);
  });

  test('publishing to another publication: move the draft, prepare, publish', async () => {
    const browser = await freshBrowser();
    const founded = await browser.enroll();
    const committed = await browser.store.commitFoundedPublisher(founded, { project: 'new', label: '' });
    if (committed.kind !== 'ok') throw new Error('not founded');
    const projectId = committed.value.projectId;
    const studio = browser.boot();
    const publisherId = founded.publisher.publisherId;
    const create = async (title: string) =>
      (await data(studio, 'publication.create', { projectId, expectedRevision: await revisionOf(studio, projectId), publisherId, title, description: '', branding: null })).publication;
    const first = await create('Field Notes');
    const second = await create('Night Walks');
    let { draft } = await data(studio, 'draft.create', { projectId, publicationId: first.publicationId, expectedRevision: await revisionOf(studio, projectId), title: 'Owls', markdown: '# Owls\n\nTwo.' });

    // A move after preparing makes that preparation stale, before any prompt.
    const early = await data(studio, 'edition.prepare', prepareParams(projectId, draft));
    if (early.state === 'blocked') throw new Error('blocked');
    const move = { projectId, draftId: draft.id, title: draft.title, markdown: draft.markdown, publicationId: second.publicationId };
    draft = (await data(studio, 'draft.write', { ...move, expectedRevision: draft.revision })).draft;
    expect(draft.publicationId).toBe(second.publicationId);
    expect(await error(studio, 'edition.publish', { projectId, preparationId: early.preparationId })).toMatchObject({ code: 'STALE_PREPARATION' });
    expect(browser.prompts.publish).toBe(0);

    const prepared = await data(studio, 'edition.prepare', prepareParams(projectId, draft));
    if (prepared.state === 'blocked') throw new Error('blocked');
    const published = await data(studio, 'edition.publish', { projectId, preparationId: prepared.preparationId });
    const heads = Object.fromEntries((await data(studio, 'publication.list', { projectId, cursor: null, limit: 50 })).items.map((p) => [p.title, p.head]));
    expect(heads).toEqual({ 'Field Notes': null, 'Night Walks': published.editionId });

    expect(await error(studio, 'draft.write', { ...move, expectedRevision: draft.revision, publicationId: 'A'.repeat(43) })).toMatchObject({
      code: 'INVALID_ARGUMENT',
      fieldPath: '/params/publicationId',
      diagnosticCode: 'publication-not-found',
    });
  });

  test('publishing compiles with the draft assets, as Preview does', async () => {
    const browser = await freshBrowser();
    const founded = await browser.enroll();
    const committed = await browser.store.commitFoundedPublisher(founded, { project: 'new', label: '' });
    if (committed.kind !== 'ok') throw new Error('not founded');
    const projectId = committed.value.projectId;
    const compiled: (readonly string[])[] = [];
    const studio = new AuthorService({
      format: 1,
      store: browser.store,
      signer: () => Promise.reject(new Error('no prompt expected')),
      profile: PROFILE,
      compile: (markdown, assets, signal) => {
        compiled.push(assets);
        return compileInProcess(markdown, [], signal);
      },
      readerOrigin: PRODUCTION_READER,
      now: () => '2026-11-21T10:00:00.000Z',
      random: (length) => crypto.getRandomValues(new Uint8Array(length)),
    });
    const { publication } = await data(studio, 'publication.create', {
      projectId,
      expectedRevision: await revisionOf(studio, projectId),
      publisherId: founded.publisher.publisherId,
      title: 'Field Notes',
      description: '',
      branding: null,
    });
    // No operation attaches assets yet, so the draft's list is written through the store.
    const asset = 'Q'.repeat(43);
    const id = crypto.randomUUID() as LocalId;
    const saved = await browser.store.project(projectId).saveDraft({ id, publicationId: publication.publicationId, title: 'Owls', markdown: '# Owls', assetHashes: [asset] }, null);
    if (saved.kind !== 'ok') throw new Error('draft not saved');
    await data(studio, 'edition.prepare', prepareParams(projectId, { id, revision: saved.value.revision }));
    expect(compiled).toEqual([[asset]]);
  });
});
