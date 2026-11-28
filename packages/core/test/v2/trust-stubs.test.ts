// Saves release review findings M6 / V3, M7 and V4. SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF
// output per software credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony.
//
// Format 8 (DESIGN 32.19, 32.20): a body a party with no key planted behind an honest envelope fails the tag and is
// refused whole (`unvouched`). Each rule about unsigned input these tests guard is ALSO reached through `sealedBy`: the
// value sealed under the passkey's key by a party that holds it (32.19 part 6), its head unsigned (`vouchers` null).
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { recordHash2, type EditionRecord2 } from '@manifest/protocol/v2';
import { accepting, commitWith, deleteEntry as deleteSigned, identityBlob, opened, publishNext2, publishPrepared, secondBrowser, v2World, identityValue } from './support';
import { copyOf, itemOf, list, merge, provided, publishOrRefuse, sealedBy, started } from './trust-support';

const credentialOf = (w: { authenticator: { credentialId: Uint8Array } }) => encodeBase64Url(w.authenticator.credentialId);
/** What `value.merge` answers for a value refused whole: nothing taken. */
const refusedWhole = { outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, passkey: 'ahead' };

/** A1 to A3 published. A value with no run and no proof, one head revision up, lists A1 and A2 as deleted. */
async function unsignedDeletion() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A3');
  const good = await identityValue(a);
  const p = good.publications[0]!;
  const records = p.publication.editions!.records as EditionRecord2[];
  const doomed = [await recordHash2(records[0]!), await recordHash2(records[1]!)];
  const { editions: _, ...pointer } = p.publication;
  // One revision up, so the head is taken here as one that extends the head held (the same tree), not passed over as older.
  const body = { ...good, publications: [{ ...p, revision: p.revision + 1, proof: null, base: null, deleted: doomed, vouchers: null, publication: pointer }], content: [] };
  // `hostile`: planted by a party with no key (refused whole). `keyHeld`: the same body sealed by a holder of the key, its head unsigned.
  return { a, doomed, hostile: await provided(identityBlob(a)!, body), keyHeld: await sealedBy(credentialOf(a), body) };
}

const heldRecords = async (b: Awaited<ReturnType<typeof unsignedDeletion>>['a'], hashes: string[]) => Promise.all(hashes.map(async (h) => { const r = await b.store.getRecord(h); return r.kind === 'ok' && r.value !== null; }));

test('M6 setup: this browser holds the records of A1 and A2', async () => {
  const { a, doomed } = await unsignedDeletion();
  expect(await heldRecords(a, doomed)).toEqual([true, true]);
});

test('M6 / V3: an unsigned deleted list from a value does not destroy the entries this browser holds', async () => {
  const { a, doomed, hostile } = await unsignedDeletion();
  // Format 8: a deleted list planted with no key fails the tag, so the value is refused whole (DESIGN 32.19 part 1).
  const merged = await merge(a, hostile);
  expect(merged.ok && merged.data).toMatchObject(refusedWhole);
  expect(await heldRecords(a, doomed)).toEqual([true, true]);
});

test('M6 / V3, through a key holder (sealedBy): an unsigned deleted list from a value whose tag verifies does not destroy the entries this browser holds', async () => {
  const { a, doomed, keyHeld } = await unsignedDeletion();
  const merged = await merge(a, keyHeld);
  expect(merged.ok && merged.data.outcome).not.toBe('refused');
  expect(await heldRecords(a, doomed)).toEqual([true, true]);
});

test('M6: a deleted list planted with no key is refused whole: nothing is listed as unsigned, and nothing is dropped', async () => {
  const { a, doomed, hostile } = await unsignedDeletion();
  // Format 8: the planted body fails the tag (rule 2); the rule about unsigned deletions is kept by the sealedBy test below.
  const merged = await merge(a, hostile);
  expect(merged.ok && merged.data).toMatchObject(refusedWhole);
  expect(await copyOf(a)).toBe('ahead');
  expect((await list(a))[0]!.log).toMatchObject({ unsigned: null, deleted: [] });
  expect(await heldRecords(a, doomed)).toEqual([true, true]);
});

