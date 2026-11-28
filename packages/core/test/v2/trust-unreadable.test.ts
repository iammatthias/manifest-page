// Saves release review finding V2 (core side). SYNTHETIC: software keys stand in for passkeys, a synthetic PRF output per
// software credential stands in for a passkey's PRF (./session.ts), and a map stands in for their large blobs; nothing
// here is a passkey ceremony.
//
// Format 8 (DESIGN 32.19 part 1, 32.20): a value "reads" when the protocol's one reader opens it under the passkey's
// key. The reasons a read is refused are named for what the bytes are: `older-format` (first byte 6 or 7),
// `newer-format` (9 to 31), `unvouched` (a tag that does not verify: a value cut short or with a bit flipped), and
// `unreadable` (other bytes, or none from a passkey seen holding a value).
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { accepting, blobs, deleteEntry, identityBlob, opened, publishNext2, secondBrowser, v2World } from './support';
import { copyOf, merge, started } from './trust-support';

const raw = (b64: string) => Uint8Array.from(Buffer.from(b64, 'base64url'));
/** Whether the value opens under the key of the passkey `credentialId`. */
const reads = (bytes: Uint8Array, credentialId: string) => opened(encodeBase64Url(bytes), credentialId).then(() => true, () => false);

/** One bit flipped at the first position from byte 40 where the value no longer reads. */
async function flipped(value: Uint8Array, credentialId: string) {
  for (let i = 40; i < value.length; i++) {
    const out = new Uint8Array(value);
    out[i]! ^= 1;
    if (!(await reads(out, credentialId))) return out;
  }
  throw new Error('no single bit flip made the value unreadable');
}

const damages: Array<[string, (v: Uint8Array, credentialId: string) => Promise<Uint8Array>]> = [
  ['format byte 7', async (v) => Uint8Array.from([7, ...v.subarray(1)])],
  ['cut short by 5 bytes', async (v) => v.slice(0, v.length - 5)],
  ['one bit flipped', flipped],
];

/** The passkey holds Zine and Notes, then returns a damaged copy of that value to a browser that signs in. */
async function damagedPasskey(damage: (v: Uint8Array, credentialId: string) => Promise<Uint8Array>) {
  const a = await v2World();
  const key = a.authenticator;
  const zine = await started(a, key, 'Zine', 'A1');
  await publishNext2(a, key, zine.publicationId, 'A2');
  await started(a, key, 'Notes', 'N1');
  const held = identityBlob(a)!;
  const credentialId = encodeBase64Url(key.credentialId);
  const damaged = encodeBase64Url(await damage(raw(held), credentialId));
  blobs.set(credentialId, damaged);
  return { a, key, credentialId, held, damaged, b: await secondBrowser(a) };
}

for (const [name, damage] of damages) {
  test(`V2 setup (${name}): the passkey held a readable value, and the damaged one does not read`, async () => {
    const { held, damaged, credentialId } = await damagedPasskey(damage);
    expect([await reads(raw(held), credentialId), await reads(raw(damaged), credentialId)]).toEqual([true, false]);
  });

  test(`V2: a value this browser cannot read (${name}) is not overwritten by its next publish`, async () => {
    const { a, key, credentialId, damaged, b } = await damagedPasskey(damage);
    await merge(b, damaged);
    await started(b, key, 'Mine', 'B1').catch(() => null);
    const now = identityBlob(a)!;
    const holds = now === damaged ? 'the damaged value' : await opened(now, credentialId).then((v) => `a value of ${v.publications.map((p) => p.publication.publication.title).join(', ')}`, () => 'other bytes');
    expect(holds).toBe('the damaged value');
  });
}

type Start = 'current' | 'ahead' | 'unsupported';

/** A second browser that read the passkey's value and then ended in `start`. */
async function browserIn(start: Start) {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  // A1 arrives without its proof (27.1). Format 8: it arrives vouched (DESIGN 32.4), so B has nothing to accept;
  // `accepting` stays so that anything B were shown would be accepted, as before (29.3 item 4).
  const b = accepting(await secondBrowser(a));
  await merge(b, identityBlob(a));
  if (start === 'ahead') await merge(b, null);
  if (start === 'unsupported') await publishNext2(b, a.authenticator, zine.publicationId, 'B1', null);
  return b;
}

// Format 8: a newer format is a first byte of 9 to 31 (DESIGN 32.19 part 1). 7 is now an older format.
const newerFormat = encodeBase64Url(Uint8Array.of(9, 1, 2, 3));
const olderFormat = encodeBase64Url(Uint8Array.of(7, 1, 2, 3));

