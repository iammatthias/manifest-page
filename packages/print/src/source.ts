/**
 * The print content model (MP-PRT-007): the verified inert tree flattened into blocks in
 * reading order, each inline piece pointing at one source text node.
 *
 * Node indexes are pre-order positions over every inert node (elements and text), starting
 * at 0. Image occurrence IDs count `img` elements in document order.
 *
 * Presentational whitespace: a run of phrasing children of a flow container (the document
 * root, a blockquote or a list item) that holds only ASCII whitespace text, and any text
 * directly inside `ol` or `ul`, is inter-element whitespace. It is not source content and is
 * excluded from coverage. All other text, whitespace included, must be placed exactly once.
 */
import type { Hash, InertElement, InertNode } from '@manifest/content/reader';
import { overLimit } from './errors';
import { PRINT_POLICY } from './policy';

export type InlineStyle = { bold: boolean; italic: boolean; code: boolean };

/** Text drawn from a source node (source non-null) or generated furniture (source null). */
export type TextPiece = {
  kind: 'text';
  source: { nodeIndex: number } | null;
  text: string;
  start: number;
  end: number;
  style: InlineStyle;
};

export type Inline = TextPiece | { kind: 'break' };

export type BlockContext = { indent: number; quote: number };

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: Inline[]; ctx: BlockContext; marker: string | null }
  | { kind: 'paragraph'; inlines: Inline[]; ctx: BlockContext; marker: string | null }
  | { kind: 'code'; inlines: Inline[]; ctx: BlockContext; marker: string | null }
  | { kind: 'rule'; nodeIndex: number; ctx: BlockContext }
  | { kind: 'image'; occurrenceId: number; nodeIndex: number; assetHash: Hash; ctx: BlockContext; marker: string | null };

export type ImageOccurrence = { occurrenceId: number; nodeIndex: number; assetHash: Hash };

export type SourceModel = {
  blocks: Block[];
  /** Every content text node with its full length, in node order. */
  textNodes: { nodeIndex: number; length: number }[];
  images: ImageOccurrence[];
  sourceUtf16Units: number;
};

const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'blockquote', 'ol', 'ul', 'pre', 'hr']);
const WHITESPACE_ONLY = /^[\t\n\f\r ]*$/;
const PLAIN: InlineStyle = { bold: false, italic: false, code: false };

const isBlock = (node: InertNode) => node.type === 'element' && BLOCK_TAGS.has(node.tag);

export function buildSourceModel(nodes: readonly InertNode[]): SourceModel {
  const index = new Map<InertNode, number>();
  let next = 0;
  const number = (list: readonly InertNode[]) => {
    for (const node of list) {
      index.set(node, next++);
      if (node.type === 'element') number(node.children);
    }
  };
  number(nodes);

  const blocks: Block[] = [];
  const textNodes: { nodeIndex: number; length: number }[] = [];
  const images: ImageOccurrence[] = [];
  let pendingMarker: string | null = null;
  const takeMarker = () => {
    const marker = pendingMarker;
    pendingMarker = null;
    return marker;
  };

  /** A marker the next block cannot carry (a rule, a nested list, an empty item) gets a line of its own. */
  const emitMarker = (ctx: BlockContext) => {
    if (pendingMarker !== null) blocks.push({ kind: 'paragraph', inlines: [], ctx, marker: takeMarker() });
  };

  const visible = (list: readonly InertNode[]): boolean =>
    list.some((n) => (n.type === 'text' ? !WHITESPACE_ONLY.test(n.value) : n.tag === 'img' || n.tag === 'br' || visible(n.children)));

  /** Phrasing content into one or more blocks of `kind`, split around images. */
  const phrasing = (list: readonly InertNode[], kind: 'heading' | 'paragraph' | 'code', level: number, ctx: BlockContext) => {
    let inlines: Inline[] = [];
    const flush = () => {
      if (inlines.length === 0) return;
      const marker = takeMarker();
      if (kind === 'heading') blocks.push({ kind, level: level as 1, inlines, ctx, marker });
      else blocks.push({ kind, inlines, ctx, marker });
      inlines = [];
    };
    const walk = (children: readonly InertNode[], style: InlineStyle) => {
      for (const node of children) {
        if (node.type === 'text') {
          const nodeIndex = index.get(node)!;
          if (node.value.length > 0) {
            textNodes.push({ nodeIndex, length: node.value.length });
            inlines.push({ kind: 'text', source: { nodeIndex }, text: node.value, start: 0, end: node.value.length, style });
          }
          continue;
        }
        switch (node.tag) {
          case 'br':
            inlines.push({ kind: 'break' });
            break;
          case 'img': {
            flush();
            const occurrenceId = images.length;
            if (occurrenceId >= PRINT_POLICY.imageOccurrences) {
              overLimit('SIZE_LIMIT', 'imageOccurrences', occurrenceId + 1, PRINT_POLICY.imageOccurrences, 'items', 'too many image occurrences');
            }
            const occurrence = { occurrenceId, nodeIndex: index.get(node)!, assetHash: node.attrs['data-asset'] };
            images.push(occurrence);
            blocks.push({ kind: 'image', ...occurrence, ctx, marker: takeMarker() });
            break;
          }
          case 'strong':
            walk(node.children, { ...style, bold: true });
            break;
          case 'em':
            walk(node.children, { ...style, italic: true });
            break;
          case 'code':
            walk(node.children, { ...style, code: true });
            break;
          default:
            walk(node.children, style);
        }
      }
    };
    walk(list, kind === 'code' ? { ...PLAIN, code: true } : PLAIN);
    flush();
  };

  const block = (node: InertElement, ctx: BlockContext) => {
    switch (node.tag) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        phrasing(node.children, 'heading', Number(node.tag[1]), ctx);
        return;
      case 'p':
        phrasing(node.children, 'paragraph', 0, ctx);
        return;
      case 'pre':
        phrasing(node.children, 'code', 0, ctx);
        return;
      case 'hr':
        emitMarker(ctx);
        blocks.push({ kind: 'rule', nodeIndex: index.get(node)!, ctx });
        return;
      case 'blockquote':
        flow(node.children, { indent: ctx.indent + 1, quote: ctx.quote + 1 });
        return;
      case 'ol':
      case 'ul': {
        emitMarker(ctx);
        let ordinal = node.tag === 'ol' && node.attrs.start !== undefined ? BigInt(node.attrs.start) : 1n;
        for (const item of node.children) {
          if (item.type !== 'element' || item.tag !== 'li') continue;
          pendingMarker = node.tag === 'ol' ? `${ordinal}.` : '•';
          ordinal++;
          flow(item.children, { indent: ctx.indent + 1, quote: ctx.quote });
          // An empty item still shows its marker.
          emitMarker({ indent: ctx.indent + 1, quote: ctx.quote });
        }
        return;
      }
      default:
        return;
    }
  };

  const flow = (list: readonly InertNode[], ctx: BlockContext) => {
    let group: InertNode[] = [];
    const flushGroup = () => {
      if (group.length > 0 && visible(group)) phrasing(group, 'paragraph', 0, ctx);
      group = [];
    };
    for (const node of list) {
      if (isBlock(node)) {
        flushGroup();
        block(node as InertElement, ctx);
      } else {
        group.push(node);
      }
    }
    flushGroup();
  };

  flow(nodes, { indent: 0, quote: 0 });
  textNodes.sort((a, b) => a.nodeIndex - b.nodeIndex);
  return { blocks, textNodes, images, sourceUtf16Units: textNodes.reduce((sum, t) => sum + t.length, 0) };
}
