// DESIGN 33.9, S1: one key, one account. The store refuses to hold an account whose selected chain
// names, in any epoch, a key id or a credential id that another held account's selected chain names,
// and it checks inside the transaction of every commit that moves a selected authority. A founding
// stores its whole chain in that one transaction (L4). The chains are shape-valid with synthetic
// approvals: the store verifies no signature, and packages/protocol/test/credential-label.test.ts
// shows such chains verify.
import { decodeBase64Url, encodeBase64Url, foundPublisher, keyIdOf, recordHash, type KeyDescriptor } from '@manifest/protocol';
import { describe, expect, test } from 'bun:test';
import type { FoundedPublisher, LocalPublisher, StoredAuthority, StudioStore } from '../src';
import { newLocalId, STUDIO_DATABASE } from '../src';
import type { ImportCommit } from '../src/storage/custody';
import { b64, environment, failure, value } from './fixtures';

const AT = '2026-11-25T10:00:00.000Z';
const random = (length: number) => encodeBase64Url(crypto.getRandomValues(new Uint8Array(length)));

/** A fresh P-256 key, labelled with `credentialId` (by default its own random one). */
async function key(credentialId = random(16)): Promise<KeyDescriptor> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKey = { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! } as const;
  return { keyId: await keyIdOf(publicKey), credentialId, publicKey };
}

const approval = (commitmentHash: string, by: KeyDescriptor) =>
  ({ profile: 'webauthn-es256-v1', purpose: 'authority', commitmentHash, keyId: by.keyId, nonce: b64(32, 1), credentialId: by.credentialId, clientDataJSON: b64(24), authenticatorData: b64(37), signature: b64(64) }) as const;

type History = { founded: FoundedPublisher; chain: StoredAuthority[] };

/** A publisher founded on `founding`, then one epoch for each list of active keys. */
async function history(founding: KeyDescriptor, ...epochs: KeyDescriptor[][]): Promise<History> {
  const { publisher, authority, authorityHash } = await foundPublisher(founding.publicKey, decodeBase64Url(founding.credentialId), AT);
  const chain: StoredAuthority[] = [{ hash: authorityHash, certificate: { body: authority, approvals: [] } }];
  for (const activeKeys of epochs) {
    const body = { ...authority, epoch: chain.length, previous: chain.at(-1)!.hash, activeKeys };
    chain.push({ hash: await recordHash(body), certificate: { body, approvals: [approval(chain.at(-1)!.hash, founding)] } });
  }
  const later = chain.slice(1).map((a) => a.certificate);
  return { founded: { publisher, certificate: chain[0]!.certificate, ...(later.length > 0 ? { later } : {}), userHandle: b64(32, 5), displayLabel: '', credential: { label: '', transports: [] } }, chain };
}

async function held(store: StudioStore, h: History) {
  return value(await store.commitFoundedPublisher(h.founded, { project: 'new', label: '' }));
}

const sharedKey = (outcome: Parameters<typeof failure>[0]) => failure(outcome, 'conflict').conflict.reason;

/** A restore of `h` as a project of its own, as core's import builds one: its publisher, and the authorities given. */
function importOf(h: History, authorities: StoredAuthority[], selected = h.chain.at(-1)!.hash): ImportCommit {
  const id = newLocalId();
  const publisher: LocalPublisher = { publisherId: h.founded.publisher.publisherId, publisherHash: h.chain[0]!.certificate.body.publisherHash, displayLabel: '', userHandle: b64(32, 5), selectedAuthorityHash: selected, credentials: [] };
  return {
    target: { kind: 'new', metadata: { id, label: '', revision: 1, createdAt: AT, updatedAt: AT, selectedSnapshotHash: null } },
    publisher,
    publications: [],
    drafts: [],
    records: [{ hash: publisher.publisherHash, record: h.founded.publisher }],
    authorities,
    snapshots: [],
    receipt: { importReceiptId: newLocalId(), checksum: b64(32, 9), importedAt: AT, strategy: 'new', source: { projectId: id, revision: 1 }, renamedDrafts: [], receipts: [] },
  };
}

async function setup() {
  const env = environment();
  const store = await env.studio();
  const a = await key();
  const accountA = await held(store, await history(a));
  return { store, a, accountA };
}

const projectCount = async (store: StudioStore) => value(await store.listProjects()).length;

