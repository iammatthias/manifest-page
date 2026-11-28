import { decodeBase64Url, encodeBase64Url } from './base64url';
import type { ErrorCode } from './errors';
import { parseProtocolJson } from './json';
import {
  challengeFor,
  importVerifyKey,
  isValidKeyDescriptor,
  isValidPublicKey,
  MAX_CREDENTIAL_ID_BYTES,
  sha256,
  type KeyDescriptor,
  type ProofPurpose,
  type PublicKey,
  type WebAuthnProof,
} from './records';

export type VerifierProfile = { origin: string; rpId: string };

export type WebAuthnFailure =
  | 'key-descriptor'
  | 'client-data-size'
  | 'attested-credential'
  | 'proof-mismatch'
  | 'client-data-malformed'
  | 'client-data-type'
  | 'origin-mismatch'
  | 'cross-origin'
  | 'challenge-mismatch'
  | 'authenticator-data-length'
  | 'rp-id-mismatch'
  | 'flags'
  | 'credential-mismatch'
  | 'algorithm'
  | 'signature-malformed'
  | 'signature-invalid'
  | 'challenge-length'
  | 'extension-data';

export type ProtocolErrorCode = Extract<
  ErrorCode,
  'WRONG_ORIGIN' | 'INVALID_PROOF' | 'INVALID_SIGNATURE' | 'INVALID_AUTHORITY' | 'INVALID_JSON' | 'SIZE_LIMIT'
>;

export const PROTOCOL_ERROR_CODE: Record<WebAuthnFailure, ProtocolErrorCode> = {
  'key-descriptor': 'INVALID_AUTHORITY',
  'client-data-size': 'SIZE_LIMIT',
  'attested-credential': 'INVALID_PROOF',
  'proof-mismatch': 'INVALID_PROOF',
  'client-data-malformed': 'INVALID_JSON',
  'client-data-type': 'INVALID_PROOF',
  'origin-mismatch': 'WRONG_ORIGIN',
  'cross-origin': 'WRONG_ORIGIN',
  'challenge-mismatch': 'INVALID_PROOF',
  'authenticator-data-length': 'INVALID_PROOF',
  'rp-id-mismatch': 'WRONG_ORIGIN',
  flags: 'INVALID_PROOF',
  'credential-mismatch': 'INVALID_PROOF',
  algorithm: 'INVALID_PROOF',
  'signature-malformed': 'INVALID_SIGNATURE',
  'signature-invalid': 'INVALID_SIGNATURE',
  'challenge-length': 'INVALID_PROOF',
  'extension-data': 'INVALID_PROOF',
};

type Failed = { ok: false; failure: WebAuthnFailure };
export type WebAuthnResult = { ok: true } | Failed;

const fail = (failure: WebAuthnFailure): Failed => ({ ok: false, failure });

const FLAG = { UP: 0x01, RESERVED_1: 0x02, UV: 0x04, BE: 0x08, BS: 0x10, RESERVED_2: 0x20, AT: 0x40, ED: 0x80 };
const RP_ID_HASH_LENGTH = 32;
const ASSERTION_AUTHENTICATOR_DATA_LENGTH = 37;
const MAX_CLIENT_DATA_BYTES = 4096;
const MIN_SIGNATURE_DER_BYTES = 8;
const MAX_SIGNATURE_DER_BYTES = 72;
const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);

async function checkClientData(
  clientDataJSON: Uint8Array,
  type: 'webauthn.create' | 'webauthn.get',
  challenge: Uint8Array,
  profile: VerifierProfile,
): Promise<WebAuthnResult> {
  if (clientDataJSON.length > MAX_CLIENT_DATA_BYTES) return fail('client-data-size');
  let clientData: Record<string, unknown>;
  try {
    // ignoreBOM keeps a leading byte order mark in the text, where the JSON parser rejects it.
    const parsed = parseProtocolJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(clientDataJSON));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail('client-data-malformed');
    clientData = parsed as Record<string, unknown>;
  } catch {
    return fail('client-data-malformed');
  }
  if (clientData['type'] !== type) return fail('client-data-type');
  if (clientData['origin'] !== profile.origin) return fail('origin-mismatch');
  if ('crossOrigin' in clientData && clientData['crossOrigin'] !== false) return fail('cross-origin');
  if ('topOrigin' in clientData && clientData['topOrigin'] !== profile.origin) return fail('cross-origin');
  if (clientData['challenge'] !== encodeBase64Url(challenge)) return fail('challenge-mismatch');
  return { ok: true };
}

