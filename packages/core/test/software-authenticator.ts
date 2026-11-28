// SYNTHETIC: a WebCrypto P-256 key in this process standing in for a passkey, adapted from
// packages/protocol/test/software-authenticator.ts. Its assertions prove protocol and service
// behavior only; they are never evidence of a real passkey ceremony.
import { challengeFor, encodeBase64Url, sha256, type ChallengeInput, type PublicKey, type VerifierProfile, type WebAuthnProof } from '@manifest/protocol';
import type { SigningInput } from '../src';

export const PROFILE: VerifierProfile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

function rawSignatureToDer(raw: Uint8Array): Uint8Array {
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

export type Overrides = { origin?: string; rpId?: string };

export interface SoftwareAuthenticator {
  publicKey: PublicKey;
  credentialId: Uint8Array;
  /** An assertion over exactly this challenge input; a `head` purpose (version 2) is signed the same way. */
  prove(input: SigningInput, overrides?: Overrides): Promise<WebAuthnProof>;
}

/** An authenticator over a raw P-256 signing function returning r || s, 64 bytes. */
export function authenticatorWith(publicKey: PublicKey, credentialId: Uint8Array, signRaw: (message: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>): SoftwareAuthenticator {
  return {
    publicKey,
    credentialId,
    async prove(input, overrides = {}) {
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({
          type: 'webauthn.get',
          challenge: encodeBase64Url(await challengeFor(input as ChallengeInput)),
          origin: overrides.origin ?? PROFILE.origin,
          crossOrigin: false,
        }),
      );
      const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(overrides.rpId ?? PROFILE.rpId))), 0x05, 0, 0, 0, 1]);
      const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
      return {
        profile: 'webauthn-es256-v1',
        ...(input as ChallengeInput),
        credentialId: encodeBase64Url(credentialId),
        clientDataJSON: encodeBase64Url(clientDataJSON),
        authenticatorData: encodeBase64Url(authenticatorData),
        signature: encodeBase64Url(rawSignatureToDer(await signRaw(signed))),
      };
    },
  };
}

export async function softwareAuthenticator(): Promise<SoftwareAuthenticator> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKey: PublicKey = { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! };
  return authenticatorWith(publicKey, crypto.getRandomValues(new Uint8Array(16)), async (message) =>
    new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, message)),
  );
}
