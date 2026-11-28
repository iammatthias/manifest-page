// SYNTHETIC signer and media port: see software-authenticator.ts and images.ts. The images are
// real PNG files made here; the browser optimizer has its own tests in Chromium.
import { describe, expect, test } from 'bun:test';
import { browserMedia } from '@manifest/adapters-browser/media';
import type { StudioStore } from '@manifest/adapters-browser';
import { compareDigests, encodeBase64Url, inspectBundle, recordHash, type AssetRecord } from '@manifest/protocol';
import { inertContentPolicy } from '../src';
import type { AssetStore, MediaPort } from '../src/ports/asset';
import { PROFILE } from './software-authenticator';
import { backup, browser, restoreNew } from './custody-world';
import { world, type World } from './harness';
import { pngAsset, syntheticMedia } from './images';

// Drift between the ports and the browser adapters fails tsc here.
export const adapterSatisfiesAssetPort = (store: StudioStore): AssetStore => store;
export const browserSatisfiesMediaPort = (): MediaPort => browserMedia();

const imageWorld = () => world({ host: { media: syntheticMedia() } });

async function attach(w: World, draftId: string, image: { asset: AssetRecord; hash: string }, markdown: string, alt: string) {
  const { draft } = await w.data('draft.read', { projectId: w.projectId, draftId });
  return w.data('asset.attach', { projectId: w.projectId, draftId, expectedRevision: draft.revision, asset: image.asset, alt, markdown });
}

async function publish(w: World, draftId: string) {
  const prepared = await w.ready(draftId);
  const response = await w.publish(prepared.preparationId);
  if (!response.ok) throw new Error(JSON.stringify(response.error));
  return response.data;
}

const inspectUrl = (url: string) => inspectBundle({ form: 'url', url }, { profile: PROFILE, contentPolicy: inertContentPolicy });

