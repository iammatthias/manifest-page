/**
 * SOFTWARE-KEY FIXTURE SIGNER. Deterministic ES256 (RFC 6979 nonces) with public private scalars,
 * so the vectors reproduce byte for byte. Never a passkey ceremony and never production evidence.
 * Every signature it makes is checked with WebCrypto before use.
 */
import { decodeBase64Url, encodeBase64Url } from '../../packages/protocol/src/base64url';
import { challengeFor, sha256, type PublicKey } from '../../packages/protocol/src/records';
import { concat, type Bytes } from './tree';

const p = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const G = { x: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, y: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n };
type Point = { x: bigint; y: bigint } | null;

const mod = (a: bigint, m: bigint) => ((a % m) + m) % m;
function inv(a: bigint, m: bigint) {
  let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1];
  }
  return mod(s0, m);
}
function add(P: Point, Q: Point): Point {
  if (!P) return Q;
  if (!Q) return P;
  if (P.x === Q.x && mod(P.y + Q.y, p) === 0n) return null;
  const l = P.x === Q.x ? mod((3n * P.x * P.x - 3n) * inv(2n * P.y, p), p) : mod((Q.y - P.y) * inv(Q.x - P.x, p), p);
  const x = mod(l * l - P.x - Q.x, p);
  return { x, y: mod(l * (P.x - x) - P.y, p) };
}
function mul(k: bigint, P: Point): Point {
  let R: Point = null;
  for (let A = P; k > 0n; k >>= 1n, A = add(A, A)) if (k & 1n) R = add(R, A);
  return R;
}
const toBytes = (x: bigint) => Uint8Array.from({ length: 32 }, (_, i) => Number((x >> BigInt(8 * (31 - i))) & 0xffn));
const toInt = (b: Uint8Array) => b.reduce((a, x) => (a << 8n) | BigInt(x), 0n);

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', key as Bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data as Bytes));
}

/** RFC 6979 section 3.2 for P-256 and SHA-256, then r and s as 64 bytes. */
async function signRaw(d: bigint, message: Uint8Array): Promise<Bytes> {
  const h = await sha256(message);
  const z = mod(toInt(h), n);
  const x = toBytes(d);
  let V: Bytes = new Uint8Array(32).fill(1);
  let K: Bytes = new Uint8Array(32);
  K = await hmac(K, concat(V, [0], x, toBytes(z)));
  V = await hmac(K, V);
  K = await hmac(K, concat(V, [1], x, toBytes(z)));
  V = await hmac(K, V);
  for (;;) {
    V = await hmac(K, V);
    const k = toInt(V);
    if (k >= 1n && k < n) {
      const r = mod(mul(k, G)!.x, n);
      const s = mod(inv(k, n) * (z + r * d), n);
      if (r !== 0n && s !== 0n) return concat(toBytes(r), toBytes(s));
    }
    K = await hmac(K, concat(V, [0]));
    V = await hmac(K, V);
  }
}

function der(raw: Uint8Array): Bytes {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const m = b.subarray(i);
    return m[0]! >= 0x80 ? [2, m.length + 1, 0, ...m] : [2, m.length, ...m];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

export type FixtureKey = { scalar: bigint; publicKey: PublicKey; credentialId: string };

export async function fixtureKey(scalar: bigint): Promise<FixtureKey> {
  const Q = mul(scalar, G)!;
  const credentialId = encodeBase64Url((await sha256(new TextEncoder().encode(`fixture credential ${scalar}`))).subarray(0, 16));
  return { scalar, publicKey: { alg: 'ES256', crv: 'P-256', x: encodeBase64Url(toBytes(Q.x)), y: encodeBase64Url(toBytes(Q.y)) }, credentialId };
}

export type Proof = {
  profile: 'webauthn-es256-v1';
  purpose: string;
  commitmentHash: string;
  keyId: string;
  nonce: string;
  credentialId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
};

/** A WebAuthn-shaped assertion over `commitmentHash`, with a nonce derived from `label`. */
export const prove = (key: FixtureKey, keyId: string, purpose: string, commitmentHash: string, label: string): Promise<Proof> =>
  proveClientData(key, keyId, purpose, commitmentHash, label, (challenge) => JSON.stringify({ type: 'webauthn.get', challenge, origin: 'https://studio.manifest.page', crossOrigin: false }));

/**
 * The same assertion over client data the caller writes around the Base64url challenge (the
 * clientDataJSON vectors). The signature is always valid, so only the parse can refuse it.
 */
export async function proveClientData(key: FixtureKey, keyId: string, purpose: string, commitmentHash: string, label: string, clientDataOf: (challenge: string) => string | Uint8Array): Promise<Proof> {
  const nonce = encodeBase64Url(await sha256(new TextEncoder().encode(`fixture nonce ${label}`)));
  const challenge = await challengeFor({ purpose: purpose as never, commitmentHash, keyId, nonce });
  const written = clientDataOf(encodeBase64Url(challenge));
  const clientData = typeof written === 'string' ? new TextEncoder().encode(written) : written;
  const authenticatorData = concat(await sha256(new TextEncoder().encode('studio.manifest.page')), [0x05, 0, 0, 0, 1]);
  const signed = concat(authenticatorData, await sha256(clientData));
  const raw = await signRaw(key.scalar, signed);
  const verifier = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: key.publicKey.x, y: key.publicKey.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, raw, signed))) throw new Error('fixture signature does not verify');
  return {
    profile: 'webauthn-es256-v1',
    purpose,
    commitmentHash,
    keyId,
    nonce,
    credentialId: key.credentialId,
    clientDataJSON: encodeBase64Url(clientData),
    authenticatorData: encodeBase64Url(authenticatorData),
    signature: encodeBase64Url(der(raw)),
  };
}

/** WebCrypto check of a proof's signature and challenge, as a verifier would run it (steps 3 and 7 of MP-PRO-041). */
export async function checkProof(proof: Proof, publicKey: PublicKey): Promise<boolean> {
  const clientData = decodeBase64Url(proof.clientDataJSON);
  const parsed = JSON.parse(new TextDecoder().decode(clientData));
  const challenge = await challengeFor({ purpose: proof.purpose as never, commitmentHash: proof.commitmentHash, keyId: proof.keyId, nonce: proof.nonce });
  if (parsed.challenge !== encodeBase64Url(challenge)) return false;
  const sig = decodeBase64Url(proof.signature);
  // Minimal DER parse for fixture signatures.
  const rLen = sig[3]!;
  const r = sig.subarray(4, 4 + rLen);
  const s = sig.subarray(6 + rLen);
  const pad = (b: Uint8Array) => (b.length > 32 ? b.subarray(b.length - 32) : concat(new Uint8Array(32 - b.length), b));
  const raw = concat(pad(r), pad(s));
  const signed = concat(decodeBase64Url(proof.authenticatorData), await sha256(clientData));
  const verifier = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: publicKey.x, y: publicKey.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, raw, signed);
}
