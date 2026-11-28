import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeBase64Url as b, encodeBase64Url as e } from '../../src/base64url';
import { parseCanonicalJson } from '../../src/codec';
import { ProtocolError } from '../../src/errors';
import { keyIdOf, publicationIdOf, type EditionRecord, type PublisherRecord } from '../../src/records';
import { parseAuthorityRecord, parseContentRecord } from '../../src/schema';
import { parseHead, parsePublicationRecord2, parseWebAuthnProof2 } from '../../src/v2/schema';
import { parseLink, type Link as Link } from '../../src/v2/link';
import { fullTree, nodeHash } from '../../src/v2/tree';
import { headHash, recordHash2, type Head, type PublicationRecord2 } from '../../src/v2/types';
import { loadVectors, tracker } from './vectors';
import { modelV2 } from './model';

type RecordVector = { rule: string; name: string; canonical: string; utf8Bytes: number; digest: string; derivation: string };
const records = loadVectors<{ vectors: RecordVector[] }>('records.json').vectors;
const headVector = loadVectors<{ head: Head; headHash: string; authorization: { keyId: string }; publicKey: PublisherRecord['foundingKey']['publicKey'] }>('head.json');
const corpus = JSON.parse(readFileSync(join(import.meta.dir, '../../../../spec/conformance/vectors.json'), 'utf8'));

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof ProtocolError) return `${error.code} ${error.fieldPath}`;
    throw error;
  }
  return 'accepted';
};

/** Each records.json entry, recomputed by the derivation its name states. */
const derive: Record<string, (value: never) => Promise<string>> = {
  'PublisherRecord (unchanged v1 shape)': (v) => recordHash2(parseContentRecord(v) as never),
  'AuthorityCertificate body (unchanged v1 shape)': (v) => recordHash2(parseAuthorityRecord(v)),
  'PublicationRecord v2': (v) => recordHash2(parsePublicationRecord2(v)),
  'EditionRecord (unchanged v1 shape), sequence 1': (v) => recordHash2(parseContentRecord(v) as never),
  'DocumentRecord (unchanged v1 shape)': (v) => recordHash2(parseContentRecord(v) as never),
  'Head v2, size 9': (v) => headHash(parseHead(v)),
  // Withdrawn record kinds (MP2-016 to MP2-018): their digests are tree values, checked as such.
  'Page of editions 1..32': async ({ editions }: { editions: EditionRecord[] }) => {
    const leaves = await Promise.all(editions.map(async (x) => b(await recordHash2(parseContentRecord(x) as never))));
    return e((await fullTree(leaves)).root);
  },
  'Node over leaves 0..63': async ({ left, right }: { left: string; right: string }) => e(await nodeHash(b(left), b(right))),
  'Frontier of a size-9 tree': async ({ peaks }: { peaks: string[] }) => {
    let acc = b(peaks.at(-1)!);
    for (let i = peaks.length - 2; i >= 0; i--) acc = await nodeHash(b(peaks[i]!), acc);
    return e(acc);
  },
};

describe('records.json', () => {
  const seen = tracker('records.json', records);
  for (const [i, vector] of records.entries()) {
    test(vector.name, async () => {
      const value = parseCanonicalJson(new TextEncoder().encode(vector.canonical));
      expect(new TextEncoder().encode(vector.canonical).length).toBe(vector.utf8Bytes);
      const recompute = derive[vector.name];
      if (!recompute) throw new Error(`no derivation for ${vector.name}`);
      expect(await recompute(value as never)).toBe(vector.digest);
      seen.mark(i);
    });
  }
  seen.expectAll();

  test('the frontier of a size-9 tree folds to the signed head root', () => {
    const frontier = records.find((v) => v.name.startsWith('Frontier'))!;
    expect(frontier.digest).toBe(headVector.head.root);
  });
});

type BrandingVector = { why: string; expect: 'valid' | 'SCHEMA_INVALID'; fieldPath?: string; canonical: string; utf8Bytes: number; digest?: string };

