// How Studio learns each passkey's capacity from the writes and reads it makes anyway (DESIGN 23.4).
import { expect, test } from 'bun:test';
import { afterRead as readBack, afterWholeRefusal, afterWrite as write, budgetOf, CAP, cannotSave, isSecurityKey, KB, START, TIERS, writesLimited, type Capacity } from '../../apps/web/src/studio/capacity';

const empty: Capacity = { proven: 0, refused: null, last: null };
const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill);
/** What passkey-value.ts `bytesDigest` gives: a SHA-256 of all the bytes (design review 32b N6). */
const digest = (b: Uint8Array) => new Bun.CryptoHasher('sha256').update(b).digest('base64url');
// The module is synchronous: its callers pass the digest of the bytes they wrote or read.
const afterWrite = (c: Capacity, b: Uint8Array, written: boolean) => write(c, b, written, digest(b));
const afterRead = (c: Capacity, b: Uint8Array | null, ours: boolean) => readBack(c, b, ours, b ? digest(b) : null);

test('a passkey nothing is known of is offered 128 KB; a refused write offers the next tier down, and a refused floor-sized write offers nothing', () => {
  expect(budgetOf(empty)).toBe(START);
  let c = afterWrite(empty, bytes(START), false);
  expect(budgetOf(c)).toBe(64 * KB);
  for (const n of [64, 32, 16, 8, 4, 2]) c = afterWrite(c, bytes(n * KB), false);
  expect(budgetOf(c)).toBe(KB);
  // A security key's array: 1,024 refused, then 896, the most a value of it holds.
  c = afterWrite(c, bytes(KB), false);
  expect(budgetOf(c)).toBe(896);
  for (const n of [896, 768]) c = afterWrite(c, bytes(n), false);
  expect(budgetOf(c)).toBe(512);
  expect(budgetOf(afterWrite(c, bytes(512), false))).toBe(0);
});

test('a browser that fails the whole get() over a large write is offered at most 2 KB next', () => {
  expect(budgetOf(afterWholeRefusal(empty, bytes(40 * KB)))).toBe(2 * KB);
  expect(budgetOf(afterWholeRefusal(empty, bytes(1500)))).toBe(KB);
});

test('after a refusal, eight writes read back intact offer the refused size again: a passing refusal does not pin the passkey small', () => {
  let c = afterWrite(empty, bytes(START), false);
  expect(budgetOf(c)).toBe(64 * KB);
  for (let i = 0; i < 7; i++) {
    c = afterRead(afterWrite(c, bytes(10 * KB, i + 1), true), bytes(10 * KB, i + 1), true);
    expect(budgetOf(c)).toBe(64 * KB);
  }
  c = afterRead(afterWrite(c, bytes(10 * KB, 9), true), bytes(10 * KB, 9), true);
  expect(budgetOf(c)).toBe(START);
});

test('a write read back exactly proves its size and the next offer is twice it; one cut short is a refusal', () => {
  const written = afterWrite(empty, bytes(200 * KB), true);
  const back = afterRead(written, bytes(200 * KB), true);
  expect(back.proven).toBe(200 * KB);
  expect(budgetOf(back)).toBe(400 * KB);
  // Cut to 64 KB and no longer a value: the next write stays under 200 KB.
  for (const kept of [64 * KB, 700, 100]) {
    const cut = afterRead(written, bytes(200 * KB).slice(0, kept), false);
    expect(cut.refused).toBe(200 * KB);
    expect(budgetOf(cut)).toBe(128 * KB);
  }
  // Someone else's bytes of the same length are not this browser's write, and rule 6 holds them (MP2-202).
  expect(afterRead(written, bytes(200 * KB, 2), false)).toEqual({ ...written, read: 200 * KB });
});

test('shorter bytes that are not the start of this browser\'s last write lower no offer, so "Replace" and "Save" can write over them', () => {
  // The envelope of value format 8: bytes someone altered keep it, and change what follows.
  const value = (n: number, body: number) => Uint8Array.from({ length: n }, (_, i) => (i < 81 ? 8 : body));
  const written = afterWrite(empty, value(1_153, 1), true);
  for (const other of [value(1_140, 2), value(900, 3), bytes(900, 7)]) {
    const after = afterRead(written, other, false);
    expect({ refused: after.refused, read: after.read, offer: budgetOf(after) }).toEqual({ refused: null, read: other.length, offer: START });
  }
});

test('two browsers, one synced value: the one that was refused smaller never offers less than the value it read until it is refused at that size', () => {
  // B was refused at 128 KB, then reads A's 300 KB value: the refusal is contradicted and cleared.
  let b = afterWrite(empty, bytes(START), false);
  b = afterRead(b, bytes(300 * KB), true);
  expect(b).toMatchObject({ proven: 300 * KB, refused: null });
  expect(budgetOf(b)).toBe(512 * KB);
  // Refused at 512 KB: offers the 300 KB it saw held, not the 256 KB tier.
  b = afterWrite(b, bytes(512 * KB), false);
  expect(budgetOf(b)).toBe(300 * KB);
  // Refused at 300 KB too: it may not write less than the value it read, so it writes nothing (rule 6).
  b = afterWrite(b, bytes(300 * KB), false);
  expect(budgetOf(b)).toBe(0);
  expect(cannotSave(b)).toBe(true);
});

