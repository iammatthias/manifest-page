// SOFTWARE-KEY FIXTURES. F3: the gzip reader finds the end of the deflate stream itself, on every
// runtime. C5: writers refuse a bundle the reader would reject. Item 9: links for any reader origin.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { constants, deflateRawSync, gzipSync } from 'node:zlib';
import { decodeTransport, encodeBundleFile, encodeBundleUrl, gunzipBounded, inspectBundle, LIMITS, ProtocolError } from '../src';
import { PROFILE } from './software-authenticator';
import { world } from './world';

const CORPUS = join(import.meta.dir, '../../../spec/conformance/fixtures/valid.manifest');

const code = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return 'accepted';
  } catch (error) {
    if (error instanceof ProtocolError) return error.code === 'SIZE_LIMIT' ? `SIZE_LIMIT/${error.resolution}` : error.code;
    throw error;
  }
};

/** Deterministic pseudo-random bytes with a tunable alphabet, so some inputs compress and some do not. */
function sample(seed: number, length: number, alphabet: number) {
  let state = seed;
  return Uint8Array.from({ length }, () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 16) % alphabet;
  });
}

/** Wraps a raw deflate stream in one gzip member, as a foreign writer might produce it. */
function member(deflated: Uint8Array, data: Uint8Array) {
  const gz = gzipSync(data);
  return new Uint8Array([...gz.subarray(0, 10), ...deflated, ...gz.subarray(-8)]);
}

describe('the gzip reader agrees with zlib', () => {
  const strategies = [
    ['stored blocks', { level: 0 }],
    ['fixed Huffman blocks', { strategy: constants.Z_FIXED }],
    ['Huffman-only blocks', { strategy: constants.Z_HUFFMAN_ONLY }],
    ['run-length blocks', { strategy: constants.Z_RLE }],
    ['dynamic blocks', { level: 9 }],
  ] as const;
  test.each(strategies)('%s decode to the original bytes', async (_, options) => {
    for (const [seed, length, alphabet] of [[1, 0, 2], [2, 1, 256], [3, 70_000, 4], [4, 200_000, 256], [5, 300_000, 17]] as const) {
      const data = sample(seed, length, alphabet);
      const bytes = member(deflateRawSync(data, options), data);
      expect(await gunzipBounded(bytes)).toEqual(data);
    }
  });

  test('every truncation of a valid member is INVALID_GZIP', async () => {
    const data = sample(9, 5_000, 40);
    const bytes = member(deflateRawSync(data), data);
    for (let cut = 0; cut < bytes.length; cut += 7) expect(await code(() => gunzipBounded(bytes.subarray(0, cut)))).toBe('INVALID_GZIP');
  });

  test('output one byte past the bound is SIZE_LIMIT', async () => {
    const data = new Uint8Array(LIMITS.bundleDecodedBytes + 1);
    expect(await code(() => gunzipBounded(new Uint8Array(gzipSync(data))))).toBe('SIZE_LIMIT/request-new-copy');
    expect(await code(() => gunzipBounded(new Uint8Array(gzipSync(data.subarray(1)))))).toBe('accepted');
  });

  test('flipped bits never crash the reader', async () => {
    const data = sample(11, 3_000, 30);
    const bytes = member(deflateRawSync(data), data);
    for (let bit = 80; bit < (bytes.length - 8) * 8; bit += 13) {
      const flipped = bytes.slice();
      flipped[bit >> 3]! ^= 1 << (bit & 7);
      expect(['accepted', 'INVALID_GZIP']).toContain(await code(() => gunzipBounded(flipped)));
    }
  });

  test('junk between the deflate stream and the trailer is INVALID_GZIP', async () => {
    const valid = new Uint8Array(gzipSync('{"a":1}'));
    const junk = new Uint8Array([...valid.subarray(0, -8), ...new TextEncoder().encode('JUNKJUNK'), ...valid.subarray(-8)]);
    expect(await code(() => gunzipBounded(junk))).toBe('INVALID_GZIP');
  });
});

const node = Bun.which('node');
if (node === null) console.warn('SKIPPED: transport checks under Node (no `node` on PATH)');

describe.skipIf(node === null)('under Node', () => {
  test('trailing data and a second member are rejected, and the corpus verifies', async () => {
    const outdir = mkdtempSync(join(tmpdir(), 'manifest-node-probe-'));
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'node/probe.ts')], target: 'node', outdir });
    expect(built.success).toBe(true);
    const run = Bun.spawnSync([node!, built.outputs[0]!.path, CORPUS]);
    const result = JSON.parse(run.stdout.toString());
    expect(result).toMatchObject({ member: 'accepted', junkBeforeTrailer: 'INVALID_GZIP', secondMember: 'INVALID_GZIP', corpusTwice: 'INVALID_GZIP' });
    expect(result.inspectCorpus).toStartWith('verified');
  }, 30_000);
});

describe('writers and the decoded-size ceiling', async () => {
  const w = await world();
  const big = [w.source('x'.repeat(525_000)), w.source('y'.repeat(525_000))];

  test('a bundle above 1 MiB canonical bytes cannot be written as a file or URL', async () => {
    const small = await w.build(w.manifest([]), []);
    const [first] = small.records;
    const bundle = { ...small, records: [...small.records, ...big.map((record) => ({ ...first!, record }))] };
    expect(await code(() => encodeBundleFile(bundle))).toBe('SIZE_LIMIT/reduce-input');
    expect(await code(() => encodeBundleUrl(bundle))).toBe('SIZE_LIMIT/reduce-input');
  });

  test('the snapshot builder refuses a selection above 1 MiB', async () => {
    expect(await code(() => w.build(w.manifest([]), big))).toBe('SIZE_LIMIT/reduce-input');
  });
});

describe('reader origins', async () => {
  const w = await world();
  const config = await w.publication();
  const doc = w.document('<p>Local</p>');
  const edition = await w.edition(config, 'One', doc);
  const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, edition, doc]);
  const local = 'http://manifest.localhost:4321';

  test('a link written for a local origin decodes and inspects there, and only there', async () => {
    const url = await encodeBundleUrl(bundle, undefined, local);
    expect(url).toStartWith(`${local}/read#p=`);
    expect((await decodeTransport({ form: 'url', url }, { readerOrigin: local })).edition).toBeNull();
    expect((await inspectBundle({ form: 'url', url }, { profile: PROFILE, readerOrigin: local })).status).not.toBe('rejected');
    expect(await code(() => decodeTransport({ form: 'url', url }))).toBe('INVALID_TRANSPORT');
  });

  test('the production origin stays the default', async () => {
    expect(await encodeBundleUrl(bundle)).toStartWith('https://manifest.page/read#p=');
  });
});
