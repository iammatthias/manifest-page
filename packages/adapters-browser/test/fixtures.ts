import { encodeBase64Url, foundPublisher, recordHash, snapshotHash, type PublicKey } from '@manifest/protocol';
import { expect } from 'bun:test';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { ChangeAnnouncement, DraftInput, FoundedPublisher, HashedRecord, HashedSnapshot, LocalId, Outcome, PublicationInput, StoreOptions } from '../src';
import { newLocalId, openCollection, openStudio, studioMigrationsV2 } from '../src';
import type { IdentityRow } from '../src/storage/local-data';

// Browsers provide IDBKeyRange globally; Bun does not.
globalThis.IDBKeyRange ??= IDBKeyRange;

/** Unwraps an ok outcome, failing the test with the outcome otherwise. */
export function value<T>(outcome: Outcome<T>): T {
  if (outcome.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(outcome)}`);
  return outcome.value;
}

export function failure<T, K extends Exclude<Outcome<T>['kind'], 'ok'>>(outcome: Outcome<T>, kind: K) {
  expect(outcome.kind).toBe(kind);
  return outcome as Extract<Outcome<T>, { kind: K }>;
}

export const b64 = (length: number, fill = 7) => encodeBase64Url(new Uint8Array(length).fill(fill));

/** A record under its real full hash, as the stores require. */
export const hashedRecord = async (record: HashedRecord['record']): Promise<HashedRecord> => ({ hash: await recordHash(record as never), record });

/** A stored snapshot under the real hash of its snapshot object. */
export const hashedSnapshot = async (stored: HashedSnapshot['stored']): Promise<HashedSnapshot> => ({ hash: await snapshotHash(stored.snapshot as never), stored });

/** Shape-valid synthetic data. Storage does not verify signatures, so the approval is not a real assertion. */
export async function founded(options: { bare?: boolean } = {}): Promise<FoundedPublisher> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const key: PublicKey = { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! };
  const createdAt = '2026-11-21T10:00:00.000Z';
  const { publisher, authority, authorityHash } = await foundPublisher(key, crypto.getRandomValues(new Uint8Array(16)), createdAt);
  const approval = {
    profile: 'webauthn-es256-v1',
    purpose: 'authority',
    commitmentHash: authorityHash,
    keyId: publisher.foundingKey.keyId,
    nonce: b64(32, 1),
    credentialId: publisher.foundingKey.credentialId,
    clientDataJSON: encodeBase64Url(new TextEncoder().encode('{"type":"webauthn.get"}')),
    authenticatorData: b64(37),
    signature: b64(64),
  } as const;
  return {
    publisher,
    certificate: { body: authority, approvals: options.bare ? [] : [approval] },
    userHandle: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    displayLabel: 'Night Shift Press',
    credential: { label: 'This Mac', transports: ['internal'] },
  };
}

export const publicationInput = (publicationId = b64(32, 3)): PublicationInput => ({
  publicationId,
  seed: b64(32, 4),
  title: 'Field Notes',
  description: 'A zine about walking.',
  branding: { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#AA3300', publisherMark: true },
  rssEnabled: false,
});

export const draftInput = (publicationId: string | null, id: LocalId = newLocalId(), markdown = '# Hello'): DraftInput => ({
  id,
  publicationId,
  title: 'Issue one',
  markdown,
  assetHashes: [],
});

/** A channel that records what a store announces. */
export function recorder() {
  const messages: ChangeAnnouncement[] = [];
  return { messages, channel: { postMessage: (message: ChangeAnnouncement) => void messages.push(message) } };
}

export function environment() {
  const factory = new IDBFactory();
  const announced = recorder();
  const options: StoreOptions = { factory, channel: announced.channel };
  return {
    factory,
    announced: announced.messages,
    options,
    studio: async (extra: StoreOptions = {}) => value(await openStudio({ ...options, ...extra })),
    collection: async (extra: StoreOptions = {}) => value(await openCollection({ ...options, ...extra })),
  };
}

/** A Studio with one founded publisher and one publication. `v2`: the version 2 database (studioMigrationsV2, STUDIO_DATABASE_2). */
export async function seeded(options: { v2?: boolean } = {}) {
  const env = environment();
  const store = await env.studio(options.v2 ? { migrations: studioMigrationsV2 } : {});
  const founding = value(await store.commitFoundedPublisher(await founded(), { project: 'new', label: 'Press' }));
  const project = store.project(founding.projectId);
  const publication = publicationInput();
  value(await project.savePublication(publication, null));
  return { ...env, store, project, projectId: founding.projectId, publicationId: publication.publicationId };
}

/** A shape-valid identity row at `serial`, with no closed publication. */
export const identityRowOf = (serial: number, closed: IdentityRow['closed'] = []): IdentityRow => ({ v: 3, serial, closed, passkey: 'unsupported', unread: null });
