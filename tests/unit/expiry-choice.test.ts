// What the expiry control sends and what home leaves out once an entry has expired.
import { describe, expect, test } from 'bun:test';
import { EXPIRY_OPTIONS, expiresParam, expiryOf, expiryValue } from '../../apps/web/src/studio/expiry';
import { unstored, type ShelfEdition, type ShelfLog } from '../../apps/web/src/studio/shelf';

describe('the expiry choice', () => {
  test('offers Never then the four lengths, in order', () => {
    expect(EXPIRY_OPTIONS.map((option) => option.label)).toEqual(['Never', 'After 1 day', 'After 1 week', 'After 1 month', 'After 1 year']);
  });

  test('a select value maps to a choice and back', () => {
    for (const option of EXPIRY_OPTIONS) expect(expiryValue(expiryOf(option.value))).toBe(option.value);
    expect(expiryOf('')).toBeNull();
    expect(expiryOf('604800')).toBe(604800);
    expect(expiryOf('7')).toBeNull();
  });

  test("choosing the publication's own default sends nothing", () => {
    expect(expiresParam(null, undefined)).toEqual({});
    expect(expiresParam(null, null)).toEqual({});
    expect(expiresParam(86400, 86400)).toEqual({});
  });

  test('another choice sends never or after', () => {
    expect(expiresParam(null, 86400)).toEqual({ expires: { kind: 'never' } });
    expect(expiresParam(86400, undefined)).toEqual({ expires: { kind: 'after', seconds: 86400 } });
    expect(expiresParam(31536000, 86400)).toEqual({ expires: { kind: 'after', seconds: 31536000 } });
  });
});

describe('earlier editions the shelf cannot make links for', () => {
  const log = (size: number, expired: number[]): ShelfLog => ({ size, expired, heldFrom: 0, signed: true }) as unknown as ShelfLog;
  const held = (...numbers: number[]): ShelfEdition[] => numbers.map((number) => ({ editionId: `e${number}`, number, title: '', createdAt: '', whole: true }));

  test('an entry this browser dropped as expired is not "in links already shared"', () => {
    expect(unstored(log(4, [1]), held(3, 4))).toEqual([2]);
    expect(unstored(log(4, [1, 2]), held(3, 4))).toEqual([]);
  });

  test('without expired entries the numbers are as before', () => {
    expect(unstored(log(3, []), held(3))).toEqual([1, 2]);
    expect(unstored(null, [])).toEqual([]);
  });
});
