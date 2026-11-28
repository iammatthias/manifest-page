// SOFTWARE-KEY FIXTURES: a small builder for signed bundles in regression tests. Every signature
// comes from test/software-authenticator.ts and proves protocol behavior, never a passkey ceremony.
import {
  assembleBundle,
  compareDigests,
  encodeBundleJson,
  foundPublisher,
  inspectBundle,
  keyIdOf,
  prepareSnapshot,
  publicationIdOf,
  recordHash,
  type AssetRecord,
  type AuthorityCertificate,
  type Bundle,
  type ContentRecord,
  type DocumentRecord,
  type EditionRecord,
  type InspectOptions,
  type KeyDescriptor,
  type ManifestRecord,
  type PublicationListing,
  type PublicationRecord,
  type SourceRecord,
} from '../src';
import { encodeBase64Url } from '../src/base64url';
import { PROFILE, softwareAuthenticator, type SoftwareAuthenticator } from './software-authenticator';

export const AT = '2026-11-21T12:00:00.000Z';

export type Signer = { authenticator: SoftwareAuthenticator; key: KeyDescriptor };

export async function signer(): Promise<Signer> {
  const authenticator = await softwareAuthenticator();
  const key = {
    keyId: await keyIdOf(authenticator.publicKey),
    credentialId: encodeBase64Url(authenticator.credentialId),
    publicKey: authenticator.publicKey,
  };
  return { authenticator, key };
}

export async function world() {
  const s = await signer();
  const { publisher, authority, authorityHash } = await foundPublisher(s.authenticator.publicKey, s.authenticator.credentialId, AT);
  const prove = (purpose: 'authority' | 'key-accept' | 'snapshot', commitment: string) => s.authenticator.prove(purpose, commitment, s.key.keyId);
  const chain: AuthorityCertificate[] = [{ body: authority, approvals: [await prove('authority', authorityHash)] }];

  const publication = async (fill = 7, overrides: Partial<PublicationRecord> = {}): Promise<PublicationRecord> => {
    const seed = encodeBase64Url(new Uint8Array(32).fill(fill));
    return {
      v: 1,
      kind: 'publication',
      publisherId: publisher.publisherId,
      publicationId: await publicationIdOf(publisher.publisherId, seed),
      seed,
      revision: 1,
      previous: null,
      title: 'Regression Journal',
      description: '',
      branding: { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#112233', publisherMark: true },
      rssEnabled: false,
      ...overrides,
    };
  };
  const document = (html: string): DocumentRecord => ({ v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html });
  const source = (text: string): SourceRecord => ({ v: 1, kind: 'source', mediaType: 'text/markdown', dialect: 'manifest-markdown/1', text });
  /** A fake raster: the protocol never decodes pixels, only the declared size. */
  const asset = (unique: number, edge = 1024): AssetRecord => {
    const data = new Uint8Array(16).fill(unique);
    return { v: 1, kind: 'asset', mediaType: 'image/png', width: edge, height: edge, byteLength: data.length, data: encodeBase64Url(data) };
  };
  const edition = async (
    config: PublicationRecord,
    title: string,
    doc: DocumentRecord | SourceRecord,
    assets: AssetRecord[] = [],
    overrides: Partial<EditionRecord> = {},
  ): Promise<EditionRecord> => ({
    v: 1,
    kind: 'edition',
    publisherId: publisher.publisherId,
    publicationId: config.publicationId,
    sequence: 1,
    previous: null,
    title,
    createdAt: AT,
    publicationHash: await recordHash(config),
    documentHash: await recordHash(doc),
    assetHashes: (await Promise.all(assets.map(recordHash))).sort(compareDigests),
    sourceHash: null,
    ...overrides,
  });
  const listing = async (config: PublicationRecord, editions: EditionRecord[]): Promise<PublicationListing> => ({
    publicationId: config.publicationId,
    publicationHash: await recordHash(config),
    head: null,
    editions: await Promise.all(
      editions.map(async (e) => ({ editionHash: await recordHash(e), sequence: e.sequence, title: e.title, createdAt: e.createdAt })),
    ),
  });
  const manifest = (publications: PublicationListing[]): ManifestRecord => ({
    v: 1,
    kind: 'manifest',
    publisherId: publisher.publisherId,
    createdAt: AT,
    publications,
    featuredEdition: null,
  });
  const build = async (catalog: ManifestRecord, records: ContentRecord[], authorityChain = chain): Promise<Bundle> => {
    const prepared = await prepareSnapshot({ publisher, manifest: catalog, records, authorityChain, sequence: 1, previous: null, createdAt: AT });
    return assembleBundle(prepared, await prove('snapshot', prepared.snapshotHash));
  };
  return { s, publisher, chain, prove, publication, document, source, asset, edition, listing, manifest, build };
}

/** The bundle without the given records, as a sparse share would carry it. */
export const without = (bundle: Bundle, ...omit: ContentRecord[]): Bundle => ({
  ...bundle,
  records: bundle.records.filter(({ record }) => !omit.includes(record)),
});

export const cacheOf = (bundle: Bundle) => new Map(bundle.records.map(({ hash, record }) => [hash, structuredClone(record)]));

export const indexOf = (bundle: Bundle, record: ContentRecord) => bundle.records.findIndex((entry) => entry.record === record);

export const inspect = (bundle: Bundle, options: Omit<InspectOptions, 'profile'> = {}) =>
  inspectBundle({ form: 'json', bytes: encodeBundleJson(bundle) }, { profile: PROFILE, ...options });
