// DESIGN 33, unit 2: core's side of several accounts in one browser's store. SYNTHETIC keys and PRF
// (./support.ts, ./session.ts): nothing here is a passkey, a provider or a device.
//
// - 33.2: the session port names the project, so a session one account's read made never carries a
//   prepare, a merge or a commit of another account.
// - 33.8, L1: through the one-project view another project is answered as a project that does not
//   exist, bundle.export (which searches every project) included.
//   A record or a certificate of another account is found by its hash only as a hash nothing holds
//   (build review 33, F1).
// - 33.9, S1: value.merge refuses a longer key history that names a key another account here holds,
//   and the copy is ahead. Nothing of that history is taken, at whichever epoch the clash is (F2).
import { describe, expect, test } from 'bun:test';
import { beginAuthorityTransition, completeAuthorityTransition, decodeBase64Url, encodeBase64Url, foundPublisher, keyIdOf, recordHash } from '@manifest/protocol';
import { AuthorService, oneProjectStore } from '../../src';
import type { SessionPort } from '../../src/deps';
import { defaultSelection, world } from '../harness';
import { PROFILE, softwareAuthenticator } from '../software-authenticator';
import { softwareCredentials } from '../software-credentials';
import { softwareSession } from './session';
import { blobOf, OFFER, over2, publishNext2, readPasskey, restoredAccount, secondBrowser, v2World } from './support';
import { retire, twoKeys } from './trust-support';

const AT = '2026-11-25T10:00:00.000Z';

/** Founds another publisher in `store`, on a fresh key or on `publicKey` labelled with `credentialId`. */
async function anotherAccount(store: Awaited<ReturnType<typeof v2World>>['store'], credentialId?: string) {
  const key = await softwareAuthenticator();
  const { publisher, authority } = await foundPublisher(key.publicKey, credentialId ? decodeBase64Url(credentialId) : key.credentialId, AT);
  const committed = await store.commitFoundedPublisher({ publisher, certificate: { body: authority, approvals: [] }, userHandle: encodeBase64Url(new Uint8Array(32).fill(3)), displayLabel: '', credential: { label: '', transports: [] } }, { project: 'new', label: '' });
  if (committed.kind !== 'ok') throw new Error(JSON.stringify(committed));
  return { key, projectId: committed.value.projectId, credentialId: credentialId ?? encodeBase64Url(key.credentialId), keyId: await keyIdOf(key.publicKey) };
}

describe('33.2: the session port names the project', () => {
  test('a session counts for the prepare, merge and commit of the project it is for, and for no other', async () => {
    const w = await v2World();
    const b = await anotherAccount(w.store);
    // One read of B's passkey; which project's session it is the host decides, and `owner` stands for that.
    const software = softwareSession();
    let owner = w.projectId;
    const port: SessionPort = { session: (projectId) => (projectId === owner ? software.port.session(projectId) : null), verify: (projectId, input, tag) => (projectId === owner ? software.port.verify(projectId, input, tag) : Promise.resolve(false)) };
    const browser = over2(w.store, { profile: w.deps.profile, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, now: w.now, random: w.random, pointerBudget: OFFER, session: port }, b.projectId);
    await software.hold(b.credentialId, b.keyId, null);

    // A's session, though it read B's own passkey, never carries B's write.
    expect((await browser.error2('value.prepareSave', { projectId: b.projectId })).diagnosticCode).toBe('read-needed');
    expect((await browser.data2('value.merge', { projectId: b.projectId, bytes: encodeBase64Url(new Uint8Array([8, 1, 2, 3])) })).reason).toBe('no-key');

    // B's session carries B's, and its commit asks for B's session again.
    owner = b.projectId;
    const prepared = await browser.data2('value.prepareSave', { projectId: b.projectId });
    expect(prepared.ceremony?.write).not.toBeNull();
    const commit = { projectId: b.projectId, ceremonyId: prepared.ceremony!.ceremonyId, proof: null, written: true };
    owner = w.projectId;
    expect((await browser.error2('ceremony.commit', commit)).diagnosticCode).toBe('session-changed');
    owner = b.projectId;
    const again = await browser.data2('value.prepareSave', { projectId: b.projectId });
    expect((await browser.data2('ceremony.commit', { ...commit, ceremonyId: again.ceremony!.ceremonyId })).passkey).toBe('current');
  });
});

