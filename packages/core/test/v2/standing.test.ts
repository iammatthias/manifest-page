// DESIGN 32.4 and 32.16, the pure rules of unit 2: the standing of a head, the `vouchers` a writer
// writes for it, and what a read tells from the chain of names. No keys and no store.
import { describe, expect, test } from 'bun:test';
import { lineageOf as modelLineage } from '../../../protocol/test/v2/value-key-model';
import { SEEN_MAX, lineageOf, remember, type ValueMemory } from '../../src/v2/lineage';
import { standingOf, vouchedFrom, vouchersFor, type History } from '../../src/v2/standing';

const [p1, p2, p3] = ['key-1', 'key-2', 'key-3'];
const both: History = { active: [p1, p2] };

describe('32.4, what a writer writes: the vouchers for each row of the table', () => {
  test('a head whose proof is held and counts carries the proof and no list', () => {
    expect(standingOf({ proof: { keyId: p1 }, vouched: null }, both)).toBe('proven');
    expect(vouchersFor({ kind: 'held', log: { proof: { keyId: p1 }, vouched: null } }, both)).toBeNull();
  });

  test('the head this ceremony signs is vouched by the signing key, which is the session’s passkey', () => {
    expect(vouchersFor({ kind: 'signing', signer: p2 }, both)).toEqual([1]);
    // A signer the key history does not name active vouches for nothing.
    expect(vouchersFor({ kind: 'signing', signer: p3 }, both)).toBeNull();
  });

  test('a head taken vouched, with every key still active, carries that list', () => {
    const held = { proof: null, vouched: vouchedFrom([p1], p2) };
    expect(held.vouched.keys).toEqual([p1, p2]);
    expect(vouchersFor({ kind: 'held', log: held }, both)).toEqual([0, 1]);
    // The indices follow the key history held now, in ascending order, each once.
    expect(vouchersFor({ kind: 'held', log: held }, { active: [p2, p3, p1] })).toEqual([0, 2]);
    expect(vouchedFrom([p2], p2).keys).toEqual([p2]);
  });

  test('anything else carries no list: unsigned, a key since retired, a proof that stopped counting', () => {
    const relayed = { proof: null, vouched: vouchedFrom([p1], p2) };
    expect(vouchersFor({ kind: 'held', log: { proof: null, vouched: null } }, both)).toBeNull();
    expect(vouchersFor({ kind: 'held', log: relayed }, { active: [p2] })).toBeNull();
    expect(vouchersFor({ kind: 'held', log: relayed }, { active: [p1] })).toBeNull();
    expect(vouchersFor({ kind: 'held', log: { proof: { keyId: p3 }, vouched: null } }, both)).toBeNull();
    // A proof that stopped counting does not hide a vouch that still counts.
    expect(standingOf({ proof: { keyId: p3 }, vouched: vouchedFrom([p1], p2) }, both)).toBe('vouched');
    // An empty list is nobody's word.
    expect(standingOf({ proof: null, vouched: { keys: [] } }, both)).toBe('unsigned');
  });
});

describe('32.16, MP2-228: what a read tells from the names it remembers', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`);
  const bytes = (name: string) => new TextEncoder().encode(name);

  test('core’s rule and the model’s agree on every pair of a remembered chain', () => {
    const chain = names(6);
    const memory: ValueMemory = { last: 'v3', taken: true, seen: ['v0', 'v1', 'v2'] };
    const model = { last: bytes('v3'), seen: ['v0', 'v1', 'v2'].map(bytes) };
    for (const name of [...chain, 'x'])
      for (const previous of [...chain, 'x', 'y']) {
        expect(lineageOf({ name, previous }, memory)).toBe(modelLineage({ digest: bytes(name), previous: bytes(previous) }, model));
      }
    expect(lineageOf({ name: 'v3', previous: 'v2' }, memory)).toBe('same');
    expect(lineageOf({ name: 'v4', previous: 'v3' }, memory)).toBe('next');
    expect(lineageOf({ name: 'v1', previous: 'v0' }, memory)).toBe('rolled-back');
    expect(lineageOf({ name: 'v9', previous: 'v1' }, memory)).toBe('replaced');
    expect(lineageOf({ name: 'v9', previous: 'v8' }, memory)).toBe('unknown');
    expect(lineageOf({ name: 'v0', previous: 'v0' }, null)).toBe('first');
    // Bytes with no readable envelope have no name to compare.
    expect(lineageOf(null, memory)).toBe('unknown');
  });

  test('the memory keeps the name last seen, whether it was taken, and at most 64 names before it', () => {
    let memory = remember(null, 'v0', true);
    expect(memory).toEqual({ last: 'v0', taken: true, seen: [] });
    memory = remember(memory, 'v1', false);
    expect(memory).toEqual({ last: 'v1', taken: false, seen: ['v0'] });
    // The same value read again: taken once is taken.
    expect(remember(remember(memory, 'v1', true), 'v1', false)).toEqual({ last: 'v1', taken: true, seen: ['v0'] });
    // A value put back moves to the front and is not listed twice. The value it replaces was not taken whole, so it does not join the names seen: a `rolled-back` value is always one whose content is already held.
    expect(remember(memory, 'v0', true)).toEqual({ last: 'v0', taken: true, seen: [] });
    expect(remember({ last: 'v1', taken: true, seen: ['v0'] }, 'v0', true)).toEqual({ last: 'v0', taken: true, seen: ['v1'] });
    for (let i = 2; i < 100; i++) memory = remember(memory, `v${i}`, true);
    expect(memory.last).toBe('v99');
    expect(memory.seen.length).toBe(SEEN_MAX);
    expect(memory.seen.at(-1)).toBe('v98');
    expect(memory.seen[0]).toBe('v35');
  });
});
