import { decodeBase64Url, encodeBase64Url } from './base64url';
import type { AssetRecord2 } from './treatment';
import { canonicalize, type JsonValue } from './json';

export type Digest = string;

export type PublicKey = { alg: 'ES256'; crv: 'P-256'; x: string; y: string };

export type KeyDescriptor = { keyId: Digest; credentialId: string; publicKey: PublicKey };

export type PublisherRecord = {
  v: 1;
  kind: 'publisher';
  publisherId: Digest;
  foundingKey: KeyDescriptor;
  createdAt: string;
};

export type AuthorityRecord = {
  v: 1;
  kind: 'authority';
  publisherId: Digest;
  publisherHash: Digest;
  epoch: number;
  previous: Digest | null;
  activeKeys: KeyDescriptor[];
  createdAt: string;
};

export type ProofPurpose = 'authority' | 'key-accept' | 'snapshot';

export type WebAuthnProof = {
  profile: 'webauthn-es256-v1';
  purpose: ProofPurpose;
  commitmentHash: Digest;
  keyId: Digest;
  nonce: string;
  credentialId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
};

export type AuthorityCertificate = { body: AuthorityRecord; approvals: WebAuthnProof[] };

export type Timestamp = string;

/**
 * The branding catalog: MP-CNT-006 as widened by factory/protocol-v2/DESIGN.md section 28. Each
 * list starts with the spec's own values in the spec's order.
 */
export const GROUND_NAMES = ['paper', 'night', 'newsprint', 'wheat', 'sage', 'mist', 'clay', 'dusk', 'deep', 'ember'] as const;
export const TYPEFACE_NAMES = ['serif', 'sans', 'mono', 'display', 'book', 'gazette'] as const;
export const LAYOUT_NAMES = ['column', 'folio', 'broadsheet', 'margin', 'cover', 'chapbook', 'card', 'letter'] as const;
/** An uppercase six-digit RGB colour, `^#[0-9A-F]{6}$`. */
export type Colour = `#${string}`;

export type Branding = {
  version: 1;
  /** A named ground, or the ground's own colour. */
  palette: (typeof GROUND_NAMES)[number] | Colour;
  typeface: (typeof TYPEFACE_NAMES)[number];
  layout: (typeof LAYOUT_NAMES)[number];
  accent: string;
  publisherMark: boolean;
};

export type PublicationRecord = {
  v: 1;
  kind: 'publication';
  publisherId: Digest;
  publicationId: Digest;
  seed: string;
  revision: number;
  previous: Digest | null;
  title: string;
  description: string;
  branding: Branding;
  /** Absent means disabled. Absence is kept, never filled in, because it is part of the signed bytes. */
  rssEnabled?: boolean;
};

export type DocumentRecord = {
  v: 1;
  kind: 'document';
  mediaType: 'text/html';
  policy: 'manifest-html/1';
  html: string;
};

export type SourceRecord = {
  v: 1;
  kind: 'source';
  mediaType: 'text/markdown';
  dialect: 'manifest-markdown/1';
  text: string;
};

/** A version 1 asset: drawn as it is (a photo). */
export type AssetRecord1 = {
  v: 1;
  kind: 'asset';
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  byteLength: number;
  data: string;
};

/** Any asset. Version 2 says how it is drawn (treatment.ts, DESIGN.md section 25). */
export type AssetRecord = AssetRecord1 | AssetRecord2;

export type EditionRecord = {
  v: 1;
  kind: 'edition';
  publisherId: Digest;
  publicationId: Digest;
  sequence: number;
  previous: Digest | null;
  title: string;
  createdAt: Timestamp;
  publicationHash: Digest;
  documentHash: Digest;
  assetHashes: Digest[];
  sourceHash: Digest | null;
};

export type EditionListing = { editionHash: Digest; sequence: number; title: string; createdAt: Timestamp };

export type PublicationListing = {
  publicationId: Digest;
  publicationHash: Digest;
  head: Digest | null;
  editions: EditionListing[];
};

export type ManifestRecord = {
  v: 1;
  kind: 'manifest';
  publisherId: Digest;
  createdAt: Timestamp;
  publications: PublicationListing[];
  featuredEdition: Digest | null;
};

/** The records that may be Merkle leaves. Authority records sit outside the tree. */
export type ContentRecord =
  | PublisherRecord
  | PublicationRecord
  | DocumentRecord
  | SourceRecord
  | AssetRecord
  | EditionRecord
  | ManifestRecord;