test('M6, through a key holder (sealedBy): deletions only a head with no proof names are listed as unsigned; a signature that accepts them names them and drops the entries here', async () => {
  const { a, doomed, keyHeld } = await unsignedDeletion();
  await merge(a, keyHeld);
  const publicationId = (await a.data2('publication.list', { projectId: a.projectId, cursor: null, limit: 50 })).items[0]!.publicationId;
  expect(await itemOf(a, publicationId)).toMatchObject({ log: { settingsWait: false } });
  const prepared = await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId });
  expect('unsigned' in prepared && prepared.unsigned.deleted.sort()).toEqual([...doomed].sort());
  const { ceremony } = await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId, acceptUnsigned: (prepared as { accept: string }).accept });
  await commitWith(a, a.authenticator, ceremony!);
  expect([...(await identityValue(a)).publications[0]!.deleted].sort()).toEqual([...doomed].sort());
  expect(await heldRecords(a, doomed)).toEqual([false, false]);
  expect(await itemOf(a, publicationId)).toMatchObject({ log: { deleted: [1, 2], settingsWait: false } });
});

/** A1, E2 (expires a day after it is published), A3. A value carries E2 as an expired stub. */
async function expiredStub() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  const { projectRevision } = await a.data2('publisher.read', { projectId: a.projectId });
  const { draft } = await a.data2('draft.create', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: projectRevision, title: 'E2', markdown: '# E2\n\nFor a day.' });
  const prepared = await a.data2('edition.prepare', { projectId: a.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url', expires: { kind: 'after', seconds: 86_400 } });
  if (prepared.state === 'blocked' || prepared.state === 'unsigned') throw new Error('E2 did not prepare');
  await publishPrepared(a, a.authenticator, prepared);
  await publishNext2(a, a.authenticator, zine.publicationId, 'A3');
  const honest = identityBlob(a)!;
  const good = await opened(honest, credentialOf(a));
  const p = good.publications[0]!;
  const records = p.publication.editions!.records as EditionRecord2[];
  const stubbed = { ...p.publication.editions!, records: [records[0]!, { kind: 'expired' as const, hash: await recordHash2(records[1]!) }, records[2]!] };
  const body = { ...good, publications: [{ ...p, proof: null, base: null, vouchers: null, publication: { ...p.publication, editions: stubbed } }], content: [] };
  // `hostile`: planted with no key (refused whole). `keyHeld`: the same stub sealed by a holder of the key, its head unsigned.
  return { a, zine, e2ExpiresAt: records[1]!.expiresAt, e2: await recordHash2(records[1]!), honest, hostile: await provided(honest, body), keyHeld: await sealedBy(credentialOf(a), body) };
}

test('M7 setup: E2 has not expired on this clock, and a browser that read the honest value holds it live', async () => {
  const { a, zine, e2ExpiresAt, honest } = await expiredStub();
  expect(Date.parse(e2ExpiresAt!)).toBeGreaterThan(Date.parse(a.now()));
  const c = await secondBrowser(a);
  await merge(c, honest);
  expect((await itemOf(c, zine.publicationId))!.log!.expired).toEqual([]);
});

test('M7: an expired stub planted with no key is refused whole, and the honest value read next carries the entry live', async () => {
  const { a, zine, e2, honest, hostile } = await expiredStub();
  const c = await secondBrowser(a);
  // Format 8: the planted stub fails the tag (rule 2); the stub-then-live rule is kept by the sealedBy test below.
  const first = await merge(c, hostile);
  expect(first.ok && first.data).toMatchObject(refusedWhole);
  expect(await list(c)).toEqual([]);
  await merge(c, honest);
  expect({ expired: (await itemOf(c, zine.publicationId))!.log!.expired, record: await heldRecords(c as never, [e2]) }).toEqual({ expired: [], record: [true] });
});

test('M7, through a key holder (sealedBy): an expired stub read first does not hide an unexpired entry once a value carries it live', async () => {
  const { a, zine, e2, honest, keyHeld } = await expiredStub();
  const c = await secondBrowser(a);
  const first = await merge(c, keyHeld);
  expect(first.ok && first.data.outcome).not.toBe('refused');
  await merge(c, honest);
  expect({ expired: (await itemOf(c, zine.publicationId))!.log!.expired, record: await heldRecords(c as never, [e2]) }).toEqual({ expired: [], record: [true] });
});

/**
 * A1 and A2. The value carries no run, only the size and a forged `last`, its head unsigned. `by`: `planted`, behind the
 * honest envelope with no key (refused whole); `key holder`, sealed under the passkey's key (sealedBy).
 */
async function bareLast(by: 'planted' | 'key holder') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  const good = await identityValue(a);
  const p = good.publications[0]!;
  const { editions: _, ...pointer } = p.publication;
  const forged = encodeBase64Url(new Uint8Array(32).fill(0xab));
  const value = { ...good, publications: [{ ...p, base: null, vouchers: null, publication: { ...pointer, last: forged } }], content: [] };
  // C accepts the whole publication as shown, as a caller that drew it would (29.3 item 4): that is not what closes V4.
  const c = accepting(await secondBrowser(a));
  const merged = await merge(c, by === 'planted' ? await provided(identityBlob(a)!, value) : await sealedBy(credentialOf(a), value));
  const published = await publishOrRefuse(c, a.authenticator, zine.publicationId, 'C1');
  const newest = published && ((await identityValue(a)).publications[0]!.publication.editions!.records.at(-1) as EditionRecord2);
  return { genuine: p.publication.last, forged, value, merged, listed: await list(c), previous: newest ? newest.previous : null };
}

