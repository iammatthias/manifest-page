// SYNTHETIC signer: see software-authenticator.ts.
import { describe, expect, test } from 'bun:test';
import type { StudioStore } from '@manifest/adapters-browser';
import { SignerError } from '../src';
import { softwareAuthenticator } from './software-authenticator';
import { inspect, verified, world, type World } from './harness';

async function preparedWorld() {
  const w = await world();
  const publication = await w.publication();
  const draft = await w.draft(publication.publicationId);
  const prepared = await w.ready(draft.id);
  return { w, publication, draft, prepared };
}

async function nothingCommitted(w: World) {
  const { items } = await w.data('publication.list', { projectId: w.projectId, cursor: null, limit: 12 });
  expect(items.every((p) => p.head === null && p.frozenPublicationHash === null)).toBe(true);
}

describe('stale preparations never reach the signer', () => {
  test('editing the draft', async () => {
    const { w, draft, prepared } = await preparedWorld();
    await w.data('draft.write', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, title: draft.title, markdown: '# Changed' });
    const error = await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId });
    expect(error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'draft-changed', resolution: 'prepare-again' });
    expect(w.signer.calls).toBe(0);
    expect((await w.data('preparation.read', { projectId: w.projectId, preparationId: prepared.preparationId })).state).toBe('stale');
    await nothingCommitted(w);
  });

  test('changing branding', async () => {
    const { w, publication, prepared } = await preparedWorld();
    await w.data('publication.update', {
      projectId: w.projectId,
      publicationId: publication.publicationId,
      expectedRevision: publication.settingsRevision,
      title: publication.title,
      description: publication.description,
      branding: { ...publication.branding, publisherMark: !publication.branding.publisherMark },
      rssEnabled: false,
    });
    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'STALE_PREPARATION',
      diagnosticCode: 'settings-changed',
    });
    expect(w.signer.calls).toBe(0);
  });

  test('publishing another snapshot first', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId);
    const other = await w.draft(publication.publicationId, '# Other', 'Other');
    const prepared = await w.ready(draft.id);
    const otherPrepared = await w.ready(other.id);
    expect((await w.publish(otherPrepared.preparationId)).ok).toBe(true);
    expect(w.signer.calls).toBe(1);
    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'STALE_PREPARATION',
      diagnosticCode: 'head-changed',
    });
    expect(w.signer.calls).toBe(1);
  });

  // Known store behavior: every draft save advances the project revision, which commitPublication
  // compares, so even an unrelated draft's save stales a preparation (MP-LOC-003 binds projectRevision).
  test('saving an unrelated draft', async () => {
    const { w, publication, prepared } = await preparedWorld();
    await w.draft(publication.publicationId, '# Elsewhere', 'Elsewhere');
    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'STALE_PREPARATION',
      diagnosticCode: 'project-changed',
    });
    expect(w.signer.calls).toBe(0);
  });

  test('a discarded preparation', async () => {
    const { w, prepared } = await preparedWorld();
    expect(await w.data('edition.discardPreparation', { projectId: w.projectId, preparationId: prepared.preparationId })).toEqual({ discarded: true });
    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'STALE_PREPARATION',
      diagnosticCode: 'preparation-discarded',
    });
    expect(w.signer.calls).toBe(0);
  });
});

