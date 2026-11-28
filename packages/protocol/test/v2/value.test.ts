// The value body of format 8 (DESIGN 27.3, 32.19): every publication of one publisher in one stream.
// The body is read through `openStream` (sealed.ts), which seals the stream under a SYNTHETIC fixture key and
// reads it with the one reader, `openValue`: a body the reader rejects is answered `body-malformed`.
// SOFTWARE-KEY FIXTURES (value-fixtures.ts): never a passkey ceremony.
import { describe, expect, test } from 'bun:test';
import { decodeBase64Url, encodeBase64Url } from '../../src/base64url';
import { ProtocolError } from '../../src/errors';
import type { AssetRecord, AuthorityCertificate, KeyDescriptor } from '../../src/records';
import { keyIdOf } from '../../src/records';
import { verifyProof } from '../../src/webauthn';
import { historyKeys, verifyCloseProof } from '../../src/v2/link';
import { isDeletedStub, isExpiredStub, runAfterExpired, toJson, type ExpiredStub, type PointerContent } from '../../src/v2/carry';
import { decodeCbor, encodeCbor, type CborValue } from '../../src/v2/cbor';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1 } from '../../src/v2/dictionary';
import { packFrame } from '../../src/v2/frame';
import { inflateWithDictionary } from '../../src/v2/pack';
import { fullTree, peaks } from '../../src/v2/tree';
import { closeCommitment, deletedDigest, headCommitment, headHash, recordHash2, type EditionRecord2 } from '../../src/v2/types';
import { encodeValueBody, packValue, VALUE_BYTES_MAX, VALUE_DECODED_BYTES, VALUE_FORMAT, valueHead, type Value, type ValueState } from '../../src/v2/value';
import { ENVELOPE_BYTES } from '../../src/v2/value-key';
import { Refusal, openStream, readSealed, sealStream } from './sealed';
import { bisectValue, makeAuthor, noise, type Held } from './value-fixtures';

const author = await makeAuthor();
const records = await Promise.all(Array.from({ length: 12 }, (_, i) => author.publication(i + 1)));
const PROFILE = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };
const BIG = 1 << 22;

const codeOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return 'ok';
  } catch (error) {
    return error instanceof Refusal || error instanceof ProtocolError ? error.code : (error as Error).name;
  }
};

/** What `packValue` wrote is the stream alone: DEFLATE of the CBOR body, with no format byte in front. */
const topOf = (stream: Uint8Array) => decodeCbor(inflateWithDictionary(stream, VALUE_DECODED_BYTES), { maxDepth: 10, maxItems: 1 << 22, tags: new Set([6, 7, 8, 9, 10]) }) as CborValue[];
/** Rewrites a stream's CBOR and deflates it again, so only `change` differs. */
function rewrite(stream: Uint8Array, change: (top: CborValue[]) => void) {
  const top = topOf(stream);
  change(top);
  return deflateRaw(encodeCbor(top), DICTIONARY_1);
}
const unpack = openStream;
const refusalOf = async (bytes: Uint8Array) => {
  const read = await readSealed(bytes);
  return read.ok ? 'ok' : read.refusal;
};
const rows = (top: CborValue[]) => top[1] as CborValue[][];

/** Words drawn from a vocabulary, so a text compresses about as prose does, and each entry differs. */
const VOCABULARY = 'river field letter radio harbour lamp winter press ink paper column notes signal bridge garden window kettle ferry cedar moth quay tide gull pier lantern orchard meadow attic stair chimney ledger margin folio spine thread needle loom shuttle cotton wool linen dye indigo madder weld ochre umber sienna chalk slate flint quartz basalt granite marble limestone sandstone shale clay loam peat moss fern bracken heather gorse broom thistle nettle dock sorrel clover vetch'.split(' ');
const words = (seed: number, count: number) => {
  let x = seed * 7919 + 1;
  return Array.from({ length: count }, () => VOCABULARY[(x = (x * 1103515245 + 12345) % 2147483648) % VOCABULARY.length]).join(' ');
};
const prose = (count: number) => (s: number) => `<p>${words(s, count)}.</p>`;

/** Publications `ids` (indexes into `records`), `count` entries each, interleaved in time, each entry's text its own. */
const several = (ids: number[], count: number, options: Parameters<typeof author.held>[2] = {}) =>
  Promise.all(
    ids.map((id, i) => {
      const html = options.html;
      return author.held(records[id]!, count, { ...options, start: Date.UTC(2026, 0, 1) + i * 600_000, ...(html ? { html: (s: number) => html(s + 1000 * id) } : {}) });
    }),
  );

/** The state's publications as the reader returns them when everything is carried. */
const sameState = async (state: ValueState, value: Value) => {
  expect(value.publisher).toEqual(state.publisher);
  expect(value.authorityChain).toEqual(state.authorityChain);
  expect(value.publications).toEqual(state.publications);
  expect(value.closed).toEqual(state.closed);
  expect(new Set(await Promise.all(value.content.map(recordHash2)))).toEqual(new Set(state.content.keys()));
};

