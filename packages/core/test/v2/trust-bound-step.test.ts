// Saves finding N1 of the second fix review (2026-11-23): a publication whose revisions passed the unproven bound
// syncs like any other, because a head with no proof is taken within a step of a head an active key signed (29.7).
// SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per software credential stands in for a
// passkey's PRF (./session.ts); nothing here is a passkey ceremony or device evidence.
//
// Format 8 (DESIGN 32.19, 32.20): a value a party with no key edited fails its tag and is refused whole. The planted
// number of N1 is content only a writer of bad bytes makes, so it is put in by a party that HOLDS the passkey's key
// (32.19 part 6): `headRevision(..., 'holder')`. What follows it is honest sync, and a head that used to arrive with
// no proof now arrives vouched (32.4).
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { deriveValueKey, REVISION_MAX, sealValue, valueMacInput } from '@manifest/protocol/v2';
import { encodeCbor, type CborValue } from '../../../protocol/src/v2/cbor';
import { deflateRaw } from '../../../protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../../protocol/src/v2/dictionary';
import { takeable, UNPROVEN_REVISION_MAX, UNPROVEN_STEP } from '../../src/v2/revision';
import { softwarePrfOutput } from './session';
import { commitWith, deleteEntry, identityBlob, publishNext2, read, secondBrowser, v2World, identityValue } from './support';
import { backup, over } from '../custody-world';
import { mergeFile } from '../backup-support';
import { bodyOf, bytesOfBody, copyOf, itemOf, list, merge, rowOf, signTap, started, type Browser } from './trust-support';

/** `body` sealed under the synthetic key of the passkey `credentialId`: what a party holding that passkey's key writes (32.19 part 6). */
async function sealBody(body: CborValue, credentialId: string) {
  const key = await deriveValueKey(await softwarePrfOutput(credentialId));
  const previous = new Uint8Array(32);
  const stream = deflateRaw(encodeCbor(body), DICTIONARY_1);
  return encodeBase64Url(sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream));
}

/**
 * The honest value `bytes` on `credentialId` with row `index`'s head revision set to `revision`, its proof slot emptied
 * and its `vouchers` dropped, so the head is unsigned input (32.4). `by`: 'holder' seals the body under the passkey's
 * key; 'provider' keeps the honest envelope, so the tag fails.
 */
async function headRevision(bytes: string, credentialId: string, index: number, revision: number, by: 'holder' | 'provider') {
  const body = await bodyOf(bytes, credentialId);
  const row = body[1]![index] as CborValue[];
  (row[0] as CborValue[])[0] = revision;
  row[3] = null;
  row[6] = null;
  return by === 'holder' ? sealBody(body, credentialId) : bytesOfBody(body, bytes);
}

const save = async (b: Browser, key: Parameters<typeof commitWith>[1]) => {
  const prepared = await b.data2('value.prepareSave', { projectId: b.projectId });
  if (prepared.ceremony) await commitWith(b, key, prepared.ceremony);
  return prepared.ceremony !== null && prepared.ceremony !== undefined;
};

/**
 * A holds Zine with `entries`, saved; B read it. Then B takes A's value with the head revision set
 * to `revision` and no proof, signs over it and saves, and A reads that. At UNPROVEN_REVISION_MAX
 * this is the planted number of N1: from here every head of Zine is above the unproven bound.
 */
async function pushedTo(revision: number, entries: string[] = ['A1']) {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', entries[0]!);
  const published = [];
  for (const text of entries.slice(1)) published.push(await publishNext2(a, a.authenticator, zine.publicationId, text));
  await save(a, a.authenticator);
  const honest = identityBlob(a)!;
  const b = await secondBrowser(a);
  await merge(b, honest);
  const planted = await merge(b, await headRevision(honest, a.session.credentialId, rowOf(await identityValue(a), zine.publicationId), revision, 'holder'));
  expect(planted.ok && planted.data.outcome).toBe('merged');
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ revision, standing: 'unsigned' });
  await commitWith(b, a.authenticator, (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })).ceremony!);
  await save(b, a.authenticator);
  await merge(a, identityBlob(a));
  return { a, b, zine, published };
}

const sizeOf = async (b: Browser, publicationId: string) => (await itemOf(b, publicationId))?.log?.size ?? null;

