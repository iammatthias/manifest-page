// Every bundle here was signed by the corpus's software fixture keys (private scalars 1 and 2).
// They prove protocol encoding, never a passkey ceremony.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  canonicalize,
  encodeBase64Url,
  encodeBundleFile,
  encodeBundleJson,
  inspectBundle,
  recordHash,
  sha256,
  type ContentPolicy,
  type ContentRecord,
  type Inspection, type UncheckedInspection,
  type Transport,
} from '../src';
import { PROFILE } from './software-authenticator';

const CONFORMANCE = join(import.meta.dir, '../../../spec/conformance');
const bytes = async (path: string) => new Uint8Array(await Bun.file(join(CONFORMANCE, path)).arrayBuffer());
const vectors = await Bun.file(join(CONFORMANCE, 'vectors.json')).json();
const json = async (path: string): Promise<Transport> => ({ form: 'json', bytes: await bytes(path) });

/** The reference implementation's result object, rebuilt from an inspection. */
function referenceView(inspection: Inspection | UncheckedInspection) {
  if (inspection.status !== 'verified-unchecked-content') throw new Error(`expected verified-unchecked-content, got ${inspection.status}: ${'error' in inspection ? inspection.error.message : ''}`);
  const { verified } = inspection;
  return {
    cryptographicValid: inspection.cryptographicValid,
    contentPolicyValidated: inspection.contentPolicyValidated,
    realPasskeyCeremonyValidated: verified.realPasskeyCeremonyValidated,
    snapshotHash: verified.snapshotHash,
    publisherId: verified.publisherId,
    recordCount: verified.recordCount,
    unavailableEditions: inspection.availability.unavailable,
  };
}

const errorCode = (inspection: Inspection | UncheckedInspection) => ('error' in inspection ? inspection.error.code : 'OK');

describe('inspecting the canonical corpus', () => {
  const url = async (): Promise<Transport> => ({ form: 'url', url: (await Bun.file(join(CONFORMANCE, 'fixtures/valid.url.txt')).text()).trimEnd() });
  test.each([
    ['valid.bundle.json', () => json('fixtures/valid.bundle.json')],
    ['valid.manifest', async (): Promise<Transport> => ({ form: 'file', bytes: await bytes('fixtures/valid.manifest') })],
    ['valid.url.txt', url],
  ] as const)('%s verifies with the vector result', async (_, transport) => {
    const inspection = await inspectBundle(await transport(), { profile: PROFILE });
    expect(referenceView(inspection)).toEqual(vectors.validBundle.expected);
    if (inspection.status === 'verified-unchecked-content') {
      expect(inspection.verified.selectedEdition).toBe(vectors.identifiers.recordHashes.edition);
      expect(inspection.availability.available).toEqual([vectors.identifiers.recordHashes.edition]);
      expect(inspection.diagnostics).toEqual([]);
    }
  });

  test.each(vectors.invalidBundles as Array<{ name: string; file: string; expectedError: string }>)(
    '$name is rejected with $expectedError',
    async ({ file, expectedError }) => {
      const inspection = await inspectBundle(await json(file), { profile: PROFILE });
      expect(inspection.status).toBe('rejected');
      expect(errorCode(inspection)).toBe(expectedError);
    },
  );

  test('the sparse bundle verifies and reports its unavailable edition', async () => {
    const inspection = await inspectBundle(await json(vectors.sparseBundle.file), { profile: PROFILE });
    expect(referenceView(inspection)).toEqual(vectors.sparseBundle.expected);
    if (inspection.status === 'verified-unchecked-content') {
      expect(inspection.diagnostics).toContainEqual(expect.objectContaining({ code: 'MISSING_CONTENT', subject: vectors.identifiers.recordHashes.edition }));
    }
  });

  test('a verified local cache restores the sparse edition only for bytes matching the reference', async () => {
    const full = JSON.parse(await Bun.file(join(CONFORMANCE, 'fixtures/valid.bundle.json')).text());
    const byHash = new Map<string, ContentRecord>(full.records.map((e: { hash: string; record: ContentRecord }) => [e.hash, e.record]));
    const restored = await inspectBundle(await json(vectors.sparseBundle.file), { profile: PROFILE, cache: byHash });
    expect(restored.status === 'verified-unchecked-content' && restored.availability.available).toEqual([vectors.identifiers.recordHashes.edition]);

    const forged = new Map(byHash);
    const document = forged.get(vectors.identifiers.recordHashes.document) as Extract<ContentRecord, { kind: 'document' }>;
    forged.set(vectors.identifiers.recordHashes.document, { ...document, html: '<p>Substituted</p>' });
    const rejected = await inspectBundle(await json(vectors.sparseBundle.file), { profile: PROFILE, cache: forged });
    expect(rejected.status === 'verified-unchecked-content' && rejected.availability.unavailable).toEqual([vectors.identifiers.recordHashes.edition]);
  });

  test('the signed unsafe document is cryptographically valid and fails an injected content policy', async () => {
    const transport = await json(vectors.signedUnsafeHtml.file);
    const unchecked = await inspectBundle(transport, { profile: PROFILE });
    expect(unchecked.status).toBe('verified-unchecked-content');
    expect(unchecked.status === 'verified-unchecked-content' && unchecked.contentPolicyValidated).toBe(false);

    const noScripts: ContentPolicy = ({ record }) =>
      record.kind === 'document' && record.html.includes('<script')
        ? { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'script element' }
        : { ok: true };
    const checked = await inspectBundle(transport, { profile: PROFILE, contentPolicy: noScripts });
    expect(checked.status).toBe('content-rejected');
    expect(checked.status === 'content-rejected' && checked.cryptographicValid).toBe(true);
    expect(errorCode(checked)).toBe('CONTENT_POLICY_VIOLATION');

    const safe = await inspectBundle(await json('fixtures/valid.bundle.json'), { profile: PROFILE, contentPolicy: noScripts });
    expect(safe.status === 'verified' && safe.contentPolicyValidated).toBe(true);
  });

  test.each(['publication', 'document', 'source', 'edition', 'manifest', 'publisher'])(
    'the %s canonical fixture hashes to its vector',
    async (kind) => {
      const text = await Bun.file(join(CONFORMANCE, `fixtures/${kind}.canonical.json`)).text();
      const record = JSON.parse(text) as ContentRecord;
      expect(canonicalize(record)).toBe(text);
      expect(await recordHash(record)).toBe(vectors.identifiers.recordHashes[kind]);
    },
  );

  test('re-encoding the valid bundle reproduces its canonical bytes through file and URL forms', async () => {
    const original = await bytes('fixtures/valid.bundle.json');
    const parsed = await inspectBundle({ form: 'json', bytes: original }, { profile: PROFILE });
    if (parsed.status !== 'verified-unchecked-content') throw new Error('valid bundle rejected');
    const encoded = encodeBundleJson(parsed.verified.bundle);
    expect(encoded).toEqual(original);
    const file = await encodeBundleFile(parsed.verified.bundle);
    expect([...file.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
    const again = await inspectBundle({ form: 'file', bytes: file }, { profile: PROFILE });
    expect(again.status === 'verified-unchecked-content' && encodeBundleJson(again.verified.bundle)).toEqual(original);
    expect(encodeBase64Url(await sha256(encoded))).toBe(encodeBase64Url(await sha256(original)));
  });
});
