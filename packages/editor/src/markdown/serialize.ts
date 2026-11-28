import type { BlockContent, Code, List, ListItem, Nodes, Parents, PhrasingContent, Root, RootContent } from 'mdast';
import { type Handle, type Options, type State, type Unsafe, defaultHandlers, toMarkdown } from 'mdast-util-to-markdown';
import type { Mark, Node } from 'prosemirror-model';
import { known, type WrittenBlock } from './memo';
import { type ListMarker, sameFormat, schema } from './schema';

const { nodes, marks } = schema;
/** Mark names in schema order, which is drawing order: earlier marks sit outside later ones. */
const RANK = Object.keys(schema.marks);

/** Source kept byte for byte: a literal block. */
interface Verbatim {
  type: 'verbatim';
  value: string;
  first: ListMarker | null;
  last: ListMarker | null;
}

/**
 * A backslash in text, written as `\\` directly. Left to the escaper, a bare backslash before a
 * character that emphasis then writes as a character reference would escape the reference.
 */
interface Backslash {
  type: 'backslash';
}


/**
 * Characters that are plain text in CommonMark but start syntax the dialect excludes
 * (MP-CNT-002). Unescaped, a rich edit could turn a writer's text into a table, strikethrough,
 * math or a directive, which the compiler then refuses. The default patterns already escape
 * `[` (footnotes and task lists), `<` (raw HTML) and `&` (character references).
 */
const EXCLUDED_SYNTAX: Unsafe[] = [
  { character: '~', inConstruct: 'phrasing' },
  { character: '|', inConstruct: 'phrasing' },
  // A `$` can open or close inline math, which the dialect excludes. The compiler lets prices such
  // as "$5" stay text, but a conditional escape cannot follow its rule: mdast-util-to-markdown
  // drops a conditional escape next to an escaped character, and `$\*` still closes math.
  { character: '$', inConstruct: 'phrasing' },
  { character: ':', atBreak: true },
  // A lone `-` or `+` starting a line would be an empty list item.
  { character: '-', atBreak: true, after: '(?:[ \\t\\r\\n]|$)' },
  { character: '+', atBreak: true, after: '(?:[ \\t\\r\\n]|$)' },
  // `-:` on the line after text is a table delimiter row (`:-` is escaped by the `:` rule above).
  { character: '-', atBreak: true, after: ':' },
  // A text directive name is letters, digits, `-`, `_` and tabs in any script, then `[` or `{`.
  { character: ':', after: '(?:[^\\s!-,./:-@\\[-^`{-~]|\\t)+[\\[{]', inConstruct: 'phrasing' },
];

const BULLETS = ['-', '*', '+'] as const;
const DELIMITERS = ['.', ')'] as const;

function markerOf(node: Nodes | undefined, edge: 'first' | 'last'): string | undefined {
  if (!node) return undefined;
  if ((node as { type: string }).type === 'verbatim') return (node as unknown as Verbatim)[edge] ?? undefined;
  if (node.type !== 'list') return undefined;
  return (node.data as { marker?: string } | undefined)?.marker;
}

/**
 * Picks a list marker that differs from the lists on either side, so neighbours never merge,
 * including lists inside literal blocks the default handler cannot see.
 */
const list: Handle = (node: List, parent: Parents | undefined, state: State, info) => {
  const siblings = parent && 'children' in parent ? (parent.children as Nodes[]) : [];
  const index = siblings.indexOf(node);
  // A top-level list written on its own is told its neighbours' markers (see serializeMarkdown).
  const taken = (node.data as { taken?: Array<string | undefined> } | undefined)?.taken ?? [markerOf(siblings[index - 1], 'last'), markerOf(siblings[index + 1], 'first')];
  // `* ***` would be one thematic break, so a list with a rule opening an item avoids `*`.
  const ruleOpens = node.children.some((item) => item.children[0]?.type === 'thematicBreak');
  const choices: readonly string[] = node.ordered ? DELIMITERS : BULLETS.filter((bullet) => !(ruleOpens && bullet === '*'));
  const marker = choices.find((choice) => !taken.includes(choice)) ?? choices[0]!;
  node.data = { ...node.data, marker } as List['data'];
  const options = state.options;
  const other = choices.find((choice) => choice !== marker)!;
  state.options = node.ordered
    ? { ...options, bulletOrdered: marker as '.' | ')' }
    : { ...options, bullet: marker as '-' | '*' | '+', bulletOther: other as '-' | '*' | '+' };
  state.bulletLastUsed = undefined;
  try {
    return defaultHandlers.list(node, parent, state, info);
  } finally {
    state.options = options;
  }
};