// MP2-193, as corrected for the 524,288-byte cap (DESIGN 27.6).
test('rule 1: no offer is ever above 512 KiB, whatever was read', () => {
  expect(CAP).toBe(524_288);
  expect(TIERS.at(-1)).toBe(CAP);
  for (const proven of [0, 100 * KB, 256 * KB, 300 * KB, CAP]) expect(budgetOf({ ...empty, proven })).toBeLessThanOrEqual(CAP);
  expect(budgetOf(afterRead(empty, bytes(CAP), true))).toBe(CAP);
});

test('rule 2: written: true moves nothing but last; only a read back proves a size', () => {
  const written = afterWrite(empty, bytes(START), true);
  expect(written.proven).toBe(0);
  expect(budgetOf(written)).toBe(START);
  expect(budgetOf(afterRead(written, bytes(START), false))).toBe(256 * KB);
});

test('rules 3 and 4: the first offer is 128 KiB, and growth is at most twice what was read back, through 128 and 256 KiB', () => {
  expect(budgetOf(empty)).toBe(131_072);
  // A small value read back does not lower the first offer.
  expect(budgetOf(afterRead(empty, bytes(10 * KB), true))).toBe(START);
  const steps: number[] = [];
  let c: Capacity = empty;
  for (let i = 0; i < 4; i++) {
    const offer = budgetOf(c);
    steps.push(offer);
    c = afterRead(afterWrite(c, bytes(offer, i + 1), true), bytes(offer, i + 1), true);
  }
  expect(steps).toEqual([128 * KB, 256 * KB, 512 * KB, 512 * KB]);
  // The packer's fit stops short of its bound, so what is read back is a little under each offer.
  // Growth still reaches the cap, one doubling per read, and never above twice what was read.
  const under: number[] = [];
  c = empty;
  for (let i = 0; i < 6 && under.at(-1) !== CAP; i++) {
    const offer = budgetOf(c);
    under.push(offer);
    const packed = Math.floor(offer * 0.985);
    c = afterRead(afterWrite(c, bytes(packed, i + 1), true), bytes(packed, i + 1), true);
    expect(budgetOf(c)).toBeLessThanOrEqual(Math.min(CAP, Math.max(START, 2 * packed)));
    expect(budgetOf(c)).toBeGreaterThan(offer === CAP ? CAP - 1 : offer);
  }
  expect(under).toEqual([131_072, 2 * Math.floor(131_072 * 0.985), 2 * Math.floor(2 * Math.floor(131_072 * 0.985) * 0.985), CAP]);
  for (const proven of [1, 70 * KB, 130 * KB, 200 * KB, 257 * KB]) expect(budgetOf({ ...empty, proven })).toBeLessThanOrEqual(Math.max(START, 2 * proven));
});

test('rule 6: an offer smaller than the largest value read from the passkey is 0, and the browser signs without writing', () => {
  // Read a 200 KiB value of ours, then this browser's 256 KiB write is refused: it offers what it read, never less.
  let c = afterRead(empty, bytes(200 * KB), true);
  c = afterWrite(c, bytes(256 * KB), false);
  expect(budgetOf(c)).toBe(200 * KB);
  expect(cannotSave(c)).toBe(false);
  // Refused at that size too: nothing smaller is written over it.
  c = afterWrite(c, bytes(200 * KB), false);
  expect(budgetOf(c)).toBe(0);
  expect(cannotSave(c)).toBe(true);
  // A larger value read later clears the refusal: the passkey showed it holds more.
  expect(budgetOf(afterRead(c, bytes(220 * KB), true))).toBe(440 * KB);
});

test('rule 6 with a browser that fails the whole get() over 2 KiB: after reading a larger value it writes nothing, and a read does not lift that', () => {
  let c = afterWholeRefusal(empty, bytes(START));
  expect(budgetOf(c)).toBe(2 * KB);
  // It reads a 10 KiB value another browser wrote: it cannot write that much, so it writes nothing.
  c = afterRead(c, bytes(10 * KB), true);
  expect(budgetOf(c)).toBe(0);
  expect(cannotSave(c)).toBe(true);
  // A later, larger read is still more than this browser can write.
  c = afterRead(c, bytes(40 * KB), true);
  expect(budgetOf(c)).toBe(0);
  // A value no larger than the browser's limit is still written.
  expect(budgetOf(afterRead(afterWholeRefusal(empty, bytes(START)), bytes(1500), true))).toBe(2 * KB);
});

test('a security key starts under the whole-refusal size; a phone or this device does not, and only a held write limit marks entries left off', () => {
  expect(isSecurityKey(['usb'])).toBe(true);
  expect(isSecurityKey(['nfc', 'usb'])).toBe(true);
  expect(isSecurityKey(['hybrid', 'internal'])).toBe(false);
  expect(isSecurityKey(['internal'])).toBe(false);
  expect(isSecurityKey([])).toBe(false);
  expect(writesLimited(empty)).toBe(false);
  const refused = afterWholeRefusal(empty, bytes(40 * KB));
  expect(writesLimited(refused)).toBe(true);
  expect(budgetOf(refused)).toBe(2 * KB);
});
