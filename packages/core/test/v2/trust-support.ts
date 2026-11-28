// SYNTHETIC: software P-256 keys stand in for passkeys, and a synthetic PRF output per software credential stands in
// for a passkey's PRF (see ./support.ts and ./session.ts). Nothing here is device evidence. Helpers for the release
// review's value and merge findings (factory/reviews/release-review-2026-11-23.md).
import type { StudioStore } from '@manifest/adapters-browser';
import { encodeBase64Url, keyIdOf } from '@manifest/protocol';
import { deriveValueKey, encodeValueBody, ENVELOPE_BYTES, recordHash2, sealValue, valueMacInput, type EditionRecord2, type PointerContent, type Value } from '@manifest/protocol/v2';
import { decodeCbor, encodeCbor, type CborValue } from '../../../protocol/src/v2/cbor';
import { deflateRaw } from '../../../protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../../protocol/src/v2/dictionary';
import { FRAME_TAGS } from '../../../protocol/src/v2/frame';
import { inflateWithDictionary } from '../../../protocol/src/v2/pack';
import { appendLeaf } from '../../src/v2/state';
import { softwareCredentials } from '../software-credentials';
import { softwarePrfOutput } from './session';
import { commitWith, opened, publishNext2, read, v2World, type Browser2, type World2 } from './support';

export type Browser = (World2 | Browser2) & { store: StudioStore };
type Key = World2['authenticator'];

export const list = async (b: Browser) => (await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items;
export const titles = async (b: Browser) => (await list(b)).map((i) => i.title).sort();
export const itemOf = async (b: Browser, publicationId: string) => (await list(b)).find((i) => i.publicationId === publicationId);
export const copyOf = async (b: Browser) => (await b.data2('identity.read', { projectId: b.projectId })).passkey;
export const activeKeys = async (b: Browser) => (await b.data2('publisher.read', { projectId: b.projectId })).selectedAuthorityChain.at(-1)!.body.activeKeys.map((k) => k.keyId);
/**
 * The host's read of the passkey `b` was made with, which returned `bytes`: the key and the basis are set, then the bytes
 * are merged (DESIGN 32.16, MP2-227). `null`: a read whose bytes the host could not hand over, merged as null with no
 * new session.
 */
export const merge = (b: Browser, bytes: string | null) => (bytes === null ? bareMerge(b, null) : b.session.read(b.session.credentialId, bytes));
/** A bare `value.merge`, as page script can call it over the bridge: no read, no basis, under whatever session the host holds. */
export const bareMerge = (b: Browser, bytes: string | null) => b.call2('value.merge', { projectId: b.projectId, bytes });

/**
 * What a party that can write the passkey's value and holds no key makes of `value` (DESIGN 32.19): its body, behind the
 * 81 envelope bytes of the honest value `honest`. The tag no longer verifies, so a reader refuses it whole (`unvouched`).
 */
export const provided = async (honest: string, value: Value) => Buffer.concat([Buffer.from(honest, 'base64url').subarray(0, ENVELOPE_BYTES), await encodeValueBody(value)]).toString('base64url');

/**
 * `value` sealed under the synthetic key of the passkey `credentialId`, built on `previous` (base64url of a value name):
 * what a party that holds that passkey's key writes (DESIGN 32.19 part 6, theft by script running as Studio). Its heads
 * stand as its body says: proven by a proof that verifies, vouched where it lists `vouchers`, else unsigned input.
 */
export async function sealedBy(credentialId: string, value: Value, previous = new Uint8Array(32)) {
  const key = await deriveValueKey(await softwarePrfOutput(credentialId));
  const stream = await encodeValueBody(value);
  return encodeBase64Url(sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream));
}

/** A new publication with one published entry. */
export async function started(b: Browser, key: Key, title: string, entry: string) {
  const { projectRevision, publisher } = await b.data2('publisher.read', { projectId: b.projectId });
  const { publication } = await b.data2('publication.create', { projectId: b.projectId, expectedRevision: projectRevision, publisherId: publisher!.publisherId, title, description: '', branding: null });
  const { published } = await publishNext2(b, key, publication.publicationId, entry);
  return { publicationId: publication.publicationId, editionId: published.editionId };
}

/** The reader's status for a link `b` exports of an entry, or `refused` when Studio makes none. */
export async function linkStatus(b: Browser, publicationId: string, editionId: string) {
  const exported = await b.call2('link.export', { projectId: b.projectId, publicationId, editionId, outputFormat: 'url' });
  if (!exported.ok || !exported.data.url) return { status: 'refused' as const };
  return read(exported.data.url);
}

/** One tap on Sign (Studio's first share) when a sign is offered; a refusal is an answer too. */
export async function signTap(b: Browser, key: Key, publicationId: string) {
  const prepared = await b.call2('publication.prepareSign', { projectId: b.projectId, publicationId });
  if (prepared.ok && prepared.data.ceremony) await commitWith(b, key, prepared.data.ceremony).catch(() => null);
}

