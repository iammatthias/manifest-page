// What withdraws a prepared prompt (release review S3): a newer prepare in the same slot replaces
// the older ceremony, as core does (packages/core/src/v2/sign.ts), and a tap's refusal after its
// prompt says whether the passkey was written.
import { describe, expect, test } from 'bun:test';
import { current, observe, onReplaced } from '../../apps/web/src/studio/held';
import { refusedAfterPrompt } from '../../apps/web/src/studio/passkey';

const ceremony = (ceremonyId: string, kind: string, publicationId: string | null) => ({ ceremonyId, kind, publicationId, credentialId: 'k1', challenge: 'AA', input: null, write: null });
const prepared = (c: ReturnType<typeof ceremony>) => ({ ok: true, data: { ceremony: c } });

describe('held ceremonies', () => {
  test('a newer prepare of the same kind and publication replaces the older one; other slots stand', () => {
    const replaced: string[] = [];
    const stop = onReplaced((id) => replaced.push(id));
    const publish = ceremony('a', 'publish', 'p1');
    const sign = ceremony('b', 'sign', 'p1');
    const other = ceremony('c', 'publish', 'p2');
    for (const c of [publish, sign, other]) observe(prepared(c));
    const again = ceremony('d', 'publish', 'p1');
    observe(prepared(again));
    observe({ ok: false, error: {} });
    stop();
    expect(replaced).toEqual(['a']);
    expect([publish, sign, other, again].map((c) => current(c as never))).toEqual([false, true, true, true]);
  });
});

describe('a delete ceremony', () => {
  test('has its own slot beside the publication’s Sign: neither replaces the other, and a newer delete replaces the older (DESIGN 29.6, MP2-216)', () => {
    const replaced: string[] = [];
    const stop = onReplaced((id) => replaced.push(id));
    const sign = ceremony('s1', 'sign', 'p9');
    const first = { ...ceremony('d1', 'sign', 'p9'), deletes: 'e1' };
    const second = { ...ceremony('d2', 'sign', 'p9'), deletes: 'e2' };
    observe(prepared(sign));
    observe(prepared(first));
    expect(replaced).toEqual([]);
    observe(prepared(second));
    stop();
    expect(replaced).toEqual(['d1']);
    expect([sign, first, second].map((c) => current(c as never))).toEqual([true, false, true]);
  });
});

describe('a refusal after the prompt', () => {
  test('says when the passkey was written, or may have been', () => {
    expect(refusedAfterPrompt(true, 'Not published', 'The draft changed. Try again.')).toBe('Not published, but the passkey was written. Try again.');
    expect(refusedAfterPrompt(null, 'Not signed', 'x')).toBe('Not signed. The passkey may have been written. Try again.');
    expect(refusedAfterPrompt(false, 'Not saved', 'Changed in another tab. Try again.')).toBe('Changed in another tab. Try again.');
  });
});