describe('value format 8, the body', () => {
  test('several publications, closed ids, proofs, images and stubs read back as the same state', async () => {
    const helds = await several([0, 1, 2], 6, { images: (s) => (s % 3 === 0 ? [noise(700, s)] : []), html: prose(40) });
    // Publication 1: entry 2 expired, entry 4 deleted.
    const h = helds[0]!;
    const hashes = await Promise.all(h.editions.map((e) => recordHash2(e)));
    const run = h.entry.publication.editions!;
    const stubbed = run.records.map((r, i): EditionRecord2 | ExpiredStub => (i === 1 ? { kind: 'expired', hash: hashes[1]! } : i === 3 ? { kind: 'deleted', hash: hashes[3]! } : r));
    for (const i of [1, 3]) h.content.delete(h.editions[i]!.documentHash);
    helds[0] = { ...h, head: { ...h.head, deleted: await deletedDigest([hashes[3]!]) }, entry: { ...h.entry, deleted: [hashes[3]!], publication: { ...h.entry.publication, editions: { ...run, records: stubbed } } } };
    const closed = [records[5]!.publicationId, records[6]!.publicationId].sort((a, b) => Buffer.compare(decodeBase64Url(a), decodeBase64Url(b)));
    const state = await author.state(helds, { closed });
    const packed = await packValue(state, BIG);
    // The stream is the body alone; sealed, the value's first byte is the format.
    expect(topOf(packed.bytes)).toHaveLength(4);
    expect((await sealStream(packed.bytes))[0]).toBe(VALUE_FORMAT);
    expect(packed.editions).toEqual({ records: 16, text: 16, whole: 16, held: 16 });
    expect(packed.proofs).toBe(3);
    const value = await unpack(packed.bytes);
    await sameState(state, value);
    const kinds = value.publications.find((p) => p.publication.publication.publicationId === h.entry.publication.publication.publicationId)!.publication.editions!.records.map((r) => (isDeletedStub(r) ? 'd' : isExpiredStub(r) ? 'x' : 'e'));
    expect(kinds.join('')).toBe('exedee');
    for (const p of value.publications) expect(await headHash(await valueHead(p))).toBe(await headHash(helds.find((x) => x.entry.publication.publication.publicationId === p.publication.publication.publicationId)!.head));
  });

  test('a head proof comes back whole and verifies for its head under the key its index names', async () => {
    const helds = await several([0, 1], 3);
    const state = await author.state(helds);
    const value = await unpack((await packValue(state, BIG)).bytes);
    for (const p of value.publications) {
      const original = state.publications.find((q) => q.publication.publication.publicationId === p.publication.publication.publicationId)!.proof!;
      expect(p.proof).toEqual(original);
      const expected = { purpose: 'publication-head' as never, commitmentHash: await headCommitment(author.epochZero, await valueHead(p)), key: value.authorityChain.at(-1)!.body.activeKeys[0]! };
      expect(await verifyProof(p.proof as never, expected, PROFILE)).toEqual({ ok: true });
    }
  });

  test('a head without its proof, and an empty publication, read back as null and size 0', async () => {
    const helds = [await author.held(records[0]!, 0), await author.held(records[1]!, 2)];
    const state = await author.state(helds, { signed: false });
    const value = await unpack((await packValue(state, BIG)).bytes);
    await sameState(state, value);
    expect(value.publications.map((p) => p.proof)).toEqual([null, null]);
  });

  describe('the key index', () => {
    // Epoch 1: a second key first, then the founding key.
    const secondKey = async (): Promise<KeyDescriptor & { fixture: unknown }> => {
      const fixture = await author.fixtureKey(3n);
      return { keyId: await keyIdOf(fixture.publicKey), credentialId: fixture.credentialId, publicKey: fixture.publicKey, fixture };
    };
    // The reader verifies a key history it does not hold from epoch 0, so the epochs here are real: the founding key approves, and a new key accepts.
    const epoch1 = async (active: KeyDescriptor[], accepting: { fixture: unknown }): Promise<AuthorityCertificate[]> => author.epoch(author.authorityChain, active, [[author.identity, 'authority'], [accepting.fixture, 'key-accept']]);
    const founding = author.publisher.foundingKey;

    test('names the signing key among the last epoch’s active keys', async () => {
      const key = await secondKey();
      const chain = await epoch1([{ keyId: key.keyId, credentialId: key.credentialId, publicKey: key.publicKey }, founding], key);
      const helds = await several([0, 1], 2);
      const state = { ...(await author.state(helds)), authorityChain: chain };
      // Publication 2's head is signed by the second key.
      const second = state.publications[1]!;
      state.publications[1] = { ...second, proof: await author.prove(key.fixture, key.keyId, 'publication-head', await headCommitment(author.epochZero, await valueHead(second)), 'second key') };
      const bytes = (await packValue(state, BIG)).bytes;
      expect(rows(topOf(bytes)).map((row) => (row[3] as CborValue[])[0])).toEqual([1, 0]);
      const value = await unpack(bytes);
      expect(value.publications.map((p) => p.proof)).toEqual(state.publications.map((p) => p.proof));
      // An index past the active keys is refused.
      expect(await codeOf(() => unpack(rewrite(bytes, (top) => ((rows(top)[0]![3] as CborValue[])[0] = 2))))).toBe('body-malformed');
    });

    test('a proof by a key the last epoch retired is left out, and its head reads as unsigned (27.11)', async () => {
      const key = await secondKey();
      const chain = await epoch1([{ keyId: key.keyId, credentialId: key.credentialId, publicKey: key.publicKey }], key);
      const state = { ...(await author.state(await several([0, 1], 2))), authorityChain: chain };
      const packed = await packValue(state, BIG);
      expect(packed.proofs).toBe(0);
      expect((await unpack(packed.bytes)).publications.map((p) => p.proof)).toEqual([null, null]);
    });
  });

  test('the packer refuses what the reader would: lists out of order, a closed open publication, a proof of another head, purpose or credential', async () => {
    const state = await author.state(await several([0, 1, 2], 2));
    const [a, b, c] = state.publications;
    await expect(packValue({ ...state, publications: [b!, a!, c!] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, publications: [a!, a!] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, closed: [await author.signClose(a!.publication.publication.publicationId)] }, BIG)).rejects.toThrow(RangeError);
    const closed = [records[8]!.publicationId, records[9]!.publicationId].sort((x, y) => Buffer.compare(decodeBase64Url(x), decodeBase64Url(y)));
    const [low, high] = await Promise.all(closed.map(author.signClose));
    await expect(packValue({ ...state, closed: [high!, low!] }, BIG)).rejects.toThrow(RangeError);
    // A close that could never verify: a head's proof, another publication's close, another credential.
    await expect(packValue({ ...state, closed: [{ publicationId: low!.publicationId, proof: a!.proof! }] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, closed: [{ publicationId: low!.publicationId, proof: high!.proof }] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, closed: [{ publicationId: low!.publicationId, proof: { ...low!.proof, credentialId: encodeBase64Url(new Uint8Array(16)) } }] }, BIG)).rejects.toThrow(RangeError);
    const swapped = { ...a!, proof: b!.proof };
    await expect(packValue({ ...state, publications: [swapped, b!, c!] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, publications: [{ ...a!, proof: { ...a!.proof!, purpose: 'snapshot' } }, b!, c!] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, publications: [{ ...a!, proof: { ...a!.proof!, credentialId: encodeBase64Url(new Uint8Array(16)) } }, b!, c!] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue(state, 300)).rejects.toThrow(RangeError);
  });

  test('the reader refuses: another format, over the cap, a body past the decoded bound, order, closed rules, a stray record, a non-canonical frame', async () => {
    const closed = [records[8]!.publicationId, records[9]!.publicationId].sort((x, y) => Buffer.compare(decodeBase64Url(x), decodeBase64Url(y)));
    const state = await author.state(await several([0, 1, 2], 2), { closed });
    const bytes = (await packValue(state, BIG)).bytes;
    expect(await codeOf(() => unpack(bytes))).toBe('ok');
    // Every body the reader rejects is answered `body-malformed` (it was INVALID_JSON, INVALID_HASH or SIZE_LIMIT from the removed unpackValue);
    // what is wrong with the bytes outside the body is the envelope's: another format, an empty value, a value over the cap.
    const sealed = await sealStream(bytes);
    expect(await refusalOf(sealed)).toBe('ok');
    // Format 8 statements of "another format is refused": a format byte of 5, of 6 (the removed format) or of 9 is `value-format`, and a bare stream under byte 8 is another key's check.
    for (const format of [5, 6, 9]) expect(await refusalOf(Uint8Array.from([format, ...sealed.subarray(1)]))).toBe('value-format');
    expect(await refusalOf(Uint8Array.from([6, ...bytes]))).toBe('value-format');
    expect(await refusalOf(Uint8Array.from([VALUE_FORMAT, ...bytes]))).toBe('value-key');
    expect(await refusalOf(new Uint8Array())).toBe('value-format');
    expect(await refusalOf(new Uint8Array(VALUE_BYTES_MAX + 1).fill(VALUE_FORMAT, 0, 1))).toBe('value-format');
    // A body past the decoded bound, under an honest tag.
    const zeros = deflateRaw(new Uint8Array(VALUE_DECODED_BYTES + 1), DICTIONARY_1);
    expect(zeros.length).toBeLessThan(VALUE_BYTES_MAX - ENVELOPE_BYTES);
    expect(await codeOf(() => unpack(zeros))).toBe('body-malformed');
    const refused = (change: (top: CborValue[]) => void) => codeOf(() => unpack(rewrite(bytes, change)));
    expect(await refused((top) => rows(top).reverse())).toBe('body-malformed');
    expect(await refused((top) => (top[2] as CborValue[]).reverse())).toBe('body-malformed');
    expect(await refused((top) => (top[2] as CborValue[]).push((top[2] as CborValue[])[1]!))).toBe('body-malformed');
    expect(await refused((top) => ((top[2] as CborValue[])[0] = new Uint8Array(31)))).toBe('body-malformed');
    // A close with no proof (a bare id), and a close of a publication listed as open.
    expect(await refused((top) => (top[2] = [decodeBase64Url(closed[0]!)]))).toBe('body-malformed');
    expect(await refused((top) => (top[2] = [[decodeBase64Url(state.publications[0]!.publication.publication.publicationId), ((top[2] as CborValue[])[0] as CborValue[])[1]!]]))).toBe('body-malformed');
    // A key index past the keys the history ever named.
    expect(await refused((top) => ((((top[2] as CborValue[])[0] as CborValue[])[1] as CborValue[])[0] = 1))).toBe('body-malformed');
    expect(await refused((top) => (top[3] as CborValue[]).push([0, '<p>stray</p>']))).toBe('body-malformed');
    expect(await refused((top) => (top[3] as CborValue[]).push((top[3] as CborValue[])[0]!))).toBe('body-malformed');
    expect(await refused((top) => top.pop())).toBe('body-malformed');
    // The frame with its derivable members written out: the same publisher and key history, not the packer's encoding.
    const frame = { records: [toJson(state.publisher)], authorityChain: toJson(state.authorityChain) };
    const full = await packFrame(frame, { derive: false });
    expect(encodeBase64Url(full)).not.toBe(encodeBase64Url(await packFrame(frame)));
    expect(await refused((top) => (top[0] = full))).toBe('body-malformed');
    // A changed title, or a record of another publisher's id, fails its own check.
    expect(await refused((top) => ((((rows(top)[0]![4] as CborValue[])[3] as CborValue[][])[1]!)[1] = 'Another title'))).toBe('body-malformed');
  });

  test('entries travel newest first across publications: at a tight capacity each carries its newest run', async () => {
    const helds = await several([0, 1, 2], 20, { html: prose(60) });
    const state = await author.state(helds);
    const titles = await packValue({ ...state, content: new Map() }, BIG);
    const packed = await packValue(state, titles.bytes.length + 6_000);
    expect(packed.editions.records).toBe(60);
    expect(packed.editions.text).toBeGreaterThan(3);
    expect(packed.editions.text).toBeLessThan(60);
    const value = await unpack(packed.bytes);
    expect(value.content.filter((c) => c.kind === 'document').length).toBe(packed.editions.text);
    // The documents carried are those of the newest entries across all three publications.
    const all = helds.flatMap((h) => h.editions).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
    const carried = new Set(await Promise.all(value.content.map(recordHash2)));
    expect(all.slice(0, packed.editions.text).every((e) => carried.has(e.documentHash))).toBe(true);
    expect(all.slice(packed.editions.text).some((e) => carried.has(e.documentHash))).toBe(false);
  });
});

describe('the fit', () => {
  /** Packs at `capacity`, checks the reader takes it whole and every head rebuilds, and returns the counts. */
  async function packChecked(state: ValueState, helds: readonly Held[], capacity: number) {
    const packed = await packValue(state, capacity);
    expect(packed.bytes.length).toBeLessThanOrEqual(Math.min(capacity, VALUE_BYTES_MAX));
    const value = await unpack(packed.bytes);
    for (const p of value.publications) {
      const held = helds.find((h) => h.entry.publication.publication.publicationId === p.publication.publication.publicationId)!;
      expect(await headHash(await valueHead(p))).toBe(await headHash(held.head));
      expect(p.proof).not.toBeNull();
    }
    return packed;
  }

  test('at every capacity from the fixed part up, the value fits, reads back, and carries within 2% of the bisect', async () => {
    const helds = await several([0, 1, 2, 3], 15, { html: prose(80), images: (s) => (s % 4 === 0 ? [noise(1_500, s)] : []) });
    const state = await author.state(helds);
    const low = (await packValue({ ...state, publications: state.publications.map((p) => {
      const { editions: _, ...bare } = p.publication;
      return { ...p, publication: bare };
    }) }, BIG)).bytes.length;
    const high = (await packValue(state, BIG)).bytes.length;
    let last = { records: -1, text: -1, whole: -1 };
    for (let capacity = low; capacity <= high + 64; capacity += Math.ceil((high - low) / 40)) {
      const packed = await packChecked(state, helds, capacity);
      const e = packed.editions;
      // Within 2% of the bisect's cut at every capacity.
      const reference = await bisectValue(state, capacity);
      for (const key of ['records', 'text', 'whole'] as const) expect(e[key]).toBeGreaterThanOrEqual(Math.floor(reference[key] * 0.98));
      last = e;
    }
    expect(last).toMatchObject({ records: 60, text: 60, whole: 60 });
  });

  test('a capacity above the cap packs within VALUE_BYTES_MAX', async () => {
    const helds = [await author.held(records[0]!, 40, { images: (s) => [noise(16_384, s)] })];
    const packed = await packChecked(await author.state(helds), helds, 4 * VALUE_BYTES_MAX);
    // The whole value, envelope and stream, is within the cap that MP2-193 rule 1 names.
    expect(packed.bytes.length + ENVELOPE_BYTES).toBeLessThanOrEqual(VALUE_BYTES_MAX);
    expect(packed.bytes.length).toBeGreaterThan(VALUE_BYTES_MAX - 16_384 - 512);
    expect(packed.editions).toMatchObject({ records: 40, text: 40 });
    expect(packed.editions.whole).toBeLessThan(40);
  });

  test('highly repetitive entries stop at the decoded bound, under the packed cap, and the reader takes them', async () => {
    // 40 entries of 250,000 characters, each one phrase repeated: about 10 MB of CBOR that packs to a few KB.
    const helds = [await author.held(records[0]!, 40, { html: (s) => `<p>${`entry ${s} says the same thing again and again `.repeat(250_000 / 48)}</p>` })];
    const state = await author.state(helds);
    const packed = await packChecked(state, helds, VALUE_BYTES_MAX);
    expect(packed.bytes.length).toBeLessThan(VALUE_BYTES_MAX / 4);
    expect(packed.editions.records).toBe(40);
    expect(packed.editions.text).toBeLessThan(40);
    expect(packed.editions.text).toBeGreaterThanOrEqual(31);
    const decoded = inflateWithDictionary(packed.bytes, VALUE_DECODED_BYTES).length;
    expect(decoded).toBeLessThanOrEqual(VALUE_DECODED_BYTES);
    expect(decoded).toBeGreaterThan(VALUE_DECODED_BYTES * (1 - 1 / 32));
    // encodeValueBody refuses the whole set by the decoded bound alone.
    const whole = await unpack((await packValue({ ...state, content: new Map() }, BIG)).bytes);
    await expect(encodeValueBody({ ...whole, content: [...state.content.values()] as PointerContent[], publications: state.publications })).rejects.toThrow(/inflates/);
  }, 60_000);

  // The reference bisect costs about eleven encodings per case, so these capacities are small.
  const bisectCases: Array<[string, () => Promise<Held[]>, number[]]> = [
    ['text, one publication', () => several([0], 120, { html: prose(250) }), [8_192, 40_000, 70_000]],
    ['images, one publication', () => several([0], 12, { images: (s) => [noise(16_384, s)] }), [40_000, 120_000]],
    ['text and images, five publications', () => several([0, 1, 2, 3, 4], 30, { html: prose(150), images: (s) => (s % 3 === 0 ? [noise(6_000, s)] : []) }), [30_000, 90_000, 200_000]],
    ['titles only, eight publications', () => several([0, 1, 2, 3, 4, 5, 6, 7], 120), [5_000, 12_000]],
  ];
  for (const [name, build, capacities] of bisectCases) {
    test(`the cut is within 2% of the bisect’s carried entries: ${name}`, async () => {
      const helds = await build();
      const state = await author.state(helds);
      for (const capacity of capacities) {
        const ours = (await packChecked(state, helds, capacity)).editions;
        const reference = await bisectValue(state, capacity);
        for (const key of ['records', 'text', 'whole'] as const) expect(ours[key]).toBeGreaterThanOrEqual(Math.floor(reference[key] * 0.98));
      }
    }, 60_000);
  }

  test('the cut with stubs in the runs is within 2% of the bisect’s', async () => {
    const helds = await several([0, 1], 60, { html: prose(120) });
    for (const h of helds) {
      const hashes = await Promise.all(h.editions.map((e) => recordHash2(e)));
      const run = h.entry.publication.editions!;
      const stubs = new Set([5, 17, 18, 40]);
      for (const i of stubs) h.content.delete(h.editions[i]!.documentHash);
      h.entry.deleted = [hashes[17]!];
      h.head = { ...h.head, deleted: await deletedDigest(h.entry.deleted) };
      h.entry.publication = { ...h.entry.publication, editions: { ...run, records: run.records.map((r, i) => (stubs.has(i) ? { kind: i === 17 ? ('deleted' as const) : ('expired' as const), hash: hashes[i]! } : r)) } };
    }
    const state = await author.state(helds);
    for (const capacity of [6_000, 30_000, 60_000]) {
      const ours = (await packChecked(state, helds, capacity)).editions;
      const reference = await bisectValue(state, capacity);
      for (const key of ['records', 'text', 'whole'] as const) expect(ours[key]).toBeGreaterThanOrEqual(Math.floor(reference[key] * 0.98));
    }
  }, 60_000);
});

describe('the fit where the estimate is wrong', () => {
  const bare = (state: ValueState): ValueState => ({
    ...state,
    publications: state.publications.map((p) => {
      const { editions: _, ...rest } = p.publication;
      return { ...p, publication: rest };
    }),
  });
  const within = async (state: ValueState, capacity: number) => {
    const ours = (await packValue(state, capacity)).editions;
    const reference = await bisectValue(state, capacity);
    for (const key of ['records', 'text', 'whole'] as const) expect(ours[key]).toBeGreaterThanOrEqual(Math.floor(reference[key] * 0.98));
  };

  test('repetitive entries at 65,536 bytes: the first estimate admits no text, and a probe finds it', async () => {
    const helds = [await author.held(records[0]!, 40, { html: (s) => `<p>${`entry ${s} says the same thing again and again `.repeat(250_000 / 48)}</p>` })];
    await within(await author.state(helds), 65_536);
  }, 60_000);

  test('a fixed part that is most of the capacity, under many title-only entries', async () => {
    const state = await author.state(await several([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 100));
    const fixed = (await packValue(bare(state), BIG)).bytes.length;
    for (let capacity = fixed + 40; capacity < 2.2 * fixed; capacity += Math.round(fixed / 12)) await within(state, capacity);
  }, 60_000);

  test('documents shared across publications: every capacity packs a value the reader takes', async () => {
    // Cross-posted entries carry each document once; the estimate counts it per entry, so only validity is held here (see the fit's limits).
    const helds = await Promise.all(records.slice(0, 4).map((r, i) => author.held(r, 15, { start: Date.UTC(2026, 0, 1) + i * 600_000, html: (s) => `<p>shared ${s} ${words(s, 30)}</p>` })));
    const state = await author.state(helds);
    const low = (await packValue(bare(state), BIG)).bytes.length;
    const high = (await packValue(state, BIG)).bytes.length;
    for (let capacity = low; capacity <= high; capacity += Math.ceil((high - low) / 25)) {
      const packed = await packValue(state, capacity);
      expect(packed.bytes.length).toBeLessThanOrEqual(capacity);
      const documents = (await unpack(packed.bytes)).content.filter((c) => c.kind === 'document').length;
      // Four entries share each document, and it is carried once.
      expect(documents).toBe(Math.ceil(packed.editions.text / 4));
    }
  }, 60_000);
});

// Section 23's carried run inside format 6, ported from format 5's tests.
describe('the carried run', () => {
  const kinds = (records: ReadonlyArray<EditionRecord2 | ExpiredStub>) => records.map((r) => (isDeletedStub(r) ? 'd' : isExpiredStub(r) ? 'x' : 'e')).join('');
  /** One publication of n entries with the sequences in `stubs` pruned or deleted. */
  async function stubbed(n: number, stubs: Record<number, 'expired' | 'deleted'> = {}, options: Parameters<typeof author.held>[2] = {}) {
    const h = await author.held(records[0]!, n, { html: prose(30), ...options });
    const hashes = await Promise.all(h.editions.map((e) => recordHash2(e)));
    const run = h.entry.publication.editions!;
    for (const [i, e] of h.editions.entries()) if (stubs[i + 1]) h.content.delete(e.documentHash);
    h.entry.publication = { ...h.entry.publication, editions: { ...run, records: run.records.map((r, i) => (stubs[i + 1] ? { kind: stubs[i + 1]!, hash: hashes[i]! } : r)) } };
    h.entry.deleted = hashes.filter((_, i) => stubs[i + 1] === 'deleted');
    if (h.entry.deleted.length > 0) h.head = { ...h.head, deleted: await deletedDigest(h.entry.deleted) };
    return { h, hashes, state: await author.state([h]) };
  }
  const carriedOf = (value: Value) => value.publications[0]!.publication.editions;

  test('stubs read back in place, a run never starts with one, and a run of only stubs is no run', async () => {
    const { h, state } = await stubbed(6, { 2: 'expired', 4: 'deleted' });
    const value = await unpack((await packValue(state, BIG)).bytes);
    expect(kinds(carriedOf(value)!.records)).toBe('exedee');
    expect(value.publications[0]!.deleted).toEqual(h.entry.deleted);
    const leading = await stubbed(5, { 1: 'expired', 2: 'deleted' });
    const folded = await unpack((await packValue(leading.state, BIG)).bytes);
    expect(carriedOf(folded)!.from).toBe(2);
    expect(carriedOf(folded)!.previous).toBe(leading.hashes[1]!);
    expect(await headHash(await valueHead(folded.publications[0]!))).toBe(await headHash(leading.h.head));
    const all = await stubbed(3, { 1: 'expired', 2: 'expired', 3: 'deleted' });
    const none = await unpack((await packValue(all.state, BIG)).bytes);
    expect(carriedOf(none)).toBeUndefined();
    expect(await headHash(await valueHead(none.publications[0]!))).toBe(await headHash(all.h.head));
    // runAfterExpired keeps what follows the newest stub.
    const after = (await runAfterExpired(carriedOf(value)!))!;
    expect(after.from).toBe(4);
    expect(after.records).toEqual(h.editions.slice(4));
  });

  test('a wrong stub, a wrong deleted list, a changed date, document or image are refused', async () => {
    const image = noise(300, 9);
    const { state, hashes } = await stubbed(5, { 2: 'deleted', 3: 'expired' }, { images: (s) => (s === 5 ? [image] : []) });
    const bytes = (await packValue(state, BIG)).bytes;
    expect(await codeOf(() => unpack(bytes))).toBe('ok');
    const raw = (i: number) => decodeBase64Url(hashes[i]!);
    const entries = (top: CborValue[]) => (rows(top)[0]![4] as CborValue[])[3] as CborValue[];
    const refused = (change: (top: CborValue[]) => void) => codeOf(() => unpack(rewrite(bytes, change)));
    expect(await refused((top) => (entries(top)[2] = raw(0)))).toBe('body-malformed');
    expect(await refused((top) => (entries(top)[2] = raw(2).subarray(1)))).toBe('body-malformed');
    expect(await refused((top) => (entries(top)[0] = [raw(0)]))).toBe('body-malformed');
    expect(await refused((top) => ((entries(top)[3] as CborValue[])[0] = ((entries(top)[3] as CborValue[])[0] as number) + 1))).toBe('body-malformed');
    expect(await refused((top) => (top[3] as CborValue[][]).forEach((c) => c[0] === 0 && (c[1] = `${String(c[1])}<p>added</p>`)))).toBe('body-malformed');
    expect(await refused((top) => (top[3] as CborValue[][]).forEach((c) => c[0] === 2 && (c[5] = new Uint8Array([9, 9, 9]))))).toBe('body-malformed');
    expect(await refused((top) => entries(top).pop())).toBe('body-malformed');
    const listed = (list: CborValue) => refused((top) => (rows(top)[0]![5] = list));
    expect(await listed([raw(1), raw(1)])).toBe('body-malformed');
    expect(await listed([])).toBe('body-malformed');
    expect(await listed([raw(0), raw(1)])).toBe('body-malformed');
    expect(await listed([raw(1).subarray(1)])).toBe('body-malformed');
    const p = state.publications[0]!;
    await expect(packValue({ ...state, publications: [{ ...p, deleted: [hashes[1]!, hashes[1]!] }] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, publications: [{ ...p, deleted: [] }] }, BIG)).rejects.toThrow(RangeError);
    await expect(packValue({ ...state, publications: [{ ...p, deleted: [hashes[0]!, hashes[1]!] }] }, BIG)).rejects.toThrow(RangeError);
  });

  test('expiresAt, a version 2 asset with a treatment and an external image, and a record with expiry and externalImages come back the same', async () => {
    const external = { url: 'https://images.example.com/a.jpg', sha256: encodeBase64Url(new Uint8Array(32).fill(7)), mediaType: 'image/jpeg' as const, width: 4032, height: 3024, byteLength: 2_400_000 };
    const image: AssetRecord = { v: 2, kind: 'asset', treatment: { kind: 'dots' }, mediaType: 'image/png', width: 1, height: 1, byteLength: 3, data: encodeBase64Url(new Uint8Array([1, 2, 3])), external };
    const record = await author.publication(1, { expiry: 604_800, externalImages: 'open' });
    const h = await author.held(record, 3, { images: (s) => (s === 2 ? [image] : []), expires: (s) => (s === 3 ? '2027-05-03T10:00:00.000Z' : undefined) });
    const state = await author.state([h]);
    const value = await unpack((await packValue(state, BIG)).bytes);
    await sameState(state, value);
    expect(value.content.find((c) => c.kind === 'asset')).toEqual(image);
    expect(Object.hasOwn(carriedOf(value)!.records[0]!, 'expiresAt')).toBe(false);
  });

  test('entries under an older publication record name it by hash, and carry it when held', async () => {
    const h = await author.held(records[0]!, 3);
    const old = records[0]!;
    const renamed = { ...old, revision: old.revision + 1, previous: await recordHash2(old), title: 'Renamed' };
    // Entry 3 names the renamed record, entries 1 and 2 the old one.
    const editions = [...h.editions];
    editions[2] = { ...editions[2]!, publicationHash: await recordHash2(renamed) };
    const hashes = await Promise.all(editions.map((e) => recordHash2(e)));
    const tree = await fullTree(hashes.map(decodeBase64Url));
    const edge = await Promise.all(peaks(3).map(async (r) => encodeBase64Url(await tree.subtree(r))));
    const entry = { revision: 4, createdAt: '2026-11-21T12:00:00.000Z', publication: { publication: renamed, size: 3, last: hashes[2]!, peaks: edge, editions: { from: 0, previous: null, peaks: [], records: editions } }, proof: null, base: null, deleted: [], vouchers: null };
    const content = new Map<string, PointerContent>(h.content).set(await recordHash2(old), old);
    const withOld: ValueState = { publisher: author.publisher, authorityChain: author.authorityChain, publications: [entry], closed: [], content };
    const packed = await packValue(withOld, BIG);
    expect(packed.editions.whole).toBe(3);
    const value = await unpack(packed.bytes);
    expect(value.content.filter((c) => c.kind === 'publication')).toEqual([old]);
    expect(((await packValue({ ...withOld, content: h.content }, BIG)).editions)).toMatchObject({ records: 3, whole: 1 });
  });
});

// Last in the file: these sign heads of their own, and the fit tests above depend on the signatures made before them.
describe('closes (MP2-196)', () => {
  const founding = author.publisher.foundingKey;
  const secondKey = async (): Promise<KeyDescriptor & { fixture: unknown }> => {
    const fixture = await author.fixtureKey(3n);
    return { keyId: await keyIdOf(fixture.publicKey), credentialId: fixture.credentialId, publicKey: fixture.publicKey, fixture };
  };
// The reader verifies a key history it does not hold from epoch 0, so the epochs here are real: the founding key approves, and a new key accepts.
  const epoch1 = async (active: KeyDescriptor[], accepting: { fixture: unknown }): Promise<AuthorityCertificate[]> => author.epoch(author.authorityChain, active, [[author.identity, 'authority'], [accepting.fixture, 'key-accept']]);

  /** MP2-212: what a close of `publicationId` commits to under the fixture's key history. */
  const closing = (publicationId: string) => closeCommitment(author.authorityChain, publicationId);

  test('a close reads back whole and verifies; one for another publication, by a stranger, or tampered does not (MP2-196)', async () => {
    const [id, other] = [records[8]!.publicationId, records[9]!.publicationId];
    const state = await author.state(await several([0], 1), { closed: [id] });
    const value = await unpack((await packValue(state, BIG)).bytes);
    expect(value.closed).toEqual(state.closed);
    const keys = historyKeys(value.authorityChain);
    const { proof } = value.closed[0]!;
    expect(await verifyCloseProof(await closing(id), proof, keys, PROFILE)).toEqual(founding);
    expect(await codeOf(async () => verifyCloseProof(await closing(other), proof, keys, PROFILE))).toBe('INVALID_PROOF');
    expect(await codeOf(async () => verifyCloseProof(await closing(id), { ...proof, purpose: 'publication-head' }, keys, PROFILE))).toBe('INVALID_PROOF');
    expect(await codeOf(async () => verifyCloseProof(await closing(id), proof, [], PROFILE))).toBe('INVALID_AUTHORITY');
    // The same bytes with the close moved to another publication's id: the reader takes its shape, and its signature fails.
    const moved = await unpack(rewrite((await packValue(state, BIG)).bytes, (top) => (((top[2] as CborValue[])[0] as CborValue[])[0] = decodeBase64Url(other))));
    expect(moved.closed[0]!.publicationId).toBe(other);
    expect(await codeOf(async () => verifyCloseProof(await closing(other), moved.closed[0]!.proof, keys, PROFILE))).toBe('INVALID_PROOF');
    const signature = decodeBase64Url(proof.signature);
    signature[signature.length - 1]! ^= 1;
    expect(await codeOf(async () => verifyCloseProof(await closing(id), { ...proof, signature: encodeBase64Url(signature) }, keys, PROFILE))).not.toBe('ok');
  });

  test('a close by a key retired since still travels and verifies: its key keeps its index in the history', async () => {
    const key = await secondKey();
    const id = records[8]!.publicationId;
    const before = await author.state(await several([0], 1), { closed: [id] });
    const chain = await epoch1([{ keyId: key.keyId, credentialId: key.credentialId, publicKey: key.publicKey }], key);
    const value = await unpack((await packValue({ ...before, authorityChain: chain }, BIG)).bytes);
    expect(value.closed).toEqual(before.closed);
    expect(await verifyCloseProof(await closing(id), value.closed[0]!.proof, historyKeys(chain), PROFILE)).toEqual(founding);
  });
});