async function checkRpIdHash(authenticatorData: Uint8Array, profile: VerifierProfile): Promise<boolean> {
  const expected = await sha256(new TextEncoder().encode(profile.rpId));
  return equalBytes(authenticatorData.subarray(0, RP_ID_HASH_LENGTH), expected);
}

export function derSignatureToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  if (der[0] !== 0x30 || der[1] === undefined || der[1] >= 0x80 || der[1] !== der.length - 2) return undefined;
  const raw = new Uint8Array(64);
  let at = 2;
  for (const offset of [0, 32]) {
    const length = der[at + 1];
    if (der[at] !== 0x02 || length === undefined || length < 1 || length > 33) return undefined;
    const integer = der.subarray(at + 2, at + 2 + length);
    if (integer.length !== length) return undefined;
    if (integer[0]! >= 0x80) return undefined;
    if (integer[0] === 0 && (length === 1 || integer[1]! < 0x80)) return undefined;
    const magnitude = integer[0] === 0 ? integer.subarray(1) : integer;
    if (magnitude.length > 32) return undefined;
    const scalar = magnitude.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
    if (scalar >= P256_ORDER) return undefined;
    raw.set(magnitude, offset + 32 - magnitude.length);
    at += 2 + length;
  }
  return at === der.length ? raw : undefined;
}

/** A proof without its credential id: what `verifyKeyProof` checks. */
export type KeyProof = Omit<WebAuthnProof, 'credentialId'>;

export function verifyProof(
  proof: WebAuthnProof,
  expected: { purpose: ProofPurpose; commitmentHash: string; key: KeyDescriptor },
  profile: VerifierProfile,
): Promise<WebAuthnResult> {
  const { key } = expected;
  return verifyAssertionProof(proof, { purpose: expected.purpose, commitmentHash: expected.commitmentHash, keyId: key.keyId, publicKey: key.publicKey }, profile, {
    given: proof.credentialId,
    expected: key.credentialId,
  });
}

/**
 * `verifyProof` for a verifier that holds a public key and no credential id: the same checks in the
 * same order, without the two on the credential id. The credential id is not in the challenge and
 * not under the signature, so nothing signed goes unchecked. `expected.keyId` MUST be `keyIdOf` of
 * `expected.publicKey`; a caller derives it, as the key check here requires.
 */
export function verifyKeyProof(
  proof: KeyProof,
  expected: { purpose: ProofPurpose; commitmentHash: string; keyId: string; publicKey: PublicKey },
  profile: VerifierProfile,
): Promise<WebAuthnResult> {
  return verifyAssertionProof(proof, expected, profile, null);
}

