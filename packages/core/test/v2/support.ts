// SYNTHETIC signer: see ../software-authenticator.ts. Every key here is a WebCrypto P-256 key in
// this process standing in for a passkey, and every "ceremony" is that key signing the challenge
// core prepared. Nothing here is evidence of a real passkey, provider, picker, large blob or sync.
// Helpers for format 2 worlds over the real browser adapter with its version 2 stores.
import { openStudio, studioMigrationsV2, type StudioStore } from '@manifest/adapters-browser';
import { encodeBase64Url, type ChallengeInput } from '@manifest/protocol';
import { closeCommitment, deriveValueKey, epochZeroHash, headCommitment, inspectLink, openValue, type Head, type LinkInspection, type WebAuthnProof2 } from '@manifest/protocol/v2';
import { IDBFactory } from 'fake-indexeddb';
import { AuthorService, type ApiError, type AuthorServiceDeps, type Ceremony, type HeadCeremony, type DataOf2, type OperationName2, type ParamsOf2 } from '../../src';
import { inertLinkPolicy } from '../../src/v2/link';
import type { Unsigned } from '../../src/v2/unsigned';
import { pngAsset } from '../images';
import { PROFILE, type SoftwareAuthenticator } from '../software-authenticator';
import { conform, world, type Options, type World } from '../harness';
import { softwarePrfOutput, softwareSession, type SoftwareSession } from './session';

/** Core never asks Host.signer on version 2: a world whose signer is called fails loudly. */
const noSigner: AuthorServiceDeps['signer'] = async () => {
  throw new Error('core called Host.signer on version 2');
};

/** What every synthetic passkey offers to store unless a test says otherwise: Studio's first offer (MP2-193 rule 4). */
export const OFFER = 131_072;

/** DESIGN 31: what a head ceremony of `b` commits to, `head` under epoch 0 of its key history. */
export async function commitmentOf(b: Pick<Side, 'data2' | 'projectId'>, head: Head) {
  const { selectedAuthorityChain } = await b.data2('publisher.read', { projectId: b.projectId });
  return headCommitment(await epochZeroHash(selectedAuthorityChain as never), head);
}

/** MP2-212: what a close of `publicationId` by `b` commits to, its identity under `b`'s key history. */
export async function closeCommitmentOf(b: Pick<Side, 'data2' | 'projectId'>, publicationId: string) {
  const { selectedAuthorityChain } = await b.data2('publisher.read', { projectId: b.projectId });
  return closeCommitment(selectedAuthorityChain as never, publicationId);
}

/** A format 2 world founded as Studio's gate founds it: epoch 0 with no approval (DESIGN 24.12). */
/**
 * A format 2 world founded as Studio's gate founds it: epoch 0 with no approval (DESIGN 24.12). It has the software session of
 * a browser whose passkey was just made and returned its key (32.19 part 5): the passkey holds nothing, and that is the basis.
 */
export async function v2World(options: Omit<Options, 'format'> = {}) {
  const session = softwareSession();
  const w = await world({ bareFounding: true, ...options, format: 2, host: { signer: noSigner, pointerBudget: OFFER, session: session.port, ...options.host } });
  const credentialId = encodeBase64Url(w.authenticator.credentialId);
  const side = Object.assign(w, { session: hostSession(w, session, credentialId) });
  await side.session.read(credentialId, null);
  return side;
}
export type World2 = Awaited<ReturnType<typeof v2World>>;

/** The host's side of a browser's session: the passkey read, the basis, a lapse, and the tap that seals. */
export type HostSession = SoftwareSession & {
  /** The host's own `get()` with a read on `credentialId`, which returned `bytes` (null: the passkey holds nothing): the key and the basis are set, then the bytes are merged. `variant`: a device that derives another key. */
  read(credentialId: string, bytes: string | null, variant?: string): Promise<MergeResponse>;
  /** The passkey a bare `merge` of this browser reads: the one it was made with. */
  credentialId: string;
};

/** What `value.merge` answers. */
export type MergeResponse = { ok: true; data: DataOf2['value.merge'] } | { ok: false; error: ApiError };
/** A browser's calls, untyped here so the session's type does not depend on the browser's own. */
type Caller = { projectId: string; call2(operation: string, params: object): Promise<unknown>; data2(operation: string, params: object): Promise<unknown> };

