import type { Definition, Heading, List, Nodes, PhrasingContent, Root, RootContent } from 'mdast';
import { fromMarkdown, type CompileContext, type Extension, type Token } from 'mdast-util-from-markdown';
import { normalizeUri } from 'micromark-util-sanitize-uri';
import type { Diagnostic, DiagnosticCode, SourceRange, UnsupportedConstruct } from '../diagnostic';
import { checkLink, CODE_LANGUAGE_PATTERN, FORBIDDEN_CHARACTER, isHash, LIMITS } from '../policy';
import { serializeInert } from '../serialize';
import type { Hash, HeadingTag, InertElement, InertNode, InertTag } from '../tree';
import { validateInertHtml, type PolicyViolationReason } from '../validate';
import { checkSourceBudget } from './budget';
import { detectExcludedSyntax, RAW_HTML_MESSAGE, unsupportedMessage } from './extensions';

export type CompileResult =
  | {
      readonly ok: true;
      /** The frozen DocumentRecord html: exactly these bytes are signed. */
      readonly html: string;
      readonly nodes: readonly InertNode[];
      /** Unique referenced asset hashes in document order, for the edition's assetHashes. */
      readonly assetHashes: readonly Hash[];
    }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

const ASSET_PREFIX = 'asset:';
const UNSAFE_DESTINATION = /[\u0000-\u001F\u007F-\u009F]/;
const BOM = '\uFEFF';
const BUDGET_REASONS: ReadonlySet<PolicyViolationReason> = new Set(['too-large', 'too-many-nodes']);

type Positioned = { position?: Nodes['position'] };

const rangeOf = (node: Positioned): SourceRange => {
  const { start, end } = node.position!;
  return {
    start: { line: start.line, column: start.column, offset: start.offset ?? 0 },
    end: { line: end.line, column: end.column, offset: end.offset ?? 0 },
  };
};

