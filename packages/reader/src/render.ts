/**
 * The one renderer for an edition's content: it builds DOM from a validated manifest-html/1 tree
 * with createElement, createTextNode and setAttribute only (CONTENT.md MP-CNT-003, PROTOCOL.md
 * MP-PRO-080). Each element receives exactly the attributes the policy allows for it, plus the
 * renderer's own link and image attributes; nothing in the tree is ever parsed as markup.
 *
 * The reader page, Studio's Preview and the published card all use it. The options say how links
 * behave on each: the reader navigates, Preview opens web links but never leaves Studio for another
 * edition, and the card lets no link go anywhere.
 */
import { checkLink, type InertElement, type InertNode } from '@manifest/content/reader';
import type { Digest, ExternalImage, Treatment } from '@manifest/protocol';
import { treatedCanvas } from './canvas';

/**
 * A verified image as a Blob URL. Dimensions, when known, reserve its space before it decodes. A
 * treatment other than photo is drawn on a canvas (DESIGN.md MP2-171); an external image starts as
 * its placeholder (MP2-173).
 */
export type RenderedAsset = { url: string; width?: number; height?: number; treatment?: Treatment; external?: ExternalImage | null };

/** How `manifest-edition:` links behave. */
export type EditionLinks =
  /** The reader: a listed edition opens inside the reader; an unlisted one is refused as text. */
  | {
      kind: 'navigate';
      /** Whether the target is listed in the signed manifest. */
      isListed(hash: Digest): boolean;
      /** The reader link for a listed edition, or null when there is no link form (file sources). */
      href(hash: Digest): string | null;
      /** Activation: the reader moves to the edition itself. */
      open(hash: Digest): void;
    }
  /** Preview and the card: drawn as a link that goes nowhere. There is no signed manifest to check. */
  | { kind: 'inert' };

export type RenderOptions = {
  document: Document;
  /** A Blob URL for a verified asset, or null when the bytes are not available. Other schemes are refused. */
  asset(hash: Digest): RenderedAsset | null;
  editions: EditionLinks;
  /**
   * 'navigate' (default): web links open in a new tab, mailto opens, in-document anchors move focus.
   * 'inert': no link goes anywhere and none takes focus (the published card).
   */
  links?: 'navigate' | 'inert';
  /**
   * An in-document `#zine-` anchor was activated. `target` is the element with that id inside this
   * rendered content, or null. Default: scroll it into view and focus it. The location never changes.
   */
  onAnchor?(id: string, target: HTMLElement | null): void;
  /**
   * External images: 'tap' (default) loads one when the reader taps it, 'open' loads every one at
   * once (the publication's signed `externalImages`), 'never' only shows placeholders (the card).
   */
  externalImages?: 'tap' | 'open' | 'never';
};

export const LINK_REL = 'noreferrer noopener';

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

type Context = RenderOptions & { topLevel: WeakSet<Node> };

/** The element with `id` inside the content this render produced, wherever the fragment was inserted. */
function anchorTarget(from: Element, id: string, topLevel: WeakSet<Node>): HTMLElement | null {
  let top: Element | null = from;
  while (top && !topLevel.has(top)) top = top.parentElement;
  const scope = top?.parentNode;
  if (!scope) return null;
  for (const child of scope.childNodes) {
    if (!topLevel.has(child) || child.nodeType !== 1) continue;
    const element = child as Element;
    if (element.id === id) return element as HTMLElement;
    for (const inner of element.querySelectorAll('[id]')) if (inner.id === id) return inner as HTMLElement;
  }
  return null;
}

function refused(doc: Document) {
  // Defense in depth: the policy already refused these; the label stays as plain text.
  const span = doc.createElement('span');
  span.setAttribute('class', 'mp-refused-link');
  return span;
}

