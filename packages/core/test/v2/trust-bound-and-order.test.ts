// Saves fix review findings F3 and F4 (2026-11-23): revisions near the bound, and a proven head against an unproven one.
// SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per software credential stands in for a
// passkey's PRF (./session.ts); nothing here is a passkey ceremony or device evidence.
//
// Format 8 (DESIGN 32.19, 32.20): a value a party with no key edited (the provider) fails its tag and is refused whole.
// The heads these tests plant (a revision at a bound, a record no author signed, a proven head no honest Studio makes)
// are content only a writer of bad bytes makes, so each rule is reached through a party that HOLDS the passkey's key
// (32.19 part 6, `by: 'holder'`), with `vouchers` null so the head is unsigned input (32.4). Each planted shape also has
// its provider twin, refused whole.
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { deriveValueKey, recordHash2, REVISION_MAX, sealValue, valueHead, valueMacInput, type Value } from '@manifest/protocol/v2';
import { encodeCbor, type CborValue } from '../../../protocol/src/v2/cbor';
import { deflateRaw } from '../../../protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../../protocol/src/v2/dictionary';
import { UNPROVEN_REVISION_MAX } from '../../src/v2/revision';
import { softwarePrfOutput } from './session';
import { commitmentOf, commitWith, identityBlob, identityValue, publishNext2, read, secondBrowser, v2World, type World2 } from './support';
import { backup, over } from '../custody-world';
import { mergeFile } from '../backup-support';
import { activeKeys, bodyOf, bytesOfBody, copyOf, itemOf, linkStatus, list, merge, planted, provided, publishOrRefuse, sealedBy, started, type Browser } from './trust-support';

/** Who wrote a planted value: a party that holds the passkey's key (32.19 part 6), or the provider, which holds none. */
type By = 'holder' | 'provider';

/** `value` as `by` writes it over the honest value of `w`'s passkey. */
const written = async (w: World2, by: By, value: Value) => (by === 'holder' ? sealedBy(w.session.credentialId, value) : provided(identityBlob(w)!, value));

/** `body` sealed under the synthetic key of the passkey `credentialId`: a key holder's write of a body no encoder would pack. */
async function sealBody(body: CborValue, credentialId: string) {
  const key = await deriveValueKey(await softwarePrfOutput(credentialId));
  const previous = new Uint8Array(32);
  const stream = deflateRaw(encodeCbor(body), DICTIONARY_1);
  return encodeBase64Url(sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream));
}

/** The honest value of `w` with its first row's head revision set, its proof slot emptied and its `vouchers` dropped, as `by` writes it. */
async function headRevisionBy(w: World2, by: By, revision: number) {
  const honest = identityBlob(w)!;
  const body = await bodyOf(honest, w.session.credentialId);
  const row = body[1]![0] as CborValue[];
  (row[0] as CborValue[])[0] = revision;
  row[3] = null;
  row[6] = null;
  return by === 'holder' ? sealBody(body, w.session.credentialId) : bytesOfBody(body, honest);
}

/** What a refusal of a whole value leaves: nothing taken, and the copy `ahead` (DESIGN 32.19, MP2-202). */
async function refusedWhole(b: Browser, merged: Awaited<ReturnType<typeof merge>>) {
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  expect(await copyOf(b)).toBe('ahead');
}

/** A holds Zine with one entry, saved; B read it. `hostile(by)` is A's value with the head revision set and its proof removed. */
async function headAt(revision: number) {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  return { a, b, zine, held: (await itemOf(b, zine.publicationId))!.log!.revision, hostile: (by: By) => headRevisionBy(a, by, revision) };
}

