// SYNTHETIC signer and media port (packages/core/test/images.ts): the optimizer's own decoding is
// tested in Chromium by tests/e2e/images.ts. The files are real PNG bytes made here.
import { describe, expect, test } from 'bun:test';
import type { DraftId, Revision } from '../../packages/editor/src/index';
import { Author } from '../../apps/web/src/studio/author';
import { draftService } from '../../apps/web/src/studio/drafts';
import { IMAGE_TEXT, StudioImages, withImageReplaced, withoutImage, type ImageProgress } from '../../apps/web/src/studio/images';
import { exifOrientation } from '../../packages/adapters-browser/src/media/source';
import { DESCRIBE_EACH, emptyDraftBlocker } from '../../apps/web/src/studio/publish';
import { world } from '../../packages/core/test/harness';
import { png, syntheticMedia } from '../../packages/core/test/images';

async function studio() {
  const w = await world({ host: { media: syntheticMedia() } });
  const { publicationId } = await w.publication();
  const author = new Author(w.service, w.projectId);
  const problems: string[] = [];
  const images = new StudioImages(author, (message) => problems.push(message));
  const drafts = images.drafts(draftService(author));
  const draft = await w.draft(publicationId, '# One\n\nText.\n', 'One');
  await drafts.load(draft.id as DraftId);
  const read = async () => (await w.data('draft.read', { projectId: w.projectId, draftId: draft.id })).draft;
  const save = async (markdown: string, title = 'One') => {
    const result = await drafts.save(draft.id as DraftId, { title, markdown }, (await read()).revision as Revision);
    if (result.kind !== 'saved') throw new Error(JSON.stringify(result));
    return read();
  };
  return { w, images, drafts, read, save, problems };
}

const file = (bytes: Uint8Array | string, name = 'picture.png') => new File([bytes as BlobPart], name);

async function ready(images: StudioImages, source = png(64, 48)) {
  const progress = await images.addImage(file(source));
  if (progress.kind !== 'ready') throw new Error(JSON.stringify(progress));
  return progress.image;
}

