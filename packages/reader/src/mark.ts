/**
 * The publisher mark (factory/amendments.md): the brand's arched window with seeded hills. This
 * reproduces apps/web/src/brand/hills.ts exactly; test/mark.test.ts pins its output. The mark is
 * decorative and never an identity check on its own (MP-ARC-017, MP-PRO-084).
 */
import { decodeBase64Url, type Digest } from '@manifest/protocol';

import { ARCH_PATH, hillPath, seedFromIdentity } from '@manifest/brand';

export { ARCH_PATH, hillPath, seedFromIdentity };

const SVG = 'http://www.w3.org/2000/svg';

/** The seed of a mark for an identity: a publication id on a publication's pages, a publisher id where the publisher itself is shown. */
export const markSeed = (id: Digest) => seedFromIdentity(decodeBase64Url(id));

/** A decorative SVG mark for a publisher fingerprint, hidden from assistive technology. */
export function publisherMark(doc: Document, publisherId: Digest, size = 44): SVGSVGElement {
  return seededMark(doc, markSeed(publisherId), size);
}

/** A publication's own mark, seeded from its publication id, so each publication of one publisher draws its own hills. */
export function publicationMark(doc: Document, publicationId: Digest, size = 44): SVGSVGElement {
  return seededMark(doc, markSeed(publicationId), size);
}

function seededMark(doc: Document, seed: number, size: number): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  for (const [name, value] of [['class', 'mp-mark mr-mark'], ['width', String(size)], ['height', String(size)], ['viewBox', '0 0 100 100'], ['fill', 'none'], ['aria-hidden', 'true'], ['focusable', 'false']]) {
    svg.setAttribute(name!, value!);
  }
  const part = (tag: string, attributes: Record<string, string>) => {
    const node = doc.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    svg.appendChild(node);
  };
  part('path', { class: 'mp-mark-frame mr-mark-frame', d: ARCH_PATH, 'stroke-width': '5' });
  part('path', { class: 'mp-mark-hills mr-mark-hills', d: hillPath(seed) });
  part('circle', { class: 'mp-mark-sun mr-mark-sun', cx: '50', cy: '46', r: '10' });
  return svg;
}

/** The Studio's short form: the first six bytes as hex in groups of four (apps/web/src/studio/setup.ts). */
export function shortFingerprint(publisherId: Digest): string {
  const hex = [...decodeBase64Url(publisherId).subarray(0, 6)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{4}/g)!.join(' ');
}
