// Saves release review finding M3. SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per software
// credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony or device evidence.
//
// Format 8 (DESIGN 32.19, 32.20): a value a party with no key edited fails its tag and is refused whole, so the provider
// can no longer plant unsigned input through the value. The show-before-sign rules (29.3) still hold for the unsigned
// input that does arrive, and each is reached here through a path that still brings it:
// - entries this browser republished after a lost fork (`republished`, 32.4: "entries republished after a lost fork");
// - a restored backup file, which carries no vouch (`restoredFrom`, 32.19 part 4);
// - for content only a writer of bad bytes makes (a record no author signed, a value's fixed part alone with no proof),
//   a party that HOLDS the passkey's key (32.19 part 6): `sealedBy`, with `vouchers` null so the head is unsigned.
// Each planted shape also has its provider twin, refused whole.
import { expect, test } from 'bun:test';
import { compareDigests, encodeBase64Url, publicationIdOf } from '@manifest/protocol';
import { recordHash2, type EditionRecord2, type PointerContent, type PublicationRecord2, type Value } from '@manifest/protocol/v2';
import { appendLeaf } from '../../src/v2/state';
import { backup, over } from '../custody-world';
import { mergeFile } from '../backup-support';
import { accepting, commitWith, identityBlob, identityValue, perform, preparedValue, publishNext2, publishPrepared, secondBrowser, v2World, type World2 } from './support';
import type { HeadCeremony } from '../../src';
import { bareMerge, copyOf, itemOf, linkStatus, list, merge, planted, provided, publishOrRefuse, sealedBy, signTap, started, type Browser } from './trust-support';

const verifies = async (b: Parameters<typeof linkStatus>[0], publicationId: string, editionId: string) => (await linkStatus(b, publicationId, editionId)).status === 'verified';

/** What a refusal of a whole value leaves: nothing taken, and the copy `ahead` (DESIGN 32.19, MP2-202). */
async function refusedWhole(b: Browser, merged: Awaited<ReturnType<typeof merge>>) {
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  expect(await copyOf(b)).toBe('ahead');
}

const save = async (b: Browser, key: World2['authenticator']) => commitWith(b, key, (await b.data2('value.prepareSave', { projectId: b.projectId })).ceremony!);

/** `w`'s project restored from `from`'s backup file, as a merge: what `from` held vouched arrives as unsigned input (32.19 part 4). Nothing reads the passkey. */
async function restoredFrom(w: World2, from: Browser, into: Browser) {
  const file = await backup(over(from.store, { ...w.deps, format: 2 }), from.projectId);
  const restored = await mergeFile(over(into.store, { ...w.deps, format: 2 } as never) as never, file.bytes, into.projectId);
  expect(restored.apply?.ok).toBe(true);
}

/**
 * DESIGN 32.4, "entries republished after a lost fork": A holds Zine from Z1; B read Z1 and publishes `titles` on it,
 * writing the passkey. A, which has not read since, publishes `after` (more entries than B, so its head is later) and
 * saves, so its value carries Zine's head with its proof. B reads it: A's proven head wins the fork, and B's entries go on
 * top of it with no signature. B is the browser that holds them unsigned.
 */
async function republished(titles: string[] = ['Planted'], after: string[] = ['Z2', 'Z3']) {
  const a = await v2World();
  const key = a.authenticator;
  const zine = await started(a, key, 'Zine', 'Z1');
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  for (const title of titles) await publishNext2(b, key, zine.publicationId, title);
  const published = [];
  for (const title of after) published.push((await publishNext2(a, key, zine.publicationId, title)).published);
  await save(a, key);
  const forked = await merge(b, identityBlob(a));
  expect(forked.ok && forked.data.forks.map((f) => f.kept)).toEqual(['other-browser']);
  const log = (await itemOf(b, zine.publicationId))!.log!;
  expect({ standing: log.standing, provenSize: log.provenSize, unsigned: log.unsigned?.entries.map((e) => e.title) }).toEqual({ standing: 'unsigned', provenSize: after.length + 1, unsigned: titles });
  return { a, b, key, zine, published, entries: log.unsigned!.entries };
}