describe('draft images', () => {
  test('an attached image is published in the edition and the link verifies under the raster check', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId, '# One\n\nText.');
    const image = await pngAsset(64, 40);
    const markdown = `# One\n\n![A heron](asset:${image.hash})\n\nText.`;
    const attached = await attach(w, draft.id, image, markdown, 'A heron');
    expect(attached.draft.assetHashes).toEqual([image.hash]);
    expect(attached.diagnostics).toEqual([]);

    const result = await publish(w, draft.id);
    const inspection = await inspectUrl(result.url!);
    if (inspection.status !== 'verified') throw new Error(inspection.error.message);
    const edition = inspection.verified.records.get(result.editionId!);
    expect(edition?.kind === 'edition' && edition.assetHashes).toEqual([image.hash]);
    expect(inspection.verified.records.get(image.hash)).toEqual(image.asset);
  });

  test('two images are listed in raw digest order, not text order', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId, '# Two');
    const images = [await pngAsset(20, 20), await pngAsset(21, 20), await pngAsset(22, 20)].sort((a, b) => compareDigests(b.hash, a.hash));
    const [later, earlier] = images;
    const one = `# Two\n\n![first](asset:${later!.hash})`;
    await attach(w, draft.id, later!, one, 'first');
    await attach(w, draft.id, earlier!, `${one}\n\n![second](asset:${earlier!.hash})`, 'second');

    const result = await publish(w, draft.id);
    const inspection = await inspectUrl(result.url!);
    if (inspection.status !== 'verified') throw new Error(inspection.error.message);
    const edition = inspection.verified.records.get(result.editionId!);
    expect(edition?.kind === 'edition' && edition.assetHashes).toEqual([earlier!.hash, later!.hash]);
  });

  test('an image without alt text blocks publishing with a finding', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId, '# One');
    const image = await pngAsset(30, 30);
    const attached = await attach(w, draft.id, image, `# One\n\n![](asset:${image.hash})`, '');
    expect(attached.diagnostics.map((d) => d.code)).toEqual(['image-missing-alt']);
    const prepared = await w.prepare(draft.id);
    expect(prepared.state).toBe('blocked');
    expect(prepared.diagnostics).toContainEqual(expect.objectContaining({ code: 'image-missing-alt', severity: 'error', message: 'Describe each image before publishing.' }));
  });

  test('text that drops an image without detaching it is a finding, and the edition leaves the image out', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId, '# One');
    const image = await pngAsset(30, 30);
    const attached = await attach(w, draft.id, image, `# One\n\n![A coot](asset:${image.hash})`, 'A coot');
    const written = await w.data('draft.write', { projectId: w.projectId, draftId: draft.id, expectedRevision: attached.draft.revision, title: 'One', markdown: '# One\n\nNo picture.' });
    expect(written.draft.assetHashes).toEqual([image.hash]);
    expect(written.diagnostics.map((d) => d.code)).toEqual(['image-unused']);
    const prepared = await w.ready(draft.id);
    expect(prepared.diagnostics.map((d) => d.code)).toContain('image-unused');
    const edition = prepared.preview.records.find((r) => r.hash === prepared.editionId)!.record;
    expect(edition.kind === 'edition' && edition.assetHashes).toEqual([]);
  });

  test('an image in the text with no asset is a finding on save and a blocker at publishing', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const image = await pngAsset(30, 30);
    const draft = await w.draft(publicationId, `# One\n\n![Lost](asset:${image.hash})`);
    const { diagnostics } = await w.data('draft.read', { projectId: w.projectId, draftId: draft.id });
    expect(diagnostics.map((d) => d.code)).toEqual(['image-not-attached']);
    const prepared = await w.prepare(draft.id);
    expect(prepared.state).toBe('blocked');
    expect(prepared.diagnostics.map((d) => d.code)).toContain('unresolved-media');
  });

  test('detaching deletes bytes nothing else names, and keeps bytes another draft or an edition holds', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const image = await pngAsset(30, 30);
    const shown = `# One\n\n![A coot](asset:${image.hash})`;
    const a = await w.draft(publicationId, '# One', 'One');
    const b = await w.draft(publicationId, '# Two', 'Two');
    const onA = await attach(w, a.id, image, shown, 'A coot');
    const onB = await attach(w, b.id, image, shown, 'A coot');

    await w.data('asset.detach', { projectId: w.projectId, draftId: a.id, expectedRevision: onA.draft.revision, assetHash: image.hash, markdown: '# One' });
    expect((await w.store.getRecord(image.hash)).kind === 'ok' && (await w.store.getRecord(image.hash))).toMatchObject({ value: { hash: image.hash } });

    await w.data('asset.detach', { projectId: w.projectId, draftId: b.id, expectedRevision: onB.draft.revision, assetHash: image.hash, markdown: '# Two' });
    expect(await w.store.getRecord(image.hash)).toEqual({ kind: 'ok', value: null });

    // Published, the record belongs to the signed snapshot and outlives the draft's detach.
    const c = await w.draft(publicationId, '# Three', 'Three');
    const onC = await attach(w, c.id, image, `# Three\n\n![A coot](asset:${image.hash})`, 'A coot');
    await publish(w, c.id);
    const { draft } = await w.data('draft.read', { projectId: w.projectId, draftId: c.id });
    await w.data('asset.detach', { projectId: w.projectId, draftId: c.id, expectedRevision: draft.revision, assetHash: image.hash, markdown: '# Three' });
    expect(onC.draft.assetHashes).toEqual([image.hash]);
    expect((await w.data('asset.read', { projectId: w.projectId, assetHash: image.hash })).asset).toEqual(image.asset);
  });

  test('a fourth image is refused, and the draft keeps its three', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId, '# Four');
    const images = await Promise.all([10, 11, 12, 13].map((n) => pngAsset(n, n)));
    let markdown = '# Four';
    for (const [i, image] of images.slice(0, 3).entries()) {
      markdown += `\n\n![${i}](asset:${image.hash})`;
      await attach(w, draft.id, image, markdown, String(i));
    }
    const { draft: current } = await w.data('draft.read', { projectId: w.projectId, draftId: draft.id });
    const error = await w.error('asset.attach', {
      projectId: w.projectId,
      draftId: draft.id,
      expectedRevision: current.revision,
      asset: images[3]!.asset,
      alt: '3',
      markdown: `${markdown}\n\n![3](asset:${images[3]!.hash})`,
    });
    expect(error).toMatchObject({ code: 'SIZE_LIMIT', limitDetails: { resource: 'edition-assets', measured: 4, allowed: 3 } });
    expect((await w.data('draft.read', { projectId: w.projectId, draftId: draft.id })).draft.assetHashes).toHaveLength(3);
  });

  test('an edition whose images overflow a link says to use smaller images or a file', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId, '# Noise');
    // Seeded noise does not compress: three of these carry about 45,000 bytes, over the 24,000 a link may.
    let seed = 7;
    const noise = (): [number, number, number] => [(seed = (seed * 1103515245 + 12345) >>> 0) >>> 24, seed >>> 16, seed >>> 8];
    let markdown = '# Noise';
    for (const n of [0, 1, 2]) {
      const image = await pngAsset(70, 70, noise);
      markdown += `\n\n![${n}](asset:${image.hash})`;
      await attach(w, draft.id, image, markdown, String(n));
    }
    const prepared = await w.ready(draft.id);
    expect(prepared.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'SIZE_LIMIT', message: expect.stringContaining('Use smaller images, or publish it as a .manifest file instead.') }),
    );
    const asFile = await w.ready(draft.id, { outputFormat: 'file' });
    expect(asFile.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  test('optimize checks the declared type before decoding, and a host without a decoder cannot optimize', async () => {
    const media = syntheticMedia();
    const w = await world({ host: { media } });
    const gif = encodeBase64Url(new TextEncoder().encode('GIF89a'));
    const error = await w.error('asset.optimize', { bytes: gif, declaredMediaType: 'image/png', targetBytes: 16384, preferredMediaType: 'image/webp' });
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'type-mismatch', fieldPath: '/params/declaredMediaType' });
    expect(media.requests).toEqual([]);

    const bare = await world();
    const unavailable = await bare.error('asset.optimize', { bytes: 'AAAA', declaredMediaType: 'image/png', targetBytes: 16384, preferredMediaType: 'image/webp' });
    expect(unavailable).toMatchObject({ code: 'PROCESSING_LIMIT', diagnosticCode: 'media-unavailable' });
    expect(bare.service.describe().find((o) => o.name === 'asset.optimize')?.available).toBe(false);
  });

  test('selection keeps earlier editions, so a later link still carries an earlier image', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const first = await w.draft(publicationId, '# One', 'One');
    const image = await pngAsset(30, 30);
    await attach(w, first.id, image, `# One\n\n![A coot](asset:${image.hash})`, 'A coot');
    await publish(w, first.id);
    const second = await w.draft(publicationId, '# Two\n\nNo picture.', 'Two');
    const selection = await w.service.continuingSelection(w.projectId, { includeContent: true });
    const prepared = await w.ready(second.id, { selection });
    expect(prepared.preview.records.map((r) => r.hash)).toContain(image.hash);
  });

  test('a backup carries the image of a draft, and the restored draft reads it back', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId, '# One', 'One');
    const image = await pngAsset(30, 30);
    await attach(w, draft.id, image, `# One\n\n![A coot](asset:${image.hash})`, 'A coot');
    const file = await backup(w, w.projectId);

    const other = await browser(w);
    const { applied } = await restoreNew(other, file.bytes);
    const projectId = applied.projectId!;
    const { asset } = await other.data('asset.read', { projectId, assetHash: image.hash });
    expect(asset).toEqual(image.asset);
    const [restored] = (await other.data('draft.list', { projectId, publicationId: null, cursor: null, limit: 50 })).items;
    expect((await other.data('draft.read', { projectId, draftId: restored!.id })).draft.assetHashes).toEqual([image.hash]);
  });
});

describe('treated images (DESIGN.md section 25)', () => {
  test('a version 2 asset with its treatment attaches, reads back and publishes into a link', async () => {
    const w = await imageWorld();
    const { publicationId } = await w.publication();
    const plain = await pngAsset(64, 40);
    const asset: AssetRecord = { ...plain.asset, v: 2, treatment: { kind: 'dither', method: 'atkinson', tones: 2 }, external: null } as AssetRecord;
    const hash = await recordHash(asset);
    const draft = await w.draft(publicationId, '# Treated\n\nText.\n', 'Treated');
    await attach(w, draft.id, { asset, hash }, `# Treated\n\n![A gate](asset:${hash})\n`, 'A gate');
    expect((await w.data('asset.read', { projectId: w.projectId, assetHash: hash })).asset).toEqual(asset);
    const published = await publish(w, draft.id);
    expect(published.url).toStartWith("https://manifest.page/read#");
  });
});
