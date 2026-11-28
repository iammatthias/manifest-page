// SOFTWARE-KEY FIXTURES: the expiry vectors (factory/protocol-v2/vectors/expiry.json, private scalar 1).
// An entry past its own time (MP2-156) opens as one line and nothing of the entry; the same link
// before its time opens as any other.
import { afterEach, describe, expect, test } from 'bun:test';
import { verifySource } from '../src';
import { mount, tick, type Mounted } from './support/dom';
import { PROFILE } from './support/sign';

type Case = { expect: string; why: string; nowMs: number; url: string };
const { cases } = (await Bun.file(new URL('../../../factory/protocol-v2/vectors/expiry.json', import.meta.url)).json()) as { cases: Case[] };
const case_ = (expectation: string, why: RegExp) => cases.find((c) => c.expect === expectation && why.test(c.why))!;
const before = case_('verified', /299 s after T/);
const after = case_('expired', /301 s after T/);
const LINE = 'This issue expired on 21 December 2026.';

let open: Mounted | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

describe('an expired entry in the reader', () => {
  test('verifySource settles as expired, with the date and nothing else', async () => {
    const state = await verifySource({ kind: 'url', url: after.url }, { profile: PROFILE, now: after.nowMs });
    expect(state).toEqual({ kind: 'expired', source: { kind: 'url', url: after.url }, expiresAt: '2026-12-21T10:09:00.000Z' });
  });

  test('the same link inside its time opens as verified', async () => {
    const state = await verifySource({ kind: 'url', url: before.url }, { profile: PROFILE, now: before.nowMs });
    expect(state.kind).toBe('verified');
  });

  test('the page shows one line with the date, announces that same line, and offers and shows nothing else', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: after.url }, now: after.nowMs }));
    await tick();
    expect(page.root.getAttribute('data-reader-state')).toBe('expired');
    expect(page.text('.mr-main')).toBe(LINE);
    expect(page.text('.mr-status')).toBe(LINE);
    expect(page.root.querySelectorAll('.mr-main button, .mr-main a, .mr-main article, .mr-main img, .mr-main dialog, .mr-main details').length).toBe(0);
    expect(page.root.textContent).not.toContain('Issue 9');
    expect(page.document.title).toBe('This issue has expired · manifest.page');
  });

  test('before its time the date line says Expires, once, with the date, and the actions are there', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: before.url }, now: before.nowMs }));
    await tick();
    expect(page.root.getAttribute('data-reader-state')).toBe('verified');
    const dateline = page.text('.mp-pub-dateline');
    expect(dateline).toContain('Expires 21 December 2026');
    expect(dateline.match(/Expires/g)).toHaveLength(1);
    expect(page.root.textContent?.match(/Expires/g)).toHaveLength(1);
    expect(page.root.querySelector('.mr-actions')).not.toBeNull();
  });

  test('an entry with no expiresAt shows no Expires', async () => {
    const forever = cases.find((c) => /no expiresAt/.test(c.why))!;
    const page = (open = await mount({ source: { kind: 'url', url: forever.url }, now: forever.nowMs }));
    await tick();
    expect(page.root.getAttribute('data-reader-state')).toBe('verified');
    expect(page.root.textContent).not.toContain('Expires');
  });

  test('a page opened in time is left as it is when its time passes: the clock is read once, at open', async () => {
    const real = Date.now;
    let reads = 0;
    Date.now = () => {
      reads++;
      return before.nowMs;
    };
    try {
      const page = (open = await mount({ source: { kind: 'url', url: before.url } }));
      await tick();
      expect(page.root.getAttribute('data-reader-state')).toBe('verified');
      const atOpen = reads;
      expect(atOpen).toBeGreaterThan(0);
      Date.now = () => {
        reads++;
        return after.nowMs;
      };
      await tick(300);
      expect(page.root.getAttribute('data-reader-state')).toBe('verified');
      expect(page.root.querySelector('.mr-actions')).not.toBeNull();
    } finally {
      Date.now = real;
    }
  });
});