type Attention = Extract<PhrasingContent, { type: 'emphasis' | 'strong' }>;
const markerOf_ = (node: Attention) => (node.data as { marker?: '*' | '_' } | undefined)?.marker ?? '*';

/**
 * Chooses `*` or `_` for each emphasis and strong. Two runs that touch must differ: `*a*` beside
 * `**b**` would form one delimiter run, and `**_a_**` written as `***a***` would nest the other way.
 */
function assignMarkers(children: readonly PhrasingContent[], parent: Attention | null): void {
  children.forEach((child, index) => {
    if (child.type !== 'emphasis' && child.type !== 'strong') {
      if ('children' in child) assignMarkers(child.children, null);
      return;
    }
    const previous = children[index - 1];
    const touching =
      ((previous?.type === 'emphasis' || previous?.type === 'strong') && markerOf_(previous) === '*') ||
      (parent !== null && children.length === 1 && markerOf_(parent) === '*');
    child.data = { ...child.data, marker: touching ? '_' : '*' } as Attention['data'];
    assignMarkers(child.children, child);
  });
}

function attention(kind: 'emphasis' | 'strong'): Handle {
  const handle: Handle = (node: Attention, parent, state, info) => {
    const options = state.options;
    state.options = { ...options, [kind]: markerOf_(node) };
    try {
      const out = (defaultHandlers[kind] as Handle)(node, parent, state, info);
      // A line ending beside the delimiter is whitespace already, and as a character reference it
      // would no longer end the line: a hard break before it would turn into text.
      const surrounding = state.attentionEncodeSurroundingInfo;
      if (surrounding && /[\r\n]$/.test(info.before)) surrounding.before = false;
      if (surrounding && /^[\r\n]/.test(info.after)) surrounding.after = false;
      return out;
    } finally {
      state.options = options;
    }
  };
  // Neighbours ask for the first character without running the handler.
  return Object.assign(handle, { peek: (node: Attention) => markerOf_(node) });
}

const OPTIONS: Options = {
  bullet: '-',
  bulletOther: '*',
  bulletOrdered: '.',
  rule: '*',
  fences: true,
  fence: '`',
  listItemIndent: 'one',
  resourceLink: true,
  setext: false,
  closeAtx: false,
  incrementListMarker: true,
  unsafe: EXCLUDED_SYNTAX,
  handlers: {
    list,
    emphasis: attention('emphasis'),
    strong: attention('strong'),
    verbatim: (node: unknown) => (node as Verbatim).value,
    backslash: Object.assign(() => '\\\\', { peek: () => '\\' }),
  } as Options['handlers'],
  join: [
    // micromark reads a `>` blank line after a list, before another list or quote, as
    // loosening the list. In a quote they meet on adjacent lines instead: list markers differ, and
    // a new list marker ends the list before it whatever its number or content.
    (left, right, _parent, state) =>
      state.stack.includes('blockquote') && left.type === 'list' && (right.type === 'list' || right.type === 'blockquote') ? 0 : undefined,
    // A tight list item cannot hold blocks that would read differently without a blank line
    // between them; the list is written loose instead (see blocksToMdast).
    (left, right, parent) => (parent.type === 'listItem' && parent.spread === false && !joinsTight(left, right) ? 1 : undefined),
  ],
};

/** Whether a list can start on the line after a paragraph: not empty, and numbered from 1. */
function startsList(node: Nodes): boolean {
  if (node.type !== 'list' || (node.ordered === true && (node.start ?? 1) !== 1)) return false;
  const first = node.children[0]?.children[0];
  return first !== undefined && opensInterrupting(first);
}

/** micromark carries an interruption into the first block of a list item or quote, too. */
function opensInterrupting(node: Nodes): boolean {
  if (node.type === 'list') return startsList(node);
  if (node.type === 'blockquote') return node.children[0] === undefined || opensInterrupting(node.children[0]);
  return true;
}