export type ContentKind = ContentRecord['kind'];

export type RecordOfKind<K extends ContentKind> = Extract<ContentRecord, { kind: K }>;

export type Snapshot = {
  v: 1;
  kind: 'snapshot';
  publisherId: Digest;
  publisherHash: Digest;
  authorityHash: Digest;
  manifestHash: Digest;
  treeRoot: Digest;
  leafCount: number;
  sequence: number;
  previous: Digest | null;
  createdAt: Timestamp;
};

export type InclusionProof = { index: number; siblings: Digest[] };

export type RecordEntry = { hash: Digest; record: ContentRecord; proof: InclusionProof };

export type Bundle = {
  v: 1;
  kind: 'bundle';
  snapshot: Snapshot;
  authorization: WebAuthnProof;
  authorityChain: AuthorityCertificate[];
  records: RecordEntry[];
};

export type ChallengeInput = Pick<WebAuthnProof, 'purpose' | 'commitmentHash' | 'keyId' | 'nonce'>;

export async function sha256(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}

async function domainHashBytes(domain: string, value: JsonValue): Promise<Uint8Array<ArrayBuffer>> {
  return sha256(new TextEncoder().encode(`${domain}\u0000${canonicalize(value)}`));
}

const domainHash = async (domain: string, value: JsonValue) => encodeBase64Url(await domainHashBytes(domain, value));

export const keyIdOf = (publicKey: PublicKey) => domainHash('manifest:key:1', publicKey);
export const publisherIdOf = (foundingKey: PublicKey) => domainHash('manifest:publisher:1', foundingKey);
export const publicationIdOf = (publisherId: Digest, seed: string) =>
  domainHash('manifest:publication:1', { publisherId, seed });
export const recordHash = (record: ContentRecord | AuthorityRecord) => domainHash('manifest:record:1', record);

export const snapshotHash = (snapshot: Snapshot) => domainHash('manifest:snapshot:1', snapshot);

export function challengeFor({ purpose, commitmentHash, keyId, nonce }: ChallengeInput) {
  return domainHashBytes('manifest:webauthn:1', { purpose, commitmentHash, keyId, nonce });
}

export const MAX_CREDENTIAL_ID_BYTES = 1024;

export async function isValidKeyDescriptor(key: KeyDescriptor): Promise<boolean> {
  try {
    const credentialId = decodeBase64Url(key.credentialId);
    if (credentialId.length < 1 || credentialId.length > MAX_CREDENTIAL_ID_BYTES) return false;
  } catch {
    return false;
  }
  return isValidPublicKey(key.publicKey, key.keyId);
}

/** `publicKey` is an importable ES256 P-256 key and `keyId` is its fingerprint: a key descriptor's checks without its credential id. */
export async function isValidPublicKey(publicKey: PublicKey, keyId: Digest): Promise<boolean> {
  if (publicKey.alg !== 'ES256' || publicKey.crv !== 'P-256') return false;
  try {
    if (decodeBase64Url(publicKey.x).length !== 32 || decodeBase64Url(publicKey.y).length !== 32) return false;
    await importVerifyKey(publicKey);
  } catch {
    return false;
  }
  return keyId === (await keyIdOf({ alg: 'ES256', crv: 'P-256', x: publicKey.x, y: publicKey.y }));
}

export function importVerifyKey({ x, y }: PublicKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'verify',
  ]);
}

export async function foundPublisher(
  publicKey: PublicKey,
  credentialId: Uint8Array,
  createdAt: string,
): Promise<{ publisher: PublisherRecord; authority: AuthorityRecord; authorityHash: Digest }> {
  const foundingKey: KeyDescriptor = {
    keyId: await keyIdOf(publicKey),
    credentialId: encodeBase64Url(credentialId),
    publicKey,
  };
  if (!(await isValidKeyDescriptor(foundingKey))) throw new Error('invalid founding key');
  const publisher: PublisherRecord = {
    v: 1,
    kind: 'publisher',
    publisherId: await publisherIdOf(publicKey),
    foundingKey,
    createdAt,
  };
  const authority: AuthorityRecord = {
    v: 1,
    kind: 'authority',
    publisherId: publisher.publisherId,
    publisherHash: await recordHash(publisher),
    epoch: 0,
    previous: null,
    activeKeys: [foundingKey],
    createdAt,
  };
  return { publisher, authority, authorityHash: await recordHash(authority) };
}
