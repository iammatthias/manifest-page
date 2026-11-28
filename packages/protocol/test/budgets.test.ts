// SOFTWARE-KEY FIXTURES. C6: budgets that the decoded bytes already determine are enforced at the
// schema boundary, before any signature verification.
import { describe, expect, spyOn, test } from 'bun:test';
import { verifyProof, type Inspection, type UncheckedInspection, type WebAuthnFailure } from '../src';
import { PROFILE } from './software-authenticator';
import { encodeBase64Url } from '../src/base64url';
import { AT, indexOf, inspect, world } from './world';

const rejection = (inspection: Inspection | UncheckedInspection) =>
  inspection.status === 'rejected' ? { code: inspection.error.code, fieldPath: inspection.error.fieldPath } : inspection.status;

async function withoutSignatureWork(run: () => Promise<Inspection | UncheckedInspection>) {
  const verify = spyOn(crypto.subtle, 'verify');
  try {
    const result = await run();
    return { result: rejection(result), verifications: verify.mock.calls.length };
  } finally {
    verify.mockRestore();
  }
}

describe('budgets checked before cryptography', async () => {
  const w = await world();
  const config = await w.publication();

  test('HTML of 262,145 UTF-8 bytes is SIZE_LIMIT with no signature verified', async () => {
    const doc = w.document(`<p>${'é'.repeat(131_069)}</p>`);
    expect(new TextEncoder().encode(doc.html).length).toBe(262_145);
    const edition = await w.edition(config, 'Long', doc);
    const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, edition, doc]);
    expect(await withoutSignatureWork(() => inspect(bundle))).toEqual({
      result: { code: 'SIZE_LIMIT', fieldPath: `/records/${indexOf(bundle, doc)}/record/html` },
      verifications: 0,
    });
  });

  test('2,049 edition listings across two publications are SIZE_LIMIT with no signature verified', async () => {
    const other = await w.publication(8);
    const listed = async (configuration: typeof config, from: number, to: number) => ({
      ...(await w.listing(configuration, [])),
      editions: Array.from({ length: to - from }, (_, i) => {
        const bytes = new Uint8Array(32);
        new DataView(bytes.buffer).setUint32(0, from + i);
        return { editionHash: encodeBase64Url(bytes), title: 'Listed', sequence: 1, createdAt: AT };
      }),
    });
    const catalog = w.manifest([await listed(config, 0, 1024), await listed(other, 1024, 2049)]);
    const bundle = await w.build(catalog, [config, other]);
    expect(await withoutSignatureWork(() => inspect(bundle))).toEqual({
      result: { code: 'SIZE_LIMIT', fieldPath: `/records/${indexOf(bundle, catalog)}/record/publications` },
      verifications: 0,
    });
  });
});

/** Counts every WebCrypto call that `run` makes: digests, key imports and signature checks. */
async function cryptoCalls<T>(run: () => Promise<T>): Promise<{ result: T; calls: number }> {
  const spies = (['digest', 'importKey', 'verify'] as const).map((name) => spyOn(crypto.subtle, name));
  try {
    const result = await run();
    return { result, calls: spies.reduce((total, spy) => total + spy.mock.calls.length, 0) };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe('C6 residual: every size decided by lengths and declared values precedes cryptography', async () => {
  const w = await world();
  const config = await w.publication();
  const commitment = encodeBase64Url(new Uint8Array(32).fill(3));
  const proof = await w.s.authenticator.prove('snapshot', commitment, w.s.key.keyId);
  const expected = { purpose: 'snapshot' as const, commitmentHash: commitment, key: w.s.key };

  test('transported assets over 12 million declared pixels are SIZE_LIMIT with no hashing or signature work', async () => {
    const assets = Array.from({ length: 12 }, (_, i) => w.asset(i + 1));
    const docs = await Promise.all(
      [0, 1, 2, 3].map(async (n) => {
        const doc = w.document(`<p>${n}</p>`);
        return { doc, edition: await w.edition(config, `Part ${n}`, doc, assets.slice(n * 3, n * 3 + 3)) };
      }),
    );
    const catalog = w.manifest([await w.listing(config, docs.map((d) => d.edition))]);
    const bundle = await w.build(catalog, [config, ...docs.flatMap((d) => [d.doc, d.edition]), ...assets]);
    const outcome = await cryptoCalls(() => inspect(bundle));
    expect({ result: rejection(outcome.result), calls: outcome.calls }).toEqual({ result: { code: 'SIZE_LIMIT', fieldPath: '/records' }, calls: 0 });
  });

  test('twelve rasters under one claimed hash still count twelve times before any hashing', async () => {
    const assets = Array.from({ length: 12 }, () => w.asset(1));
    const doc = w.document('<p>Same</p>');
    const edition = await w.edition(config, 'Same', doc, [assets[0]!]);
    const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, doc, edition, assets[0]!]);
    const entry = bundle.records.find(({ record }) => record.kind === 'asset')!;
    const repeated = { ...bundle, records: [...bundle.records, ...Array.from({ length: 11 }, () => entry)] };
    const outcome = await cryptoCalls(() => inspect(repeated));
    expect({ result: rejection(outcome.result), calls: outcome.calls }).toEqual({ result: { code: 'SIZE_LIMIT', fieldPath: '/records' }, calls: 0 });
  });

  const malformed: Array<[string, Partial<typeof proof>, WebAuthnFailure]> = [
    ['38-byte authenticator data', { authenticatorData: encodeBase64Url(new Uint8Array(38)) }, 'authenticator-data-length'],
    ['36-byte authenticator data', { authenticatorData: encodeBase64Url(new Uint8Array(36)) }, 'authenticator-data-length'],
    ['73-byte signature', { signature: encodeBase64Url(new Uint8Array([0x30, 71, ...new Uint8Array(71)])) }, 'signature-malformed'],
    ['7-byte signature', { signature: encodeBase64Url(new Uint8Array([0x30, 5, 2, 1, 1, 2, 0])) }, 'signature-malformed'],
    ['4,097 bytes of client data', { clientDataJSON: encodeBase64Url(new Uint8Array(4097).fill(0x20)) }, 'client-data-size'],
    ['a 31-byte nonce', { nonce: encodeBase64Url(new Uint8Array(31)) }, 'proof-mismatch'],
    ['a 1,025-byte credential ID', { credentialId: encodeBase64Url(new Uint8Array(1025)) }, 'credential-mismatch'],
  ];
  for (const [name, change, failure] of malformed) {
    test(`standalone verifyProof refuses ${name} with no hashing or key import`, async () => {
      expect(await cryptoCalls(() => verifyProof({ ...proof, ...change }, expected, PROFILE))).toEqual({ result: { ok: false, failure }, calls: 0 });
    });
  }
});
