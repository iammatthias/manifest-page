// Saves fix review finding F2 (2026-11-23): a file's row marked deleted is never a deletion made here.
// SYNTHETIC passkeys: software keys stand in for the passkey, and a synthetic PRF output per software credential stands
// in for its PRF (see v2/support.ts and v2/session.ts).
//
// Format 8 (DESIGN 32.16, 32.19): a browser writes only after its host read the passkey, so each fresh browser below reads
// the passkey before its first publish. A value made by a party with no key is refused whole, so the publication held
// without its rows comes from a value a holder of the passkey's key wrote with its run left out (`sealedBy`).
import { expect, test } from 'bun:test';
import { backup, over, restoreNew } from './custody-world';
import { freshV2, mergeFile, resealed, sideOf } from './backup-support';
import { encodeBase64Url } from '@manifest/protocol';
import { commitWith, deleteEntry, identityBlob, opened, publishNext2, secondBrowser, v2World, identityValue } from './v2/support';
import { itemOf, merge, provided, sealedBy, started } from './v2/trust-support';

/** A publishes A1 to A3 and saves. */
async function author() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A3');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  return { a, publicationId: zine.publicationId };
}

/** A's own backup with the row of A2 changed to deleted; the head and its proof are untouched. */
async function markedFile(a: Awaited<ReturnType<typeof author>>['a']) {
  let a2 = '';
  const file = await resealed(await backup(a, a.projectId), (body) => {
    const rows = body.logRows[0]!.rows as Array<{ sequence: number; editionHash: string; content?: string }>;
    a2 = rows[1]!.editionHash;
    rows[1]!.content = 'deleted';
  });
  return { file, a2 };
}

const writtenDeleted = async (a: Awaited<ReturnType<typeof author>>['a']) => (await identityValue(a)).publications[0]!.deleted;

test('F2: a file row marked deleted, over a publication held without its rows, is not signed as a deletion by the next publish', async () => {
  const { a, publicationId } = await author();
  const good = await identityValue(a);
  const p = good.publications[0]!;
  const { editions: _, ...pointer } = p.publication;
  const v = await secondBrowser(a);
  const pointerOnly = { ...good, publications: [{ ...p, base: null, publication: pointer }], content: [] };
  // Planted with no key, the same value is refused whole (rule 2) and gives v nothing to hold.
  const planted = await merge(v, await provided(identityBlob(a)!, pointerOnly));
  expect(planted.ok && planted.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0 });
  // Written by a holder of the key with its run left out (as when the run does not fit), it is taken: the head without its rows.
  const taken = await merge(v, await sealedBy(encodeBase64Url(a.authenticator.credentialId), pointerOnly));
  expect(taken.ok && taken.data.outcome).not.toBe('refused');
  const { file } = await markedFile(a);
  const restored = await mergeFile(over(v.store, { ...a.deps, format: 2 } as never) as never, file, v.projectId);
  expect(restored.apply?.ok).toBe(true);
  await publishNext2(v, a.authenticator, publicationId, 'V4');
  await commitWith(v, a.authenticator, (await v.data2('value.prepareSave', { projectId: v.projectId })).ceremony!);
  expect({ marked: (await itemOf(v, publicationId))!.log!.deleted, written: await writtenDeleted(a) }).toEqual({ marked: [], written: [] });
});

test('F2: a fresh browser that restores a file with a row marked deleted does not sign that deletion at its first publish', async () => {
  const { a, publicationId } = await author();
  const { file } = await markedFile(a);
  const victim = await freshV2(a);
  const projectId = (await restoreNew(victim.caller, file)).applied.projectId!;
  const side = sideOf(a, victim.store, projectId);
  // The host reads the passkey before the first write (DESIGN 32.16, MP2-227). The read is served as an empty passkey, so
  // the restored file stays the only input here: what A's passkey holds cannot be what keeps the deletion unsigned.
  await side.session.read(encodeBase64Url(a.authenticator.credentialId), null);
  await publishNext2(side, a.authenticator, publicationId, 'V4');
  expect({ marked: (await itemOf(side as never, publicationId))!.log!.deleted, written: await writtenDeleted(a) }).toEqual({ marked: [], written: [] });
});

/**
 * A deletes A2 here with its one prompt (MP2-216). With `superseded`, another browser that had not
 * read the deletion publishes, saves and A takes its proven head: A's deletion then waits to be
 * signed again, and no head A holds names it.
 */
async function deleted(superseded: boolean) {
  const { a, publicationId } = await author();
  const a2 = (await identityValue(a)).publications[0]!.publication.editions!.records[1]!;
  const { recordHash2 } = await import('@manifest/protocol/v2');
  const editionId = await recordHash2(a2 as never);
  const other = await secondBrowser(a);
  await merge(other, identityBlob(a));
  await deleteEntry(a, a.authenticator, publicationId, editionId);
  if (superseded) {
    await publishNext2(other, a.authenticator, publicationId, 'B4');
    await commitWith(other, a.authenticator, (await other.data2('value.prepareSave', { projectId: other.projectId })).ceremony!);
    await merge(a, identityBlob(a));
  }
  return { a, publicationId, editionId, file: (await backup(a, a.projectId)).bytes };
}

test('F2 honest: a deletion a proven head names restores as deleted, and the next head signed there still names it', async () => {
  const { a, publicationId, editionId, file } = await deleted(false);
  const fresh = await freshV2(a);
  const projectId = (await restoreNew(fresh.caller, file)).applied.projectId!;
  const side = sideOf(a, fresh.store, projectId);
  const marked = (await itemOf(side as never, publicationId))!.log!.deleted;
  // The host reads the passkey before the first write (DESIGN 32.16, MP2-227). The read is served as an empty passkey, so
  // the restored file stays the only input here: what A's passkey holds cannot be what keeps the deletion unsigned.
  await side.session.read(encodeBase64Url(a.authenticator.credentialId), null);
  await publishNext2(side, a.authenticator, publicationId, 'V4');
  expect({ marked, written: await writtenDeleted(a) }).toEqual({ marked: [2], written: [editionId] });
});

test('F2 honest: a deletion signed here that a head taken since does not name restores as an entry not held, with a note, and nothing signs it there', async () => {
  const { a, publicationId, file } = await deleted(true);
  expect((await itemOf(a, publicationId))!.log).toMatchObject({ settingsWait: true, deleted: [2] });
  const fresh = await freshV2(a);
  const restored = await restoreNew(fresh.caller, file);
  const side = sideOf(a, fresh.store, restored.applied.projectId!);
  const log = (await itemOf(side as never, publicationId))!.log!;
  // The host reads the passkey before the first write (DESIGN 32.16, MP2-227). The read is served as an empty passkey, so
  // the restored file stays the only input here: what A's passkey holds cannot be what keeps the deletion unsigned.
  await side.session.read(encodeBase64Url(a.authenticator.credentialId), null);
  await publishNext2(side, a.authenticator, publicationId, 'V5');
  expect({ deleted: log.deleted, expired: log.expired, waits: log.settingsWait, written: await writtenDeleted(a) }).toEqual({ deleted: [], expired: [2], waits: false, written: [] });
  expect(restored.preview.conflicts.map((c) => c.message)).toEqual(['"Zine": 1 issue deleted in this backup was not signed, so it is not deleted. It is not restored here.']);
});
