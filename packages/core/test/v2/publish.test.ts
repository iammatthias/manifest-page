// SYNTHETIC keys: see ./support.ts. Publishing on version 2 over the real browser adapter: heads,
// links, replay, staleness, a ceremony the caller never commits, a proof of another challenge, and
// the signed-uncommitted retry. Core never calls Host.signer here (v2World's signer throws).
import { describe, expect, test } from 'bun:test';
import type { StudioStore } from '@manifest/adapters-browser';
import { decodeBase64Url, encodeBase64Url } from '@manifest/protocol';
import { fullTree, inclusionPath, verifyInclusion } from '@manifest/protocol/v2';
import { appendLeaf } from '../../src/v2/state';
import { softwareAuthenticator } from '../software-authenticator';
import { commitmentOf, commitWith, perform, prepare2, publishPrepared, publishText, read, readable, ready2, v2World } from './support';

async function started() {
  const w = await v2World();
  const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
  const draft = await w.draft(publicationId);
  return { w, publication: { publicationId }, key, draft };
}

describe('the right edge', () => {
  test('appending to the peaks gives the full tree root, and the new leaf path is the old peaks reversed', async () => {
    const leaves = Array.from({ length: 70 }, (_, i) => new Uint8Array(32).fill(i + 1));
    let edge: string[] = [];
    for (let size = 0; size < leaves.length; size++) {
      const appended = await appendLeaf(size, edge, encodeBase64Url(leaves[size]!));
      const tree = await fullTree(leaves.slice(0, size + 1));
      expect(appended.root).toBe(encodeBase64Url(tree.root));
      expect(appended.path).toEqual((await inclusionPath(tree, size)).map(encodeBase64Url));
      expect(await verifyInclusion({ leaf: leaves[size]!, index: size, size: size + 1, path: appended.path.map(decodeBase64Url), root: tree.root })).toBe(true);
      edge = appended.edge;
    }
  });
});

