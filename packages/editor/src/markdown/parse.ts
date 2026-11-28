import { compileMarkdown, type Diagnostic as ContentDiagnostic } from '@manifest/content';
import type { Definition, Nodes, PhrasingContent, Root, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Mark, Node } from 'prosemirror-model';
import { type ListMarker, schema } from './schema';
import { serializeMarkdown } from './serialize';
import { known } from './memo';
import { compilerDiagnostics, referencedAssets, refusal, unsupportedIn } from './unsupported';

const { nodes, marks } = schema;

/**
 * Where one leaf of the document came from. `exact` means the source text there is the leaf's
 * text character for character, so offsets inside it map one to one.
 */
export interface SourceSpan {
  /** Document position of the leaf. */
  pos: number;
  /** Its size in the document: the text length, or 1 for an atom. */
  size: number;
  from: number;
  to: number;
  exact: boolean;
}

export interface ParsedMarkdown {
  doc: Node;
  /** Leaves in document order. */
  spans: readonly SourceSpan[];
}

/** mdast the document model cannot hold without changing what the compiler makes of it. */
class Unrepresentable extends Error {}

interface Piece {
  from: number;
  to: number;
  size: number;
  exact: boolean;
}

const LINE_ENDING = /\r\n|\r|\n/g;

/** Converts compiler mdast to the document model, recording the source of each leaf. */
class Converter {
  readonly pieces: Piece[] = [];
  /** Set while converting a block that held a nested link reference definition. */
  nestedDefinition = false;

  constructor(
    private readonly source: string,
    private readonly offset: number,
    private readonly definitions: ReadonlyMap<string, Definition>,
  ) {}

  private start(node: Nodes) {
    return (node.position?.start.offset ?? 0) + this.offset;
  }
  private end(node: Nodes) {
    return (node.position?.end.offset ?? 0) + this.offset;
  }
  private piece(from: number, to: number, size: number, text?: string) {
    this.pieces.push({ from, to, size, exact: text !== undefined && this.source.slice(from, from + text.length) === text });
  }

  blocks(children: readonly RootContent[]): Node[] {
    return children.flatMap((child) => this.block(child));
  }

  block(node: RootContent): Node[] {
    switch (node.type) {
      case 'paragraph':
        return [nodes.paragraph.create(null, this.inlines(node.children, [], 0))];
      case 'heading': {
        const content = this.inlines(node.children, [], 0);
        // A setext heading can hold line breaks; an ATX heading cannot, so it stays literal.
        if (content.some((child) => child.type === nodes.hard_break || child.type === nodes.soft_break)) throw new Unrepresentable();
        return [nodes.heading.create({ level: node.depth }, content)];
      }
      case 'thematicBreak':
        this.piece(this.start(node), this.end(node), 1);
        return [nodes.horizontal_rule.create()];
      case 'blockquote':
        return [nodes.blockquote.create(null, this.containerContent(node.children))];
      case 'list': {
        const loose = node.spread === true || node.children.some((item) => item.spread === true);
        const items = node.children.map((item) => nodes.list_item.create(null, this.containerContent(item.children)));
        return node.ordered
          ? [nodes.ordered_list.create({ order: node.start ?? 1, tight: !loose }, items)]
          : [nodes.bullet_list.create({ tight: !loose }, items)];
      }
      case 'code': {
        const value = node.value.replace(/\r\n?/g, '\n');
        const info = [node.lang, node.meta].filter((part) => part != null && part !== '').join(' ');
        // mdast gives an empty value both for no content line and for one blank line; the span tells them apart.
        if (value === '') return [nodes.code_block.create({ info, blank: node.position!.end.line - node.position!.start.line > 1 })];
        this.codeLines(value, this.start(node), this.end(node));
        return [nodes.code_block.create({ info }, schema.text(value))];
      }
      case 'definition':
        this.nestedDefinition = true;
        return [];
      default:
        throw new Unrepresentable();
    }
  }

