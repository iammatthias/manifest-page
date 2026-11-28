// Saves release review finding M5 / V1 (core side). SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF
// output per software credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony or
// device evidence.
//
// Format 8 (DESIGN 32.19, 32.20): a value a party with no key edited fails its tag and is refused whole. A head revision
// of 2^53 - 1 is content only a writer of bad bytes makes, so each hostile value here is written both by a party that
// HOLDS the passkey's key (32.19 part 6, `by: 'holder'`) and by the provider, which holds none.
import { expect, test } from 'bun:test';
import { compareDigests, encodeBase64Url } from '@manifest/protocol';
import { deriveValueKey, ENVELOPE_BYTES, recordHash2, REVISION_MAX, sealValue, valueMacInput, type Value } from '@manifest/protocol/v2';
import { IDBFactory } from 'fake-indexeddb';
import { decodeCbor, encodeCbor, type CborValue } from '../../../protocol/src/v2/cbor';
import { deflateRaw } from '../../../protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../../protocol/src/v2/dictionary';
import { FRAME_TAGS } from '../../../protocol/src/v2/frame';
import { inflateWithDictionary } from '../../../protocol/src/v2/pack';
import { PROFILE } from '../software-authenticator';
import { softwarePrfOutput } from './session';
import { accepting, identityBlob, identityValue, OFFER, openV2, over2, publishNext2, read, secondBrowser, v2World } from './support';
import { bodyOf, bytesOfBody, copyOf, itemOf, merge, publishOrRefuse, rowOf, sealedBy, started } from './trust-support';

const MAX = Number.MAX_SAFE_INTEGER;

/** Who wrote a hostile value: a party that holds the passkey's key (32.19 part 6), or the provider, which holds none. */
type By = 'holder' | 'provider';

/** `body` sealed under the synthetic key of the passkey `credentialId`: a key holder's write of a body no encoder would pack. */
async function sealBody(body: CborValue, credentialId: string) {
  const key = await deriveValueKey(await softwarePrfOutput(credentialId));
  const previous = new Uint8Array(32);
  const stream = deflateRaw(encodeCbor(body), DICTIONARY_1);
  return encodeBase64Url(sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream));
}

/** The body of a value this test planted, read past its envelope without judging the tag: no reader takes it, this test made it. */
const plantedBody = (bytes: string) => decodeCbor(inflateWithDictionary(Buffer.from(bytes, 'base64url').subarray(ENVELOPE_BYTES), 8_388_608), { maxDepth: 10, maxItems: 1 << 24, tags: FRAME_TAGS }) as CborValue[][];

/** The honest value `bytes` on `credentialId` with row `index`'s head revision set to `revision`, its proof slot emptied and its `vouchers` dropped, as `by` writes it. */
async function withHeadRevisionBy(bytes: string, credentialId: string, index: number, revision: number, by: By) {
  const body = await bodyOf(bytes, credentialId);
  const row = body[1]![index] as CborValue[];
  (row[0] as CborValue[])[0] = revision;
  row[3] = null;
  row[6] = null;
  return by === 'holder' ? sealBody(body, credentialId) : bytesOfBody(body, bytes);
}

/** The author's own value with Zine's head revision set to 2^53 - 1 and its proof removed, written by `by`. */
async function wedged(by: By) {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  const honest = identityBlob(a)!;
  const hostile = await withHeadRevisionBy(honest, a.session.credentialId, rowOf(await identityValue(a), zine.publicationId), MAX, by);
  return { a, zine, hostile };
}

for (const by of ['holder', 'provider'] as const) {
  test(`M5 setup: the hostile value names head revision 2^53 - 1 with no proof (written by the ${by})`, async () => {
    const { hostile } = await wedged(by);
    const row = plantedBody(hostile)[1]![0] as unknown[];
    expect([(row[0] as number[])[0], row[3]]).toEqual([MAX, null]);
  });
}

