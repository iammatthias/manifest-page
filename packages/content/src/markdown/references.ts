import type { Definition, Nodes } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import type { DraftReferences } from '@manifest/protocol';
import { isHash } from '../policy';
import { checkSourceBudget } from './budget';

const ASSET_PREFIX = 'asset:';

/**
 * The images a draft's Markdown shows, for the draft codec's reference check (MP-DRF-003): each
 * `asset:<hash>` image's hash in document order, and how many images point anywhere else. It
 * reads the Markdown as the compiler does, after the same source budget.
 */
export function draftReferences(markdown: string): DraftReferences {
  const overBudget = checkSourceBudget(markdown);
  if (overBudget) return { ok: false, message: overBudget.message };
  const root = fromMarkdown(markdown);
  const definitions = new Map<string, Definition>();
  const images: string[] = [];
  const stack: Nodes[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    if (node.type === 'image') images.push(node.url);
    // A reference resolves after every definition is known, so it is kept as its identifier.
    if (node.type === 'imageReference') images.push(`\0${node.identifier}`);
    if ('children' in node) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  const assets: string[] = [];
  let unresolved = 0;
  for (const image of images) {
    const url = image.startsWith('\0') ? definitions.get(image.slice(1))?.url : image;
    const hash = url?.startsWith(ASSET_PREFIX) ? url.slice(ASSET_PREFIX.length) : null;
    if (hash !== null && isHash(hash)) assets.push(hash);
    else unresolved++;
  }
  return { ok: true, assets, unresolved };
}