function hostSession(caller: object, session: SoftwareSession, credentialId: string): HostSession {
  const b = caller as Caller;
  return Object.assign(session, {
    credentialId,
    async read(id: string, bytes: string | null, variant = '') {
      const { selectedAuthorityChain } = (await b.data2('publisher.read', { projectId: b.projectId })) as { selectedAuthorityChain: unknown };
      // A passkey the key history does not name active is still read: core then refuses its value as `passkey-retired`.
      const raw = bytes === null ? null : Uint8Array.from(Buffer.from(bytes, 'base64url'));
      // The host knows which key answered by verifying the read's assertion against the key history it holds, or, in a
      // browser that does not hold that passkey's epoch yet, against the history the value carries (32.19 part 4). Here
      // the credential id stands in for the assertion's verification.
      const named = (chain: Array<{ body: { activeKeys: Array<{ keyId: string; credentialId: string }> } }>) => chain.flatMap((c) => c.body.activeKeys).find((k) => k.credentialId === id)?.keyId ?? null;
      const keyId = named(selectedAuthorityChain as never) ?? (raw && (await carriedKey(raw, id, variant))) ?? '';
      await session.hold(id, keyId, raw, variant);
      return (await b.call2('value.merge', { projectId: b.projectId, bytes: bytes ?? '' })) as MergeResponse;
    },
  });
}

/** The key id the value `bytes` names for `credentialId` in its own key history, when it opens under that passkey's key. */
async function carriedKey(bytes: Uint8Array, credentialId: string, variant: string) {
  const result = await openValue(bytes, { profile: PROFILE, held: null, key: await deriveValueKey(await softwarePrfOutput(credentialId, variant)), readBy: (active) => active.find((k) => k.credentialId === credentialId)?.keyId ?? null });
  return result.ok ? result.authorizedBy : null;
}

/** A reader's verdict on a link URL, with the inert policy. */
export const read = (url: string): Promise<LinkInspection> => inspectLink({ form: 'url', url }, { profile: PROFILE, contentPolicy: inertLinkPolicy, now: Date.now() });

export async function readable(url: string) {
  const inspection = await read(url);
  if (inspection.status !== 'verified') throw new Error(`expected a verified link, got ${inspection.status}: ${inspection.status === 'rejected' || inspection.status === 'content-rejected' ? inspection.error.message : 'expired'}`);
  return inspection.verified;
}

/** The format 2 call helpers over a service on `store`; every call is checked against the version 2 overlay. */
export function over2(store: StudioStore, deps: Omit<AuthorServiceDeps, 'store' | 'format' | 'signer'>, projectId = '', credentialId = '') {
  // Every browser has a session port, and none has read its passkey yet: a write is `read-needed` until `session.read`.
  const software = softwareSession();
  const service = new AuthorService({ session: software.port, ...deps, signer: noSigner, store, format: 2 });
  async function call2<Op extends OperationName2>(operation: Op, params: ParamsOf2<Op>, requestId: string = crypto.randomUUID()) {
    const request = { apiVersion: 1 as const, operation, requestId, params };
    const response = await service.call2(request);
    conform(operation, request, response, 2);
    return response;
  }
  async function data2<Op extends OperationName2>(operation: Op, params: ParamsOf2<Op>, requestId?: string): Promise<DataOf2[Op]> {
    const response = await call2(operation, params, requestId);
    if (!response.ok) throw new Error(`${operation} failed: ${JSON.stringify(response.error)}`);
    return response.data;
  }
  async function error2<Op extends OperationName2>(operation: Op, params: ParamsOf2<Op>, requestId?: string): Promise<ApiError> {
    const response = await call2(operation, params, requestId);
    if (response.ok) throw new Error(`${operation} unexpectedly succeeded`);
    return response.error;
  }
  const side = { store, service, projectId, call2, data2, error2 };
  return Object.assign(side, { session: hostSession(side, software, credentialId) });
}