/** Takes one certificate out of the store's database behind its back: a gap no writer leaves. */
async function dropAuthority(factory: IDBFactory, hash: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = factory.open(STUDIO_DATABASE);
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('authorities', 'readwrite');
    tx.objectStore('authorities').delete(hash);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

describe('S1: an account here never shares a key with another', () => {
  test('two accounts that share no key are both held, each with its whole chain', async () => {
    const { store } = await setup();
    const b = await key();
    const b2 = await key();
    const accountB = await history(b, [b, b2]);
    const committed = await held(store, accountB);
    expect(committed.publisher.selectedAuthorityHash).toBe(accountB.chain[1]!.hash);
    expect(value(await store.getAuthority(accountB.chain[1]!.hash))?.certificate.body.epoch).toBe(1);
    expect(await projectCount(store)).toBe(2);
  });

  test('a second account whose later epoch names a held account’s key id, under another credential id, is refused whole', async () => {
    const { store, a } = await setup();
    const b = await key();
    const accountB = await history(b, [b, { ...a, credentialId: random(16) }]);
    expect(sharedKey(await store.commitFoundedPublisher(accountB.founded, { project: 'new', label: '' }))).toBe('shared-key');
    expect(await projectCount(store)).toBe(1);
    // A refusal at a later epoch keeps nothing of the account, its epoch 0 included (L4).
    expect(value(await store.getAuthority(accountB.chain[0]!.hash))).toBeNull();
  });

  test('a second account founded on another key labelled with a held passkey’s credential id is refused (M1)', async () => {
    const { store, a } = await setup();
    const spoof = await history(await key(a.credentialId));
    expect(sharedKey(await store.commitFoundedPublisher(spoof.founded, { project: 'new', label: '' }))).toBe('shared-key');
    expect(await projectCount(store)).toBe(1);
  });

  test('a later epoch that labels a key with a held passkey’s credential id is refused (review 33b’s later-epoch spoof)', async () => {
    const { store, a } = await setup();
    const b = await key();
    const spoof = await history(b, [b, await key(a.credentialId)]);
    expect(sharedKey(await store.commitFoundedPublisher(spoof.founded, { project: 'new', label: '' }))).toBe('shared-key');
    expect(await projectCount(store)).toBe(1);
  });

  test('a held account cannot take a longer history that names another account’s credential, and keeps the one it had', async () => {
    const { store, a } = await setup();
    const b = await key();
    const accountB = await history(b);
    const { projectId } = await held(store, accountB);
    const longer = await history(b, [b, await key(a.credentialId)]);
    const refused = await store.commitAuthority(projectId, { expectedRevision: 1, expectedAuthorityHash: accountB.chain[0]!.hash, authority: longer.chain[1]!, credentials: [], clearPending: false });
    expect(sharedKey(refused)).toBe('shared-key');
    const archive = value(await store.readArchive(projectId))!;
    expect(archive.publisher!.selectedAuthorityHash).toBe(accountB.chain[0]!.hash);
    expect(archive.authorities.map((x) => x.hash)).toEqual([accountB.chain[0]!.hash]);
  });

  test('a restore whose selected chain names a held account’s credential is refused', async () => {
    const { store, a } = await setup();
    const b = await key();
    const spoof = await history(b, [b, await key(a.credentialId)]);
    expect(sharedKey(await store.commitImport(importOf(spoof, spoof.chain)))).toBe('shared-key');
    expect(await projectCount(store)).toBe(1);
  });

  test('a side branch a restore stores counts only once it is selected', async () => {
    const { store, a } = await setup();
    const b = await key();
    const branch = await history(b, [b, await key(a.credentialId)]);
    // Selected: epoch 0. The branch that names A's credential is stored by hash beside it.
    const { projectId } = value(await store.commitImport(importOf(branch, branch.chain, branch.chain[0]!.hash)));
    expect(await projectCount(store)).toBe(2);
    const refused = await store.commitAuthority(projectId, { expectedRevision: 1, expectedAuthorityHash: branch.chain[0]!.hash, authority: branch.chain[1]!, credentials: [], clearPending: false });
    expect(sharedKey(refused)).toBe('shared-key');
  });

  test('an account’s own later epochs, which name its own keys again, pass', async () => {
    const { store } = await setup();
    const b = await key();
    const b2 = await key();
    const own = await history(b, [b, b2], [b2]);
    const { projectId } = await held(store, own);
    const archive = value(await store.readArchive(projectId))!;
    expect(archive.publisher!.selectedAuthorityHash).toBe(own.chain[2]!.hash);
  });

  test('Note B: a certificate missing from another account’s chain fails closed, so the keys of the epochs before it still count (build review 33)', async () => {
    const env = environment();
    const store = await env.studio();
    const [k0, k1, k2] = [await key(), await key(), await key()];
    // A: epoch 0 names K0 alone, epoch 1 K1, epoch 2 K1 and K2. With epoch 1's certificate gone, a walk back from epoch 2 never reaches K0.
    const accountA = await history(k0, [k1], [k1, k2]);
    await held(store, accountA);
    await dropAuthority(env.factory, accountA.chain[1]!.hash);
    const spoof = await history(await key(k0.credentialId));
    expect(sharedKey(await store.commitFoundedPublisher(spoof.founded, { project: 'new', label: '' }))).toBe('shared-key');
    expect(await projectCount(store)).toBe(1);
  });

  test('a removed account frees its keys for another', async () => {
    const { store, a, accountA } = await setup();
    const spoof = await history(await key(a.credentialId));
    expect(sharedKey(await store.commitFoundedPublisher(spoof.founded, { project: 'new', label: '' }))).toBe('shared-key');
    value(await store.deleteProject(accountA.projectId, accountA.projectRevision));
    expect((await held(store, spoof)).created).toBe(true);
  });
});