describe('records.json branding (DESIGN.md section 28)', () => {
  const branding = loadVectors<{ branding: BrandingVector[] }>('records.json').branding;
  const seen = tracker('records.json branding', branding);
  for (const [i, vector] of branding.entries()) {
    test(`${vector.why}: ${vector.expect}`, async () => {
      const bytes = new TextEncoder().encode(vector.canonical);
      expect(bytes.length).toBe(vector.utf8Bytes);
      const value = parseCanonicalJson(bytes);
      const { anyRecordHash, brandingProblem } = await modelV2();
      if (vector.expect === 'valid') {
        expect(await recordHash2(parsePublicationRecord2(value))).toBe(vector.digest!);
        expect(await anyRecordHash(value)).toBe(vector.digest!);
        expect(brandingProblem((value as PublicationRecord2).branding)).toBeNull();
      } else {
        expect(code(() => parsePublicationRecord2(value))).toBe(`SCHEMA_INVALID ${vector.fieldPath}`);
        expect(`/branding/${brandingProblem((value as PublicationRecord2).branding)}`).toBe(vector.fieldPath!);
      }
      seen.mark(i);
    });
  }
  seen.expectAll();
});

describe('identifiers', () => {
  test('head.json fingerprints recompute and equal the version 1 corpus', async () => {
    const { head, publicKey } = headVector;
    // The head is signed by the founding key, the identity key active in epoch 0 (MP2-190).
    expect(await keyIdOf(publicKey)).toBe(headVector.authorization.keyId);
    expect(headVector.authorization.keyId).toBe(corpus.identifiers.foundingKeyId);
    expect(head.publisherId).toBe(corpus.identifiers.publisherId);
    expect(await headHash(head)).toBe(headVector.headHash);
    const publication = parseCanonicalJson(new TextEncoder().encode(records.find((v) => v.name === 'PublicationRecord v2')!.canonical)) as PublicationRecord2;
    expect(await publicationIdOf(publication.publisherId, publication.seed)).toBe(head.publicationId);
    expect(await recordHash2(publication)).toBe(head.publicationHash);
  });

  test('the model computes the same digests (differential)', async () => {
    for (const vector of records.filter((v) => !/Page|Node|Frontier/.test(v.name))) {
      const value = JSON.parse(vector.canonical);
      const { anyRecordHash, headHash: modelHeadHash } = await modelV2();
      const model = vector.name.startsWith('Head') ? await modelHeadHash(value) : await anyRecordHash(value);
      expect(model).toBe(vector.digest);
    }
  });
});

