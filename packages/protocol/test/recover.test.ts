import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  assertionSignedBytes,
  completeRecovery,
  decodeBase64Url,
  decodeUserHandle,
  encodeUserHandle,
  foundPublisher,
  readDiscoveryAssertion,
  recordHash,
  recoverP256PublicKeys,
  USER_HANDLE_EARLIEST,
  verifyProof,
  type AuthorityCertificate,
  type ProveAuthority,
  type PublicKey,
  type PublisherRecord,
} from '../src';
import { PROFILE, rawSignatureToDer, softwareAuthenticator, type SoftwareAuthenticator } from './software-authenticator';

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const FIXTURES = join(import.meta.dir, '../../../spec/conformance/fixtures');
const fixture = async (name: string) => new Uint8Array(await Bun.file(join(FIXTURES, name)).arrayBuffer());

type Bundle = { authorityChain: AuthorityCertificate[]; authorization: { keyId: string } };

const sameKey = (a: PublicKey) => (b: PublicKey) => a.x === b.x && a.y === b.y;

async function verifiesUnder(key: PublicKey, raw: Uint8Array, signed: Uint8Array) {
  const imported = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: key.x, y: key.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, imported, raw as Uint8Array<ArrayBuffer>, signed as Uint8Array<ArrayBuffer>);
}

const toInteger = (bytes: Uint8Array) => bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
const toBytes32 = (value: bigint) => Uint8Array.from({ length: 32 }, (_, i) => Number((value >> BigInt(8 * (31 - i))) & 0xffn));

/** The same signature with s replaced by N − s, which is also valid. Returns [low-s, high-s]. */
function bothForms(raw: Uint8Array): [Uint8Array, Uint8Array] {
  const s = toInteger(raw.subarray(32));
  const flipped = new Uint8Array([...raw.subarray(0, 32), ...toBytes32(N - s)]);
  return s > N / 2n ? [flipped, raw] : [raw, flipped];
}

describe('recoverP256PublicKeys', () => {
  test('recovers the signing key from 300 fresh keys, in both s forms, and every candidate verifies', async () => {
    for (let i = 0; i < 300; i++) {
      const authenticator = await softwareAuthenticator();
      const message = crypto.getRandomValues(new Uint8Array(69));
      for (const raw of bothForms(await authenticator.sign(message))) {
        const candidates = (await recoverP256PublicKeys(rawSignatureToDer(raw), message))!;
        expect(candidates.length).toBe(2);
        expect(candidates.some(sameKey(authenticator.publicKey))).toBe(true);
        for (const candidate of candidates) expect(await verifiesUnder(candidate, raw, message)).toBe(true);
      }
    }
  }, 120_000);

  test('a tampered message or signature does not yield the signing key', async () => {
    for (let i = 0; i < 20; i++) {
      const authenticator = await softwareAuthenticator();
      const message = crypto.getRandomValues(new Uint8Array(69));
      const raw = await authenticator.sign(message);
      const otherMessage = message.slice();
      otherMessage[5]! ^= 1;
      const fromMessage = (await recoverP256PublicKeys(rawSignatureToDer(raw), otherMessage))!;
      expect(fromMessage.some(sameKey(authenticator.publicKey))).toBe(false);
      const otherSignature = raw.slice();
      otherSignature[63]! ^= 1;
      const fromSignature = (await recoverP256PublicKeys(rawSignatureToDer(otherSignature), message)) ?? [];
      expect(fromSignature.some(sameKey(authenticator.publicKey))).toBe(false);
    }
  });

  test('a small r that is also x − N of a curve point yields four candidates, each valid', async () => {
    // Any r that is a curve x coordinate gives (r, s) a valid signature for some key, so a small r
    // reaches the R.x = r + N case that random signatures hit with probability about 2⁻¹²⁸.
    const message = crypto.getRandomValues(new Uint8Array(69));
    const s = toBytes32(0x1234567890abcdefn);
    let found = 0;
    for (let r = 1n; r < 200n && found < 3; r++) {
      const raw = new Uint8Array([...toBytes32(r), ...s]);
      const candidates = (await recoverP256PublicKeys(rawSignatureToDer(raw), message))!;
      if (candidates.length < 4) continue;
      found++;
      expect(candidates.length).toBe(4);
      expect(new Set(candidates.map((c) => c.x + c.y)).size).toBe(4);
      for (const candidate of candidates) expect(await verifiesUnder(candidate, raw, message)).toBe(true);
    }
    expect(found).toBe(3);
  });

  test('malformed DER is rejected', async () => {
    const message = new Uint8Array(69);
    const raw = await (await softwareAuthenticator()).sign(message);
    const der = rawSignatureToDer(raw);
    const zeroR = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x01]);
    const rAtOrder = rawSignatureToDer(new Uint8Array([...toBytes32(N), ...raw.subarray(32)]));
    for (const bad of [new Uint8Array(), raw, der.subarray(0, der.length - 1), new Uint8Array([...der, 0]), zeroR, rAtOrder]) {
      expect(await recoverP256PublicKeys(bad, message)).toBeUndefined();
    }
  });

  test('recovers the corpus keys from the fixture assertion and from the founding approval', async () => {
    const bundle = (await Bun.file(join(FIXTURES, 'valid.bundle.json')).json()) as Bundle;
    const keyOf = (keyId: string) => bundle.authorityChain.flatMap((c) => c.body.activeKeys).find((k) => k.keyId === keyId)!.publicKey;
    // signature.bin is the snapshot authorization, signed by the bundle's epoch-one key.
    const clientDataJSON = await fixture('clientDataJSON.bin');
    const authenticatorData = await fixture('authenticatorData.bin');
    const fromFixture = (await recoverP256PublicKeys(await fixture('signature.bin'), await assertionSignedBytes(authenticatorData, clientDataJSON)))!;
    expect(fromFixture.some(sameKey(keyOf(bundle.authorization.keyId)))).toBe(true);

    const publisher = (await Bun.file(join(FIXTURES, 'publisher.canonical.json')).json()) as PublisherRecord;
    const founding = bundle.authorityChain[0]!.approvals[0]!;
    const signed = await assertionSignedBytes(decodeBase64Url(founding.authenticatorData), decodeBase64Url(founding.clientDataJSON));
    const fromFounding = (await recoverP256PublicKeys(decodeBase64Url(founding.signature), signed))!;
    expect(fromFounding.some(sameKey(publisher.foundingKey.publicKey))).toBe(true);
  });
});

