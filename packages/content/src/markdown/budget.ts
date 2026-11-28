import type { Diagnostic, SourcePoint } from '../diagnostic';
import { LIMITS } from '../policy';
import { inlineWork, outputLowerBound } from './cost';

/**
 * The largest Markdown source the compiler parses: a draft share and a bundle that carries the
 * source both decode to at most 1 MiB (PROTOCOL.md section 7, policy.json bundleDecodedBytes).
 */
export const SOURCE_UTF8_BYTES = 1_048_576;

/**
 * The estimated time, in nanoseconds on an M4 Max, of each unit of work in cost.ts and of the two
 * block-level loops below, measured by bench/calibrate.ts as the slowest of several inputs that
 * exercise each one alone. A unit is a character walked or scanned, or a line for the block
 * loops. Compilation parses the draft twice (CommonMark, then the extension detection pass), and
 * the weights cover both passes.
 */
export const WORK_NANOSECONDS = {
  unmatchedWalk: 13,
  matchedWalk: 6.5,
  openersPassed: 100,
  matchSplice: 0.3,
  bracketWalk: 10.5,
  autolinkWalk: 4,
  labelEnd: 0.11,
  lineMerge: 0.11,
  separatorMerge: 0.055,
  resourceScan: 19,
  codeScan: 19,
  codeScanTokens: 34,
  mathScan: 21,
  /** Per lazy continuation line, for each earlier line of its paragraph (micromark re-walks them). */
  lazyLine: 25,
  /**
   * Per setext heading underline, for each earlier line of the draft and each container prefix on
   * those lines (an event-list rebuild).
   */
  setextLine: 30,
  /** Per quote or list item a line closes and does not replace, counted like setextLine (the same rebuild). */
  containerClose: 22,
  /** Per container prefix on a line: linear, but micromark checks each one with several attempts. */
  containerPrefix: 4_000,
} as const;

/**
 * The most superlinear work the pre-scan admits: about one second of estimated parse time,
 * leaving the rest of the two-second target for linear parsing of a full-size draft.
 */
export const WORK_LIMIT_NANOSECONDS = 1_000_000_000;

type Limit = { message: string; start: number; end: number };

/**
 * A linear check that runs before parsing (PROTOCOL.md section 7: reject oversized input before
 * expensive work). It refuses a source over the byte limit; a source whose block quotes, lists or
 * emphasis nest deeper than the element depth limit, that has more parts than the node limit, or
 * more letters and digits outside definitions than the HTML byte limit, since that output could
 * never be signed; and a source whose estimated superlinear parse work
 * exceeds WORK_LIMIT_NANOSECONDS. The structure checks approximate CommonMark from below: they may
 * miss deep nesting, which the compiler still catches after parsing, but do not report nesting
 * that is not there.
 */
export function checkSourceBudget(source: string): Diagnostic | null {
  if (utf8Length(source) > SOURCE_UTF8_BYTES) {
    return diagnosticAt(source, { message: 'This draft is too long for Studio to check. Shorten it.', start: 0, end: source.length });
  }
  const limit = scanBlocks(source);
  return limit === null ? null : diagnosticAt(source, limit);
}

