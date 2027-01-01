// The reader's list state across items pages (DESIGN 34.13): one entry per edition, a sequence two
// different editions claim shows neither (even one already shown), and expiry includes the grace.
import { expect, test } from 'bun:test';
import { Listing, type Entry } from '../../apps/web/src/reader/short-listing';

const entry = (sequence: number, hash: string, more: Partial<Entry> = {}): Entry => ({ slug: `s-${hash}`, href: `/s/${hash}`, hash, sequence, title: `No. ${sequence}`, createdAt: '2026-12-31T00:00:00Z', publication: {} as Entry['publication'], expiresAt: null, ...more });
const shown = (listing: Listing, now?: number) => listing.live(now).map((e) => [e.sequence, e.hash]);

test('two short links for one edition show as one entry', () => {
  const listing = new Listing();
  listing.add(entry(1, 'a', { slug: 'first' }));
  listing.add(entry(1, 'a', { slug: 'second' }));
  expect(shown(listing)).toEqual([[1, 'a']]);
});

test('two editions that claim one sequence both go, including one shown on an earlier page, and a third claim stays out', () => {
  const listing = new Listing();
  listing.add(entry(1, 'a'));
  listing.add(entry(2, 'b'));
  expect(shown(listing)).toEqual([[1, 'a'], [2, 'b']]);
  listing.add(entry(2, 'forged'));
  expect(shown(listing)).toEqual([[1, 'a']]);
  listing.add(entry(2, 'b'));
  expect(shown(listing)).toEqual([[1, 'a']]);
});

test('entries come out by sequence, and leave after their expiry plus the 300-second grace, inclusive', () => {
  const listing = new Listing();
  const expiresAt = '2026-12-31T12:00:00.000Z';
  listing.add(entry(3, 'c'));
  listing.add(entry(1, 'a', { expiresAt }));
  const at = Date.parse(expiresAt) + 300_000;
  expect(shown(listing, at)).toEqual([[1, 'a'], [3, 'c']]);
  expect(shown(listing, at + 1)).toEqual([[3, 'c']]);
});
