// SYNTHETIC passkeys: see software-credentials.ts.
//
// Worlds for the custody tests: a Studio with software passkeys on simulated devices, and more
// browsers that share those devices but have their own empty IndexedDB, as a writer's second
// browser would. Every call is checked against api.schema.json.
import { openStudio, type StudioStore } from '@manifest/adapters-browser';
import { keyIdOf } from '@manifest/protocol';
import { IDBFactory } from 'fake-indexeddb';
import { AuthorService, type ApiError, type AuthorServiceDeps, type DataOf, type OperationName, type ParamsOf } from '../src';
import type { CredentialPort } from '../src/credentials';
import { keyHistory } from '../src/key-history';
import { conform, defaultSelection, world, type World } from './harness';
import { softwareCredentials, type SoftwareCredentials } from './software-credentials';

/** A world whose passkeys live on simulated devices, so keys can be added, lost and retired. */
export async function custodyWorld(credentials: SoftwareCredentials = softwareCredentials(), port: CredentialPort = credentials.port) {
  const w = await world({ host: { credentials: port } });
  await credentials.adopt(w.authenticator);
  w.signer.respond = credentials.signer;
  return { w, credentials, foundingKeyId: await keyIdOf(w.authenticator.publicKey) };
}

/** Another browser profile: a fresh, empty store, the same devices and clock. */
export async function browser(w: World, host: Partial<AuthorServiceDeps> = {}) {
  const opened = await openStudio({ factory: new IDBFactory(), channel: null, now: w.deps.now });
  if (opened.kind !== 'ok') throw new Error('store did not open');
  return over(opened.value, { ...w.deps, ...host });
}

/** The call helpers over a service on `store`. Every call is checked against api.schema.json. */
export function over(store: StudioStore, deps: Omit<AuthorServiceDeps, 'store'>) {
  const service = new AuthorService({ ...deps, store });
  async function call<Op extends OperationName>(operation: Op, params: ParamsOf<Op>, requestId: string = crypto.randomUUID()) {
    const request = { apiVersion: 1 as const, operation, requestId, params };
    const response = await service.call(request);
    conform(operation, request, response);
    return response;
  }
  async function data<Op extends OperationName>(operation: Op, params: ParamsOf<Op>): Promise<DataOf[Op]> {
    const response = await call(operation, params);
    if (!response.ok) throw new Error(`${operation} failed: ${JSON.stringify(response.error)}`);
    return response.data;
  }
  async function error<Op extends OperationName>(operation: Op, params: ParamsOf<Op>): Promise<ApiError> {
    const response = await call(operation, params);
    if (response.ok) throw new Error(`${operation} unexpectedly succeeded`);
    return response.error;
  }
  return { store, service, call, data, error };
}

export type Browser = ReturnType<typeof over>;
/** Anything with the call helpers: a world or a browser. */
export type Caller = Pick<Browser, 'data' | 'error' | 'call' | 'service' | 'store'>;

export const revisionOf = async (b: Caller, projectId: string) => (await b.data('project.open', { projectId })).revision;

export async function backup(b: Caller, projectId: string) {
  return b.data('project.export', { projectId, expectedRevision: await revisionOf(b, projectId) });
}

/** Preview, then apply, as a new project. */
export async function restoreNew(b: Caller, bytes: string) {
  const preview = await b.data('project.import', { bytes, mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
  if (preview.mode !== 'preview') throw new Error('expected a preview');
  const applied = await b.data('project.import', { bytes, mode: 'apply', destinationProjectId: null, expectedRevision: 0, previewDigest: preview.summary.previewDigest, strategy: 'new' });
  if (applied.mode !== 'apply' || !applied.projectId) throw new Error('expected an applied import');
  return { preview: preview.summary, applied };
}

export async function previewMerge(b: Caller, bytes: string, projectId: string) {
  const preview = await b.data('project.import', { bytes, mode: 'preview', destinationProjectId: projectId, expectedRevision: await revisionOf(b, projectId), previewDigest: null, strategy: 'merge' });
  if (preview.mode !== 'preview') throw new Error('expected a preview');
  return preview.summary;
}

export const applyMerge = async (b: Caller, bytes: string, projectId: string, previewDigest: string) =>
  b.call('project.import', { bytes, mode: 'apply', destinationProjectId: projectId, expectedRevision: await revisionOf(b, projectId), previewDigest, strategy: 'merge' });

/** Everything a writer would compare after a restore, without local ids that may differ. */
export async function contents(b: Caller, projectId: string) {
  const drafts = await b.data('draft.list', { projectId, publicationId: null, cursor: null, limit: 50 });
  const texts = await Promise.all(drafts.items.map(async (d) => (await b.data('draft.read', { projectId, draftId: d.id })).draft));
  const publications = await b.data('publication.list', { projectId, cursor: null, limit: 50 });
  const { publisher, selectedAuthorityChain } = await b.data('publisher.read', { projectId });
  const opened = await b.data('project.open', { projectId });
  return {
    drafts: texts.map(({ id, publicationId, title, markdown, revision }) => ({ id, publicationId, title, markdown, revision })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    publications: publications.items,
    publisher,
    chain: selectedAuthorityChain,
    keys: keyHistory(publisher, selectedAuthorityChain).map(({ keyId, active, usedLast }) => ({ keyId, active, usedLast })),
    counts: { publications: opened.publicationCount, drafts: opened.draftCount, snapshots: opened.snapshotCount, selected: opened.selectedSnapshotHash },
  };
}

/** Writes and publishes the next edition of the publication from this caller. */
export async function publishNext(b: Caller, projectId: string, publicationId: string, text: string) {
  const revision = (await b.data('publisher.read', { projectId })).projectRevision;
  const { draft } = await b.data('draft.create', { projectId, publicationId, expectedRevision: revision, title: text, markdown: `# ${text}\n\n${text}.` });
  const hasHead = (await b.data('publication.list', { projectId, cursor: null, limit: 50 })).items.some((p) => p.head !== null);
  const selection = hasHead ? await b.service.continuingSelection(projectId, { includeContent: true }) : defaultSelection();
  const prepared = await b.data('edition.prepare', { projectId, draftId: draft.id, expectedRevision: draft.revision, selection, includeSource: false, outputFormat: 'url' });
  if (prepared.state === 'blocked') throw new Error('blocked');
  return b.data('edition.publish', { projectId, preparationId: prepared.preparationId });
}

export async function guard(b: Caller, projectId: string) {
  const read = await b.data('publisher.read', { projectId });
  return { projectId, publisherId: read.publisher!.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash };
}
