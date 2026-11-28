// DESIGN 32, the end state at core's surface: `value.merge` takes a value only when its tag verifies under the key the
// host's read derived from the passkey's PRF output (format 8, DESIGN 32.19 and 32.20), and what arrives vouched is
// signed state. SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per software credential
// stands in for a passkey's PRF (./session.ts); the test acts as the passkey provider. Nothing here is a passkey
// ceremony, a provider, a PRF or a device.
//
// The passkey read. A browser may write only after ITS HOST read the passkey, and `value.merge` alone gives it nothing to
// write on (DESIGN 32.16, MP2-227). Each browser has a software `session` whose `read(credentialId, bytes)` is that host
// read: it derives the key, sets the basis, and merges the bytes.
import { expect, test } from 'bun:test';
import { compareDigests, encodeBase64Url, publicationIdOf } from '@manifest/protocol';
import { encodeValueBody, ENVELOPE_BYTES, recordHash2, type EditionRecord2, type PointerContent, type PublicationRecord2, type Value } from '@manifest/protocol/v2';
import { PROFILE } from '../software-authenticator';
import { appendLeaf } from '../../src/v2/state';
import { OFFER, blobOf, blobs, commitWith, deleteEntry, identityBlob, opened, over2, perform, publishNext2, ready2, secondBrowser, tapWrite, v2World } from './support';
import { activeKeys, bareMerge, copyOf, itemOf, list, merge, retire, started, titles, twoKeys } from './trust-support';

// ---- The host's passkey read ----

type Browser = Parameters<typeof merge>[0];
const credentialOf = (key: { credentialId: Uint8Array }) => encodeBase64Url(key.credentialId);
/** The unlock, sign-in or "Refresh": one passkey read by the host, which merges what the passkey holds. */
const unlock = (b: Browser, key: { credentialId: Uint8Array }, bytes: string | null = blobs.get(credentialOf(key)) ?? null) => b.session.read(credentialOf(key), bytes);
/** The read of a passkey that holds nothing yet: a new passkey's first write needs it (DESIGN 32.5). */
const readEmpty = async (b: Browser, key: { credentialId: Uint8Array }) => void (await b.session.read(credentialOf(key), null));

// ---- The provider: it holds the bytes and no key ----

/** Where a value's stream starts: after the envelope `8 || key check (16) || previous (32) || tag (32)` (DESIGN 32.19). */
const streamAt = ENVELOPE_BYTES;

/**
 * The value `blob` on the passkey `credentialId` with its body changed by `edit` and the 81 envelope bytes kept: what a
 * party that can write the passkey's value, and holds no key, can make from an honest value. It reads the honest value
 * with the package's own reader (the test may; the party could inflate the stream, which is not secret) and writes the
 * body with the package's own writer. The tag no longer verifies.
 */
async function provider(blob: string | null, credentialId: string, edit: (value: Value) => Value | Promise<Value>): Promise<string> {
  if (blob === null) throw new Error('no value was written');
  const bytes = Uint8Array.from(Buffer.from(blob, 'base64url'));
  const stream = await encodeValueBody(await edit(await opened(blob, credentialId)));
  return Buffer.concat([bytes.subarray(0, streamAt), stream]).toString('base64url');
}

/** A whole publication the author never made, under the title given, with one entry, claiming the best standing a body can claim. */
async function plantedPublication(honest: Value, title: string) {
  const p = honest.publications[0]!;
  const seed = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const publicationId = await publicationIdOf(p.publication.publication.publisherId, seed);
  const record: PublicationRecord2 = { ...p.publication.publication, seed, publicationId, revision: 1, previous: null, title };
  const document = { ...(honest.content.find((c) => c.kind === 'document') as object), html: '<p>planted</p>' } as PointerContent;
  const edition: EditionRecord2 = { v: 1, kind: 'edition', publisherId: record.publisherId, publicationId, sequence: 1, previous: null, title: 'Planted first', createdAt: p.createdAt, publicationHash: await recordHash2(record), documentHash: await recordHash2(document as never), assetHashes: [], sourceHash: null };
  const editionId = await recordHash2(edition);
  const edge = await appendLeaf(0, [], editionId);
  // `vouchers` is the standing of DESIGN 32.4: the provider claims the first key vouched for it.
  const row = { revision: 1, createdAt: p.createdAt, proof: null, base: null, deleted: [], vouchers: [0], publication: { publication: record, size: 1, last: editionId, peaks: edge.edge, editions: { from: 0, previous: null, peaks: [], records: [edition] } } };
  return { publicationId, editionId, row: row as unknown as Value['publications'][number], document };
}