/** Visits every node in document order without recursion, since author nesting is unbounded. */
function walk(root: Nodes, visit: (node: Nodes) => void) {
  const stack: Nodes[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    visit(node);
    if ('children' in node) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
}

/** Text of a heading for its id slug. */
function plainText(heading: Heading): string {
  let text = '';
  walk(heading, (node) => {
    if (node.type === 'text' || node.type === 'inlineCode') text += node.value;
    else if (node.type === 'image' || node.type === 'imageReference') text += node.alt ?? '';
  });
  return text;
}

function slug(text: string): string {
  const base = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base === '' ? 'section' : base;
}

/** A half-open range of source offsets. */
type Span = readonly [start: number, end: number];

/**
 * What the parser rewrites before the compiler can see it. micromark replaces U+0000 with
 * U+FFFD, and a numeric character reference to a control, surrogate, noncharacter or out-of-range
 * value with U+FFFD, so neither survives into mdast. They are found here, in the source, together
 * with where each link destination was written, so the compiler can refuse them instead of
 * publishing U+FFFD the author never typed.
 */
type Rewrites = {
  readonly source: string;
  /** Each raw U+0000 and each numeric reference the parser replaced, sorted by start once parsing ends. */
  readonly replaced: Span[];
  /** Where each link, image and definition destination was written, brackets included. */
  readonly destinations: Map<Nodes, Span>;
};

/** micromark-util-decode-numeric-character-reference's rule for a reference it replaces with U+FFFD. */
function isReplacedReference(code: number): boolean {
  return (
    code < 0x09 || code === 0x0b || (code > 0x0d && code < 0x20) || (code > 0x7e && code < 0xa0) || (code >= 0xd800 && code <= 0xdfff) ||
    (code >= 0xfdd0 && code <= 0xfdef) || (code & 0xfffe) === 0xfffe || code > 0x10ffff
  );
}

/** Handlers the default mdast compiler leaves free, so the default handlers still build the tree. */
function rewriteRecorder(rewrites: Rewrites): Extension {
  const destination = function (this: CompileContext, token: Token) {
    rewrites.destinations.set(this.stack.at(-1) as Nodes, [token.start.offset, token.end.offset]);
  };
  return {
    enter: {
      characterReferenceValue(token) {
        const type = this.data.characterReferenceType;
        if (type === undefined) return;
        const code = Number.parseInt(this.sliceSerialize(token), type === 'characterReferenceMarkerNumeric' ? 10 : 16);
        // The value follows "&#" or "&#x" and is followed by ";".
        const start = token.start.offset - (type === 'characterReferenceMarkerNumeric' ? 2 : 3);
        if (isReplacedReference(code)) rewrites.replaced.push([start, token.end.offset + 1]);
      },
    },
    exit: {
      resourceDestination: destination,
      definitionDestination: destination,
      // An autolink is all destination; on its closing marker the link node is on top.
      autolinkMarker(token) {
        const node = this.stack.at(-1) as Nodes;
        if (node.type === 'link' && node.position) rewrites.destinations.set(node, [node.position.start.offset!, token.end.offset]);
      },
    },
  };
}

class Emitter {
  readonly diagnostics: Diagnostic[] = [];
  readonly usedAssets = new Set<Hash>();
  private readonly headingIds = new Set<string>();
  private readonly nextHeadingSuffix = new Map<string, number>();
  private depth = 0;
  private tooDeep = false;
  private inLink = false;

  constructor(
    private readonly definitions: ReadonlyMap<string, Definition>,
    private readonly available: ReadonlySet<Hash>,
    private readonly rewrites: Rewrites,
  ) {}

  /** Replaced characters already reported as part of an unsafe link. */
  private readonly reported = new Set<Span>();

  /** Whether the destination written for `node` held a character the parser replaced; if so they count as reported. */
  private rewrittenDestination(node: Nodes): boolean {
    const span = this.rewrites.destinations.get(node);
    if (span === undefined) return false;
    const { replaced } = this.rewrites;
    let low = 0;
    for (let high = replaced.length; low < high; ) {
      const mid = (low + high) >> 1;
      if (replaced[mid]![0] < span[0]) low = mid + 1;
      else high = mid;
    }
    let found = false;
    for (let i = low; i < replaced.length && replaced[i]![0] < span[1]; i++) {
      this.reported.add(replaced[i]!);
      found = true;
    }
    return found;
  }

  /** Reports each replaced character that no unsafe-link diagnostic covers. */
  reportRewrites() {
    const unreported = this.rewrites.replaced.filter((span) => !this.reported.has(span));
    if (unreported.length === 0) return;
    const pointAt = pointsIn(this.rewrites.source);
    for (const [start, end] of unreported) {
      const node = { position: { start: pointAt(start), end: pointAt(end) } };
      this.report('invalid-character', node, 'This text has an invisible control character that cannot be published. Delete it.');
    }
  }

  private report(code: Exclude<DiagnosticCode, 'unsupported-syntax'>, node: Positioned, message: string) {
    const action = code === 'raw-html' ? 'keep-as-literal' : code === 'unresolved-media' ? 'import-local-media' : 'edit-source';
    this.diagnostics.push({ code, message, action, range: rangeOf(node) });
  }

  private unsupported(construct: UnsupportedConstruct, node: Positioned) {
    this.diagnostics.push({ code: 'unsupported-syntax', construct, message: unsupportedMessage(construct), action: 'edit-source', range: rangeOf(node) });
  }

  /** Normalizes line endings to LF and rejects code points signed HTML may not carry. */
  private text(value: string, node: Positioned): string {
    const normalized = value.replace(/\r\n?/g, '\n');
    if (FORBIDDEN_CHARACTER.test(normalized)) this.report('invalid-character', node, 'This text has an invisible control character that cannot be published. Delete it.');
    return normalized;
  }

  private headingId(node: Heading): string {
    const base = slug(plainText(node)).slice(0, 64).replace(/-+$/, '');
    let id = base;
    let n = this.nextHeadingSuffix.get(base) ?? 2;
    for (; this.headingIds.has(id); n++) {
      const suffix = `-${n}`;
      id = base.slice(0, 64 - suffix.length).replace(/-+$/, '') + suffix;
    }
    this.nextHeadingSuffix.set(base, n);
    this.headingIds.add(id);
    return `zine-${id}`;
  }

  /**
   * Emits one element, descending into its children only within the element depth budget, so
   * neither the output nor this recursion can go deeper than the reader allows.
   */
  private element(tag: InertTag, attrs: InertElement['attrs'], node: Positioned, children: () => InertNode[] = () => []): InertNode[] {
    if (this.depth >= LIMITS.elementDepth) {
      if (!this.tooDeep) this.report('limit-exceeded', node, `This is nested more than ${LIMITS.elementDepth} levels deep. Remove some levels.`);
      this.tooDeep = true;
      return [];
    }
    this.depth++;
    try {
      return [{ type: 'element', tag, attrs, children: children() } as InertElement];
    } finally {
      this.depth--;
    }
  }

  blocks(nodes: readonly RootContent[], tight = false): InertNode[] {
    return nodes.flatMap((node) => (tight && node.type === 'paragraph' ? this.inlines(node.children) : this.block(node)));
  }

  private block(node: RootContent): InertNode[] {
    switch (node.type) {
      case 'paragraph':
        return this.element('p', {}, node, () => this.inlines(node.children));
      case 'heading':
        return this.element(`h${node.depth}` as HeadingTag, { id: this.headingId(node) }, node, () => this.inlines(node.children));
      case 'thematicBreak':
        return this.element('hr', {}, node);
      case 'blockquote':
        return this.element('blockquote', {}, node, () => this.blocks(node.children));
      case 'list':
        return this.list(node);
      case 'code': {
        const attrs: { 'data-language'?: string } = {};
        if (node.lang != null) {
          if (CODE_LANGUAGE_PATTERN.test(node.lang)) attrs['data-language'] = node.lang;
          else this.report('invalid-value', node, 'A code language can use only letters, digits, +, _ and -, up to 32 characters.');
        }
        const value = this.text(node.value, node);
        // mdast gives an empty value both for no content line and for one blank line; the span tells them apart.
        const { start, end } = node.position!;
        const lines = value === '' ? end.line - start.line - 1 : 1;
        const text: InertNode[] = lines < 1 ? [] : [{ type: 'text', value: `${value}\n` }];
        return this.element('pre', {}, node, () => this.element('code', attrs, node, () => text));
      }
      case 'html':
        this.report('raw-html', node, RAW_HTML_MESSAGE);
        return [];
      case 'definition':
        return [];
      default:
        throw new Error(`CommonMark parser produced an unexpected ${node.type} node`);
    }
  }

  private list(node: List): InertNode[] {
    const loose = node.spread === true || node.children.some((item) => item.spread === true);
    const items = () => node.children.flatMap((item) => this.element('li', {}, item, () => this.blocks(item.children, !loose)));
    if (!node.ordered) return this.element('ul', {}, node, items);
    const start = node.start ?? 1;
    if (start < 1) this.report('invalid-value', node, 'A numbered list must start at 1 or higher.');
    return this.element('ol', start === 1 ? {} : { start: String(start) }, node, items);
  }

  private inlines(nodes: readonly PhrasingContent[]): InertNode[] {
    return nodes.flatMap((node) => this.inline(node));
  }

  private inline(node: PhrasingContent): InertNode[] {
    switch (node.type) {
      case 'text':
        return [{ type: 'text', value: this.text(node.value, node) }];
      case 'emphasis':
        return this.element('em', {}, node, () => this.inlines(node.children));
      case 'strong':
        return this.element('strong', {}, node, () => this.inlines(node.children));
      case 'inlineCode':
        return this.element('code', {}, node, () => [{ type: 'text', value: this.text(node.value, node) }]);
      case 'break':
        return this.element('br', {}, node);
      case 'link':
        return this.link(node, node.url, node.title, node.children, this.rewrittenDestination(node));
      case 'linkReference': {
        const definition = this.definitions.get(node.identifier)!;
        return this.link(node, definition.url, definition.title, node.children, this.rewrittenDestination(definition));
      }
      case 'image':
        return this.image(node, node.url, node.title, node.alt);
      case 'imageReference': {
        const definition = this.definitions.get(node.identifier)!;
        return this.image(node, definition.url, definition.title, node.alt);
      }
      case 'html':
        this.report('raw-html', node, RAW_HTML_MESSAGE);
        return [];
      default:
        throw new Error(`CommonMark parser produced an unexpected ${node.type} node`);
    }
  }

  private link(node: Positioned, url: string, title: string | null | undefined, children: PhrasingContent[], rewritten: boolean): InertNode[] {
    // CommonMark lets an autolink sit inside link text; manifest-html/1 never nests anchors.
    if (this.inLink) {
      this.unsupported('nested-link', node);
      return [];
    }
    // Controls are refused before normalizeUri, which would percent-encode them into an allowed href.
    const href = normalizeUri(url);
    if (rewritten || UNSAFE_DESTINATION.test(url) || FORBIDDEN_CHARACTER.test(url) || !checkLink(href).ok) {
      this.report('unsafe-link', node, 'This link cannot be published. Use an https, http or mailto address.');
    }
    const attrs: { href: string; title?: string } = { href };
    if (title != null) {
      if ([...title].length > LIMITS.titleScalars) this.report('invalid-value', node, 'A link title can be at most 1,024 characters.');
      attrs.title = this.text(title, node);
    }
    this.inLink = true;
    try {
      return this.element('a', attrs, node, () => this.inlines(children));
    } finally {
      this.inLink = false;
    }
  }

  private image(node: Positioned, url: string, title: string | null | undefined, alt: string | null | undefined): InertNode[] {
    if (title != null) this.unsupported('image-title', node);
    const hash = url.startsWith(ASSET_PREFIX) ? url.slice(ASSET_PREFIX.length) : null;
    if (hash === null || !isHash(hash)) {
      this.report('unresolved-media', node, 'This image is not on this device. Switch to Writing to fetch an https image.');
      return [];
    }
    if (!this.available.has(hash)) {
      this.report('unresolved-media', node, 'This image is not in the draft.');
      return [];
    }
    this.usedAssets.add(hash);
    if (this.usedAssets.size > LIMITS.editionAssets) this.report('limit-exceeded', node, 'An issue holds 3 images.');
    const text = this.text(alt ?? '', node);
    if ([...text].length > LIMITS.altScalars) this.report('invalid-value', node, 'An image description holds 2,048 characters.');
    return this.element('img', { 'data-asset': hash, alt: text }, node);
  }
}

function rawNuls(source: string): Span[] {
  const spans: Span[] = [];
  for (let at = source.indexOf('\u0000'); at !== -1; at = source.indexOf('\u0000', at + 1)) spans.push([at, at + 1]);
  return spans;
}

/** Maps source offsets to points with one pass over the source and a binary search per offset. */
function pointsIn(source: string): (offset: number) => SourceRange['start'] {
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (c === 10 || (c === 13 && source.charCodeAt(i + 1) !== 10)) lineStarts.push(i + 1);
  }
  return (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return { line: low + 1, column: offset - lineStarts[low]! + 1, offset };
  };
}

