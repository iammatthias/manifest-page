// SYNTHETIC signer: see ../deterministic.ts.
import type { Recorder } from './recorder';

export async function record(r: Recorder) {
  const { w } = r;
  const { publicationId } = await w.publication();
  const published = await w.publish((await w.ready((await w.draft(publicationId)).id)).preparationId);
  if (!published.ok) throw new Error('edition.publish failed');
  const { url, snapshotHash, editionId } = published.data;

  await r.call('exports the committed snapshot as a link', 'bundle.export', { sessionId: null, snapshotHash, editionIds: [], selectedEditionId: editionId, outputFormat: 'url' });
  const file = await r.call('exports one edition as a file', 'bundle.export', {
    sessionId: null,
    snapshotHash,
    editionIds: [editionId!],
    selectedEditionId: editionId,
    outputFormat: 'file',
  });
  if (!file.ok) throw new Error('bundle.export failed');
  await r.call('an unknown snapshot is missing', 'bundle.export', { sessionId: null, snapshotHash: 'A'.repeat(43), editionIds: [], selectedEditionId: null, outputFormat: 'url' });

  await r.call('a published link verifies', 'bundle.inspect', { input: { kind: 'url', url: url! }, useLocalLibrary: false });
  await r.call('exported file bytes verify', 'bundle.inspect', { input: { kind: 'file', bytes: file.data.bytes }, useLocalLibrary: false });
  const tampered = url!.replace(/#p=(.{40})(.)/, (_, head: string, c: string) => `#p=${head}${c === 'A' ? 'B' : 'A'}`);
  await r.call('a tampered link is invalid with its protocol code', 'bundle.inspect', { input: { kind: 'url', url: tampered }, useLocalLibrary: false });
}
