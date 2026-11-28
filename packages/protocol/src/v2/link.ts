/**
 * Link format 4 (DESIGN.md 27.2, MP2-190): an edition under a head that an identity key signed, and
 * the identity's key history. The head proof's key MUST be active in the last AuthorityRecord of the
 * link's `authorityChain`. Parsing, verification (24.3 with step 3 removed:
 * bounds, key history, head proof, head and publication record, entry, content, expiry) and
 * building. The entry, content and expiry steps are format 2's, shared with inspect.ts.
 *
 *   authorityChain ──verifyAuthorityChain──▶ last epoch ──verifyHeadProof(head, proof, epoch 0)──▶ signer key
 */
import { compareDigests, requireKeyProof, requireProof, verifyAuthorityChain, type VerifiedAuthority } from '../authority';
import { decodeBase64Url, encodeBase64Url } from '../base64url';
import { fail, pointer, ProtocolError, type FieldPath } from '../errors';
import { Deadline } from '../inspect';
import { LIMITS, ORIGINS } from '../limits';
import { challengeFor, keyIdOf, publicationIdOf, type AuthorityCertificate, type Digest, type KeyDescriptor, type ProofPurpose, type PublicKey, type PublisherRecord, type Timestamp, type WebAuthnProof } from '../records';
import { array, binary, hash, integer, members, parseAuthorityRecord, parseWebAuthnProof, timestamp } from '../schema';
import type { VerifierProfile } from '../webauthn';
import type { PublicationLog, PublishedEdition } from './build';
import { decodeLinkTransport, parseCanonicalLinkJson, type LinkTransport } from './codec';
import { isExpired } from './expiry';
import { assessContent, checkRevisions, deepFreeze, limitReached, snapshotTransport, verifyEntry, type InspectLinkOptions, type LinkContentPolicy, type ReadableEdition } from './inspect';
import { LIMITS2 } from './limits';
import { linkRecord, parseHead, parseWebAuthnProof2 } from './schema';
import { inclusionPath, Subtrees } from './tree';
import { claimCommitment, epochZeroHash, headCommitment, headHash, recordHash2, REVISION_MAX, type Head, type HeadClaim, type LinkRecord, type PublicationRecord2, type WebAuthnProof2 } from './types';

export type Link = {
  v: 2;
  kind: 'link';
  /** A `publication-head` proof over `head` and epoch 0 of `authorityChain`, by a key active in its last epoch. */
  authorization: WebAuthnProof2;
  /** The identity's key history from epoch 0. Epoch 0 may carry no approval (DESIGN 24.12 item 1). */
  authorityChain: AuthorityCertificate[];
  head: Head;
  records: LinkRecord[];
  path: Digest[];
};

// ---- The head proof (MP2-190, DESIGN 31) ----

/** Version 1's verifier compares `purpose` as a value; this is the one place that tells the type checker. */
const asV1 = (proof: WebAuthnProof2) => proof as unknown as WebAuthnProof;
const HEAD_PURPOSE = 'publication-head' as unknown as ProofPurpose;
const CLOSE_PURPOSE = 'publication-close' as unknown as ProofPurpose;

/**
 * The proof input and WebAuthn challenge for a head signed by an identity key. `epochZero` is the
 * record hash of epoch 0 of the key history the link or value carries (`epochZeroHash`): the
 * commitment is `headCommitment`, over the publication's identity under that epoch 0 and the rest of
 * the head (DESIGN 31).
 */
export async function headSigningRequest(head: Head, epochZero: Digest, keyId: Digest, nonce: string) {
  const input = { purpose: 'publication-head' as const, commitmentHash: await headCommitment(epochZero, head), keyId, nonce };
  return { ...input, challenge: await challengeFor({ ...input, purpose: HEAD_PURPOSE }) };
}

/**
 * A head or close proof names its purpose and the commitment it must carry, else INVALID_PROOF. The
 * WebAuthn checks and the signature follow in `requireProof` (a key of a key history) or
 * `requireKeyProof` (a bare public key), which are one check in webauthn.ts.
 */
function requireCommitment(proof: Pick<WebAuthnProof2, 'purpose' | 'commitmentHash'>, purpose: 'publication-head' | 'publication-close', commitment: Digest, mismatch: string, path: string): void {
  if (proof.purpose !== purpose) fail('INVALID_PROOF', `a ${purpose === 'publication-head' ? 'head' : 'close'} is signed with purpose ${purpose}, not ${proof.purpose}`, pointer(path, 'purpose'));
  if (proof.commitmentHash !== commitment) fail('INVALID_PROOF', mismatch, pointer(path, 'commitmentHash'));
}

