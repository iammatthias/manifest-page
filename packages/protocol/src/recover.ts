// Publisher recovery from a synced passkey (factory/amendments.md, 2026-11-21 sign-in row).
// A WebAuthn assertion carries no public key, so the key is recovered from ECDSA signatures.
// Every input here is public, so none of this arithmetic needs to be constant-time.
import { decodeBase64Url, encodeBase64Url } from './base64url';
import {
  foundPublisher,
  isValidKeyDescriptor,
  MAX_CREDENTIAL_ID_BYTES,
  sha256,
  type AuthorityCertificate,
  type ChallengeInput,
  type PublicKey,
  type PublisherRecord,
  type WebAuthnProof,
} from './records';
import {
  assertionSignedBytes,
  checkReadAssertion,
  derSignatureToRaw,
  verifyAssertionSignature,
  verifyProof,
  type VerifierProfile,
  type WebAuthnFailure,
} from './webauthn';

// P-256 domain parameters (SEC 2, section 2.4.2). The curve is y² = x³ - 3x + b over GF(P).
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G: Affine = {
  x: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  y: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
};

type Affine = { x: bigint; y: bigint };
/** Jacobian coordinates: the affine point is (X/Z², Y/Z³). `null` is the point at infinity. */
type Jacobian = { X: bigint; Y: bigint; Z: bigint } | null;

const mod = (a: bigint, m: bigint) => ((a % m) + m) % m;

function power(base: bigint, exponent: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
  }
  return result;
}

/** Inverse modulo a prime, by Fermat's little theorem. Both P and N are prime. */
const inverse = (a: bigint, m: bigint) => power(a, m - 2n, m);

/** A square root modulo P, which is 3 mod 4, or undefined when `a` is not a square. */
function squareRoot(a: bigint): bigint | undefined {
  const root = power(a, (P + 1n) / 4n, P);
  return (root * root) % P === mod(a, P) ? root : undefined;
}

const curveRight = (x: bigint) => mod(x * x * x - 3n * x + B, P);
const onCurve = ({ x, y }: Affine) => x >= 0n && x < P && y >= 0n && y < P && (y * y) % P === curveRight(x);

function double(point: Jacobian): Jacobian {
  if (!point || point.Y === 0n) return null;
  const { X, Y, Z } = point;
  const delta = (Z * Z) % P;
  const gamma = (Y * Y) % P;
  const beta = (X * gamma) % P;
  const alpha = mod(3n * (X - delta) * (X + delta), P);
  const X3 = mod(alpha * alpha - 8n * beta, P);
  const Z3 = mod((Y + Z) * (Y + Z) - gamma - delta, P);
  const Y3 = mod(alpha * (4n * beta - X3) - 8n * gamma * gamma, P);
  return { X: X3, Y: Y3, Z: Z3 };
}

function add(a: Jacobian, b: Jacobian): Jacobian {
  if (!a) return b;
  if (!b) return a;
  const a2 = (a.Z * a.Z) % P;
  const b2 = (b.Z * b.Z) % P;
  const u1 = (a.X * b2) % P;
  const u2 = (b.X * a2) % P;
  const s1 = (a.Y * b2 * b.Z) % P;
  const s2 = (b.Y * a2 * a.Z) % P;
  if (u1 === u2) return s1 === s2 ? double(a) : null;
  const h = mod(u2 - u1, P);
  const r = mod(s2 - s1, P);
  const h2 = (h * h) % P;
  const h3 = (h2 * h) % P;
  const X3 = mod(r * r - h3 - 2n * u1 * h2, P);
  const Y3 = mod(r * (u1 * h2 - X3) - s1 * h3, P);
  return { X: X3, Y: Y3, Z: (h * a.Z * b.Z) % P };
}

function multiply(k: bigint, point: Affine): Jacobian {
  let result: Jacobian = null;
  const addend: Jacobian = { X: point.x, Y: point.y, Z: 1n };
  for (let bit = BigInt(k.toString(2).length - 1); bit >= 0n; bit--) {
    result = double(result);
    if ((k >> bit) & 1n) result = add(result, addend);
  }
  return result;
}

function toAffine(point: Jacobian): Affine | undefined {
  if (!point) return undefined;
  const zInverse = inverse(point.Z, P);
  const z2 = (zInverse * zInverse) % P;
  return { x: (point.X * z2) % P, y: (point.Y * z2 * zInverse) % P };
}

const toInteger = (bytes: Uint8Array) => bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);

function toBytes32(value: bigint): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 31, v = value; i >= 0; i--, v >>= 8n) bytes[i] = Number(v & 0xffn);
  return bytes;
}

