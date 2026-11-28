// Saves release review findings M2 and M8. SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per
// software credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony.
//
// Format 8 (DESIGN 32.19, 32.20): a key history planted behind an honest envelope by a party with no key fails the tag
// and is refused whole, so a provider can no longer swap epoch 0 (M8) or hand over a forked history. The key-history
// rules are reached through `sealedBy`: K1's holder writes K1's own value with that history (32.19 part 6), and this
// browser reads K1, which is still active here.
import { expect, test } from 'bun:test';
import { beginAuthorityTransition, completeAuthorityTransition, encodeBase64Url, keyIdOf, type WebAuthnProof } from '@manifest/protocol';
import type { Value } from '@manifest/protocol/v2';
import { PROFILE, softwareAuthenticator } from '../software-authenticator';
import { blobOf, commitWith, identityBlob, opened, preparedValue, publishNext2, readPasskey, secondBrowser, v2World, identityValue, keyValue } from './support';
import { activeKeys, copyOf, list, merge, provided, sealedBy, started, twoKeys } from './trust-support';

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

/**
 * A browser at epoch 1 (K1 and K2 active) that signs with K2. The holder of K1 signs a competing
 * epoch 2 that retires K2 and adds its own K3, and hands the browser a value with that history.
 */
async function forkedHistory() {
  const { w, k1, k1Id, k2, k2Id } = await twoKeys();
  await started(w, k1, 'Zine', 'Z1');
  const preferred = await w.store.preferCredential(w.projectId, k2Id);
  if (preferred.kind !== 'ok') throw new Error('could not prefer K2');
  // K2's first save follows the host's read of K2, which holds nothing yet (DESIGN 32.16, MP2-227).
  await readPasskey(w, k2);
  const { ceremony } = await w.data2('value.prepareSave', { projectId: w.projectId });
  await commitWith(w, k2, ceremony!);
  const honest = await keyValue(k2);
  const k3 = await softwareAuthenticator();
  const k3Id = await keyIdOf(k3.publicKey);
  const history = { publisher: honest.publisher, chain: honest.authorityChain };
  const k3Key = { keyId: k3Id, credentialId: encodeBase64Url(k3.credentialId), publicKey: k3.publicKey };
  const pending = await beginAuthorityTransition(history, { authorizer: k1Id, add: [k3Key], retire: [k2Id], createdAt: new Date().toISOString(), profile: PROFILE, epochZeroApproval: 'optional' });
  const proofs: WebAuthnProof[] = [];
  for (const request of pending.requests) proofs.push(await (request.keyId === k1Id ? k1 : k3).prove(request));
  const forked = await completeAuthorityTransition(history, pending, proofs, PROFILE, { epochZeroApproval: 'optional' });
  const body = underChain(honest, forked.chain);
  // `hostile`: planted on K1's passkey with no key (refused whole). `keyHeld`: K1's holder seals it under K1's key.
  // This browser's next read is of K1, the passkey both are on.
  return { w, k1Id, k2, k2Id, k3Id, signsWith: ceremony!.credentialId, hostile: await provided(identityBlob(w)!, body), keyHeld: await sealedBy(encodeBase64Url(w.authenticator.credentialId), body) };
}

test('M2 setup: the browser signs with K2, and K1 and K2 are active', async () => {
  const { w, k1Id, k2, k2Id, signsWith } = await forkedHistory();
  expect(signsWith).toBe(encodeBase64Url(k2.credentialId));
  expect((await activeKeys(w)).sort()).toEqual([k1Id, k2Id].sort());
});

test('M2: a longer key history planted with no key is refused whole and not adopted', async () => {
  // Format 8: the planted history fails the tag (rule 2). The sealedBy tests keep the rule about retiring this browser's key.
  const { w, k1Id, k2Id, hostile } = await forkedHistory();
  const merged = await merge(w, hostile);
  expect(merged.ok && merged.data).toMatchObject(refusedWhole);
  expect((await activeKeys(w)).sort()).toEqual([k1Id, k2Id].sort());
});