/** The author's value with one more entry, appended by someone holding no key: refused whole. */
async function providedEntry() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  const { value } = await planted(await identityValue(a), zine.publicationId, 'Planted');
  return { a, zine, hostile: await provided(identityBlob(a)!, value) };
}

test('M3: an entry appended by a party with no key is refused whole, and nothing of it is listed', async () => {
  // Rule 2 of the switch. What the planted entry tested before is reached below through B's republished entry.
  const { a, zine, hostile } = await providedEntry();
  const before = await list(a);
  await refusedWhole(a, await merge(a, hostile));
  expect(await list(a)).toEqual(before);
  expect((await itemOf(a, zine.publicationId))!.log).toMatchObject({ size: 1, unsigned: null });
});

test('M3 setup: the republished entry is held with no head proof (republished after a lost fork)', async () => {
  const { b, zine, entries } = await republished();
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ signed: false, standing: 'unsigned' });
  expect(await verifies(b, zine.publicationId, zine.editionId)).toBe(true);
  expect(await verifies(b, zine.publicationId, entries[0]!.editionId!)).toBe(false);
});

test('M3: after an entry arrives unsigned, the next ordinary publish makes no verifying link of it (republished after a lost fork)', async () => {
  const { b, key, zine, entries } = await republished();
  expect(await publishOrRefuse(b, key, zine.publicationId, 'B2')).toBeNull();
  expect(await verifies(b, zine.publicationId, entries[0]!.editionId!)).toBe(false);
});

/** A holds Zine; another browser of the same author made "Planted", and a third took it vouched from the passkey. `restore` brings that third browser's file into A. */
async function restoredPublication() {
  const a = await v2World();
  const key = a.authenticator;
  const zine = await started(a, key, 'Zine', 'Z1');
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  const made = await started(b, key, 'Planted', 'Planted entry');
  const c = await secondBrowser(a);
  await merge(c, identityBlob(a));
  expect((await itemOf(c, made.publicationId))!.log!.standing).toBe('vouched');
  const restore = async () => {
    await restoredFrom(a, c, a);
    expect((await itemOf(a, made.publicationId))!.log).toMatchObject({ standing: 'unsigned', unsigned: { whole: true } });
  };
  return { a, key, zine, publicationId: made.publicationId, editionId: made.editionId, restore };
}

/** The author's value with a whole publication added that the author never made, behind the honest envelope by a party with no key. */
async function providedPublication() {
  const a = await v2World();
  await started(a, a.authenticator, 'Zine', 'Z1');
  const honest = await identityValue(a);
  const p = honest.publications[0]!;
  const seed = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const publicationId = await publicationIdOf(p.publication.publication.publisherId, seed);
  const record: PublicationRecord2 = { ...p.publication.publication, seed, publicationId, revision: 1, previous: null, title: 'Planted' };
  const document = { ...(honest.content.find((c) => c.kind === 'document') as object), html: '<p>planted</p>' } as PointerContent;
  const edition: EditionRecord2 = { v: 1, kind: 'edition', publisherId: record.publisherId, publicationId, sequence: 1, previous: null, title: 'Planted entry', createdAt: p.createdAt, publicationHash: await recordHash2(record), documentHash: await recordHash2(document as never), assetHashes: [], sourceHash: null };
  const editionId = await recordHash2(edition);
  const edge = await appendLeaf(0, [], editionId);
  const row = { revision: 1, createdAt: p.createdAt, proof: null, base: null, deleted: [], vouchers: null, publication: { publication: record, size: 1, last: editionId, peaks: edge.edge, editions: { from: 0, previous: null, peaks: [], records: [edition] } } };
  const publications = [...honest.publications, row].sort((x, y) => compareDigests(x.publication.publication.publicationId, y.publication.publication.publicationId));
  return { a, publicationId, hostile: await provided(identityBlob(a)!, { ...honest, publications, content: [...honest.content, document] } as Value) };
}

