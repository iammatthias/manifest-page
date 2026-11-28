// SYNTHETIC keys: see ./support.ts and ../software-credentials.ts. A publisher founded as Studio's
// gate founds it, with an epoch 0 that carries no approval (DESIGN 24.12), adds a second identity
// passkey and saves the value to it, signs with either key, and retires the founding key: the heads
// that key signed count as unsigned everywhere the newer key history reaches (27.11).
// SYNTHETIC PRF: each software credential has its own synthetic PRF output (./session.ts), so the second passkey's value
// is sealed under its own key, written only after a host read of that passkey (MP2-227, DESIGN 32.19 part 7), and read
// back by a host read of that same passkey. Nothing here is device evidence.
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url, keyIdOf, recordHash } from '@manifest/protocol';
import { softwareCredentials } from '../software-credentials';
import { accepting, blobOf, commitWith, identityBlob, keyValue, opened, publishNext2, readable, readPasskey, secondBrowser, v2World, type World2 } from './support';
import { merge, sealedBy } from './trust-support';

async function setup() {
  const credentials = softwareCredentials();
  const w = await v2World({ host: { credentials: credentials.port } });
  await credentials.adopt(w.authenticator);
  return { w, credentials, foundingKeyId: await keyIdOf(w.authenticator.publicKey) };
}

async function guard(w: World2) {
  const read = await w.data('publisher.read', { projectId: w.projectId });
  return { projectId: w.projectId, publisherId: w.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash };
}

/**
 * A browser that signs in again with `bytes` read from the passkey `credentialId`: as Studio's gate does, it founds
 * the publisher and stores the value's later epochs before the merge, so it holds that key history.
 */
async function signedInAgain(w: World2, bytes: string | null, credentialId: string) {
  const c = await secondBrowser(w);
  for (const certificate of (await opened(bytes, credentialId)).authorityChain.slice(1)) {
    const { publisher, projectRevision } = await c.data2('publisher.read', { projectId: c.projectId });
    const committed = await c.store.commitAuthority(c.projectId, { expectedRevision: projectRevision, expectedAuthorityHash: publisher!.selectedAuthorityHash, authority: { hash: await recordHash(certificate.body), certificate }, credentials: publisher!.credentials, clearPending: false });
    if (committed.kind !== 'ok') throw new Error('could not store the later epoch');
  }
  return c;
}

const approvalsOf = (certificate: { approvals: Array<{ purpose: string; keyId: string }> }) => certificate.approvals.map((a) => [a.purpose, a.keyId]);

/** A second identity passkey at epoch 1, approved by the founding key. */
async function added(w: World2, foundingKeyId: string) {
  const result = await w.call('publisher.addCredential', { ...(await guard(w)), label: 'Phone' });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  const chain = result.data.authorityChain;
  const fresh = chain[1]!.body.activeKeys.find((k) => k.keyId !== foundingKeyId)!;
  return { chain, fresh };
}