// 1000 is the control: the same steps below the bound. Both must end the same.
for (const revision of [UNPROVEN_REVISION_MAX, 1000]) {
  test(`N1 at ${revision}: a writer that only publishes is followed at once, and the other browser's write keeps every entry`, async () => {
    const { a, b, zine } = await pushedTo(revision);
    const b2 = await publishNext2(b, a.authenticator, zine.publicationId, 'B2');
    const first = await merge(a, identityBlob(a));
    expect({ outcome: first.ok && first.data.outcome, size: await sizeOf(a, zine.publicationId), copy: await copyOf(a) }).toEqual({ outcome: 'merged', size: 2, copy: 'current' });
    await publishNext2(b, a.authenticator, zine.publicationId, 'B3');
    const second = await merge(a, identityBlob(a));
    expect({ outcome: second.ok && second.data.outcome, size: await sizeOf(a, zine.publicationId), copy: await copyOf(a) }).toEqual({ outcome: 'merged', size: 3, copy: 'current' });
    // A writes: a publish to another publication writes the whole value.
    await started(a, a.authenticator, 'Other', 'O1');
    const fresh = await secondBrowser(a);
    await merge(fresh, identityBlob(a));
    expect(await sizeOf(fresh, zine.publicationId)).toBe(3);
    expect((await read(b2.published.url!)).status).toBe('verified');
    // B reads A's write and has nothing to put back.
    await merge(b, identityBlob(a));
    expect([await sizeOf(b, zine.publicationId), await copyOf(b)]).toEqual([3, 'current']);
  });

  test(`N1 at ${revision}: a deletion the writer's publish signed stays deleted on the passkey after the other browser writes`, async () => {
    const { a, b, zine, published } = await pushedTo(revision, ['A1', 'Secret A2']);
    await deleteEntry(b, a.authenticator, zine.publicationId, published[0]!.published.editionId);
    await publishNext2(b, a.authenticator, zine.publicationId, 'B3');
    const merged = await merge(a, identityBlob(a));
    const log = (await itemOf(a, zine.publicationId))!.log!;
    // The head has no proof here, and it arrives vouched (DESIGN 32.4): signed state, so the deletion it names is applied
    // here when the value arrives, and nothing is shown. (Before format 8 it arrived unsigned and nothing was marked deleted.)
    expect({ outcome: merged.ok && merged.data.outcome, size: log.size, copy: await copyOf(a) }).toEqual({ outcome: 'merged', size: 3, copy: 'current' });
    expect({ standing: log.standing, deleted: log.deleted, unsigned: log.unsigned }).toEqual({ standing: 'vouched', deleted: [2], unsigned: null });
    await started(a, a.authenticator, 'Other', 'O1');
    const written = (await identityValue(a)).publications.find((p) => p.publication.publication.publicationId === zine.publicationId)!;
    expect({ size: written.publication.size, deleted: written.deleted.length }).toEqual({ size: 3, deleted: 1 });
    const fresh = await secondBrowser(a);
    await merge(fresh, identityBlob(a));
    expect(await sizeOf(fresh, zine.publicationId)).toBe(3);
  });
}

test('N1: above the bound, a head with no proof more than the step above every signed head is still refused, and publishing goes on (planted by a key holder, 32.19 part 6)', async () => {
  const { a, b, zine } = await pushedTo(UNPROVEN_REVISION_MAX);
  const signed = (await itemOf(a, zine.publicationId))!.log!.revision;
  expect(signed).toBe(UNPROVEN_REVISION_MAX + 1);
  const value = identityBlob(a)!;
  const row = rowOf(await identityValue(a), zine.publicationId);
  const planted = (revision: number) => headRevision(value, a.session.credentialId, row, revision, 'holder');
  for (const revision of [signed + UNPROVEN_STEP + 1, REVISION_MAX - 1]) {
    const refused = await merge(a, await planted(revision));
    expect({ outcome: refused.ok && refused.data.outcome, revision: (await itemOf(a, zine.publicationId))!.log!.revision }).toEqual({ outcome: 'nothing-new', revision: signed });
  }
  // The largest step taken: one planted number costs the step and no more, and a signature goes over it.
  await merge(a, await planted(signed + UNPROVEN_STEP));
  expect((await itemOf(a, zine.publicationId))!.log).toMatchObject({ revision: signed + UNPROVEN_STEP, signed: false, standing: 'unsigned' });
  // A second planted number finds no signed head within the step.
  await merge(a, await planted(signed + 2 * UNPROVEN_STEP));
  expect((await itemOf(a, zine.publicationId))!.log!.revision).toBe(signed + UNPROVEN_STEP);
  expect((await read((await publishNext2(a, a.authenticator, zine.publicationId, 'A2')).published.url!)).status).toBe('verified');
  await save(a, a.authenticator);
  await merge(b, identityBlob(a));
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ size: 2, signed: true, revision: signed + UNPROVEN_STEP + 1 });
});