test('M2, through a key holder (sealedBy): a longer key history that retires this browser’s own signing key is not adopted', async () => {
  const { w, k1Id, k2Id, keyHeld } = await forkedHistory();
  await merge(w, keyHeld);
  expect((await activeKeys(w)).sort()).toEqual([k1Id, k2Id].sort());
});

/** Browser B holds A1 and A2. A value carries A3 under a bare epoch 0 whose only change is its createdAt. */
async function epochZeroRedated() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  await publishNext2(a, a.authenticator, zine.publicationId, 'A3');
  const next = await identityValue(a);
  const epoch0 = next.authorityChain[0]!;
  const body = { ...next, publications: next.publications.map((p) => ({ ...p, base: null })), authorityChain: [{ ...epoch0, body: { ...epoch0.body, createdAt: '2001-01-01T00:00:00.000Z' } }] };
  // `hostile`: the provider's swap, behind the honest envelope with no key. `keyHeld`: the same, sealed by the key's holder.
  return { b, hostile: await provided(identityBlob(a)!, body), keyHeld: await sealedBy(encodeBase64Url(a.authenticator.credentialId), body), chain: next.authorityChain };
}

test('M8 setup: B is current, and the value differs only in a bare epoch 0’s createdAt', async () => {
  const { b, chain } = await epochZeroRedated();
  expect(chain).toHaveLength(1);
  expect(chain[0]!.approvals).toEqual([]);
  expect(await copyOf(b)).toBe('current');
});

test('M8: a provider can no longer swap a bare epoch 0: one that differs only in its createdAt is refused whole', async () => {
  // Rule 4: the epoch 0 is under the tag, so the provider's re-dated copy fails it (DESIGN 32.19 part 1). Was: the copy is not ahead.
  const { b, hostile } = await epochZeroRedated();
  const before = await list(b);
  const merged = await merge(b, hostile);
  expect(merged.ok && merged.data).toMatchObject(refusedWhole);
  expect(await list(b)).toEqual(before);
});

test('M8, through a key holder (sealedBy): a bare epoch 0 that differs only in its createdAt is a diverged history, refused with both lists', async () => {
  // Rule 4, and DESIGN 32.18 N5: epoch 0 is compared by its whole body, `createdAt` included, so the re-dated epoch 0
  // under a valid tag is a divergence that reaches the choice of 29.5, not the same history. Was (release review M8's
  // first fix, which N5 replaced): the copy is not ahead and a save is offered.
  const { b, keyHeld } = await epochZeroRedated();
  const before = await list(b);
  const merged = await merge(b, keyHeld);
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'diverged', keyHistory: 'diverged', added: 0, changed: 0 });
  expect(await list(b)).toEqual(before);
});

/** An epoch after `chain`'s last, signed by K1, adding a new key K3 and retiring `retire`. */
async function nextEpoch(honest: Awaited<ReturnType<typeof opened>>, chain: typeof honest.authorityChain, k1: Awaited<ReturnType<typeof twoKeys>>['k1'], k1Id: string, retire: string[]) {
  const k3 = await softwareAuthenticator();
  const k3Id = await keyIdOf(k3.publicKey);
  const history = { publisher: honest.publisher, chain };
  const k3Key = { keyId: k3Id, credentialId: encodeBase64Url(k3.credentialId), publicKey: k3.publicKey };
  const pending = await beginAuthorityTransition(history, { authorizer: k1Id, add: [k3Key], retire, createdAt: new Date().toISOString(), profile: PROFILE, epochZeroApproval: 'optional' });
  const proofs: WebAuthnProof[] = [];
  for (const request of pending.requests) proofs.push(await (request.keyId === k1Id ? k1 : k3).prove(request));
  return { chain: (await completeAuthorityTransition(history, pending, proofs, PROFILE, { epochZeroApproval: 'optional' })).chain, k3Id };
}