test('M3: a publication the author never made, added by a party with no key, is refused whole and never listed', async () => {
  const { a, publicationId, hostile } = await providedPublication();
  await refusedWhole(a, await merge(a, hostile));
  expect((await list(a)).map((i) => i.publicationId)).not.toContain(publicationId);
});

test('M3 setup: the publication is not on the shelf before the file is restored (a restored backup file)', async () => {
  const { a, publicationId } = await restoredPublication();
  expect((await list(a)).map((i) => i.publicationId)).not.toContain(publicationId);
});

test('M3: after a publication arrives unsigned, the next ordinary publish and its first share tap make no verifying link of it (a restored backup file)', async () => {
  const { a, key, zine, publicationId, editionId, restore } = await restoredPublication();
  await restore();
  await publishOrRefuse(a, key, zine.publicationId, 'Z2');
  await signTap(a, key, publicationId);
  expect(await verifies(a, publicationId, editionId)).toBe(false);
});

/** A signed head over Z1 and Z2; a value with the same tree under another settings record (new title, expiry one day) and no proof, written by `by`. */
async function plantedSettings(by: 'holder' | 'provider' = 'holder') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const z2 = (await publishNext2(a, a.authenticator, zine.publicationId, 'Z2')).published;
  const honest = await identityValue(a);
  const p = honest.publications[0]!;
  // A record no author signed (its `previous` names nothing): content only a writer of bad bytes makes.
  const record = { ...p.publication.publication, revision: p.publication.publication.revision + 5, previous: encodeBase64Url(new Uint8Array(32).fill(1)), title: 'Renamed by provider', description: 'buy now', expiry: 86_400 } as PublicationRecord2;
  const value = { ...honest, publications: [{ ...p, revision: 1, proof: null, base: null, vouchers: null, publication: { ...p.publication, publication: record } }] };
  const hostile = by === 'holder' ? await sealedBy(a.session.credentialId, value) : await provided(identityBlob(a)!, value);
  return { a, zine, z2, hostile };
}

/** Title and expiry of every link of `editions` whose signature verifies (the reader's clock is real time, so a signed expiry may already have passed). */
const signedSettings = async (b: Parameters<typeof linkStatus>[0], publicationId: string, editions: string[]) => {
  const out: Array<{ title: string | null; expiresAt: string | null }> = [];
  for (const id of editions) {
    const inspection = await linkStatus(b, publicationId, id);
    if (inspection.status === 'verified') out.push({ title: inspection.verified.publication.title, expiresAt: inspection.verified.expiresAt });
    if (inspection.status === 'expired') out.push({ title: null, expiresAt: inspection.expiresAt });
  }
  return out;
};

test('M3 setup: before the value is read, both entries verify under the signed settings', async () => {
  const { a, zine, z2 } = await plantedSettings();
  expect(await signedSettings(a, zine.publicationId, [zine.editionId, z2.editionId])).toEqual([
    { title: 'Zine', expiresAt: null },
    { title: 'Zine', expiresAt: null },
  ]);
});

test('M3: after a value plants settings, no verifying link names them and the next entry does not inherit their expiry (written by a key holder)', async () => {
  const { a, zine, z2, hostile } = await plantedSettings();
  const merged = await merge(a, hostile);
  expect(merged.ok && merged.data.outcome).toBe('merged');
  expect((await itemOf(a, zine.publicationId))!).toMatchObject({ title: 'Renamed by provider', log: { standing: 'unsigned' } });
  const z3 = await publishOrRefuse(a, a.authenticator, zine.publicationId, 'Z3');
  const settings = await signedSettings(a, zine.publicationId, [zine.editionId, z2.editionId, ...(z3 ? [z3.editionId] : [])]);
  expect(settings.filter((s) => s.title !== 'Zine' || s.expiresAt !== null)).toEqual([]);
});

