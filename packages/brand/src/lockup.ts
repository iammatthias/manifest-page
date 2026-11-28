import { ARCH_PATH, hillPath } from './hills';

const SVG = 'http://www.w3.org/2000/svg';
export const BRAND_SEED = 12847;

export interface LockupOptions {
  /** The surface label shown after the wordmark, in title case: "Studio" or "Docs". The reader has none. */
  surface?: string;
  /** When set, the lockup is a link to this address. */
  href?: string;
  size?: number;
}

function svgChild(doc: Document, name: string, attributes: Record<string, string>): SVGElement {
  const element = doc.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

export function createMark(doc: Document, seed: number, size: number): SVGElement {
  const mark = svgChild(doc, 'svg', {
    class: 'mp-mark',
    width: String(size),
    height: String(size),
    viewBox: '0 0 100 100',
    fill: 'none',
    'aria-hidden': 'true',
  });
  mark.appendChild(svgChild(doc, 'path', { class: 'mp-mark-frame', d: ARCH_PATH, 'stroke-width': '5' }));
  mark.appendChild(svgChild(doc, 'path', { class: 'mp-mark-hills', d: hillPath(seed) }));
  mark.appendChild(svgChild(doc, 'circle', { class: 'mp-mark-sun', cx: '50', cy: '46', r: '10' }));
  return mark;
}

export const PUBLISHED_WITH = 'Published with';

/**
 * The one line of manifest.page on a publication's own pages: "Published with manifest.page", words
 * only, so the publication's own mark is the one arch on its page. `href` is the reader home on the current host.
 */
export function createPublishedWith(doc: Document, href: string): HTMLElement {
  const line = doc.createElement('p');
  line.className = 'mp-published-with';
  line.append(`${PUBLISHED_WITH} `);
  const link = doc.createElement('a');
  link.setAttribute('href', href);
  link.textContent = 'manifest.page';
  line.appendChild(link);
  return line;
}

/** The mark, the wordmark and an optional surface label (README, Marks; chrome.css draws them). Every surface header uses this. */
export function createLockup(doc: Document, { surface, href, size = 24 }: LockupOptions = {}): HTMLElement {
  const lockup = doc.createElement(href === undefined ? 'p' : 'a');
  lockup.className = 'mp-lockup';
  if (href !== undefined) lockup.setAttribute('href', href);
  lockup.appendChild(createMark(doc, BRAND_SEED, size));

  const wordmark = doc.createElement('span');
  wordmark.className = 'mp-wordmark';
  wordmark.append('manifest');
  const tld = doc.createElement('span');
  tld.className = 'mp-wordmark-tld';
  tld.textContent = '.page';
  wordmark.appendChild(tld);
  if (surface) {
    const label = doc.createElement('span');
    label.className = 'mp-surface';
    label.textContent = surface;
    wordmark.appendChild(label);
  }
  lockup.appendChild(wordmark);
  return lockup;
}
