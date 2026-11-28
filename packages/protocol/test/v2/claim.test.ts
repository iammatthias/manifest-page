// factory/protocol-v2/vectors/claim.json (DESIGN 31.5, MP2-210 to MP2-212): the partial form of a head
// proof and of a close proof, checked with a public key and no key history. Each verdict comes from
// v2.ts claimFault, a second implementation written from the design text. This file checks that
// verifyHeadClaim and verifyCloseClaim reach it, that the full and the partial entry points agree on
// every link in the vectors, and that the full check still covers the identifiers.
// SOFTWARE-KEY FIXTURES throughout.
import { describe, expect, test } from 'bun:test';
import { verifyAuthorityChain } from '../../src/authority';
import { ProtocolError } from '../../src/errors';
import { canonicalize, type JsonValue } from '../../src/json';
import { keyIdOf, type PublicKey, type PublisherRecord } from '../../src/records';
import { parseClaimProof, parseHeadClaim, verifyCloseClaim, verifyHeadClaim, verifyHeadProof, type ClaimProof, type Link } from '../../src/v2/link';
import { claimCommitment, closeCommitment, epochZeroHash, headClaim, headCommitment, publicationIdentity, type Head, type HeadClaim, type WebAuthnProof2 } from '../../src/v2/types';
import { PROFILE } from './press';
import { loadVectors, tracker } from './vectors';

type HeadVector = { why: string; expect: string; claim: HeadClaim; proof: ClaimProof; publicKey: PublicKey };
type CloseVector = { why: string; expect: string; commitment: string; proof: ClaimProof; publicKey: PublicKey };
const file = loadVectors<{ authority: string; publisherId: string; publicationId: string; identity: string; head: Head; claim: HeadClaim; canonicalClaim: string; commitment: string; heads: HeadVector[]; closes: CloseVector[] }>('claim.json');
const heads = tracker('claim.json heads', file.heads);
const closes = tracker('claim.json closes', file.closes);

const codeOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return 'verified';
  } catch (error) {
    if (error instanceof ProtocolError) return error.code;
    throw error;
  }
};
const partial = ({ nonce, clientDataJSON, authenticatorData, signature }: WebAuthnProof2): ClaimProof => ({ nonce, clientDataJSON, authenticatorData, signature });

describe('claim.json', () => {
  test('the identity, the claim and the commitment recompute from the head and epoch 0', async () => {
    expect(await publicationIdentity(file.authority, file.publisherId, file.publicationId)).toBe(file.identity);
    expect(await headClaim(file.authority, file.head)).toEqual(file.claim);
    expect(canonicalize(file.claim as unknown as JsonValue)).toBe(file.canonicalClaim);
    expect(await claimCommitment(file.claim)).toBe(file.commitment);
    expect(await headCommitment(file.authority, file.head)).toBe(file.commitment);
  });

  file.heads.forEach((vector, index) => {
    heads.mark(index);
    test(`head, ${vector.expect}: ${vector.why}`, async () => {
      expect(await codeOf(() => verifyHeadClaim(vector.claim, vector.proof, vector.publicKey, PROFILE))).toBe(vector.expect);
    });
  });
  heads.expectAll();

  file.closes.forEach((vector, index) => {
    closes.mark(index);
    test(`close, ${vector.expect}: ${vector.why}`, async () => {
      expect(await codeOf(() => verifyCloseClaim(vector.commitment, vector.proof, vector.publicKey, PROFILE))).toBe(vector.expect);
    });
  });
  closes.expectAll();

  test('the partial check returns the fingerprint of the key it was given', async () => {
    const [valid] = file.heads;
    expect(await verifyHeadClaim(valid!.claim, valid!.proof, valid!.publicKey, PROFILE)).toEqual({ keyId: await keyIdOf(valid!.publicKey) });
  });

  test('a proof made at another origin is WRONG_ORIGIN', async () => {
    const [valid] = file.heads;
    expect(await codeOf(() => verifyHeadClaim(valid!.claim, valid!.proof, valid!.publicKey, { origin: 'https://manifest.page', rpId: 'manifest.page' }))).toBe('WRONG_ORIGIN');
  });

  test('a claim or a proof outside its shape is SCHEMA_INVALID, and a key that is not P-256 is INVALID_AUTHORITY', async () => {
    const { claim, proof, publicKey } = file.heads[0]!;
    const refused = (change: object) => codeOf(() => verifyHeadClaim({ ...claim, ...change } as never, proof, publicKey, PROFILE));
    expect(await refused({ publicationId: file.publicationId })).toBe('SCHEMA_INVALID');
    expect(await refused({ size: -1 })).toBe('SCHEMA_INVALID');
    expect(await refused({ size: 1.5 })).toBe('SCHEMA_INVALID');
    expect(await refused({ revision: 0 })).toBe('SCHEMA_INVALID');
    expect(await refused({ revision: 4_294_967_296 })).toBe('SCHEMA_INVALID');
    expect(await refused({ identity: 'short' })).toBe('SCHEMA_INVALID');
    expect(await refused({ deleted: null })).toBe('SCHEMA_INVALID');
    expect(await codeOf(() => verifyHeadClaim(claim, { ...proof, credentialId: 'AAAA' } as never, publicKey, PROFILE))).toBe('SCHEMA_INVALID');
    expect(await codeOf(() => verifyHeadClaim(claim, proof, { ...publicKey, crv: 'P-384' } as never, PROFILE))).toBe('INVALID_AUTHORITY');
    expect(await codeOf(() => verifyHeadClaim(claim, proof, { ...publicKey, extra: 1 } as never, PROFILE))).toBe('INVALID_AUTHORITY');
    expect(await codeOf(() => verifyHeadClaim(claim, proof, null as never, PROFILE))).toBe('INVALID_AUTHORITY');
    expect(() => parseHeadClaim(claim)).not.toThrow();
    expect(() => parseClaimProof(proof)).not.toThrow();
  });
});