/**
 * MP2-190: `proof` is a `publication-head` proof over `head` and `epochZero` (the record hash of epoch
 * 0 of the key history verified) by a key active in `authority`, the last epoch of that history.
 * Returns that key. A key that is not active there (retired, added later than the chain reaches,
 * another publisher's, never in the history) is INVALID_AUTHORITY, as version 1 refuses a snapshot
 * signer that is not active; another purpose or commitment is INVALID_PROOF; then the WebAuthn checks
 * and the signature. Every member of the head is under the commitment (DESIGN 31).
 */
export async function verifyHeadProof(head: Head, proof: WebAuthnProof2, epochZero: Digest, authority: VerifiedAuthority, profile: VerifierProfile, path = '/authorization'): Promise<KeyDescriptor> {
  const key = authority.keys.get(proof.keyId) ?? fail('INVALID_AUTHORITY', 'the head is not signed by a key active in the last epoch of the key history', pointer(path, 'keyId'));
  // The commitment's tag stands for `v` and `kind`, so they are compared here; a member the Head does not have is refused where a head is parsed.
  if (head.v !== 2 || head.kind !== 'head') fail('INVALID_PROOF', 'the proof is not over a version 2 head', pointer(path, 'commitmentHash'));
  const commitment = await headCommitment(epochZero, head);
  requireCommitment(proof, 'publication-head', commitment, 'the proof commits to another head or key history', path);
  await requireProof(asV1(proof), { purpose: HEAD_PURPOSE, commitmentHash: commitment, key }, profile, path);
  return key;
}

// ---- The close proof (MP2-196) ----

/**
 * The proof input and WebAuthn challenge for a close. `commitment` is what is closed: for a
 * publication, its `publicationIdentity` (MP2-212), never its bare id.
 */
export async function closeSigningRequest(commitment: Digest, keyId: Digest, nonce: string) {
  const input = { purpose: 'publication-close' as const, commitmentHash: commitment, keyId, nonce };
  return { ...input, challenge: await challengeFor({ ...input, purpose: CLOSE_PURPOSE }) };
}

/**
 * Every key the key history ever named active, each once, in the order the epochs first name them.
 * The history only grows, so a key keeps its place: a value names a close's key by its index here.
 */
export function historyKeys(chain: readonly AuthorityCertificate[]): KeyDescriptor[] {
  const keys = new Map<Digest, KeyDescriptor>();
  for (const { body } of chain) for (const key of body.activeKeys) if (!keys.has(key.keyId)) keys.set(key.keyId, key);
  return [...keys.values()];
}

/**
 * MP2-196: `proof` is a `publication-close` proof over `commitment` by one of `keys`, the keys of
 * a key history the caller verified from epoch 0 (`historyKeys`). For a publication `commitment` is
 * its `publicationIdentity` under that history's epoch 0 (MP2-212). A close is for ever, so a key
 * retired since still counts here; which closes a browser takes is MP2-200. A key the history never
 * named is INVALID_AUTHORITY; another purpose or commitment is INVALID_PROOF; then the WebAuthn
 * checks and the signature. Returns the key.
 */
export async function verifyCloseProof(commitment: Digest, proof: WebAuthnProof2, keys: readonly KeyDescriptor[], profile: VerifierProfile, path = '/closed'): Promise<KeyDescriptor> {
  const key = keys.find((k) => k.keyId === proof.keyId) ?? fail('INVALID_AUTHORITY', 'the close is not signed by a key of the key history', pointer(path, 'keyId'));
  requireCommitment(proof, 'publication-close', commitment, 'the proof closes something else', path);
  await requireProof(asV1(proof), { purpose: CLOSE_PURPOSE, commitmentHash: commitment, key }, profile, path);
  return key;
}

// ---- The partial form (MP2-211, DESIGN 31.5) ----

/**
 * A head or close proof as a verifier with no key history receives it: no credential id, and no
 * `commitmentHash` or `keyId`, which the verifier derives from the claim and the public key.
 */
export type ClaimProof = { nonce: string; clientDataJSON: string; authenticatorData: string; signature: string };

/** SCHEMA_INVALID unless `value` is a HeadClaim: the Head's own bounds, without its identifiers. */
export function parseHeadClaim(value: unknown, path: FieldPath = ''): HeadClaim {
  const claim = members(value, path, ['identity', 'publicationHash', 'revision', 'size', 'root', 'createdAt'], ['deleted']);
  for (const name of ['identity', 'publicationHash', 'root']) hash(claim[name], pointer(path, name));
  integer(claim['revision'], pointer(path, 'revision'), 1, REVISION_MAX);
  integer(claim['size'], pointer(path, 'size'), 0, LIMITS2.headSize);
  timestamp(claim['createdAt'], pointer(path, 'createdAt'));
  if (Object.hasOwn(claim, 'deleted')) hash(claim['deleted'], pointer(path, 'deleted'));
  return value as HeadClaim;
}

