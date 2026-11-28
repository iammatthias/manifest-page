// SYNTHETIC keys: software P-256 keys stand in for the passkey (see ./support.ts), and each committed
// ceremony stands for one prompt. Nothing here is a real passkey, provider or sync.
// DESIGN 29.6, MP2-216: deleting a published entry is one ceremony that signs the head naming it and
// writes the value. Until that ceremony commits nothing is deleted, and no deletion made here is ever
// held unsigned.
import { expect, test } from 'bun:test';
import { accepting, commitWith, deleteEntry, identityBlob, perform, publishNext2, secondBrowser, v2World, type World2, identityValue } from './support';
import { copyOf, itemOf, merge, planted, provided, started, type Browser } from './trust-support';

const made = async (b: Browser, publicationId: string) => {
  const list = await b.store.project(b.projectId as never).deletionsMade(publicationId);
  if (list.kind !== 'ok') throw new Error('deletions unreadable');
  return list.value;
};
const named = async (b: Browser, publicationId: string) => {
  const log = await b.store.project(b.projectId as never).loadLog(publicationId);
  if (log.kind !== 'ok' || !log.value) throw new Error('no log');
  return log.value.continuation.deleted ?? [];
};
const prepareDelete = (b: Browser, publicationId: string, editionId: string) => b.data2('edition.prepareDelete', { projectId: b.projectId, publicationId, editionId });
const save = async (b: Browser, key: World2['authenticator']) => commitWith(b, key, (await b.data2('value.prepareSave', { projectId: b.projectId })).ceremony!);
const logOf = async (b: Browser, publicationId: string) => (await itemOf(b, publicationId))!.log!;

/** A with Zine holding Z1 and Z2, saved, so the passkey holds both under a proven head. */
async function zine() {
  const a = await v2World();
  const key = a.authenticator;
  const z1 = await started(a, key, 'Zine', 'Z1');
  const z2 = (await publishNext2(a, key, z1.publicationId, 'Z2')).published;
  await save(a, key);
  return { a, key, publicationId: z1.publicationId, z1: z1.editionId, z2: z2.editionId };
}

/** What a browser holds that a deletion would change. */
const held = async (b: Browser, publicationId: string) => {
  const log = await logOf(b, publicationId);
  return { deleted: log.deleted, waits: log.settingsWait, revision: log.revision, copy: await copyOf(b), made: await made(b, publicationId), named: await named(b, publicationId) };
};

test('a published entry is not deleted without its signature: edition.delete refuses it and changes nothing', async () => {
  const { a, publicationId, z2 } = await zine();
  const before = await held(a, publicationId);
  expect(await a.error2('edition.delete', { projectId: a.projectId, publicationId, editionId: z2 })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'delete-needs-signature' });
  expect(await held(a, publicationId)).toEqual(before);
});

test('a prompt that is cancelled, or answered with another proof, deletes nothing here and writes nothing', async () => {
  const { a, key, publicationId, z1, z2 } = await zine();
  const before = await held(a, publicationId);
  const passkey = identityBlob(a);
  // Prepared and never committed: the person cancelled the prompt.
  const { ceremony } = await prepareDelete(a, publicationId, z2);
  expect(ceremony).toMatchObject({ kind: 'sign', publicationId });
  expect(await held(a, publicationId)).toEqual(before);
  // A proof that answers another challenge is refused, and the entry stays.
  const other = (await prepareDelete(a, publicationId, z1)).ceremony!;
  expect(await a.error2('ceremony.commit', { projectId: a.projectId, ceremonyId: other.ceremonyId, proof: await perform(key, ceremony!), written: false })).toMatchObject({ code: 'INVALID_PROOF', diagnosticCode: 'proof-mismatch' });
  expect(await held(a, publicationId)).toEqual(before);
  expect(identityBlob(a)).toBe(passkey);
  // Both entries still make links.
  for (const editionId of [z1, z2]) expect((await a.data2('link.export', { projectId: a.projectId, publicationId, editionId, outputFormat: 'url' })).url).toBeTruthy();
});

