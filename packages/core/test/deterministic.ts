// SYNTHETIC: a fixed P-256 key with deterministic nonces, for recording API fixtures whose bytes
// repeat run to run. WebCrypto ECDSA draws a random nonce, so it cannot produce repeatable
// signatures. This key and its assertions prove fixture determinism only; they are never
// evidence of a real passkey ceremony.
import { createHash, createHmac } from 'node:crypto';
import { encodeBase64Url, type PublicKey } from '@manifest/protocol';
import { authenticatorWith, type SoftwareAuthenticator } from './software-authenticator';

const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const G = {
  x: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  y: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
};
type Point = { x: bigint; y: bigint } | null;

const mod = (a: bigint, m: bigint) => ((a % m) + m) % m;
function power(base: bigint, exponent: bigint, m: bigint) {
  let result = 1n;
  for (let b = mod(base, m), e = exponent; e > 0n; e >>= 1n, b = (b * b) % m) if (e & 1n) result = (result * b) % m;
  return result;
}
const inverse = (a: bigint, m: bigint) => power(a, m - 2n, m);

function add(a: Point, b: Point): Point {
  if (!a) return b;
  if (!b) return a;
  if (a.x === b.x && mod(a.y + b.y, P) === 0n) return null;
  const slope = a.x === b.x ? mod(3n * a.x * a.x - 3n, P) * inverse(2n * a.y, P) : mod(b.y - a.y, P) * inverse(mod(b.x - a.x, P), P);
  const x = mod(slope * slope - a.x - b.x, P);
  return { x, y: mod(slope * (a.x - x) - a.y, P) };
}

function multiply(k: bigint, point: Point): Point {
  let result: Point = null;
  for (let addend = point, e = k; e > 0n; e >>= 1n, addend = add(addend, addend)) if (e & 1n) result = add(result, addend);
  return result;
}

const toBigInt = (bytes: Uint8Array) => BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`);
const toBytes = (value: bigint) => Uint8Array.from(Buffer.from(value.toString(16).padStart(64, '0'), 'hex'));
const sha = (...parts: (string | Uint8Array)[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
};

/** A seeded byte stream: SHA-256 over the seed and a counter. */
export function seededRandom(seed: string): (length: number) => Uint8Array {
  let counter = 0;
  return (length) => {
    const out = new Uint8Array(length);
    for (let filled = 0; filled < length; filled += 32) out.set(sha(seed, String(counter++)).subarray(0, length - filled), filled);
    return out;
  };
}

/** A UUIDv4 from a seeded stream, for request ids. */
export function seededUuid(random: (length: number) => Uint8Array): () => string {
  return () => {
    const bytes = random(16);
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Buffer.from(bytes).toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

/** The fixture authenticator for `seed`: the same key, credential and signatures on every run. */
export function deterministicAuthenticator(seed: string): SoftwareAuthenticator {
  const d = mod(toBigInt(sha('key', seed)), N - 1n) + 1n;
  const q = multiply(d, G)!;
  const publicKey: PublicKey = { alg: 'ES256', crv: 'P-256', x: encodeBase64Url(toBytes(q.x)), y: encodeBase64Url(toBytes(q.y)) };
  const credentialId = sha('credential', seed).subarray(0, 16);
  return authenticatorWith(publicKey, credentialId, async (message) => {
    const e = toBigInt(sha(message));
    // A nonce derived from the key and message, so equal inputs sign equally (in the spirit of RFC 6979).
    const k = mod(toBigInt(new Uint8Array(createHmac('sha256', Buffer.from(toBytes(d))).update(toBytes(e)).digest())), N - 1n) + 1n;
    const r = mod(multiply(k, G)!.x, N);
    const s = mod(inverse(k, N) * (e + r * d), N);
    return new Uint8Array([...toBytes(r), ...toBytes(s)]);
  });
}