test('M2, through a key holder (sealedBy): a longer key history that keeps this browser’s signing key active is taken', async () => {
  const { w, k1, k1Id, k2Id } = await twoKeys();
  await started(w, k1, 'Zine', 'Z1');
  if ((await w.store.preferCredential(w.projectId, k2Id)).kind !== 'ok') throw new Error('could not prefer K2');
  const honest = await identityValue(w);
  const { chain, k3Id } = await nextEpoch(honest, honest.authorityChain, k1, k1Id, []);
  // Format 8: planted with no key, the longer history is refused whole (rule 2); K1's holder sealing it is taken.
  expect(await merge(w, await provided(identityBlob(w)!, underChain(honest, chain)))).toMatchObject({ ok: true, data: refusedWhole });
  expect(await merge(w, await sealedBy(encodeBase64Url(k1.credentialId), underChain(honest, chain)))).toMatchObject({ ok: true, data: { keyHistory: 'taken', histories: null } });
  expect((await activeKeys(w)).sort()).toEqual([k1Id, k2Id, k3Id].sort());
});

test('M2, through a key holder (sealedBy): a history that retires this browser’s signing key is reported, and the copy is ahead with no write offered', async () => {
  const { w, keyHeld } = await forkedHistory();
  expect(await merge(w, keyHeld)).toMatchObject({ ok: true, data: { keyHistory: 'retires-this-key', passkey: 'ahead' } });
  expect({ unread: (await w.data2('identity.read', { projectId: w.projectId })).unread, save: (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony }).toEqual({ unread: 'retires-this-key', save: null });
});

test('M2, through a key holder (sealedBy): a diverged history is not taken; the merge lists both, and keeping this browser’s list writes it', async () => {
  const { w, k1, k1Id, k2Id } = await twoKeys();
  await started(w, k1, 'Zine', 'Z1');
  const honest = await identityValue(w);
  const { chain, k3Id } = await nextEpoch(honest, honest.authorityChain.slice(0, 1), k1, k1Id, []);
  // Format 8: planted with no key, the diverged history is refused whole (rule 2); K1's holder sealing it is judged.
  expect(await merge(w, await provided(identityBlob(w)!, underChain(honest, chain)))).toMatchObject({ ok: true, data: refusedWhole });
  const merged = await merge(w, await sealedBy(encodeBase64Url(k1.credentialId), underChain(honest, chain)));
  const listed = (keys: Array<{ keyId: string; epoch: number }>) => keys.map((k) => [k.keyId, k.epoch]).sort();
  expect(merged.ok && { keyHistory: merged.data.keyHistory, passkey: merged.data.passkey, here: listed(merged.data.histories!.here), passkey2: listed(merged.data.histories!.passkey) }).toEqual({
    keyHistory: 'diverged',
    passkey: 'ahead',
    here: [[k1Id, 0], [k2Id, 1]].sort(),
    passkey2: [[k1Id, 0], [k3Id, 1]].sort(),
  });
  expect((await activeKeys(w)).sort()).toEqual([k1Id, k2Id].sort());
  expect(await w.data2('value.overwrite', { projectId: w.projectId })).toMatchObject({ passkey: 'stale' });
  const save = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!;
  expect((await preparedValue(w, save)).authorityChain.at(-1)!.body.activeKeys.map((k) => k.keyId).sort()).toEqual([k1Id, k2Id].sort());
});

test('MP2-228: a value that left the copy ahead is judged again when it comes back, never skipped as one already taken', async () => {
  // SYNTHETIC: software keys and a synthetic PRF output. The first read is not taken whole (its key history retires this
  // browser's signing key), so its name does not join the names seen. Put back after another value, it is judged as before.
  const { w, keyHeld } = await forkedHistory();
  const honest = identityBlob(w)!;
  expect(await merge(w, keyHeld)).toMatchObject({ ok: true, data: { keyHistory: 'retires-this-key', passkey: 'ahead' } });
  await merge(w, honest);
  expect(await merge(w, keyHeld)).toMatchObject({ ok: true, data: { keyHistory: 'retires-this-key', passkey: 'ahead' } });
});