/** The one proof check. `credential` is the proof's credential id and its key's, or null where the verifier holds none. */
async function verifyAssertionProof(
  proof: KeyProof,
  expected: { purpose: ProofPurpose; commitmentHash: string; keyId: string; publicKey: PublicKey },
  profile: VerifierProfile,
  credential: { given: string; expected: string } | null,
): Promise<WebAuthnResult> {
  // Byte lengths need no cryptography, so they are checked before any key import or hash
  // (PROTOCOL.md section 7). Each returns the failure the later full check would return.
  if (proof.clientDataJSON.length > Math.ceil((MAX_CLIENT_DATA_BYTES * 4) / 3)) return fail('client-data-size');
  let nonce: Uint8Array, clientDataJSON: Uint8Array<ArrayBuffer>, authenticatorData: Uint8Array, signature: Uint8Array, credentialId: Uint8Array | null;
  try {
    nonce = decodeBase64Url(proof.nonce);
    clientDataJSON = decodeBase64Url(proof.clientDataJSON);
    authenticatorData = decodeBase64Url(proof.authenticatorData);
    signature = decodeBase64Url(proof.signature);
    credentialId = credential ? decodeBase64Url(credential.given) : null;
  } catch {
    return fail('proof-mismatch');
  }
  if (clientDataJSON.length > MAX_CLIENT_DATA_BYTES) return fail('client-data-size');
  if (nonce.length !== 32) return fail('proof-mismatch');
  if (credentialId && (credentialId.length < 1 || credentialId.length > MAX_CREDENTIAL_ID_BYTES)) return fail('credential-mismatch');
  if (authenticatorData.length !== ASSERTION_AUTHENTICATOR_DATA_LENGTH) return fail('authenticator-data-length');
  if (signature.length < MIN_SIGNATURE_DER_BYTES || signature.length > MAX_SIGNATURE_DER_BYTES) return fail('signature-malformed');

  const validKey = credential ? isValidKeyDescriptor({ keyId: expected.keyId, credentialId: credential.expected, publicKey: expected.publicKey }) : isValidPublicKey(expected.publicKey, expected.keyId);
  if (!(await validKey)) return fail('key-descriptor');
  if (
    proof.profile !== 'webauthn-es256-v1' ||
    proof.purpose !== expected.purpose ||
    proof.commitmentHash !== expected.commitmentHash ||
    proof.keyId !== expected.keyId
  ) {
    return fail('proof-mismatch');
  }

  const assertion = await checkAssertion(clientDataJSON, authenticatorData, await challengeFor(proof), profile);
  if (!assertion.ok) return assertion;

  if (credential && credential.given !== credential.expected) return fail('credential-mismatch');

  const rawSignature = derSignatureToRaw(signature);
  if (!rawSignature) return fail('signature-malformed');
  const valid = await verifyAssertionSignature(
    expected.publicKey,
    rawSignature,
    await assertionSignedBytes(authenticatorData, clientDataJSON),
  );
  return valid ? { ok: true } : fail('signature-invalid');
}

/**
 * The MP-PRO-041 checks of an assertion that need no key: client data type, origin and challenge,
 * the 37-byte authenticator data, its RP ID hash, and its flags.
 */
export const checkAssertion = (clientDataJSON: Uint8Array, authenticatorData: Uint8Array, challenge: Uint8Array, profile: VerifierProfile): Promise<WebAuthnResult> =>
  assertionChecks(clientDataJSON, authenticatorData, challenge, profile, 'none');

/**
 * The same checks for the assertion of a passkey READ (DESIGN 32.19 part 3): one that is verified in
 * the browser that made it and kept nowhere. A read evaluates the PRF extension, and an authenticator
 * that answers it over CTAP's hmac-secret sets the extension-data flag and appends extension output
 * to the authenticator data (measured on Chromium's virtual authenticator, flags 0x85). So here the
 * extension-data flag is allowed, and then the data is longer than 37 bytes; without it the data is
 * exactly 37. Attested credential data stays forbidden. Never use it for a proof that is kept or sent:
 * MP-PRO-041 holds those to `checkAssertion`.
 */
export const checkReadAssertion = (clientDataJSON: Uint8Array, authenticatorData: Uint8Array, challenge: Uint8Array, profile: VerifierProfile): Promise<WebAuthnResult> =>
  assertionChecks(clientDataJSON, authenticatorData, challenge, profile, 'allowed');

async function assertionChecks(clientDataJSON: Uint8Array, authenticatorData: Uint8Array, challenge: Uint8Array, profile: VerifierProfile, extensions: 'none' | 'allowed'): Promise<WebAuthnResult> {
  const clientData = await checkClientData(clientDataJSON, 'webauthn.get', challenge, profile);
  if (!clientData.ok) return clientData;
  if (authenticatorData.length < ASSERTION_AUTHENTICATOR_DATA_LENGTH) return fail('authenticator-data-length');
  const flags = authenticatorData[RP_ID_HASH_LENGTH]!;
  const extended = extensions === 'allowed' && (flags & FLAG.ED) !== 0;
  if (extended ? authenticatorData.length === ASSERTION_AUTHENTICATOR_DATA_LENGTH : authenticatorData.length !== ASSERTION_AUTHENTICATOR_DATA_LENGTH) return fail('authenticator-data-length');
  if (!(await checkRpIdHash(authenticatorData, profile))) return fail('rp-id-mismatch');
  const required = FLAG.UP | FLAG.UV;
  const forbidden = FLAG.AT | FLAG.RESERVED_1 | FLAG.RESERVED_2 | (extensions === 'allowed' ? 0 : FLAG.ED);
  if ((flags & required) !== required || flags & forbidden) return fail('flags');
  if (flags & FLAG.BS && !(flags & FLAG.BE)) return fail('flags');
  return { ok: true };
}