/** SCHEMA_INVALID unless `value` is a ClaimProof, with WebAuthnProof2's bounds on each member. */
export function parseClaimProof(value: unknown, path: FieldPath = ''): ClaimProof {
  const proof = members(value, path, ['nonce', 'clientDataJSON', 'authenticatorData', 'signature']);
  hash(proof['nonce'], pointer(path, 'nonce'));
  binary(proof['clientDataJSON'], pointer(path, 'clientDataJSON'), 2, 5462);
  binary(proof['authenticatorData'], pointer(path, 'authenticatorData'), 50, 50);
  binary(proof['signature'], pointer(path, 'signature'), 11, 96);
  return value as ClaimProof;
}

/** The proof rebuilt whole around the commitment and key the verifier derived, then the one proof check with no credential id. */
async function requireClaimed(purpose: ProofPurpose, commitment: Digest, proof: ClaimProof, publicKey: PublicKey, profile: VerifierProfile, path: string): Promise<{ keyId: Digest }> {
  const { nonce, clientDataJSON, authenticatorData, signature } = parseClaimProof(proof, path);
  if (typeof publicKey !== 'object' || publicKey === null || Array.isArray(publicKey)) fail('INVALID_AUTHORITY', 'the public key is not an object', '/publicKey');
  const keyId = await keyIdOf(publicKey);
  await requireKeyProof({ profile: 'webauthn-es256-v1', purpose, commitmentHash: commitment, keyId, nonce, clientDataJSON, authenticatorData, signature }, { purpose, commitmentHash: commitment, keyId, publicKey }, profile, path);
  return { keyId };
}

/**
 * MP2-211. The head proof check for a verifier that must not learn which publication it counts: the
 * holder of `publicKey` signed, under `publication-head` at `profile`'s origin, a head whose
 * identifiers hash to `claim.identity` and whose other members are the claim's. It is
 * `verifyHeadProof`'s commitment and proof check with the identity taken as given.
 *
 * It does NOT establish that the key is, or ever was, active in any publisher's key history, that
 * `identity` is the digest of a real publication, or that `root` is the root of any tree: a verifier
 * with no key history cannot know. Anyone with a passkey can sign a claim that passes. Returns the
 * key's fingerprint. SCHEMA_INVALID for a claim or proof outside its shape, INVALID_AUTHORITY for a
 * key that is not ES256 P-256, then `verifyHeadProof`'s codes: a claim that differs in any member
 * fails the challenge check as INVALID_PROOF.
 */
export async function verifyHeadClaim(claim: HeadClaim, proof: ClaimProof, publicKey: PublicKey, profile: VerifierProfile, path = '/proof'): Promise<{ keyId: Digest }> {
  return requireClaimed(HEAD_PURPOSE, await claimCommitment(parseHeadClaim(claim, '/claim')), proof, publicKey, profile, path);
}

/**
 * MP2-212. The close proof check for the same verifier: the holder of `publicKey` signed a
 * `publication-close` over `commitment`, a publication's `publicationIdentity` (or whatever digest a
 * caller's close form names). As `verifyHeadClaim`, it says nothing about the key's standing.
 */
export async function verifyCloseClaim(commitment: Digest, proof: ClaimProof, publicKey: PublicKey, profile: VerifierProfile, path = '/proof'): Promise<{ keyId: Digest }> {
  return requireClaimed(CLOSE_PURPOSE, hash(commitment, '/commitment'), proof, publicKey, profile, path);
}

// ---- Parsing (step 3) ----

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (path: FieldPath, message: string): never => fail('SCHEMA_INVALID', message, path);

/** An AuthorityCertificate whose epoch-0 approvals may be empty (DESIGN 24.12 item 1); every other epoch needs one to nine. */
export function parseCertificate2(value: unknown, path: FieldPath): AuthorityCertificate {
  const object = members(value, path, ['body', 'approvals']);
  const body = parseAuthorityRecord(object['body'], pointer(path, 'body'));
  array(object['approvals'], pointer(path, 'approvals'), body.epoch === 0 ? 0 : 1, LIMITS.authorityApprovals, parseWebAuthnProof);
  return value as AuthorityCertificate;
}