/** The first browser with "Zine" and two entries, after the read that a new passkey's first write needs (DESIGN 32.5: it finds nothing). */
async function author() {
  const a = await v2World();
  const key = a.authenticator;
  await readEmpty(a, key);
  const zine = await started(a, key, 'Zine', 'Z1');
  const second = await publishNext2(a, key, zine.publicationId, 'Z2');
  return { a, key, zine, second: second.published.editionId };
}

// ---- Rule 1: no fallback ----

test('T10, rule 1, planted-alone: a value holding only a planted publication under the writer’s name is refused whole', async () => {
  const { a } = await author();
  let plantedId = '';
  const hostile = await provider(identityBlob(a), credentialOf(a.authenticator), async (honest) => {
    const planted = await plantedPublication(honest, 'Zine');
    plantedId = planted.publicationId;
    return { ...honest, publications: [planted.row], content: [planted.document] };
  });
  const b = await secondBrowser(a);
  const merged = await unlock(b, a.authenticator, hostile);
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  expect(await list(b)).toEqual([]);
  expect(await itemOf(b, plantedId)).toBeUndefined();
  // Nothing writes over what could not be read unless the person chooses to (MP2-202).
  expect(await copyOf(b)).toBe('ahead');
});

test('T10, rule 1, the R4-2 twin: a planted publication beside the writer’s own, under the same name, brings nothing', async () => {
  const { a, zine } = await author();
  let plantedId = '';
  const hostile = await provider(identityBlob(a), credentialOf(a.authenticator), async (honest) => {
    const planted = await plantedPublication(honest, 'Zine');
    plantedId = planted.publicationId;
    const publications = [...honest.publications, planted.row].sort((x, y) => compareDigests(x.publication.publication.publicationId, y.publication.publication.publicationId));
    return { ...honest, publications, content: [...honest.content, planted.document] };
  });
  const b = await secondBrowser(a);
  const merged = await unlock(b, a.authenticator, hostile);
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched' });
  // Neither "Zine" is listed: no screen has two options to tell apart.
  expect(await titles(b)).toEqual([]);
  expect(await itemOf(b, plantedId)).toBeUndefined();
  expect(await itemOf(b, zine.publicationId)).toBeUndefined();
});

test('T11, rule 1 and review F9, the old format: an honest body under the format 6 or 7 byte is not read, and is named for what it is', async () => {
  const { a } = await author();
  const honest = Uint8Array.from(Buffer.from(identityBlob(a)!, 'base64url'));
  // Format 7 was never written to a passkey, and its bytes would parse as a key check that is not the reader's (32.19 part 1).
  for (const format of [6, 7]) {
    const old = Buffer.concat([Uint8Array.of(format), honest.subarray(streamAt)]).toString('base64url');
    const b = await secondBrowser(a);
    const merged = await unlock(b, a.authenticator, old);
    expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'older-format' });
    expect(await list(b)).toEqual([]);
  }
});

// ---- Rule 2: what vouched lets a second device do, and what it never does ----

test('T6, rule 2, the honest second device: a publish made on the other device arrives as signed state, and publishing after it shows nothing', async () => {
  const { a, key, zine } = await author();
  const b = await secondBrowser(a);
  await unlock(b, a.authenticator);
  // Listed with no unsigned input: Studio draws no "Not signed here" and no "Also signs" line from this.
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ size: 2, unsigned: null });
  // The next publish here is prepared with nothing to accept, and its ceremony covers nothing unsigned.
  const next = await publishNext2(b, key, zine.publicationId, 'B1');
  expect(next.prepared.ceremony.covers.unsigned).toBeNull();
});

