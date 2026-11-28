// Entry expiry (DESIGN.md MP2-153 and MP2-156): one optional `expiresAt` on an edition, one `now` the
// verifier is given, and the vectors/expiry.json cases the reference model produced.
// SOFTWARE-KEY FIXTURES throughout (see press.ts).
import { describe, expect, test } from 'bun:test';
import { encodeLinkJson, encodeLinkUrl } from '../../src/v2/codec';
import { inspectLink } from '../../src/v2/link';
import { packFrame } from '../../src/v2/frame';
import { parsePublicationRecord2 } from '../../src/v2/schema';
import { parseLink } from '../../src/v2/link';
import { EXPIRY_ALLOWANCE_SECONDS, EXPIRY_CHOICES, PRUNE_AFTER_SECONDS, isExpired } from '../../src/v2/index';
import type { PublicationRecord2 } from '../../src/v2/types';
import type { Link } from '../../src/v2/link';
import { modelV2 } from './model';
import { PROFILE, inspectJson, makePress, standInPolicy } from './press';
import { loadVectors, tracker } from './vectors';

type Case = { rule: string; why: string; now: string; nowMs: number; expect: string; expiresAt?: string; link: Link; url: string };
const { cases, expiresAt: T, allowanceSeconds, pruneAfterSeconds } = loadVectors<{ cases: Case[]; expiresAt: string; allowanceSeconds: number; pruneAfterSeconds: number }>('expiry.json');
const at = (iso: string, seconds = 0) => Date.parse(iso) + seconds * 1000;

const run = (url: string, now: number) => inspectLink({ form: 'url', url }, { profile: PROFILE, contentPolicy: standInPolicy, now });

describe('expiry.json', () => {
  const seen = tracker('expiry.json', cases);
  test('the constants are the vectors’', () => {
    expect(EXPIRY_ALLOWANCE_SECONDS).toBe(allowanceSeconds);
    expect(PRUNE_AFTER_SECONDS).toBe(pruneAfterSeconds);
    expect([...EXPIRY_CHOICES]).toEqual([86_400, 604_800, 2_592_000, 31_536_000]);
  });
  for (const [i, c] of cases.entries()) {
    test(`${c.expect}: ${c.why}`, async () => {
      const result = await run(c.url, c.nowMs);
      if (c.expect === 'verified') {
        expect(result.status).toBe('verified');
        if (result.status !== 'verified') return;
        const { verified } = result;
        expect(verified.size).toBe(9);
        expect(verified.expiresAt).toBe(verified.entry?.edition.expiresAt ?? null);
      } else if (c.expect === 'expired') {
        // Nothing of the entry: no VerifiedLink, so no title and no document.
        expect(result).toEqual({ status: 'expired', cryptographicValid: true, expiresAt: c.expiresAt! });
        expect(JSON.stringify(result)).not.toContain('Issue');
      } else {
        expect(result.status).toBe('rejected');
        if (result.status === 'rejected') expect(result.error.code as string).toBe(c.expect);
      }
      // The pack is the package encoder's, byte for byte.
      expect(await encodeLinkUrl(c.link)).toBe(c.url);
      seen.mark(i);
    });
  }
  seen.expectAll();

  test('the model reaches the same verdict on every case (differential)', async () => {
    const model = await modelV2();
    for (const c of cases) {
      const checked = await model.verifyLink(c.link, 32);
      if (c.expect === 'verified' || c.expect === 'expired') {
        expect(checked.ok).toBe(true);
        expect(model.expiryAt(checked, c.nowMs).status).toBe(c.expect);
      } else expect([c.why, checked.ok ? 'ok' : checked.code]).toEqual([c.why, c.expect]);
    }
  });
});