/** MP2-190. Any other `kind` or member is SCHEMA_INVALID; a version 1 Bundle is UNSUPPORTED_VERSION. */
export function parseLink(value: unknown): Link {
  if (isObject(value) && value['kind'] === 'bundle') fail('UNSUPPORTED_VERSION', 'a version 1 bundle is not version 2 input', '/kind');
  if (!isObject(value)) return invalid('', 'expected an object');
  if (value['kind'] !== 'link') invalid('/kind', 'expected kind link');
  if (value['v'] !== 2) {
    if (Number.isSafeInteger(value['v'])) fail('UNSUPPORTED_VERSION', `unsupported link version ${String(value['v'])}`, '/v');
    invalid('/v', 'expected version 2');
  }
  const link = members(value, '', ['v', 'kind', 'authorization', 'authorityChain', 'head', 'records', 'path']);
  parseWebAuthnProof2(link['authorization'], '/authorization');
  array(link['authorityChain'], '/authorityChain', 1, LIMITS.authorityCertificates, parseCertificate2);
  parseHead(link['head'], '/head');
  array(link['records'], '/records', LIMITS2.linkRecordsMinimum, LIMITS2.linkRecordsMaximum, linkRecord);
  array(link['path'], '/path', 0, LIMITS2.pathHashes, hash);
  return value as Link;
}

// ---- Verification (steps 4 to 7) ----

export type VerifiedLink = {
  link: Link;
  publisher: PublisherRecord;
  /** The key history's last epoch, the one the head proof's key is active in. */
  authority: VerifiedAuthority;
  /** The identity key that signed the head. */
  signer: KeyDescriptor;
  head: Head;
  headHash: Digest;
  publication: PublicationRecord2;
  size: number;
  entry: ReadableEdition;
  expiresAt: Timestamp | null;
  subtrees: Subtrees;
  realPasskeyCeremonyValidated: false;
};

export type LinkInspection =
  | { status: 'rejected'; error: ProtocolError }
  | { status: 'expired'; cryptographicValid: true; expiresAt: Timestamp }
  | { status: 'content-rejected'; cryptographicValid: true; error: ProtocolError; verified: VerifiedLink }
  | { status: 'verified'; cryptographicValid: true; contentPolicyValidated: true; verified: VerifiedLink };

export type UncheckedLinkInspection = { status: 'verified-unchecked-content'; cryptographicValid: true; contentPolicyValidated: false; verified: VerifiedLink };

/** link.inspect (MP2-070). A URL or file whose pack is not format 4 is UNSUPPORTED_VERSION. */
export function inspectLink(transport: LinkTransport, options: InspectLinkOptions & { contentPolicy: LinkContentPolicy }): Promise<LinkInspection>;
export function inspectLink(transport: LinkTransport, options: InspectLinkOptions): Promise<LinkInspection | UncheckedLinkInspection>;
export async function inspectLink(transport: LinkTransport, options: InspectLinkOptions): Promise<LinkInspection | UncheckedLinkInspection> {
  if (typeof options.now !== 'number' || !Number.isFinite(options.now)) throw new TypeError('inspectLink needs `now`, the current time in epoch milliseconds');
  const input = snapshotTransport(transport);
  const deadline = new Deadline(options.signal, options.processingMilliseconds);
  try {
    return await deadline.race(run(input, options, deadline));
  } catch (error) {
    if (!(error instanceof ProtocolError)) throw error;
    return { status: 'rejected', error: deadline.expired ? limitReached() : error };
  } finally {
    deadline.dispose();
  }
}

async function run(input: LinkTransport, options: InspectLinkOptions, deadline: Deadline): Promise<LinkInspection | UncheckedLinkInspection> {
  const check = () => deadline.check();
  const json = await decodeLinkTransport(input, { readerOrigin: options.readerOrigin ?? ORIGINS.reader, signal: deadline.signal }); // 1, 2
  check();
  const link = deepFreeze(parseLink(parseCanonicalLinkJson(json))); // 3
  check();
  const verified = await verifyLink(link, options.profile, check); // 4 to 7
  check();
  // An expired entry is expired whatever its content, so nothing of it is shown (24.8).
  if (isExpired(verified.expiresAt, options.now)) return { status: 'expired', cryptographicValid: true, expiresAt: verified.expiresAt! };
  const content = await assessContent(verified, options.contentPolicy, deadline); // 8, 9
  if (content !== null) return { status: 'content-rejected', cryptographicValid: true, error: content, verified };
  return options.contentPolicy === undefined
    ? { status: 'verified-unchecked-content', cryptographicValid: true, contentPolicyValidated: false, verified }
    : { status: 'verified', cryptographicValid: true, contentPolicyValidated: true, verified };
}