test('M5: after a value names head revision 2^53 - 1, the publication still publishes a verifying entry (written by a key holder: the reader refuses its body)', async () => {
  const { a, zine, hostile } = await wedged('holder');
  // A key holder's tag verifies, and the body is still refused whole: no head revision is above REVISION_MAX (32.19 part 1, step 7).
  const merged = await merge(a, hostile);
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unreadable', added: 0, changed: 0 });
  const published = await publishOrRefuse(a, a.authenticator, zine.publicationId, 'A2');
  expect(published && (await read(published.url!)).status).toBe('verified');
});

test('M5: after a party with no key names head revision 2^53 - 1, the value is refused whole and the publication still publishes a verifying entry', async () => {
  const { a, zine, hostile } = await wedged('provider');
  const merged = await merge(a, hostile);
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  const published = await publishOrRefuse(a, a.authenticator, zine.publicationId, 'A2');
  expect(published && (await read(published.url!)).status).toBe('verified');
});

/**
 * Two publications. Browser B added EXTRA to the one first in id order. The value carries that, and
 * gives the last one a different tree at revision 2^53 - 1, so taking it needs revision 2^53.
 */
async function poisonLast(by: By = 'holder') {
  const a = await v2World();
  const key = a.authenticator;
  const zine = await started(a, key, 'Zine', 'E1');
  const notes = await started(a, key, 'Notes', 'N1');
  await publishNext2(a, key, notes.publicationId, 'N2');
  const [first, last] = [zine, notes].sort((x, y) => compareDigests(x.publicationId, y.publicationId));
  // The heads reach B without their proofs (27.1) and arrive vouched (DESIGN 32.4): signed state, so B is shown nothing
  // before it publishes. (Before format 8 they arrived unsigned, and B accepted them as shown, 29.3 item 4.)
  const b = accepting(await secondBrowser(a));
  await merge(b, identityBlob(a));
  await publishNext2(b, key, first!.publicationId, 'EXTRA');
  expect(b.shown).toEqual([]);
  const good = await identityValue(a);
  const random = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const publications = good.publications.map((p) => (p.publication.publication.publicationId !== last!.publicationId ? p : { ...p, proof: null, base: null, vouchers: null, deleted: [], publication: { publication: p.publication.publication, size: 2, last: random(), peaks: [random()] } }));
  const named = new Set<string>();
  for (const p of publications) for (const r of p.publication.editions?.records ?? []) if (!('hash' in r)) for (const h of [r.documentHash, r.publicationHash, ...r.assetHashes]) named.add(h);
  const content = [];
  for (const c of good.content) if (named.has(await recordHash2(c))) content.push(c);
  const credentialId = a.session.credentialId;
  // The crafted value is sealed so the one reader can open it for the CBOR edit; `by` then writes the edited body: the
  // provider behind an envelope it copied, so the tag fails.
  const crafted = await sealedBy(credentialId, { ...good, publications, content } as Value);
  const held = (await itemOf(a, first!.publicationId))!.log!.size;
  const hostile = await withHeadRevisionBy(crafted, credentialId, rowOf(good, last!.publicationId), MAX, by);
  // Another tree at the largest revision a value names, vouched by the key holder (32.4): signed state, bounded by
  // REVISION_MAX alone. It wins the fork with this browser's head, and republishing on top of it needs revision
  // REVISION_MAX + 1 (the same value at REVISION_MAX - 5 is taken with nothing in `needs`).
  const vouchedAtMax = await sealedBy(credentialId, { ...good, publications: publications.map((p) => (p.publication.publication.publicationId !== last!.publicationId ? p : { ...p, revision: REVISION_MAX, vouchers: [0] })), content } as Value);
  return { a, first: first!.publicationId, last: last!.publicationId, held, carried: good.publications[rowOf(good, first!.publicationId)]!.publication.size, hostile, vouchedAtMax };
}

test('M5 setup: the value carries one more entry of the first publication than this browser holds, and the copy is current', async () => {
  const { a, held, carried } = await poisonLast();
  expect({ carried, copy: await copyOf(a) }).toEqual({ carried: held + 1, copy: 'current' });
});