for (const start of ['current', 'ahead', 'unsupported'] as const) {
  test(`V2 setup: a browser can be brought to ${start}`, async () => {
    expect(await copyOf(await browserIn(start))).toBe(start);
  });

  test(`V2: from ${start}, a read of a newer format leaves the copy as a read that returned no bytes does`, async () => {
    const control = await browserIn(start);
    await merge(control, null);
    const b = await browserIn(start);
    await merge(b, newerFormat);
    expect(await copyOf(b)).toBe(await copyOf(control));
  });

  test(`V2: from ${start}, a read of an older format (first byte 7, the bytes this test read as newer before format 8) leaves the copy as a read that returned no bytes does`, async () => {
    const control = await browserIn(start);
    await merge(control, null);
    const b = await browserIn(start);
    await merge(b, olderFormat);
    expect(await copyOf(b)).toBe(await copyOf(control));
  });
}

test('V2: from unsupported, an older-format read offers no write until the person chooses to replace it, and a good read clears the reason', async () => {
  const b = await browserIn('unsupported');
  const why = async () => (await b.data2('identity.read', { projectId: b.projectId })).unread;
  // Format 8: a first byte of 6 is named `older-format` (DESIGN 32.19 part 1, 32.20 C2); it was `unreadable`.
  expect(await merge(b, encodeBase64Url(Uint8Array.of(6, 1, 2, 3)))).toMatchObject({ ok: true, data: { outcome: 'refused', reason: 'older-format', passkey: 'ahead' } });
  expect(await why()).toBe('older-format');
  const { items } = await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 });
  const draft = await b.data2('draft.create', { projectId: b.projectId, publicationId: items[0]!.publicationId, expectedRevision: (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision, title: 'B2', markdown: '# B2\n\nB2.' });
  const prepared = await b.data2('edition.prepare', { projectId: b.projectId, draftId: draft.draft.id, expectedRevision: draft.draft.revision, includeSource: false, outputFormat: 'url' });
  expect({ publish: prepared.state !== 'blocked' && prepared.state !== 'unsigned' && prepared.ceremony.write, save: (await b.data2('value.prepareSave', { projectId: b.projectId })).ceremony }).toEqual({ publish: null, save: null });
  expect(await b.data2('value.overwrite', { projectId: b.projectId })).toMatchObject({ passkey: 'stale' });
  expect({ why: await why(), save: (await b.data2('value.prepareSave', { projectId: b.projectId })).ceremony?.write !== null }).toEqual({ why: null, save: true });
  await merge(b, newerFormat);
  expect(await why()).toBe('newer-format');
});

test('V2: no bytes is unreadable from a passkey the host has seen hold a value, and empty from any other', async () => {
  const held = await browserIn('current');
  expect(await held.data2('value.merge', { projectId: held.projectId, bytes: '', heldValue: true })).toMatchObject({ outcome: 'refused', reason: 'unreadable', passkey: 'ahead' });
  const fresh = await browserIn('current');
  expect(await fresh.data2('value.merge', { projectId: fresh.projectId, bytes: '' })).toMatchObject({ outcome: 'nothing-new', reason: null, passkey: 'stale' });
});

test('V2: after a read refused as unvouched (a value cut short), a publish, a deletion and a rename here leave the copy ahead, and no write is offered', async () => {
  // Format 8: a value cut short fails its tag (DESIGN 32.19 part 1, step 4), so the reason is `unvouched`; it was `unreadable`.
  const { a, key, damaged, b } = await damagedPasskey(async (v) => v.slice(0, v.length - 5));
  await merge(b, damaged);
  const mine = await started(b, key, 'Mine', 'B1');
  await publishNext2(b, key, mine.publicationId, 'B2');
  await deleteEntry(b, key, mine.publicationId, mine.editionId, null);
  const item = (await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items.find((i) => i.publicationId === mine.publicationId)!;
  await b.data2('publication.update', { projectId: b.projectId, publicationId: mine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Mine Two', description: '', branding: item.publication!.branding });
  const state = await b.data2('identity.read', { projectId: b.projectId });
  expect({ passkey: state.passkey, unread: state.unread, save: (await b.data2('value.prepareSave', { projectId: b.projectId })).ceremony, held: identityBlob(a) === damaged }).toEqual({ passkey: 'ahead', unread: 'unvouched', save: null, held: true });
});
