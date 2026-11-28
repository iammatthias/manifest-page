// SOFTWARE-KEY FIXTURES (the vectors' publisher, scalar 1). Never a passkey ceremony.
// Release review L5 / V5: the item bounds of ITEMS2 are format rules, so whatever a writer makes,
// the reader takes. The largest legal link is built whole; values of every density are packed at the cap.
import { describe, expect, test } from 'bun:test';
import { canonicalize, type JsonValue } from '../../src/json';
import { cborItems, decodeCbor, type CborValue } from '../../src/v2/cbor';
import { FRAME_TAGS, packFrame } from '../../src/v2/frame';
import { ITEMS2 } from '../../src/v2/limits';
import { inflateWithDictionary, packJson, unpackJson } from '../../src/v2/pack';
import { encodeValueBody, packValue, VALUE_BYTES_MAX, VALUE_DECODED_BYTES } from '../../src/v2/value';
import { ENVELOPE_BYTES } from '../../src/v2/value-key';
import { openStream } from './sealed';
import { makeAuthor } from './value-fixtures';
import { loadVectors } from './vectors';

type Json = Record<string, any>;

/** The largest link the schema admits: 33 epochs of 8 active keys and 9 approvals, 9 records, an edition with 3 images and a source, 16 path digests. Not signed: the bound is on shape. */
function largestLink(): Json {
  const vectors = loadVectors<{ vectors: Array<{ name: string; link: Json }> }>('head-key.json').vectors;
  const link = structuredClone(vectors.find((v) => v.name === 'second key under the chain that retired the founding key')!.link);
  const cert = link.authorityChain[1];
  const key = cert.body.activeKeys[0];
  const keys = Array.from({ length: 8 }, (_, k) => ({ ...key, credentialId: `${key.credentialId}${'A'.repeat(k)}` }));
  const approvals = Array.from({ length: 9 }, () => cert.approvals[0]);
  const digest = link.head.root;
  const records: Json[] = link.records.map((r: Json) => (r.kind === 'edition' ? { ...r, assetHashes: [digest, digest, digest], sourceHash: digest } : r));
  const document = records.find((r) => r.kind === 'document')!;
  while (records.length < 9) records.push({ ...document, html: `${document.html}${records.length}` });
  return {
    ...link,
    authorityChain: [{ ...link.authorityChain[0], body: { ...link.authorityChain[0].body, activeKeys: keys } }, ...Array.from({ length: 32 }, (_, i) => ({ body: { ...cert.body, epoch: i + 1, activeKeys: keys }, approvals }))],
    records,
    path: Array.from({ length: 16 }, () => digest),
  };
}

describe('a link (ITEMS2.link)', () => {
  test('the largest legal link packs within the bound and unpacks to itself', async () => {
    const link = largestLink();
    const frame = await packFrame(link as JsonValue, { derive: false });
    expect(cborItems(frame)).toBeLessThanOrEqual(ITEMS2.link);
    const packed = await packJson(link as JsonValue);
    expect(new TextDecoder().decode(await unpackJson(packed, { maxDecoded: 8_388_608 }))).toBe(canonicalize(link as JsonValue));
  });

  test('cborItems counts as the decoder does', async () => {
    const frame = await packFrame(largestLink() as JsonValue, { derive: false });
    const count = (v: CborValue): number => (Array.isArray(v) ? 1 + v.reduce((n: number, x) => n + count(x), 0) : v instanceof Map ? 1 + [...v].reduce((n: number, [k, x]) => n + count(k as CborValue) + count(x), 0) : typeof v === 'object' && v !== null && 'tag' in v ? 1 + count((v as { value: CborValue }).value) : 1);
    expect(cborItems(frame)).toBe(count(decodeCbor(frame, { maxDepth: 64, maxItems: frame.length, tags: FRAME_TAGS })));
  });
});

const author = await makeAuthor();

describe('a value (ITEMS2.value): the packer never writes what the reader refuses', () => {
  const itemsOf = (bytes: Uint8Array) => cborItems(inflateWithDictionary(bytes, VALUE_DECODED_BYTES));
  // Title-only entries are the densest content a value carries: from a few dense publications to many small ones.
  const shapes: Array<[number, number]> = [
    [1, 4_000],
    [50, 400],
    [200, 60],
    [50, 2_000],
  ];
  for (const [publications, entries] of shapes) {
    test(`${publications} publications of ${entries} title-only entries, packed at the cap (the stream gets what the envelope leaves), read back`, async () => {
      const records = await Promise.all(Array.from({ length: publications }, (_, i) => author.publication(i + 1)));
      const helds = await Promise.all(records.map((r) => author.held(r, entries, { html: () => '' })));
      const packed = await packValue(await author.state(helds), VALUE_BYTES_MAX - ENVELOPE_BYTES);
      expect(itemsOf(packed.bytes)).toBeLessThanOrEqual(ITEMS2.value);
      expect((await openStream(packed.bytes)).publications.length).toBe(publications);
      if (publications * entries * 9 > ITEMS2.value) expect(packed.editions.records).toBeLessThan(publications * entries);
    }, 120_000);
  }

  test('encodeValueBody refuses a value over the item bound', async () => {
    const records = await Promise.all(Array.from({ length: 50 }, (_, i) => author.publication(i + 1)));
    const helds = await Promise.all(records.map((r) => author.held(r, 2_000, { html: () => '' })));
    const state = await author.state(helds);
    await expect(encodeValueBody({ ...state, content: [...state.content.values()] })).rejects.toThrow(/CBOR items/);
  }, 120_000);
});