describe('a failed signature commits nothing and can be retried', () => {
  test('the signer throws', async () => {
    const { w, prepared } = await preparedWorld();
    const honest = w.signer.respond;
    w.signer.respond = async () => {
      throw new SignerError('cancelled');
    };
    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'PASSKEY_CANCELLED',
      retryable: true,
    });
    expect(w.phases.at(-1)).toBe('failed');
    await nothingCommitted(w);
    w.signer.respond = honest;
    expect((await w.publish(prepared.preparationId)).ok).toBe(true);
  });

  test('an unavailable credential', async () => {
    const { w, prepared } = await preparedWorld();
    w.signer.respond = async () => {
      throw new SignerError('unavailable');
    };
    expect((await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).code).toBe('PASSKEY_UNAVAILABLE');
    await nothingCommitted(w);
  });

  test('a proof for another commitment', async () => {
    const { w, prepared } = await preparedWorld();
    const honest = w.signer.respond;
    w.signer.respond = (input) => honest({ ...input, commitmentHash: prepared.manifestHash });
    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'INVALID_PROOF',
      diagnosticCode: 'INVALID_PROOF',
    });
    await nothingCommitted(w);
    w.signer.respond = honest;
    expect((await w.publish(prepared.preparationId)).ok).toBe(true);
  });

  test('a proof from another key', async () => {
    const { w, prepared } = await preparedWorld();
    const stranger = await softwareAuthenticator();
    const honest = w.signer.respond;
    w.signer.respond = (input) => stranger.prove(input);
    expect((await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).code).toBe('INVALID_PROOF');
    await nothingCommitted(w);
    w.signer.respond = honest;
    expect((await w.publish(prepared.preparationId)).ok).toBe(true);
  });

  test('a proof bound to another origin keeps the protocol code', async () => {
    const { w, prepared } = await preparedWorld();
    w.signer.respond = (input) => w.authenticator.prove(input, { origin: 'https://evil.example' });
    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'INVALID_PROOF',
      diagnosticCode: 'WRONG_ORIGIN',
    });
    await nothingCommitted(w);
  });
});

describe('idempotent publication', () => {
  test('a replayed request returns the same receipt and signs once', async () => {
    const { w, prepared } = await preparedWorld();
    const requestId = crypto.randomUUID();
    const first = await w.publish(prepared.preparationId, requestId);
    const again = await w.publish(prepared.preparationId, requestId);
    expect(first.ok && again.ok).toBe(true);
    expect(again).toEqual(first);
    expect(w.signer.calls).toBe(1);
  });

  test('concurrent identical requests sign once', async () => {
    const { w, prepared } = await preparedWorld();
    const requestId = crypto.randomUUID();
    const [a, b] = await Promise.all([w.publish(prepared.preparationId, requestId), w.publish(prepared.preparationId, requestId)]);
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);
    expect(w.signer.calls).toBe(1);
  });

  test('reusing a requestId for another preparation is a conflict', async () => {
    const { w, publication, prepared } = await preparedWorld();
    const requestId = crypto.randomUUID();
    expect((await w.publish(prepared.preparationId, requestId)).ok).toBe(true);
    const next = await w.ready((await w.draft(publication.publicationId, '# Next', 'Next')).id, {
      selection: {
        publications: [],
        featuredEditionId: null,
        newEdition: { position: 'first', featured: true },
        includeExistingSources: false,
      },
    });
    expect((await w.error('edition.publish', { projectId: w.projectId, preparationId: next.preparationId }, requestId)).code).toBe('REQUEST_CONFLICT');
    expect(w.signer.calls).toBe(1);
  });

  test('a failed local commit keeps the signed envelope and retries without signing again', async () => {
    let failNextCommit = true;
    const wrapStore = (store: StudioStore) =>
      new Proxy(store, {
        get(target, key, receiver) {
          if (key !== 'project') return Reflect.get(target, key, receiver);
          return (projectId: Parameters<StudioStore['project']>[0]) => {
            const project = target.project(projectId);
            const commit = project.commitPublication.bind(project);
            project.commitPublication = async (input) => {
              if (!failNextCommit) return commit(input);
              failNextCommit = false;
              return { kind: 'storage-error', error: { code: 'STORAGE_QUOTA', reason: 'quota-exceeded', detail: 'QuotaExceededError' } };
            };
            return project;
          };
        },
      });
    const w = await world({ wrapStore });
    const publication = await w.publication();
    const prepared = await w.ready((await w.draft(publication.publicationId)).id);

    expect(await w.error('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId })).toMatchObject({
      code: 'STORAGE_QUOTA',
      resolution: 'retry-commit',
      retryable: true,
    });
    expect(w.phases.at(-1)).toBe('signed-uncommitted');
    await nothingCommitted(w);

    const retried = await w.publish(prepared.preparationId);
    if (!retried.ok) throw new Error(JSON.stringify(retried.error));
    expect(w.signer.calls).toBe(1);
    expect(w.phases.slice(-3)).toEqual(['prepared', 'committing', 'published']);
    verified(await inspect({ form: 'url', url: retried.data.url! }));
  });
});
