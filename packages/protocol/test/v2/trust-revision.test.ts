// Saves release review finding M5 / V1 (the value reader's bound). SYNTHETIC: the fixture author's software key; nothing here is a passkey ceremony.
import { expect, test } from 'bun:test';
import { decodeCbor, encodeCbor, type CborValue } from '../../src/v2/cbor';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1 } from '../../src/v2/dictionary';
import { FRAME_TAGS } from '../../src/v2/frame';
import { inflateWithDictionary } from '../../src/v2/pack';
import { packValue } from '../../src/v2/value';
import { Refusal, openStream } from './sealed';
import { makeAuthor } from './value-fixtures';

/** A genuine one-publication stream whose head revision is then set by editing its CBOR body, proof removed. It is sealed under a valid tag when read, so only the body can refuse it. */
async function withRevision(revision: number) {
  const author = await makeAuthor();
  const held = await author.held(await author.publication(1), 2);
  const stream = (await packValue(await author.state([held]), 524_288 - 81)).bytes;
  const body = decodeCbor(inflateWithDictionary(stream, 8_388_608), { maxDepth: 10, maxItems: 1 << 24, tags: FRAME_TAGS }) as CborValue[][];
  const row = body[1]![0] as CborValue[];
  (row[0] as CborValue[])[0] = revision;
  row[3] = null;
  return deflateRaw(encodeCbor(body as CborValue), DICTIONARY_1);
}

const outcome = (bytes: Uint8Array) =>
  openStream(bytes).then(
    (value) => `read, revision ${value.publications[0]!.revision}`,
    (error: unknown) => (error instanceof Refusal ? `refused ${error.code}` : `threw ${String(error)}`),
  );

test('V1 setup: the edited value reads with an ordinary revision', async () => {
  expect(await outcome(await withRevision(3))).toBe('read, revision 3');
});

test('V1: the value reader refuses head revision 2^53 - 1', async () => {
  expect(await outcome(await withRevision(Number.MAX_SAFE_INTEGER))).toBe('refused body-malformed');
});