test('M3: settings planted by a party with no key are refused whole, and the next entry is signed under the signed settings', async () => {
  const { a, zine, hostile } = await plantedSettings('provider');
  await refusedWhole(a, await merge(a, hostile));
  expect((await itemOf(a, zine.publicationId))!.title).toBe('Zine');
  const z3 = await publishOrRefuse(a, a.authenticator, zine.publicationId, 'Z3');
  expect(z3 && (await signedSettings(a, zine.publicationId, [z3.editionId]))).toEqual([{ title: 'Zine', expiresAt: null }]);
});

test('M3: an entry inside the proven head is shared under it with no prompt; one after it waits for a signature (29.3 item 5; republished after a lost fork)', async () => {
  const { b, zine, published, entries } = await republished(['Planted'], ['A2', 'A3']);
  const item = (await list(b)).find((i) => i.publicationId === zine.publicationId)!;
  expect({ size: item.log!.size, signed: item.log!.signed, provenSize: item.log!.provenSize }).toEqual({ size: 4, signed: false, provenSize: 3 });
  const shared = await linkStatus(b, zine.publicationId, published[0]!.editionId);
  expect(shared.status === 'verified' && shared.verified.size).toBe(3);
  expect(await b.error2('link.export', { projectId: b.projectId, publicationId: zine.publicationId, editionId: entries[0]!.editionId!, outputFormat: 'url' })).toMatchObject({ diagnosticCode: 'head-unsigned' });
});

test('M3: each prepare that would sign the unsigned entry lists it and its accept instead of a ceremony; accepted, it signs; a stale accept is refused (29.3 item 4; republished after a lost fork)', async () => {
  const { b, key, zine, entries } = await republished();
  const plantedId = entries[0]!.editionId!;
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision, title: 'B2', markdown: '# B2\n\nB2.' });
  const params = { projectId: b.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' as const };
  const refused = await b.data2('edition.prepare', params);
  // The republished entry sits after Z1 to Z3, the proven head B took: sequence 4.
  const listed = { whole: false, entries: [{ sequence: 4, editionId: plantedId, title: 'Planted', createdAt: expect.any(String) }], settings: [], look: [], deleted: [] };
  expect(refused).toMatchObject({ state: 'unsigned', preparationId: null, unsigned: listed });
  const accept = (refused as { accept: string }).accept;
  expect(await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })).toEqual({ ceremony: null, unsigned: listed, accept });
  expect(await b.error2('edition.prepare', { ...params, acceptUnsigned: zine.editionId })).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'unsigned-moved' });
  expect(await b.error2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId, acceptUnsigned: zine.editionId })).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'unsigned-moved' });
  const accepted = await b.data2('edition.prepare', { ...params, acceptUnsigned: accept });
  expect(accepted.state === 'ready' && accepted.ceremony.kind).toBe('publish');
  const published = await publishPrepared(b, key, accepted as { preparationId: string; ceremony: HeadCeremony });
  expect(await verifies(b, zine.publicationId, plantedId)).toBe(true);
  expect(await verifies(b, zine.publicationId, published.editionId)).toBe(true);
});

test('M3: a ceremony prepared over an accepted head is refused once a later merge moves the head, and the next prepare lists again (republished after a lost fork)', async () => {
  const { a, b, key, zine } = await republished();
  const { accept } = (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })) as { accept: string };
  const { ceremony } = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId, acceptUnsigned: accept });
  // A publishes again and saves; B merges that value under the session it holds (no new read, so the session is not what
  // changed): A's proven head wins the fork again, and B's entry is republished on top of it once more.
  await publishNext2(a, key, zine.publicationId, 'Z4');
  await save(a, key);
  const moved = await bareMerge(b, identityBlob(a));
  expect(moved.ok && moved.data.forks.map((f) => f.kept)).toEqual(['other-browser']);
  const stale = await b.error2('ceremony.commit', { projectId: b.projectId, ceremonyId: ceremony!.ceremonyId, proof: await perform(key, ceremony!), written: null });
  expect(stale).toMatchObject({ code: 'STALE_PREPARATION' });
  expect(stale.diagnosticCode).not.toBe('session-changed');
  const again = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId });
  expect('unsigned' in again && again.unsigned.entries.map((e) => e.title)).toEqual(['Planted']);
  expect('accept' in again && again.accept).not.toBe(accept);
});

