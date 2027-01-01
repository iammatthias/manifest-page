// A publication's mark is its own: seeded from the publication id, so two publications of one
// publisher draw different hills, and one publication draws the same mark in Studio and on its page.
import { expect, test } from 'bun:test';
import { hillPath } from '../../packages/brand/src/index';
import { encodeBase64Url, publicationIdOf } from '../../packages/protocol/src/index';
import { publicationMark, publisherMark } from '../../packages/reader/src/mark';
import { publicationSeed } from '../../apps/web/src/studio/look';

/** Just enough of a Document for the reader's mark builder. */
type Node = { attrs: Record<string, string>; children: Node[]; setAttribute(k: string, v: string): void; appendChild(c: Node): void };
const doc = {
  createElementNS: (): Node => {
    const node: Node = { attrs: {}, children: [], setAttribute: (k, v) => void (node.attrs[k] = v), appendChild: (c) => void node.children.push(c) };
    return node;
  },
} as unknown as Document;
const hills = (svg: unknown) => (svg as Node).children.find((c) => c.attrs['class']?.includes('mp-mark-hills'))!.attrs['d']!;
const publisherId = encodeBase64Url(new Uint8Array(32).map((_, i) => i * 7 + 3));

test('two publications of one publisher get different mark paths, and neither is the publisher mark', async () => {
  const [first, second] = await Promise.all([publicationIdOf(publisherId, 'valley'), publicationIdOf(publisherId, 'hill')]);
  const a = hills(publicationMark(doc, first));
  const b = hills(publicationMark(doc, second));
  expect(a).not.toBe(b);
  expect([a, b]).not.toContain(hills(publisherMark(doc, publisherId)));
});

test('one publication draws the same mark in Studio (the brand kit, seeded by publicationSeed) and on its page', async () => {
  const id = await publicationIdOf(publisherId, 'valley');
  expect(hillPath(publicationSeed(id))).toBe(hills(publicationMark(doc, id, 24)));
});