test('T7, rule 2, the honest second device: a rename and a delete made on the other device are followed with nothing shown', async () => {
  const { a, key, zine } = await author();
  const b = await secondBrowser(a);
  await unlock(b, a.authenticator);
  // A renames, with its one "Sign".
  const item = (await itemOf(a, zine.publicationId))!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Zine Two', description: '', branding: item.publication!.branding });
  const { ceremony } = await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId: zine.publicationId });
  await commitWith(a, key, ceremony!);
  await unlock(b, a.authenticator);
  expect(await itemOf(b, zine.publicationId)).toMatchObject({ title: 'Zine Two', log: { unsigned: null } });
  // A deletes its first entry, with its one prompt. B drops the entry when the value arrives, not when the proof does.
  await deleteEntry(a, key, zine.publicationId, zine.editionId);
  const merged = await unlock(b, a.authenticator);
  expect(merged.ok && merged.data.deleted).toBe(1);
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ unsigned: null });
});

test('T12, rule 2 and 29.6 superseded: a head the passkey wrote and this browser never committed is applied by the other device', async () => {
  const { a, zine } = await author();
  const b = await secondBrowser(a);
  await unlock(b, a.authenticator);
  // The delete's get() writes the value; its commit never happens here (a stale ceremony, release review S3).
  const prepared = await a.data2('edition.prepareDelete', { projectId: a.projectId, publicationId: zine.publicationId, editionId: zine.editionId });
  if (!('ceremony' in prepared) || prepared.ceremony === null || prepared.ceremony.write === null) throw new Error('no delete ceremony with a write');
  // The host seals at the tap and the passkey takes the write; this browser's commit never comes.
  const sealed = await tapWrite(a, prepared.ceremony, true, false);
  const merged = await unlock(b, a.authenticator, sealed);
  expect(merged.ok && merged.data.deleted).toBe(1);
});

test('T8, rule 2, no laundering: entries a browser republished after a lost fork to a proven winner reach a third browser unsigned (holds today, must keep holding)', async () => {
  const { a, key, zine } = await author();
  const b = await secondBrowser(a);
  await unlock(b, a.authenticator);
  // A publishes twice more and then writes for another publication, so "Zine"'s head travels with its proof.
  await publishNext2(a, key, zine.publicationId, 'Z3');
  await publishNext2(a, key, zine.publicationId, 'Z4');
  await started(a, key, 'Notes', 'N1');
  // B, without reading, publishes to "Zine" over the head it holds. A browser that signs what arrived unsigned accepts it first.
  const prepare = async () => {
    const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
    const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'B1', markdown: '# B1\n\nB1.' });
    const params = { projectId: b.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' as const };
    const first = await b.data2('edition.prepare', params);
    return first.state === 'unsigned' ? b.data2('edition.prepare', { ...params, acceptUnsigned: first.accept }) : first;
  };
  const prepared = await prepare();
  if (prepared.state !== 'ready') throw new Error(`B could not prepare: ${prepared.state}`);
  await b.data2('edition.publish', { projectId: b.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: false });
  // B reads A's value: A's proven head wins the fork, and B's entry goes on top of it with no signature.
  const forked = await unlock(b, a.authenticator);
  expect(forked.ok && forked.data.forks.map((f) => f.kept)).toEqual(['other-browser']);
  expect((await itemOf(b, zine.publicationId))!.log!.unsigned).not.toBeNull();
  // B's next write is for another publication. Its value carries "Zine" as B holds it.
  await started(b, key, 'Other', 'O1');
  const c = await secondBrowser(a);
  await unlock(c, a.authenticator);
  // The third browser must be shown B's republished entry before any prompt there signs it: B's write did not raise its standing.
  const unsigned = (await itemOf(c, zine.publicationId))!.log!.unsigned;
  expect(unsigned).not.toBeNull();
  expect(unsigned!.whole).toBe(false);
  expect(unsigned!.entries.map((e) => e.title)).toEqual(['B1']);
});

// ---- DESIGN 32.16: a write is prepared only from a state that includes what the passkey held ----

/** `b` signs what it holds for `publicationId`, accepting what it is shown first, and writes. */
async function signShown(b: Parameters<typeof merge>[0], key: Parameters<typeof commitWith>[1], publicationId: string) {
  const params = { projectId: b.projectId, publicationId };
  const first = await b.data2('publication.prepareSign', params);
  const prepared = 'accept' in first ? await b.data2('publication.prepareSign', { ...params, acceptUnsigned: first.accept }) : first;
  if (!prepared.ceremony) throw new Error('nothing to sign');
  return commitWith(b, key, prepared.ceremony);
}

