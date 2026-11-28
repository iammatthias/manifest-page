// "Replace" lasts as long as core's copy state says it was made (DESIGN 29.9, 32.20): value.overwrite
// moved the copy from `ahead` to `stale`, so the next read of those same bytes, after a reload or not,
// must not take the choice back, and the write that follows must be offered bytes. Storage is an
// in-memory stand-in for the browser's; nothing here is a passkey.
import { describe, expect, test } from 'bun:test';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage() });
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: memoryStorage() });

const { keepVerdict, mayWrite, noteReplaced, noteWrote, pointerBudgetFor, verdictOf } = await import('../../apps/web/src/studio/verdicts');
const { afterRead, noteReplaceChoice, saveCapacity, capacityOf } = await import('../../apps/web/src/studio/capacity');

const passkey = 'cGFzc2tleS0x';
/** What `judge` gives for bytes Studio cannot open, with "Replace" offered (a pin, publications held). */
const unreadable = { verdict: 'unvouched' as const, write: false, replace: 'offer' as const };

describe('the person chose Replace', () => {
  test('before the choice, the passkey is offered no bytes: rule 6 holds what was read', () => {
    saveCapacity(passkey, afterRead(capacityOf(passkey), new Uint8Array(300_000), false, 'junk'));
    keepVerdict(passkey, unreadable, 'junk');
    expect(mayWrite(passkey)).toBe(false);
    expect(pointerBudgetFor(passkey)).toBe(0);
  });

  test('after it, the next read of the same bytes keeps the choice, and the write is offered bytes', () => {
    noteReplaceChoice(passkey);
    noteReplaced(passkey);
    expect(pointerBudgetFor(passkey)).toBeGreaterThan(0);
    // The read in front of the write (after a reload the tab holds no key, so the tap reads first).
    const kept = keepVerdict(passkey, unreadable, 'junk');
    expect(kept.replaced).toBe(true);
    expect(verdictOf(passkey)?.replaced).toBe(true);
    expect(mayWrite(passkey)).toBe(true);
    expect(pointerBudgetFor(passkey)).toBeGreaterThan(0);
  });

  test('other bytes on the passkey end the choice: it was about what it held then', () => {
    expect(keepVerdict(passkey, unreadable, 'other').replaced).toBeUndefined();
    expect(keepVerdict(passkey, unreadable, 'junk').replaced).toBeUndefined();
    expect(mayWrite(passkey)).toBe(false);
  });

  test('a committed write of this browser ends the choice', () => {
    keepVerdict(passkey, unreadable, 'junk');
    noteReplaced(passkey);
    noteWrote({ credentialId: passkey, keyCheck: new Uint8Array(16).fill(3), name: new Uint8Array(32), bytes: 'ours' });
    expect(keepVerdict(passkey, unreadable, 'junk').replaced).toBeUndefined();
  });
});