describe('strict parsers', () => {
  const publication = () => JSON.parse(records.find((v) => v.name === 'PublicationRecord v2')!.canonical) as Record<string, unknown>;
  const head = () => structuredClone(headVector.head) as unknown as Record<string, unknown>;

  test('a head accepts sizes 0 to 65,536 and nothing else', () => {
    expect(code(() => parseHead({ ...head(), size: 0 }))).toBe('accepted');
    expect(code(() => parseHead({ ...head(), size: 65_536 }))).toBe('accepted');
    expect(code(() => parseHead({ ...head(), size: 65_537 }))).toBe('SCHEMA_INVALID /size');
    expect(code(() => parseHead({ ...head(), revision: 0 }))).toBe('SCHEMA_INVALID /revision');
  });

  test('a head has no author-head members', () => {
    expect(code(() => parseHead({ ...head(), authorityHash: head()['root'] }))).toBe('SCHEMA_INVALID /authorityHash');
  });

  test('unknown and missing members are refused with their pointer', () => {
    expect(code(() => parseHead({ ...head(), previous: null }))).toBe('SCHEMA_INVALID /previous');
    const { root: _, ...rootless } = head();
    expect(code(() => parseHead(rootless))).toBe('SCHEMA_INVALID /root');
    expect(code(() => parsePublicationRecord2({ ...publication(), rssEnabled: true }))).toBe('SCHEMA_INVALID /rssEnabled');
    expect(code(() => parsePublicationRecord2({ ...publication(), hosting: 'none' }))).toBe('SCHEMA_INVALID /hosting');
    // The sidecar setting is withdrawn: a record that carries it, null included, is refused as an unknown member.
    for (const setting of [null, 0, 3]) expect(code(() => parsePublicationRecord2({ ...publication(), sidecar: setting }))).toBe('SCHEMA_INVALID /sidecar');
  });

  test('another version is UNSUPPORTED_VERSION, a non-integer version SCHEMA_INVALID', () => {
    expect(code(() => parseHead({ ...head(), v: 1 }))).toBe('UNSUPPORTED_VERSION /v');
    expect(code(() => parseHead({ ...head(), v: 3 }))).toBe('UNSUPPORTED_VERSION /v');
    expect(code(() => parseHead({ ...head(), v: '2' }))).toBe('SCHEMA_INVALID /v');
    expect(code(() => parsePublicationRecord2({ ...publication(), v: 1 }))).toBe('UNSUPPORTED_VERSION /v');
  });

  test('previous is null exactly at revision 1, as in version 1', () => {
    expect(code(() => parsePublicationRecord2({ ...publication(), previous: headVector.head.root }))).toBe('SCHEMA_INVALID /previous');
    expect(code(() => parsePublicationRecord2({ ...publication(), revision: 2 }))).toBe('SCHEMA_INVALID /previous');
    expect(code(() => parsePublicationRecord2({ ...publication(), revision: 2, previous: headVector.head.root }))).toBe('accepted');
  });

  test('timestamps must be real UTC dates without a leap second (MP2-010)', () => {
    for (const createdAt of ['2026-02-29T00:00:00.000Z', '2026-11-21T23:59:60.000Z', '2026-11-21T24:00:00.000Z', '2026-11-21T10:00:00Z']) {
      expect(code(() => parseHead({ ...head(), createdAt }))).toBe('SCHEMA_INVALID /createdAt');
    }
    expect(code(() => parseHead({ ...head(), createdAt: '2028-02-29T00:00:00.000Z' }))).toBe('accepted');
  });

  test('a head proof parses with purpose head; version 1 purposes still parse and fail later, at step 5', () => {
    const proof = loadVectors<{ authorization: Record<string, unknown> }>('head.json').authorization;
    expect(code(() => parseWebAuthnProof2(proof))).toBe('accepted');
    expect(code(() => parseWebAuthnProof2({ ...proof, purpose: 'snapshot' }))).toBe('accepted');
    expect(code(() => parseWebAuthnProof2({ ...proof, purpose: 'other' }))).toBe('SCHEMA_INVALID /purpose');
    expect(code(() => parseWebAuthnProof2({ ...proof, purpose: 'author-head' }))).toBe('SCHEMA_INVALID /purpose');
  });

  test('a version 1 bundle is UNSUPPORTED_VERSION and a draft is SCHEMA_INVALID as a version 2 payload (MP2-003, MP2-004)', () => {
    expect(code(() => parseLink({ v: 1, kind: 'bundle' }))).toBe('UNSUPPORTED_VERSION /kind');
    expect(code(() => parseLink(JSON.parse(readFileSync(join(import.meta.dir, '../../../../spec/fixtures/draft-share.json'), 'utf8'))))).toBe('SCHEMA_INVALID /kind');
    expect(code(() => parseLink({ v: 3, kind: 'link' }))).toBe('UNSUPPORTED_VERSION /v');
  });

  test('a link that carries a sidecar, or is a publication link, is refused as malformed (the sidecar is withdrawn)', () => {
    const link = loadVectors<{ vectors: Array<{ link: Link }> }>('link.json').vectors[0]!.link;
    expect(code(() => parseLink(link))).toBe('accepted');
    for (const sidecar of [null, { before: [], previous: null, pages: [], content: [] }]) expect(code(() => parseLink({ ...link, sidecar }))).toBe('SCHEMA_INVALID /sidecar');
    expect(code(() => parseLink({ ...link, kind: 'publication-link' }))).toBe('SCHEMA_INVALID /kind');
  });
});