test('W1, 32.16 and review F3: a write is prepared only after the host read the passkey, and `value.merge` is not that read', async () => {
  const { a, key, zine } = await author();
  // The same browser, opened again: its data is here, and this session has not read the passkey.
  // A host with no session at all (the command line) is offered no write, so this rule never reaches it.
  const again = over2(a.store, { profile: PROFILE, compile: a.deps.compile, readerOrigin: a.deps.readerOrigin, now: a.now, random: a.random, pointerBudget: OFFER }, a.projectId);
  const revision = (await again.data2('publisher.read', { projectId: again.projectId })).projectRevision;
  const { draft } = await again.data2('draft.create', { projectId: again.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'Z3', markdown: '# Z3\n\nZ3.' });
  const params = { projectId: again.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' as const };
  // No ceremony exists, so no prompt can be made: the answer is the refusal. It is the same for every write.
  const refused = await again.call2('edition.prepare', params);
  expect(refused.ok).toBe(false);
  expect(!refused.ok && refused.error.diagnosticCode).toBe('read-needed');
  for (const sign of [await again.call2('publication.prepareSign', { projectId: again.projectId, publicationId: zine.publicationId }), await again.call2('value.prepareSave', { projectId: again.projectId }), await again.call2('edition.prepareDelete', { projectId: again.projectId, publicationId: zine.publicationId, editionId: zine.editionId })])
    expect(!sign.ok && sign.error.diagnosticCode).toBe('read-needed');
  // `value.merge` is offered to a page's script over the bridge with no tap. Bytes it kept, merged, are not a read of the passkey (review F3).
  // This session holds no key, so the merge judges nothing (`no-key`) and sets no basis.
  expect(await again.data2('value.merge', { projectId: again.projectId, bytes: identityBlob(a) })).toMatchObject({ outcome: 'refused', reason: 'no-key' });
  expect((await again.call2('edition.prepare', params)).ok).toBe(false);
  // The host's read is: after it the same prepare is ready, and the basis names the passkey that was read.
  await unlock(again, key);
  expect(again.session.basis()).toMatchObject({ credentialId: credentialOf(key) });
  expect((await again.data2('edition.prepare', params)).state).toBe('ready');
  // When the host says the read no longer counts, the next write is refused the same way until it reads again (review F2).
  again.session.lapse();
  expect((await again.call2('edition.prepare', params)).ok).toBe(false);
});

test('W2, 32.16: a value that replaced one this browser wrote, unseen, is detected at the next read, and nothing is lost', async () => {
  const { a, key, zine } = await author();
  const b = await secondBrowser(a);
  await unlock(b, a.authenticator);
  // A publishes. B, which read before that and not since, writes: its value is built on the one before A's.
  await publishNext2(a, key, zine.publicationId, 'Z3');
  const notes = await started(b, key, 'Notes', 'N1');
  // A reads. The value names a predecessor A knows is older than its own last write.
  const merged = await unlock(a, a.authenticator);
  expect(merged.ok && (merged.data as { lineage?: string }).lineage).toBe('replaced');
  expect(merged.ok && merged.data.passkey).toBe('stale');
  expect((await itemOf(a, zine.publicationId))!.log).toMatchObject({ size: 3 });
  expect(await itemOf(a, notes.publicationId)).toBeDefined();
  // A's "Save" writes both back. A third browser then holds every entry.
  const { ceremony } = await a.data2('value.prepareSave', { projectId: a.projectId });
  await commitWith(a, key, ceremony!);
  const c = await secondBrowser(a);
  await unlock(c, a.authenticator);
  expect((await itemOf(c, zine.publicationId))!.log).toMatchObject({ size: 3 });
  expect(await itemOf(c, notes.publicationId)).toBeDefined();
});

test('W3, 32.16: two browsers writing in turn without reading in between converge with every entry and deletion kept (holds today, must keep holding)', async () => {
  const { a, key, zine } = await author();
  const b = await secondBrowser(a);
  await unlock(b, a.authenticator);
  // A deletes its first entry and publishes another. B has not read since, and publishes to the same publication.
  await deleteEntry(a, key, zine.publicationId, zine.editionId);
  await publishNext2(a, key, zine.publicationId, 'A3');
  const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'B1', markdown: '# B1\n\nB1.' });
  const params = { projectId: b.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' as const };
  const first = await b.data2('edition.prepare', params);
  const prepared = first.state === 'unsigned' ? await b.data2('edition.prepare', { ...params, acceptUnsigned: first.accept }) : first;
  if (prepared.state !== 'ready') throw new Error(`B could not prepare: ${prepared.state}`);
  // B's write replaces A's value. It carries the deleted entry's text again, and lacks A3.
  await b.data2('edition.publish', { projectId: b.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: true });
  await tapWrite(b, prepared.ceremony, true);
  // Each reads the other's value and writes once.
  await unlock(a, a.authenticator);
  expect(await copyOf(a)).toBe('stale');
  const save = await a.data2('value.prepareSave', { projectId: a.projectId });
  await commitWith(a, key, save.ceremony!);
  await unlock(b, a.authenticator);
  await signShown(b, key, zine.publicationId);
  await unlock(a, a.authenticator);
  // Both hold the same publication: Z2, A3 and B1 live, and the first entry deleted in both.
  for (const side of [a, b]) {
    const log = (await itemOf(side, zine.publicationId))!.log!;
    expect(log.size).toBe(4);
    expect(log.deleted).toEqual([1]);
  }
  expect((await itemOf(a, zine.publicationId))!.log!.headHash).toBe((await itemOf(b, zine.publicationId))!.log!.headHash);
});

