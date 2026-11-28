import {
  challengeFor,
  decodeBase64Url,
  encodeBase64Url,
  sha256,
  type ProofPurpose,
  type PublicKey,
  type DiscoveryAssertion,
  type VerifierProfile,
  type WebAuthnProof,
} from '../src';

export const PROFILE: VerifierProfile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

export function rawSignatureToDer(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const magnitude = bytes.subarray(start);
    const padded = magnitude[0]! >= 0x80 ? [0, ...magnitude] : [...magnitude];
    return [0x02, padded.length, ...padded];
  };
  const body = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

export interface SoftwareAuthenticator {
  publicKey: PublicKey;
  credentialId: Uint8Array;
  prove(
    purpose: ProofPurpose,
    commitmentHash: string,
    keyId: string,
    overrides?: { origin?: string; flags?: number; rpId?: string; extraAuthenticatorData?: readonly number[]; type?: string; clientDataPadding?: string; clientDataPrefix?: readonly number[]; nonce?: string },
  ): Promise<WebAuthnProof>;
  /** Signs `bytes` with the private key and returns the 64-byte P1363 signature. */
  sign(bytes: Uint8Array): Promise<Uint8Array>;
  /** A discoverable-credential assertion over `challenge` that returns `userHandle`. */
  discover(challenge: Uint8Array, userHandle: Uint8Array | null): Promise<DiscoveryAssertion>;
}

export async function softwareAuthenticator(): Promise<SoftwareAuthenticator> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKey: PublicKey = { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! };
  const credentialId = crypto.getRandomValues(new Uint8Array(16));

  return {
    publicKey,
    credentialId,
    async prove(purpose, commitmentHash, keyId, overrides = {}) {
      const nonce = overrides.nonce ?? encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = await challengeFor({ purpose, commitmentHash, keyId, nonce });
      const clientDataJSON = new Uint8Array([
        ...(overrides.clientDataPrefix ?? []),
        ...new TextEncoder().encode(JSON.stringify({
          type: overrides.type ?? 'webauthn.get',
          challenge: encodeBase64Url(challenge),
          origin: overrides.origin ?? PROFILE.origin,
          crossOrigin: false,
          ...(overrides.clientDataPadding === undefined ? {} : { padding: overrides.clientDataPadding }),
        })),
      ]);
      const authenticatorData = new Uint8Array([
        ...(await sha256(new TextEncoder().encode(overrides.rpId ?? PROFILE.rpId))),
        overrides.flags ?? 0x05,
        0, 0, 0, 1,
        ...(overrides.extraAuthenticatorData ?? []),
      ]);
      const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
      const raw = new Uint8Array(
        await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed),
      );
      return {
        profile: 'webauthn-es256-v1',
        purpose,
        commitmentHash,
        keyId,
        nonce,
        credentialId: encodeBase64Url(credentialId),
        clientDataJSON: encodeBase64Url(clientDataJSON),
        authenticatorData: encodeBase64Url(authenticatorData),
        signature: encodeBase64Url(rawSignatureToDer(raw)),
      };
    },
    async sign(bytes) {
      return new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, bytes as Uint8Array<ArrayBuffer>));
    },
    async discover(challenge, userHandle) {
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({ type: 'webauthn.get', challenge: encodeBase64Url(challenge), origin: PROFILE.origin, crossOrigin: false }),
      );
      const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(PROFILE.rpId))), 0x05, 0, 0, 0, 2]);
      const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed));
      return { credentialId, clientDataJSON, authenticatorData, signature: rawSignatureToDer(raw), userHandle };
    },
  };
}

export async function softwareRegistration(
  authenticator: SoftwareAuthenticator,
  overrides: {
    flags?: number;
    rpId?: string;
    type?: string;
    attestedCredentialId?: Uint8Array;
    coseAlgorithmByte?: number;
    truncateAt?: number;
    trailing?: readonly number[];
    challenge?: Uint8Array;
  } = {},
) {
  const challenge = overrides.challenge ?? crypto.getRandomValues(new Uint8Array(32));
  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: overrides.type ?? 'webauthn.create',
      challenge: encodeBase64Url(challenge),
      origin: PROFILE.origin,
      crossOrigin: false,
    }),
  );
  const attestedId = overrides.attestedCredentialId ?? authenticator.credentialId;
  const full = new Uint8Array([
    ...(await sha256(new TextEncoder().encode(overrides.rpId ?? PROFILE.rpId))),
    overrides.flags ?? 0x45,
    0, 0, 0, 0,
    ...new Uint8Array(16),
    attestedId.length >> 8, attestedId.length & 0xff,
    ...attestedId,
    0xa5, 0x01, 0x02, 0x03, overrides.coseAlgorithmByte ?? 0x26, 0x20, 0x01, 0x21, 0x58, 0x20,
    ...decodeBase64Url(authenticator.publicKey.x),
    0x22, 0x58, 0x20,
    ...decodeBase64Url(authenticator.publicKey.y),
    ...(overrides.trailing ?? []),
  ]);
  return {
    credentialId: authenticator.credentialId,
    clientDataJSON,
    authenticatorData: full.subarray(0, overrides.truncateAt ?? full.length),
    challenge,
  };
}