test('M3, 29.3 item 7, rule 1 of the switch: a rename signed elsewhere arrives vouched and is followed with nothing shown (DESIGN 32.4)', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  // B signs the publication it read, so B holds a proven head named "Zine"; A reads that. The head arrived vouched, so the sign shows nothing.
  const first = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId });
  expect('accept' in first).toBe(false);
  await commitWith(b, a.authenticator, first.ceremony!);
  await merge(a, identityBlob(a));
  // A renames and signs: the head that signature makes reaches B without its proof (27.1), and arrives vouched.
  const item = (await list(a)).find((i) => i.publicationId === zine.publicationId)!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Renamed', description: '', branding: item.publication!.branding });
  const renamed = await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId: zine.publicationId });
  await commitWith(a, a.authenticator, renamed.ceremony!);
  await merge(b, identityBlob(a));
  // Before format 8: listed as unsigned settings and shown before it is signed. Now: signed state, nothing shown.
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)).toMatchObject({ title: 'Renamed', log: { signed: false, provenSize: 1, standing: 'vouched', unsigned: null } });
  expect('unsigned' in (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId }))).toBe(false);
  // A vouched head is never a head proof (32.4): a link inside the proven head is still made under it.
  const shared = await linkStatus(b, zine.publicationId, zine.editionId);
  expect(shared.status === 'verified' && [shared.verified.publication.title, shared.verified.size]).toEqual(['Zine', 1]);
  // A's next write carries the rename's proof: B's head is proven.
  await save(a, a.authenticator);
  await merge(b, identityBlob(a));
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)!.log).toMatchObject({ signed: true, provenSize: 1 });
  const z2 = (await publishNext2(b, a.authenticator, zine.publicationId, 'Z2')).published;
  expect(await signedSettingsOf(b, zine.publicationId, z2.editionId)).toBe('Renamed');
});

test('M3, 29.3 item 7: a rename signed elsewhere is followed here unproven, listed as unsigned settings, kept out of links inside the proven head, and signed once its proof arrives (the rename unvouched, written by a key holder)', async () => {
  // The honest rename now arrives vouched (the test above). A backup file cannot bring it unsigned over a proven base
  // here: a restore keeps no file's proven head, and leaves an unsigned head out over signed state (MP2-198). So the
  // rename's value is written by a party that holds the passkey's key, with `vouchers` null (32.19 part 6).
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  // B signs the publication it read, so B holds a proven head named "Zine"; A reads that.
  await commitWith(b, a.authenticator, (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })).ceremony!);
  await merge(a, identityBlob(a));
  // A renames and signs: the head that signature makes reaches B without its proof (27.1), and here without a vouch.
  const item = (await list(a)).find((i) => i.publicationId === zine.publicationId)!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Renamed', description: '', branding: item.publication!.branding });
  const renamed = await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId: zine.publicationId });
  await commitWith(a, a.authenticator, renamed.ceremony!);
  const value = await identityValue(a);
  await merge(b, await sealedBy(a.session.credentialId, { ...value, publications: value.publications.map((p) => ({ ...p, vouchers: null })) }));
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)).toMatchObject({ title: 'Renamed', log: { signed: false, provenSize: 1, standing: 'unsigned' } });
  expect(await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })).toMatchObject({ ceremony: null, unsigned: { whole: false, entries: [], settings: ['title'], deleted: [] } });
  const shared = await linkStatus(b, zine.publicationId, zine.editionId);
  expect(shared.status === 'verified' && [shared.verified.publication.title, shared.verified.size]).toEqual(['Zine', 1]);
  // A's next write carries the rename's proof: B's head is proven, nothing is unsigned, and B publishes with no list.
  await save(a, a.authenticator);
  await merge(b, identityBlob(a));
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)!.log).toMatchObject({ signed: true, provenSize: 1 });
  const z2 = (await publishNext2(b, a.authenticator, zine.publicationId, 'Z2')).published;
  expect(await signedSettingsOf(b, zine.publicationId, z2.editionId)).toBe('Renamed');
});

