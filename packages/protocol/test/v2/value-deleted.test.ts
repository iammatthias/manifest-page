// SOFTWARE-KEY FIXTURES (value-fixtures.ts): the vectors' publisher, scalar 1. Never a passkey ceremony.
// DESIGN 29.6 (MP2-201): the head names the digest of the deleted list, so a value carries that list
// whole in its fixed part, on every passkey. The packer never cuts it to fit.
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '../../src/base64url';
import { sha256 } from '../../src/records';
import { deletedDigest } from '../../src/v2/types';
import { packValue, valueHead } from '../../src/v2/value';
import { ENVELOPE_BYTES } from '../../src/v2/value-key';
import { openStream } from './sealed';
import { makeAuthor } from './value-fixtures';

const author = await makeAuthor();
const record = await author.publication(1);
const held = await author.held(record, 1);
/** The passkey's bytes: the value is the 81-byte envelope and a stream, so the stream gets BUDGET - ENVELOPE_BYTES. */
const BUDGET = 960;

/** n deleted edition hashes below the run: random-looking, so the deflate gains nothing on them. */
const hashesOf = async (n: number) => Promise.all(Array.from({ length: n }, async (_, i) => encodeBase64Url(await sha256(new TextEncoder().encode(`deleted ${i}`)))));

/** The value of one publication with `n` deleted entries and its head's proof, packed so that the whole value is within BUDGET bytes, or the packer's refusal. */
async function packed(n: number) {
  const deleted = await hashesOf(n);
  const entry = { ...held.entry, deleted };
  const state = await author.state([{ ...held, entry }]);
  try {
    const value = await openStream((await packValue(state, BUDGET - ENVELOPE_BYTES)).bytes);
    return { deleted, read: value.publications[0]!.deleted, head: await valueHead(value.publications[0]!) };
  } catch (error) {
    if (error instanceof RangeError && /fixed part/.test(error.message)) return 'fixed part does not fit';
    throw error;
  }
}

test('on a 960-byte passkey the whole deleted list is in the value, or the value does not fit at all', async () => {
  const outcomes: Array<'whole' | 'fixed part does not fit'> = [];
  for (let n = 0; n <= 32; n++) {
    const outcome = await packed(n);
    if (outcome === 'fixed part does not fit') {
      outcomes.push(outcome);
      continue;
    }
    expect(outcome.read).toEqual(outcome.deleted);
    expect(outcome.head.deleted).toBe(n === 0 ? undefined : await deletedDigest(outcome.deleted));
    outcomes.push('whole');
  }
  // Some lists fit and longer ones do not; once one does not fit, no longer one does.
  const first = outcomes.indexOf('fixed part does not fit');
  expect(first).toBeGreaterThan(1);
  expect(outcomes.slice(first).every((o) => o === 'fixed part does not fit')).toBe(true);
});
