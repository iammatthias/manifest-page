// SYNTHETIC signer: see ../deterministic.ts.
import { defaultSelection } from '../harness';
import type { Recorder } from './recorder';

export async function record(r: Recorder) {
  const { w } = r;
  const projectId = w.projectId;
  const { publicationId } = await w.publication();
  const draft = await w.draft(publicationId);
  const prepare = { projectId, draftId: draft.id, expectedRevision: draft.revision, selection: defaultSelection(), includeSource: false, outputFormat: 'url' as const };

  const prepared = await r.call('freezes the draft into an unsigned preparation', 'edition.prepare', prepare);
  if (!prepared.ok || prepared.data.state === 'blocked') throw new Error('edition.prepare failed');
  await r.call('a stale draft revision fails', 'edition.prepare', { ...prepare, expectedRevision: draft.revision + 1 });

  const { preparationId } = prepared.data;
  await r.call('reads the preparation back', 'preparation.read', { projectId, preparationId });
  const publishId = r.newRequestId();
  await r.call('signs and commits the preparation', 'edition.publish', { projectId, preparationId }, publishId);
  await r.call('a replayed request returns the same receipt', 'edition.publish', { projectId, preparationId }, publishId);
  await r.call('a reused request id for another preparation conflicts', 'edition.publish', { projectId, preparationId: 'A'.repeat(43) }, publishId);
  await r.call('a committed preparation is no longer readable', 'preparation.read', { projectId, preparationId });

  const blocked = await w.draft(publicationId, '# Hi\n\n<script>alert(1)</script>\n', 'Raw HTML');
  await r.call('raw HTML blocks preparation', 'edition.prepare', { ...prepare, draftId: blocked.id, expectedRevision: blocked.revision });

  const next = await w.draft(publicationId, '# Issue two\n\nThe river again.\n', 'Issue two');
  const continued = await r.call('continues the signed catalog with a second edition', 'edition.prepare', {
    ...prepare,
    draftId: next.id,
    expectedRevision: next.revision,
    selection: await w.service.continuingSelection(projectId, { includeContent: true }),
  });
  if (!continued.ok || continued.data.state === 'blocked') throw new Error('edition.prepare failed');
  const second = continued.data;
  await r.call('discards a preparation', 'edition.discardPreparation', { projectId, preparationId: second.preparationId });
  await r.call('discarding again reports nothing discarded', 'edition.discardPreparation', { projectId, preparationId: second.preparationId });
  await r.call('a discarded preparation cannot be published', 'edition.publish', { projectId, preparationId: second.preparationId });

  await r.call('a committed preparation under a new request id returns its receipt', 'edition.publish', { projectId, preparationId });
  await r.call('preparing the published draft unchanged warns that it repeats the latest edition', 'edition.prepare', { ...prepare, expectedRevision: draft.revision });

  const revision = (await w.data('publisher.read', { projectId })).projectRevision;
  const unbound = (await w.data('draft.create', { projectId, publicationId: null, expectedRevision: revision, title: 'Loose', markdown: '# Loose\n' })).draft;
  await r.call('a draft with no publication cannot be prepared', 'edition.prepare', { ...prepare, draftId: unbound.id, expectedRevision: unbound.revision });
}
