import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  canonicalize,
  decodeBase64Url,
  encodeBase64Url,
  foundPublisher,
  keyIdOf,
  PROTOCOL_ERROR_CODE,
  recordHash,
  snapshotHash,
  verifyProof,
  type AuthorityCertificate,
  type JsonValue,
  type KeyDescriptor,
  type ProofPurpose,
  type PublisherRecord,
  type Snapshot,
  type WebAuthnProof,
} from '../src';
import { PROFILE } from './software-authenticator';

const CONFORMANCE = join(import.meta.dir, '../../../spec/conformance');
const json = (path: string) => Bun.file(join(CONFORMANCE, path)).json();
const vectors = await json('vectors.json');

type Bundle = {
  authorityChain: AuthorityCertificate[];
  authorization: WebAuthnProof;
  snapshot: Snapshot;
  records: Array<{ hash: string; record: { kind: string } }>;
};

async function proofChecks(bundle: Bundle) {
  const keys = new Map<string, KeyDescriptor>();
  for (const { body } of bundle.authorityChain) for (const key of body.activeKeys) keys.set(key.keyId, key);
  const checks: Array<{ proof: WebAuthnProof; purpose: ProofPurpose; commitmentHash: string }> = [];
  for (const { body, approvals } of bundle.authorityChain) {
    const commitmentHash = await recordHash(body);
    for (const proof of approvals) checks.push({ proof, purpose: proof.purpose, commitmentHash });
  }
  checks.push({ proof: bundle.authorization, purpose: 'snapshot', commitmentHash: await snapshotHash(bundle.snapshot) });
  return Promise.all(
    checks.map(({ proof, purpose, commitmentHash }) =>
      verifyProof(proof, { purpose, commitmentHash, key: keys.get(proof.keyId)! }, PROFILE),
    ),
  );
}

describe('canonical corpus (spec 1.1.0 software-key fixtures)', () => {
  test.each(vectors.canonicalJson as Array<{ name: string; input: JsonValue; canonicalUtf8Base64url: string }>)(
    'canonical JSON vector $name',
    ({ input, canonicalUtf8Base64url }) => {
      expect(encodeBase64Url(new TextEncoder().encode(canonicalize(input)))).toBe(canonicalUtf8Base64url);
    },
  );

  test('founding the fixture key reproduces the publisher record bytes and identifiers', async () => {
    const fixtureText = await Bun.file(join(CONFORMANCE, 'fixtures/publisher.canonical.json')).text();
    const fixture = JSON.parse(fixtureText) as PublisherRecord;
    const { publisher } = await foundPublisher(
      fixture.foundingKey.publicKey,
      decodeBase64Url(fixture.foundingKey.credentialId),
      fixture.createdAt,
    );
    expect(canonicalize(publisher)).toBe(fixtureText);
    expect(publisher.publisherId).toBe(vectors.identifiers.publisherId);
    expect(await keyIdOf(publisher.foundingKey.publicKey)).toBe(vectors.identifiers.foundingKeyId);
    expect(await recordHash(publisher)).toBe(vectors.identifiers.recordHashes.publisher);
  });

  test('founding the fixture key reproduces the epoch-zero authority hash', async () => {
    const bundle = (await json('fixtures/valid.bundle.json')) as Bundle;
    const founding = bundle.authorityChain[0]!;
    const key = founding.body.activeKeys[0]!;
    const { authority, authorityHash } = await foundPublisher(
      key.publicKey,
      decodeBase64Url(key.credentialId),
      founding.body.createdAt,
    );
    expect(authority).toEqual(founding.body);
    expect(authorityHash).toBe(founding.approvals[0]!.commitmentHash);
  });

  test('the snapshot hash matches the vector', async () => {
    const bundle = (await json('fixtures/valid.bundle.json')) as Bundle;
    expect(await snapshotHash(bundle.snapshot)).toBe(vectors.identifiers.snapshotHash);
  });

  test('every proof in the valid bundle verifies', async () => {
    const results = await proofChecks((await json('fixtures/valid.bundle.json')) as Bundle);
    expect(results).toHaveLength(4);
    expect(results.every((result) => result.ok)).toBe(true);
  });

  test.each([
    ['tampered-signature', 'INVALID_SIGNATURE'],
    ['wrong-origin', 'WRONG_ORIGIN'],
    ['wrong-rp', 'WRONG_ORIGIN'],
    ['missing-user-verification', 'INVALID_PROOF'],
  ] as const)('the %s bundle fails a proof with %s', async (name, expectedError) => {
    expect(vectors.invalidBundles).toContainEqual(expect.objectContaining({ name, expectedError }));
    const results = await proofChecks((await json(`fixtures/${name}.bundle.json`)) as Bundle);
    const codes = results.flatMap((result) => (result.ok ? [] : [PROTOCOL_ERROR_CODE[result.failure]]));
    expect(codes).toContain(expectedError);
  });
});