// ---- Design review 32: one failing test for each finding core can hold, assigned to the unit where it turns green (DESIGN 32.13) ----

test('W6, review F3, unit 3: a write to a passkey this session has not read is refused, whichever passkey the session did read', async () => {
  const { w, k1, k2 } = await twoKeys();
  await readEmpty(w, k1);
  await started(w, k1, 'Zine', 'Z1');
  // The session read K1. A save to K2 ("Save to new passkey", the Passkeys dialog's "Save") has no basis: K2's value is another value.
  const save = await w.call2('value.prepareSave', { projectId: w.projectId, credentialId: credentialOf(k2) });
  expect(!save.ok && save.error.diagnosticCode).toBe('read-needed');
  // After the host read K2, which holds nothing, the save is prepared, and it is built on "nothing" and vouched by K2 itself.
  await readEmpty(w, k2);
  expect(w.session.basis()).toMatchObject({ credentialId: credentialOf(k2) });
  const ready = await w.data2('value.prepareSave', { projectId: w.projectId, credentialId: credentialOf(k2) });
  expect(ready.ceremony!.credentialId).toBe(credentialOf(k2));
  // And now K1 is the passkey not read: the session follows the last read.
  const back = await w.call2('value.prepareSave', { projectId: w.projectId, credentialId: credentialOf(k1) });
  expect(!back.ok && back.error.diagnosticCode).toBe('read-needed');
});

test('R1, review F4, unit 3: after a rotation the new passkey’s value opens under the new passkey’s key, in this browser and in a fresh one', async () => {
  const { w, k1, k1Id, k2, k2Id } = await twoKeys();
  await readEmpty(w, k1);
  const zine = await started(w, k1, 'Zine', 'Z1');
  // The new passkey's first save follows a read of the new passkey, so K2's value is written under K2's own key (32.19 part 7).
  await readEmpty(w, k2);
  const first = await w.data2('value.prepareSave', { projectId: w.projectId, credentialId: credentialOf(k2) });
  await commitWith(w, k2, first.ceremony!);
  // Retire K1. The session's passkey is K2, so nothing here stops counting.
  await retire(w, k1Id);
  expect(await activeKeys(w)).toEqual([k2Id]);
  const save = await w.data2('value.prepareSave', { projectId: w.projectId });
  await commitWith(w, k2, save.ceremony!);
  // This browser reads K2's value back: not refused.
  const here = await unlock(w, k2);
  expect(here.ok && here.data.outcome).not.toBe('refused');
  // A fresh browser signs in with K2 and lists the publication, vouched by K2.
  const b = await secondBrowser(w);
  const there = await unlock(b, k2);
  expect(there.ok && there.data.outcome).toBe('merged');
  expect(await itemOf(b, zine.publicationId)).toBeDefined();
  expect(there.ok && there.data.vouchedBy).toBe(k2Id);
  // A value written to K2 opens only under K2's key: the same bytes served to a read of K1 are refused whole.
  const c = await secondBrowser(w);
  const moved = await unlock(c, k1, blobOf(k2));
  expect(moved.ok && moved.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, vouchedBy: null });
  expect(await list(c)).toEqual([]);
});

