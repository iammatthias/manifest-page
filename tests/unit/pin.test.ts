// T-K5 (DESIGN 32.20): the product's `judge` and `pinAfter` equal the model's on every input, the
// pin's storage round trip, `openedAs`, and `keyFromRead`. SOFTWARE FIXTURES: every PRF output here
// is synthetic; nothing is a passkey ceremony or a device.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { deriveValueKey } from '../../packages/protocol/src/v2';
import { judge as modelJudge, pinAfter as modelPinAfter, type PinEvent as ModelEvent } from '../../packages/protocol/test/v2/value-key-model';
import { PIN_PREFIX } from '../../apps/web/src/studio/local-keys';
import { judge, keyFromRead, openedAs, pinAfter, pinOf, removeAllPins, removePin, savePin, type Attachment, type OpenedAs, type Pin, type PinEvent, type Verdict } from '../../apps/web/src/studio/pin';

const A = new Uint8Array(16).fill(0xa1);
const B = new Uint8Array(16).fill(0xb2);
const pins: Array<Pin | null> = [null, ...[A, B].flatMap((check) => [true, false].map((provisional) => ({ check, provisional })))];
const mines: Array<Uint8Array | null> = [null, A, B];
const attachments: Attachment[] = ['platform', 'cross-platform'];
const opens: OpenedAs[] = ['empty', 'ok', 'value-format', 'envelope-malformed', 'value-key', 'value-mac', 'newer-format'];
const verdicts: Verdict[] = ['vouched', 'empty', 'no-key', 'key-changed', 'rekey', 'other-key', 'unvouched'];
const bools = [true, false, undefined];

describe('T-K5: the rule and the pin lifecycle equal the model on every input', () => {
  test('judge: every combination of read key, pin, attachment, bytes, ownWrite and holds', () => {
    let n = 0;
    for (const mine of mines) for (const pin of pins) for (const attachment of attachments) for (const opened of opens) for (const ownWrite of bools) for (const holds of bools) {
      const facts = { mine, pin, attachment, opened, ...(ownWrite !== undefined && { ownWrite }), ...(holds !== undefined && { holds }) };
      expect(judge(facts)).toEqual(modelJudge(facts));
      n++;
    }
    expect(n).toBe(3 * 5 * 2 * 7 * 3 * 3);
  });

  test('pinAfter: every event kind, verdict and starting pin', () => {
    const events: PinEvent[] = [];
    for (const mine of mines) for (const attachment of attachments) {
      events.push({ kind: 'created', mine, attachment });
      for (const verdict of verdicts) events.push({ kind: 'read', mine, attachment, verdict });
    }
    for (const mine of [A, B]) events.push({ kind: 'wrote', mine });
    let n = 0;
    for (const pin of pins) for (const event of events) {
      expect(pinAfter(pin, event)).toEqual(modelPinAfter(pin, event as ModelEvent));
      n++;
    }
    expect(n).toBe(5 * (3 * 2 * 8 + 2));
  });

  test('a confirmed pin never moves, and a pin is only ever set to a key the browser derived', () => {
    const confirmed: Pin = { check: A, provisional: false };
    for (const mine of mines) for (const verdict of verdicts) expect(pinAfter(confirmed, { kind: 'read', mine, attachment: 'platform', verdict })).toBe(confirmed);
    for (const pin of pins) for (const event of [{ kind: 'wrote', mine: B } as const]) {
      const after = pinAfter(pin, event);
      expect(after === null || after === pin || after.check === B).toBe(true);
    }
  });
});

describe('openedAs', () => {
  test('no bytes are empty; no refusal is ok; first byte 9 to 31 under value-format is a newer format; the rest pass through', () => {
    expect(openedAs(null, null)).toBe('empty');
    expect(openedAs(null, 'value-format')).toBe('empty');
    expect(openedAs(8, null)).toBe('ok');
    expect(openedAs(9, 'value-format')).toBe('newer-format');
    expect(openedAs(31, 'value-format')).toBe('newer-format');
    expect(openedAs(32, 'value-format')).toBe('value-format');
    expect(openedAs(7, 'value-format')).toBe('value-format');
    expect(openedAs(6, 'value-format')).toBe('value-format');
    expect(openedAs(0, 'value-format')).toBe('value-format');
    for (const refusal of ['envelope-malformed', 'value-key', 'value-mac'] as const) expect(openedAs(8, refusal)).toBe(refusal);
  });
});

