// SOFTWARE-KEY FIXTURES (value-fixtures.ts): the vectors' publisher, scalar 1. Never a passkey ceremony.
// DESIGN 29.3 item 3: a value's proof slot holds the proof of this head, null, or a base, an earlier
// head of the same publication with its proof, whose root is rebuilt from the carried run.
// The stream is read through `openStream` (sealed.ts), under a SYNTHETIC fixture key with a valid tag, so only the
// base rule can refuse it: what it refuses is answered `body-malformed` (it was INVALID_JSON from the removed unpackValue).
import { describe, expect, test } from 'bun:test';
import { decodeBase64Url, encodeBase64Url } from '../../src/base64url';
import { verifyProof } from '../../src/webauthn';
import { decodeCbor, encodeCbor, type CborValue } from '../../src/v2/cbor';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1 } from '../../src/v2/dictionary';
import { FRAME_TAGS } from '../../src/v2/frame';
import { inflateWithDictionary } from '../../src/v2/pack';
import { deletedDigest, headCommitment, headHash, recordHash2, type Head } from '../../src/v2/types';
import { cut } from '../../src/v2/carry';
import { encodeValueBody, packValue, VALUE_DECODED_BYTES, type ValueState } from '../../src/v2/value';
import { Refusal, openSealed, openStream, sealValue8 } from './sealed';
import { makeAuthor } from './value-fixtures';

const author = await makeAuthor();
const record = await author.publication(1);
const BIG = 1 << 22;
const PROFILE = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

const codeOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return 'ok';
  } catch (error) {
    return error instanceof Refusal ? error.code : (error as Error).name;
  }
};
/** What `packValue` and `encodeValueBody` write is the stream alone: no format byte in front. */
const topOf = (stream: Uint8Array) => decodeCbor(inflateWithDictionary(stream, VALUE_DECODED_BYTES), { maxDepth: 10, maxItems: 1 << 22, tags: FRAME_TAGS }) as CborValue[];
const rewrite = (stream: Uint8Array, change: (top: CborValue[]) => void) => {
  const top = topOf(stream);
  change(top);
  return deflateRaw(encodeCbor(top), DICTIONARY_1);
};
const unpack = openStream;
const slotOf = (top: CborValue[]) => ((top[1] as CborValue[][])[0]![3] as CborValue[] | null);

/** Eight entries at revision 10 with no proof, and as its base the signed head of the first `size` entries at `revision`. */
async function withBase(size = 4, revision = 4, change: (base: Head) => Head = (h) => h) {
  const newest = await author.held(record, 8, { revision: 10 });
  const earlier = await author.held(record, size, { revision });
  const base = change(earlier.head);
  const state: ValueState = { ...(await author.state([newest], { signed: false })) };
  state.publications = [{ ...state.publications[0]!, base: { head: base, proof: await author.signHead(base) } }];
  return { state, base, newest };
}