for (const revision of [REVISION_MAX - 1, UNPROVEN_REVISION_MAX + 1]) {
  test(`F3: a head with no proof at revision ${revision} is not taken, and the publication goes on publishing in every browser (planted by a key holder)`, async () => {
    const { a, b, zine, held, hostile } = await headAt(revision);
    const merged = await merge(b, await hostile('holder'));
    // The value itself was taken: only the head above the bound was not.
    expect(merged.ok && merged.data.outcome).toBe('nothing-new');
    expect((await itemOf(b, zine.publicationId))!.log!.revision).toBe(held);
    for (const text of ['B2', 'B3', 'B4']) expect((await read((await publishNext2(b, a.authenticator, zine.publicationId, text)).published.url!)).status).toBe('verified');
    await commitWith(b, a.authenticator, (await b.data2('value.prepareSave', { projectId: b.projectId })).ceremony!);
    await merge(a, identityBlob(a));
    expect((await read((await publishNext2(a, a.authenticator, zine.publicationId, 'A5')).published.url!)).status).toBe('verified');
  });

  test(`F3: a head revision ${revision} planted by a party with no key is refused whole`, async () => {
    // Rule 2 of the switch: the provider's edit fails the tag, so nothing of the value is taken.
    const { b, zine, held, hostile } = await headAt(revision);
    await refusedWhole(b, await merge(b, await hostile('provider')));
    expect((await itemOf(b, zine.publicationId))!.log!.revision).toBe(held);
  });
}

test('F3: a head with no proof at the largest revision taken is taken and can be signed (planted by a key holder)', async () => {
  const { a, b, zine, hostile } = await headAt(UNPROVEN_REVISION_MAX);
  await merge(b, await hostile('holder'));
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ revision: UNPROVEN_REVISION_MAX, standing: 'unsigned' });
  // The head covers nothing unsigned but its revision, so a sign needs nothing accepted.
  await commitWith(b, a.authenticator, (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })).ceremony!);
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ revision: UNPROVEN_REVISION_MAX + 1, signed: true });
});

test('F3: a head at the largest revision taken, planted by a party with no key, is refused whole', async () => {
  const { b, zine, held, hostile } = await headAt(UNPROVEN_REVISION_MAX);
  await refusedWhole(b, await merge(b, await hostile('provider')));
  expect((await itemOf(b, zine.publicationId))!.log!.revision).toBe(held);
});

test('F3: a publication this browser does not hold, offered with no proof above the bound, is not taken and the copy is not written over (planted by a key holder)', async () => {
  const { a, hostile } = await headAt(REVISION_MAX - 1);
  const fresh = await secondBrowser(a);
  const merged = await merge(fresh, await hostile('holder'));
  expect(merged.ok && { titles: (await list(fresh)).map((i) => i.title), needs: merged.data.needs.length, passkey: merged.data.passkey }).toEqual({ titles: [], needs: 1, passkey: 'ahead' });
});

test('F3: the same offer by a party with no key is refused whole, and the copy is not written over', async () => {
  const { a, hostile } = await headAt(REVISION_MAX - 1);
  const fresh = await secondBrowser(a);
  const merged = await merge(fresh, await hostile('provider'));
  await refusedWhole(fresh, merged);
  expect(await list(fresh)).toEqual([]);
});

/**
 * B holds Zine proven. A value with no proof carries the same tree, one head revision up, under a
 * planted publication record titled "Planted" at `revision`, written by `by`. Then A renames, signs and
 * saves, so A's value carries a proven head over the same tree.
 */
async function plantedRecord(revision: number, by: By = 'holder') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const honest = await identityValue(a);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  const p = honest.publications[0]!;
  const { editions: _, ...pointer } = p.publication;
  const record = { ...p.publication.publication, revision, previous: await recordHash2(p.publication.publication), title: 'Planted' };
  const plantedMerge = await merge(b, await written(a, by, { ...honest, publications: [{ ...p, revision: p.revision + 1, proof: null, base: null, vouchers: null, publication: { ...pointer, publication: record } }], content: [] }));
  const afterPlanted = (await list(b))[0]!.title;
  const item = (await list(a))[0]!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Renamed', description: '', branding: item.publication!.branding });
  await commitWith(a, a.authenticator, (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId: zine.publicationId })).ceremony!);
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  await merge(b, identityBlob(a));
  return { a, b, zine, afterPlanted, plantedMerge };
}

test('F3: a publication record with no proof at the largest revision is not taken (planted by a key holder)', async () => {
  const { b, afterPlanted, plantedMerge } = await plantedRecord(REVISION_MAX);
  expect(plantedMerge.ok && plantedMerge.data.outcome).not.toBe('refused');
  expect([afterPlanted, (await list(b))[0]!.title]).toEqual(['Zine', 'Renamed']);
});

