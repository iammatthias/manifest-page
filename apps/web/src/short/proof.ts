// The one assertion check for short links. The challenge is SHA-256 of the canonical challenge JSON
// (DESIGN 34.4), not the protocol's proof challenge, so `verifyKeyProof` does not apply; this composes
// the same strict parts: `checkAssertion` (type, exact origin, RP ID, no cross-origin, UP and UV,
// flags), the key ID recomputed from the key, then the signature. The Worker runs it on every write,
// and the reader on every listing proof (34.13, 34.14 item 1).
import { assertionSignedBytes, canonicalize, checkAssertion, decodeBase64Url, derSignatureToRaw, isValidPublicKey, sha256, verifyAssertionSignature, verifyInclusion, type JsonValue, type VerifierProfile } from '@manifest/protocol';
import type { VerifiedLink } from '@manifest/protocol/v2';
import { digestOf } from './crypto';
import { MAX_PROOF_BYTES, parseAssertion, parseChallenge, parseLeafProof, type Assertion, type Environment, type ListingProof, type ManyLeaf, type ShortKey } from './shape';

export async function verifyAssertion(challengeText: string, assertion: Assertion, key: ShortKey, profile: VerifierProfile): Promise<boolean> {
  try {
    const clientDataJSON = decodeBase64Url(assertion.clientDataJSON);
    const authenticatorData = decodeBase64Url(assertion.authenticatorData);
    const checked = await checkAssertion(clientDataJSON, authenticatorData, await sha256(new TextEncoder().encode(challengeText)), profile);
    if (!checked.ok) return false;
    const publicKey = { alg: 'ES256', crv: 'P-256', x: key.x, y: key.y } as const;
    if (!(await isValidPublicKey(publicKey, key.keyId))) return false;
    const raw = derSignatureToRaw(decodeBase64Url(assertion.signature));
    return raw !== undefined && (await verifyAssertionSignature(publicKey, raw, await assertionSignedBytes(authenticatorData, clientDataJSON)));
  } catch {
    return false;
  }
}

/** The leaf of one issue of a `list-many` (34.19 item 1), as the Worker, Studio and the reader each build it. */
export const manyLeafHash = (leaf: ManyLeaf) => sha256(new TextEncoder().encode(canonicalize(leaf as unknown as JsonValue)));

/** Whether a listing proof is within its bound: the whole of it, as JSON in UTF-8. */
export const proofFits = (proof: ListingProof): boolean => new TextEncoder().encode(JSON.stringify(proof)).length <= MAX_PROOF_BYTES;

/** A received listing proof in its shape and within its bound, or null. */
export function parseListingProof(value: unknown): ListingProof | null {
  const many = typeof value === 'object' && value !== null && 'leaf' in value;
  const assertion = parseAssertion(value, ['challenge', 'authenticatorData', 'clientDataJSON', 'signature', ...(many ? ['leaf'] : [])]);
  const challenge = (value as { challenge?: unknown } | null)?.challenge;
  const leaf = many ? parseLeafProof(value.leaf) : undefined;
  if (!assertion || typeof challenge !== 'string' || leaf === null) return null;
  const proof: ListingProof = { ...assertion, challenge, ...(leaf ? { leaf } : {}) };
  return proofFits(proof) ? proof : null;
}

/**
 * Whether a listing proof shows that the child's own publisher listed exactly these bytes under this
 * locator: the challenge is one this environment's Worker builds, and lists this slug, locator and
 * both digests, itself or under a `list-many`'s root (34.19 item 4); its publisher is the child link's; its key is active in the child's final epoch, the
 * one its head proof's key is active in (34.14 item 2); and that key signed it on the environment's Studio.
 */
export async function verifyListing(
  proof: ListingProof,
  item: { slug: string; locator: string; ciphertext: Uint8Array; wrappedKey: Uint8Array },
  child: Pick<VerifiedLink, 'head' | 'authority'>,
  site: VerifierProfile & { environment: Environment },
): Promise<boolean> {
  const challenge = parseChallenge(proof.challenge, site.environment);
  if (!challenge || challenge.publisher !== child.head.publisherId) return false;
  const { op } = challenge;
  const { leaf } = proof;
  const named = { slug: item.slug, ciphertext: await digestOf(item.ciphertext), wrappedKey: await digestOf(item.wrappedKey) };
  if (op.kind === 'list-many') {
    if (!leaf || op.locator !== item.locator) return false;
    const { expiresAt, made, index, path } = leaf;
    if (!(await verifyInclusion({ leaf: await manyLeafHash({ ...named, expiresAt, made }), index, leafCount: op.size, siblings: path.map(decodeBase64Url), root: decodeBase64Url(op.root) }))) return false;
  } else {
    if (leaf || (op.kind !== 'list-issue' && op.kind !== 'put-issue') || op.slug !== named.slug || op.locator !== item.locator) return false;
    if (op.ciphertext !== named.ciphertext || op.wrappedKey !== named.wrappedKey) return false;
  }
  const key = child.authority.keys.get(challenge.keyId);
  if (!key) return false;
  return verifyAssertion(proof.challenge, proof, { keyId: key.keyId, x: key.publicKey.x, y: key.publicKey.y }, site);
}
