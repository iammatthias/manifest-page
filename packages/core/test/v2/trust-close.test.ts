// Saves release review finding M1. SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per
// software credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony.
//
// Format 8 (DESIGN 32.19, 32.20): a close planted on K2's value by a party without K2's key fails the tag and is refused
// whole. The close rules are reached through `sealedBy`: a holder of K2's key writes the value with K1's close in it
// (32.19 part 6), and this browser reads K2.
import { expect, test } from 'bun:test';
import { beginAuthorityTransition, completeAuthorityTransition, encodeBase64Url, type WebAuthnProof } from '@manifest/protocol';
import type { Value } from '@manifest/protocol/v2';
import { PROFILE } from '../software-authenticator';
import { blobOf, blobs, closeCommitmentOf, commitWith, opened, keyValue, preparedValue, readPasskey } from './support';
import { activeKeys, merge, provided, retire, sealedBy, started, titles, twoKeys, type Browser } from './trust-support';

type Key = Awaited<ReturnType<typeof twoKeys>>['k2'];
const credentialOf = (key: Key) => encodeBase64Url(key.credentialId);
/** The host's read of the passkey `key`, which returned `bytes`. */
const readOn = (b: Browser, key: Key, bytes: string) => b.session.read(credentialOf(key), bytes);
/**
 * `value` under the key history `chain`: each head's `vouchers` (indices into the last epoch's active keys, DESIGN 32.4)
 * re-indexed to the same keys in `chain`'s last epoch, dropping keys it does not keep active. What an honest writer
 * holding `chain` writes for the same heads.
 */
function underChain<V extends Value>(value: V, chain: V['authorityChain']): V {
  const was = value.authorityChain.at(-1)!.body.activeKeys.map((k) => k.keyId);
  const now = chain.at(-1)!.body.activeKeys.map((k) => k.keyId);
  const publications = value.publications.map((p) => {
    const kept = (p.vouchers ?? []).map((i) => now.indexOf(was[i]!)).filter((i) => i >= 0).sort((x, y) => x - y);
    return { ...p, vouchers: p.vouchers === null || kept.length === 0 ? null : kept };
  });
  return { ...value, authorityChain: chain, publications };
}
/** What `value.merge` answers for a value refused whole: nothing taken. */
const refusedWhole = { outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, passkey: 'ahead' };

/** K1 founds, K2 joins, K1 is retired. K1's holder then signs a close of Notes and puts it in a value. */
async function retiredKeyCloses() {
  const { w, k1, k1Id, k2 } = await twoKeys();
  await started(w, k1, 'Zine', 'Z1');
  const notes = await started(w, k1, 'Notes', 'N1');
  await retire(w, k1Id);
  const { projectRevision } = await w.data2('publisher.read', { projectId: w.projectId });
  const { draft } = await w.data2('draft.create', { projectId: w.projectId, publicationId: notes.publicationId, expectedRevision: projectRevision, title: 'Unpublished', markdown: '# Unpublished\n\nHours of work.' });
  // K2's first save follows the host's read of K2, which holds nothing yet (DESIGN 32.16, MP2-227).
  await readPasskey(w, k2);
  const { ceremony } = await w.data2('value.prepareSave', { projectId: w.projectId });
  await commitWith(w, k2, ceremony!);
  const honest = await keyValue(k2);
  const nonce = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const proof = await k1.prove({ purpose: 'publication-close', commitmentHash: await closeCommitmentOf(w, notes.publicationId), keyId: k1Id, nonce } as never);
  const body = {
    ...honest,
    publications: honest.publications.filter((p) => p.publication.publication.publicationId !== notes.publicationId),
    content: [],
    closed: [{ publicationId: notes.publicationId, proof: proof as never }],
  };
  // `hostile`: planted on K2's value with no key (refused whole). `keyHeld`: sealed by a holder of K2's key.
  return { w, k2, k1Id, draftId: draft.id, hostile: await provided(blobOf(k2)!, body), keyHeld: await sealedBy(credentialOf(k2), body) };
}

test('M1 setup: K1 is retired in this browser, which lists Notes and its draft', async () => {
  const { w, k1Id, draftId } = await retiredKeyCloses();
  expect(await activeKeys(w)).not.toContain(k1Id);
  expect(await titles(w)).toEqual(['Notes', 'Zine']);
  expect((await w.call2('draft.read', { projectId: w.projectId, draftId })).ok).toBe(true);
});

test('M1: a close planted with no key is refused whole and removes nothing', async () => {
  // Format 8: the planted close fails the tag (rule 2). The sealedBy test below keeps the retired-key rule.
  const { w, k2, draftId, hostile } = await retiredKeyCloses();
  const merged = await readOn(w, k2, hostile);
  expect(merged.ok && merged.data).toMatchObject(refusedWhole);
  expect({ titles: await titles(w), draft: (await w.call2('draft.read', { projectId: w.projectId, draftId })).ok }).toEqual({ titles: ['Notes', 'Zine'], draft: true });
});

test('M1, through a key holder (sealedBy): a close signed by a key retired in this browser’s history removes nothing', async () => {
  const { w, k2, draftId, keyHeld } = await retiredKeyCloses();
  const merged = await readOn(w, k2, keyHeld);
  expect(merged.ok && merged.data.outcome).not.toBe('refused');
  expect({ titles: await titles(w), draft: (await w.call2('draft.read', { projectId: w.projectId, draftId })).ok }).toEqual({ titles: ['Notes', 'Zine'], draft: true });
});