describe('the time is the caller’s', () => {
  const link = cases.find((c) => c.expect === 'expired')!.link;

  test('now is required: a missing, non-finite or non-number time is refused, never read as "not expired"', async () => {
    const bytes = encodeLinkJson(link);
    for (const now of [undefined, Number.NaN, Number.POSITIVE_INFINITY, '2026-11-22T00:00:00.000Z', null]) {
      await expect(inspectLink({ form: 'json', bytes }, { profile: PROFILE, contentPolicy: standInPolicy, now: now as never })).rejects.toThrow(TypeError);
    }
  });

  test('isExpired is now > expiresAt + 300 s, and a missing expiresAt never expires', () => {
    expect(isExpired(T, at(T, 300))).toBe(false);
    expect(isExpired(T, at(T, 300) + 1)).toBe(true);
    expect(isExpired(T, at(T, -1))).toBe(false);
    expect(isExpired(null, Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(isExpired(undefined, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  test('a link without a content policy is judged the same way: expired carries nothing, never the unchecked reading state', async () => {
    const result = await inspectLink({ form: 'json', bytes: encodeLinkJson(link) }, { profile: PROFILE, now: at(T, 301) });
    expect(result).toEqual({ status: 'expired', cryptographicValid: true, expiresAt: T });
  });

  test('a signed link that breaks the content policy is expired after its expiry, so nothing of the entry is shown (L8)', async () => {
    const press = await makePress();
    const published = await press.editions(2, new Map(), (s) => (s === 2 ? '<script>alert(1)</script>' : '<p>One.</p>'), () => '2026-12-01T00:00:00.000Z');
    const state = await press.state(published);
    const result = await inspectJson(await state.link(2), { now: at('2026-12-01T00:00:00.000Z', 1_000) });
    expect(result.status).toBe('expired');
    expect((await inspectJson(await state.link(2), { now: at('2026-12-01T00:00:00.000Z', -1_000) })).status).toBe('content-rejected');
  });
});

describe('expiry in the publication record and the schema', () => {
  test('expiry is only the writer’s default: a link verifies whatever the publication says', async () => {
    for (const expiry of EXPIRY_CHOICES) {
      const p = await makePress({ expiry });
      const published = await p.editions(2);
      expect((published[0]!.publication as PublicationRecord2).expiry).toBe(expiry);
      expect((await inspectJson(await (await p.state(published)).link(2))).status).toBe('verified');
    }
  });

  test('expiry other than the four durations, or null, or a string, is SCHEMA_INVALID; absent is allowed', async () => {
    const { publication } = await makePress();
    expect(() => parsePublicationRecord2(publication)).not.toThrow();
    for (const bad of [0, 86_399, 3600, null, '86400', 31_536_001, -86_400]) {
      expect(() => parsePublicationRecord2({ ...publication, expiry: bad })).toThrow(expect.objectContaining({ code: 'SCHEMA_INVALID' }));
    }
    for (const good of EXPIRY_CHOICES) expect(() => parsePublicationRecord2({ ...publication, expiry: good })).not.toThrow();
  });

  test('a version 1 edition elsewhere still refuses expiresAt: only the version 2 link takes it', async () => {
    const { parseContentRecord } = await import('../../src/schema');
    const edition = cases[0]!.link.records.find((r) => r.kind === 'edition')!;
    expect(() => parseContentRecord(edition, '')).toThrow(expect.objectContaining({ code: 'SCHEMA_INVALID' }));
    expect(() => parseLink(cases[0]!.link)).not.toThrow();
  });
});

describe('the pack', () => {
  test('expiresAt and expiry have member numbers and their records shapes: neither name travels as text', async () => {
    const link = cases.find((c) => c.expect === 'verified' && c.link.records.some((r) => r.kind === 'edition' && 'expiresAt' in r))!.link;
    const frame = await packFrame(JSON.parse(new TextDecoder().decode(encodeLinkJson(link))));
    expect(new TextDecoder('latin1').decode(frame)).not.toContain('expiresAt');
    const p = await makePress({ expiry: 604_800 });
    const published = await p.editions(1);
    const publication = await packFrame(JSON.parse(JSON.stringify(published[0]!.publication)));
    expect(new TextDecoder('latin1').decode(publication)).not.toContain('expiry');
  });
});
