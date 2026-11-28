// SOFTWARE-KEY FIXTURES. F1, F8 and C6 (proof part): proof verification uses no ES2025 platform
// method, rejects a byte order mark in client data, and checks determinable sizes before key import.
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { join } from 'node:path';
import { encodeBundleFile, encodeBundleUrl, inspectBundle, verifyProof } from '../src';
import { PROFILE } from './software-authenticator';
import { inspect, world } from './world';

const CONFORMANCE = join(import.meta.dir, '../../../spec/conformance');

/** Methods newer than ES2024 that some supported runtimes (Node 22, older browsers) lack. */
const ES2025_METHODS: Array<[object, string]> = [
  [Uint8Array.prototype, 'toHex'],
  [Uint8Array.prototype, 'toBase64'],
  [Uint8Array.prototype, 'setFromHex'],
  [Uint8Array.prototype, 'setFromBase64'],
  [Uint8Array, 'fromHex'],
  [Uint8Array, 'fromBase64'],
  ...['union', 'intersection', 'difference', 'symmetricDifference', 'isSubsetOf', 'isSupersetOf', 'isDisjointFrom'].map(
    (name): [object, string] => [Set.prototype, name],
  ),
  [Promise, 'try'],
];

describe('runtimes without ES2025 methods', () => {
  const saved = ES2025_METHODS.map(([owner, name]) => [owner, name, Object.getOwnPropertyDescriptor(owner, name)] as const);
  afterEach(() => {
    for (const [owner, name, descriptor] of saved) if (descriptor) Object.defineProperty(owner, name, descriptor);
  });

  test('build, encode and inspect a bundle', async () => {
    const w = await world();
    const config = await w.publication();
    const doc = w.document('<p>Older runtime</p>');
    const edition = await w.edition(config, 'One', doc);
    const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, edition, doc]);
    const corpus = new Uint8Array(await Bun.file(join(CONFORMANCE, 'fixtures/valid.manifest')).arrayBuffer());

    for (const [owner, name] of ES2025_METHODS) delete (owner as Record<string, unknown>)[name];
    const url = await encodeBundleUrl(bundle);
    expect((await inspectBundle({ form: 'url', url }, { profile: PROFILE })).status).not.toBe('rejected');
    expect((await inspectBundle({ form: 'file', bytes: await encodeBundleFile(bundle) }, { profile: PROFILE })).status).not.toBe('rejected');
    expect((await inspectBundle({ form: 'file', bytes: corpus }, { profile: PROFILE })).status).not.toBe('rejected');
  });
});

describe('client data', async () => {
  const w = await world();
  const expected = (commitmentHash: string) => ({ purpose: 'snapshot' as const, commitmentHash, key: w.s.key });
  const commitment = w.publisher.publisherId;

  test('a leading UTF-8 byte order mark is malformed', async () => {
    const proof = await w.s.authenticator.prove('snapshot', commitment, w.s.key.keyId, { clientDataPrefix: [0xef, 0xbb, 0xbf] });
    expect(await verifyProof(proof, expected(commitment), PROFILE)).toEqual({ ok: false, failure: 'client-data-malformed' });
  });

  test('a byte order mark in a signed bundle is rejected as INVALID_JSON', async () => {
    const config = await w.publication();
    const doc = w.document('<p>BOM</p>');
    const edition = await w.edition(config, 'One', doc);
    const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, edition, doc]);
    bundle.authorization = await w.s.authenticator.prove('snapshot', bundle.authorization.commitmentHash, w.s.key.keyId, {
      clientDataPrefix: [0xef, 0xbb, 0xbf],
    });
    const result = await inspect(bundle);
    expect(result.status === 'rejected' && result.error.code).toBe('INVALID_JSON');
  });

  test('oversized client data is rejected before any key import', async () => {
    const proof = await w.s.authenticator.prove('snapshot', commitment, w.s.key.keyId, { clientDataPadding: 'x'.repeat(4096) });
    const imports = spyOn(crypto.subtle, 'importKey');
    try {
      expect(await verifyProof(proof, expected(commitment), PROFILE)).toEqual({ ok: false, failure: 'client-data-size' });
      expect(imports).toHaveBeenCalledTimes(0);
    } finally {
      imports.mockRestore();
    }
  });
});
