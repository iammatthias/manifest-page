// SYNTHETIC signer: see ../deterministic.ts.
import type { LocalId } from '@manifest/adapters-browser';
import type { Recorder } from './recorder';

export async function record(r: Recorder) {
  const { w } = r;
  const projectId = w.projectId;
  const revision = async (id: string = projectId) => (await w.data('project.open', { projectId: id })).revision;
  const { publicationId } = await w.publication();
  const draft = await w.draft(publicationId);
  const prepared = await w.ready(draft.id);
  await w.data('edition.publish', { projectId, preparationId: prepared.preparationId });
  await w.data('draft.create', { projectId, publicationId: null, expectedRevision: await revision(), title: 'Loose', markdown: '# Loose\n' });

  await r.call('lists the projects in this browser', 'project.list', { cursor: null, limit: 12 });
  await r.call('a malformed cursor fails', 'project.list', { cursor: 'not-a-cursor', limit: 12 });
  await r.call('opens the project with its deletion scope', 'project.open', { projectId });
  await r.call('an unknown project fails', 'project.open', { projectId: '00000000-0000-4000-8000-000000000000' });

  const exported = await r.call('exports the project as a backup file', 'project.export', { projectId, expectedRevision: await revision() });
  if (!exported.ok) throw new Error('project.export failed');
  await r.call('a stale revision fails', 'project.export', { projectId, expectedRevision: (await revision()) + 1 });
  const { bytes } = exported.data;

  const fresh = { bytes, destinationProjectId: null, expectedRevision: 0, strategy: 'new' as const };
  await r.call('a backup of a publisher already here names the project to restore into', 'project.import', { ...fresh, mode: 'preview', previewDigest: null });
  const merge = { bytes, destinationProjectId: projectId, expectedRevision: await revision(), strategy: 'merge' as const };
  const previewed = await r.call('previews a merge into the project that holds the publisher', 'project.import', { ...merge, mode: 'preview', previewDigest: null });
  if (!previewed.ok || previewed.data.mode !== 'preview') throw new Error('project.import preview failed');
  await r.call('applies the previewed merge', 'project.import', { ...merge, mode: 'apply', previewDigest: previewed.data.summary.previewDigest });
  await r.call('a damaged file fails and changes nothing', 'project.import', { ...fresh, bytes: bytes.slice(0, 200), mode: 'preview', previewDigest: null });
  const params = { ...fresh, mode: 'apply', previewDigest: null };
  await r.invalid('apply without the preview digest is rejected', 'project.import', { apiVersion: 1, operation: 'project.import', requestId: r.newRequestId(), params });

  // A second project with drafts only: back it up, delete it, and restore it as a new project.
  const created = await w.store.createProject('Notebook');
  if (created.kind !== 'ok') throw new Error('createProject failed');
  const notebook = created.value.id as LocalId;
  await w.data('draft.create', { projectId: notebook, publicationId: null, expectedRevision: 0, title: 'Notes', markdown: '# Notes\n' });
  const notes = await w.data('project.export', { projectId: notebook, expectedRevision: await revision(notebook) });
  const opened = await w.data('project.open', { projectId: notebook });
  await r.call('a scope digest from another state fails', 'project.delete', { projectId: notebook, expectedRevision: opened.revision, scopeDigest: 'A'.repeat(43) });
  await r.call('deletes the opened project and its unreferenced records', 'project.delete', { projectId: notebook, expectedRevision: opened.revision, scopeDigest: opened.scopeDigest });
  const restore = { bytes: notes.bytes, destinationProjectId: null, expectedRevision: 0, strategy: 'new' as const };
  const preview = await r.call('previews a restore as a new project', 'project.import', { ...restore, mode: 'preview', previewDigest: null });
  if (!preview.ok || preview.data.mode !== 'preview') throw new Error('project.import preview failed');
  await r.call('restores the backup as a new project', 'project.import', { ...restore, mode: 'apply', previewDigest: preview.data.summary.previewDigest });
}
