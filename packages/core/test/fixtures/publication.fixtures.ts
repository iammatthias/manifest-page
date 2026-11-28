// SYNTHETIC signer: see ../deterministic.ts.
import type { Recorder } from './recorder';

export async function record(r: Recorder) {
  const { w } = r;
  const projectId = w.projectId;
  const revision = async () => (await w.data('publisher.read', { projectId })).projectRevision;
  const base = { projectId, publisherId: w.publisherId, title: 'Field Notes', description: 'A zine about walking.', branding: null };

  const created = await r.call('creates with default branding and RSS off', 'publication.create', { ...base, expectedRevision: await revision() });
  if (!created.ok) throw new Error('publication.create failed');
  await r.call('a stale project revision fails', 'publication.create', { ...base, expectedRevision: (await revision()) + 5 });
  const { publication } = created.data;
  await r.call('updates the settings', 'publication.update', {
    projectId,
    publicationId: publication.publicationId,
    expectedRevision: publication.settingsRevision,
    title: 'Field Notes, revised',
    description: publication.description,
    branding: { ...publication.branding, palette: 'night' },
    rssEnabled: true,
  });
  await r.call('a stale settings revision fails', 'publication.update', {
    projectId,
    publicationId: publication.publicationId,
    expectedRevision: publication.settingsRevision,
    title: 'Lost update',
    description: '',
    branding: publication.branding,
    rssEnabled: false,
  });
  await r.call('creates a second publication', 'publication.create', { ...base, title: 'Night Walks', expectedRevision: await revision() });
  const first = await r.call('lists the first page', 'publication.list', { projectId, cursor: null, limit: 1 });
  if (!first.ok) throw new Error('publication.list failed');
  await r.call('lists the next page', 'publication.list', { projectId, cursor: first.data.nextCursor, limit: 1 });
  await r.call('a malformed cursor fails', 'publication.list', { projectId, cursor: 'not-a-cursor', limit: 1 });
}