describe('a second identity passkey on a publisher whose epoch 0 has no approval', () => {
  test('is added at epoch 1 with the founding key’s approval; Save writes the whole value to it, and the copy of the founding key goes stale', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    const zine = await w.publication('Zine');
    const { published } = await publishNext2(w, w.authenticator, zine.publicationId, 'Z1');
    expect((await w.data2('identity.read', { projectId: w.projectId })).passkey).toBe('current');
    const { chain, fresh } = await added(w, foundingKeyId);
    expect(chain[0]!.approvals).toEqual([]);
    expect(approvalsOf(chain[1]!)).toEqual([
      ['authority', foundingKeyId],
      ['key-accept', fresh.keyId],
    ]);
    // The founding passkey's value lacks epoch 1 until it is written again.
    expect((await w.data2('identity.read', { projectId: w.projectId })).passkey).toBe('stale');
    // The link under the same head now carries both epochs and still verifies.
    const exported = await w.data2('link.export', { projectId: w.projectId, publicationId: zine.publicationId, editionId: published.editionId, outputFormat: 'url' });
    expect((await readable(exported.url!)).link.authorityChain).toEqual(chain);

    // "Save to new passkey": one get() on the new passkey alone that writes the whole value and signs nothing. It follows
    // the host's read of the new passkey, which holds nothing yet (MP2-227).
    const newKey = credentials.device(fresh.keyId)!;
    await readPasskey(w, newKey);
    const { ceremony } = await w.data2('value.prepareSave', { projectId: w.projectId, credentialId: fresh.credentialId });
    expect(ceremony).toMatchObject({ kind: 'save', publicationId: null, credentialId: fresh.credentialId, input: null });
    const saved = await commitWith(w, w.authenticator, ceremony!);
    // A write to another passkey leaves this one's copy as it was.
    expect(saved).toMatchObject({ kind: 'save', passkey: 'stale' });
    const onNew = await keyValue(newKey);
    expect(onNew.authorityChain).toEqual(chain);
    expect(onNew.publications.map((p) => p.publication.publication.publicationId)).toEqual([zine.publicationId]);
    // Not an identity passkey: refused.
    expect(await w.error2('value.prepareSave', { projectId: w.projectId, credentialId: encodeBase64Url(new Uint8Array(16).fill(7)) })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'key-not-active' });
  });

  test('retiring the founding key: its heads count as unsigned, are signed again by the remaining key, and another browser that reads the newer value drops its proofs too', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    const zine = await w.publication('Zine');
    const notes = await w.publication('Notes');
    const z1 = (await publishNext2(w, w.authenticator, zine.publicationId, 'Z1')).published;
    await publishNext2(w, w.authenticator, notes.publicationId, 'N1');
    // B reads the value before the retirement: Zine's proof by the founding key comes with it.
    const b = await secondBrowser(w);
    const before = identityBlob(w);
    await merge(b, before);
    expect((await b.data2('identity.read', { projectId: b.projectId })).unsigned).toEqual([notes.publicationId]);

    const { fresh } = await added(w, foundingKeyId);
    const retired = await w.call('publisher.retireCredential', { ...(await guard(w)), keyId: foundingKeyId });
    if (!retired.ok) throw new Error(JSON.stringify(retired.error));
    expect(retired.data.authorityChain.at(-1)!.body.activeKeys.map((k) => k.keyId)).toEqual([fresh.keyId]);

    // Here: no head counts as signed, so no link is made under a key history that retired its signer.
    expect((await w.data2('identity.read', { projectId: w.projectId })).unsigned.sort()).toEqual([zine.publicationId, notes.publicationId].sort());
    expect(await w.error2('link.export', { projectId: w.projectId, publicationId: zine.publicationId, editionId: z1.editionId, outputFormat: 'url' })).toMatchObject({ diagnosticCode: 'head-unsigned' });
    // A value older than the retirement brings the founding key's proofs back: they are dropped, and this browser's newer key
    // history makes the copy stale. Read from the founding passkey it is refused whole (its own test below); here a party that
    // holds the remaining passkey's key writes its body there (32.19 part 6, `sealedBy`), the one path that still brings it.
    const old = await sealedBy(fresh.credentialId, await opened(before, encodeBase64Url(w.authenticator.credentialId)));
    const oldRead = await w.session.read(fresh.credentialId, old);
    expect(oldRead.ok && oldRead.data).toMatchObject({ passkey: 'stale' });
    expect((await w.data2('identity.read', { projectId: w.projectId })).unsigned).toHaveLength(2);

    // Save, by the key this browser now signs with: the value carries no proof by the retired key. It follows the host's
    // read of the new passkey, which holds nothing yet (MP2-227).
    const newKey = credentials.device(fresh.keyId)!;
    await readPasskey(w, newKey);
    const save = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!;
    expect(save).toMatchObject({ kind: 'save', credentialId: fresh.credentialId });
    await commitWith(w, newKey, save);
    expect((await keyValue(newKey)).publications.map((p) => p.proof)).toEqual([null, null]);
    // B signs with the founding key, which the newer history retires: B does not take it, and its copy is ahead (29.5).
    // B's host reads the new passkey, the one the value is on (32.19 part 7).
    expect(await readPasskey(b, newKey).then((r) => r.ok && r.data)).toMatchObject({ keyHistory: 'retires-this-key', histories: null, passkey: 'ahead' });
    expect(await b.data2('identity.read', { projectId: b.projectId })).toMatchObject({ passkey: 'ahead', unread: 'retires-this-key' });
    expect((await b.data2('publisher.read', { projectId: b.projectId })).selectedAuthorityChain).toHaveLength(1);
    // Signed in again, C holds the whole key history, and the founding key's Zine proof counts for nothing.
    const c = await signedInAgain(w, blobOf(newKey), fresh.credentialId);
    expect(await readPasskey(c, newKey).then((r) => r.ok && r.data)).toMatchObject({ keyHistory: 'same', passkey: 'current' });
    expect((await c.data2('publisher.read', { projectId: c.projectId })).selectedAuthorityChain).toHaveLength(3);
    expect((await c.data2('identity.read', { projectId: c.projectId })).unsigned.sort()).toEqual([zine.publicationId, notes.publicationId].sort());

    // One prompt by the remaining key signs Zine again and writes the value, under the whole key history. No proof here counts
    // any more, so the whole publication is shown as unsigned and accepted first (29.3 item 4).
    const signing = accepting(w);
    const { ceremony } = await signing.data2('publication.prepareSign', { projectId: w.projectId, publicationId: zine.publicationId });
    expect(signing.shown).toEqual([{ whole: true, entries: [], settings: [], look: [], deleted: [] }]);
    expect(ceremony).toMatchObject({ credentialId: fresh.credentialId, input: { keyId: fresh.keyId } });
    await commitWith(w, newKey, ceremony!);
    const link = await readable((await w.data2('link.export', { projectId: w.projectId, publicationId: zine.publicationId, editionId: z1.editionId, outputFormat: 'url' })).url!);
    expect([link.signer.keyId, link.link.authorityChain.length]).toEqual([fresh.keyId, 3]);
    // Signing Notes too writes a value that carries the new key's Zine proof, and C takes it.
    const notesSign = (await signing.data2('publication.prepareSign', { projectId: w.projectId, publicationId: notes.publicationId })).ceremony!;
    await commitWith(w, newKey, notesSign);
    expect(await readPasskey(c, newKey).then((r) => r.ok && r.data)).toMatchObject({ keyHistory: 'same', passkey: 'current' });
    expect((await c.data2('identity.read', { projectId: c.projectId })).unsigned).toEqual([notes.publicationId]);
    const fromC = await readable((await c.data2('link.export', { projectId: c.projectId, publicationId: zine.publicationId, editionId: z1.editionId, outputFormat: 'url' })).url!);
    expect(fromC.signer.keyId).toBe(fresh.keyId);
  });

  test('after retiring the founding key, the value the founding passkey still holds is refused whole as passkey-retired, brings none of its proofs back, and the remaining passkey is still saved to', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    const zine = await w.publication('Zine');
    const notes = await w.publication('Notes');
    await publishNext2(w, w.authenticator, zine.publicationId, 'Z1');
    await publishNext2(w, w.authenticator, notes.publicationId, 'N1');
    const before = identityBlob(w);
    const { fresh } = await added(w, foundingKeyId);
    const retired = await w.call('publisher.retireCredential', { ...(await guard(w)), keyId: foundingKeyId });
    if (!retired.ok) throw new Error(JSON.stringify(retired.error));
    // A value older than the retirement would bring the founding key's proofs back. It sits on the founding passkey, so the
    // host reads that passkey for it, and the passkey read is retired here: the value is refused whole and none of its
    // proofs is taken (32.19 part 1, step 6, `passkey-retired`; before format 8 it was merged with its proofs dropped and
    // the copy went stale).
    const old = await w.session.read(encodeBase64Url(w.authenticator.credentialId), before);
    expect(old.ok && old.data).toMatchObject({ outcome: 'refused', reason: 'passkey-retired', added: 0, changed: 0 });
    expect((await w.data2('identity.read', { projectId: w.projectId })).unsigned).toHaveLength(2);
    // The remaining passkey holds nothing, and its host read is `empty`, which may be written (32.20, the rule's table). What
    // could not be read is on the retired passkey, which no write here replaces, so the save to the remaining one is offered.
    const newKey = credentials.device(fresh.keyId)!;
    await readPasskey(w, newKey);
    const save = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony;
    // OPEN: a read of ANOTHER passkey (here the retired one) that is refused `passkey-retired` sets this browser's one copy state `ahead` (merge-value.ts `refused`), and a later empty read of the remaining passkey keeps it, so `sessionFor` offers no save to the passkey this browser signs with. Should a refusal of a value read from a passkey other than the one this browser signs with leave the copy state as it was (32.20's table lets an `empty` read be written; MP2-202 guards only bytes that could not be read), or is `ahead` per passkey? The design does not say.
    expect(save).toMatchObject({ kind: 'save', credentialId: fresh.credentialId });
    await commitWith(w, newKey, save!);
    expect((await keyValue(newKey)).publications.map((p) => p.proof)).toEqual([null, null]);
  });

  test('a publication closed by a key retired since stays closed: another browser that never read the close takes it from a later value (MP2-196)', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    const zine = await w.publication('Zine');
    const notes = await w.publication('Notes');
    await publishNext2(w, w.authenticator, zine.publicationId, 'Z1');
    await publishNext2(w, w.authenticator, notes.publicationId, 'N1');
    // B reads before the close, and holds Notes.
    const b = await secondBrowser(w);
    await merge(b, identityBlob(w));
    const titles = async (x: { data2: typeof b.data2; projectId: string }) => (await x.data2('publication.list', { projectId: x.projectId, cursor: null, limit: 50 })).items.map((i) => i.title);
    expect((await titles(b)).sort()).toEqual(['Notes', 'Zine']);

    // The founding key closes Notes, then a second passkey is added and the founding key retired.
    const closing = (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: notes.publicationId })).ceremony!;
    await commitWith(w, w.authenticator, closing);
    const { fresh } = await added(w, foundingKeyId);
    const retired = await w.call('publisher.retireCredential', { ...(await guard(w)), keyId: foundingKeyId });
    if (!retired.ok) throw new Error(JSON.stringify(retired.error));

    // The remaining key saves, after the host's read of it (MP2-227): the value carries the close by the retired key, and Notes stays out of it.
    const newKey = credentials.device(fresh.keyId)!;
    await readPasskey(w, newKey);
    const save = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!;
    await commitWith(w, newKey, save);
    const value = await keyValue(newKey);
    expect(value.closed.map((c) => [c.publicationId, c.proof.keyId])).toEqual([[notes.publicationId, foundingKeyId]]);
    expect(value.authorityChain.at(-1)!.body.activeKeys.map((k) => k.keyId)).toEqual([fresh.keyId]);
    expect(await titles(w)).toEqual(['Zine']);

    // B signs with the founding key: it does not take the history that retires it (29.5), but takes the close, which
    // that key signed while B's history holds it active. Retiring the key did not bring Notes back.
    expect(await readPasskey(b, newKey).then((r) => r.ok && r.data)).toMatchObject({ keyHistory: 'retires-this-key', closed: 1, passkey: 'ahead' });
    expect(await titles(b)).toEqual(['Zine']);
  });
});