/** Whether `right` can follow `left` on the next line inside a tight list item and stay its own block. */
function joinsTight(left: Nodes, right: Nodes): boolean {
  if (left.type === 'heading' || left.type === 'code' || left.type === 'thematicBreak') return true;
  const interrupts =
    right.type === 'heading' ||
    right.type === 'code' ||
    right.type === 'thematicBreak' ||
    (right.type === 'blockquote' && left.type === 'paragraph' && opensInterrupting(right)) ||
    startsList(right);
  if (left.type === 'paragraph') return interrupts;
  if (left.type === 'list') return right.type === 'list' || right.type === 'heading' || right.type === 'code' || right.type === 'thematicBreak';
  return right.type === 'heading' || right.type === 'code' || right.type === 'thematicBreak';
}

/** One inline leaf with the formatting marks over it (code is handled separately). */
interface Item {
  node: Node;
  marks: readonly Mark[];
  code: boolean;
}

const isBreak = (node: Node) => node.type === nodes.hard_break || node.type === nodes.soft_break;

/**
 * A paragraph cannot end with a break (a backslash there is text), cannot start with a soft
 * break, a second soft break in a row would end the paragraph, and a soft break before a hard
 * break adds nothing: those are dropped. A hard break can open a paragraph, but a paragraph of
 * nothing but breaks is no paragraph at all.
 */
function dropBreaks(list: readonly Item[]): Item[] {
  const kept: Item[] = [];
  for (const item of list) {
    if (item.node.type === nodes.hard_break) while (kept.at(-1)?.node.type === nodes.soft_break) kept.pop();
    if (item.node.type === nodes.soft_break && (kept.length === 0 || isBreak(kept.at(-1)!.node))) continue;
    kept.push(item);
  }
  while (kept.length > 0 && isBreak(kept.at(-1)!.node)) kept.pop();
  return kept;
}

/**
 * Spaces at the start of a line, and before a soft break at its end, are not kept by the
 * parser. Written as character references they would put a reference where the break's
 * newline has to be. Spaces before a hard break are text and stay.
 */
function trimAtBreaks(list: readonly Item[]): Item[] {
  // Repeated, since trimming a text to nothing leaves the next one beside the break.
  for (;;) {
    const trimmed = trimOnce(list);
    if (trimmed.length === list.length && trimmed.every((item, i) => item === list[i])) return trimmed;
    list = trimmed;
  }
}

function trimOnce(list: readonly Item[]): Item[] {
  return list.flatMap((item, i) => {
    if (!item.node.isText || item.code) return [item];
    let text = item.node.text ?? '';
    if (i > 0 && isBreak(list[i - 1]!.node)) text = text.replace(/^[ \t]+/, '');
    if (list[i + 1]?.node.type === nodes.soft_break) text = text.replace(/[ \t]+$/, '');
    if (text === item.node.text) return [item];
    return text === '' ? [] : [{ ...item, node: schema.text(text, item.node.marks) }];
  });
}

function items(parent: Node): Item[] {
  const all: Item[] = [];
  // Only text can be code: Markdown has no code image or code line break.
  parent.forEach((node) => all.push({ node, marks: node.marks.filter((mark) => mark.type !== marks.code), code: node.isText && marks.code.isInSet(node.marks) !== undefined }));
  const list = dropBreaks(trimAtBreaks(dropBreaks(all)));
  // A break at either end of a formatted run moves outside it: `**a\` + newline + `**` would not close.
  // Repeated, since stripping one break can leave the next at the edge.
  const has = (item: Item | undefined, mark: Mark) => !!item && item.marks.some((other) => sameFormat(other, mark));
  let current = list.map((item) => (isBreak(item.node) ? { ...item, code: false } : item));
  for (let changed = true; changed; ) {
    changed = false;
    current = current.map((item, i) => {
      if (!isBreak(item.node)) return item;
      const kept = item.marks.filter((mark) => has(current[i - 1], mark) && has(current[i + 1], mark));
      if (kept.length === item.marks.length) return item;
      changed = true;
      return { ...item, marks: kept };
    });
  }
  return current;
}

const runLength = (list: readonly Item[], from: number, to: number, mark: Mark) => {
  let end = from;
  while (end < to && list[end]!.marks.some((other) => sameFormat(other, mark))) end++;
  return end - from;
};

/**
 * Builds nested mdast phrasing from ProseMirror's flat marks. At each position the mark whose run
 * reaches furthest opens first; ties go to the shallower source depth, then to schema rank.
 */