test('V4 setup: the bare value carries no run, and its last is not the genuine one', async () => {
  const { genuine, forged, value } = await bareLast('key holder');
  expect({ run: 'editions' in value.publications[0]!.publication, differs: forged !== genuine }).toEqual({ run: false, differs: true });
});

test('V4: a bare head with a forged last planted with no key is refused whole, so nothing is published on it', async () => {
  // Format 8: the planted body fails the tag (rule 2). The sealedBy test below keeps the rule about the forged last.
  const { merged, listed, forged, previous } = await bareLast('planted');
  expect(merged.ok && merged.data).toMatchObject(refusedWhole);
  expect(listed).toEqual([]);
  expect(previous).not.toBe(forged);
});

test('V4, through a key holder (sealedBy): no entry is published on a bare head’s forged last', async () => {
  const { merged, forged, previous } = await bareLast('key holder');
  expect(merged.ok && merged.data.outcome).not.toBe('refused');
  expect(previous).not.toBe(forged);
});

test('V4: a bare even-sized head planted with no key is refused whole', async () => {
  // Format 8: the planted body fails the tag (rule 2). The sealedBy test below keeps the newest-unverified rule.
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  const good = await identityValue(a);
  const p = good.publications[0]!;
  const { editions: _, ...pointer } = p.publication;
  const c = accepting(await secondBrowser(a));
  const merged = await merge(c, await provided(identityBlob(a)!, { ...good, publications: [{ ...p, base: null, vouchers: null, publication: pointer }], content: [] }));
  expect(merged.ok && merged.data).toMatchObject(refusedWhole);
  expect(await list(c)).toEqual([]);
});

test('V4, through a key holder (sealedBy): a bare even-sized head is refused at prepare as newest-unverified, and its newest link lets the next entry publish', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  const a2 = (await publishNext2(a, a.authenticator, zine.publicationId, 'A2')).published;
  const good = await identityValue(a);
  const p = good.publications[0]!;
  const { editions: _, ...pointer } = p.publication;
  const c = accepting(await secondBrowser(a));
  await merge(c, await sealedBy(credentialOf(a), { ...good, publications: [{ ...p, base: null, vouchers: null, publication: pointer }], content: [] }));
  const { draft } = await c.data2('draft.create', { projectId: c.projectId, publicationId: zine.publicationId, expectedRevision: (await c.data2('publisher.read', { projectId: c.projectId })).projectRevision, title: 'C1', markdown: '# C1\n\nC1.' });
  expect(await c.error2('edition.prepare', { projectId: c.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'newest-unverified' });
  await c.data2('publication.adopt', { projectId: c.projectId, input: { kind: 'url', url: a2.url! } });
  const c1 = (await publishNext2(c, a.authenticator, zine.publicationId, 'C1 again')).published;
  expect((await identityValue(a)).publications[0]!.publication.editions!.records.at(-1)).toMatchObject({ previous: a2.editionId, sequence: 3 });
  expect(c1.sequence).toBe(3);
});

// ---- M6 prompt counts (29.6, 29.12, MP2-216), software signer: each ceremony committed is one prompt ----

/** Deletes `editionId` of `publicationId` in `b`: its one prompt, committed. */
const deleteEntry = (b: Awaited<ReturnType<typeof v2World>>, publicationId: string, editionId: string) => deleteSigned(b, b.authenticator, publicationId, editionId);