describe('the full and the partial check agree', () => {
  type LinkVector = { name?: string; why?: string; expect: string; link: Link };
  const links = [...loadVectors<{ vectors: LinkVector[] }>('head-key.json').vectors, ...loadVectors<{ vectors: LinkVector[] }>('link.json').vectors].filter((v) => v.expect === 'verified' || v.expect === 'valid');

  test('there are verified links to compare', () => expect(links.length).toBeGreaterThan(5));

  for (const [i, { link, name, why }] of links.entries()) {
    test(`link ${i}: ${name ?? why ?? 'valid'}`, async () => {
      const publisher = link.records.find((r): r is PublisherRecord => r.kind === 'publisher')!;
      const authority = await verifyAuthorityChain(publisher, link.authorityChain, PROFILE, '/authorityChain', '/publisher', { epochZeroApproval: 'optional' });
      const epochZero = await epochZeroHash(link.authorityChain);
      const key = await verifyHeadProof(link.head, link.authorization, epochZero, authority, PROFILE);
      const claim = await headClaim(epochZero, link.head);
      expect(await claimCommitment(claim)).toBe(link.authorization.commitmentHash);
      expect(await verifyHeadClaim(claim, partial(link.authorization), key.publicKey, PROFILE)).toEqual({ keyId: key.keyId });
      // The claim holds neither identifier, and the identity is not either of them.
      expect(Object.keys(claim).sort()).toEqual(['createdAt', ...(link.head.deleted === undefined ? [] : ['deleted']), 'identity', 'publicationHash', 'revision', 'root', 'size']);
      expect([link.head.publisherId, link.head.publicationId]).not.toContain(claim.identity);
      // The full check still covers every member of the head, the identifiers included.
      for (const change of [{ publisherId: link.head.publicationId }, { publicationId: link.head.publisherId }, { publicationHash: link.head.root }, { size: link.head.size + 1 }, { root: link.head.publicationHash }, { revision: link.head.revision + 1 }, { createdAt: '2001-01-01T00:00:00.000Z' }, { deleted: link.head.root }]) {
        expect(await codeOf(() => verifyHeadProof({ ...link.head, ...change }, link.authorization, epochZero, authority, PROFILE))).toBe('INVALID_PROOF');
      }
      // `v` and `kind` are not under the digest; the tag stands for them, and the full check compares them.
      for (const change of [{ v: 3 }, { kind: 'author-head' }]) expect(await codeOf(() => verifyHeadProof({ ...link.head, ...change } as never, link.authorization, epochZero, authority, PROFILE))).toBe('INVALID_PROOF');
      // Another epoch 0 gives another identity: the proof does not move to another key history.
      expect(await codeOf(() => verifyHeadProof(link.head, link.authorization, link.head.root, authority, PROFILE))).toBe('INVALID_PROOF');
      // A close of this publication commits to the same identity the head's claim carries.
      expect(await closeCommitment(link.authorityChain, link.head.publicationId)).toBe(claim.identity);
    });
  }
});