const toPublicKey = ({ x, y }: Affine): PublicKey => ({
  alg: 'ES256',
  crv: 'P-256',
  x: encodeBase64Url(toBytes32(x)),
  y: encodeBase64Url(toBytes32(y)),
});

/**
 * The public keys for which `signatureDer` is a valid ES256 signature over `signedBytes`.
 * Each R with x(R) ≡ r (mod N) gives one key, Q = r⁻¹(sR − eG). That is two keys, and four in
 * the roughly 2⁻¹²⁸ case where r + N < P also names a curve x. Returns undefined for malformed DER.
 */
export async function recoverP256PublicKeys(
  signatureDer: Uint8Array,
  signedBytes: Uint8Array,
): Promise<PublicKey[] | undefined> {
  const raw = derSignatureToRaw(signatureDer);
  if (!raw) return undefined;
  const r = toInteger(raw.subarray(0, 32));
  const s = toInteger(raw.subarray(32));
  const e = toInteger(await sha256(signedBytes));
  const rInverse = inverse(r, N);
  const u1 = mod(-e * rInverse, N);
  const u2 = (s * rInverse) % N;
  const u1G = multiply(u1, G);

  const keys: PublicKey[] = [];
  for (const x of r + N < P ? [r, r + N] : [r]) {
    const y = squareRoot(curveRight(x));
    if (y === undefined) continue;
    for (const R of [{ x, y: y & 1n ? P - y : y }, { x, y: y & 1n ? y : P - y }]) {
      const Q = toAffine(add(u1G, multiply(u2, R)));
      if (Q && onCurve(Q)) keys.push(toPublicKey(Q));
    }
  }
  return keys;
}

// User handle: 8 bytes of big-endian Unix milliseconds (the publisher's createdAt), then 24 random bytes.

/** Handles that decode to a time before this are older random handles, not recoverable ones. */
export const USER_HANDLE_EARLIEST = Date.UTC(2026, 0, 1);
const USER_HANDLE_MAX_FUTURE = 24 * 60 * 60 * 1000;

export type UserHandleFailure = 'user-handle-length' | 'user-handle-time';

export function encodeUserHandle(createdAtMilliseconds: number, random24: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!Number.isSafeInteger(createdAtMilliseconds) || createdAtMilliseconds < 0) throw new RangeError('createdAt');
  if (random24.length !== 24) throw new RangeError('random24');
  const handle = new Uint8Array(32);
  new DataView(handle.buffer).setBigUint64(0, BigInt(createdAtMilliseconds));
  handle.set(random24, 8);
  return handle;
}

/** The creation time a user handle carries, as the ISO timestamp the publisher record holds. */
export function decodeUserHandle(
  bytes: Uint8Array,
  now: number,
): { ok: true; createdAt: string } | { ok: false; failure: UserHandleFailure } {
  if (bytes.length !== 32) return { ok: false, failure: 'user-handle-length' };
  const milliseconds = new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0);
  if (milliseconds < BigInt(USER_HANDLE_EARLIEST) || milliseconds > BigInt(now + USER_HANDLE_MAX_FUTURE)) {
    return { ok: false, failure: 'user-handle-time' };
  }
  return { ok: true, createdAt: new Date(Number(milliseconds)).toISOString() };
}

// The recovery decision. The browser runs the ceremonies; everything it decides is here.

export type RecoveryFailure =
  | WebAuthnFailure
  | UserHandleFailure
  | 'user-handle-missing'
  | 'no-candidate'
  | 'candidate-ambiguous';

type Failed = { ok: false; failure: RecoveryFailure };
const fail = (failure: RecoveryFailure): Failed => ({ ok: false, failure });

/** The bytes of a discoverable-credential assertion, as `navigator.credentials.get` returned them. */
export type DiscoveryAssertion = {
  credentialId: Uint8Array;
  clientDataJSON: Uint8Array;
  authenticatorData: Uint8Array;
  signature: Uint8Array;
  userHandle: Uint8Array | null;
};

/** A checked first assertion: who the passkey is, when its publisher was made, and its possible keys. */
export type RecoveryStart = {
  credentialId: Uint8Array;
  createdAt: string;
  /** Candidate founding keys, each verified against the first signature with WebCrypto. */
  candidates: PublicKey[];
  signed: Uint8Array<ArrayBuffer>;
  signature: Uint8Array<ArrayBuffer>;
};

const verifies = (key: PublicKey, signed: Uint8Array<ArrayBuffer>, signature: Uint8Array<ArrayBuffer>) =>
  verifyAssertionSignature(key, signature, signed).catch(() => false);

