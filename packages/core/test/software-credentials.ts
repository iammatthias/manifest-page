// SYNTHETIC: software P-256 keys standing in for passkeys on several devices, for
// publisher.addCredential and publisher.retireCredential. Registrations use attestation "none"
// and carry the attested key in COSE form, as an authenticator would. They prove protocol and
// service behavior only; they are never evidence of a real passkey ceremony.
import { challengeFor, decodeBase64Url, encodeBase64Url, keyIdOf, sha256, type ChallengeInput, type WebAuthnProof } from '@manifest/protocol';
import { SignerError } from '../src';
import type { CredentialPort } from '../src/credentials';
import { PROFILE, softwareAuthenticator, type SoftwareAuthenticator } from './software-authenticator';

export type Outcome = 'ok' | 'cancel' | 'unavailable';
export type Call = { kind: 'create' } | { kind: 'prove'; purpose: ChallengeInput['purpose']; keyId: string };

const COSE_PREFIX = [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];

/**
 * A credential port over software authenticators. `queue` sets the outcome of the next calls
 * (default ok). `adopt` registers an existing authenticator, such as a world's founding key.
 * `signer` signs publish challenges with whichever device holds the requested key.
 */
export function softwareCredentials(make: (n: number) => Promise<SoftwareAuthenticator> | SoftwareAuthenticator = () => softwareAuthenticator()) {
  const devices = new Map<string, SoftwareAuthenticator>();
  const byKeyId = new Map<string, SoftwareAuthenticator>();
  const outcomes: Outcome[] = [];
  const calls: Call[] = [];
  let created = 0;

  const next = () => {
    const outcome = outcomes.shift() ?? 'ok';
    if (outcome === 'cancel') throw new SignerError('cancelled');
    if (outcome === 'unavailable') throw new SignerError('unavailable');
  };

  async function adopt(device: SoftwareAuthenticator) {
    devices.set(encodeBase64Url(device.credentialId), device);
    byKeyId.set(await keyIdOf(device.publicKey), device);
  }

  const port: CredentialPort = {
    async create({ challenge }) {
      calls.push({ kind: 'create' });
      next();
      const device = await make(++created);
      await adopt(device);
      const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: PROFILE.origin, crossOrigin: false }));
      const id = device.credentialId;
      const authenticatorData = new Uint8Array([
        ...(await sha256(new TextEncoder().encode(PROFILE.rpId))),
        0x45, 0, 0, 0, 0,
        ...new Uint8Array(16),
        id.length >> 8, id.length & 0xff,
        ...id,
        ...COSE_PREFIX,
        ...decodeBase64Url(device.publicKey.x),
        0x22, 0x58, 0x20,
        ...decodeBase64Url(device.publicKey.y),
      ]);
      return { credentialId: encodeBase64Url(id), clientDataJSON: encodeBase64Url(clientDataJSON), authenticatorData: encodeBase64Url(authenticatorData), transports: ['usb'] };
    },
    async prove(input, credentialId) {
      calls.push({ kind: 'prove', purpose: input.purpose, keyId: input.keyId });
      next();
      const device = devices.get(credentialId);
      if (!device) throw new SignerError('unavailable');
      // The challenge is recomputed by the verifier; this only checks the port got a full input.
      await challengeFor(input);
      return device.prove(input);
    },
  };

  return {
    port,
    calls,
    adopt,
    queue: (...next: Outcome[]) => void outcomes.push(...next),
    /** Removes a device, as when it is lost. */
    lose: async (device: SoftwareAuthenticator) => {
      devices.delete(encodeBase64Url(device.credentialId));
      byKeyId.delete(await keyIdOf(device.publicKey));
    },
    device: (keyId: string) => byKeyId.get(keyId),
    signer: async (input: ChallengeInput): Promise<WebAuthnProof> => {
      const device = byKeyId.get(input.keyId);
      if (!device) throw new SignerError('unavailable');
      return device.prove(input);
    },
  };
}

export type SoftwareCredentials = ReturnType<typeof softwareCredentials>;