  /**
   * Pieces for a code block's text: each line where it stands in the source, past the fence,
   * indentation, container markers and CRLF the value leaves out.
   */
  private codeLines(value: string, from: number, to: number): void {
    // A fenced block's text starts on the line after its fence, which holds the info string.
    let cursor = from;
    if (/^(?:`{3,}|~{3,})/.test(this.source.slice(from, from + 3))) {
      LINE_ENDING.lastIndex = from;
      const ending = LINE_ENDING.exec(this.source);
      cursor = ending && ending.index < to ? ending.index + ending[0].length : to;
    }
    value.split('\n').forEach((line, index) => {
      if (index > 0) {
        LINE_ENDING.lastIndex = cursor;
        const ending = LINE_ENDING.exec(this.source);
        const end = ending && ending.index < to ? ending.index + ending[0].length : cursor;
        this.piece(cursor, end, 1);
        cursor = end;
      }
      if (line === '') return;
      const found = this.source.indexOf(line, cursor);
      const at = found >= cursor && found + line.length <= to ? found : cursor;
      this.piece(at, at + line.length, line.length, found === at ? line : undefined);
      cursor = at + line.length;
    });
  }

  /** Blockquotes and list items need at least one block; an empty one holds an empty paragraph. */
  private containerContent(children: readonly RootContent[]): Node[] {
    const content = this.blocks(children);
    return content.length > 0 ? content : [nodes.paragraph.create()];
  }

  private inlines(children: readonly PhrasingContent[], active: readonly Mark[], depth: number): Node[] {
    return children.flatMap((child) => this.inline(child, active, depth));
  }

  private withMark(mark: Mark, active: readonly Mark[], children: readonly PhrasingContent[], depth: number): Node[] {
    // ProseMirror holds one mark of a type, so `*a *b* c*` cannot nest.
    if (mark.type.isInSet(active)) throw new Unrepresentable();
    const content = this.inlines(children, mark.addToSet(active), depth + 1);
    // A mark needs content to sit on: `[](u)` has no form in the document.
    if (content.length === 0) throw new Unrepresentable();
    return content;
  }

  private inline(node: PhrasingContent, active: readonly Mark[], depth: number): Node[] {
    switch (node.type) {
      case 'text':
        return this.text(node.value, this.start(node), this.end(node), active);
      case 'emphasis':
        return this.withMark(marks.em.create({ depth }), active, node.children, depth);
      case 'strong':
        return this.withMark(marks.strong.create({ depth }), active, node.children, depth);
      case 'inlineCode': {
        if (node.value === '') throw new Unrepresentable();
        const from = this.start(node);
        const inner = this.source.slice(from, this.end(node)).indexOf(node.value);
        this.piece(from + Math.max(inner, 0), this.end(node), node.value.length, inner < 0 ? undefined : node.value);
        return [schema.text(node.value, marks.code.create().addToSet(active))];
      }
      case 'break':
        this.piece(this.start(node), this.end(node), 1);
        return [nodes.hard_break.create(null, null, active)];
      case 'link':
        return this.withMark(marks.link.create({ href: node.url, title: node.title ?? null, depth }), active, node.children, depth);
      case 'linkReference': {
        const definition = this.definitions.get(node.identifier);
        if (!definition) throw new Unrepresentable();
        return this.withMark(marks.link.create({ href: definition.url, title: definition.title ?? null, depth }), active, node.children, depth);
      }
      case 'image':
      case 'imageReference': {
        const definition = node.type === 'imageReference' ? this.definitions.get(node.identifier) : node;
        if (!definition) throw new Unrepresentable();
        this.piece(this.start(node), this.end(node), 1);
        return [nodes.image.create({ src: definition.url, alt: node.alt ?? '', title: definition.title ?? null }, null, active)];
      }
      default:
        throw new Unrepresentable();
    }
  }

  /** Text with its soft line breaks as inline nodes. */
  private text(value: string, from: number, to: number, active: readonly Mark[]): Node[] {
    const out: Node[] = [];
    const parts = value.split(LINE_ENDING);
    let cursor = from;
    parts.forEach((part, index) => {
      if (index > 0) {
        LINE_ENDING.lastIndex = cursor;
        const ending = LINE_ENDING.exec(this.source);
        const breakAt = ending && ending.index < to ? ending.index : cursor;
        const after = ending && ending.index < to ? breakAt + ending[0].length : cursor;
        this.piece(breakAt, after, 1);
        out.push(nodes.soft_break.create(null, null, active));
        // Continuation lines may start with indentation or quote markers that are not text.
        const found = part === '' ? -1 : this.source.indexOf(part, after);
        cursor = found >= after && found < to ? found : after;
      }
      if (part === '') return;
      cursor = this.align(part, cursor, to);
      out.push(schema.text(part, active));
    });
    return out;
  }

  /**
   * Records pieces for `text`, read from the source at `from`: runs where the source is the text
   * character for character map exactly, and each escape or character reference is one piece of
   * its own, so a caret beside `&amp;` or `\*` still lands on the same word. Returns the source
   * offset after the text. Where the source stops matching, the rest is one inexact piece.
   */
  align(text: string, from: number, to: number): number {
    let i = 0;
    let at = from;
    let run = 0;
    const flush = () => {
      if (run > 0) this.piece(at - run, at, run, text.slice(i - run, i));
      run = 0;
    };
    while (i < text.length) {
      // `\*` and `&amp;` are read before plain characters: their first character can match too.
      const escaped = this.source[at] === '\\' && at + 1 < to && this.source[at + 1] === text[i] ? 2 : 0;
      const reference = escaped || this.source[at] !== '&' ? null : REFERENCE.exec(this.source.slice(at, Math.min(to, at + 40)));
      // An unknown name such as `&zine;` is text as written.
      const decoded = reference && !text.startsWith(reference[0], i) ? referenceLength(reference[0], text, i) : 0;
      if (!escaped && !decoded && at < to && this.source[at] === text[i]) {
        at++;
        i++;
        run++;
        continue;
      }
      flush();
      if (escaped || decoded) {
        const length = escaped || reference![0].length;
        const size = escaped ? 1 : decoded;
        this.piece(at, at + length, size);
        at += length;
        i += size;
        continue;
      }
      this.piece(at, Math.min(at + text.length - i, to), text.length - i);
      return Math.min(at + text.length - i, to);
    }
    flush();
    return at;
  }
}

/** A character reference at the start of a string. */
const REFERENCE = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;

/**
 * How many UTF-16 units of `text` at `i` a character reference stands for: exact for numeric
 * references, and for named ones the one character there (two units for an astral one).
 */
function referenceLength(reference: string, text: string, i: number): number {
  if (reference[1] === '#') {
    const code = reference[2] === 'x' || reference[2] === 'X' ? parseInt(reference.slice(3, -1), 16) : parseInt(reference.slice(2, -1), 10);
    const char = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code);
    return text.startsWith(char, i) ? char.length : 0;
  }
  const code = text.codePointAt(i);
  return code === undefined ? 0 : code > 0xffff ? 2 : 1;
}

function collectDefinitions(root: Root): Map<string, Definition> {
  const definitions = new Map<string, Definition>();
  const stack: Nodes[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    if ('children' in node) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return definitions;
}

/** A leading byte order mark is not part of the mdast offsets. */
const bomOf = (source: string) => (source.startsWith('﻿') ? 1 : 0);

/** What publishing makes of a source: its HTML, or its findings in order. */
function outcome(markdown: string): string {
  const compiled = compileMarkdown(markdown, referencedAssets(markdown));
  return compiled.ok ? compiled.html : JSON.stringify(compiled.diagnostics.map((d) => [d.code, d.code === 'unsupported-syntax' ? d.construct : null]));
}

/**
 * Whether a converted block means the same once written out and read back: the same document,
 * and the same compiled HTML as its source. Blocks that fail stay literal, so equality holds by
 * construction rather than by trusting the serializer with every source shape. (ProseMirror
 * merges touching equal marks, so `*a*_b_` reads back as one emphasis and stays literal here.)
 */
function faithful(block: Node, original: string, definitions: string): boolean {
  const markdown = serializeMarkdown(nodes.doc.create(null, block));
  // Already in written form, as every block is after a rich edit: nothing can differ.
  if (markdown === `${original}\n`) return true;
  const root = fromMarkdown(markdown);
  const again = new Converter(markdown, 0, collectDefinitions(root));
  let reparsed: Node[];
  try {
    reparsed = again.blocks(root.children);
  } catch (error) {
    if (error instanceof Unrepresentable) return false;
    throw error;
  }
  return reparsed.length === 1 && reparsed[0]!.eq(block) && outcome(markdown) === outcome(`${original}\n\n${definitions}`);
}

function listMarker(source: string, node: Nodes | undefined, offset: number): ListMarker | null {
  if (node?.type !== 'list') return null;
  const match = /^[ \t]*(?:([-*+])|\d+([.)]))/.exec(source.slice((node.position?.start.offset ?? 0) + offset));
  return (match?.[1] ?? match?.[2] ?? null) as ListMarker | null;
}

interface Entry {
  nodes: RootContent[];
  from: number;
  to: number;
  converted: Node[] | null;
  pieces: Piece[];
  nestedDefinition: boolean;
}

/**
 * Parses manifest-markdown/1 into the rich document, from the same mdast the publishing compiler
 * reads (MP-ARC-013). Any top-level block the model cannot hold without changing its meaning,
 * and any block the compiler reports as unsupported, becomes a literal block holding its exact
 * source. The returned spans map each leaf back to its source range, for moving the caret
 * between Write and Markdown source.
 */
export function parseWithSpans(source: string, diagnostics?: readonly ContentDiagnostic[]): ParsedMarkdown {
  // Given diagnostics are the caller's own: read with them, and keep nothing.
  if (diagnostics) return readMarkdown(source, diagnostics);
  const cached = known.get(source);
  if (cached?.doc && cached.spans) return { doc: cached.doc, spans: cached.spans };
  const parsed = readMarkdown(source);
  known.add(source, { ...parsed, blocks: undefined });
  return parsed;
}

/**
 * The parse itself, without the memo. A source the budget refuses, or one that took too long to
 * read, is one literal block: it is never handed to the Markdown parser on the page.
 */
export function readMarkdown(source: string, diagnostics: readonly ContentDiagnostic[] = compilerDiagnostics(source)): ParsedMarkdown {
  if (refusal(source)) return wholeLiteral(source);
  return convertMarkdown(source, diagnostics);
}

/** The whole source as one literal block, shown and written back as it is. */
export function wholeLiteral(source: string): ParsedMarkdown {
  const doc = nodes.doc.create(null, nodes.literal_block.create({ source: source.replace(/\n+$/, '') }));
  return { doc, spans: [{ pos: 0, size: 1, from: 0, to: source.length, exact: false }] };
}

function convertMarkdown(source: string, diagnostics: readonly ContentDiagnostic[]): ParsedMarkdown {
  const offset = bomOf(source);
  const root = fromMarkdown(source);
  const definitions = collectDefinitions(root);
  const literal = unsupportedIn(diagnostics).map((finding) => finding.range);
  const lineStart = (at: number) => {
    let start = at;
    while (start > offset && source[start - 1] !== '\n' && source[start - 1] !== '\r') start--;
    return start;
  };

  const entries: Entry[] = root.children.map((node) => ({
    nodes: [node],
    from: lineStart((node.position?.start.offset ?? 0) + offset),
    to: (node.position?.end.offset ?? 0) + offset,
    converted: null,
    pieces: [],
    nestedDefinition: false,
  }));

  // A finding can span several top-level blocks (a math block with blank lines): one literal.
  const merged: Entry[] = [];
  for (const entry of entries) {
    const previous = merged[merged.length - 1];
    if (previous && literal.some((range) => range.from < previous.to && range.to > entry.from)) {
      previous.nodes.push(...entry.nodes);
      previous.to = entry.to;
    } else merged.push(entry);
  }

  // A definition the compiler reports (`[^a]: note` is a footnote) is unsupported source like any other.
  const flagged = (entry: Entry) => literal.some((range) => range.from < entry.to && range.to > entry.from);
  const isDefinition = (entry: Entry) => entry.nodes.length === 1 && entry.nodes[0]!.type === 'definition' && !flagged(entry);
  const definitionSource = merged
    .filter(isDefinition)
    .map((entry) => source.slice(entry.from, entry.to))
    .join('\n\n');
  for (const entry of merged) {
    const [node] = entry.nodes;
    if (entry.nodes.length > 1 || node!.type === 'definition' || flagged(entry)) continue;
    const converter = new Converter(source, offset, definitions);
    try {
      const converted = converter.block(node!);
      if (converted.length === 1 && faithful(converted[0]!, source.slice(entry.from, entry.to), definitionSource)) {
        entry.converted = converted;
        entry.pieces = converter.pieces;
        entry.nestedDefinition = converter.nestedDefinition;
      }
    } catch (error) {
      if (!(error instanceof Unrepresentable)) throw error;
    }
  }

  // A literal is written back between blank lines, so it must not depend on its neighbours:
  // one that touched a neighbour without a blank line (a list number that could not interrupt
  // code), or an indented one after a list (it would join the last item), takes the neighbour
  // into the literal with it.
  // With any literal block, definitions and blocks that hold one stay as written (see below), so
  // they need the same protection from their neighbours as literals do.
  const anyLiteral = merged.some((entry) => entry.converted === null && !isDefinition(entry));
  if (anyLiteral) for (const entry of merged) if (entry.nestedDefinition) entry.converted = null;
  const isLiteral = (entry: Entry) => entry.converted === null && (anyLiteral || !isDefinition(entry));
  const BLANK_LINE = /(?:\r\n?|\n)[ \t]*(?:\r\n?|\n)/;
  const touches = (previous: Entry, next: Entry) =>
    !BLANK_LINE.test(source.slice(previous.to, next.from)) || (previous.nodes.at(-1)!.type === 'list' && /^[ \t]/.test(source.slice(next.from)));
  // Read on its own, a literal must still be the blocks it was in context (after indented code,
  // micromark reads `2. x` as a paragraph, which on its own is a list).
  const shape = (nodes: readonly Nodes[]) => JSON.stringify(nodes, (key, value) => (key === 'position' ? undefined : value));
  const standsAlone = (entry: Entry) => {
    const alone = fromMarkdown(`${source.slice(entry.from, entry.to)}\n\n${definitionSource}`).children.slice(0, entry.nodes.length);
    return shape(alone) === shape(entry.nodes);
  };
  for (let i = merged.length - 1; i > 0; i--) {
    const previous = merged[i - 1]!;
    const entry = merged[i]!;
    if ((isLiteral(entry) || isLiteral(previous)) && (touches(previous, entry) || (isLiteral(entry) && !standsAlone(entry)))) {
      previous.nodes.push(...entry.nodes);
      previous.to = entry.to;
      previous.converted = null;
      merged.splice(i, 1);
      i = Math.min(i + 1, merged.length);
    }
  }

  // Literal blocks can use reference definitions, so with any literal block present every
  // definition stays in the source as written. Otherwise references become inline links.
  const content: Node[] = [];
  const pieces: Piece[] = [];
  for (const entry of merged) {
    if (isDefinition(entry) && !anyLiteral) continue;
    if (entry.converted) {
      content.push(...entry.converted);
      pieces.push(...entry.pieces);
      continue;
    }
    content.push(
      nodes.literal_block.create({
        source: source.slice(entry.from, entry.to),
        first: listMarker(source, entry.nodes[0], offset),
        last: listMarker(source, entry.nodes[entry.nodes.length - 1], offset),
      }),
    );
    pieces.push({ from: entry.from, to: entry.to, size: 1, exact: false });
  }
  if (content.length === 0) content.push(nodes.paragraph.create());
  const doc = nodes.doc.create(null, content);
  return { doc, spans: locate(doc, pieces) };
}

/** Pairs recorded pieces with the document's leaves, which come in the same order. */
function locate(doc: Node, pieces: readonly Piece[]): SourceSpan[] {
  const spans: SourceSpan[] = [];
  let next = 0;
  doc.descendants((node, pos) => {
    if (!node.isLeaf) return true;
    if (!node.isText) {
      const piece = pieces[next++];
      if (piece) spans.push({ pos, ...piece });
      return false;
    }
    // Adjacent text with the same marks is one ProseMirror node but several pieces.
    let covered = 0;
    while (covered < node.nodeSize && next < pieces.length) {
      const piece = pieces[next++]!;
      spans.push({ pos: pos + covered, ...piece });
      covered += piece.size;
    }
    return false;
  });
  return spans;
}

/** Parses manifest-markdown/1 into the rich document. */
export function parseMarkdown(source: string): Node {
  return known.get(source)?.doc ?? parseWithSpans(source).doc;
}