export type Browser2 = ReturnType<typeof over2>;
/** Anything with the format 2 call helpers and a project: a world, or a second browser. */
export type Side = Pick<Browser2, 'call2' | 'data2' | 'error2' | 'projectId'>;

/** The prepares that answer `unsigned` and `accept` in place of a ceremony (DESIGN 29.3 item 4). */
const SIGNING_PREPARES: ReadonlySet<string> = new Set(['edition.prepare', 'edition.prepareDelete', 'publication.prepareSign', 'value.prepareSave']);

/**
 * `b` as a caller that shows the person what a prepare lists as unsigned and has them accept it:
 * each such prepare is made again with `acceptUnsigned`, and what was listed is kept in `shown`, in
 * order, for the test to check. Without it, `b` accepts nothing, as a caller that shows nothing must.
 */
export function accepting<S extends Side>(b: S): S & { shown: Unsigned[] } {
  const shown: Unsigned[] = [];
  const call2 = (async (operation: OperationName2, params: never, requestId?: string) => {
    const response = await b.call2(operation, params, requestId);
    if (!SIGNING_PREPARES.has(operation) || !response.ok) return response;
    const data = response.data as { unsigned?: Unsigned; accept?: string };
    if (data.accept === undefined) return response;
    shown.push(data.unsigned!);
    return b.call2(operation, { ...(params as object), acceptUnsigned: data.accept } as never, requestId && `${requestId}-accepted`);
  }) as S['call2'];
  const data2 = (async (operation: OperationName2, params: never, requestId?: string) => {
    const response = await call2(operation, params, requestId);
    if (!response.ok) throw new Error(`${operation} failed: ${JSON.stringify(response.error)}`);
    return response.data;
  }) as S['data2'];
  return Object.assign(Object.create(Object.getPrototypeOf(b)), b, { call2, data2, shown });
}

/** A version 2 store over `factory`, or a fresh one. */
export async function openV2(factory: IDBFactory = new IDBFactory(), now?: () => string) {
  const opened = await openStudio({ factory, channel: null, migrations: studioMigrationsV2, ...(now ? { now } : {}) });
  if (opened.kind !== 'ok') throw new Error('store did not open');
  return opened.value;
}

/**
 * A second browser of the same author: its own store, holding only the publisher (the identity
 * passkey syncs, nothing else does), and its own service. It shares the world's clock, and its host
 * offers `pointerBudget` (OFFER unless given).
 */
export async function secondBrowser(w: World | World2, host: Pick<AuthorServiceDeps, 'pointerBudget'> = {}): Promise<Browser2> {
  const store = await openV2(new IDBFactory(), w.now);
  const founded = await store.commitFoundedPublisher(w.founded, { project: 'new', label: 'Press' });
  if (founded.kind !== 'ok') throw new Error('the second browser could not take the publisher');
  return over2(store, { profile: PROFILE, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, now: w.now, random: w.random, pointerBudget: OFFER, ...host }, founded.value.projectId, encodeBase64Url(w.authenticator.credentialId));
}

/** The tap: `key` signs exactly the challenge core prepared. A save signs nothing. */
export async function perform(key: SoftwareAuthenticator, ceremony: HeadCeremony): Promise<WebAuthnProof2>;
export async function perform(key: SoftwareAuthenticator, ceremony: Ceremony): Promise<WebAuthnProof2 | null>;
export async function perform(key: SoftwareAuthenticator, ceremony: Ceremony): Promise<WebAuthnProof2 | null> {
  return ceremony.input === null ? null : ((await key.prove(ceremony.input as unknown as ChallengeInput)) as unknown as WebAuthnProof2);
}

/**
 * What each synthetic passkey's large blob holds, by credential id: the value sealed at the tap of
 * the last ceremony committed with `written: true`. It stands in for the passkey's storage, and for
 * the provider's sync between browsers. Every write is counted, so a test can say how many prompts wrote.
 */
export const blobs = new Map<string, string>();

type Sealing = Side & { session?: HostSession };

/**
 * The tap's write, as the host makes it: the prepared write is sealed under the session's key
 * (32.18 N1), the passkey takes it when `written` is true, and the session's basis moves or the
 * session ends. Returns the sealed value, or null when the ceremony carries no write.
 */
