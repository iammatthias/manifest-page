// Saves release-review finding V2 (Studio's capacity rule): a value this browser cannot read still counts as a value read from the passkey. Synthetic bytes only.
import { expect, test } from 'bun:test';
import { afterRead, afterReplaceChoice, budgetOf, cannotReplace, cannotSave, START, type Capacity } from '../../apps/web/src/studio/capacity';

const empty: Capacity = { proven: 0, refused: null, last: null };
/** 500,000 bytes this browser cannot unpack: the merge did not take them as ours. */
/** As Studio's callers do it: the value with its own SHA-256. */
const read = (c: Capacity, value: Uint8Array, ours: boolean) => afterRead(c, value, ours, new Bun.CryptoHasher('sha256').update(value).digest('base64url'));
const unreadable = read(empty, new Uint8Array(500_000).fill(7), false);

test('V2: before any read, a passkey is offered the first 128 KB', () => {
  expect(budgetOf(empty)).toBe(START);
  expect(cannotSave(empty)).toBe(false);
});

test('V2: after reading a 500,000-byte value it cannot unpack, this browser offers no write that would replace it', () => {
  expect({ budget: budgetOf(unreadable), cannotSave: cannotSave(unreadable) }).toEqual({ budget: 0, cannotSave: true });
});

test('V2: a value of ours read after the unreadable one releases it, and bytes cut short of this browser’s own write are not held', () => {
  const ours = read(unreadable, new Uint8Array(4_000).fill(1), true);
  expect({ budget: budgetOf(ours), cannotSave: cannotSave(ours) }).toEqual({ budget: START, cannotSave: false });
  const wrote: Capacity = { proven: 0, refused: null, last: { length: 200_000, hash: 'x' } };
  // A write of this build cut short still starts with its format byte, 8 (capacity.ts).
  const cut = read(wrote, Uint8Array.from({ length: 150_000 }, (_, i) => (i === 0 ? 8 : 3)), false);
  expect(cannotSave(cut)).toBe(false);
});

test('V2: bytes this browser could not read do not withhold Replace, and choosing it frees the write', () => {
  expect(cannotSave(unreadable)).toBe(true);
  expect(cannotReplace(unreadable)).toBe(false);
  expect(cannotSave(afterReplaceChoice(unreadable))).toBe(false);
});

test('V2: a larger value of ours than this browser may write still withholds Replace', () => {
  const ours = { ...read(empty, new Uint8Array(4_000).fill(7), true), browser: 2_049 };
  expect(cannotReplace(ours)).toBe(true);
});