test('F4: a proven rename replaces a planted record of a higher revision, and a link then names the proven title (planted by a key holder)', async () => {
  const { a, b, zine, afterPlanted } = await plantedRecord(7);
  const link = await linkStatus(b, zine.publicationId, zine.editionId);
  const item = (await list(b))[0]!;
  expect({ afterPlanted, title: item.title, signed: item.log!.signed, link: link.status === 'verified' ? link.verified.publication.title : link.status }).toEqual({ afterPlanted: 'Planted', title: 'Renamed', signed: true, link: 'Renamed' });
  // The proven head arriving again changes nothing, and B's own rename follows it.
  expect(await merge(b, identityBlob(a)).then((r) => r.ok && r.data.outcome)).toBe('nothing-new');
});

test('F3, F4: a planted publication record from a party with no key is refused whole, at any revision', async () => {
  // Rule 2 of the switch. The proven rename that follows is still taken.
  for (const revision of [REVISION_MAX, 7]) {
    const { b, afterPlanted, plantedMerge } = await plantedRecord(revision, 'provider');
    expect(plantedMerge.ok && plantedMerge.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
    expect(afterPlanted).toBe('Zine');
    expect((await list(b))[0]!).toMatchObject({ title: 'Renamed', log: { signed: true } });
  }
});

test('F4: an unproven head that is later than the proven head held is still followed, and its proven base stays (written by a key holder)', async () => {
  const { a, b, zine } = await plantedRecord(7);
  const honest = await identityValue(a);
  const p = honest.publications[0]!;
  const record = { ...p.publication.publication, revision: p.publication.publication.revision + 1, previous: await recordHash2(p.publication.publication), title: 'Later' };
  await merge(b, await written(a, 'holder', { ...honest, publications: [{ ...p, revision: p.revision + 1, proof: null, base: null, vouchers: null, publication: { ...p.publication, publication: record } }] }));
  const item = (await itemOf(b, zine.publicationId))!;
  expect({ title: item.title, signed: item.log!.signed, provenSize: item.log!.provenSize, standing: item.log!.standing }).toEqual({ title: 'Later', signed: false, provenSize: 1, standing: 'unsigned' });
});

test("F4 through a backup: the author's file with the proven rename replaces a planted record of a higher revision (planted by a key holder)", async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const honest = await identityValue(a);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  const p = honest.publications[0]!;
  const { editions: _, ...pointer } = p.publication;
  const record = { ...p.publication.publication, revision: 7, previous: await recordHash2(p.publication.publication), title: 'Planted' };
  await merge(b, await written(a, 'holder', { ...honest, publications: [{ ...p, revision: p.revision + 1, proof: null, base: null, vouchers: null, publication: { ...pointer, publication: record } }], content: [] }));
  expect((await list(b))[0]!.title).toBe('Planted');
  const item = (await list(a))[0]!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Renamed', description: '', branding: item.publication!.branding });
  await commitWith(a, a.authenticator, (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId: zine.publicationId })).ceremony!);
  const restored = await mergeFile(over(b.store, { ...a.deps, format: 2 } as never) as never, (await backup(a, a.projectId)).bytes, b.projectId);
  const after = (await list(b))[0]!;
  expect({ applied: restored.apply?.ok, title: after.title, signed: after.log!.signed }).toEqual({ applied: true, title: 'Renamed', signed: true });
});

/** A holds Zine with Z1, saved; B read it. Then B reads a value with one more entry planted, at head revision 1000, written by `by`. */
async function plantedEntry(by: By = 'holder') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  const hostile = await planted(await identityValue(a), zine.publicationId, 'Planted');
  const plantedMerge = await merge(b, await written(a, by, { ...hostile.value, publications: hostile.value.publications.map((q) => ({ ...q, revision: 1000, base: null, vouchers: null })) }));
  return { a, b, zine, plantedMerge };
}

test('F4 in a fork: a proven head that forks from a planted entry wins whatever the planted revision, and the planted entry stays unsigned on top (planted by a key holder)', async () => {
  const { a, b, zine } = await plantedEntry();
  const before = (await itemOf(b, zine.publicationId))!.log!;
  const z2 = await publishNext2(a, a.authenticator, zine.publicationId, 'Z2');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const merged = await merge(b, identityBlob(a));
  const log = (await itemOf(b, zine.publicationId))!.log!;
  expect({ before: [before.size, before.provenSize, before.revision], kept: merged.ok && merged.data.forks.map((f) => f.kept), size: log.size, provenSize: log.provenSize, signed: log.signed }).toEqual({ before: [2, 1, 1000], kept: ['other-browser'], size: 3, provenSize: 2, signed: false });
  expect((await linkStatus(b, zine.publicationId, z2.published.editionId)).status).toBe('verified');
  // The same proven value again starts no second republish.
  expect(await merge(b, identityBlob(a)).then((r) => r.ok && r.data.forks.length)).toBe(0);
});