describe('Studio images', () => {
  test('adding reports reading, then optimizing, then the image with its measured link cost', async () => {
    const { images } = await studio();
    const seen: ImageProgress['kind'][] = [];
    const progress = await images.addImage(file(png(64, 48)), { onProgress: (p) => seen.push(p.kind) });
    expect(seen).toEqual(['reading', 'optimizing', 'ready']);
    if (progress.kind !== 'ready') throw new Error('not ready');
    expect(progress.image).toMatchObject({ width: 40, height: 30, src: `asset:${progress.image.hash}` });
    expect(progress.image.linkBytes).toBeGreaterThan(progress.image.bytes * 0.9);
  });

  test.each([
    ['an SVG', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'svg'],
    ['a GIF', 'GIF89a\u0001\u0000\u0001\u0000', 'gif'],
    ['a text file', 'hello', 'unsupported'],
  ])('%s is refused with its own reason before anything is optimized', async (_, bytes, problem) => {
    const { images, w } = await studio();
    const progress = await images.addImage(file(bytes));
    expect(progress).toMatchObject({ kind: 'failed', problem });
    expect(w.deps.media && (w.deps.media as ReturnType<typeof syntheticMedia>).requests).toEqual([]);
  });

  test('an animated PNG is refused as moving', async () => {
    const { images } = await studio();
    const still = png(8, 8);
    const actl = Uint8Array.of(0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0);
    const animated = new Uint8Array([...still.subarray(0, 33), ...actl, ...still.subarray(33)]);
    expect(await images.addImage(file(animated))).toEqual({ kind: 'failed', problem: 'animated', message: 'Animated images cannot be added. Use JPEG, PNG or WebP.' });
  });

  test('a file over 20 MB is read, not refused for its size (owner, 2026-11-23); an unreadable one says what to do and keeps its numbers off the screen', async () => {
    const { images } = await studio();
    const huge = { size: 48 * 1024 * 1024, type: 'image/jpeg', name: 'huge.jpg', arrayBuffer: () => Promise.reject(new Error('read')) } as unknown as File;
    const out = await images.addImage(huge);
    expect(out).toMatchObject({ kind: 'failed', problem: 'malformed' });
    expect(out.kind === 'failed' && out.message).toBe('This file could not be read. Choose another.');
  });

  test('the save that shows an image attaches it, the save that drops it detaches it, and undo attaches it again', async () => {
    const { images, save } = await studio();
    const image = await ready(images);
    const shown = `# One\n\n![A heron](${image.src})\n\nText.\n`;
    expect((await save(shown)).assetHashes).toEqual([image.hash]);
    expect(images.resolver.resolve(image.src)).toStartWith('blob:');
    expect(images.renderAsset(image.hash)).toMatchObject({ width: 40, height: 30 });

    const removed = images.removeImage(shown, image.hash);
    expect(removed).toBe('# One\n\nText.\n');
    expect((await save(removed)).assetHashes).toEqual([]);
    // Undo puts the text back; the page still has the bytes, so the save attaches them again.
    expect((await save(shown)).assetHashes).toEqual([image.hash]);
  });

  test('a title change in the same save is kept', async () => {
    const { images, save } = await studio();
    const image = await ready(images);
    const saved = await save(`# One\n\n![x](${image.src})\n`, 'One, with a picture');
    expect(saved).toMatchObject({ title: 'One, with a picture', assetHashes: [image.hash] });
  });

  test('replacing points the image at the new asset and releases the old one', async () => {
    const { images, save, w } = await studio();
    const first = await ready(images);
    const shown = `# One\n\n![A heron](${first.src})\n`;
    await save(shown);
    const replaced = await images.replaceImage(shown, first.hash, file(png(10, 10)), { targetBytes: 9000 });
    if (replaced.progress.kind !== 'ready') throw new Error('not ready');
    const second = replaced.progress.image;
    expect(replaced.markdown).toBe(`# One\n\n![A heron](${second.src})\n`);
    expect((await save(replaced.markdown)).assetHashes).toEqual([second.hash]);
    expect(await w.store.getRecord(first.hash)).toEqual({ kind: 'ok', value: null });
  });

  test('a fourth image is not attached: the text is saved and the limit is said', async () => {
    const { images, save, read, drafts, problems } = await studio();
    let markdown = '# One';
    for (const target of [4000, 5000, 6000]) {
      const progress = await images.addImage(file(png(20, 20)), { targetBytes: target });
      if (progress.kind !== 'ready') throw new Error('not ready');
      markdown += `\n\n![${target}](${progress.image.src})`;
    }
    await save(markdown);
    const fourth = await images.addImage(file(png(20, 20)), { targetBytes: 7000 });
    if (fourth.kind !== 'ready') throw new Error('not ready');
    const before = await read();
    const result = await drafts.save(before.id as DraftId, { title: 'One', markdown: `${markdown}\n\n![7000](${fourth.image.src})` }, before.revision as Revision);
    const after = await read();
    expect(result).toEqual({ kind: 'saved', revision: after.revision as Revision });
    expect(after.markdown).toContain(fourth.image.src);
    expect(after.assetHashes).toEqual(before.assetHashes);
    expect(problems).toEqual([IMAGE_TEXT.tooMany]);
  });

  test('the size estimate grows with each image and says when the edition must be a file', async () => {
    const { images } = await studio();
    const image = await ready(images);
    const without = await images.fit('One', '# One\n\nText.', 0);
    const withImage = await images.fit('One', `# One\n\n![x](${image.src})\n\nText.`, 0);
    expect(withImage.imageBytes).toBe(image.linkBytes);
    expect(withImage.linkCharacters - without.linkCharacters).toBeGreaterThanOrEqual(Math.ceil(image.linkBytes / 0.75));
    expect(withImage.kind).toBe('link');
    expect((await images.fit('One', `![x](${image.src})`, 31_000)).kind).toBe('file');
    expect(await images.targetFor('One', '# One', 0)).toBe(16384);
    expect(await images.targetFor('One', '# One', 20_000)).toBeLessThan(16384);
  });

  test("the editor's image tool refuses a fourth image before reading it, counting pictures still being made", async () => {
    const { images } = await studio();
    const tool = images.tool(() => 0);
    const a = 'A'.repeat(43);
    const b = `${'B'.repeat(42)}A`;
    const two = { title: 'One', markdown: `![](asset:${a})\n\n![](asset:${b})\n\n![again](asset:${a})` };
    const unread = { size: 10, name: 'x.png', slice: () => new Blob(), arrayBuffer: () => Promise.reject(new Error('read')) } as unknown as File;
    expect(await tool.add(unread, two, 1)).toEqual({ kind: 'refused', message: 'An issue holds 3 images. Remove one first.' });
    const added = await tool.add(file(png(64, 48)), two, 0);
    expect(added.kind === 'image' && added.image.src.startsWith('asset:') && added.image.alt === '').toBe(true);
    // Without HEIC in the list, the iPhone photo picker hands over a JPEG it converted itself.
    expect(tool.accept).toBe('image/jpeg,image/png,image/webp');
  });

  test("the placeholder's shape comes from the header, turned by EXIF orientation", async () => {
    const { images } = await studio();
    const tool = images.tool(() => 0);
    expect(await tool.ratio!(file(png(64, 48)))).toBeCloseTo(64 / 48);
    const jpeg = (orientation: number) => {
      const exif = [0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
      const sof = [0xff, 0xc0, 0, 17, 8, 0, 30, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
      return Uint8Array.from([0xff, 0xd8, ...exif, ...sof, 0xff, 0xd9]);
    };
    expect(exifOrientation(jpeg(6))).toBe(6);
    expect(exifOrientation(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9))).toBe(1);
    expect(await tool.ratio!(file(jpeg(1), 'a.jpg'))).toBeCloseTo(40 / 30);
    expect(await tool.ratio!(file(jpeg(6), 'a.jpg'))).toBeCloseTo(30 / 40);
  });

  test('an image with no description stops publishing before anything is prepared', () => {
    const a = 'A'.repeat(43);
    expect(emptyDraftBlocker({ title: 'One', markdown: `Text\n\n![](asset:${a})` })).toEqual({ message: DESCRIBE_EACH, range: null, place: 'image' });
    expect(emptyDraftBlocker({ title: 'One', markdown: `Text\n\n![Hills](asset:${a})` })).toBeNull();
  });

  test('Markdown helpers keep other text and other images', () => {
    const a = 'A'.repeat(43);
    const b = 'B'.repeat(43);
    const text = `Before ![one](asset:${a}) after.\n\n![two](asset:${b})\n\nEnd`;
    expect(withoutImage(text, b)).toBe(`Before ![one](asset:${a}) after.\n\nEnd`);
    expect(withoutImage(text, a)).toBe(`Before  after.\n\n![two](asset:${b})\n\nEnd`);
    expect(withImageReplaced(text, a, b)).toBe(`Before ![one](asset:${b}) after.\n\n![two](asset:${b})\n\nEnd`);
  });
});
