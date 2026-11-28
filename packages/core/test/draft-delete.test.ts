// SYNTHETIC signer and media port: see software-authenticator.ts and images.ts.
import { describe, expect, test } from 'bun:test';
import { world } from './harness';
import { pngAsset, syntheticMedia } from './images';

const imageWorld = () => world({ host: { media: syntheticMedia() } });

describe('draft.delete', () => {
  test('removes the draft, keeps another draft, and a stale revision or a repeat fails', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const gone = await w.draft(publicationId, '# Gone', 'Gone');
    const kept = await w.draft(publicationId, '# Kept', 'Kept');
    const stale = await w.error('draft.delete', { projectId: w.projectId, draftId: gone.id, expectedRevision: gone.revision + 1 });
    expect(stale.code).toBe('STALE_REVISION');
    const deleted = await w.data('draft.delete', { projectId: w.projectId, draftId: gone.id, expectedRevision: gone.revision });
    expect(deleted).toMatchObject({ deletedDraftId: gone.id, undoToken: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    const ids = (await w.data('draft.list', { projectId: w.projectId, publicationId: null, cursor: null, limit: 50 })).items.map((d) => d.id);
    expect(ids).not.toContain(gone.id);
    expect(ids).toContain(kept.id);
    expect((await w.error('draft.read', { projectId: w.projectId, draftId: gone.id })).diagnosticCode).toBe('draft-not-found');
    expect((await w.error('draft.delete', { projectId: w.projectId, draftId: gone.id, expectedRevision: gone.revision })).diagnosticCode).toBe('draft-not-found');
  });

  test('deletes images only that draft names, and keeps one another draft still names', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const image = await pngAsset(30, 30);
    const shown = `# One\n\n![A coot](asset:${image.hash})`;
    const attach = async (id: string) => {
      const { draft } = await w.data('draft.read', { projectId: w.projectId, draftId: id });
      return (await w.data('asset.attach', { projectId: w.projectId, draftId: id, expectedRevision: draft.revision, asset: image.asset, alt: 'A coot', markdown: shown })).draft;
    };
    const a = await attach((await w.draft(publicationId, '# One', 'One')).id);
    const b = await attach((await w.draft(publicationId, '# Two', 'Two')).id);

    const first = await w.data('draft.delete', { projectId: w.projectId, draftId: a.id, expectedRevision: a.revision });
    expect(first.deletedDraftId).toBe(a.id);
    expect(await w.store.getRecord(image.hash)).toMatchObject({ kind: 'ok', value: { hash: image.hash } });

    const second = await w.data('draft.delete', { projectId: w.projectId, draftId: b.id, expectedRevision: b.revision });
    expect(second.deletedDraftId).toBe(b.id);
    expect(await w.store.getRecord(image.hash)).toEqual({ kind: 'ok', value: null });
  });
});
