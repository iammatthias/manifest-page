// The one assertion check for short links. The challenge is SHA-256 of the canonical challenge JSON
// (DESIGN 34.4), not the protocol's proof challenge, so `verifyKeyProof` does not apply; this composes
// the same strict parts: `checkAssertion` (type, exact origin, RP ID, no cross-origin, UP and UV,
// flags), the key ID recomputed from the key, then the signature. The Worker runs it on every write,
// and the reader on every listing proof (34.13, 34.14 item 1).
import { assertionSignedBytes, canonicalize, checkAssertion, decodeBase64Url, derSignatureToRaw, isValidPublicKey, sha256, verifyAssertionSignature, type VerifierProfile } from '@manifest/protocol';
import type { VerifiedLink } from '@manifest/protocol/v2';
import { digestOf } from './crypto';
import { MAX_PROOF_BYTES, parseAssertion, parseOp, type Assertion, type ListingProof, type ShortKey } from './shape';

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

/** A stored or received listing proof in its shape, or null. */
export function parseListingProof(value: unknown): ListingProof | null {
  const assertion = parseAssertion(value, ['challenge', 'authenticatorData', 'clientDataJSON', 'signature']);
  const challenge = (value as { challenge?: unknown } | null)?.challenge;
  return assertion && typeof challenge === 'string' && challenge.length <= MAX_PROOF_BYTES ? { ...assertion, challenge } : null;
}

/**
 * Whether a listing proof shows that the child's own publisher listed exactly these bytes under this
 * locator: the challenge is canonical and lists this slug, locator and both digests; its publisher is
 * the child link's; its key is active in the child's final epoch, the one its head proof's key is
 * active in (34.14 item 2); and that key signed it on the environment's Studio.
 */
export async function verifyListing(
  proof: ListingProof,
  item: { slug: string; locator: string; ciphertext: Uint8Array; wrappedKey: Uint8Array },
  child: Pick<VerifiedLink, 'head' | 'authority'>,
  profile: VerifierProfile,
): Promise<boolean> {
  let challenge: Record<string, unknown>;
  try {
    const parsed = JSON.parse(proof.challenge) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || canonicalize(parsed as never) !== proof.challenge) return false;
    challenge = parsed as Record<string, unknown>;
  } catch {
    return false;
  }
  if (challenge['purpose'] !== 'short-write' || challenge['v'] !== 1 || challenge['publisher'] !== child.head.publisherId || typeof challenge['keyId'] !== 'string') return false;
  const op = parseOp(challenge['op']);
  if (!op || (op.kind !== 'list-issue' && op.kind !== 'put-issue') || op.slug !== item.slug || op.locator !== item.locator) return false;
  if (op.ciphertext !== (await digestOf(item.ciphertext)) || op.wrappedKey !== (await digestOf(item.wrappedKey))) return false;
  const key = child.authority.keys.get(challenge['keyId']);
  if (!key) return false;
  return verifyAssertion(proof.challenge, proof, { keyId: key.keyId, x: key.publicKey.x, y: key.publicKey.y }, profile);
}
