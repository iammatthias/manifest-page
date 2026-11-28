// SYNTHETIC: an in-memory KeyVault stands in for the operating system's key store, and fake
// IndexedDB for the browser's. The retained version 1 software signer, on Codex's rerun input
// (CP-02-A): the draft written during the approval callback.
import { expect, test } from 'bun:test';
import { openStudio } from '@manifest/adapters-browser';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { AuthorService } from '../src';
import { compileInProcess } from '../src/in-process';
import { foundSoftwarePublisher, softwareSigner } from '../src/signer';
import { PROFILE } from './software-authenticator';

globalThis.IDBKeyRange ??= IDBKeyRange;

test('CP-02-A (version 1): a draft written during the approval gets no proof from the software signer, and publish says STALE_PREPARATION', async () => {
  const opened = await openStudio({ factory: new IDBFactory(), channel: null, now: () => new Date().toISOString() });
  if (opened.kind !== 'ok') throw new Error('store did not open');
  const store = opened.value;
  const entries = new Map<string, string>();
  const vault = { kind: 'memory (test only)', put: async (r: string, s: string) => void entries.set(r, s), get: async (r: string) => entries.get(r) ?? null, remove: async (r: string) => void entries.delete(r) };
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const outcome = await foundSoftwarePublisher({
    vault,
    profile: PROFILE,
    policy: 'approval-required',
    owner: 'agent',
    now: () => new Date(),
    random,
    approver: async () => 'approved',
    commit: async (f) => {
      const r = await store.commitFoundedPublisher({ ...f, displayLabel: 'V1 synthetic', credential: { label: 'Synthetic', transports: [] } }, { project: 'new', label: 'V1' });
      return r.kind === 'ok' ? { ok: r.value.projectId } : { failed: 'commit failed' };
    },
  });
  if (outcome.kind !== 'founded') throw new Error('founding failed');
  const projectId = outcome.committed;
  let draftId = '';
  let written = false;
  let proofReturned = false;
  const signer = softwareSigner({
    vault,
    credentialId: outcome.founded.credentialId,
    profile: PROFILE,
    store,
    approver: async () => {
      const r = await service.call({ apiVersion: 1, operation: 'draft.write', requestId: crypto.randomUUID(), params: { projectId, draftId, expectedRevision: 0, title: 'Changed while approving', markdown: '# Changed\n\nChanged content.' } });
      written = r.ok;
      return 'approved';
    },
  });
  const service: AuthorService = new AuthorService({
    store,
    profile: PROFILE,
    format: 1,
    compile: compileInProcess,
    readerOrigin: 'https://manifest.page',
    now: () => new Date().toISOString(),
    random,
    signer: async (input, request) => {
      const proof = await signer(input, request);
      proofReturned = true;
      return proof;
    },
  });
  const call = async (operation: string, params: unknown) => {
    const r = await service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.data as any;
  };
  const revision = async () => (await call('publisher.read', { projectId })).projectRevision;
  const publication = await call('publication.create', { projectId, expectedRevision: await revision(), publisherId: outcome.founded.publisher.publisherId, title: 'V1', description: '', branding: null });
  draftId = (await call('draft.create', { projectId, publicationId: publication.publication.publicationId, expectedRevision: await revision(), title: 'Original', markdown: '# Original\n\nApproved content.' })).draft.id;
  const prepared = await call('edition.prepare', { projectId, draftId, expectedRevision: 0, selection: { publications: [], featuredEditionId: null, newEdition: { position: 'last', featured: false }, includeExistingSources: false }, includeSource: false, outputFormat: 'url' });
  const result = await service.call({ apiVersion: 1, operation: 'edition.publish', requestId: crypto.randomUUID(), params: { projectId, preparationId: prepared.preparationId } });
  store.close();
  expect(written).toBe(true);
  expect({ proofReturned, ok: result.ok, error: result.ok ? null : { code: result.error.code, diagnosticCode: result.error.diagnosticCode } }).toEqual({
    proofReturned: false,
    ok: false,
    error: { code: 'STALE_PREPARATION', diagnosticCode: 'draft-changed' },
  });
});
