// The one renderer for an edition's content is the reader's (@manifest/reader/render). Studio uses it
// for Preview, the publish and published cards and the look samples, so they draw exactly as the
// publication's page does, images included: Studio's images (images.ts) are handed in once.
import type { InertNode, RenderEdition } from '@manifest/editor';
import { renderInert, type RenderedAsset } from '@manifest/reader/render';

type Assets = (hash: string) => RenderedAsset | null;
let assets: Assets = () => null;

/** Studio's images for every edition drawn on this page (`StudioImages.renderAsset`). */
export function useAssets(source: Assets): () => void {
  assets = source;
  return () => {
    if (assets === source) assets = () => null;
  };
}

/** Preview: web links open, links to other editions go nowhere. */
export const renderEdition: RenderEdition = (nodes, { document, onAnchor }) =>
  renderInert(nodes, { document, asset: (hash) => assets(hash), editions: { kind: 'inert' }, ...(onAnchor ? { onAnchor } : {}) });

/** A card or a sample: no link goes anywhere and none takes focus. */
export const renderCard = (nodes: readonly InertNode[], document: Document) => renderInert(nodes, { document, asset: (hash) => assets(hash), editions: { kind: 'inert' }, links: 'inert', externalImages: 'never' });
