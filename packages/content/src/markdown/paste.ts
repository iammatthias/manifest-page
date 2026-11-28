import { normalizeUri } from 'micromark-util-sanitize-uri';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { checkLink, CODE_LANGUAGE_PATTERN, LIMITS } from '../policy';

/** What a paste conversion left out, for the visible paste summary (MP-CNT-002). */
export type DroppedKind =
  /** Scripts, styles, frames, embedded objects, SVG and MathML, with everything inside them. */
  | 'active-content'
  /** Inputs, buttons, menus and other form controls. */
  | 'form-control'
  /** Images, video and audio, which would be remote media. */
  | 'remote-media'
  /** Links whose target the link policy refuses. Their text is kept. */
  | 'unsafe-link'
  /** Table structure. Each row becomes a paragraph. */
  | 'table-layout';

export type PasteConversion = {
  /** Supported Markdown: LF line endings, hyphen bullets, fenced code, a terminal newline. */
  readonly markdown: string;
  readonly dropped: readonly { readonly kind: DroppedKind; readonly count: number }[];
};

type Node = DefaultTreeAdapterTypes.ChildNode;
type Element = DefaultTreeAdapterTypes.Element;

const DROPPED: Readonly<Record<string, DroppedKind>> = Object.fromEntries([
  ...'script style iframe frame frameset object embed applet noscript template svg math canvas link meta base title head portal'
    .split(' ')
    .map((tag) => [tag, 'active-content'] as const),
  ...'input button select textarea option optgroup datalist output progress meter'.split(' ').map((tag) => [tag, 'form-control'] as const),
  ...'img picture video audio source track map area'.split(' ').map((tag) => [tag, 'remote-media'] as const),
]);

const BLOCK = new Set(
  ('p div section article header footer main aside nav figure figcaption address details summary dl dt dd center form fieldset ' +
    'legend h1 h2 h3 h4 h5 h6 blockquote ul ol li pre hr table thead tbody tfoot tr td th caption body html hgroup search menu')
    .split(' '),
);
const STRONG = new Set(['strong', 'b']);
const EMPHASIS = new Set(['em', 'i', 'cite', 'dfn', 'var']);
const CODE = new Set(['code', 'kbd', 'samp', 'tt']);

/** Container nesting the output may use: a quote adds one element, a list two, and a paragraph and its inline content need room. */
const CONTAINER_DEPTH = LIMITS.elementDepth - 6;
/** Element nesting walked before the rest of a subtree is read as plain text. */
const WALK_DEPTH = 256;

const FORBIDDEN = /[^\P{Cc}\t\n\r\f]|\p{Noncharacter_Code_Point}|\p{Cs}/gu;

/**
 * Converts pasted HTML to manifest-markdown/1 (MP-CNT-002). The HTML is parsed by parse5 into
 * data and never reaches a DOM, so nothing in it runs or loads. Active content, form controls
 * and media are left out and counted; every character of kept text is escaped, so the result
 * compiles to the same text.
 */
export function htmlToMarkdown(html: string): PasteConversion {
  const dropped = new Map<DroppedKind, number>();
  const drop = (kind: DroppedKind) => dropped.set(kind, (dropped.get(kind) ?? 0) + 1);
  const blocks = renderBlocks(parseFragment(html).childNodes, { containers: 0, walk: 0, drop });
  const markdown = blocks.join('\n\n');
  return { markdown: markdown === '' ? '' : `${markdown}\n`, dropped: [...dropped].map(([kind, count]) => ({ kind, count })) };
}

type Context = { readonly containers: number; readonly walk: number; readonly drop: (kind: DroppedKind) => void };
type InlineState = { readonly strong: boolean; readonly emphasis: boolean; readonly link: boolean; readonly heading: boolean };

const isElement = (node: Node): node is Element => 'tagName' in node;
const tagOf = (node: Node) => (isElement(node) ? node.tagName : '');