const signedSettingsOf = async (b: Parameters<typeof linkStatus>[0], publicationId: string, editionId: string) => {
  const inspection = await linkStatus(b, publicationId, editionId);
  return inspection.status === 'verified' ? inspection.verified.publication.title : null;
};

test('M3, 29.3 item 6: deleting an unsigned entry drops it and every entry after it with no prompt, the head falls back to the proven one, and the next publish lists nothing (republished after a lost fork)', async () => {
  const { b, key, zine, entries } = await republished(['P2', 'P3'], ['Z2', 'Z3', 'Z4']);
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)!.log).toMatchObject({ size: 6, signed: false, provenSize: 4 });
  await b.data2('edition.delete', { projectId: b.projectId, publicationId: zine.publicationId, editionId: entries[0]!.editionId! });
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)!.log).toMatchObject({ size: 4, signed: true, provenSize: 4, deleted: [] });
  expect(await copyOf(b)).toBe('stale');
  const next = await publishNext2(b, key, zine.publicationId, 'B5');
  expect(next.prepared.ceremony.covers.unsigned).toBeNull();
  expect(next.published.sequence).toBe(5);
  expect(await verifies(b, zine.publicationId, next.published.editionId)).toBe(true);
  const carried = (await preparedValue(b, next.prepared.ceremony)).publications[0]!.publication.editions!.records.map((r) => ('title' in r ? r.title : r.kind));
  expect(carried).toEqual(['Z1', 'Z2', 'Z3', 'Z4', 'B5']);
});

test('M3, 29.3 item 6: an unsigned publication is deleted with no prompt and nothing closed, and the copy is stale (a restored backup file)', async () => {
  const { a, publicationId, restore } = await restoredPublication();
  await restore();
  expect((await list(a)).map((i) => i.publicationId)).toContain(publicationId);
  expect(await a.data2('publication.prepareClose', { projectId: a.projectId, publicationId })).toEqual({ ceremony: null });
  await a.data2('publication.delete', { projectId: a.projectId, publicationId });
  expect((await list(a)).map((i) => i.publicationId)).not.toContain(publicationId);
  expect(await copyOf(a)).toBe('stale');
  const save = (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!;
  expect(save.kind).toBe('save');
  expect((await preparedValue(a, save)).publications.map((p) => p.publication.publication.publicationId)).not.toContain(publicationId);
});

test('M3, 29.3 item 6: a publication with a proven head is still deleted only with a signature (unsigned entries republished on top of it)', async () => {
  const { b, zine } = await republished();
  expect(await b.error2('publication.delete', { projectId: b.projectId, publicationId: zine.publicationId })).toMatchObject({ diagnosticCode: 'close-needs-signature' });
});

test('M3, 29.3 item 3, rule 1 of the switch: a browser three heads behind reads a value with a base, and the head arrives vouched: nothing is marked, and the last entry still needs a proof for a link (DESIGN 32.4)', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  // The first head arrives vouched with no base: nothing is proven here.
  expect((await list(b))[0]!.log).toMatchObject({ size: 1, provenSize: null, standing: 'vouched' });
  const later = [];
  for (const text of ['Z2', 'Z3', 'Z4']) later.push((await publishNext2(a, a.authenticator, zine.publicationId, text)).published);
  const value = await identityValue(a);
  expect(value.publications[0]!).toMatchObject({ proof: null, base: { head: { size: 3 } } });
  await merge(b, identityBlob(a));
  // Before format 8: listed as unsigned after the base. Now the head is signed state, and nothing is shown.
  expect((await list(b))[0]!.log).toMatchObject({ size: 4, signed: false, provenSize: 3, standing: 'vouched', unsigned: null });
  expect('unsigned' in (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId }))).toBe(false);
  for (const shared of [zine.editionId, later[0]!.editionId, later[1]!.editionId]) expect(await verifies(b, zine.publicationId, shared)).toBe(true);
  // A vouched head is never a head proof: the last entry's link waits for MP2-192's one prompt.
  expect(await verifies(b, zine.publicationId, later[2]!.editionId)).toBe(false);
});