for (const by of ['holder', 'provider'] as const) {
  test(`M5: a value naming head revision 2^53 - 1 is refused whole, applies nothing, and leaves the copy not current (written by the ${by})`, async () => {
    const { a, first, held, hostile } = await poisonLast(by);
    const response = await merge(a, hostile);
    // Format 8: either writer's value is refused whole, the key holder's for its body, the provider's for its tag.
    expect(response.ok && response.data).toMatchObject({ outcome: 'refused', reason: by === 'holder' ? 'unreadable' : 'unvouched', added: 0, changed: 0 });
    expect((await itemOf(a, first))!.log!.size).toBe(held);
    const after = response.ok ? { ok: true, copy: await copyOf(a) } : { ok: false, firstSize: (await itemOf(a, first))!.log!.size };
    expect(after).toEqual(response.ok ? { ok: true, copy: expect.not.stringMatching(/^current$/) } : { ok: false, firstSize: held });
  });
}

test('M5: a key holder’s vouched head at the largest revision skips its publication alone: the one before it merges, and the copy is not current', async () => {
  // The path to a skipped publication under format 8: the value is taken, and one publication cannot be (29.7).
  const { a, first, last, held, vouchedAtMax } = await poisonLast();
  const response = await merge(a, vouchedAtMax);
  expect(response.ok && { outcome: response.data.outcome, needs: response.data.needs }).toEqual({ outcome: 'merged', needs: [last] });
  expect((await itemOf(a, first))!.log!.size).toBe(held + 1);
  expect(await copyOf(a)).not.toBe('current');
});

/** A browser of `w`'s publisher whose store refuses, by throwing, any commit that names `failing`. */
async function failingBrowser(w: Awaited<ReturnType<typeof v2World>>, failing: () => string | null) {
  const raw = await openV2(new IDBFactory(), w.now);
  const founded = await raw.commitFoundedPublisher(w.founded, { project: 'new', label: 'Press' });
  if (founded.kind !== 'ok') throw new Error('the browser could not take the publisher');
  const hooked = <T extends object>(target: T, hook: (name: PropertyKey, value: unknown) => unknown): T =>
    new Proxy(target, {
      get(t, name) {
        const value = Reflect.get(t, name, t);
        return hook(name, value) ?? (typeof value === 'function' ? value.bind(t) : value);
      },
    });
  type Commit = { publications: Array<{ publicationId: string }> };
  const log = (l: object) => hooked(l, (name, value) => (name === 'commitLog' ? (commit: Commit) => { if (commit.publications.some((p) => p.publicationId === failing())) throw new Error('the disk is full'); return (value as (c: Commit) => unknown).call(l, commit); } : undefined));
  const project = (p: object) => hooked(p, (name, value) => (name === 'log' ? () => log((value as () => object).call(p)) : undefined));
  const store = hooked(raw, (name, value) => (name === 'project' ? (id: string) => project((value as (id: string) => object).call(raw, id)) : undefined));
  // The host reads the world's passkey (its credential id), so the honest value opens under that passkey's key.
  return { ...over2(store, { profile: PROFILE, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, now: w.now, random: w.random, pointerBudget: OFFER }, founded.value.projectId, w.session.credentialId), store };
}

test('M5: a publication whose commit fails midway is listed in needs, the publications on both sides of it merge, and the copy is ahead', async () => {
  const a = await v2World();
  const ids = [];
  for (const title of ['Zine', 'Notes', 'Letters']) ids.push((await started(a, a.authenticator, title, `${title} 1`)).publicationId);
  const [first, middle, last] = ids.sort(compareDigests);
  const b = await failingBrowser(a, () => middle!);
  const response = await merge(b, identityBlob(a));
  expect(response.ok && { needs: response.data.needs, passkey: response.data.passkey }).toEqual({ needs: [middle!], passkey: 'ahead' });
  expect({ first: (await itemOf(b, first!))?.log?.size, middle: await itemOf(b, middle!), last: (await itemOf(b, last!))?.log?.size, copy: await copyOf(b) }).toEqual({ first: 1, middle: undefined, last: 1, copy: 'ahead' });
});
