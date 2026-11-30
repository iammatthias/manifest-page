// Whether a passkey carries issues to another device (owner, 2026-11-30): learned from what it did,
// and before any passkey exists, guessed from the platform. Storage is in memory; nothing here is a
// passkey or a browser.
import { describe, expect, test } from 'bun:test';

const map = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), clear: () => map.clear() },
});

const { carryOf, recordSupport } = await import('../../apps/web/src/studio/passkey-value');
const { noteWholeRefusal, saveCapacity } = await import('../../apps/web/src/studio/capacity');
const { mayCarry } = await import('../../apps/web/src/studio/platform');

describe('carryOf', () => {
  test('nothing learned: unknown', () => {
    map.clear();
    expect(carryOf('A')).toBe('unknown');
  });

  test('created without large blob support: cannot', () => {
    map.clear();
    recordSupport('A', 'unsupported');
    expect(carryOf('A')).toBe('cannot');
  });

  test('a value read back whole at a useful size: carries', () => {
    map.clear();
    recordSupport('A', 'supported');
    saveCapacity('A', { proven: 130_000, refused: null, last: null });
    expect(carryOf('A')).toBe('carries');
  });

  test('this browser refused a write over 2 KB (Chromium): cannot, for every passkey here', () => {
    map.clear();
    recordSupport('A', 'supported');
    saveCapacity('A', { proven: 1_500, refused: null, last: null });
    noteWholeRefusal('B', new Uint8Array(131_072));
    expect(carryOf('A')).toBe('cannot');
    expect(carryOf('B')).toBe('cannot');
  });

  test('a limited browser that read a larger value of ours: the passkey carries, another browser stored it (rule 6)', () => {
    map.clear();
    recordSupport('A', 'supported');
    saveCapacity('A', { proven: 130_000, refused: null, last: null });
    noteWholeRefusal('A', new Uint8Array(262_144));
    expect(carryOf('A')).toBe('carries');
  });

  test('a refusal at or under the floor: cannot', () => {
    map.clear();
    recordSupport('A', 'supported');
    saveCapacity('A', { proven: 0, refused: 900, last: null });
    expect(carryOf('A')).toBe('cannot');
  });
});

describe('mayCarry, the guess before a passkey exists', () => {
  const ua = {
    iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1',
    iPadOS: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    chromeIOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1',
    chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36',
    android: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36',
    firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
  };

  test('Safari on iPhone, iPad and Mac, and any iOS browser (all WebKit): may carry', () => {
    expect(mayCarry(ua.iPhone, undefined)).toBe(true);
    expect(mayCarry(ua.iPadOS, undefined)).toBe(true);
    expect(mayCarry(ua.chromeIOS, undefined)).toBe(true);
  });

  test('Chromium anywhere, Windows, Android and Linux: cannot', () => {
    expect(mayCarry(ua.chromeMac, undefined)).toBe(false);
    expect(mayCarry(ua.iPadOS, { platform: 'macOS' })).toBe(false);
    expect(mayCarry(ua.windows, undefined)).toBe(false);
    expect(mayCarry(ua.android, undefined)).toBe(false);
    expect(mayCarry(ua.firefoxLinux, undefined)).toBe(false);
  });
});
