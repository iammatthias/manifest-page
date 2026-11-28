// Section 13: clientDataJSON parses with the protocol number rule, so -0 is rejected, and a byte order
// mark is rejected. Each head proof here is correctly signed over its client data, so only the
// parse can refuse it. SOFTWARE-KEY FIXTURES from the version 1 test world.
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url } from '../../src/base64url';
import { challengeFor, sha256, type ProofPurpose, type PublicationRecord } from '../../src/records';
import { publicationLog, headOf } from '../../src/v2/build';
import { linkOf } from '../../src/v2/link';
import { epochZeroHash, headCommitment, headHash, type ProofPurpose2, type PublicationRecord2, type WebAuthnProof2 } from '../../src/v2/types';
import { rawSignatureToDer } from '../software-authenticator';
import { world } from '../world';
import { PROFILE, verdict } from './press';

async function linkWithClientData(clientDataText: (challenge: string) => Uint8Array, flags = 0x05) {
  const w = await world();
  const v1 = await w.publication(7);
  const publication: PublicationRecord2 = { ...(({ rssEnabled: _, ...rest }: PublicationRecord) => rest)(v1), v: 2 };
  const edition = await w.edition(publication as never, 'One', w.document('<p>One</p>'));
  const log = await publicationLog([edition]);
  const head = await headOf({ publication, revision: 1, log, createdAt: '2026-11-22T09:00:00.000Z', deleted: [] });
  const proof = async (purpose: ProofPurpose2, commitmentHash: string, clientData: (challenge: string) => Uint8Array, flagByte: number, fill: number): Promise<WebAuthnProof2> => {
    const nonce = encodeBase64Url(new Uint8Array(32).fill(fill));
    const challenge = encodeBase64Url(await challengeFor({ purpose: purpose as ProofPurpose, commitmentHash, keyId: w.s.key.keyId, nonce }));
    const bytes = clientData(challenge);
    const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(PROFILE.rpId))), flagByte, 0, 0, 0, 1]);
    const signed = new Uint8Array([...authenticatorData, ...(await sha256(bytes))]);
    return {
      profile: 'webauthn-es256-v1',
      purpose,
      commitmentHash,
      keyId: w.s.key.keyId,
      nonce,
      credentialId: w.s.key.credentialId,
      clientDataJSON: encodeBase64Url(bytes),
      authenticatorData: encodeBase64Url(authenticatorData),
      signature: encodeBase64Url(rawSignatureToDer(await w.s.authenticator.sign(signed))),
    };
  };
  // The head is signed by the world's identity key, active in its key history (MP2-190).
  const authorization = await proof('publication-head', await headCommitment(await epochZeroHash(w.chain), head), clientDataText, flags, 4);
  const material = { publisher: w.publisher, authorityChain: w.chain, head, authorization, publication };
  return linkOf(material, log, { edition, document: w.document('<p>One</p>'), assets: [], publication });
}

const text = (s: string) => new TextEncoder().encode(s);
const plain = (challenge: string) => `{"type":"webauthn.get","challenge":"${challenge}","origin":"${PROFILE.origin}","crossOrigin":false`;

describe('clientDataJSON in a head proof (section 13)', () => {
  test('the well-formed client data verifies, so the signing path is sound', async () => {
    expect(await verdict(await linkWithClientData((c) => text(`${plain(c)}}`)))).toBe('verified');
    expect(await verdict(await linkWithClientData((c) => text(`${plain(c)},"other":7}`)))).toBe('verified');
  });

  test('a leading byte order mark is refused', async () => {
    expect(await verdict(await linkWithClientData((c) => new Uint8Array([0xef, 0xbb, 0xbf, ...text(`${plain(c)}}`)])))).toBe('INVALID_JSON');
  });

  test('-0, a fraction or an exponent is refused by the protocol number rule', async () => {
    for (const number of ['-0', '-1', '1.5', '1e3']) {
      expect(await verdict(await linkWithClientData((c) => text(`${plain(c)},"other":${number}}`)))).toBe('INVALID_JSON');
    }
  });

  test('a duplicate member is refused', async () => {
    expect(await verdict(await linkWithClientData((c) => text(`${plain(c)},"type":"webauthn.get"}`)))).toBe('INVALID_JSON');
  });
});

describe('head proofs inherit the assertion flag rules (MP-PRO-041, SC-14)', () => {
  const good = (c: string) => text(`${plain(c)}}`);
  test('a synced passkey (backup eligible and backed up) signs a head', async () => {
    expect(await verdict(await linkWithClientData(good, 0x1d))).toBe('verified');
  });
  test.each([
    ['backed up without backup eligibility', 0x15],
    ['the extension flag on 37 bytes', 0x85],
    ['the attested-data flag', 0x45],
    ['a reserved bit', 0x07],
    ['no user verification', 0x01],
  ])('a correctly signed head proof with %s is INVALID_PROOF', async (_label, flags) => {
    expect(await verdict(await linkWithClientData(good, flags))).toBe('INVALID_PROOF');
  });
});