function link(element: Extract<InertElement, { tag: 'a' }>, context: Context): HTMLElement {
  const doc = context.document;
  const { href, title } = element.attrs;
  const checked = checkLink(href);
  if (!checked.ok) return refused(doc);
  const target = checked.target;
  const editions = context.editions;
  if (target.kind === 'edition' && editions.kind === 'navigate' && !editions.isListed(target.edition)) return refused(doc);

  const a = doc.createElement('a');
  if (title !== undefined) a.setAttribute('title', title);
  if (context.links === 'inert') return a;
  a.setAttribute('rel', LINK_REL);
  a.setAttribute('referrerpolicy', 'no-referrer');
  switch (target.kind) {
    case 'web':
      a.setAttribute('href', href);
      a.setAttribute('target', '_blank');
      break;
    case 'mailto':
      a.setAttribute('href', href);
      break;
    case 'anchor': {
      a.setAttribute('href', href);
      const id = href.slice(1);
      a.addEventListener('click', (event) => {
        event.preventDefault();
        const found = anchorTarget(a, id, context.topLevel);
        if (context.onAnchor) return context.onAnchor(id, found);
        if (!found) return;
        found.scrollIntoView?.({ block: 'start' });
        found.focus({ preventScroll: true });
      });
      break;
    }
    case 'edition': {
      if (editions.kind === 'inert') break;
      const edition = target.edition;
      const readerHref = editions.href(edition);
      if (readerHref === null) {
        a.setAttribute('role', 'link');
        a.setAttribute('tabindex', '0');
        a.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            editions.open(edition);
          }
        });
      } else {
        a.setAttribute('href', readerHref);
      }
      a.addEventListener('click', (event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        editions.open(edition);
      });
      break;
    }
  }
  return a;
}

function image(element: Extract<InertElement, { tag: 'img' }>, context: Context): HTMLElement {
  const doc = context.document;
  const asset = context.asset(element.attrs['data-asset']);
  if (asset === null || !asset.url.startsWith('blob:')) {
    const span = doc.createElement('span');
    span.setAttribute('class', 'mp-missing-image');
    span.appendChild(doc.createTextNode(element.attrs.alt ? `Image not available: ${element.attrs.alt}` : 'Image not available'));
    return span;
  }
  const alt = element.attrs.alt ?? '';
  const treatment = asset.treatment ?? { kind: 'photo' };
  if (treatment.kind !== 'photo') {
    const size = { width: asset.width ?? 1, height: asset.height ?? 1 };
    const canvas = treatedCanvas(doc, asset.url, size, treatment, alt);
    if (!asset.external) return canvas;
    // The frame is there at once; its button and loading code arrive with the first external image.
    const frame = doc.createElement('span');
    frame.setAttribute('class', 'mp-external');
    frame.setAttribute('data-state', 'placeholder');
    frame.appendChild(canvas);
    const external = asset.external;
    void import('./external-view').then(({ externalImage }) => externalImage(doc, canvas, external, alt, context.externalImages ?? 'tap', undefined, frame));
    return frame;
  }
  const img = doc.createElement('img');
  img.setAttribute('src', asset.url);
  img.setAttribute('alt', alt);
  if (asset.width !== undefined) img.setAttribute('width', String(asset.width));
  if (asset.height !== undefined) img.setAttribute('height', String(asset.height));
  return img;
}

function element(node: InertElement, context: Context): HTMLElement {
  const doc = context.document;
  switch (node.tag) {
    case 'a':
      return link(node, context);
    case 'img':
      return image(node, context);
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const heading = doc.createElement(node.tag);
      if (node.attrs.id !== undefined) {
        // A heading is an anchor target, so focus can land on it.
        heading.setAttribute('id', node.attrs.id);
        heading.setAttribute('tabindex', '-1');
      }
      return heading;
    }
    case 'ol': {
      const list = doc.createElement('ol');
      if (node.attrs.start !== undefined) list.setAttribute('start', node.attrs.start);
      return list;
    }
    case 'code': {
      const code = doc.createElement('code');
      if (node.attrs['data-language'] !== undefined) code.setAttribute('data-language', node.attrs['data-language']);
      return code;
    }
    default:
      return doc.createElement(node.tag);
  }
}

function append(parent: Node, nodes: readonly InertNode[], context: Context, top: boolean) {
  for (const node of nodes) {
    const built = node.type === 'text' ? context.document.createTextNode(node.value) : element(node, context);
    if (node.type === 'element' && node.tag !== 'img') append(built, node.children, context, false);
    if (top) context.topLevel.add(built);
    parent.appendChild(built);
  }
}

/** A detached fragment for the validated nodes. Insert it into the page's own content wrapper. */
export function renderInert(nodes: readonly InertNode[], options: RenderOptions): DocumentFragment {
  const fragment = options.document.createDocumentFragment();
  append(fragment, nodes, { ...options, topLevel: new WeakSet() }, true);
  return fragment;
}