describe('user handle', () => {
  const now = Date.UTC(2026, 10, 21, 12);
  const random24 = new Uint8Array(24).fill(7);

  test('round trips the creation time at both edges of the window', () => {
    for (const milliseconds of [USER_HANDLE_EARLIEST, now, now + 86_400_000]) {
      const handle = encodeUserHandle(milliseconds, random24);
      expect(handle.length).toBe(32);
      expect([...handle.subarray(8)]).toEqual([...random24]);
      expect(decodeUserHandle(handle, now)).toEqual({ ok: true, createdAt: new Date(milliseconds).toISOString() });
    }
    expect(decodeUserHandle(encodeUserHandle(USER_HANDLE_EARLIEST - 1, random24), now)).toEqual({ ok: false, failure: 'user-handle-time' });
    expect(decodeUserHandle(encodeUserHandle(now + 86_400_001, random24), now)).toEqual({ ok: false, failure: 'user-handle-time' });
  });

  test('the encoded time is the big-endian millisecond count', () => {
    const handle = encodeUserHandle(Date.UTC(2026, 10, 21), random24);
    expect(Buffer.from(handle.subarray(0, 8)).toString('hex')).toBe('000001a1fb671800');
  });

  test('refuses a random 32-byte handle from before this layout, and other lengths', () => {
    const legacy = Uint8Array.from(Buffer.from('9c1f6e0a2b7d4c58e3a1f0d29b6c7e4410a5d3f2c8e7b6a5948372615f4e3d2c', 'hex'));
    expect(decodeUserHandle(legacy, now)).toEqual({ ok: false, failure: 'user-handle-time' });
    expect(decodeUserHandle(new Uint8Array(32), now)).toEqual({ ok: false, failure: 'user-handle-time' });
    expect(decodeUserHandle(new Uint8Array(64).fill(255), now)).toEqual({ ok: false, failure: 'user-handle-length' });
    expect(decodeUserHandle(new Uint8Array(32).fill(255), now)).toEqual({ ok: false, failure: 'user-handle-time' });
  });
});

