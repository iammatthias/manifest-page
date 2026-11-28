// Saves release review finding V6. SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per software
// credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony or device evidence.
//
// Format 8 (DESIGN 32.19, 32.20): a value a party with no key edited fails its tag and is refused whole, so it costs the
// reader nothing per publication. The many unsigned publications are content only a writer of bad bytes makes, so the
// cost of merging them is measured on a value written by a party that HOLDS the passkey's key (32.19 part 6).
import { expect, test } from 'bun:test';
import type { StudioStore } from '@manifest/adapters-browser';
import { compareDigests, publicationIdOf } from '@manifest/protocol';
import { IDBFactory } from 'fake-indexeddb';
import { PROFILE } from '../software-authenticator';
import { identityBlob, OFFER, openV2, over2, v2World, type World2, identityValue } from './support';
import { copyOf, list, merge, provided, sealedBy, started } from './trust-support';

/** `store` with a count of the publication logs its project logs hand out through listLogs. */
function counting(store: StudioStore) {
  let rows = 0;
  const wrap = <T extends object>(target: T, hook: (name: PropertyKey, value: unknown) => unknown): T =>
    new Proxy(target, {
      get(t, name) {
        const value = Reflect.get(t, name, t);
        const hooked = hook(name, value);
        if (hooked !== undefined) return hooked;
        return typeof value === 'function' ? value.bind(t) : value;
      },
    });
  type Listed = { kind: string; value?: unknown[] };
  const log = (l: object) => wrap(l, (name, value) => (name === 'listLogs' ? async (...args: unknown[]) => { const r = (await (value as (...a: unknown[]) => Promise<Listed>).apply(l, args)) as Listed; if (r.kind === 'ok') rows += r.value!.length; return r; } : undefined));
  const project = (p: object) => wrap(p, (name, value) => (name === 'log' ? () => log((value as () => object).call(p)) : undefined));
  const proxy = wrap(store, (name, value) => (name === 'project' ? (id: string) => project((value as (id: string) => object).call(store, id)) : undefined));
  return { store: proxy, rows: () => rows };
}

/** A browser of `w`'s publisher over a counting store. */
async function countingBrowser(w: World2) {
  const raw = await openV2(new IDBFactory(), w.now);
  const founded = await raw.commitFoundedPublisher(w.founded, { project: 'new', label: 'Press' });
  if (founded.kind !== 'ok') throw new Error('the browser could not take the publisher');
  const counted = counting(raw);
  // The host reads the world's passkey (its credential id), so a value on it opens under that passkey's key.
  const b = over2(counted.store, { profile: PROFILE, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, now: w.now, random: w.random, pointerBudget: OFFER }, founded.value.projectId, w.session.credentialId);
  return { b: { ...b, store: counted.store }, rows: counted.rows };
}

/** The author's value with `n` more publications that hold nothing and carry no proof, written by a key holder (`hostile`) and by the provider (`provided`). */
async function fakePublications(n: number) {
  const a = await v2World();
  await started(a, a.authenticator, 'Zine', 'A1');
  const v = await identityValue(a);
  const base = v.publications[0]!.publication.publication;
  const extra = await Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const seed = Buffer.alloc(32);
      seed.writeUInt32BE(i + 77);
      const s = seed.toString('base64url');
      const record = { ...base, seed: s, publicationId: await publicationIdOf(v.publisher.publisherId, s), title: `Fake ${i}`, revision: 1, previous: null };
      return { revision: 1, createdAt: v.publications[0]!.createdAt, proof: null, base: null, deleted: [], vouchers: null, publication: { publication: record, size: 0, last: null, peaks: [] } };
    }),
  );
  const publications = [...v.publications, ...extra].sort((x, y) => compareDigests(x.publication.publication.publicationId, y.publication.publication.publicationId));
  const { b, rows } = await countingBrowser(a);
  return { b, rows, hostile: await sealedBy(a.session.credentialId, { ...v, publications }), provided: await provided(identityBlob(a)!, { ...v, publications }) };
}

const N = 200;

test('V6 setup: the counting store sees the logs a merge lists', async () => {
  const { b, rows, hostile } = await fakePublications(1);
  const merged = await merge(b, hostile);
  expect(merged.ok && { outcome: merged.data.outcome, added: merged.data.added }).toEqual({ outcome: 'merged', added: 2 });
  // The merge reads every log once, before it has stored any, so the listing after it is what shows the counter counts.
  await list(b);
  expect(rows()).toBeGreaterThan(0);
});

test(`V6: a merge of ${N} unsigned publications lists the logs a number of times that grows with the publications, not their square`, async () => {
  const { b, rows, hostile } = await fakePublications(N);
  const merged = await merge(b, hostile);
  // The value is taken, every publication in it: the count below is of a merge that did the work.
  expect(merged.ok && { outcome: merged.data.outcome, added: merged.data.added }).toEqual({ outcome: 'merged', added: N + 1 });
  expect(rows()).toBeLessThanOrEqual(10 * (N + 1));
});

test(`V6: the same ${N} publications behind the honest envelope, from a party with no key, are refused whole, and nothing is listed`, async () => {
  const { b, provided: bytes } = await fakePublications(N);
  const merged = await merge(b, bytes);
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  expect(await list(b)).toEqual([]);
  expect(await copyOf(b)).toBe('ahead');
});