function renderBlocks(nodes: readonly Node[], context: Context): string[] {
  const blocks: string[] = [];
  let inline: Node[] = [];
  const flush = () => {
    const paragraph = paragraphOf(inline, context);
    if (paragraph !== '') blocks.push(paragraph);
    inline = [];
  };
  for (const node of nodes) {
    const tag = tagOf(node);
    if (isElement(node) && DROPPED[tag]) {
      context.drop(DROPPED[tag]);
      continue;
    }
    if (!BLOCK.has(tag)) {
      inline.push(node);
      continue;
    }
    flush();
    blocks.push(...renderBlock(node as Element, context));
  }
  flush();
  return blocks;
}

function renderBlock(element: Element, context: Context): string[] {
  const deeper: Context = { ...context, walk: context.walk + 1 };
  if (context.walk > WALK_DEPTH) {
    const text = escapeLines(escapeText(collapse(textContent(element, context)).trim()));
    return text === '' ? [] : [text];
  }
  const tag = element.tagName;
  if (/^h[1-6]$/.test(tag)) {
    // A trailing run of # after a space would be read as the heading's closing sequence.
    const text = inlineOf(element.childNodes, context, { strong: false, emphasis: false, link: false, heading: true })
      .trim()
      .replace(/(^|\s)(#+)$/, '$1\\$2');
    return text === '' ? [] : [`${'#'.repeat(Number(tag[1]))} ${text}`];
  }
  switch (tag) {
    case 'hr':
      return ['---'];
    case 'pre':
      return [fencedCode(element, context)];
    case 'blockquote': {
      if (context.containers + 1 > CONTAINER_DEPTH) return renderBlocks(element.childNodes, deeper);
      const inner = renderBlocks(element.childNodes, { ...deeper, containers: context.containers + 1 });
      return inner.length === 0 ? [] : [prefixLines(inner.join('\n\n'), '> ', '>')];
    }
    case 'ul':
    case 'ol':
      return renderList(element, context);
    case 'table':
      context.drop('table-layout');
      return renderBlocks(element.childNodes, deeper);
    case 'tr': {
      const cells = element.childNodes.filter((cell) => tagOf(cell) === 'td' || tagOf(cell) === 'th');
      const text = cells
        .map((cell) => inlineOf((cell as Element).childNodes, context, { strong: false, emphasis: false, link: false, heading: true }).trim())
        .filter((cell) => cell !== '')
        .join(' ');
      return text === '' ? [] : [escapeLines(text)];
    }
    default:
      return renderBlocks(element.childNodes, deeper);
  }
}

function renderList(list: Element, context: Context): string[] {
  const deeper: Context = { ...context, walk: context.walk + 1 };
  if (context.containers + 2 > CONTAINER_DEPTH) return renderBlocks(list.childNodes, deeper);
  const inner: Context = { ...deeper, containers: context.containers + 2 };
  const start = Number(list.attrs.find((a) => a.name === 'start')?.value);
  let number = list.tagName === 'ol' && Number.isSafeInteger(start) && start >= 1 ? start : 1;
  const items: string[] = [];
  for (const child of list.childNodes) {
    const kind = isElement(child) ? DROPPED[child.tagName] : undefined;
    if (kind) {
      context.drop(kind);
      continue;
    }
    const content = (tagOf(child) === 'li' ? renderBlocks((child as Element).childNodes, inner) : renderBlocks([child], inner)).join('\n\n');
    if (content === '' && tagOf(child) !== 'li') continue;
    const marker = list.tagName === 'ol' ? `${number++}. ` : '- ';
    // An empty item is written as a marker alone, which CommonMark reads as an empty item.
    items.push(content === '' ? marker.trimEnd() : prefixLines(content, ' '.repeat(marker.length), '', marker));
  }
  return items.length === 0 ? [] : [items.join('\n')];
}

function fencedCode(pre: Element, context: Context): string {
  const code = pre.childNodes.find((child) => tagOf(child) === 'code') as Element | undefined;
  const language = code?.attrs
    .find((a) => a.name === 'class')
    ?.value.split(/\s+/)
    .map((name) => /^(?:language|lang)-(.+)$/.exec(name)?.[1])
    .find((name): name is string => name !== undefined && CODE_LANGUAGE_PATTERN.test(name));
  let text = textContent(pre, context).replace(/\r\n?/g, '\n');
  if (text.startsWith('\n')) text = text.slice(1);
  if (text !== '' && !text.endsWith('\n')) text += '\n';
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${language ?? ''}\n${text}${fence}`;
}

function paragraphOf(nodes: readonly Node[], context: Context): string {
  const text = inlineOf(nodes, context, { strong: false, emphasis: false, link: false, heading: false });
  // A hard break at either end of a paragraph would be a literal backslash.
  return escapeLines(text.replace(/^(?:\s|\\\n)+|(?:\s|\\\n)+$/g, ''));
}

function inlineOf(nodes: readonly Node[], context: Context, state: InlineState): string {
  let out = '';
  for (const node of nodes) {
    if (node.nodeName === '#text') {
      out += escapeText(collapse((node as DefaultTreeAdapterTypes.TextNode).value));
      continue;
    }
    if (!isElement(node)) continue;
    const tag = node.tagName;
    if (DROPPED[tag]) {
      context.drop(DROPPED[tag]);
      continue;
    }
    const children = () => inlineOf(node.childNodes, { ...context, walk: context.walk + 1 }, state);
    if (context.walk > WALK_DEPTH) out += escapeText(collapse(textContent(node, context)));
    else if (tag === 'br') out += state.heading ? ' ' : '\\\n';
    else if (STRONG.has(tag) && !state.strong) out += wrap('**', inlineOf(node.childNodes, context, { ...state, strong: true }));
    else if (EMPHASIS.has(tag) && !state.emphasis) out += wrap('*', inlineOf(node.childNodes, context, { ...state, emphasis: true }));
    else if (CODE.has(tag)) out += codeSpan(collapse(textContent(node, context)));
    else if (tag === 'a') out += link(node, context, state);
    else if (BLOCK.has(tag)) out += ` ${children()} `;
    else out += children();
  }
  return out;
}

function link(anchor: Element, context: Context, state: InlineState): string {
  const text = inlineOf(anchor.childNodes, context, { ...state, link: true });
  const href = anchor.attrs.find((a) => a.name === 'href')?.value.trim();
  if (state.link || href === undefined) return text;
  const target = normalizeUri(href);
  if (!checkLink(target).ok) {
    context.drop('unsafe-link');
    return text;
  }
  if (text.trim() === '') return '';
  return `[${text}](${/[()]/.test(target) ? `<${target}>` : target})`;
}

/** Wraps formatted text, keeping its outer spaces outside the delimiters so they still flank. */
function wrap(delimiter: string, text: string): string {
  const core = text.trim();
  if (core === '' || core.startsWith('\\\n') || core.endsWith('\\\n')) return text;
  const lead = text.slice(0, text.indexOf(core));
  const trail = text.slice(lead.length + core.length);
  return `${lead}${delimiter}${core}${delimiter}${trail}`;
}

function codeSpan(text: string): string {
  if (text.trim() === '') return text;
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

/** Text of a subtree, without the content of dropped elements. Iterative, since pasted HTML can nest without bound. */
function textContent(root: Element, context: Context): string {
  let text = '';
  const stack: Node[] = [...root.childNodes].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeName === '#text') text += (node as DefaultTreeAdapterTypes.TextNode).value.replace(FORBIDDEN, '');
    else if (isElement(node)) {
      const kind = DROPPED[node.tagName];
      if (kind) context.drop(kind);
      else if (node.tagName === 'br') text += '\n';
      else for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
    }
  }
  return text;
}

const collapse = (text: string) => text.replace(FORBIDDEN, '').replace(/[ \t\n\r\f]+/g, ' ');

/** Escapes every character that could start Markdown syntax inside a line of text. */
const escapeText = (text: string) => text.replace(/[\\`*_[\]<&|~$!]/g, '\\$&');

/** Escapes what only means something at the start of a line: headings, quotes, list markers, rules and directives. */
function escapeLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/^ +/, '').replace(/^([#>+=:-]|[0-9]+(?=[.)]))/, (match) => (/^[0-9]/.test(match) ? `${match}\\` : `\\${match}`)))
    .join('\n');
}

/** Prefixes every line: `first` on the first line if given, `marker` on the rest, and `blank` on empty lines. */
function prefixLines(text: string, marker: string, blank: string, first?: string): string {
  return text
    .split('\n')
    .map((line, index) => (index === 0 && first !== undefined ? first + line : line === '' ? blank || marker.trimEnd() : marker + line))
    .join('\n');
}