/** K2 signs an epoch after `chain` that retires K1: the honest retirement, made on another device. */
async function retiring(chain: Awaited<ReturnType<typeof opened>>['authorityChain'], publisher: Awaited<ReturnType<typeof opened>>['publisher'], k2: Awaited<ReturnType<typeof twoKeys>>['k2'], k2Id: string, k1Id: string) {
  const history = { publisher, chain };
  const pending = await beginAuthorityTransition(history, { authorizer: k2Id, add: [], retire: [k1Id], createdAt: new Date().toISOString(), profile: PROFILE, epochZeroApproval: 'optional' });
  const proofs: WebAuthnProof[] = [];
  for (const request of pending.requests) proofs.push(await k2.prove(request));
  return (await completeAuthorityTransition(history, pending, proofs, PROFILE, { epochZeroApproval: 'optional' })).chain;
}

test('M1, planted with no key: a close of another key put in K2’s value is refused whole, and nothing is closed', async () => {
  // Format 8: the planted close fails the tag (rule 2). The sealedBy test below keeps the rule about a later retirement.
  const { w, k1, k1Id, k2, k2Id } = await twoKeys();
  if ((await w.store.preferCredential(w.projectId, k2Id)).kind !== 'ok') throw new Error('could not prefer K2');
  await readPasskey(w, k2);
  await started(w, k2, 'Zine', 'Z1');
  const notes = await started(w, k2, 'Notes', 'N1');
  const honest = await keyValue(k2);
  const nonce = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const proof = await k1.prove({ purpose: 'publication-close', commitmentHash: await closeCommitmentOf(w, notes.publicationId), keyId: k1Id, nonce } as never);
  const without = { ...honest, content: [], publications: honest.publications.filter((p) => p.publication.publication.publicationId !== notes.publicationId) };
  expect(await readOn(w, k2, await provided(blobOf(k2)!, { ...without, closed: [{ publicationId: notes.publicationId, proof: proof as never }] }))).toMatchObject({ ok: true, data: { ...refusedWhole, closed: 0 } });
  expect(await titles(w)).toEqual(['Notes', 'Zine']);
});

test('M1, through a key holder (sealedBy): a close taken by a key a later history retires is dropped; Save does not sign it, and the publication returns from a value that lists it', async () => {
  const { w, k1, k1Id, k2, k2Id } = await twoKeys();
  if ((await w.store.preferCredential(w.projectId, k2Id)).kind !== 'ok') throw new Error('could not prefer K2');
  // This browser signs and writes with K2, so the host reads K2 first (DESIGN 32.16, MP2-227).
  await readPasskey(w, k2);
  await started(w, k2, 'Zine', 'Z1');
  const notes = await started(w, k2, 'Notes', 'N1');
  const honest = await keyValue(k2);
  // One epoch behind the retirement, this browser takes K1's close of Notes: K1 is still active in its history.
  const nonce = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const proof = await k1.prove({ purpose: 'publication-close', commitmentHash: await closeCommitmentOf(w, notes.publicationId), keyId: k1Id, nonce } as never);
  const without = (value: typeof honest) => ({ ...value, content: [], publications: value.publications.filter((p) => p.publication.publication.publicationId !== notes.publicationId) });
  const k2Id64 = credentialOf(k2);
  expect(await readOn(w, k2, await sealedBy(k2Id64, { ...without(honest), closed: [{ publicationId: notes.publicationId, proof: proof as never }] }))).toMatchObject({ ok: true, data: { closed: 1 } });
  expect(await titles(w)).toEqual(['Zine']);
  // The honest retirement of K1 arrives, in a value that does not list Notes: the close stops counting and is dropped.
  const chain = await retiring(honest.authorityChain, honest.publisher, k2, k2Id, k1Id);
  expect(await readOn(w, k2, await sealedBy(k2Id64, underChain(without(honest), chain)))).toMatchObject({ ok: true, data: { keyHistory: 'taken' } });
  const { ceremony } = await w.data2('value.prepareSave', { projectId: w.projectId });
  expect({ kind: ceremony!.kind, closed: (await preparedValue(w, ceremony!)).closed }).toEqual({ kind: 'save', closed: [] });
  // A value that still lists Notes brings it back.
  expect(await readOn(w, k2, await sealedBy(k2Id64, underChain(honest, chain)))).toMatchObject({ ok: true, data: { added: 1 } });
  expect(await titles(w)).toEqual(['Notes', 'Zine']);
});

test('M1: a close made here waits once its key is retired; Save signs it again with the key this browser signs with, and the next value carries that proof', async () => {
  const { w, k1, k1Id, k2, k2Id } = await twoKeys();
  await started(w, k1, 'Zine', 'Z1');
  const notes = await started(w, k1, 'Notes', 'N1');
  await commitWith(w, k1, (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: notes.publicationId })).ceremony!);
  await retire(w, k1Id);
  // The close is signed again with K2 and written to K2, so the host reads K2 first (DESIGN 32.16, MP2-227).
  await readPasskey(w, k2);
  const waiting = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!;
  expect(waiting).toMatchObject({ kind: 'close', publicationId: notes.publicationId, input: { purpose: 'publication-close', commitmentHash: await closeCommitmentOf(w, notes.publicationId), keyId: k2Id } });
  await commitWith(w, k2, waiting);
  const save = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!;
  expect(save.kind).toBe('save');
  await commitWith(w, k2, save);
  expect((await opened(blobs.get(save.credentialId)!, save.credentialId)).closed.map((c) => [c.publicationId, c.proof.keyId])).toEqual([[notes.publicationId, k2Id]]);
  expect(await titles(w)).toEqual(['Zine']);
});