describe('33.8, L1: through the one-project view, another account is a project that does not exist', () => {
  test('bundle.export finds no snapshot of another project, and answers it as a snapshot no project holds', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId);
    const published = await w.publish((await w.ready(draft.id, { selection: defaultSelection() })).preparationId);
    if (!published.ok) throw new Error(JSON.stringify(published.error));
    const empty = await w.store.createProject('');
    if (empty.kind !== 'ok') throw new Error('no project');
    const viewed = new AuthorService({ ...w.deps, store: oneProjectStore(w.store, () => empty.value.id) });
    const exportOf = async (snapshotHash: string) => {
      const response = await viewed.call({ apiVersion: 1, operation: 'bundle.export', requestId: crypto.randomUUID(), params: { sessionId: null, snapshotHash, editionIds: [], selectedEditionId: null, outputFormat: 'url' } });
      return response.ok ? 'found' : response.error;
    };
    expect(await w.data('bundle.export', { sessionId: null, snapshotHash: published.data.snapshotHash, editionIds: [], selectedEditionId: null, outputFormat: 'url' })).toBeDefined();
    const another = await exportOf(published.data.snapshotHash);
    expect(another).toEqual(await exportOf(encodeBase64Url(new Uint8Array(32).fill(9))));
    expect(another).toMatchObject({ code: 'MISSING_CONTENT' });
  });

  test('project.list lists the open project alone, and every read of another project answers as for a missing one', async () => {
    const w = await v2World();
    const b = await anotherAccount(w.store);
    const viewed = new AuthorService({ ...w.deps, store: oneProjectStore(w.store, () => w.projectId) });
    const call = async (operation: string, params: object) => {
      const response = (await viewed.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params })) as { ok: boolean; data?: unknown; error?: unknown };
      return response.ok ? response.data : response.error;
    };
    const listed = (await call('project.list', { cursor: null, limit: 50 })) as { items: { projectId: string }[] };
    expect(listed.items.map((p) => p.projectId)).toEqual([w.projectId]);
    const missing = '6a3c9b5e-1d2f-4a7b-8c9d-0e1f2a3b4c5d';
    for (const [operation, params] of [
      ['publisher.read', (projectId: string) => ({ projectId })],
      ['project.open', (projectId: string) => ({ projectId })],
      ['draft.list', (projectId: string) => ({ projectId, cursor: null, limit: 50 })],
      ['project.export', (projectId: string) => ({ projectId, expectedRevision: 1 })],
      ['identity.read', (projectId: string) => ({ projectId })],
    ] as const) {
      expect([operation, await call(operation, params(b.projectId))]).toEqual([operation, await call(operation, params(missing))]);
    }
    // The open project answers as before.
    expect(((await call('publisher.read', { projectId: w.projectId })) as { publisher: { publisherId: string } }).publisher.publisherId).toBe(w.publisherId);
  });
});