function phrasing(list: readonly Item[], from: number, to: number, open: readonly Mark[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  let i = from;
  while (i < to) {
    const pending = list[i]!.marks.filter((mark) => !open.some((other) => sameFormat(other, mark)));
    if (pending.length === 0) {
      let end = i + 1;
      if (list[i]!.code) while (end < to && list[end]!.code && list[end]!.marks.length === open.length) end++;
      out.push(...leaves(list.slice(i, end)));
      i = end;
      continue;
    }
    const ranked = pending
      .map((mark) => ({ mark, length: runLength(list, i, to, mark) }))
      .sort((a, b) => b.length - a.length || a.mark.attrs['depth'] - b.mark.attrs['depth'] || RANK.indexOf(a.mark.type.name) - RANK.indexOf(b.mark.type.name));
    const { mark, length } = ranked[0]!;
    const children = phrasing(list, i, i + length, [...open, mark]);
    if (mark.type === marks.link) out.push({ type: 'link', url: mark.attrs['href'], title: mark.attrs['title'], children });
    else out.push({ type: mark.type === marks.em ? 'emphasis' : 'strong', children });
    i += length;
  }
  return mergeText(out);
}

function leaves(run: readonly Item[]): PhrasingContent[] {
  if (run[0]!.code) return [{ type: 'inlineCode', value: run.map((item) => item.node.textContent || ' ').join('') }];
  return run.flatMap(({ node }): PhrasingContent | PhrasingContent[] => {
    if (node.isText) return backslashes(node.text ?? '');
    if (node.type === nodes.soft_break) return { type: 'text', value: '\n' };
    if (node.type === nodes.hard_break) return { type: 'break' };
    return { type: 'image', url: node.attrs['src'], alt: node.attrs['alt'] ?? '', title: node.attrs['title'] };
  });
}

function backslashes(value: string): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  value.split('\\').forEach((part, index) => {
    if (index > 0) out.push({ type: 'backslash' } as unknown as PhrasingContent);
    if (part !== '') out.push({ type: 'text', value: part });
  });
  return out;
}

/** Adjacent text becomes one node, so escaping sees its real neighbours. */
function mergeText(nodes: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.type === 'text' && last?.type === 'text') last.value += node.value;
    else out.push(node);
  }
  return out;
}

const inline = (node: Node) => {
  const list = items(node);
  const children = phrasing(list, 0, list.length, []);
  assignMarkers(children, null);
  return children;
};

function blocksToMdast(parent: Node): RootContent[] {
  const out: RootContent[] = [];
  parent.forEach((node) => {
    const converted = block(node);
    if (converted) out.push(converted);
  });
  return out;
}

function block(node: Node): RootContent | null {
  switch (node.type) {
    case nodes.paragraph: {
      const children = inline(node);
      return children.length === 0 ? null : { type: 'paragraph', children };
    }
    case nodes.heading:
      return { type: 'heading', depth: node.attrs['level'], children: inline(node) };
    case nodes.blockquote:
      return { type: 'blockquote', children: blocksToMdast(node) as BlockContent[] };
    case nodes.horizontal_rule:
      return { type: 'thematicBreak' };
    case nodes.code_block: {
      const info = String(node.attrs['info'] ?? '').trim();
      const space = info.search(/\s/);
      if (node.textContent === '' && node.attrs['blank']) {
        const fence = info.includes('`') ? '~~~' : '```';
        return { type: 'verbatim', value: `${fence}${info}\n\n${fence}` } as unknown as RootContent;
      }
      const code: Code = { type: 'code', lang: space < 0 ? info || null : info.slice(0, space), meta: space < 0 ? null : info.slice(space).trim(), value: node.textContent };
      return code;
    }
    case nodes.bullet_list:
    case nodes.ordered_list: {
      const children = listItems(node);
      const spread = !node.attrs['tight'] || children.some((item) => !itemJoinsTight(item));
      for (const item of children) item.spread = spread;
      const ordered = node.type === nodes.ordered_list;
      return { type: 'list', ordered, start: ordered ? node.attrs['order'] : null, spread, children };
    }
    case nodes.literal_block:
      return { type: 'verbatim', value: node.attrs['source'], first: node.attrs['first'], last: node.attrs['last'] } as unknown as RootContent;
    default:
      throw new Error(`no Markdown for ${node.type.name}`);
  }
}

function listItems(list: Node): ListItem[] {
  const out: ListItem[] = [];
  list.forEach((item) => out.push({ type: 'listItem', spread: false, children: blocksToMdast(item) as BlockContent[] }));
  return out;
}

function itemJoinsTight(item: ListItem): boolean {
  return item.children.every((child, index) => index === 0 || joinsTight(item.children[index - 1]!, child));
}