function utf8Length(source: string): number {
  let bytes = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < source.length && (source.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function diagnosticAt(source: string, { message, start, end }: Limit): Diagnostic {
  return { code: 'limit-exceeded', message, action: 'edit-source', range: { start: pointAt(source, start), end: pointAt(source, end) } };
}

function pointAt(source: string, offset: number): SourcePoint {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    const c = source.charCodeAt(i);
    if (c === 10 || (c === 13 && source.charCodeAt(i + 1) !== 10)) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart + 1, offset };
}

// ---- Blocks: block quotes, list items, fences and paragraphs ----

type Container = { readonly kind: 'quote' } | { readonly kind: 'item'; readonly column: number };
type Fence = { readonly marker: string; readonly length: number; readonly depth: number };

const depthOf = (containers: readonly Container[]) => containers.reduce((sum, c) => sum + (c.kind === 'quote' ? 1 : 2), 0);
const THEMATIC_BREAK = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE_OPEN = /^(`{3,}|~{3,})/;
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/** A fence opener, which for backticks may not have a backtick in its info string (CommonMark 4.5). */
function fenceOpen(trimmed: string): string | null {
  const run = FENCE_OPEN.exec(trimmed)?.[1];
  if (run === undefined || (run[0] === '`' && trimmed.slice(run.length).includes('`'))) return null;
  return run;
}
const DEEP = `Lists and quotes are nested more than ${LIMITS.elementDepth} levels deep.`;
const TOO_LONG = 'This draft is too long to publish. Shorten it.';
const TOO_MUCH_INLINE_WORK = 'This paragraph has too many unpaired *, _, ~, [, ], ` or $ markers to check in time. Escape some with \\ or split the paragraph.';
const TOO_MANY_PARAGRAPH_LINES = 'This paragraph has too many lines to check in time. Separate it into shorter paragraphs with blank lines.';

/** The message for a region's work: lines when merging its lines costs the most, else markers. */
function inlineMessage(units: Units): string {
  const cost = (kind: WorkKind) => (units[kind] ?? 0) * WORK_NANOSECONDS[kind];
  const kinds = Object.keys(units) as WorkKind[];
  return kinds.every((kind) => cost(kind) <= cost('lineMerge')) ? TOO_MANY_PARAGRAPH_LINES : TOO_MUCH_INLINE_WORK;
}

const DEEP_TEXT_WORK = 'This draft has too many lines inside quotes and lists to check in time.';
const TOO_MUCH_LINE_WORK = 'This draft has too many quotes, lists or underlined headings to check. Simplify it.';
const TOO_MANY_NODES = `This draft has more than ${LIMITS.documentNodes.toLocaleString('en')} paragraphs, list items and other parts.`;

/** A cursor over one line that expands tabs to columns of four. */
class Line {
  column = 0;
  constructor(
    readonly text: string,
    public at: number,
  ) {}
  peek(): string | undefined {
    return this.text[this.at];
  }
  /** Columns of whitespace ahead of the cursor. */
  indent(): number {
    let column = this.column;
    for (let i = this.at; i < this.text.length; i++) {
      if (this.text[i] === ' ') column++;
      else if (this.text[i] === '\t') column += 4 - (column % 4);
      else break;
    }
    return column - this.column;
  }
  /** Advances over whitespace until `columns` more columns are consumed or a non-space is reached. */
  skip(columns: number) {
    const target = this.column + columns;
    while (this.at < this.text.length && this.column < target && (this.peek() === ' ' || this.peek() === '\t')) {
      this.column += this.peek() === '\t' ? 4 - (this.column % 4) : 1;
      this.at++;
    }
  }
  advance(count: number) {
    this.at += count;
    this.column += count;
  }
  get blank() {
    return /^[ \t]*$/.test(this.text.slice(this.at));
  }
}

/**
 * The pre-scan's estimate of the superlinear parse work of `source`, in nanoseconds, without a
 * limit. For bench/calibrate.ts and the tests; checkSourceBudget is the check.
 */
export function estimatedWork(source: string): { nanoseconds: number; units: Units } {
  const total: Total = { nanoseconds: 0, units: {} };
  scanBlocks(source, Infinity, total);
  return total;
}

export type WorkKind = keyof typeof WORK_NANOSECONDS;
type Units = Partial<Record<WorkKind, number>>;
type Total = { nanoseconds: number; units: Units };

function scanBlocks(source: string, workLimit = WORK_LIMIT_NANOSECONDS, total: Total = { nanoseconds: 0, units: {} }): Limit | null {
  const containers: Container[] = [];
  let fence: Fence | null = null;
  let paragraph: { text: string[]; offsets: number[] } = { text: [], offsets: [] };
  /** Lines so far, each counted once more for every container prefix it carries. */
  let flowLines = 0;
  /** Container prefixes read so far: each quote marker or list indent micromark checks on a line. */
  let prefixes = 0;
  let output = 0;
  const spend = (units: Units, message: string, start: number, end: number): Limit | null => {
    for (const [kind, count] of Object.entries(units) as [WorkKind, number][]) {
      total.units[kind] = (total.units[kind] ?? 0) + count;
      total.nanoseconds += count * WORK_NANOSECONDS[kind];
    }
    return total.nanoseconds > workLimit ? { message, start, end } : null;
  };
  const region = (text: string[], offsets: number[]) => scanInline(text, offsets, (units, start, end) => spend(units, inlineMessage(units), start, end));
  // A lower bound on the document's nodes: each paragraph, quote, item, rule and code block adds one or more.
  let nodes = 0;
  let lineStart = 0;
  const count = (added: number): Limit | null =>
    (nodes += added) > LIMITS.documentNodes ? { message: TOO_MANY_NODES, start: lineStart, end: lineStart } : null;
  const flush = (): Limit | null => {
    const { text, offsets } = paragraph;
    paragraph = { text: [], offsets: [] };
    if (text.length === 0) return null;
    // A paragraph that opens with a link definition may produce no node and no text at all.
    const definitions = DEFINITION.test(text[0]!);
    if (!definitions) {
      output += outputLowerBound(text.join('\n'));
      if (output > LIMITS.documentUtf8Bytes) return { message: TOO_LONG, start: offsets[0]!, end: offsets[0]! };
    }
    // Leading one-line definitions are read as definitions, not as inline text.
    let first = 0;
    while (first < text.length && WHOLE_DEFINITION.test(text[first]!)) first++;
    if (first === text.length) return null;
    return region(text.slice(first), offsets.slice(first)) ?? (definitions ? null : count(1));
  };

  for (let start = 0; start <= source.length; ) {
    lineStart = start;
    const lineEnd = nextLineEnd(source, start);
    const line = new Line(source.slice(start, lineEnd), 0);
    const before = containers.length;

    let matched = 0;
    for (const container of containers) {
      if (container.kind === 'quote') {
        if (line.indent() > 3) break;
        line.skip(3);
        if (line.peek() !== '>') break;
        line.advance(1);
        if (line.peek() === ' ' || line.peek() === '\t') line.skip(1);
      } else if (!line.blank) {
        if (line.indent() < container.column - line.column) break;
        line.skip(container.column - line.column);
      }
      matched++;
    }
    const open = paragraph.text.length > 0;
    // A lazy continuation line keeps every container open (CommonMark 0.31 section 5.1).
    const lazy = matched < containers.length && open && !line.blank && !startsBlock(line.text.slice(line.at), true);
    if (lazy) {
      // micromark walks back over the paragraph's earlier lines for each lazy line.
      const limit = spend({ lazyLine: paragraph.text.length }, TOO_MUCH_LINE_WORK, start, lineEnd);
      if (limit) return limit;
      paragraph.text.push(line.text.slice(line.at));
      paragraph.offsets.push(start + line.at);
    }
    const closed = lazy ? 0 : containers.length - matched;
    if (!lazy) containers.length = matched;
    if (fence && containers.length < fence.depth) fence = null;

    if (lazy) {
      // The line joined the open paragraph.
    } else if (fence) {
      const rest = line.text.slice(line.at).trimStart();
      let run = 0;
      while (rest[run] === fence.marker) run++;
      if (line.indent() <= 3 && run >= fence.length && /^[ \t]*$/.test(rest.slice(run))) fence = null;
    } else {
      // Open new containers.
      for (let first = true; ; first = false) {
        if (line.indent() > 3) break;
        const save = { at: line.at, column: line.column };
        line.skip(3);
        const marker = line.at;
        const rest = line.text.slice(line.at);
        if (line.peek() === '>') {
          line.advance(1);
          if (line.peek() === ' ' || line.peek() === '\t') line.skip(1);
          containers.push({ kind: 'quote' });
        } else {
          const bullet = LIST_MARKER.exec(rest)?.[0];
          const interrupts = !(first && open && matched === before) || canInterruptParagraph(rest);
          if (bullet === undefined || THEMATIC_BREAK.test(rest) || !interrupts) {
            Object.assign(line, save);
            break;
          }
          line.advance(bullet.length);
          const spaces = line.indent();
          const content = line.blank || spaces > 4 ? line.column + 1 : line.column + spaces;
          line.skip(content - line.column);
          containers.push({ kind: 'item', column: content });
        }
        if (depthOf(containers) > LIMITS.elementDepth) return { message: DEEP, start: start + marker, end: lineEnd };
        const limit = count(1);
        if (limit) return limit;
      }
      // Closing more quotes or list items than the line opens in their place rebuilds the event
      // list of the whole draft so far; a sibling item or a new container at that depth does not.
      if (closed > containers.length - matched) {
        const limit = spend({ containerClose: flowLines * (closed - (containers.length - matched)) }, TOO_MUCH_LINE_WORK, start, lineEnd);
        if (limit) return limit;
      }
      const rest = line.text.slice(line.at);
      if (containers.length !== before || matched !== before || line.blank) {
        const limit = flush();
        if (limit) return limit;
      }
      const indented = line.indent() > 3;
      const run = indented ? null : fenceOpen(rest.trimStart());
      let limit: Limit | null = null;
      if (!indented && paragraph.text.length > 0 && SETEXT_UNDERLINE.test(rest)) {
        // A setext underline rebuilds the event list of the whole draft so far.
        limit = spend({ setextLine: flowLines }, TOO_MUCH_LINE_WORK, start, lineEnd) ?? flush();
      } else if (run !== null) {
        fence = { marker: run[0]!, length: run.length, depth: containers.length };
        limit = flush() ?? count(2);
      } else if (!indented && ATX_HEADING.test(rest.trimStart())) {
        const heading = rest.trimStart();
        // The heading element, and its text when it has any.
        const content = heading.replace(/^#+/, '').replace(/(?:^|[ \t]+)#*[ \t]*$/, '').trim();
        output += outputLowerBound(content);
        if (output > LIMITS.documentUtf8Bytes) return { message: TOO_LONG, start, end: lineEnd };
        limit = flush() ?? region([heading], [start + line.at + rest.length - heading.length]) ?? count(content === '' ? 1 : 2);
      } else if (!indented && THEMATIC_BREAK.test(rest.trimStart())) {
        limit = flush() ?? count(1);
      } else if (!line.blank && !(indented && paragraph.text.length === 0)) {
        paragraph.text.push(rest);
        paragraph.offsets.push(start + line.at);
      }
      if (limit) return limit;
    }
    flowLines += 1 + containers.length;
    prefixes += containers.length;
    if (lineEnd >= source.length) break;
    start = lineEnd + (source[lineEnd] === '\r' && source[lineEnd + 1] === '\n' ? 2 : 1);
  }
  return flush() ?? spend({ containerPrefix: prefixes }, DEEP_TEXT_WORK, 0, source.length);
}

const LIST_MARKER = /^(?:[-+*]|[0-9]{1,9}[.)])(?=[ \t]|$)/;
const DEFINITION = /^ {0,3}\[(?:[^\]\\]|\\.)+\]:/;
const WHOLE_DEFINITION = /^ {0,3}\[(?:[^\]\\]|\\.)+\]:[ \t]*(?:<[^<>\n]*>|[^\s<]\S*)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;