test('the one prompt signs the head that names the entry, writes the value without its text, and leaves nothing waiting', async () => {
  const { a, key, publicationId, z2 } = await zine();
  const { ceremony } = await prepareDelete(a, publicationId, z2);
  expect(await commitWith(a, key, ceremony!)).toMatchObject({ kind: 'sign', publicationId, passkey: 'current' });
  expect(await held(a, publicationId)).toMatchObject({ deleted: [2], waits: false, copy: 'current', made: [z2], named: [z2] });
  expect(await logOf(a, publicationId)).toMatchObject({ signed: true });
  const written = await identityValue(a);
  expect(written.publications[0]!.deleted).toEqual([z2]);
  expect(written.publications[0]!.publication.editions!.records.map((r) => ('title' in r ? r.title : r.kind))).toEqual(['Z1', 'deleted']);
  expect(JSON.stringify(written.content)).not.toContain('Z2');
  // An entry already deleted is not deleted again.
  expect(await a.error2('edition.prepareDelete', { projectId: a.projectId, publicationId, editionId: z2 })).toMatchObject({ diagnosticCode: 'edition-deleted' });
  expect(await a.error2('link.export', { projectId: a.projectId, publicationId, editionId: z2, outputFormat: 'url' })).toMatchObject({ diagnosticCode: 'edition-deleted' });
});

test('no deletion made here is ever held unsigned: after any delete, every one this browser recorded is named by the head it signed', async () => {
  const { a, key, publicationId, z1, z2 } = await zine();
  const z3 = (await publishNext2(a, key, publicationId, 'Z3')).published.editionId;
  for (const editionId of [z2, z1, z3]) {
    // Before the prompt is answered, nothing is recorded.
    const { ceremony } = await prepareDelete(a, publicationId, editionId);
    expect((await made(a, publicationId)).includes(editionId)).toBe(false);
    await commitWith(a, key, ceremony!);
    const [recorded, signed] = [await made(a, publicationId), await named(a, publicationId)];
    expect(recorded.every((h) => signed.includes(h))).toBe(true);
    expect(await logOf(a, publicationId)).toMatchObject({ settingsWait: false, signed: true });
  }
  expect(await made(a, publicationId)).toEqual([z1, z2, z3]);
});

test('a delete prepared before the publication moved is out of date, and the entry stays', async () => {
  const { a, key, publicationId, z2 } = await zine();
  const { ceremony } = await prepareDelete(a, publicationId, z2);
  await publishNext2(a, key, publicationId, 'Z3');
  expect(await a.error2('ceremony.commit', { projectId: a.projectId, ceremonyId: ceremony!.ceremonyId, proof: await perform(key, ceremony!), written: false })).toMatchObject({ code: 'STALE_PREPARATION' });
  expect(await held(a, publicationId)).toMatchObject({ deleted: [], made: [], named: [] });
});

test('preparing a delete does not take the place of the publication’s waiting Sign', async () => {
  const { a, key, publicationId, z2 } = await zine();
  const item = (await itemOf(a, publicationId))!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Zine Two', description: '', branding: item.publication!.branding });
  const sign = (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId })).ceremony!;
  await prepareDelete(a, publicationId, z2);
  expect(await commitWith(a, key, sign)).toMatchObject({ kind: 'sign' });
  expect(await held(a, publicationId)).toMatchObject({ deleted: [], waits: false });
});

/**
 * Rule 3's path for an entry no signature covers: A's own publish of `title` loses a fork to a proven head of B's at a
 * higher revision (B3 and a signed rename, then a Save so the proof travels), and A republishes it unsigned on top
 * (DESIGN 32.4 item 5). A then holds `title` at sequence 4 over the proven size 3.
 */
async function lostFork(title: string) {
  const z = await zine();
  const { a, key, publicationId } = z;
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  await publishNext2(b, key, publicationId, 'B3');
  const item = (await itemOf(b, publicationId))!;
  await b.data2('publication.update', { projectId: b.projectId, publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Zine B', description: '', branding: item.publication!.branding });
  await commitWith(b, key, (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })).ceremony!);
  await save(b, key);
  // A, without reading, publishes; the tap does not write.
  await publishNext2(a, key, publicationId, title, false);
  const forked = await merge(a, identityBlob(a));
  if (!forked.ok) throw new Error('the read was refused');
  expect(forked.data.forks.map((f) => f.kept)).toEqual(['other-browser']);
  // The republished entry is a new edition on top of the winner.
  return { ...z, editionId: forked.data.forks[0]!.republished[0]!.editionId };
}