function collectDefinitions(root: Root): Map<string, Definition> {
  const definitions = new Map<string, Definition>();
  walk(root, (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
  });
  return definitions;
}

const shiftPoint = ({ line, column, offset }: SourceRange['start']) => ({ line, column: line === 1 ? column + 1 : column, offset: offset + 1 });
const afterBom = (d: Diagnostic): Diagnostic => ({ ...d, range: { start: shiftPoint(d.range.start), end: shiftPoint(d.range.end) } });

const byPosition = (a: Diagnostic, b: Diagnostic) => a.range.start.offset - b.range.start.offset || a.range.end.offset - b.range.end.offset;

/**
 * Compiles manifest-markdown/1 to the frozen manifest-html/1 document (MP-CNT-001 to
 * MP-CNT-004). `assets` holds the hashes of the draft's imported AssetRecords. Anything the
 * dialect cannot represent yields source-range diagnostics and no HTML.
 */
export function compileMarkdown(source: string, assets: Iterable<Hash>): CompileResult {
  // The parsers drop a leading byte order mark from their positions, so ranges are shifted back by one.
  if (!source.startsWith(BOM)) return compileWithoutBom(source, assets);
  const result = compileWithoutBom(source.slice(1), assets);
  return result.ok ? result : { ok: false, diagnostics: result.diagnostics.map(afterBom) };
}