test('F4 in a fork: a planted entry from a party with no key is refused whole, and no fork follows', async () => {
  const { a, b, zine, plantedMerge } = await plantedEntry('provider');
  await refusedWhole(b, plantedMerge);
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ size: 1, revision: 1 });
  await publishNext2(a, a.authenticator, zine.publicationId, 'Z2');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const merged = await merge(b, identityBlob(a));
  expect(merged.ok && merged.data.forks).toEqual([]);
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ size: 2, signed: true });
});

/** The value of `a` holding Z1 to Z3, read by B that holds Z1 proven, with Zine's head stripped of its proof, base and `vouchers` by `by`. */
async function shorterTree(by: By) {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  await publishNext2(a, a.authenticator, zine.publicationId, 'Z2');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const two = identityBlob(a)!;
  await publishNext2(a, a.authenticator, zine.publicationId, 'Z3');
  const three = await identityValue(a);
  const stripped = await merge(b, await written(a, by, { ...three, publications: three.publications.map((q) => ({ ...q, proof: null, base: null, vouchers: null })) }));
  return { b, zine, two, stripped };
}

test('F4: a proven head of a shorter tree the unproven head held extends is kept as the proven head (the unproven head written by a key holder)', async () => {
  const { b, zine, two } = await shorterTree('holder');
  const unproven = (await itemOf(b, zine.publicationId))!.log!;
  expect(unproven.standing).toBe('unsigned');
  await merge(b, two);
  const log = (await itemOf(b, zine.publicationId))!.log!;
  expect({ unproven: [unproven.size, unproven.provenSize], size: log.size, provenSize: log.provenSize }).toEqual({ unproven: [3, 1], size: 3, provenSize: 2 });
});

test('F4: the same head stripped by a party with no key is refused whole', async () => {
  const { b, zine, stripped } = await shorterTree('provider');
  await refusedWhole(b, stripped);
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ size: 1, provenSize: 1 });
});

// What the bound costs after a head at it is signed, and the step that keeps the publication in sync, are in trust-bound-step.test.ts (N1).

/** A's value with Zine's head changed by `change` and signed by A's own key: a proven head no honest Studio makes, written by `by`. */
async function signedAt(change: (p: Value['publications'][number]) => Promise<Value['publications'][number]> | Value['publications'][number], by: By = 'holder') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const honest = await identityValue(a);
  const changed = await change({ ...honest.publications[0]!, proof: null, base: null, vouchers: null });
  const nonce = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const proof = await a.authenticator.prove({ purpose: 'publication-head', commitmentHash: await commitmentOf(a, await valueHead(changed)), keyId: (await activeKeys(a))[0]!, nonce } as never);
  const b = await secondBrowser(a);
  const merged = await merge(b, await written(a, by, { ...honest, publications: [{ ...changed, proof: proof as never }] }));
  return { a, b, zine, merged };
}

test('F3: over a proven head at the largest revision, a publish and a sign are refused before any ceremony exists (written by a key holder)', async () => {
  const { a, b, zine, merged } = await signedAt((p) => ({ ...p, revision: REVISION_MAX }));
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ revision: REVISION_MAX, signed: true });
  expect(merged.ok && merged.data.passkey).toBe('current');
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision, title: 'B2', markdown: '# B2' });
  const publish = await b.call2('edition.prepare', { projectId: b.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
  expect(!publish.ok && publish.error.diagnosticCode).toBe('head-revision-exhausted');
  const item = (await itemOf(b, zine.publicationId))!;
  await b.data2('publication.update', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Renamed', description: '', branding: item.publication!.branding });
  const sign = await b.call2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId });
  expect(!sign.ok && sign.error.diagnosticCode).toBe('head-revision-exhausted');
  expect(await publishOrRefuse(b, a.authenticator, zine.publicationId, 'B3')).toBeNull();
});