export async function tapWrite(b: Sealing, ceremony: Ceremony, written: boolean | null, committed = true): Promise<string | null> {
  if (ceremony.write === null || !b.session) return null;
  const sealed = await b.session.seal(ceremony.write);
  if (written === true) blobs.set(ceremony.credentialId, sealed);
  b.session.noteWrite(ceremony.write, written, committed);
  return sealed;
}

/** Performs and commits a sign or save ceremony. */
export async function commitWith(b: Sealing, key: SoftwareAuthenticator, ceremony: Ceremony, written: boolean | null = true) {
  const committed = await b.data2('ceremony.commit', { projectId: b.projectId, ceremonyId: ceremony.ceremonyId, proof: await perform(key, ceremony), written });
  await tapWrite(b, ceremony, written);
  return committed;
}

/**
 * Deletes a published entry (MP2-216): the one ceremony that signs the head naming it and writes the
 * value, committed. An entry no signature covers has no ceremony; edition.delete drops it with no prompt.
 */
export async function deleteEntry(b: Side, key: SoftwareAuthenticator, publicationId: string, editionId: string, written: boolean | null = true) {
  const prepared = await b.data2('edition.prepareDelete', { projectId: b.projectId, publicationId, editionId });
  if ('accept' in prepared) throw new Error(`the delete lists unsigned input: ${JSON.stringify(prepared.unsigned)}`);
  if (prepared.ceremony === null) return b.data2('edition.delete', { projectId: b.projectId, publicationId, editionId });
  return commitWith(b, key, prepared.ceremony, written);
}

export async function prepare2(b: Side, draftId: string, options: { outputFormat?: 'url' | 'file'; includeSource?: boolean } = {}) {
  const { draft } = await b.data2('draft.read', { projectId: b.projectId, draftId });
  return b.data2('edition.prepare', { projectId: b.projectId, draftId, expectedRevision: draft.revision, includeSource: options.includeSource ?? false, outputFormat: options.outputFormat ?? 'url' });
}

/** A publishable preparation, with its ceremony. */
export async function ready2(b: Side, draftId: string, options: Parameters<typeof prepare2>[2] = {}) {
  const prepared = await prepare2(b, draftId, options);
  if (prepared.state === 'blocked') throw new Error(`preparation blocked: ${JSON.stringify(prepared.diagnostics)}`);
  if (prepared.state === 'unsigned') throw new Error(`preparation lists unsigned input: ${JSON.stringify(prepared.unsigned)}`);
  return prepared;
}

/** One publish ceremony: prepare, `key` signs, publish. */
export async function publishPrepared(b: Sealing, key: SoftwareAuthenticator, prepared: { preparationId: string; ceremony: HeadCeremony }, written: boolean | null = true, requestId?: string) {
  const published = await b.data2('edition.publish', { projectId: b.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written }, requestId);
  await tapWrite(b, prepared.ceremony, written);
  return published;
}

/** Writes the draft's next text and publishes it with `key`; returns the published result. */
export async function publishText(b: Side, key: SoftwareAuthenticator, draftId: string, title: string, markdown = `# ${title}\n\nText of ${title}.`, written: boolean | null = true) {
  const { draft } = await b.data2('draft.read', { projectId: b.projectId, draftId });
  await b.data2('draft.write', { projectId: b.projectId, draftId, expectedRevision: draft.revision, title, markdown });
  return publishPrepared(b, key, await ready2(b, draftId), written);
}

/** Writes and publishes the next edition with a new draft. */
export async function publishNext2(b: Side, key: SoftwareAuthenticator, publicationId: string, text: string, written: boolean | null = true) {
  const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId, expectedRevision: revision, title: text, markdown: `# ${text}\n\n${text}.` });
  const prepared = await ready2(b, draft.id);
  return { prepared, published: await publishPrepared(b, key, prepared, written) };
}

/** The host's read of the passkey `key` in `b`, which returns what its blob holds now (nothing yet: an empty passkey). */
export const readPasskey = (b: Side & { session: HostSession }, key: SoftwareAuthenticator) => b.session.read(encodeBase64Url(key.credentialId), blobOf(key));

