// SYNTHETIC passkeys: software keys stand in for the passkey, and a synthetic PRF output for its PRF (see v2/support.ts
// and v2/session.ts). Nothing here is device evidence.
// Saves release review finding B2 (factory/reviews/release-review-2026-11-23.md).
import { expect, test } from 'bun:test';
import { backup, restoreNew, type Caller } from './custody-world';
import { decodeBackup, freshV2, mergeFile } from './backup-support';
import { commitWith, identityValue, publishNext2, readPasskey, v2World } from './v2/support';

/** Two publications, a backup with both open, then "Gone" closed by its publisher. */
async function closedAfterBackup() {
  const w = await v2World();
  const keep = await w.publication('Keep');
  await publishNext2(w, w.authenticator, keep.publicationId, 'k1');
  const gone = await w.publication('Gone');
  await publishNext2(w, w.authenticator, gone.publicationId, 'g1');
  const older = await backup(w, w.projectId);
  await commitWith(w, w.authenticator, (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!);
  return { w, keep, gone, older };
}

const shelf = async (w: Awaited<ReturnType<typeof closedAfterBackup>>['w']) =>
  (await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 9 })).items.map((p) => p.title);

async function written(w: Awaited<ReturnType<typeof closedAfterBackup>>['w'], goneId: string) {
  const value = await identityValue(w);
  return { open: value.publications.map((p) => p.publication.publication.title), closesGone: value.closed.some((c) => c.publicationId === goneId) };
}

/** What a backup of the browser still holds of one publication. */
async function heldOf(b: Caller, projectId: string, id: string) {
  const body = (await decodeBackup(await backup(b, projectId))).body as { logs: Array<{ continuation: { head: { publicationId: string } } }>; logRows: Array<{ publicationId: string }>; publications: Array<{ publicationId: string }>; drafts: Array<{ publicationId: string | null }> };
  return {
    logs: body.logs.filter((l) => l.continuation.head.publicationId === id).length,
    rows: body.logRows.filter((r) => r.publicationId === id).length,
    publications: body.publications.filter((p) => p.publicationId === id).length,
    drafts: body.drafts.filter((d) => d.publicationId === id).length,
  };
}

test('B2 control: after a close with no restore, the next write carries the close and not the publication', async () => {
  const { w, keep, gone } = await closedAfterBackup();
  expect(await shelf(w)).toEqual(['Keep']);
  expect(await heldOf(w, w.projectId, gone.publicationId)).toEqual({ logs: 0, rows: 0, publications: 0, drafts: 0 });
  await publishNext2(w, w.authenticator, keep.publicationId, 'k2');
  expect(await written(w, gone.publicationId)).toEqual({ open: ['Keep'], closesGone: true });
});

test('B2: restoring an older backup keeps a publication closed here off the shelf', async () => {
  const { w, older } = await closedAfterBackup();
  await mergeFile(w, older.bytes, w.projectId);
  expect(await shelf(w)).toEqual(['Keep']);
});

test('B2: restoring an older backup stores nothing of a publication closed here', async () => {
  const { w, gone, older } = await closedAfterBackup();
  await mergeFile(w, older.bytes, w.projectId);
  expect(await heldOf(w, w.projectId, gone.publicationId)).toEqual({ logs: 0, rows: 0, publications: 0, drafts: 0 });
});

test('B2: after restoring an older backup, the next write still carries the close', async () => {
  const { w, keep, gone, older } = await closedAfterBackup();
  await mergeFile(w, older.bytes, w.projectId);
  await publishNext2(w, w.authenticator, keep.publicationId, 'k2');
  expect(await written(w, gone.publicationId)).toEqual({ open: ['Keep'], closesGone: true });
});

/** Browser B holds "Gone" open with a newer entry; the publisher closed it elsewhere and backed up. */
async function closeArrivesInFile() {
  const w = await v2World();
  const gone = await w.publication('Gone');
  await publishNext2(w, w.authenticator, gone.publicationId, 'g1');
  const early = await backup(w, w.projectId);
  const b = await freshV2(w);
  const projectId = (await restoreNew(b.caller, early.bytes)).applied.projectId!;
  // B's host reads the passkey before B writes (MP2-227): it holds g1, which B restored already.
  const bSide = b.side(projectId);
  await readPasskey(bSide, w.authenticator);
  await publishNext2(bSide, w.authenticator, gone.publicationId, 'g2 on B');
  await commitWith(w, w.authenticator, (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!);
  const closed = await backup(w, w.projectId);
  return { b, projectId, goneId: gone.publicationId, closed };
}

test('B2 precondition: before the closed file arrives, browser B holds the publication', async () => {
  const { b, projectId, goneId } = await closeArrivesInFile();
  expect(await heldOf(b.caller, projectId, goneId)).toEqual({ logs: 1, rows: 1, publications: 1, drafts: 2 });
});

test('B2: a genuine close arriving in a backup removes the publication’s log, rows, settings and drafts', async () => {
  const { b, projectId, goneId, closed } = await closeArrivesInFile();
  await mergeFile(b.caller, closed.bytes, projectId);
  expect(await heldOf(b.caller, projectId, goneId)).toEqual({ logs: 0, rows: 0, publications: 0, drafts: 0 });
});
