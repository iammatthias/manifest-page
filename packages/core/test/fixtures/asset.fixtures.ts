// SYNTHETIC signer and media port: see ../deterministic.ts and ../images.ts.
import { encodeBase64Url, recordHash, type AssetRecord } from '@manifest/protocol';
import { png, pngAsset, syntheticMedia } from '../images';
import type { Recorder } from './recorder';

export const options = { host: { media: syntheticMedia() } };

export async function record(r: Recorder) {
  const { w } = r;
  const projectId = w.projectId;
  const { publicationId } = await w.publication();
  const draft = await w.draft(publicationId, '# Issue one\n\nThe river.\n');
  const source = encodeBase64Url(png(64, 48));

  const optimized = await r.call('optimizes a PNG', 'asset.optimize', { bytes: source, declaredMediaType: 'image/png', targetBytes: 16384, preferredMediaType: 'image/webp' });
  if (!optimized.ok) throw new Error('asset.optimize failed');
  await r.call('bytes that are not the declared type fail', 'asset.optimize', { bytes: source, declaredMediaType: 'image/jpeg', targetBytes: 16384, preferredMediaType: 'image/webp' });
  await r.call('an image that cannot reach the target fails', 'asset.optimize', { bytes: source, declaredMediaType: 'image/png', targetBytes: 256, preferredMediaType: 'image/webp' });

  const { asset, hash } = optimized.data;
  const shown = `# Issue one\n\n![The river at dawn](asset:${hash})\n\nThe river.\n`;
  const attach = { projectId, draftId: draft.id, asset, alt: 'The river at dawn' };
  await r.call('Markdown that does not show the image fails', 'asset.attach', { ...attach, expectedRevision: draft.revision, markdown: draft.markdown });
  await r.call('alt text that differs from the Markdown fails', 'asset.attach', { ...attach, alt: 'A river', expectedRevision: draft.revision, markdown: shown });
  const broken = { ...asset, width: asset.width + 1 };
  await r.call('an asset whose size does not match its bytes fails', 'asset.attach', { ...attach, asset: broken, expectedRevision: draft.revision, markdown: shown });
  const attached = await r.call('attaches an image with its Markdown', 'asset.attach', { ...attach, expectedRevision: draft.revision, markdown: shown });
  if (!attached.ok) throw new Error('asset.attach failed');
  await r.call('a stale draft revision fails', 'asset.attach', { ...attach, expectedRevision: draft.revision, markdown: shown });

  await r.call('reads an attached image', 'asset.read', { projectId, assetHash: hash });
  const other = await pngAsset(8, 8);
  await r.call('an image the project does not hold fails', 'asset.read', { projectId, assetHash: other.hash });

  const revision = attached.data.draft.revision;
  await r.call('Markdown that still shows the image fails', 'asset.detach', { projectId, draftId: draft.id, expectedRevision: revision, assetHash: hash, markdown: shown });
  const detached = await r.call('detaches the image with its Markdown', 'asset.detach', { projectId, draftId: draft.id, expectedRevision: revision, assetHash: hash, markdown: draft.markdown });
  await r.call('a detached image is gone', 'asset.read', { projectId, assetHash: hash });

  // DESIGN.md section 25: an asset of version 2 says how it is drawn.
  if (!detached.ok) throw new Error('asset.detach failed');
  const treated = { ...other.asset, v: 2, treatment: { kind: 'dots' }, external: null } as AssetRecord;
  const treatedHash = await recordHash(treated);
  await r.call('attaches an image drawn as dots (an asset of version 2)', 'asset.attach', {
    projectId,
    draftId: draft.id,
    expectedRevision: detached.data.draft.revision,
    asset: treated,
    alt: 'Dots',
    markdown: `# Issue one\n\n![Dots](asset:${treatedHash})\n\nThe river.\n`,
  });
}
