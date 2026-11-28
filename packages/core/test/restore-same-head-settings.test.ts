// SYNTHETIC passkeys: software keys stand in for the passkey (see v2/support.ts).
// VK-1 (factory/reviews/codex-v2-value-key.md): a backup whose log has the same head as the log held
// here still brings its unsigned settings. They wait for a signature, as a rename made here does, and
// the preview says so (DESIGN 29.8, 32.4).
import { expect, test } from 'bun:test';
import { backup, restoreNew } from './custody-world';
import { freshV2, mergeFile } from './backup-support';
import { started } from './v2/trust-support';
import { v2World } from './v2/support';

/** A publishes Original; B restores that backup; A adds a publication and gives Original a pending title and expiry; A backs up again. */
async function sameHeadFile() {
  const a = await v2World();
  const original = await started(a, a.authenticator, 'Original', 'o1');
  const early = await backup(a, a.projectId);
  const b = await freshV2(a);
  const projectId = (await restoreNew(b.caller, early.bytes)).applied.projectId!;
  await started(a, a.authenticator, 'Added separately', 'a1');
  const local = (await a.data2('publication.list', { projectId: a.projectId, cursor: null, limit: 10 })).items.find((p) => p.publicationId === original.publicationId)!.publication!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId: original.publicationId, expectedRevision: local.settingsRevision, title: 'Pending title in backup', description: local.description, branding: local.branding, expiry: 86400 });
  const file = await backup(a, a.projectId);
  const side = b.side(projectId);
  const shelf = async () => (await side.data2('publication.list', { projectId, cursor: null, limit: 10 })).items;
  return { original, b, projectId, file, side, shelf };
}

test('a same-head backup keeps its pending title and expiry, waiting for a signature, and the preview says so', async () => {
  const { original, b, projectId, file, shelf } = await sameHeadFile();
  const result = await mergeFile(b.caller, file.bytes, projectId);
  expect(result.preview.ok && result.preview.data.mode === 'preview' && result.preview.data.summary.conflicts).toContainEqual(
    expect.objectContaining({ kind: 'history', identity: original.publicationId, message: '"Pending title in backup" has other settings in this backup. They are not signed.' }),
  );
  expect(result.apply?.ok).toBe(true);
  const items = await shelf();
  const item = items.find((p) => p.publicationId === original.publicationId)!;
  expect({ title: item.title, expiry: item.publication?.expiry ?? null, settingsWait: item.log?.settingsWait, size: item.log?.size, signed: item.log?.signed }).toEqual({
    title: 'Pending title in backup',
    expiry: 86400,
    settingsWait: true,
    size: 1,
    signed: true,
  });
  expect(items.map((p) => p.title).sort()).toEqual(['Added separately', 'Pending title in backup']);
});

test('a rename made here before the same-head restore stays', async () => {
  const { original, b, projectId, file, side, shelf } = await sameHeadFile();
  const local = (await shelf()).find((p) => p.publicationId === original.publicationId)!.publication!;
  await side.data2('publication.update', { projectId, publicationId: original.publicationId, expectedRevision: local.settingsRevision, title: 'Renamed here', description: local.description, branding: local.branding, expiry: null });
  const result = await mergeFile(b.caller, file.bytes, projectId);
  expect(result.apply?.ok).toBe(true);
  const item = (await shelf()).find((p) => p.publicationId === original.publicationId)!;
  expect({ title: item.title, expiry: item.publication?.expiry ?? null, settingsWait: item.log?.settingsWait }).toEqual({ title: 'Renamed here', expiry: null, settingsWait: true });
});