test('R2, review F4, unit 3: a read whose value is refused still sets the basis, so "Replace" can write, and a browser that holds no publication is not offered it (F9)', async () => {
  const { a, key, zine } = await author();
  const garbage = Buffer.from(crypto.getRandomValues(new Uint8Array(64))).toString('base64url');
  // A browser that holds nothing reads bytes it cannot take. There is nothing here to put in their place.
  const b = await secondBrowser(a);
  const refused = await unlock(b, key, garbage);
  expect(refused.ok && refused.data.outcome).toBe('refused');
  const empty = await b.call2('value.overwrite', { projectId: b.projectId });
  expect(!empty.ok && empty.error.diagnosticCode).toBe('nothing-held');
  // The writer's own browser reads the same bytes. The read is refused, it is still a read, and "Replace" then writes: no second "Refresh".
  const mine = await unlock(a, key, garbage);
  expect(mine.ok && mine.data.outcome).toBe('refused');
  expect(await copyOf(a)).toBe('ahead');
  await a.data2('value.overwrite', { projectId: a.projectId });
  const { ceremony } = await a.data2('value.prepareSave', { projectId: a.projectId });
  await commitWith(a, key, ceremony!);
  const c = await secondBrowser(a);
  await unlock(c, key);
  expect((await itemOf(c, zine.publicationId))!.log).toMatchObject({ size: 2 });
});

test('FV, review F6, unit 3: a new passkey’s first publish writes the value, after a read that found nothing, and a second device lists the entry with no mark', async () => {
  const a = await v2World();
  const key = a.authenticator;
  await readEmpty(a, key);
  const zine = await started(a, key, 'Zine', 'Z1');
  expect(identityBlob(a)).not.toBeNull();
  const b = await secondBrowser(a);
  await unlock(b, key);
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ size: 1, unsigned: null });
});

test('L2, review F7 restated for format 8: the passkey’s own value with its tag changed is refused whole, and moves no memory of names', async () => {
  // Under a MAC there is no second signature over the same bytes (review F7 is gone). The nearest bytes a provider can make
  // are the passkey's own value with its 32 tag bytes changed.
  const { a, key } = await author();
  const bytes = Uint8Array.from(Buffer.from(identityBlob(a)!, 'base64url'));
  expect(bytes[0]).toBe(8);
  for (let i = streamAt - 32; i < streamAt; i++) bytes[i] = bytes[i]! ^ 0xff;
  const before = await list(a);
  const merged = await unlock(a, key, Buffer.from(bytes).toString('base64url'));
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, lineage: 'unknown', vouchedBy: null });
  expect(await list(a)).toEqual(before);
  // The memory did not move: the honest value read again is still the one last seen.
  const again = await unlock(a, key);
  expect(again.ok && again.data.lineage).toBe('same');
});