test('M3, 29.3 item 3: a browser three heads behind whose own entry lost a fork to a head with a base marks only the entries after the base as not covered (republished after a lost fork, T17)', async () => {
  // The path of vouched.test.ts T17: B's entry is republished on top of A's vouched head, the rebuilt head is unsigned,
  // and coverage falls back to the base A's value carried (Z3). A restored file cannot carry the base: a restore keeps no
  // file's proven head.
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  const later = [];
  for (const text of ['Z2', 'Z3', 'Z4']) later.push((await publishNext2(a, a.authenticator, zine.publicationId, text)).published);
  expect((await identityValue(a)).publications[0]!).toMatchObject({ proof: null, base: { head: { size: 3 } } });
  // B, without reading, publishes B1 over Z1; its write does not reach the passkey. Then it reads A's value.
  const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'B1', markdown: '# B1\n\nB1.' });
  const prepared = await b.data2('edition.prepare', { projectId: b.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
  if (prepared.state !== 'ready') throw new Error(`B could not prepare: ${prepared.state}`);
  await b.data2('edition.publish', { projectId: b.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(a.authenticator, prepared.ceremony), written: false });
  const forked = await merge(b, identityBlob(a));
  expect(forked.ok && forked.data.forks.map((f) => f.kept)).toEqual(['other-browser']);
  expect((await list(b))[0]!.log).toMatchObject({ size: 5, signed: false, provenSize: 3, standing: 'unsigned' });
  expect(await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })).toMatchObject({ ceremony: null, unsigned: { whole: false, entries: [{ sequence: 4, title: 'Z4' }, { sequence: 5, title: 'B1' }], settings: [], deleted: [] } });
  for (const shared of [zine.editionId, later[0]!.editionId, later[1]!.editionId]) expect(await verifies(b, zine.publicationId, shared)).toBe(true);
  expect(await verifies(b, zine.publicationId, later[2]!.editionId)).toBe(false);
});

/** A3's link adopted by B, then A publishes A4: B reads A's value's fixed part alone, head 4 with no proof and no base, written by `by`. */
async function newestLink(by: 'holder' | 'provider') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  const a3 = (await publishNext2(a, a.authenticator, zine.publicationId, 'A3')).published;
  const b = await secondBrowser(a);
  await b.data2('publication.adopt', { projectId: b.projectId, input: { kind: 'url', url: a3.url! } });
  await publishNext2(a, a.authenticator, zine.publicationId, 'A4');
  // The value's fixed part alone: head 4 with no proof, no base and no `vouchers`, so B's proven head stays the link's.
  const value = await identityValue(a);
  const bare = value.publications.map(({ publication: { editions: _, ...p }, ...rest }) => ({ ...rest, base: null, vouchers: null, publication: p }));
  const bytes = by === 'holder' ? await sealedBy(a.session.credentialId, { ...value, publications: bare, content: [] }) : await provided(identityBlob(a)!, { ...value, publications: bare, content: [] });
  return { b, zine, a3, merged: await merge(b, bytes) };
}

test('M3, 29.3 item 5: a browser holding a publication from its newest link (from > 0) shares that entry under the proven head after a later unproven head (written by a key holder)', async () => {
  const { b, zine, a3, merged } = await newestLink('holder');
  expect(merged.ok && merged.data.outcome).toBe('merged');
  expect((await list(b))[0]!.log).toMatchObject({ size: 4, signed: false, provenSize: 3, heldFrom: 2, standing: 'unsigned' });
  const shared = await linkStatus(b, zine.publicationId, a3.editionId);
  expect(shared.status === 'verified' && [shared.verified.size, shared.verified.entry.sequence]).toEqual([3, 3]);
});

