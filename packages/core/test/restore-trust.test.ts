// SYNTHETIC passkeys: software keys stand in for the passkey, and a synthetic PRF output for its PRF (see v2/support.ts
// and v2/session.ts). Nothing here is device evidence.
// Saves release review finding B3 (factory/reviews/release-review-2026-11-23.md).
import { expect, test } from 'bun:test';
import { backup, restoreNew } from './custody-world';
import { freshV2, resealed } from './backup-support';
import { encodeBase64Url } from '@manifest/protocol';
import { publishNext2, readable, v2World } from './v2/support';

async function published() {
  const w = await v2World();
  const { publicationId } = await w.publication('Mine');
  await publishNext2(w, w.authenticator, publicationId, 'm1');
  return { w, publicationId, file: await backup(w, w.projectId) };
}

const summaryOf = (s: Awaited<ReturnType<typeof restoreNew>>['preview']) => ({ conflicts: s.conflicts.map((c) => c.kind), diagnostics: s.diagnostics.map((d) => d.code) });

test('B3 precondition: the honest backup restores with the signed title', async () => {
  const { w, file } = await published();
  const b = await freshV2(w);
  const projectId = (await restoreNew(b.caller, file.bytes)).applied.projectId!;
  const item = (await b.side(projectId).data2('publication.list', { projectId, cursor: null, limit: 5 })).items[0]!;
  expect(item.title).toBe('Mine');
});

/** Preview and apply as a new project with `call`, so a refusal at either step is returned, never thrown. */
async function restoreAsNew(b: Awaited<ReturnType<typeof freshV2>>, bytes: string) {
  const preview = await b.caller.call('project.import', { bytes, mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
  if (!preview.ok || preview.data.mode !== 'preview') return { summary: null, projectId: null };
  const apply = await b.caller.call('project.import', { bytes, mode: 'apply', destinationProjectId: null, expectedRevision: 0, previewDigest: preview.data.summary.previewDigest, strategy: 'new' });
  return { summary: summaryOf(preview.data.summary), projectId: apply.ok && apply.data.mode === 'apply' ? apply.data.projectId : null };
}

test('B3: settings a backup carries unsigned are not signed next without the restore naming them', async () => {
  const { w, publicationId, file } = await published();
  const forged = await resealed(file, (body) => {
    body.publications[0]!.title = 'HOSTILE TITLE';
    body.publications[0]!.description = 'hostile description';
  });
  const honest = await restoreAsNew(await freshV2(w), file.bytes);
  const b = await freshV2(w);
  const restored = await restoreAsNew(b, forged);
  const named = restored.projectId === null || JSON.stringify(restored.summary) !== JSON.stringify(honest.summary);
  // The restored browser publishes after its host reads the passkey (MP2-227). That read returns a copy that has not synced
  // the publisher's value yet (MP2-227, what a read can know), so nothing but the file decides the settings signed next.
  const signedTitle = await (async () => {
    if (restored.projectId === null) return null;
    const bSide = b.side(restored.projectId);
    await bSide.session.read(encodeBase64Url(w.authenticator.credentialId), null);
    return (await readable((await publishNext2(bSide, w.authenticator, publicationId, 'm2')).published.url!)).publication.title;
  })();
  expect({ signedTitle, orTheRestoreNamedIt: named }).not.toEqual({ signedTitle: 'HOSTILE TITLE', orTheRestoreNamedIt: false });
});

test('B3: a restore into a fresh browser leaves the copy stale', async () => {
  const { w, file } = await published();
  const b = await freshV2(w);
  const projectId = (await restoreNew(b.caller, file.bytes)).applied.projectId!;
  expect((await b.side(projectId).data2('identity.read', { projectId })).passkey).toBe('stale');
});
