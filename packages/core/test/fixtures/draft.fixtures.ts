// SYNTHETIC signer: see ../deterministic.ts.
import type { Recorder } from './recorder';

export async function record(r: Recorder) {
  const { w } = r;
  const projectId = w.projectId;
  const { publicationId } = await w.publication();
  const revision = async () => (await w.data('publisher.read', { projectId })).projectRevision;

  const created = await r.call('creates a draft', 'draft.create', {
    projectId,
    publicationId,
    expectedRevision: await revision(),
    title: 'Issue one',
    markdown: '# Issue one\n\nWe walked to the river.\n',
  });
  if (!created.ok) throw new Error('draft.create failed');
  const { draft } = created.data;
  await r.call('reads the draft', 'draft.read', { projectId, draftId: draft.id });
  await r.call('an unknown draft fails', 'draft.read', { projectId, draftId: '00000000-0000-4000-8000-000000000000' });
  const edit = { projectId, draftId: draft.id, title: 'Issue one', markdown: '# Issue one\n\nWe walked to the river and back.\n' };
  await r.call('writes a new revision', 'draft.write', { ...edit, expectedRevision: draft.revision });
  await r.call('a stale draft revision fails', 'draft.write', { ...edit, expectedRevision: draft.revision });
  await w.draft(publicationId, '# Issue two', 'Issue two');
  const first = await r.call('lists the first page', 'draft.list', { projectId, publicationId: null, cursor: null, limit: 1 });
  if (!first.ok) throw new Error('draft.list failed');
  await r.call('lists the next page', 'draft.list', { projectId, publicationId: null, cursor: first.data.nextCursor, limit: 1 });
  await r.call('a cursor from another filter fails', 'draft.list', { projectId, publicationId, cursor: first.data.nextCursor, limit: 1 });

  const loose = await r.call('creates a draft with no publication', 'draft.create', {
    projectId,
    publicationId: null,
    expectedRevision: await revision(),
    title: '',
    markdown: 'Written before any publication.\n',
  });
  if (!loose.ok) throw new Error('draft.create failed');
  const unbound = loose.data.draft;
  await r.call('an unknown publication fails', 'draft.create', { projectId, publicationId: 'A'.repeat(43), expectedRevision: await revision(), title: '', markdown: '' });
  await r.call('reads a draft with no publication', 'draft.read', { projectId, draftId: unbound.id });
  await r.call('lists drafts with and without a publication', 'draft.list', { projectId, publicationId: null, cursor: null, limit: 50 });
  const looseEdit = { projectId, draftId: unbound.id, title: 'Loose', markdown: unbound.markdown };
  await r.call('writes a draft that stays without a publication', 'draft.write', { ...looseEdit, expectedRevision: unbound.revision });
  await r.call('binding to an unknown publication fails', 'draft.write', { ...looseEdit, expectedRevision: unbound.revision + 1, publicationId: 'A'.repeat(43) });
  const bound = await r.call('binds the draft to a publication', 'draft.write', { ...looseEdit, expectedRevision: unbound.revision + 1, publicationId });
  if (!bound.ok) throw new Error('draft.write failed');
  const other = await w.publication('Second Walks');
  await r.call('moves the draft to another publication', 'draft.write', { ...looseEdit, expectedRevision: bound.data.draft.revision, publicationId: other.publicationId });
  await r.call('only the drafts of one publication', 'draft.list', { projectId, publicationId: other.publicationId, cursor: null, limit: 50 });

  const doomed = await w.draft(publicationId, '# Doomed', 'Doomed');
  await r.call('a stale draft revision fails to delete', 'draft.delete', { projectId, draftId: doomed.id, expectedRevision: doomed.revision + 1 });
  await r.call('deletes a draft', 'draft.delete', { projectId, draftId: doomed.id, expectedRevision: doomed.revision });
  await r.call('an unknown draft fails to delete', 'draft.delete', { projectId, draftId: doomed.id, expectedRevision: doomed.revision });
}
