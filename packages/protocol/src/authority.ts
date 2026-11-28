/** Authority chain verification (PROTOCOL.md section 4.1), relative to the received history only. */
import { decodeBase64Url } from './base64url';
import { fail, pointer, ProtocolError } from './errors';
import { canonicalize } from './json';
import {
  isValidKeyDescriptor,
  publisherIdOf,
  recordHash,
  type AuthorityCertificate,
  type AuthorityRecord,
  type Digest,
  type KeyDescriptor,
  type ProofPurpose,
  type PublicKey,
  type PublisherRecord,
  type WebAuthnProof,
} from './records';
import { PROTOCOL_ERROR_CODE, verifyKeyProof, verifyProof, type KeyProof, type VerifierProfile } from './webauthn';

export type VerifiedAuthority = { body: AuthorityRecord; authorityHash: Digest; keys: ReadonlyMap<Digest, KeyDescriptor> };

/** Orders digests by their raw bytes, which differs from string order for Base64url. */
export function compareDigests(a: Digest, b: Digest): number {
  const [x, y] = [decodeBase64Url(a), decodeBase64Url(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

/** Approvals sort by purpose in ASCII order, then by raw keyId bytes. */
export const compareApprovals = (a: Pick<WebAuthnProof, 'purpose' | 'keyId'>, b: Pick<WebAuthnProof, 'purpose' | 'keyId'>) =>
  a.purpose < b.purpose ? -1 : a.purpose > b.purpose ? 1 : compareDigests(a.keyId, b.keyId);

/**
 * The next authority state after `previous`, with keys sorted as the protocol requires. Its
 * hash is the commitment for one authority proof from a previously active key and one
 * key-accept proof from each newly introduced key; sort those approvals with compareApprovals.
 */
export async function nextAuthority(
  previous: AuthorityRecord,
  activeKeys: readonly KeyDescriptor[],
  createdAt: string,
): Promise<{ body: AuthorityRecord; authorityHash: Digest }> {
  const body: AuthorityRecord = {
    v: 1,
    kind: 'authority',
    publisherId: previous.publisherId,
    publisherHash: previous.publisherHash,
    epoch: previous.epoch + 1,
    previous: await recordHash(previous),
    activeKeys: [...activeKeys].sort((a, b) => compareDigests(a.keyId, b.keyId)),
    createdAt,
  };
  return { body, authorityHash: await recordHash(body) };
}

const sameJson =(a: object, b: object) => canonicalize(a as never) === canonicalize(b as never);

/** Verifies one WebAuthn proof and throws its stable code on failure. */
export async function requireProof(
  proof: WebAuthnProof,
  expected: { purpose: ProofPurpose; commitmentHash: Digest; key: KeyDescriptor },
  profile: VerifierProfile,
  path: string,
) {
  const result = await verifyProof(proof, expected, profile);
  if (!result.ok) fail(PROTOCOL_ERROR_CODE[result.failure], `${expected.purpose} proof failed: ${result.failure}`, path);
}

/** `requireProof` for a verifier that holds a public key and no credential id (`verifyKeyProof`): the same failures under the same codes. */
export async function requireKeyProof(proof: KeyProof, expected: { purpose: ProofPurpose; commitmentHash: Digest; keyId: Digest; publicKey: PublicKey }, profile: VerifierProfile, path: string) {
  const result = await verifyKeyProof(proof, expected, profile);
  if (!result.ok) fail(PROTOCOL_ERROR_CODE[result.failure], `${expected.purpose} proof failed: ${result.failure}`, path);
}

async function requireValidKey(key: KeyDescriptor, path: string) {
  if (!(await isValidKeyDescriptor(key))) fail('INVALID_AUTHORITY', 'invalid key descriptor or fingerprint', path);
}

export type AuthorityChainOptions = {
  /**
   * 'optional': epoch 0 may have no approvals (version 2 links, DESIGN 24.12). Only valid where every
   * signature the caller then accepts is by a key of a verified epoch, which at epoch 0 is the founding key.
   */
  epochZeroApproval?: 'required' | 'optional';
  /** Called with each epoch's verified state, in order. */
  onEpoch?: (epoch: VerifiedAuthority) => void;
};

/**
 * Verifies the contiguous chain from epoch zero and returns the final authority state. Structure,
 * linkage and approval cardinality are checked for each certificate before any signature work.
 */
export async function verifyAuthorityChain(
  publisher: PublisherRecord,
  chain: readonly AuthorityCertificate[],
  profile: VerifierProfile,
  path = '/authorityChain',
  publisherPath = '/publisher',
  options: AuthorityChainOptions = {},
): Promise<VerifiedAuthority> {
  const founding = publisher.foundingKey;
  await requireValidKey(founding, pointer(publisherPath, 'foundingKey'));
  if (publisher.publisherId !== (await publisherIdOf(founding.publicKey))) {
    fail('INVALID_AUTHORITY', 'publisher fingerprint does not match the founding key', pointer(publisherPath, 'publisherId'));
  }
  const publisherHash = await recordHash(publisher);
  let previous: VerifiedAuthority | null = null;

  for (const [epoch, { body, approvals }] of chain.entries()) {
    const at = pointer(path, epoch);
    const expectedPrevious = previous?.authorityHash ?? null;
    if (
      body.epoch !== epoch ||
      body.publisherId !== publisher.publisherId ||
      body.publisherHash !== publisherHash ||
      body.previous !== expectedPrevious
    ) {
      fail('INVALID_AUTHORITY', 'authority chain discontinuity', pointer(at, 'body'));
    }

    const keys = new Map(body.activeKeys.map((key) => [key.keyId, key]));
    const credentials = new Set(body.activeKeys.map((key) => key.credentialId));
    const sorted = body.activeKeys.every((key, i, all) => i === 0 || compareDigests(all[i - 1]!.keyId, key.keyId) < 0);
    if (!sorted || keys.size !== body.activeKeys.length || credentials.size !== keys.size) {
      fail('INVALID_AUTHORITY', 'active keys must have unique ids and credentials, sorted by keyId', pointer(at, 'body', 'activeKeys'));
    }

    const authorizers: ReadonlyMap<Digest, KeyDescriptor> = previous?.keys ?? new Map([[founding.keyId, founding]]);
    if (previous === null && !(body.activeKeys.length === 1 && sameJson(body.activeKeys[0]!, founding))) {
      fail('INVALID_AUTHORITY', 'epoch zero must hold exactly the founding key', pointer(at, 'body', 'activeKeys'));
    }
    const added = new Set<Digest>();
    for (const [keyId, key] of previous === null ? [] : keys) {
      const retained = previous?.keys.get(keyId);
      if (retained === undefined) added.add(keyId);
      else if (!sameJson(retained, key)) fail('INVALID_AUTHORITY', 'a retained key descriptor changed', pointer(at, 'body', 'activeKeys'));
    }

    if (!approvals.every((proof, i) => i === 0 || compareApprovals(approvals[i - 1]!, proof) < 0)) {
      fail('INVALID_AUTHORITY', 'approvals must be sorted by purpose and keyId without duplicates', pointer(at, 'approvals'));
    }
    const authorizations = approvals.filter((proof) => proof.purpose === 'authority');
    const acceptances = approvals.filter((proof) => proof.purpose === 'key-accept');
    // Version 2 (DESIGN 24.12): epoch 0 may carry no approval; a later founding-key signature naming it proves possession.
    const unapproved = epoch === 0 && approvals.length === 0 && options.epochZeroApproval === 'optional';
    if (unapproved) {
      previous = { body, authorityHash: await recordHash(body), keys };
      options.onEpoch?.(previous);
      continue;
    }
    if (
      authorizations.length !== 1 ||
      approvals.length !== 1 + added.size ||
      acceptances.length !== added.size ||
      !acceptances.every((proof) => added.has(proof.keyId))
    ) {
      fail('INVALID_AUTHORITY', 'approvals need one authority proof and one key-accept proof per new key', pointer(at, 'approvals'));
    }
    const authorization = authorizations[0]!;
    const authorizer = authorizers.get(authorization.keyId);
    if (authorizer === undefined) {
      fail('INVALID_AUTHORITY', 'the transition is not approved by a key active in the previous epoch', pointer(at, 'approvals'));
    }

    for (const [index, key] of body.activeKeys.entries()) await requireValidKey(key, pointer(at, 'body', 'activeKeys', index));
    const authorityHash = await recordHash(body);
    for (const [index, proof] of approvals.entries()) {
      const key = proof.purpose === 'authority' ? authorizer : keys.get(proof.keyId)!;
      await requireProof(proof, { purpose: proof.purpose, commitmentHash: authorityHash, key }, profile, pointer(at, 'approvals', index));
    }
    previous = { body, authorityHash, keys };
    options.onEpoch?.(previous);
  }
  if (previous === null) throw new ProtocolError('INVALID_AUTHORITY', 'empty authority chain');
  return previous;
}