/** One ordinary publish of a new entry; null when Studio refuses it. */
export const publishOrRefuse = (b: Browser, key: Key, publicationId: string, text: string) =>
  publishNext2(b, key, publicationId, text).then(
    (r) => r.published,
    () => null,
  );

// ---- Hand-made values: the CBOR body edited directly, so no encoder check runs ----

/**
 * The value body [frame, publications, closed, content] of the honest value `bytes` (base64url) on the passkey
 * `credentialId`. The value is opened by the one reader first (32.19 part 4: no helper decodes past an unverified tag).
 */
export async function bodyOf(bytes: string, credentialId: string) {
  await opened(bytes, credentialId);
  return decodeCbor(inflateWithDictionary(Buffer.from(bytes, 'base64url').subarray(ENVELOPE_BYTES), 8_388_608), { maxDepth: 10, maxItems: 1 << 24, tags: FRAME_TAGS }) as CborValue[][];
}
/** `body` behind the envelope of the honest value `honest`, as a party with no key writes it: the tag does not verify. */
export const bytesOfBody = (body: CborValue, honest: string) => {
  const deflated = deflateRaw(encodeCbor(body), DICTIONARY_1);
  return Buffer.concat([Buffer.from(honest, 'base64url').subarray(0, ENVELOPE_BYTES), deflated]).toString('base64url');
};

/** The honest value `bytes` on `credentialId` with publication row `index`'s head revision set to `revision` and its proof removed, by a party with no key. */
export async function withHeadRevision(bytes: string, credentialId: string, index: number, revision: number) {
  const body = await bodyOf(bytes, credentialId);
  const row = body[1]![index] as CborValue[];
  (row[0] as CborValue[])[0] = revision;
  row[3] = null;
  return bytesOfBody(body, bytes);
}

/** Row index of a publication in a value (rows are in publication id order). */
export const rowOf = (value: Value, publicationId: string) => value.publications.findIndex((p) => p.publication.publication.publicationId === publicationId);

/**
 * `value` with one more entry appended to `publicationId` by someone holding no key: a new document,
 * an unsigned head over the longer tree. Needs the value to carry the publication's whole run.
 */
export async function planted(value: Value, publicationId: string, title: string) {
  const at = rowOf(value, publicationId);
  const p = value.publications[at]!;
  const run = p.publication.editions!;
  const document = { ...(value.content.find((c) => c.kind === 'document') as object), html: `<p>${title}</p>` } as PointerContent;
  const edition: EditionRecord2 = {
    v: 1,
    kind: 'edition',
    publisherId: p.publication.publication.publisherId,
    publicationId,
    sequence: p.publication.size + 1,
    previous: p.publication.last,
    title,
    createdAt: new Date(Date.parse(p.createdAt) + 1000).toISOString(),
    publicationHash: await recordHash2(p.publication.publication),
    documentHash: await recordHash2(document as never),
    assetHashes: [],
    sourceHash: null,
  };
  const editionId = await recordHash2(edition);
  const appended = await appendLeaf(p.publication.size, p.publication.peaks, editionId);
  const publication = { ...p.publication, size: appended.size, last: editionId, peaks: appended.edge, editions: { ...run, records: [...run.records, edition] } };
  const publications = value.publications.map((q, i) => (i === at ? { ...q, createdAt: edition.createdAt, proof: null, publication } : q));
  return { value: { ...value, publications, content: [...value.content, document] }, editionId };
}

// ---- Key histories ----

/** The guard publisher.addCredential and publisher.retireCredential take. */
export async function guard(w: World2) {
  const read = await w.data('publisher.read', { projectId: w.projectId });
  return { projectId: w.projectId, publisherId: w.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash };
}

/** A world whose founding key K1 is joined by K2 (epoch 1). This browser still signs with K1. */
export async function twoKeys() {
  const credentials = softwareCredentials();
  const w = await v2World({ host: { credentials: credentials.port } });
  await credentials.adopt(w.authenticator);
  const k1 = w.authenticator;
  const k1Id = await keyIdOf(k1.publicKey);
  const added = await w.call('publisher.addCredential', { ...(await guard(w)), label: 'Phone' });
  if (!added.ok) throw new Error(JSON.stringify(added.error));
  const k2Id = added.data.authorityChain.at(-1)!.body.activeKeys.find((k) => k.keyId !== k1Id)!.keyId;
  return { w, credentials, k1, k1Id, k2: credentials.device(k2Id)!, k2Id };
}

/** publisher.retireCredential of `keyId` in `w`. */
export async function retire(w: World2, keyId: string) {
  const retired = await w.call('publisher.retireCredential', { ...(await guard(w)), keyId });
  if (!retired.ok) throw new Error(JSON.stringify(retired.error));
}