describe('keyFromRead (32.20 C7)', () => {
  const prf = new Uint8Array(32).fill(7);
  const data = (flags: number) => Uint8Array.from({ length: 37 }, (_, i) => (i === 32 ? flags : 0));
  test('no PRF result, or no user verification, is no key', async () => {
    expect(await keyFromRead({ prf: null, authenticatorData: data(0x05) })).toBeNull();
    expect(await keyFromRead({ prf, authenticatorData: data(0x01) })).toBeNull();
    expect(await keyFromRead({ prf, authenticatorData: data(0x41) })).toBeNull();
    expect(await keyFromRead({ prf, authenticatorData: new Uint8Array(10) })).toBeNull();
  });
  test('with user verification it is the key deriveValueKey gives', async () => {
    const key = await keyFromRead({ prf, authenticatorData: data(0x05) });
    expect(key).not.toBeNull();
    expect([...key!.keyCheck]).toEqual([...(await deriveValueKey(prf)).keyCheck]);
    const input = new Uint8Array([1, 2]);
    expect(await key!.verify(input, await key!.tag(input))).toBe(true);
  });
});

describe('the pin in localStorage', () => {
  const items = new Map<string, string>();
  const fake = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; } };
  beforeEach(() => {
    items.clear();
    Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true });
  });
  afterEach(() => void delete (globalThis as { localStorage?: unknown }).localStorage);

  test('save, read back, replace, remove', () => {
    expect(pinOf('cred1')).toBeNull();
    savePin('cred1', { check: A, provisional: true });
    expect(pinOf('cred1')).toEqual({ check: A, provisional: true });
    savePin('cred1', { check: B, provisional: false });
    expect(pinOf('cred1')).toEqual({ check: B, provisional: false });
    expect(pinOf('cred2')).toBeNull();
    removePin('cred1');
    expect(pinOf('cred1')).toBeNull();
  });

  test('anything that is not exactly a 16-byte check and a boolean reads as no pin', () => {
    const put = (value: string) => items.set(`${PIN_PREFIX}c`, value);
    const check = 'oaGhoaGhoaGhoaGhoaGhoQ';
    put(JSON.stringify({ check, provisional: true }));
    expect(pinOf('c')).toEqual({ check: A, provisional: true });
    for (const bad of ['', 'x', 'null', '[]', '1', JSON.stringify({ check, provisional: 'true' }), JSON.stringify({ check, provisional: 1 }), JSON.stringify({ provisional: true }), JSON.stringify({ check: 'AA', provisional: true }), JSON.stringify({ check: `${check}AA`, provisional: true }), JSON.stringify({ check: 'oaGhoaGhoaGhoaGhoaGhoR', provisional: true }), JSON.stringify({ check: check.replace('Q', '+'), provisional: true }), JSON.stringify({ check: 7, provisional: false })]) {
      put(bad);
      expect([bad, pinOf('c')]).toEqual([bad, null]);
    }
  });

  test('removeAllPins removes every pin and nothing else', () => {
    savePin('c1', { check: A, provisional: true });
    savePin('c2', { check: B, provisional: false });
    items.set('manifest.studio.last-draft', 'x');
    removeAllPins();
    expect([...items.keys()]).toEqual(['manifest.studio.last-draft']);
  });

  test('where localStorage is blocked nothing throws and there is no pin', () => {
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked'); }, configurable: true });
    expect(() => { savePin('c', { check: A, provisional: true }); removePin('c'); removeAllPins(); }).not.toThrow();
    expect(pinOf('c')).toBeNull();
  });
});