describe('publishing on version 2', () => {
  test('the first and second editions: each link opens with its signed place, one prompt each', async () => {
    const { w, publication, key, draft } = await started();
    const prepared = await ready2(w, draft.id);
    expect(prepared).toMatchObject({ state: 'ready', sequence: 1, revision: 1, requiresInteraction: true, ceremony: { kind: 'publish', credentialId: encodeBase64Url(key.credentialId), input: { commitmentHash: await commitmentOf(w, prepared.preview.head) } } });
    expect(prepared.estimatedUrlCharacters).toBeLessThan(4000);
    const first = await publishPrepared(w, key, prepared);
    expect(first).toMatchObject({ sequence: 1, headHash: prepared.headHash, editionId: prepared.editionId });
    // The estimate reserved a real-size proof, so it is not smaller than the link.
    expect(first.urlCharacters!).toBeLessThanOrEqual(prepared.estimatedUrlCharacters!);
    const one = await readable(first.url!);
    expect([one.entry.sequence, one.size, one.link.kind]).toEqual([1, 1, 'link']);

    const second = await publishText(w, key, draft.id, 'Issue two');
    const two = await readable(second.url!);
    expect([two.entry.sequence, two.size]).toEqual([2, 2]);
    expect(two.entry.edition.previous).toBe(first.editionId);

    const { items } = await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 10 });
    expect(items).toEqual([expect.objectContaining({ publication: expect.objectContaining({ publicationId: publication.publicationId }), log: expect.objectContaining({ size: 2, revision: 2, signed: true, needsSignature: false, origin: 'published', heldFrom: 0 }) })]);
  });

  test('a requestId replays its receipt; another requestId for the same preparation gets it too; reusing one for another preparation conflicts', async () => {
    const { w, key, draft } = await started();
    const prepared = await ready2(w, draft.id);
    const requestId = w.newRequestId();
    const first = await publishPrepared(w, key, prepared, true, requestId);
    expect(await publishPrepared(w, key, prepared, true, requestId)).toEqual(first);
    expect(await publishPrepared(w, key, prepared)).toEqual(first);
    const { draft: current } = await w.data('draft.read', { projectId: w.projectId, draftId: draft.id });
    await w.data('draft.write', { projectId: w.projectId, draftId: draft.id, expectedRevision: current.revision, title: 'Two', markdown: '# Two' });
    const other = await ready2(w, draft.id);
    expect(await w.error2('edition.publish', { projectId: w.projectId, preparationId: other.preparationId, ceremonyId: other.ceremony.ceremonyId, proof: await perform(key, other.ceremony), written: true }, requestId)).toMatchObject({ code: 'REQUEST_CONFLICT' });
  });

  test('a stale preparation is refused before its proof is looked at, and preparation.read says stale', async () => {
    const { w, key, draft } = await started();
    const prepared = await ready2(w, draft.id);
    await w.data('draft.write', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, title: draft.title, markdown: '# Changed' });
    expect(await w.error2('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: true })).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'draft-changed' });
    expect((await w.data2('preparation.read', { projectId: w.projectId, preparationId: prepared.preparationId })).state).toBe('stale');
  });

  test('a preparation made before another publish is stale', async () => {
    const { w, publication, key, draft } = await started();
    const other = await w.draft(publication.publicationId, '# Other', 'Other');
    const early = await ready2(w, other.id);
    await publishPrepared(w, key, await ready2(w, draft.id));
    expect(await w.error2('edition.publish', { projectId: w.projectId, preparationId: early.preparationId, ceremonyId: early.ceremony.ceremonyId, proof: await perform(key, early.ceremony), written: true })).toMatchObject({ code: 'STALE_PREPARATION' });
  });

  test('a prompt the person cancels is a ceremony never committed: the draft and the preparation stay, and the retry publishes', async () => {
    const { w, key, draft } = await started();
    const prepared = await ready2(w, draft.id);
    // The page called get(), the person cancelled, nothing reached core.
    expect((await w.data2('preparation.read', { projectId: w.projectId, preparationId: prepared.preparationId })).state).toBe('ready');
    expect((await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 10 })).items[0]!.log).toBeNull();
    const published = await publishPrepared(w, key, prepared);
    expect((await readable(published.url!)).entry.sequence).toBe(1);
  });

  test('a proof over another head, or by another key, is refused as INVALID_PROOF and nothing is committed', async () => {
    const { w, key, draft } = await started();
    const publish = async (prepared: Awaited<ReturnType<typeof ready2>>, proof: unknown, written: boolean) =>
      w.error2('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: proof as never, written });
    const first = await ready2(w, draft.id);
    const elsewhere = await key.prove({ ...(first.ceremony.input as never as object), commitmentHash: first.editionId } as never);
    expect(await publish(first, elsewhere, false)).toMatchObject({ code: 'INVALID_PROOF', diagnosticCode: 'proof-mismatch' });
    // A key that is not the publisher's signing this exact challenge: the proof names another key than the ceremony's.
    expect(await publish(first, await perform(await softwareAuthenticator(), first.ceremony), true)).toMatchObject({ code: 'INVALID_PROOF', diagnosticCode: 'proof-mismatch' });
    const { items } = await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 10 });
    expect(items[0]!.log).toBeNull();
    // That tap wrote: the copy is stale (S3), and the ceremony is prepared again; then the right proof publishes.
    expect((await w.data2('identity.read', { projectId: w.projectId })).passkey).toBe('stale');
    expect(await publish(first, await perform(key, first.ceremony), true)).toMatchObject({ code: 'STALE_PREPARATION' });
    expect((await publishPrepared(w, key, await ready2(w, draft.id))).sequence).toBe(1);
  });

  test('a failed local commit keeps the signed head and retries without a second prompt', async () => {
    let failNextCommit = true;
    const wrapStore = (store: StudioStore) =>
      new Proxy(store, {
        get(target, key, receiver) {
          if (key !== 'project') return Reflect.get(target, key, receiver);
          return (projectId: Parameters<StudioStore['project']>[0]) => {
            const project = target.project(projectId);
            const commit = project.commitLog.bind(project);
            project.commitLog = async (input) => {
              if (!failNextCommit || !input.publish) return commit(input);
              failNextCommit = false;
              return { kind: 'storage-error', error: { code: 'STORAGE_QUOTA', reason: 'quota-exceeded', detail: 'QuotaExceededError' } };
            };
            return project;
          };
        },
      });
    const w = await v2World({ wrapStore });
    const { publicationId } = await w.publication('Field Notes');
    const key = w.authenticator;
    const prepared = await ready2(w, (await w.draft(publicationId)).id);
    // The one prompt: its proof is kept by the caller, and the retry sends the same.
    const params = { projectId: w.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: true };
    expect(await w.error2('edition.publish', params)).toMatchObject({ code: 'STORAGE_QUOTA', resolution: 'retry-commit' });
    expect(w.phases.at(-1)).toBe('signed-uncommitted');
    const retried = await w.data2('edition.publish', params);
    expect(w.phases.slice(-4)).toEqual(['prepared', 'verifying', 'committing', 'published']);
    await readable(retried.url!);
  });

  test('a discarded preparation cannot be published', async () => {
    const { w, key, draft } = await started();
    const prepared = await ready2(w, draft.id);
    expect(await w.data2('edition.discardPreparation', { projectId: w.projectId, preparationId: prepared.preparationId })).toEqual({ discarded: true });
    expect(await w.error2('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: true })).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'preparation-discarded' });
  });

  test('two publishes at once: one ceremony at a time, the second sees the first committed', async () => {
    const { w, key, draft } = await started();
    const prepared = await ready2(w, draft.id);
    const params = { projectId: w.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: true };
    const [a, b] = await Promise.all([w.call2('edition.publish', params), w.call2('edition.publish', params)]);
    expect(a.ok && b.ok).toBe(true);
    expect(a.ok && b.ok && a.data.receiptId === b.data.receiptId).toBe(true);
    expect((await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 10 })).items[0]!.log!.size).toBe(1);
  });

  test('a draft that does not compile is blocked, and nothing is stored', async () => {
    const { w, publication } = await started();
    const untitled = await w.draft(publication.publicationId, '# Body', '');
    expect(await prepare2(w, untitled.id)).toMatchObject({ state: 'blocked', preparationId: null });
  });
});

