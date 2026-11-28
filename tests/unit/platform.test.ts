// DESIGN 32.18, "One tap, two prompts": a second passkey call that follows a first with no new tap.
// The platform beliefs are stubbed through `options`; no module state is touched.
import { describe, expect, test } from 'bun:test';
import {
  chained,
  creationKeyIsTheReadKey,
  keyAtCreation,
  keyThroughAnotherDeviceIsTheSame,
  nextPromptNeedsNoTap,
  ownAuthenticatorAnswered,
  prfSupported,
  readAndWriteShareOnePrompt,
  refusedByElapsedTime,
  sealsAtTheTap,
} from '../../apps/web/src/studio/platform';

/** A clock for `chained`, which reads it twice per attempt (start, end): attempt n lasts `durations[n]`, the last one for every later attempt. */
function clock(...durations: number[]) {
  let t = 0;
  let reads = 0;
  return () => {
    const attempt = Math.floor(reads / 2);
    if (reads++ % 2 === 1) t += durations[Math.min(attempt, durations.length - 1)]!;
    return t;
  };
}
const focus = () => {
  const waits: number[] = [];
  return { waits, hasFocus: () => true, whenFocused: async (ms: number) => (waits.push(ms), true) };
};
const refused = (_e: unknown, elapsed: number) => elapsed < 400;

describe('platform assumptions and the chained call', () => {
  test('the assumptions answer as DESIGN 32.18 lists them', () => {
    expect([readAndWriteShareOnePrompt(), nextPromptNeedsNoTap(), sealsAtTheTap(), keyThroughAnotherDeviceIsTheSame()]).toEqual([false, true, true, false]);
  });

  test('N-chain-a: a call that works is made once, after waiting for focus', async () => {
    const f = focus();
    let calls = 0;
    const out = await chained(async () => ++calls, f, refused, { clock: clock(900) });
    expect(out).toEqual({ ok: true, value: 1 });
    expect(f.waits).toEqual([2000]);
  });

  test('N-chain-b: a refusal before any prompt waits for focus and tries once more', async () => {
    const f = focus();
    let calls = 0;
    const out = await chained(
      async () => {
        if (++calls === 1) throw new Error('refused');
        return 'blob';
      },
      f,
      refused,
      { clock: clock(10, 900) },
    );
    expect(out).toEqual({ ok: true, value: 'blob' });
    expect(calls).toBe(2);
    expect(f.waits.length).toBe(2);
  });

  test('N-chain-c: a second refusal answers needs-tap', async () => {
    let calls = 0;
    const out = await chained(async () => { calls++; throw new Error('refused'); }, focus(), refused, { clock: clock(10, 10) });
    expect(out).toEqual({ ok: false, reason: 'needs-tap' });
    expect(calls).toBe(2);
  });

  test('N-chain-d: a failure after a person could have answered is a cancel and is rethrown, whatever its name', async () => {
    const cancel = Object.assign(new Error('cancelled'), { name: 'NotSupportedError' });
    let calls = 0;
    await expect(chained(async () => { calls++; throw cancel; }, focus(), refused, { clock: clock(3000) })).rejects.toBe(cancel);
    expect(calls).toBe(1);
  });

  test('N-chain-e: where the next prompt needs a tap, nothing is asked', async () => {
    let calls = 0;
    const out = await chained(async () => ++calls, focus(), refused, { noTapNeeded: () => false });
    expect(out).toEqual({ ok: false, reason: 'needs-tap' });
    expect(calls).toBe(0);
  });

  test('the default judgement is elapsed time alone: under 400 ms no sheet was shown', () => {
    expect(refusedByElapsedTime(new Error('x'), 399)).toBe(true);
    expect(refusedByElapsedTime(new Error('x'), 400)).toBe(false);
  });
});

describe('what the page reads and what Studio assumes about PRF (32.19 part 5, 32.20)', () => {
  test('prfSupported: only an engine that says no PRF is unsupported; one that cannot say is not', () => {
    expect(prfSupported({ 'extension:prf': true })).toBe(true);
    expect(prfSupported({ 'extension:prf': false })).toBe(false);
    expect(prfSupported({ 'extension:largeBlob': true })).toBe(false);
    expect(prfSupported({})).toBe(false);
    expect(prfSupported(undefined)).toBe(true);
  });

  test('keyAtCreation: a result is a key, enabled alone reads first, anything else has no PRF', () => {
    const first = new Uint8Array(32).fill(3);
    expect(keyAtCreation({ prf: { enabled: true, results: { first } } })).toEqual({ kind: 'key', prf: first });
    const fromBuffer = keyAtCreation({ prf: { results: { first: first.buffer as ArrayBuffer } } });
    expect(fromBuffer.kind === 'key' && [...fromBuffer.prf]).toEqual([...first]);
    expect(keyAtCreation({ prf: { enabled: true } })).toEqual({ kind: 'read-first' });
    expect(keyAtCreation({ prf: { enabled: false } })).toEqual({ kind: 'no-prf' });
    expect(keyAtCreation({ prf: {} })).toEqual({ kind: 'no-prf' });
    expect(keyAtCreation({})).toEqual({ kind: 'no-prf' });
    expect(keyAtCreation(undefined)).toEqual({ kind: 'no-prf' });
  });

  test('creationKeyIsTheReadKey: Chromium-family only, and not after this browser learned otherwise', () => {
    const chrome = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
    const safari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1';
    expect(creationKeyIsTheReadKey(chrome, false)).toBe(true);
    expect(creationKeyIsTheReadKey(chrome, true)).toBe(false);
    expect(creationKeyIsTheReadKey(safari, false)).toBe(false);
    expect(creationKeyIsTheReadKey('Mozilla/5.0 Firefox/130.0', false)).toBe(false);
  });

  test('ownAuthenticatorAnswered: platform, or a roaming key made here; anything else came through another device', () => {
    expect(ownAuthenticatorAnswered('platform', false)).toBe('platform');
    expect(ownAuthenticatorAnswered('cross-platform', true)).toBe('platform');
    expect(ownAuthenticatorAnswered('cross-platform', false)).toBe('cross-platform');
    expect(ownAuthenticatorAnswered(null, false)).toBe('cross-platform');
    expect(ownAuthenticatorAnswered(undefined, false)).toBe('cross-platform');
  });
});
