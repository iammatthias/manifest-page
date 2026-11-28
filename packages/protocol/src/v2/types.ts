/**
 * Version 2 shapes (DESIGN.md sections 3, 6) and their identities. Unchanged version 1 shapes
 * (MP2-011) are imported, not redefined, so an edition, document or asset has one type and one hash
 * in both versions.
 */
import { compareDigests } from '../authority';
import { encodeBase64Url } from '../base64url';
import { canonicalize, type JsonValue } from '../json';
import {
  sha256,
  type AssetRecord,
  type AuthorityRecord,
  type Branding,
  type Digest,
  type DocumentRecord,
  type EditionRecord,
  type PublisherRecord,
  type SourceRecord,
  type Timestamp,
  type WebAuthnProof,
} from '../records';
import type { ExpirySeconds } from './expiry';

/** MP2-012. Version 1's fields without rssEnabled. */
export type PublicationRecord2 = {
  v: 2;
  kind: 'publication';
  publisherId: Digest;
  publicationId: Digest;
  seed: string;
  revision: number;
  previous: Digest | null;
  title: string;
  description: string;
  branding: Branding;
  /**
   * MP2-153: Studio's default for each new edition's `expiresAt`, in seconds. Absent means forever.
   * Only the default: it never binds a verifier, and null is not a value.
   */
  expiry?: ExpirySeconds;
  /**
   * DESIGN.md section 25. 'open': the reader loads this publication's external images when an entry
   * opens. Absent: only when the reader taps one. Absence is kept, never filled in.
   */
  externalImages?: 'open';
};

/**
 * MP2-013 as revised by MP2-120. The state of one publication. An identity key signs
 * `headCommitment` of it (MP2-190, DESIGN 31); `headHash` only names it.
 */
export type Head = {
  v: 2;
  kind: 'head';
  publisherId: Digest;
  publicationId: Digest;
  publicationHash: Digest;
  revision: number;
  size: number;
  root: Digest;
  createdAt: Timestamp;
  /**
   * MP2-201: `deletedDigest` of the publication's deleted edition hashes. Absent when none is
   * deleted, never null, so a head with no deletion keeps its hash.
   */
  deleted?: Digest;
};

/** The most a head's or a PublicationRecord2's `revision` may be (DESIGN 29.7): 2^32 - 1. A larger one is refused, never clamped. */
export const REVISION_MAX = 4_294_967_295;

/** WebAuthnProof2: version 1's proof with `publication-head` (MP2-190) and `publication-close` (MP2-196) added to the purposes. */
export type ProofPurpose2 = WebAuthnProof['purpose'] | 'publication-head' | 'publication-close';
export type WebAuthnProof2 = Omit<WebAuthnProof, 'purpose'> & { purpose: ProofPurpose2 };

/**
 * MP2-153. An EditionRecord in a version 2 link: version 1's record (`v` stays 1, the hash of one without
 * `expiresAt` is unchanged) with one optional member. Absent means the entry never expires; null is not a value.
 * `expiresAt` is strictly after `createdAt`. Version 1's own parser still refuses it.
 */
export type EditionRecord2 = EditionRecord & { expiresAt?: Timestamp };

/** A record in a link's `records` (MP2-040). A version 1 PublicationRecord is not one (DESIGN 29.10, L2). */
export type LinkRecord = PublisherRecord | PublicationRecord2 | EditionRecord2 | DocumentRecord | AssetRecord | SourceRecord;

/** Domain strings (MP2-010, MP2-013). `head` is new in version 2. */
export const DOMAINS = {
  record: 'manifest:record:1',
  head: 'manifest:head:2',
  publicationIdentity: 'manifest:publication-identity:1',
  headProof: 'manifest:head-proof:2',
  deleted: 'manifest:deleted:1',
  key: 'manifest:key:1',
  publisher: 'manifest:publisher:1',
  publication: 'manifest:publication:1',
  webauthn: 'manifest:webauthn:1',
} as const;

export const domainDigest = async (domain: string, value: JsonValue) =>
  encodeBase64Url(await sha256(new TextEncoder().encode(`${domain}\u0000${canonicalize(value)}`)));

/** SHA-256 of `manifest:record:1`, NUL and the canonical record; the same rule as version 1 for every kind. */
export const recordHash2 = (record: LinkRecord | AuthorityRecord) => domainDigest(DOMAINS.record, record as unknown as JsonValue);

/**
 * MP2-212. What a close of `publicationId` commits to: its `publicationIdentity` under `chain`, the
 * publisher's key history from epoch 0. A close signs no bare id.
 */
export const closeCommitment = async (chain: readonly { body: AuthorityRecord }[], publicationId: Digest) =>
  publicationIdentity(await epochZeroHash(chain), chain[0]!.body.publisherId, publicationId);

/** MP2-013. The whole head's hash: a name for it in stores and APIs. Nothing signs it (DESIGN 31). */
export const headHash = (head: Head) => domainDigest(DOMAINS.head, head as unknown as JsonValue);

/**
 * MP2-210. The one digest that stands for a publication under its publisher's key history:
 * `authority` is the record hash of epoch 0's AuthorityRecord (`epochZeroHash`), which names the
 * publisher record and the founding key. It is the same for every head of the publication, whatever
 * its settings, and it is what a close signs. Whoever holds the three inputs (any link of the
 * publication has them) can compute it; nobody can get an input back from it.
 */
export const publicationIdentity = (epochZero: Digest, publisherId: Digest, publicationId: Digest) =>
  domainDigest(DOMAINS.publicationIdentity, { authority: epochZero, publicationId, publisherId });

/**
 * MP2-211. A head with its identifiers folded into `identity`: everything a head proof commits to,
 * and all a verifier needs to rebuild the commitment. `deleted` is absent when the head has none.
 */
export type HeadClaim = {
  identity: Digest;
  publicationHash: Digest;
  revision: number;
  size: number;
  root: Digest;
  createdAt: Timestamp;
  deleted?: Digest;
};

/** The claim of `head` under the key history whose epoch 0 hashes to `epochZero`. */
export const headClaim = async (epochZero: Digest, head: Head): Promise<HeadClaim> => ({
  identity: await publicationIdentity(epochZero, head.publisherId, head.publicationId),
  publicationHash: head.publicationHash,
  revision: head.revision,
  size: head.size,
  root: head.root,
  createdAt: head.createdAt,
  ...(head.deleted === undefined ? {} : { deleted: head.deleted }),
});

/** MP2-211. What a head proof commits to, from the claim alone. Only the seven named members are hashed. */
export const claimCommitment = ({ identity, publicationHash, revision, size, root, createdAt, deleted }: HeadClaim) =>
  domainDigest(DOMAINS.headProof, { identity, publicationHash, revision, size, root, createdAt, ...(deleted === undefined ? {} : { deleted }) });

/**
 * What a head proof commits to (DESIGN 31): `claimCommitment` of the head's claim. `epochZero` is the
 * record hash of the key history's epoch 0 AuthorityRecord. Everything is derived, so nothing is
 * added to a link or a value.
 */
export const headCommitment = async (epochZero: Digest, head: Head) => claimCommitment(await headClaim(epochZero, head));

/** The record hash of a key history's epoch 0, the `epochZero` of `headCommitment`. */
export const epochZeroHash = (chain: readonly { body: AuthorityRecord }[]) => recordHash2(chain[0]!.body);

/** MP2-201: the digest a head names for these deleted edition hashes, sorted ascending by raw bytes (a copy; `hashes` is not reordered). */
export const deletedDigest = (hashes: readonly Digest[]) => domainDigest(DOMAINS.deleted, [...hashes].sort(compareDigests));