/**
 * Checks the first assertion of a sign-in, whose challenge is `challenge`, the same way MP-PRO-041
 * checks a proof except for the challenge derivation, then decodes the user handle at clock `now`
 * and recovers the candidate keys.
 */
export async function readDiscoveryAssertion(
  assertion: DiscoveryAssertion,
  challenge: Uint8Array,
  profile: VerifierProfile,
  now: number,
): Promise<{ ok: true; start: RecoveryStart } | Failed> {
  const { credentialId, clientDataJSON, authenticatorData, userHandle } = assertion;
  if (credentialId.length < 1 || credentialId.length > MAX_CREDENTIAL_ID_BYTES) return fail('credential-mismatch');
  // The discovery read is verified here and kept nowhere, and it may carry extension output (PRF over hmac-secret).
  const checked = await checkReadAssertion(clientDataJSON, authenticatorData, challenge, profile);
  if (!checked.ok) return checked;
  if (!userHandle) return fail('user-handle-missing');
  const handle = decodeUserHandle(userHandle, now);
  if (!handle.ok) return handle;

  const signature = derSignatureToRaw(assertion.signature);
  const signed = await assertionSignedBytes(authenticatorData, clientDataJSON);
  const recovered = signature && (await recoverP256PublicKeys(assertion.signature, signed));
  if (!signature || !recovered) return fail('signature-malformed');
  const candidates: PublicKey[] = [];
  for (const key of recovered) if (await verifies(key, signed, signature)) candidates.push(key);
  if (candidates.length === 0) return fail('no-candidate');
  return { ok: true, start: { credentialId: new Uint8Array(credentialId), createdAt: handle.createdAt, candidates, signed, signature } };
}

/** Asks the passkey `credentialId` (Base64url) for an assertion over `input`. */
export type ProveAuthority = (input: ChallengeInput, credentialId: string) => Promise<WebAuthnProof>;

export type RecoveredPublisher = { publisher: PublisherRecord; certificate: AuthorityCertificate };

/**
 * Finds which candidate is the founding key and returns the rebuilt publisher with a fresh,
 * verified epoch-zero authority approval. It asks `prove` for the first candidate's authority proof.
 * When that fails only on its signature, the key is the one other candidate that verifies both
 * signatures, and `prove` is asked once more for that key. Returns a failure for anything else.
 */
export async function completeRecovery(
  start: RecoveryStart,
  profile: VerifierProfile,
  prove: ProveAuthority,
): Promise<{ ok: true; value: RecoveredPublisher } | Failed> {
  const [first, ...others] = start.candidates;
  if (!first) return fail('no-candidate');
  const attempt = await proveFounding(start, first, profile, prove);
  if (attempt.ok) return attempt;
  if (attempt.failure !== 'signature-invalid') return fail(attempt.failure);

  const signed = await assertionSignedBytes(
    decodeBase64Url(attempt.proof.authenticatorData),
    decodeBase64Url(attempt.proof.clientDataJSON),
  );
  const signature = derSignatureToRaw(decodeBase64Url(attempt.proof.signature))!;
  const remaining: PublicKey[] = [];
  for (const key of others) {
    if ((await verifies(key, start.signed, start.signature)) && (await verifies(key, signed, signature))) remaining.push(key);
  }
  if (remaining.length !== 1) return fail(remaining.length === 0 ? 'no-candidate' : 'candidate-ambiguous');
  const second = await proveFounding(start, remaining[0]!, profile, prove);
  return second.ok ? second : fail(second.failure);
}

async function proveFounding(
  start: RecoveryStart,
  candidate: PublicKey,
  profile: VerifierProfile,
  prove: ProveAuthority,
): Promise<{ ok: true; value: RecoveredPublisher } | (Failed & { proof: WebAuthnProof })> {
  const { publisher, authority, authorityHash } = await foundPublisher(candidate, start.credentialId, start.createdAt);
  const key = publisher.foundingKey;
  const input: ChallengeInput = {
    purpose: 'authority',
    commitmentHash: authorityHash,
    keyId: key.keyId,
    nonce: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
  };
  const proof = await prove(input, key.credentialId);
  const verified = await verifyProof(proof, { purpose: 'authority', commitmentHash: authorityHash, key }, profile);
  if (!verified.ok) return { ok: false, failure: verified.failure, proof };
  if (!(await isValidKeyDescriptor(key))) return { ok: false, failure: 'key-descriptor', proof };
  return { ok: true, value: { publisher, certificate: { body: authority, approvals: [proof] } } };
}