describe('links and settings on version 2', () => {
  test('link.export rebuilds any held edition under the current head; link.inspect reads it', async () => {
    const { w, publication, key, draft } = await started();
    const first = await publishText(w, key, draft.id, 'One');
    await publishText(w, key, draft.id, 'Two');
    await publishText(w, key, draft.id, 'Three');
    const exported = await w.data2('link.export', { projectId: w.projectId, publicationId: publication.publicationId, editionId: first.editionId, outputFormat: 'url' });
    expect(exported).toMatchObject({ sequence: 1, size: 3 });
    const verified = await readable(exported.url!);
    expect([verified.entry.sequence, verified.size, verified.entry.edition.title]).toEqual([1, 3, 'One']);
    const file = await w.data2('link.export', { projectId: w.projectId, publicationId: publication.publicationId, editionId: first.editionId, outputFormat: 'file' });
    expect(file.url).toBeNull();
    expect(await w.data2('link.inspect', { input: { kind: 'file', bytes: file.bytes } })).toMatchObject({ valid: true, sequence: 1, size: 3, editionTitle: 'One', publicationTitle: 'Field Notes' });
  });

  test('a version 1 link is reported as the older format', async () => {
    const w1 = await (await import('../harness')).world();
    const publication = await w1.publication();
    const published = await w1.publish((await w1.ready((await w1.draft(publication.publicationId)).id)).preparationId);
    if (!published.ok) throw new Error('v1 publish failed');
    const w = await v2World();
    const inspected = await w.data2('link.inspect', { input: { kind: 'url', url: published.data.url! } });
    expect(inspected).toMatchObject({ valid: false, diagnostics: [expect.objectContaining({ code: 'UNSUPPORTED_VERSION', message: 'This link uses an older format. Ask the publisher for a new link.' })] });
    expect((await read(published.data.url!)).status).toBe('rejected');
  });

  test('publication.update stores the new name locally; publication.prepareSign signs a settings-only head once', async () => {
    const { w, publication, key, draft } = await started();
    await publishText(w, key, draft.id, 'One');
    const local = (await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 10 })).items[0]!.publication!;
    const updated = await w.data2('publication.update', {
      projectId: w.projectId,
      publicationId: publication.publicationId,
      expectedRevision: local.settingsRevision,
      title: 'Field Notes Weekly',
      description: local.description,
      branding: local.branding,
    });
    expect(updated.publication).toMatchObject({ title: 'Field Notes Weekly', publication: { title: 'Field Notes Weekly' }, log: { needsSignature: true, size: 1, revision: 1 } });
    const { ceremony } = await w.data2('publication.prepareSign', { projectId: w.projectId, publicationId: publication.publicationId });
    expect(ceremony).toMatchObject({ kind: 'sign', input: { purpose: 'publication-head' } });
    const signed = await commitWith(w, key, ceremony!);
    expect(signed).toMatchObject({ kind: 'sign', passkey: 'current', publication: { log: { size: 1, revision: 2, needsSignature: false, signed: true } } });
    expect(await w.data2('publication.prepareSign', { projectId: w.projectId, publicationId: publication.publicationId })).toEqual({ ceremony: null });
    // The next publish is under the signed setting.
    const two = await readable((await publishText(w, key, draft.id, 'Two')).url!);
    expect([two.publication.title, two.head.revision, two.size]).toEqual(['Field Notes Weekly', 3, 2]);
  });

  test('a store without the log port fails version 2 operations with STORAGE_UNAVAILABLE', async () => {
    const wrapStore = (store: StudioStore) =>
      new Proxy(store, {
        get(target, key, receiver) {
          if (key !== 'project') return Reflect.get(target, key, receiver);
          return (projectId: Parameters<StudioStore['project']>[0]) => {
            const project = target.project(projectId);
            return new Proxy(project, { get: (p, k) => (k === 'log' ? undefined : Reflect.get(p, k, p)) });
          };
        },
      });
    const w = await v2World({ wrapStore });
    expect(await w.error2('publication.list', { projectId: w.projectId, cursor: null, limit: 10 })).toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });
});