/** What the identity passkey's large blob holds now. */
export const identityBlob = (w: World | World2) => blobs.get(encodeBase64Url(w.authenticator.credentialId)) ?? null;
export const blobOf = (key: SoftwareAuthenticator) => blobs.get(encodeBase64Url(key.credentialId)) ?? null;

/** The value a passkey's blob holds, opened by the protocol's one reader under that passkey's synthetic key. `credentialId`: the passkey it was written to. */
export async function opened(blob: string | null, credentialId: string) {
  const bytes = Uint8Array.from(Buffer.from(blob ?? fail('no value was written'), 'base64url'));
  const result = await openValue(bytes, { profile: PROFILE, held: null, key: await deriveValueKey(await softwarePrfOutput(credentialId)), readBy: (active) => active.find((k) => k.credentialId === credentialId)?.keyId ?? null });
  return result.ok ? result.value : fail(`the value does not open: ${result.refusal}`);
}
/**
 * What a ceremony's prepared write would be once sealed, opened: for a test that inspects what a write carries without
 * the tap. Sealing changes nothing in the session, and nothing is stored.
 */
export async function preparedValue(b: { session: HostSession }, ceremony: Ceremony) {
  if (ceremony.write === null) return fail('the ceremony carries no write');
  return opened(await b.session.seal(ceremony.write), ceremony.credentialId);
}

/**
 * DESIGN 33.8: account B, published in a browser of its own with one image, then restored into the store
 * `raw` serves as a project of its own (as main's bridge allowed, N7, and as unit 6's login adds one).
 * Returns that project, B's publication, and the hash of every record and certificate B holds, by kind.
 */
export async function restoredAccount(raw: AuthorService) {
  const b = await v2World();
  const { publicationId } = await b.publication('Other');
  const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId, expectedRevision: revision, title: 'B1', markdown: '# B1' });
  const image = await pngAsset(24, 16);
  const markdown = `# B1\n\n![A hill](asset:${image.hash})\n`;
  await b.data2('asset.attach', { projectId: b.projectId, draftId: draft.id, expectedRevision: draft.revision, markdown, alt: 'A hill', asset: image.asset });
  const { editionId } = await publishPrepared(b, b.authenticator, await ready2(b, draft.id));
  const { publisher, selectedAuthorityChain, projectRevision } = await b.data2('publisher.read', { projectId: b.projectId });
  const { bytes } = await b.data2('project.export', { projectId: b.projectId, expectedRevision: projectRevision });
  const call = async (params: object) => (await raw.call({ apiVersion: 1, operation: 'project.import', requestId: crypto.randomUUID(), params })) as { ok: boolean; data?: { summary: { previewDigest: string }; projectId: string }; error?: unknown };
  const importing = { bytes, destinationProjectId: null, expectedRevision: 0, strategy: 'new' };
  const preview = await call({ ...importing, mode: 'preview', previewDigest: null });
  const applied = await call({ ...importing, mode: 'apply', previewDigest: preview.data?.summary.previewDigest });
  if (!applied.ok) throw new Error(`the restore failed: ${JSON.stringify(applied.error)}`);
  const stored = await b.store.getRecord(editionId);
  const edition = stored.kind === 'ok' && stored.value ? (stored.value.record as unknown as { documentHash: string; publicationHash: string }) : fail('no edition');
  return {
    projectId: applied.data!.projectId,
    publisherId: publisher!.publisherId,
    publicationId,
    records: { publisher: publisher!.publisherHash, edition: editionId, document: edition.documentHash, publication: edition.publicationHash, asset: image.hash },
    authority: selectedAuthorityChain.length === 1 ? publisher!.selectedAuthorityHash : fail('one epoch'),
  };
}

/** The value the identity passkey of `w` holds now, opened under that passkey's synthetic key. */
export const identityValue =(w: World | World2) => opened(identityBlob(w), encodeBase64Url(w.authenticator.credentialId));
/** The value the passkey `key` holds now, opened under its synthetic key. */
export const keyValue = (key: SoftwareAuthenticator) => opened(blobOf(key), encodeBase64Url(key.credentialId));
const fail = (message: string): never => {
  throw new Error(message);
};