/** The bytes a WebAuthn assertion signs: authenticator data followed by SHA-256 of the client data. */
export async function assertionSignedBytes(
  authenticatorData: Uint8Array,
  clientDataJSON: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const signed = new Uint8Array(authenticatorData.length + 32);
  signed.set(authenticatorData);
  signed.set(await sha256(clientDataJSON), authenticatorData.length);
  return signed;
}

export async function verifyAssertionSignature(
  publicKey: PublicKey,
  rawSignature: Uint8Array<ArrayBuffer>,
  signed: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  const key = await importVerifyKey(publicKey);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, rawSignature, signed);
}

const AAGUID_LENGTH = 16;
const COSE_ES256_PREFIX = [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
const COSE_Y_HEADER = [0x22, 0x58, 0x20];
const COSE_ES256_LENGTH = COSE_ES256_PREFIX.length + 32 + COSE_Y_HEADER.length + 32;

function readAttestedCredential(
  authenticatorData: Uint8Array,
): { credentialId: Uint8Array; publicKey: PublicKey; trailing: number } | undefined {
  const idLengthAt = ASSERTION_AUTHENTICATOR_DATA_LENGTH + AAGUID_LENGTH;
  if (authenticatorData.length < idLengthAt + 2) return undefined;
  const idLength = (authenticatorData[idLengthAt]! << 8) | authenticatorData[idLengthAt + 1]!;
  const keyAt = idLengthAt + 2 + idLength;
  const cose = authenticatorData.subarray(keyAt, keyAt + COSE_ES256_LENGTH);
  if (idLength < 1 || idLength > MAX_CREDENTIAL_ID_BYTES || cose.length !== COSE_ES256_LENGTH) return undefined;
  const xAt = COSE_ES256_PREFIX.length;
  const yAt = xAt + 32 + COSE_Y_HEADER.length;
  if (!COSE_ES256_PREFIX.every((byte, i) => cose[i] === byte)) return undefined;
  if (!COSE_Y_HEADER.every((byte, i) => cose[xAt + 32 + i] === byte)) return undefined;
  return {
    credentialId: authenticatorData.subarray(idLengthAt + 2, keyAt),
    publicKey: {
      alg: 'ES256',
      crv: 'P-256',
      x: encodeBase64Url(cose.subarray(xAt, xAt + 32)),
      y: encodeBase64Url(cose.subarray(yAt, yAt + 32)),
    },
    trailing: authenticatorData.length - keyAt - COSE_ES256_LENGTH,
  };
}

// ---- Registration extension data (WebAuthn section 6.1: with ED set, a CBOR map follows the credential) ----

/** Nesting bound for extension values. Every WebAuthn extension output in use nests one or two levels. */
const MAX_EXTENSION_DEPTH = 16;

/** One CBOR head (RFC 8949 section 3): major type, argument, and where the content starts. Indefinite lengths and reserved values are refused. */
function cborHead(bytes: Uint8Array, at: number): { major: number; argument: number; info: number; next: number } | undefined {
  const initial = bytes[at];
  if (initial === undefined) return undefined;
  const major = initial >> 5;
  const info = initial & 0x1f;
  if (info < 24) return { major, argument: info, info, next: at + 1 };
  if (info > 27) return undefined;
  const size = 1 << (info - 24);
  if (at + 1 + size > bytes.length) return undefined;
  let argument = 0;
  // Lengths past the input fail below whatever their exact value, so a saturated value is enough.
  for (let i = 0; i < size; i++) argument = Math.min(argument * 256 + bytes[at + 1 + i]!, Number.MAX_SAFE_INTEGER);
  return { major, argument, info, next: at + 1 + size };
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * The end of one well-formed CBOR data item starting at `at`, or undefined. Definite lengths only,
 * strings within the input, text strings valid UTF-8, nesting at most MAX_EXTENSION_DEPTH: the
 * recursion is bounded by that limit, never by the input.
 */
function cborItemEnd(bytes: Uint8Array, at: number, depth: number): number | undefined {
  if (depth > MAX_EXTENSION_DEPTH) return undefined;
  const head = cborHead(bytes, at);
  if (!head) return undefined;
  const { major, argument, info, next } = head;
  const remaining = bytes.length - next;
  switch (major) {
    case 0:
    case 1:
      return next;
    case 2:
    case 3: {
      if (argument > remaining) return undefined;
      if (major === 3) {
        try {
          utf8.decode(bytes.subarray(next, next + argument));
        } catch {
          return undefined;
        }
      }
      return next + argument;
    }
    case 4:
    case 5: {
      const items = major === 4 ? argument : argument * 2;
      if (items > remaining) return undefined;
      let end: number | undefined = next;
      for (let i = 0; i < items && end !== undefined; i++) end = cborItemEnd(bytes, end, depth + 1);
      return end;
    }
    case 6:
      return cborItemEnd(bytes, next, depth + 1);
    default:
      // Major type 7: simple values and floats. A one-byte simple value below 32 is not well-formed.
      return info === 24 && argument < 32 ? undefined : next;
  }
}

/** Exactly one definite-length CBOR map with distinct text-string keys (extension identifiers), and nothing after it. */
function isExtensionMap(bytes: Uint8Array): boolean {
  const head = cborHead(bytes, 0);
  if (!head || head.major !== 5 || head.argument * 2 > bytes.length - head.next) return false;
  const keys = new Set<string>();
  let at: number | undefined = head.next;
  for (let i = 0; i < head.argument; i++) {
    const key = cborHead(bytes, at);
    if (!key || key.major !== 3) return false;
    const keyEnd = cborItemEnd(bytes, at, 1);
    if (keyEnd === undefined) return false;
    const name = utf8.decode(bytes.subarray(key.next, keyEnd));
    if (keys.has(name)) return false;
    keys.add(name);
    at = cborItemEnd(bytes, keyEnd, 1);
    if (at === undefined) return false;
  }
  return at === bytes.length;
}

/** The protocol's registration challenges are 32 random bytes (MP-PRO-030). */
const REGISTRATION_CHALLENGE_BYTES = 32;

/**
 * Registration checks (MP-PRO-030 with WebAuthn section 7.1): a 32-byte challenge, the client
 * data, the RP ID hash, then the flags (UP, UV and AT set; reserved bits clear, as MP-PRO-041
 * requires of every assertion; BS only with BE), the attested ES256 credential, and the extension
 * data the ED flag announces: one well-formed CBOR map when set, no bytes at all when clear.
 */
export async function verifyRegistration(
  registration: {
    credentialId: Uint8Array;
    clientDataJSON: Uint8Array;
    authenticatorData: Uint8Array;
    challenge: Uint8Array;
  },
  profile: VerifierProfile,
): Promise<{ ok: true; publicKey: PublicKey } | Failed> {
  if (registration.challenge.length !== REGISTRATION_CHALLENGE_BYTES) return fail('challenge-length');
  const clientData = await checkClientData(
    registration.clientDataJSON,
    'webauthn.create',
    registration.challenge,
    profile,
  );
  if (!clientData.ok) return clientData;
  const { authenticatorData } = registration;
  if (authenticatorData.length <= ASSERTION_AUTHENTICATOR_DATA_LENGTH) return fail('authenticator-data-length');
  if (!(await checkRpIdHash(authenticatorData, profile))) return fail('rp-id-mismatch');
  const flags = authenticatorData[RP_ID_HASH_LENGTH]!;
  const required = FLAG.UP | FLAG.UV | FLAG.AT;
  if ((flags & required) !== required || flags & (FLAG.RESERVED_1 | FLAG.RESERVED_2)) return fail('flags');
  if (flags & FLAG.BS && !(flags & FLAG.BE)) return fail('flags');
  const attested = readAttestedCredential(authenticatorData);
  if (!attested) return fail('attested-credential');
  if (!equalBytes(attested.credentialId, registration.credentialId)) return fail('credential-mismatch');
  const extensions = authenticatorData.subarray(authenticatorData.length - attested.trailing);
  if (flags & FLAG.ED) {
    if (!isExtensionMap(extensions)) return fail('extension-data');
  } else if (extensions.length !== 0) {
    return fail('authenticator-data-length');
  }
  try {
    await importVerifyKey(attested.publicKey);
  } catch {
    return fail('attested-credential');
  }
  return { ok: true, publicKey: attested.publicKey };
}