function compileWithoutBom(source: string, assets: Iterable<Hash>): CompileResult {
  const overBudget = checkSourceBudget(source);
  return overBudget ? { ok: false, diagnostics: [overBudget] } : compileUnbounded(source, assets);
}

/** The compiler without the pre-parse budget check. Exported for the budget tests only. */
export function compileUnbounded(source: string, assets: Iterable<Hash>): CompileResult {
  const rewrites: Rewrites = { source, replaced: rawNuls(source), destinations: new Map() };
  const root = fromMarkdown(source, { mdastExtensions: [rewriteRecorder(rewrites)] });
  rewrites.replaced.sort((a, b) => a[0] - b[0]);
  const emitter = new Emitter(collectDefinitions(root), new Set(assets), rewrites);
  const nodes = emitter.blocks(root.children);
  emitter.reportRewrites();
  const excluded = detectExcludedSyntax(source);
  // Excluded syntax read as CommonMark can also look like a bad link (a footnote is a link
  // definition there). Report the root cause once.
  const within = (inner: SourceRange) => excluded.some(({ range }) => range.start.offset <= inner.start.offset && inner.end.offset <= range.end.offset);
  const diagnostics = [...excluded, ...emitter.diagnostics.filter((d) => !within(d.range))].sort(byPosition);
  if (diagnostics.length > 0) return { ok: false, diagnostics };

  const html = serializeInert(nodes);
  const checked = validateInertHtml(html);
  if (!checked.ok) {
    if (!BUDGET_REASONS.has(checked.reason)) throw new Error(`compiler emitted HTML the reader rejects: ${checked.reason} ${checked.detail}`);
    const message =
      checked.reason === 'too-large'
        ? 'This draft is too long to publish. Shorten it.'
        : 'This draft has too many parts to publish. Shorten it.';
    return { ok: false, diagnostics: [{ code: 'limit-exceeded', message, action: 'edit-source', range: rangeOf(root) }] };
  }
  return { ok: true, html, nodes: checked.nodes, assetHashes: checked.assetHashes };
}