describe('33.8, F1: through the view, another account’s records and certificates are ones no store holds', () => {
  const NONE = encodeBase64Url(new Uint8Array(32).fill(7));
  /** A world that published once, holding account B (published elsewhere with an image) as a project of its own, and a service over the view of the world's own account. */
  async function twoAccounts() {
    const w = await v2World();
    const zine = await w.publication('Zine');
    const { published } = await publishNext2(w, w.authenticator, zine.publicationId, 'A1');
    const raw = new AuthorService(w.deps);
    const b = await restoredAccount(raw);
    const view = oneProjectStore(w.store, () => w.projectId);
    const viewed = new AuthorService({ ...w.deps, store: view });
    const ask = async (operation: string, params: object) => {
      const response = (await viewed.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params })) as { ok: boolean; data?: unknown; error?: unknown };
      return response.ok ? response.data : response.error;
    };
    return { w, zine, editionId: published.editionId, raw, b, view, ask };
  }

  test('each of another account’s records and its certificate answer exactly as a hash nothing holds; the open account’s own answer as before', async () => {
    const { w, editionId, b, view } = await twoAccounts();
    const nothing = { record: await view.getRecord(NONE), authority: await view.getAuthority(NONE) };
    expect(nothing).toEqual({ record: { kind: 'ok', value: null }, authority: { kind: 'ok', value: null } });
    for (const [kind, hash] of Object.entries(b.records)) {
      expect([kind, (await w.store.getRecord(hash)).kind === 'ok' && (await w.store.getRecord(hash) as { value: unknown }).value !== null]).toEqual([kind, true]);
      expect([kind, await view.getRecord(hash)]).toEqual([kind, nothing.record]);
    }
    expect((await w.store.getAuthority(b.authority)) as unknown).not.toEqual(nothing.authority);
    expect(await view.getAuthority(b.authority)).toEqual(nothing.authority);
    // The open account's own edition, publisher and certificate.
    const own = await w.data('publisher.read', { projectId: w.projectId });
    for (const hash of [editionId, own.publisher!.publisherHash]) expect(await view.getRecord(hash)).toEqual(await w.store.getRecord(hash));
    expect(await view.getAuthority(own.publisher!.selectedAuthorityHash)).toEqual(await w.store.getAuthority(own.publisher!.selectedAuthorityHash));
    // With no account open, nothing is found.
    expect(await oneProjectStore(w.store, () => null).getRecord(editionId)).toEqual(nothing.record);
  });

  test('link.export answers another account’s edition hash exactly as a hash no record has (the review’s run)', async () => {
    const { w, zine, b, ask } = await twoAccounts();
    const exportOf = (editionId: string) => ask('link.export', { projectId: w.projectId, publicationId: zine.publicationId, editionId, outputFormat: 'url' });
    expect(await exportOf(b.records.edition)).toEqual(await exportOf(NONE));
    expect(await exportOf(NONE)).toMatchObject({ code: 'MISSING_CONTENT', diagnosticCode: 'record-missing' });
  });

  test('publication.adopt answers another account’s link exactly as a link of a publisher this browser never held', async () => {
    const { w, raw, b, ask } = await twoAccounts();
    const theirs = (await raw.call({ apiVersion: 1, operation: 'link.export', requestId: crypto.randomUUID(), params: { projectId: b.projectId, publicationId: b.publicationId, editionId: b.records.edition, outputFormat: 'url' } })) as { ok: boolean; data: { url: string } };
    const stranger = await v2World();
    const strangers = await stranger.publication('Elsewhere');
    const { published } = await publishNext2(stranger, stranger.authenticator, strangers.publicationId, 'C1');
    const adopt = (url: string) => ask('publication.adopt', { projectId: w.projectId, input: { kind: 'url', url } });
    expect(theirs.ok).toBe(true);
    expect(await adopt(theirs.data.url)).toEqual(await adopt(published.url!));
    expect(await adopt(published.url!)).toMatchObject({ diagnosticCode: 'another-publisher' });
  });

  test('asset.read, and an image a draft shows but does not hold, answer another account’s image exactly as one nothing holds', async () => {
    const { w, zine, b, ask } = await twoAccounts();
    const read = (assetHash: string) => ask('asset.read', { projectId: w.projectId, assetHash });
    expect(await read(b.records.asset)).toEqual(await read(NONE));
    const prepare = async (hash: string) => {
      const { draft } = await w.data('draft.create', { projectId: w.projectId, publicationId: zine.publicationId, expectedRevision: (await w.data('publisher.read', { projectId: w.projectId })).projectRevision, title: 'A2', markdown: `# A2\n\n![A hill](asset:${hash})\n` });
      return ask('edition.prepare', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
    };
    expect(await prepare(b.records.asset)).toEqual(await prepare(NONE));
    expect(await prepare(NONE)).toMatchObject({ state: 'blocked' });
  });
});