test('T17, rule 2, the hazard at merge.ts `take({ ...p, authorization: null })`, unit 3: entries republished on top of a VOUCHED winner reach a third browser unsigned, and nothing else does', async () => {
  // T8 above makes the winner travel with its proof. Here it arrives vouched, which is the case where a spread of the
  // winner's row would carry its vouch onto the head this browser rebuilt (design review 32, attack 3).
  const { a, key, zine } = await author();
  const b = await secondBrowser(a);
  await unlock(b, key);
  // A publishes twice more. Its last write carries "Zine"'s head with no proof: after the switch, vouched.
  await publishNext2(a, key, zine.publicationId, 'Z3');
  await publishNext2(a, key, zine.publicationId, 'Z4');
  // B, without reading, publishes to "Zine" over the head it holds.
  const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'B1', markdown: '# B1\n\nB1.' });
  const params = { projectId: b.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' as const };
  const first = await b.data2('edition.prepare', params);
  const prepared = first.state === 'unsigned' ? await b.data2('edition.prepare', { ...params, acceptUnsigned: first.accept }) : first;
  if (prepared.state !== 'ready') throw new Error(`B could not prepare: ${prepared.state}`);
  await b.data2('edition.publish', { projectId: b.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: false });
  // B reads A's value: A's head wins the fork, and B's entry goes on top of it with no signature.
  const forked = await unlock(b, key);
  expect(forked.ok && forked.data.forks.map((f) => f.kept)).toEqual(['other-browser']);
  // The format carries standing only for a head: the head this browser rebuilt on top of the vouched winner is unsigned,
  // and coverage falls back to the proven base the winner's value carried (Z3), so Z4 is shown with B1. That is DESIGN
  // 32.4's stated "One cost": it errs toward showing. What must hold is that B1 is never covered.
  const here = (await itemOf(b, zine.publicationId))!.log!.unsigned;
  expect(here && here.entries.map((e) => e.title)).toEqual(['Z4', 'B1']);
  // B's next write is for another publication. Its value carries "Zine" as B holds it.
  await started(b, key, 'Other', 'O1');
  const c = await secondBrowser(a);
  await unlock(c, key);
  const unsigned = (await itemOf(c, zine.publicationId))!.log!.unsigned;
  expect(unsigned).not.toBeNull();
  expect(unsigned!.whole).toBe(false);
  // The same cost at the third browser; the laundering check is that B1 is unsigned here.
  expect(unsigned!.entries.map((e) => e.title)).toEqual(['Z4', 'B1']);
});

test('T18, rule 2, no laundering through a retired key (review, attack 9): what a since-retired passkey signed reaches the next browser unsigned (holds today, must keep holding)', async () => {
  const { w, k1, k1Id, k2 } = await twoKeys();
  await readEmpty(w, k1);
  const zine = await started(w, k1, 'Zine', 'Z1');
  await retire(w, k1Id);
  // The head K1 signed no longer counts here. This browser writes with K2, for another publication.
  await readEmpty(w, k2);
  await started(w, k2, 'Other', 'O1');
  expect(blobOf(k2)).not.toBeNull();
  const b = await secondBrowser(w);
  await unlock(b, k2);
  expect((await itemOf(b, zine.publicationId))!.log!.unsigned).toMatchObject({ whole: true });
});

test('T19, rule 2, unit 2: a head vouched through two passkeys is unsigned once either is retired', async () => {
  // `standingOf` is the one function that says what a head is, judged at each use (DESIGN 32.4, as 32.19 reads it: no generation).
  type History = { active: readonly string[] };
  type Held = { proof: { keyId: string } | null; vouched: { keys: readonly string[] } | null };
  const { standingOf } = (await import('../../src/v2/standing' as string)) as { standingOf(log: Held, history: History): 'proven' | 'vouched' | 'unsigned' };
  const [p1, p2] = ['key-1', 'key-2'];
  // P1 signed the head and its value vouched; P2's value relayed it, and the reader added P2 (the passkey it read).
  const relayed: Held = { proof: null, vouched: { keys: [p1, p2] } };
  expect(standingOf(relayed, { active: [p1, p2] })).toBe('vouched');
  // The voucher is retired after the relay; then the relay is. Either lowers it.
  expect(standingOf(relayed, { active: [p2] })).toBe('unsigned');
  expect(standingOf(relayed, { active: [p1] })).toBe('unsigned');
  // A proof by an active key counts, and stops with its key. Nothing held is unsigned.
  expect(standingOf({ proof: { keyId: p1 }, vouched: null }, { active: [p1] })).toBe('proven');
  expect(standingOf({ proof: { keyId: p1 }, vouched: null }, { active: [p2] })).toBe('unsigned');
  expect(standingOf({ proof: null, vouched: null }, { active: [p1] })).toBe('unsigned');
});

// ---- DESIGN 32.18 N1 and N4, 32.20: the session a write is prepared under, and the key a read derives ----

