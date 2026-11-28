/**
 * The item summary: plain text taken from the validated inert tree of an edition's document. No
 * markup, link target or image reaches the feed, only the words a reader sees (RSS-EXTENSION.md:
 * "The initial export uses textual excerpts and complete item links").
 */
import type { InertNode } from '@manifest/content/reader';

/** Code points kept before the excerpt is cut at a word boundary. */
export const EXCERPT_CODE_POINTS = 480;

const BLOCKS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'blockquote', 'ol', 'ul', 'li', 'pre', 'hr', 'br']);

function collect(nodes: readonly InertNode[], out: string[]) {
  for (const node of nodes) {
    if (node.type === 'text') {
      out.push(node.value);
    } else if (node.tag !== 'img') {
      const block = BLOCKS.has(node.tag);
      if (block) out.push(' ');
      collect(node.children, out);
      if (block) out.push(' ');
    }
  }
}

const textOf = (nodes: readonly InertNode[]) => {
  const out: string[] = [];
  collect(nodes, out);
  return out.join('').replace(/\s+/gu, ' ').trim();
};

/**
 * The opening of the document as one line of text, at most EXCERPT_CODE_POINTS code points plus
 * an ellipsis. A first heading equal to the edition title is skipped, since the item already
 * carries the title.
 */
export function excerpt(nodes: readonly InertNode[], title: string): string {
  const [first, ...rest] = nodes.filter((node) => node.type === 'element' || /\S/u.test(node.value));
  const body = first?.type === 'element' && /^h[1-6]$/.test(first.tag) && textOf([first]) === title.trim() ? rest : nodes;
  const text = textOf(body);
  const points = [...text];
  if (points.length <= EXCERPT_CODE_POINTS) return text;
  const cut = points.slice(0, EXCERPT_CODE_POINTS).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > EXCERPT_CODE_POINTS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