describe('33.9, S1: value.merge and a key another account here holds', () => {
  test('a longer key history that names another account’s credential is not taken: the merge is refused with shared-key and the copy is ahead', async () => {
    const credentials = softwareCredentials();
    const w = await v2World({ host: { credentials: credentials.port } });
    await credentials.adopt(w.authenticator);
    const zine = await w.publication('Zine');
    await publishNext2(w, w.authenticator, zine.publicationId, 'Z1');
    const read = await w.data('publisher.read', { projectId: w.projectId });
    const added = await w.data('publisher.addCredential', { projectId: w.projectId, publisherId: w.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash, label: 'Phone' });
    const fresh = added.authorityChain[1]!.body.activeKeys.find((k) => k.keyId !== read.publisher!.credentials[0]!.keyId)!;
    // The founding passkey's value carries epoch 1, which adds the fresh passkey.
    await publishNext2(w, w.authenticator, zine.publicationId, 'Z2');
    expect(blobOf(w.authenticator)).not.toBeNull();

    // Another browser holds this publisher at epoch 0, and another account whose own key carries the fresh passkey's credential id (L5, or a file).
    const c = await secondBrowser(w);
    await anotherAccount(c.store, fresh.credentialId);
    const merged = await readPasskey(c, w.authenticator);
    expect(merged).toMatchObject({ ok: true, data: { outcome: 'refused', reason: 'shared-key', passkey: 'ahead' } });
    const { selectedAuthorityChain } = await c.data2('publisher.read', { projectId: c.projectId });
    expect(selectedAuthorityChain).toHaveLength(1);
    expect((await c.data2('identity.read', { projectId: c.projectId })).unread).toBe('shared-key');
  });

  test('F2: a clash at a later new epoch takes none of the epochs before it', async () => {
    const credentials = softwareCredentials();
    const w = await v2World({ host: { credentials: credentials.port } });
    await credentials.adopt(w.authenticator);
    const zine = await w.publication('Zine');
    await publishNext2(w, w.authenticator, zine.publicationId, 'Z1');
    const add = async (label: string) => {
      const read = await w.data('publisher.read', { projectId: w.projectId });
      return w.data('publisher.addCredential', { projectId: w.projectId, publisherId: w.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash, label });
    };
    await add('Phone');
    const second = await add('Tablet');
    const before = new Set(second.authorityChain[1]!.body.activeKeys.map((k) => k.keyId));
    const tablet = second.authorityChain[2]!.body.activeKeys.find((k) => !before.has(k.keyId))!;
    // The founding passkey's value carries epochs 0 to 2; only epoch 2's new key clashes.
    await publishNext2(w, w.authenticator, zine.publicationId, 'Z2');

    const c = await secondBrowser(w);
    await anotherAccount(c.store, tablet.credentialId);
    expect(await readPasskey(c, w.authenticator)).toMatchObject({ ok: true, data: { outcome: 'refused', reason: 'shared-key', passkey: 'ahead' } });
    expect((await c.data2('publisher.read', { projectId: c.projectId })).selectedAuthorityChain).toHaveLength(1);
    // Epoch 1, whose keys clash with nothing, is not even stored.
    expect(await c.store.getAuthority(await recordHash(second.authorityChain[1]!.body))).toEqual({ kind: 'ok', value: null });
  });

  test('F2: a clash never leaves this browser selecting a history that retires the key it signs with', async () => {
    const { w, k1, k1Id, k2, k2Id } = await twoKeys();
    const zine = await w.publication('Zine');
    await publishNext2(w, k1, zine.publicationId, 'Z1');
    // Epoch 2 retires K1, the key this browser signs with; epoch 3 adds it back beside a key X, each new key accepting.
    await retire(w, k1Id);
    const x = await softwareAuthenticator();
    const read = await w.data('publisher.read', { projectId: w.projectId });
    const chain = read.selectedAuthorityChain;
    const xDescriptor = { keyId: await keyIdOf(x.publicKey), credentialId: encodeBase64Url(x.credentialId), publicKey: x.publicKey };
    const history = { publisher: w.founded.publisher, chain };
    const pending = await beginAuthorityTransition(history, { add: [chain[0]!.body.activeKeys[0]!, xDescriptor as never], authorizer: k2Id, createdAt: AT, profile: PROFILE, epochZeroApproval: 'optional' });
    const signer = (keyId: string) => (keyId === k2Id ? k2 : keyId === k1Id ? k1 : x);
    const proofs = await Promise.all(pending.requests.map((r) => signer(r.keyId).prove(r as never)));
    const done = await completeAuthorityTransition(history, pending, proofs as never, PROFILE, { epochZeroApproval: 'optional' });
    const committed = await w.store.commitAuthority(w.projectId, { expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash, authority: { hash: await recordHash(done.certificate.body), certificate: done.certificate }, credentials: read.publisher!.credentials, clearPending: false });
    expect(committed.kind).toBe('ok');
    expect((await w.store.preferCredential(w.projectId, k1Id)).kind).toBe('ok');
    // This browser reads K1 again (the retirement ended its session) and publishes, so K1's value carries epochs 0 to 3.
    await readPasskey(w, k1);
    await publishNext2(w, k1, zine.publicationId, 'Z2');
    expect(blobOf(k1)).not.toBeNull();

    // Another browser holds the publisher at epoch 0, signing with K1, and another account whose key carries X's credential id.
    const c = await secondBrowser(w);
    await anotherAccount(c.store, xDescriptor.credentialId);
    for (let read = 0; read < 2; read++) {
      expect(await readPasskey(c, k1)).toMatchObject({ ok: true, data: { outcome: 'refused', reason: 'shared-key', passkey: 'ahead' } });
      const after = await c.data2('publisher.read', { projectId: c.projectId });
      expect(after.selectedAuthorityChain).toHaveLength(1);
      expect(after.selectedAuthorityChain.at(-1)!.body.activeKeys.map((k) => k.keyId)).toContain(k1Id);
    }
  });
});