test('M3, 29.3 item 5: the same fixed part from a party with no key is refused whole, and the adopted link still shares', async () => {
  const { b, zine, a3, merged } = await newestLink('provider');
  await refusedWhole(b, merged);
  expect((await list(b))[0]!.log).toMatchObject({ size: 3, provenSize: 3 });
  expect((await linkStatus(b, zine.publicationId, a3.editionId)).status).toBe('verified');
});

/** Zine's value with a planted record (rename and expiry) and a planted entry on it, written by `by`. */
async function plantedRenameAndEntry(by: 'holder' | 'provider') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const honest = await identityValue(a);
  const p = honest.publications[0]!;
  const record = { ...p.publication.publication, revision: p.publication.publication.revision + 1, previous: await recordHash2(p.publication.publication), title: 'Renamed by provider', expiry: 86_400 } as PublicationRecord2;
  const withRecord = { ...honest, publications: [{ ...p, publication: { ...p.publication, publication: record } }] } as Value;
  const { value, editionId } = await planted(withRecord, zine.publicationId, 'Planted');
  const unsigned = { ...value, publications: value.publications.map((q) => ({ ...q, vouchers: null })) };
  const bytes = by === 'holder' ? await sealedBy(a.session.credentialId, unsigned) : await provided(identityBlob(a)!, unsigned);
  return { a, zine, editionId, merged: await merge(a, bytes) };
}

test('M3, 29.3 items 6 and 7: dropping a planted entry that came with planted settings restores the proven settings, and the next publish signs none of them (written by a key holder)', async () => {
  const { a, zine, editionId, merged } = await plantedRenameAndEntry('holder');
  expect(merged.ok && merged.data.outcome).toBe('merged');
  expect((await list(a))[0]).toMatchObject({ title: 'Renamed by provider', log: { size: 2, provenSize: 1 } });
  await a.data2('edition.delete', { projectId: a.projectId, publicationId: zine.publicationId, editionId });
  expect((await list(a))[0]).toMatchObject({ title: 'Zine', log: { size: 1, signed: true, settingsWait: false } });
  const z2 = (await publishNext2(a, a.authenticator, zine.publicationId, 'Z2')).published;
  const read2 = await linkStatus(a, zine.publicationId, z2.editionId);
  expect(read2.status === 'verified' && [read2.verified.publication.title, read2.verified.expiresAt]).toEqual(['Zine', null]);
});

test('M3, 29.3 items 6 and 7: a planted entry with planted settings from a party with no key is refused whole', async () => {
  const { a, merged } = await plantedRenameAndEntry('provider');
  await refusedWhole(a, merged);
  expect((await list(a))[0]).toMatchObject({ title: 'Zine', log: { size: 1 } });
});

test('M3, 29.3 item 7: planted settings followed here give way to the next proven head that does not carry them, and are never kept to be signed (written by a key holder)', async () => {
  const { a, zine, hostile } = await plantedSettings();
  const b = accepting(await secondBrowser(a));
  await merge(b, identityBlob(a));
  // The planted head is unsigned input (vouchers null).
  const merged = await merge(b, hostile);
  expect(merged.ok && merged.data.outcome).toBe('merged');
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)).toMatchObject({ title: 'Renamed by provider' });
  // The honest browser publishes Z3 under the signed settings, and its next write carries that head's proof.
  await publishNext2(a, a.authenticator, zine.publicationId, 'Z3');
  await save(a, a.authenticator);
  expect(await merge(b, identityBlob(a))).toMatchObject({ ok: true, data: { resign: [] } });
  expect((await list(b)).find((i) => i.publicationId === zine.publicationId)).toMatchObject({ title: 'Zine', log: { signed: true, settingsWait: false } });
  const z4 = (await publishNext2(b, a.authenticator, zine.publicationId, 'Z4')).published;
  const seen = await linkStatus(b, zine.publicationId, z4.editionId);
  expect(seen.status === 'verified' && [seen.verified.publication.title, seen.verified.expiresAt]).toEqual(['Zine', null]);
});