test('N1b, 32.18 N1: a commit after the session was replaced by another read, or ended, is session-changed', async () => {
  const { a, key, zine } = await author();
  // ceremony.commit: a save prepared under one session, then the host reads again (a new session) before the commit.
  const save = await a.data2('value.prepareSave', { projectId: a.projectId });
  await unlock(a, key);
  const replaced = await a.call2('ceremony.commit', { projectId: a.projectId, ceremonyId: save.ceremony!.ceremonyId, proof: null, written: true });
  expect(!replaced.ok && replaced.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'session-changed' });
  // The same, with the session ended (signed out, or its read stopped counting) between the prepare and the commit.
  const sign = await a.data2('value.prepareSave', { projectId: a.projectId });
  a.session.end();
  const ended = await a.call2('ceremony.commit', { projectId: a.projectId, ceremonyId: sign.ceremony!.ceremonyId, proof: null, written: true });
  expect(!ended.ok && ended.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'session-changed' });
  // edition.publish: a publish prepared under one session and committed under another.
  await unlock(a, key);
  const revision = (await a.data2('publisher.read', { projectId: a.projectId })).projectRevision;
  const { draft } = await a.data2('draft.create', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'Z3', markdown: '# Z3\n\nZ3.' });
  const prepared = await ready2(a, draft.id);
  await unlock(a, key);
  const params = { projectId: a.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(key, prepared.ceremony), written: true };
  const publish = await a.call2('edition.publish', params);
  expect(!publish.ok && publish.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'session-changed' });
  // Nothing was committed: the entry is not here.
  expect((await itemOf(a, zine.publicationId))!.log).toMatchObject({ size: 2 });
});

test('N1b, MP2-228: a committed write is named before the tap as the sealed value is, so reading it back is the value last seen', async () => {
  const { a, key, zine } = await author();
  await publishNext2(a, key, zine.publicationId, 'Z3');
  const back = await unlock(a, key);
  expect(back.ok && back.data).toMatchObject({ outcome: 'nothing-new', lineage: 'same', vouchedBy: (await activeKeys(a))[0] });
});

test('N4a, 32.18 N4: a write is prepared only under a snapshot for the passkey it writes; a snapshot for another passkey is read-needed', async () => {
  const { w, k1, k2 } = await twoKeys();
  await readEmpty(w, k1);
  const zine = await started(w, k1, 'Zine', 'Z1');
  // The host's session now names K2. A publish signs with K1 and writes K1's value, which this session did not read.
  await readEmpty(w, k2);
  const revision = (await w.data2('publisher.read', { projectId: w.projectId })).projectRevision;
  const { draft } = await w.data2('draft.create', { projectId: w.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'Z2', markdown: '# Z2\n\nZ2.' });
  const prepared = await w.call2('edition.prepare', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
  expect(!prepared.ok && prepared.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'read-needed' });
  for (const other of [await w.call2('publication.prepareSign', { projectId: w.projectId, publicationId: zine.publicationId }), await w.call2('publication.prepareClose', { projectId: w.projectId, publicationId: zine.publicationId })])
    expect(!other.ok && other.error.diagnosticCode).toBe('read-needed');
});

test('32.20 T-K7 at core: a device whose PRF gives another key for the same passkey takes nothing, lists nothing, and the first device’s value is unchanged', async () => {
  const { a, key, zine } = await author();
  const value = identityBlob(a);
  const b = await secondBrowser(a);
  const merged = await b.session.read(credentialOf(key), value, 'other device');
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, vouchedBy: null });
  expect(await list(b)).toEqual([]);
  expect(await copyOf(b)).toBe('ahead');
  // What the passkey holds is the first device's, and it still reads it as its own.
  expect(identityBlob(a)).toBe(value);
  const mine = await unlock(a, key);
  expect(mine.ok && mine.data.outcome).toBe('nothing-new');
  expect(await itemOf(a, zine.publicationId)).toBeDefined();
});

test('32.19 part 4: a browser whose host never read the passkey holds no key, so a bare value.merge of an honest value is no-key and changes nothing', async () => {
  const { a } = await author();
  const b = await secondBrowser(a);
  const before = await copyOf(b);
  const merged = await bareMerge(b, identityBlob(a));
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'no-key', added: 0, lineage: 'unknown', vouchedBy: null });
  expect(await list(b)).toEqual([]);
  expect(await copyOf(b)).toBe(before);
});
