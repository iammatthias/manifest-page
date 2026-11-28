// What Publish signs is what its review showed (MP-PUB-007, DESIGN 32.18 "Nothing is signed that was
// not on the screen"), and a failed save after a write offers the tap that works (32.8, 32.16).
import { describe, expect, test } from 'bun:test';
import { recoveryFor, reviewedOf } from '../../apps/web/src/studio/publish';

/** A preparation as edition.prepare answers it, reduced to what the review reads. */
const preparation = (edition: Record<string, unknown>, sequence = 2) => ({
  preview: { records: [{ hash: 'e', record: { v: 1, kind: 'edition', publicationId: 'p', sequence, previous: 'h1', title: 'Hills', publicationHash: 'ph', documentHash: 'd1', assetHashes: [], sourceHash: null, ...edition } }] },
  sequence,
  outputFormat: 'url' as const,
}) as unknown as Parameters<typeof reviewedOf>[0];
const lines = { name: null, also: null };

describe('the review a tap may sign', () => {
  test('a preparation made again from the same draft, at another time, shows the same review', () => {
    const before = reviewedOf(preparation({ createdAt: '2026-11-24T10:00:00Z', expiresAt: '2026-12-24T10:00:00Z' }), lines);
    const after = reviewedOf(preparation({ createdAt: '2026-11-24T10:31:00Z', expiresAt: '2026-12-24T10:31:00Z' }), lines);
    expect(after).toBe(before);
  });

  test('another entry, another number, another look, or another line of what the prompt also signs is another review', () => {
    const seen = reviewedOf(preparation({}), lines);
    expect(reviewedOf(preparation({ documentHash: 'd2' }), lines)).not.toBe(seen);
    expect(reviewedOf(preparation({}, 3), lines)).not.toBe(seen);
    expect(reviewedOf(preparation({ publicationHash: 'ph2' }), lines)).not.toBe(seen);
    expect(reviewedOf(preparation({}), { name: null, also: 'Also signs No. 1' })).not.toBe(seen);
  });
});

describe('a save that failed after the prompt', () => {
  const error = { code: 'STORAGE_QUOTA', message: 'full', retryable: true, fieldPath: null, diagnosticCode: null, resolution: null, limitDetails: null } as Parameters<typeof recoveryFor>[0];
  test('with no write asked, the same signature is sent again', () => {
    expect(recoveryFor(error, 'signed-uncommitted', false)).toEqual({ message: 'Signed, but not saved in this browser. Try again to finish without signing again.', retry: 'publish' });
  });
  test('after a write was asked the session has ended: the next tap prepares again, and its read comes first', () => {
    expect(recoveryFor(error, 'signed-uncommitted', true)).toEqual({ message: 'Signed, but not saved in this browser. Try again.', retry: 'prepare' });
  });
  test('a storage refusal before the signed state is reached does not send the signature again after a write either', () => {
    expect(recoveryFor(error, 'committing', false).retry).toBe('publish');
    expect(recoveryFor(error, 'committing', true).retry).toBe('prepare');
  });
});