test('F3: over a proven publication record at the largest revision, a rename is refused before any ceremony exists, and a publish still signs (written by a key holder)', async () => {
  const { a, b, zine } = await signedAt(async (p) => {
    const record = { ...p.publication.publication, revision: REVISION_MAX, previous: await recordHash2(p.publication.publication) };
    return { ...p, revision: p.revision + 1, publication: { ...p.publication, publication: record } };
  });
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ signed: true });
  expect((await read((await publishNext2(b, a.authenticator, zine.publicationId, 'B2')).published.url!)).status).toBe('verified');
  const item = (await itemOf(b, zine.publicationId))!;
  await b.data2('publication.update', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Renamed', description: '', branding: item.publication!.branding });
  const sign = await b.call2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId });
  expect(!sign.ok && sign.error.diagnosticCode).toBe('publication-revision-exhausted');
});

test('F3: a proven head at the largest revision, put behind the honest envelope by a party with no key, is refused whole even though its proof verifies', async () => {
  // Rule 2 of the switch: a proof inside the body does not stand in for the tag. Nothing of the value is taken.
  const { b, merged } = await signedAt((p) => ({ ...p, revision: REVISION_MAX }), 'provider');
  await refusedWhole(b, merged);
  expect(await list(b)).toEqual([]);
});

// Review 2, N2: MP2-215 cannot tell an honest rename held without its proof from a planted record, so an older proven
// head of the same tree replaces it (the F4 case above with the roles honest). Recorded in DESIGN 29.13 item 12.

/** A renames Zine and signs, after Z2; B read A before the rename. Returns A's value after the rename and Z2's link. */
async function renamedElsewhere() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  const z2 = await publishNext2(a, a.authenticator, zine.publicationId, 'Z2');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const item = (await list(a))[0]!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Renamed', description: '', branding: item.publication!.branding });
  await commitWith(a, a.authenticator, (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId: zine.publicationId })).ceremony!);
  return { a, b, zine, z2, renamed: await identityValue(a) };
}

test('N2: an honest rename held with no proof and no base is dropped for an older proven link of the same tree, and the next read of the passkey restores it (the rename unsigned, written by a key holder)', async () => {
  // The honest rename no longer arrives unsigned (32.4: vouched, below). The rule of MP2-215 for an unsigned head stands,
  // so the unsigned rename is brought by a key holder: the value's base is left out, as when its run does not reach it.
  const { a, b, zine, z2, renamed } = await renamedElsewhere();
  await merge(b, await written(a, 'holder', { ...renamed, publications: renamed.publications.map((p) => ({ ...p, base: null, vouchers: null })) }));
  const titleOf = async () => (await itemOf(b, zine.publicationId))!.title;
  expect(await titleOf()).toBe('Renamed');
  expect((await itemOf(b, zine.publicationId))!.log!.standing).toBe('unsigned');
  await b.call2('publication.adopt', { projectId: b.projectId, input: { kind: 'url', url: z2.published.url! } } as never);
  expect([await titleOf(), await copyOf(b)]).toEqual(['Zine', 'stale']);
  await merge(b, identityBlob(a));
  expect(await titleOf()).toBe('Renamed');
});

test('N2 under format 8: the honest rename arrives vouched, is ordered as a proven head, and an older proven link of the same tree does not replace it (DESIGN 32.4)', async () => {
  // Rule 1 of the switch: the rename's head reaches B with no proof and arrives vouched, signed state ordered as a proven
  // head is (32.4: MP2-215's "proven" reads "proven or vouched"), so the later record stays.
  const { a, b, zine, z2 } = await renamedElsewhere();
  await merge(b, identityBlob(a));
  const titleOf = async () => (await itemOf(b, zine.publicationId))!.title;
  expect([await titleOf(), (await itemOf(b, zine.publicationId))!.log!.standing]).toEqual(['Renamed', 'vouched']);
  await b.call2('publication.adopt', { projectId: b.projectId, input: { kind: 'url', url: z2.published.url! } } as never);
  expect(await titleOf()).toBe('Renamed');
});

test('N2: the rename with its base left out by a party with no key is refused whole', async () => {
  const { a, b, renamed } = await renamedElsewhere();
  const before = await list(b);
  await refusedWhole(b, await merge(b, await written(a, 'provider', { ...renamed, publications: renamed.publications.map((p) => ({ ...p, base: null })) })));
  expect(await list(b)).toEqual(before);
});