describe('recovery decision', () => {
  const now = Date.UTC(2026, 10, 21, 12);
  const createdAtMs = Date.UTC(2026, 10, 20, 9, 30, 15, 123);

  async function setup() {
    const authenticator = await softwareAuthenticator();
    const handle = encodeUserHandle(createdAtMs, crypto.getRandomValues(new Uint8Array(24)));
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const read = await readDiscoveryAssertion(await authenticator.discover(challenge, handle), challenge, PROFILE, now);
    if (!read.ok) throw new Error(read.failure);
    return { authenticator, start: read.start, challenge, handle };
  }

  /** A prove callback backed by `authenticator`, which counts its ceremonies. */
  function prover(authenticator: SoftwareAuthenticator) {
    const calls: string[] = [];
    const prove: ProveAuthority = async (input, credentialId) => {
      calls.push(credentialId);
      return authenticator.prove(input.purpose, input.commitmentHash, input.keyId, { nonce: input.nonce });
    };
    return { calls, prove };
  }

  test('picks the founding key whichever candidate is tried first, and rebuilds the original records', async () => {
    const { authenticator, start } = await setup();
    const original = await foundPublisher(authenticator.publicKey, authenticator.credentialId, new Date(createdAtMs).toISOString());
    expect(start.candidates.length).toBe(2);
    const counts: number[] = [];
    for (const candidates of [start.candidates, start.candidates.toReversed()]) {
      const { calls, prove } = prover(authenticator);
      const recovered = await completeRecovery({ ...start, candidates }, PROFILE, prove);
      if (!recovered.ok) throw new Error(recovered.failure);
      const { publisher, certificate } = recovered.value;
      expect(publisher).toEqual(original.publisher);
      expect(await recordHash(publisher)).toBe(await recordHash(original.publisher));
      expect(await recordHash(certificate.body)).toBe(original.authorityHash);
      const verified = await verifyProof(certificate.approvals[0]!, { purpose: 'authority', commitmentHash: original.authorityHash, key: publisher.foundingKey }, PROFILE);
      expect(verified).toEqual({ ok: true });
      expect(calls.every((id) => id === publisher.foundingKey.credentialId)).toBe(true);
      counts.push(calls.length);
    }
    expect(counts.toSorted()).toEqual([1, 2]);
  });

  test('a proof from another key or a proof that fails a non-signature check creates nothing', async () => {
    const { start } = await setup();
    const stranger = prover(await softwareAuthenticator());
    const fromStranger = await completeRecovery(start, PROFILE, async (input, credentialId) => {
      const proof = await stranger.prove(input, credentialId);
      return { ...proof, credentialId };
    });
    expect(fromStranger).toEqual({ ok: false, failure: 'no-candidate' });

    const { authenticator, start: second } = await setup();
    const wrongOrigin = await completeRecovery(second, PROFILE, (input) =>
      authenticator.prove(input.purpose, input.commitmentHash, input.keyId, { nonce: input.nonce, origin: 'https://evil.example' }),
    );
    expect(wrongOrigin).toEqual({ ok: false, failure: 'origin-mismatch' });
  });

  test('the first assertion is checked before anything is recovered', async () => {
    const { authenticator, challenge, handle } = await setup();
    const assertion = await authenticator.discover(challenge, handle);
    const read = (a: typeof assertion, c = challenge) => readDiscoveryAssertion(a, c, PROFILE, now);
    expect(await read(assertion, new Uint8Array(32))).toEqual({ ok: false, failure: 'challenge-mismatch' });
    expect(await read({ ...assertion, userHandle: null })).toEqual({ ok: false, failure: 'user-handle-missing' });
    expect(await read({ ...assertion, userHandle: crypto.getRandomValues(new Uint8Array(16)) })).toEqual({ ok: false, failure: 'user-handle-length' });
    const legacy = Uint8Array.from(Buffer.from('9c1f6e0a2b7d4c58e3a1f0d29b6c7e4410a5d3f2c8e7b6a5948372615f4e3d2c', 'hex'));
    expect(await read({ ...assertion, userHandle: legacy })).toEqual({ ok: false, failure: 'user-handle-time' });
    const noUv = assertion.authenticatorData.slice();
    noUv[32] = 0x01;
    expect(await read({ ...assertion, authenticatorData: noUv })).toEqual({ ok: false, failure: 'flags' });
    expect(await read({ ...assertion, signature: assertion.signature.subarray(1) })).toEqual({ ok: false, failure: 'signature-malformed' });
    expect((await read(assertion)).ok).toBe(true);
  });
});