/** A top-level block as written, with the list marker it chose and what that choice depended on. */
interface Written {
  text: string;
  /** The marker its last list uses, or a literal block's `last`: what the next list must avoid. */
  last: string | undefined;
  /** The neighbours' markers it was written against. */
  before: string | undefined;
  after: string | undefined;
}

/**
 * Top-level blocks as last written, by node. ProseMirror keeps an unchanged block the same object
 * across edits, so a keystroke writes only the block it changed; the rest are joined as they were.
 */
const written = new WeakMap<Node, Written>();

/**
 * The marker the next top-level block's list must avoid: `first` of a literal block (a list
 * cannot see into one), or nothing for any other block, whose list picks after this one.
 */
const firstMarker = (node: Node | undefined): string | undefined => (node?.type === nodes.literal_block ? (node.attrs['first'] ?? undefined) : undefined);

function writeBlock(node: Node, before: string | undefined, after: string | undefined): Written | null {
  const cached = written.get(node);
  if (cached && cached.before === before && cached.after === after) return cached;
  const mdast = block(node);
  if (!mdast) return null;
  if (mdast.type === 'list') mdast.data = { ...mdast.data, taken: [before, after] } as List['data'];
  const text = toMarkdown({ type: 'root', children: [mdast] }, OPTIONS).replace(/\n+$/, '');
  const last = mdast.type === 'list' ? markerOf(mdast, 'last') : markerOf(mdast as Nodes, 'last');
  const result = { text, last, before, after };
  written.set(node, result);
  return result;
}

/**
 * Serializes a rich document to manifest-markdown/1: LF newlines, ATX headings, fenced code,
 * `-` bullets and `1.` numbers (alternating where lists meet), `*` emphasis (`_` beside another
 * asterisk), `***` breaks, inline links, and one terminal newline. Literal blocks are written as
 * they were read. An empty document serializes to the empty string.
 *
 * Top-level blocks are always separated by one blank line, so each is written on its own and
 * cached; only a list's marker depends on its neighbours, and that is part of the cache key.
 */
export function serializeMarkdown(doc: Node): string {
  const steps = writeInSteps(doc);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const { parts, blocks } = step.value;
  const markdown = parts.length === 0 ? '' : `${parts.join('\n\n')}\n`;
  // A large draft's own document is kept with its Markdown, so undo back to it and the caret
  // mapping read it from here instead of parsing a megabyte again.
  if (markdown.length >= REMEMBER_LENGTH) known.add(markdown, { doc, blocks, spans: undefined });
  return markdown;
}

/**
 * Writes the top-level blocks one per step, filling the cache, so a large document can be
 * written ahead in slices of page time (see prepareSource).
 */
export function* writeInSteps(doc: Node): Generator<void, { parts: string[]; blocks: WrittenBlock[] }> {
  const parts: string[] = [];
  const blocks: WrittenBlock[] = [];
  let previous: string | undefined;
  let pos = 0;
  let from = 0;
  const children = doc.content.content;
  for (let i = 0; i < children.length; i++) {
    const node = children[i]!;
    const result = writeBlock(node, previous, firstMarker(nextWritten(children, i)));
    if (result && result.text !== '') {
      blocks.push({ pos, size: node.nodeSize, from, text: result.text });
      parts.push(result.text);
      from += result.text.length + 2;
      previous = result.last;
    }
    pos += node.nodeSize;
    yield;
  }
  return { parts, blocks };
}

/** Below this many characters a parse is quick enough that nothing is kept. */
export const REMEMBER_LENGTH = 16_384;

/** The next top-level block that writes anything: an empty paragraph writes nothing. */
function nextWritten(children: readonly Node[], i: number): Node | undefined {
  for (let j = i + 1; j < children.length; j++) {
    const node = children[j]!;
    if (node.type !== nodes.paragraph || items(node).length > 0) return node;
  }
  return undefined;
}

/** The mdast tree the document stands for. */
export function documentToMdast(doc: Node): Root {
  return { type: 'root', children: blocksToMdast(doc) };
}

/** The whole document as one mdast tree, for comparison with the block-by-block writer. */
export function serializeWhole(doc: Node): string {
  const root = documentToMdast(doc);
  if (root.children.length === 0) return '';
  const out = toMarkdown(root, OPTIONS).replace(/\n+$/, '');
  return out === '' ? '' : `${out}\n`;
}