test('rule 2: an entry appended by a party with no key is refused whole, and the browser keeps what it held', async () => {
  const { a, publicationId } = await zine();
  const before = await logOf(a, publicationId);
  // Another party appends an entry no signature covers. It holds no key, so the tag fails and nothing of it is taken.
  const { value, editionId } = await planted(await identityValue(a), publicationId, 'P3');
  const merged = await merge(a, await provided(identityBlob(a)!, value));
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  expect(await logOf(a, publicationId)).toEqual(before);
  expect(await a.store.getRecord(editionId)).toEqual({ kind: 'ok', value: null });
  expect(await copyOf(a)).toBe('ahead');
});

test('the gates of a sign: unsigned input the head would also cover is listed first, and only its acceptance signs the delete (rule 3, path: an entry republished after a lost fork)', async () => {
  // rule 3: the unsigned entry used to be planted through the value; it now comes from this browser's own lost fork.
  const { a, key, publicationId, z1 } = await lostFork('P3');
  // This browser holds its republished entry as unsigned input (on this path: sequence 4 over the proven 3, where the planted one was 3 over 2).
  expect(await logOf(a, publicationId)).toMatchObject({ size: 4, signed: false, provenSize: 3 });
  const listed = await prepareDelete(a, publicationId, z1);
  expect(listed).toMatchObject({ ceremony: null, unsigned: { whole: false, entries: [{ sequence: 4, title: 'P3' }] } });
  expect(await held(a, publicationId)).toMatchObject({ deleted: [], made: [] });
  // A caller that shows it and hands back what it was shown gets the ceremony.
  const shown = accepting(a);
  await deleteEntry(shown, key, publicationId, z1);
  expect(shown.shown).toHaveLength(1);
  expect(await held(a, publicationId)).toMatchObject({ deleted: [1], made: [z1] });
});

test('an entry no signature here covers has no ceremony: edition.delete drops it with no prompt and records no deletion (rule 3, path: an entry republished after a lost fork)', async () => {
  // rule 3: the entry used to be planted through the value (now refused whole, above); it now comes from a lost fork.
  const { a, publicationId, editionId } = await lostFork('P3');
  const passkey = identityBlob(a);
  expect(await prepareDelete(a, publicationId, editionId)).toEqual({ ceremony: null });
  await a.data2('edition.delete', { projectId: a.projectId, publicationId, editionId });
  // The proven head is back (size 3 on this path, where the planted one left 2).
  expect(await logOf(a, publicationId)).toMatchObject({ size: 3, signed: true });
  expect(await held(a, publicationId)).toMatchObject({ deleted: [], made: [], named: [], copy: 'stale' });
  // Nothing was written by the call: the passkey holds what it held.
  expect(identityBlob(a)).toBe(passkey);
});

test('a copy that is ahead signs the delete without a write, and the entry is deleted here', async () => {
  const { a, key, publicationId, z2 } = await zine();
  await a.data2('value.merge', { projectId: a.projectId, bytes: null });
  expect(await copyOf(a)).toBe('ahead');
  const { ceremony } = await prepareDelete(a, publicationId, z2);
  expect(ceremony!.write).toBeNull();
  await commitWith(a, key, ceremony!, null);
  expect(await held(a, publicationId)).toMatchObject({ deleted: [2], waits: false, copy: 'ahead', made: [z2], named: [z2] });
});

test('another browser that publishes without having read the deletion does not undo it: this browser signs it again, and both settle with the entry gone (29.6)', async () => {
  const { a, key, publicationId, z2 } = await zine();
  const b0 = await secondBrowser(a);
  await merge(b0, identityBlob(a));
  const b = accepting(b0);
  await deleteEntry(a, key, publicationId, z2);
  // B has not read. It publishes Z3 over the head from before the deletion, and saves, so its head travels with its proof.
  await publishNext2(b, key, publicationId, 'Z3');
  await save(b, key);
  expect((await identityValue(a)).publications[0]!.deleted).toEqual([]);
  // A takes B's proven head, which names no deletion. The deletion A signed is kept and waits to be signed again.
  await merge(a, identityBlob(a));
  expect(await held(a, publicationId)).toMatchObject({ deleted: [2], waits: true, made: [z2], named: [], copy: 'stale' });
  // Home's Save signs it: one prompt.
  expect(await save(a, key)).toMatchObject({ kind: 'sign', publicationId });
  expect(await held(a, publicationId)).toMatchObject({ waits: false, named: [z2] });
  expect((await identityValue(a)).publications[0]!.deleted).toEqual([z2]);
  // A's next write carries the proof, and B drops the entry.
  await save(a, key);
  await merge(b, identityBlob(a));
  expect(await logOf(b, publicationId)).toMatchObject({ size: 3, deleted: [2] });
});
