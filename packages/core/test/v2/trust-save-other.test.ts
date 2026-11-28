// Build review 32, M1 and L2: a save to a passkey other than the one this browser signs with, after a
// read of that passkey that this browser did not take whole. Its history retires this browser's
// signing key (`retires-this-key`), so the copy is `ahead` and no save to it is offered until the
// person chooses (MP2-202). SYNTHETIC software keys and PRF outputs.
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { blobOf, commitWith, opened, secondBrowser } from './support';
import { activeKeys, copyOf, retire, started, twoKeys } from './trust-support';

const credentialOf = (key: { credentialId: Uint8Array }) => encodeBase64Url(key.credentialId);

/** Browser A signs with K1 and holds K1 and K2 active; browser B retired K1 and saved that to K2. */
async function retiredElsewhere() {
  const { w, k1, k1Id, k2, k2Id } = await twoKeys();
  await w.session.read(credentialOf(k1), null);
  await started(w, k1, 'Zine', 'Z1');
  await w.session.read(credentialOf(k2), null);
  const first = await w.data2('value.prepareSave', { projectId: w.projectId, credentialId: credentialOf(k2) });
  await commitWith(w, k2, first.ceremony!);
  const a = await secondBrowser(w);
  const tookK1 = await a.session.read(credentialOf(k1), blobOf(k1));
  expect(tookK1.ok && tookK1.data.outcome).toBe('merged');
  await retire(w, k1Id);
  await w.session.read(credentialOf(k2), blobOf(k2));
  const bSave = await w.data2('value.prepareSave', { projectId: w.projectId, credentialId: credentialOf(k2) });
  await commitWith(w, k2, bSave.ceremony!);
  const onK2 = async () => (await opened(blobOf(k2), credentialOf(k2))).authorityChain.at(-1)!.body.activeKeys.map((k) => k.keyId).sort();
  expect(await onK2()).toEqual([k2Id]);
  return { w, a, k1Id, k2, k2Id, onK2 };
}

test('M1: after a read of another passkey whose history retires this browser’s key, no save to that passkey is offered', async () => {
  const { a, k1Id, k2, onK2 } = await retiredElsewhere();
  // The Passkeys dialog's "Save" beside K2 reads K2 first.
  const read = await a.session.read(credentialOf(k2), blobOf(k2));
  expect(read.ok && { outcome: read.data.outcome, keyHistory: read.data.keyHistory, passkey: read.data.passkey }).toEqual({ outcome: 'nothing-new', keyHistory: 'retires-this-key', passkey: 'ahead' });
  expect((await a.data2('identity.read', { projectId: a.projectId })).unread).toBe('retires-this-key');
  const save = await a.data2('value.prepareSave', { projectId: a.projectId, credentialId: credentialOf(k2) });
  expect(save.ceremony).toBeNull();
  // Nothing was written: K2 still holds the history without K1, and A still holds K1 active.
  expect(await onK2()).not.toContain(k1Id);
  expect(await activeKeys(a)).toContain(k1Id);
});

test('L2: "Keep this passkey" (value.overwrite) is the person’s choice, and then the save to the passkey that was read is offered and written', async () => {
  const { a, k1Id, k2, onK2 } = await retiredElsewhere();
  await a.session.read(credentialOf(k2), blobOf(k2));
  expect(await copyOf(a)).toBe('ahead');
  expect(await a.data2('value.overwrite', { projectId: a.projectId })).toMatchObject({ passkey: 'stale' });
  const save = await a.data2('value.prepareSave', { projectId: a.projectId, credentialId: credentialOf(k2) });
  expect(save.ceremony?.kind).toBe('save');
  await commitWith(a, k2, save.ceremony!);
  expect(await onK2()).toContain(k1Id);
});

test('an `ahead` left by the signing passkey’s read does not stop a save to an empty passkey just read', async () => {
  // SYNTHETIC: K1's copy is refused whole (bytes no key opens), so the row is `ahead`; K2 holds nothing.
  const { w, k1, k2 } = await twoKeys();
  await w.session.read(credentialOf(k1), null);
  await started(w, k1, 'Zine', 'Z1');
  const refused = await w.session.read(credentialOf(k1), encodeBase64Url(new Uint8Array(64).fill(9)));
  expect(refused.ok && refused.data.passkey).toBe('ahead');
  await w.session.read(credentialOf(k2), null);
  expect(await copyOf(w)).toBe('ahead');
  const save = await w.data2('value.prepareSave', { projectId: w.projectId, credentialId: credentialOf(k2) });
  expect(save.ceremony?.kind).toBe('save');
});