const recordPath = (i: number) => pointer('/records', i);

export async function verifyLink(link: Link, profile: VerifierProfile, check: () => void = () => {}): Promise<VerifiedLink> {
  const { head } = link;
  const hashes: Digest[] = [];
  for (const record of link.records) hashes.push(await recordHash2(record));
  check();
  const indexOf = (h: Digest) => hashes.indexOf(h);

  // Step 4: the publisher epoch 0 names, its fingerprint, the key history (epoch 0 may be unapproved).
  const publisherHash = link.authorityChain[0]!.body.publisherHash;
  const publisherAt = indexOf(publisherHash);
  const publisher = link.records[publisherAt];
  if (publisher?.kind !== 'publisher') fail('MISSING_CONTENT', 'the PublisherRecord the key history names is required', '/authorityChain/0/body/publisherHash');
  const authority = await verifyAuthorityChain(publisher, link.authorityChain, profile, '/authorityChain', recordPath(publisherAt), { epochZeroApproval: 'optional' });
  check();

  // Step 5: the head proof, by a key active in the last epoch.
  const signer = await verifyHeadProof(head, link.authorization, await epochZeroHash(link.authorityChain), authority, profile);
  check();

  // Step 6: the head is the publisher's (MP2-031), and its PublicationRecord2 (MP2-032). This is
  // what ties a head signed by this publisher's key to this publisher.
  if (publisher.publisherId !== head.publisherId) fail('INVALID_HASH', 'the head belongs to another publisher', '/head/publisherId');
  const publicationAt = indexOf(head.publicationHash);
  const publication = link.records[publicationAt];
  if (publication?.kind !== 'publication' || publication.v !== 2) fail('MISSING_CONTENT', 'the version 2 PublicationRecord the head names is required', '/head/publicationHash');
  if (publication.publisherId !== head.publisherId || publication.publicationId !== head.publicationId) {
    fail('INVALID_HASH', 'the head PublicationRecord is not this publisher and publication', recordPath(publicationAt));
  }
  if ((await publicationIdOf(head.publisherId, publication.seed)) !== head.publicationId) {
    fail('INVALID_HASH', 'publicationId does not derive from the publisher and seed', pointer(recordPath(publicationAt), 'seed'));
  }
  check();

  // Step 7: record order, closure, the entry and its inclusion.
  for (let i = 1; i < hashes.length; i++) {
    if (compareDigests(hashes[i - 1]!, hashes[i]!) >= 0) fail('SCHEMA_INVALID', 'records must be sorted by raw record hash without duplicates', recordPath(i));
  }
  const byHash = new Map<Digest, LinkRecord>(link.records.map((record, i) => [hashes[i]!, record]));
  const subtrees = new Subtrees(head.size, decodeBase64Url(head.root));
  const entry = await verifyEntry(link, publisherHash, hashes, byHash, subtrees);
  check();
  checkRevisions(byHash, '/records');

  return {
    link,
    publisher,
    authority,
    signer,
    head,
    headHash: await headHash(head),
    publication,
    size: head.size,
    entry,
    expiresAt: entry.edition.expiresAt ?? null,
    subtrees,
    realPasskeyCeremonyValidated: false,
  };
}

// ---- Building ----

/** What every link of one publication under one signed head shares. */
export type HeadMaterial = {
  publisher: PublisherRecord;
  /** The whole key history the signer holds (DESIGN 27.11: Studio never makes a link under a shortened chain). */
  authorityChain: readonly AuthorityCertificate[];
  head: Head;
  authorization: WebAuthnProof2;
  publication: PublicationRecord2;
};

async function byRawHash(records: Iterable<LinkRecord>): Promise<LinkRecord[]> {
  const unique = new Map<Digest, LinkRecord>();
  for (const record of records) unique.set(await recordHash2(record), record);
  return [...unique].sort(([a], [b]) => compareDigests(a, b)).map(([, record]) => record);
}

/** An edition link: the entry's records sorted by raw hash and its inclusion path. Unchecked: the verifier decides. */
export async function linkOf(signed: HeadMaterial, log: Pick<PublicationLog, 'tree'>, entry: PublishedEdition): Promise<Link> {
  const records = await byRawHash([signed.publisher, signed.publication, entry.edition, entry.publication, entry.document, ...entry.assets, ...(entry.source ? [entry.source] : [])]);
  return {
    v: 2,
    kind: 'link',
    authorization: signed.authorization,
    authorityChain: [...signed.authorityChain],
    head: signed.head,
    records,
    path: (await inclusionPath(log.tree, entry.edition.sequence - 1)).map(encodeBase64Url),
  };
}