/** One Save: the ceremony value.prepareSave returns, committed (one prompt). */
async function saveOnce(b: Awaited<ReturnType<typeof v2World>>) {
  const { ceremony } = await b.data2('value.prepareSave', { projectId: b.projectId });
  await commitWith(b, b.authenticator, ceremony!);
  return { kind: ceremony!.kind, publicationId: ceremony!.publicationId };
}

test('M6 prompts: delete, then publish to the same publication: 1 for the delete, nothing waits after it, and the publish keeps naming it', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  const a2 = (await publishNext2(a, a.authenticator, zine.publicationId, 'A2')).published;
  expect(await deleteEntry(a, zine.publicationId, a2.editionId)).toMatchObject({ kind: 'sign', passkey: 'current' });
  expect(await itemOf(a, zine.publicationId)).toMatchObject({ log: { settingsWait: false, signed: true, deleted: [2] } });
  await publishNext2(a, a.authenticator, zine.publicationId, 'A3');
  expect((await identityValue(a)).publications[0]!.deleted).toEqual([a2.editionId]);
  expect(await itemOf(a, zine.publicationId)).toMatchObject({ log: { settingsWait: false, signed: true } });
  expect((await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony).toMatchObject({ kind: 'save' });
});

test('M6 prompts: delete, then Save: the delete is the one prompt that signs, and a Save after it signs nothing', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  const a2 = (await publishNext2(a, a.authenticator, zine.publicationId, 'A2')).published;
  await deleteEntry(a, zine.publicationId, a2.editionId);
  expect(await itemOf(a, zine.publicationId)).toMatchObject({ log: { settingsWait: false, signed: true } });
  expect(await saveOnce(a)).toEqual({ kind: 'save', publicationId: null });
});

test('M6 prompts: deletes in two publications: one prompt each, and a Save after them signs nothing', async () => {
  const a = await v2World();
  const one = await started(a, a.authenticator, 'One', 'O1');
  const two = await started(a, a.authenticator, 'Two', 'T1');
  const o2 = (await publishNext2(a, a.authenticator, one.publicationId, 'O2')).published;
  const t2 = (await publishNext2(a, a.authenticator, two.publicationId, 'T2')).published;
  await deleteEntry(a, one.publicationId, o2.editionId);
  await deleteEntry(a, two.publicationId, t2.editionId);
  expect((await list(a)).map((i) => i.log?.settingsWait)).toEqual([false, false]);
  expect(await saveOnce(a)).toEqual({ kind: 'save', publicationId: null });
});

test('M6, two browsers: a deletion signed in one is not waiting in the other; it arrives vouched and is applied there with nothing shown, and both settle with the entry gone', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const z2 = (await publishNext2(a, a.authenticator, zine.publicationId, 'Z2')).published;
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  await deleteEntry(a, zine.publicationId, z2.editionId);
  await merge(b, identityBlob(a));
  // Format 8, DESIGN 32.4: the deleting head arrives vouched, so its deletion is applied here when the value arrives
  // (`signed-deletion`) and nothing is listed to accept. It used to arrive unsigned and wait for a signature here.
  expect(await itemOf(b, zine.publicationId)).toMatchObject({ log: { settingsWait: false, deleted: [2], standing: 'vouched', unsigned: null } });
  const prepared = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId });
  expect('unsigned' in prepared).toBe(false);
  // B's sign (the share prompt of MP2-192: the same tree at revision + 1) signs with nothing shown, and writes the passkey.
  expect(prepared.ceremony).toMatchObject({ kind: 'sign' });
  await commitWith(b, a.authenticator, prepared.ceremony!);
  // What the passkey holds now is B's write: B's signed head names the deletion and carries the entry as deleted.
  const written = (await identityValue(a)).publications[0]!;
  expect([written.deleted, written.publication.editions!.records.map((r) => ('title' in r ? r.title : r.kind))]).toEqual([[z2.editionId], ['Z1', 'deleted']]);
  expect(await itemOf(b, zine.publicationId)).toMatchObject({ log: { deleted: [2] } });
  await merge(a, identityBlob(a));
  expect(await itemOf(a, zine.publicationId)).toMatchObject({ log: { deleted: [2] } });
});