test('N1: above the bound, a head revision planted by a party with no key is refused whole, at any distance from the signed head', async () => {
  // Rule 2 of the switch: the provider holds no key, so its edit fails the tag (32.19) and nothing of the value is taken.
  const { a, zine } = await pushedTo(UNPROVEN_REVISION_MAX);
  const signed = (await itemOf(a, zine.publicationId))!.log!.revision;
  const value = identityBlob(a)!;
  const row = rowOf(await identityValue(a), zine.publicationId);
  for (const revision of [signed + UNPROVEN_STEP + 1, REVISION_MAX - 1, signed + UNPROVEN_STEP]) {
    const refused = await merge(a, await headRevision(value, a.session.credentialId, row, revision, 'provider'));
    expect(refused.ok && refused.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
    expect((await itemOf(a, zine.publicationId))!.log!.revision).toBe(signed);
    expect(await copyOf(a)).toBe('ahead');
  }
});

test('N1: a publication this browser does not hold arrives above the bound, vouched (DESIGN 32.4), and is taken', async () => {
  const { a, b, zine } = await pushedTo(UNPROVEN_REVISION_MAX);
  await publishNext2(b, a.authenticator, zine.publicationId, 'B2');
  const fresh = await secondBrowser(a);
  const merged = await merge(fresh, identityBlob(a));
  expect({ needs: merged.ok && merged.data.needs.length, size: await sizeOf(fresh, zine.publicationId), copy: await copyOf(fresh), titles: (await list(fresh)).map((i) => i.title) }).toEqual({ needs: 0, size: 2, copy: 'current', titles: ['Zine'] });
});

/** Both browsers publish without reading each other, then read and write in turn until nothing moves. */
async function forked(revision: number) {
  const { a, b, zine } = await pushedTo(revision);
  await publishNext2(b, a.authenticator, zine.publicationId, 'B2');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  // Which side loses follows the head hashes, so only the count is compared.
  let forks = 0;
  for (const side of [b, a, b, a]) {
    const merged = await merge(side, identityBlob(a));
    forks += merged.ok ? merged.data.forks.filter((f) => f.kept === 'other-browser').length : 99;
    await signTap(side, a.authenticator, zine.publicationId);
    await save(side, a.authenticator);
  }
  const state = async (side: Browser) => ({ size: await sizeOf(side, zine.publicationId), copy: await copyOf(side) });
  return { forks, a: await state(a), b: await state(b) };
}

test('N1: two browsers that both publish above the bound settle one fork as they do below it, and both end with every entry', async () => {
  const above = await forked(UNPROVEN_REVISION_MAX);
  expect(above).toEqual(await forked(1000));
  expect(above.forks).toBe(1);
  expect([above.a, above.b]).toEqual([{ size: 3, copy: 'current' }, { size: 3, copy: 'current' }]);
});

test("N1 through a backup: a file whose head above the bound has no proof is restored when the file's signed head is within the step", async () => {
  const { a, b, zine } = await pushedTo(UNPROVEN_REVISION_MAX);
  await publishNext2(b, a.authenticator, zine.publicationId, 'B2');
  await merge(a, identityBlob(a));
  expect((await itemOf(a, zine.publicationId))!.log).toMatchObject({ size: 2, signed: false });
  // A third browser holds the publication one entry behind and restores A's file.
  const c = await secondBrowser(a);
  const file = (await backup(a, a.projectId)).bytes;
  const restored = await mergeFile(over(c.store, { ...a.deps, format: 2 } as never) as never, file, c.projectId);
  expect({ applied: restored.apply?.ok, size: await sizeOf(c, zine.publicationId) }).toEqual({ applied: true, size: 2 });
});

test('N1, the rule: the low half is taken alone; above it a head and its record must each be within the step of one signed pair', () => {
  const at = (head: number, publication: number) => ({ head: { revision: head }, publication: { revision: publication } });
  const top = UNPROVEN_REVISION_MAX;
  expect(takeable({ revision: top }, { revision: top }, false, [])).toBe(true);
  expect(takeable({ revision: top + 1 }, { revision: 1 }, false, [])).toBe(false);
  expect(takeable({ revision: top + 1 }, { revision: 1 }, false, [null, at(top, 1)])).toBe(true);
  expect(takeable({ revision: top + 1 + UNPROVEN_STEP }, { revision: 1 }, false, [at(top + 1, 1)])).toBe(true);
  expect(takeable({ revision: top + 2 + UNPROVEN_STEP }, { revision: 1 }, false, [at(top + 1, 1)])).toBe(false);
  // The record's revision is bounded the same way, against the same signed pair.
  expect(takeable({ revision: 5 }, { revision: top + 1 }, false, [at(4, top)])).toBe(true);
  expect(takeable({ revision: 5 }, { revision: top + 2 + UNPROVEN_STEP }, false, [at(4, top + 1)])).toBe(false);
  expect(takeable({ revision: top + 5 }, { revision: top + 5 }, false, [at(top + 4, 1), at(1, top + 4)])).toBe(false);
  expect(takeable({ revision: REVISION_MAX }, { revision: REVISION_MAX }, true, [])).toBe(true);
});