describe('a base in the proof slot (DESIGN 29.3 item 3)', () => {
  test('a value carrying a base reads back with the base head and its proof, and the proof verifies over the base and epoch 0', async () => {
    const { state, base } = await withBase();
    const packed = await packValue(state, BIG);
    expect([packed.proofs, packed.bases]).toEqual([0, 1]);
    const value = await unpack(packed.bytes);
    const p = value.publications[0]!;
    expect(p.proof).toBeNull();
    expect(p.base).toEqual(state.publications[0]!.base);
    expect(p.base!.head).toEqual(base);
    const commitment = await headCommitment(author.epochZero, base);
    expect(await verifyProof(p.base!.proof as never, { purpose: 'publication-head' as never, commitmentHash: commitment, key: author.publisher.foundingKey }, PROFILE)).toEqual({ ok: true });
  });

  test('a base of the head’s size needs no run, and its root is the head’s', async () => {
    const newest = await author.held(record, 8, { revision: 10 });
    const settings: Head = { ...newest.head, revision: 9 };
    const state = await author.state([newest], { signed: false });
    const { editions: _, ...bare } = state.publications[0]!.publication;
    state.publications = [{ ...state.publications[0]!, publication: bare, base: { head: settings, proof: await author.signHead(settings) } }];
    const value = await openSealed(await sealValue8({ ...state, content: [] }));
    expect(value.publications[0]!.base!.head).toEqual(settings);
  });

  test('the packer writes the proof when it has one, and the base only once the carried run reaches back to it', async () => {
    const { state } = await withBase(3);
    const proven = { ...state, publications: [{ ...state.publications[0]!, proof: await author.signHead((await author.held(record, 8, { revision: 10 })).head) }] };
    const both = await packValue(proven, BIG);
    expect([both.proofs, both.bases]).toEqual([1, 0]);
    expect((await unpack(both.bytes)).publications[0]!.base).toBeNull();
    // A small passkey: the run is cut above the base's size, so no base is written.
    const fixed = await packValue(state, 900);
    const run = (await unpack(fixed.bytes)).publications[0]!.publication.editions;
    expect(run === undefined || run.from > 3).toBe(true);
    expect([fixed.bases, slotOf(topOf(fixed.bytes))]).toEqual([0, null]);
    // encodeValueBody is exact: a base its run does not reach, or a base beside a proof, is a RangeError.
    const { editions: _, ...bare } = state.publications[0]!.publication;
    await expect(encodeValueBody({ ...state, publications: [{ ...state.publications[0]!, publication: bare }], content: [] })).rejects.toThrow(RangeError);
    await expect(encodeValueBody({ ...proven, content: [...proven.content.values()] })).rejects.toThrow(RangeError);
  });

  test('the packer refuses a base that is not an earlier head of the tree', async () => {
    const refused = async (size: number, revision: number, change?: (h: Head) => Head) => codeOf(async () => packValue((await withBase(size, revision, change)).state, BIG));
    expect(await refused(4, 10)).toBe('RangeError');
    expect(await refused(4, 4, (h) => ({ ...h, root: encodeBase64Url(new Uint8Array(32).fill(1)) }))).toBe('RangeError');
    expect(await refused(4, 4, (h) => ({ ...h, size: 9 }))).toBe('RangeError');
    expect(await refused(4, 4, (h) => ({ ...h, publicationId: encodeBase64Url(new Uint8Array(32).fill(2)) }))).toBe('RangeError');
  });

  test('publicationHash and deleted take their short forms, and an older record or another deleted digest travels whole', async () => {
    const older = { ...record, title: 'Older title' };
    const olderHash = await recordHash2(older);
    const named = encodeBase64Url(new Uint8Array(32).fill(5));
    const { state } = await withBase(4, 4, (h) => ({ ...h, publicationHash: olderHash, deleted: named }));
    const packed = await packValue(state, BIG);
    const slot = slotOf(topOf(packed.bytes))!;
    expect([encodeBase64Url(slot[1] as Uint8Array), encodeBase64Url(slot[2] as Uint8Array)]).toEqual([olderHash, named]);
    expect((await unpack(packed.bytes)).publications[0]!.base!.head).toMatchObject({ publicationHash: olderHash, deleted: named });
    const plain = slotOf(topOf((await packValue((await withBase()).state, BIG)).bytes))!;
    expect([plain[1], plain[2]]).toEqual([null, null]);
  });

  test('a base that named the carried deleted list writes true, and reads back with its digest', async () => {
    const { state } = await withBase();
    const p = state.publications[0]!;
    const run = p.publication.editions!;
    const gone = await recordHash2(run.records[7] as never);
    const stubbed = { ...run, records: [...run.records.slice(0, 7), { kind: 'deleted' as const, hash: gone }] };
    const base = { ...p.base!.head, deleted: await deletedDigest([gone]) };
    state.publications = [{ ...p, deleted: [gone], publication: { ...p.publication, editions: stubbed }, base: { head: base, proof: await author.signHead(base) } }];
    const packed = await packValue(state, BIG);
    expect(slotOf(topOf(packed.bytes))![2]).toBe(true);
    expect((await unpack(packed.bytes)).publications[0]!.base!.head.deleted).toBe(await deletedDigest([gone]));
  });

  describe('the reader refuses', () => {
    const genuine = async () => (await packValue((await withBase()).state, BIG)).bytes;
    const base = (top: CborValue[]) => slotOf(top)!;
    const fields = (top: CborValue[]) => base(top)[0] as number[];
    const cases: Array<[string, (top: CborValue[], current: Uint8Array<ArrayBuffer>) => void]> = [
      ['a base whose revision is the head’s', (top) => (fields(top)[0] = 10)],
      ['a base whose revision is above the head’s', (top) => (fields(top)[0] = 11)],
      ['a base revision above 2^32 - 1', (top) => (fields(top)[0] = 4_294_967_296)],
      ['a base larger than its head', (top) => (fields(top)[1] = 9)],
      ['the carried publication record named in full', (top, current) => (base(top)[1] = current)],
      ['true for a deleted list the publication does not carry', (top) => (base(top)[2] = true)],
      ['a base of five members', (top) => base(top).push(null)],
    ];
    for (const [why, change] of cases) {
      test(`${why}: body-malformed`, async () => {
        const current = decodeBase64Url(await recordHash2(record));
        const bytes = rewrite(await genuine(), (top) => change(top, current));
        expect(await codeOf(() => unpack(bytes))).toBe('body-malformed');
      });
    }

    /** The genuine base slot pasted beside a run cut to its last `count` entries, or no run. */
    const pasted = async (count: number | null) => {
      const { state } = await withBase();
      const p = state.publications[0]!;
      const { editions, ...bare } = p.publication;
      const publication = count === null ? bare : { ...bare, editions: await cut(editions!, count) };
      const without = await encodeValueBody({ ...state, publications: [{ ...p, publication, base: null }], content: [] });
      const slot = slotOf(topOf(await genuine()));
      return rewrite(without, (top) => ((top[1] as CborValue[][])[0]![3] = slot));
    };
    test('a base below the run’s from: body-malformed', async () => {
      expect(await codeOf(async () => unpack(await pasted(3)))).toBe('body-malformed');
      expect(await codeOf(async () => unpack(await pasted(4)))).toBe('ok');
    });
    test('a base with no run whose size is not the head’s: body-malformed', async () => {
      expect(await codeOf(async () => unpack(await pasted(null)))).toBe('body-malformed');
    });

    test('a deleted digest equal to the carried list’s, written whole instead of true: body-malformed', async () => {
      const { state } = await withBase();
      const p = state.publications[0]!;
      const run = p.publication.editions!;
      const gone = await recordHash2(run.records[7] as never);
      const base = { ...p.base!.head, deleted: await deletedDigest([gone]) };
      state.publications = [{ ...p, deleted: [gone], publication: { ...p.publication, editions: { ...run, records: [...run.records.slice(0, 7), { kind: 'deleted', hash: gone }] } }, base: { head: base, proof: await author.signHead(base) } }];
      const bytes = rewrite((await packValue(state, BIG)).bytes, (top) => (slotOf(top)![2] = Uint8Array.from(decodeBase64Url(base.deleted))));
      expect(await codeOf(() => unpack(bytes))).toBe('body-malformed');
    });
  });
});