/** Only a nonempty bullet item, or an ordered one starting at 1, may interrupt a paragraph. */
function canInterruptParagraph(rest: string): boolean {
  const marker = LIST_MARKER.exec(rest)?.[0];
  if (marker === undefined || /^[ \t]*$/.test(rest.slice(marker.length))) return false;
  return /^[-+*]$/.test(marker) || /^0*1[.)]$/.test(marker);
}

/** Whether a line that failed to continue its containers starts a block, which ends a lazy paragraph. */
function startsBlock(rest: string, inParagraph: boolean): boolean {
  const trimmed = rest.replace(/^ {0,3}/, '');
  if (/^[ \t]/.test(trimmed)) return false;
  return trimmed.startsWith('>') || fenceOpen(trimmed) !== null || ATX_HEADING.test(trimmed) || THEMATIC_BREAK.test(trimmed) || (inParagraph ? canInterruptParagraph(trimmed) : LIST_MARKER.test(trimmed));
}

function nextLineEnd(source: string, from: number): number {
  for (let i = from; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (c === 10 || c === 13) return i;
  }
  return source.length;
}

// ---- Inline: one paragraph or heading ----

/**
 * Charges the region's estimated work (cost.ts) and checks its emphasis nesting. A match resolves
 * its interior again, which repeats the failed walks inside it once; after that they are text.
 */
function scanInline(lines: readonly string[], offsets: readonly number[], spend: (units: Units, start: number, end: number) => Limit | null): Limit | null {
  const text = lines.join('\n');
  const sourceOffset = (index: number) => {
    let line = 0;
    let lineStart = 0;
    while (line + 1 < lines.length && index > lineStart + lines[line]!.length) {
      lineStart += lines[line]!.length + 1;
      line++;
    }
    return offsets[line]! + (index - lineStart);
  };
  const result = inlineWork(text);
  if ('tooDeep' in result) {
    const { at, length } = result.tooDeep;
    return { message: `Emphasis is nested more than ${LIMITS.elementDepth} levels deep.`, start: sourceOffset(at), end: sourceOffset(at + length) };
  }
  const { matches, ...units } = result.work;
  // Failed walks inside a match are walked once more.
  if (matches > 0) units.unmatchedWalk *= 2;
  return spend(units, sourceOffset(0), sourceOffset(text.length));
}
