// SYNTHETIC passkeys: software keys stand in for the passkey (see v2/support.ts).
// Saves release review finding B5 (factory/reviews/release-review-2026-11-23.md).
import { expect, test } from 'bun:test';
import { backup } from './custody-world';
import { mergeFile } from './backup-support';
import { publishNext2, v2World } from './v2/support';

/** A draft that is in an older backup and was deleted here after it. */
async function deletedAfterBackup() {
  const w = await v2World();
  const { publicationId } = await w.publication('Notes');
  await publishNext2(w, w.authenticator, publicationId, 'one');
  const revision = async () => (await w.data2('publisher.read', { projectId: w.projectId })).projectRevision;
  const { draft } = await w.data2('draft.create', { projectId: w.projectId, publicationId, expectedRevision: await revision(), title: 'old draft', markdown: '# old' });
  const older = await backup(w, w.projectId);
  await w.data2('draft.delete', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision } as never);
  const titles = async () => (await w.data2('draft.list', { projectId: w.projectId, publicationId: null, cursor: null, limit: 50 })).items.map((d) => d.title);
  return { w, older, titles };
}

test('B5 precondition: the draft is gone here before the restore', async () => {
  const { titles } = await deletedAfterBackup();
  expect(await titles()).not.toContain('old draft');
});

test.failing('B5: restoring an older backup does not bring back a draft deleted here', async () => {
  const { w, older, titles } = await deletedAfterBackup();
  await mergeFile(w, older.bytes, w.projectId);
  expect(await titles()).not.toContain('old draft');
});
