/**
 * A linear estimate of the superlinear work micromark does on one inline region (a paragraph or
 * a heading), for the source budget. Each entry follows one loop in micromark 4 and its GFM, math
 * and directive extensions that can revisit earlier or later text for every marker:
 *
 * - attention (`*`, `_`) and strikethrough (`~`): resolveAll walks back from every closing run to
 *   its opener, or to the start of the region when none matches; a match splices the event list
 *   and resolves its interior again, which repeats the failed walks inside it;
 * - the GFM footnote-call check at every `]`: a walk back to the nearest `[` or `![`;
 * - code and math spans: an opening run with no closing run of the same length scans to the end
 *   of the region;
 * - inline link resources after `](`: the destination and title are scanned forward, and an
 *   unclosed title or `<` destination runs to the end of the region or line;
 * - inline HTML after `<`: comments, declarations, processing instructions, CDATA and tags are
 *   scanned forward to their end, or to the end of the region when they never close;
 * - the GFM autolink-literal check at the start of each word: while a `[` is unclosed, a walk back
 *   to it.
 *
 * Walks go over micromark's events, so they are counted in tokens: a word is one token and every
 * other character but a space is one. Forward scans consume characters, so they are counted in
 * characters, and code-span scans also in tokens, since each backtick run inside costs more.
 * Matching is simulated as micromark does it (nearest usable opener, the rule of three, partial
 * use of runs), so ordinary emphasis and links cost almost nothing. budget.ts turns the units into
 * time with weights measured by bench/calibrate.ts.
 */
import { LIMITS } from '../policy';

export type InlineWork = {
  /** Tokens walked back by attention and strikethrough closers that found no opener. */
  unmatchedWalk: number;
  /** Tokens walked back by closers to the opener they matched. */
  matchedWalk: number;
  /** Open runs those walks pass: micromark serializes each one to compare its marker. */
  openersPassed: number;
  /** For each attention or strikethrough match, the region length, which the event splice moves. */
  matchSplice: number;
  /** Tokens walked back from `]` to the nearest bracket opener. */
  bracketWalk: number;
  /** Tokens walked back from word starts to an unclosed `[`. */
  autolinkWalk: number;
  /**
   * For each `]` that closes an open bracket, the region length: a link splices the event list,
   * and a failed label leaves text that micromark merges with a splice.
   */
  labelEnd: number;
  /** For each line of the region, the region's tokens: each line's text is merged with a splice. */
  lineMerge: number;
  /**
   * For each bracket, escape, character reference, code run, `<` and marker run, the region length
   * in characters or tokens, whichever is larger:
   * text on either side of one is a separate group that micromark merges with its own splice.
   */
  separatorMerge: number;
  /** Characters scanned forward by link resources and inline HTML. */
  resourceScan: number;
  /** Characters scanned forward by unclosed code runs. */
  codeScan: number;
  /** Tokens scanned forward by unclosed code runs. */
  codeScanTokens: number;
  /** Characters scanned forward by unclosed math runs, once per math pass. */
  mathScan: number;
  /** Matches, each of which resolves its interior again and repeats the failed walks there once. */
  matches: number;
};

const isWordCode = (c: number) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c >= 0x80;

/**
 * tokens[i] is the number of tokens that start before index i: a word, a run of one punctuation
 * character, or a single bracket. Spaces join the token before them.
 */
function tokenIndex(text: string): Int32Array {
  const tokens = new Int32Array(text.length + 1);
  let count = 0;
  let previous = -1;
  for (let i = 0; i < text.length; i++) {
    tokens[i] = count;
    const c = text.charCodeAt(i);
    const word = isWordCode(c);
    if (word ? previous === -1 || !isWordCode(previous) : c !== 0x20 && (c !== previous || c === 0x5b || c === 0x5d)) count++;
    // An escape is five tokens in micromark: the escape, its marker and its value, entered and left.
    if (c === 0x5c && i + 1 < text.length && /[!-/:-@[-`{-~]/.test(text[i + 1]!)) count += 4;
    previous = c;
  }
  tokens[text.length] = count;
  return tokens;
}

const WHITESPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;

type Opener = { readonly marker: string; readonly at: number; size: number; readonly canClose: boolean; innerDepth: number; alive: boolean };

/**
 * Openers grouped by what micromark's rule of three looks at (marker, whether the opener can
 * also close, size modulo 3), so a closer finds its nearest usable opener without a walk.
 */
class Openers {
  /** All live openers in source order. */
  private readonly all: Opener[] = [];
  private readonly buckets = new Map<string, Opener[]>();

  private key = (marker: string, canClose: boolean, size: number) => `${marker}${canClose ? 1 : 0}${size % 3}`;

  push(opener: Opener) {
    this.all.push(opener);
    const key = this.key(opener.marker, opener.canClose, opener.size);
    const bucket = this.buckets.get(key) ?? [];
    bucket.push(opener);
    this.buckets.set(key, bucket);
  }

  private top(key: string): Opener | undefined {
    const bucket = this.buckets.get(key);
    while (bucket && bucket.length > 0 && !bucket.at(-1)!.alive) bucket.pop();
    return bucket?.at(-1);
  }

  /** The nearest opener a closer may use (CommonMark 6.2 rules 9 and 10, as micromark applies them). */
  find(marker: string, size: number, closerCanOpen: boolean): Opener | undefined {
    let best: Opener | undefined;
    for (const canClose of [false, true]) {
      for (let mod = 0; mod < 3; mod++) {
        const skip = marker !== '~' && (canClose || closerCanOpen) && size % 3 !== 0 && (mod + size) % 3 === 0;
        if (skip) continue;
        const opener = this.top(this.key(marker, canClose, mod));
        if (opener === undefined || (marker === '~' && opener.size !== size)) continue;
        if (best === undefined || opener.at > best.at) best = opener;
      }
    }
    return best;
  }

  /** Removes the openers after `opener` (they become text), and returns their deepest interior. */
  closeAfter(opener: Opener): number {
    let inner = opener.innerDepth;
    while (this.all.length > 0 && this.all.at(-1) !== opener) {
      const removed = this.all.pop()!;
      removed.alive = false;
      inner = Math.max(inner, removed.innerDepth);
    }
    return inner;
  }

  /** Re-files an opener whose size changed, or drops it when used up. */
  resize(opener: Opener, size: number) {
    opener.alive = false;
    this.all.pop();
    if (size > 0) this.push({ ...opener, size, alive: true });
  }

  /** How many live openers there are, all of which a walk to the start of the region passes. */
  get size(): number {
    return this.all.length;
  }

  /** How many live openers come after `opener`. */
  after(opener: Opener): number {
    return this.all.length - 1 - this.all.lastIndexOf(opener);
  }

  last(): Opener | undefined {
    return this.all.at(-1);
  }
}

/** Runs of `marker` that open a span: the index past each one's closing run of the same length. */
export function matchingRuns(text: string, marker: string): Map<number, number> {
  const runs: { start: number; length: number }[] = [];
  for (let i = 0; i < text.length; ) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] !== marker) {
      i++;
      continue;
    }
    let end = i;
    while (text[end] === marker) end++;
    runs.push({ start: i, length: end - i });
    i = end;
  }
  const next = new Map<number, number>();
  const following = new Map<number, number>();
  for (let r = runs.length - 1; r >= 0; r--) {
    const run = runs[r]!;
    const partner = following.get(run.length);
    if (partner !== undefined) next.set(run.start, runs[partner]!.start + run.length);
    following.set(run.length, r);
  }
  // A run that closes a span cannot also open one; walk forward to keep only real openers.
  const spans = new Map<number, number>();
  for (let i = 0; i < runs.length; i++) {
    const end = next.get(runs[i]!.start);
    if (end === undefined) continue;
    spans.set(runs[i]!.start, end);
    while (i + 1 < runs.length && runs[i + 1]!.start < end) i++;
  }
  return spans;
}

/**
 * Finds closing runs as micromark does: a code or math span closes at the next maximal run of
 * the marker with the same length, and backslashes do not escape inside the span.
 */
function runFinder(text: string, marker: string): (length: number, from: number) => number | undefined {
  const starts = new Map<number, number[]>();
  for (let i = 0; i < text.length; ) {
    if (text[i] !== marker) {
      i++;
      continue;
    }
    let end = i;
    while (text[end] === marker) end++;
    const list = starts.get(end - i) ?? [];
    list.push(i);
    starts.set(end - i, list);
    i = end;
  }
  return (length, from) => {
    const list = starts.get(length);
    if (list === undefined) return undefined;
    let low = 0;
    for (let high = list.length; low < high; ) {
      const mid = (low + high) >> 1;
      if (list[mid]! < from) low = mid + 1;
      else high = mid;
    }
    return list[low];
  };
}

const isAsciiAlpha = (c: string | undefined) => c !== undefined && /^[A-Za-z]$/.test(c);
const isAtext = (c: string | undefined) => c !== undefined && /^[A-Za-z0-9+\-._]$/.test(c);
const WWW_BEFORE = /^[\s(*_[\]~]$/;

/** Whether micromark-extension-gfm-autolink-literal checks for an unclosed bracket at `i`. */
function startsAutolinkLiteral(text: string, i: number): boolean {
  const c = text[i];
  const before = i === 0 ? undefined : text[i - 1];
  if (isAtext(c) && !isAtext(before) && before !== '/') return true;
  if ((c === 'h' || c === 'H') && !isAsciiAlpha(before)) return true;
  return (c === 'w' || c === 'W') && (before === undefined || WWW_BEFORE.test(before));
}

/** The forward scan of an inline HTML attempt at `<`, in characters. */
function htmlScan(text: string, start: number, next: (search: string, from: number) => number): number {
  const rest = text.slice(start + 1, start + 10);
  // A comment ends at its first "--", which must be followed by ">".
  if (rest.startsWith('!--')) return next('--', start + 4) - start;
  if (rest.startsWith('![CDATA[')) return next(']]>', start + 9) - start;
  if (rest.startsWith('!') && isAsciiAlpha(rest[1])) return next('>', start + 2) - start;
  if (rest.startsWith('?')) return next('?>', start + 2) - start;
  if (!isAsciiAlpha(rest[0])) return 0;
  // An open tag: a name, then attribute names, values and whitespace, up to ">" or "/".
  let at = start + 1;
  while (at < text.length && /[A-Za-z0-9-]/.test(text[at]!)) at++;
  while (at < text.length) {
    const c = text[at]!;
    if (c === '"' || c === "'") at = next(c, at + 1) + 1;
    else if (/[\sA-Za-z0-9_.:=-]/.test(c)) at++;
    else break;
  }
  return Math.min(at, text.length) - start;
}

/** The next index of `char` at or after `from`, memoized so repeated forward searches stay linear. */
function nextIndexer(text: string) {
  const memo = new Map<string, { from: number; found: number }>();
  return (char: string, from: number): number => {
    if (from >= text.length) return text.length;
    const known = memo.get(char);
    if (known && known.from <= from && from <= known.found) return known.found;
    const index = text.indexOf(char, from);
    const found = index === -1 ? text.length : index;
    memo.set(char, { from, found });
    return found;
  };
}

/**
 * The forward scan of an inline link resource starting just after `](`, in characters: the
 * destination, then a title only when whitespace follows a destination that closed.
 */
function resourceScan(text: string, start: number, next: (search: string, from: number) => number): number {
  let at = start;
  const skipSpace = () => {
    const from = at;
    while (at < text.length && (text[at] === ' ' || text[at] === '\t' || text[at] === '\n')) at++;
    return at > from;
  };
  skipSpace();
  if (text[at] === '<') {
    // An angle destination may not hold "<" or a line ending.
    const close = next('>', at + 1);
    const stop = Math.min(next('\n', at + 1), next('<', at + 1));
    if (close > stop) return Math.min(stop, text.length) - start;
    at = close + 1;
  } else {
    // A raw destination runs to whitespace or an unbalanced ")", and fails at a control or a 33rd open "(".
    let balance = 0;
    for (; at < text.length; at++) {
      const c = text.charCodeAt(at);
      if (balance === 0 && (c === 0x29 || c === 0x20 || c === 0x09 || c === 0x0a)) break;
      if (c < 0x20 || c === 0x7f || c === 0x20 || (c === 0x28 && balance >= 32)) return at - start;
      if (c === 0x5c) at++;
      else if (c === 0x28) balance++;
      else if (c === 0x29) balance--;
    }
  }
  if (!skipSpace()) return at - start;
  const quote = text[at];
  if (quote === '"' || quote === "'" || quote === '(') at = next(quote === '(' ? ')' : quote, at + 1);
  return Math.min(at, text.length) - start;
}

/**
 * The work estimate for one inline region, or the first index where matched emphasis nests deeper
 * than the element depth limit.
 */
/**
 * A lower bound on the HTML characters the region emits: its letters, digits and non-ASCII code
 * units, which every construct keeps as text or as an attribute value, except inside character
 * references and the label of a full reference link.
 */
export function outputLowerBound(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x26) {
      const reference = /^&(?:#[xX][0-9A-Fa-f]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{0,31});/.exec(text.slice(i, i + 40));
      if (reference) i += reference[0].length - 1;
    } else if (c === 0x5d && text[i + 1] === '[') {
      const close = text.indexOf(']', i + 2);
      i = close === -1 ? i : close;
    } else if (isWordCode(c)) count++;
  }
  return count;
}

export function inlineWork(text: string): { work: InlineWork } | { tooDeep: { at: number; length: number } } {
  const work: InlineWork = {
    unmatchedWalk: 0,
    matchedWalk: 0,
    openersPassed: 0,
    matchSplice: 0,
    bracketWalk: 0,
    autolinkWalk: 0,
    labelEnd: 0,
    lineMerge: 0,
    separatorMerge: 0,
    resourceScan: 0,
    codeScan: 0,
    codeScanTokens: 0,
    mathScan: 0,
    matches: 0,
  };
  const tokens = tokenIndex(text);
  let deepest = 0;
  let lines = 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) lines++;
  work.lineMerge = lines * tokens[text.length]!;
  let separators = 0;
  for (let at = 0; at < text.length; at++) {
    const c = text[at]!;
    if (c === '[' || c === ']' || c === '\\' || c === '&' || c === '<' || ((c === '`' || c === '*' || c === '_' || c === '~') && text[at - 1] !== c)) separators++;
  }
  // The splice moves the region's events: about one per character, more where escapes are dense.
  work.separatorMerge = separators * Math.max(text.length, tokens[text.length]!);
  const codeRun = runFinder(text, '`');
  const mathRun = runFinder(text, '$');
  const next = nextIndexer(text);
  const openers = new Openers();
  let lastBracket = 0;
  /** Where each unclosed `[` or `![` ends, innermost last. */
  const brackets: number[] = [];

  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '`' || c === '$') {
      let end = i;
      while (text[end] === c) end++;
      const close = (c === '`' ? codeRun : mathRun)(end - i, end);
      if (c === '`') {
        if (close === undefined) {
          work.codeScan += text.length - end;
          work.codeScanTokens += tokens[text.length]! - tokens[end]!;
        }
        i = close === undefined ? end : close + (end - i);
      } else {
        // Single-dollar math has its own pass, so an unclosed run scans once, and a run of two or more twice.
        if (close === undefined) work.mathScan += (text.length - end) * (end - i >= 2 ? 2 : 1);
        i = end;
      }
      continue;
    }
    if (c === '<') {
      work.resourceScan += htmlScan(text, i, next);
      i++;
      continue;
    }
    if (c === '[' || (c === '!' && text[i + 1] === '[')) {
      i += c === '!' ? 2 : 1;
      lastBracket = i;
      brackets.push(i);
      continue;
    }
    if (c === ']') {
      work.bracketWalk += tokens[i]! - tokens[lastBracket]!;
      if (brackets.length > 0) {
        brackets.pop();
        work.labelEnd += text.length;
        if (text[i + 1] === '(') work.resourceScan += resourceScan(text, i + 2, next);
      }
      i++;
      continue;
    }
    if (brackets.length > 0 && startsAutolinkLiteral(text, i)) work.autolinkWalk += tokens[i]! - tokens[brackets.at(-1)!]!;
    if (c !== '*' && c !== '_' && c !== '~') {
      i++;
      continue;
    }
    let end = i;
    while (text[end] === c) end++;
    let size = end - i;
    // GFM strikethrough reads runs of one or two tildes; longer runs are text.
    if (c === '~' && size > 2) {
      i = end;
      continue;
    }
    const before = i === 0 ? ' ' : text[i - 1]!;
    const after = end >= text.length ? ' ' : text[end]!;
    const left = !WHITESPACE.test(after) && (!PUNCTUATION.test(after) || WHITESPACE.test(before) || PUNCTUATION.test(before));
    const right = !WHITESPACE.test(before) && (!PUNCTUATION.test(before) || WHITESPACE.test(after) || PUNCTUATION.test(after));
    const canOpen = c === '_' ? left && (!right || PUNCTUATION.test(before)) : left;
    const canClose = c === '_' ? right && (!left || PUNCTUATION.test(after)) : right;

    while (canClose && size > 0) {
      const opener = openers.find(c, size, canOpen);
      if (opener === undefined) {
        work.unmatchedWalk += tokens[i]!;
        work.openersPassed += openers.size;
        break;
      }
      work.matchedWalk += tokens[i]! - tokens[opener.at]!;
      work.openersPassed += openers.after(opener);
      work.matchSplice += text.length;
      work.matches++;
      const inner = openers.closeAfter(opener);
      const depth = inner + 1;
      if (depth > LIMITS.elementDepth) return { tooDeep: { at: i, length: end - i } };
      deepest = Math.max(deepest, depth);
      const use = c === '~' ? size : opener.size > 1 && size > 1 ? 2 : 1;
      openers.resize(opener, opener.size - use);
      size -= use;
      const outer = openers.last();
      if (outer) outer.innerDepth = Math.max(outer.innerDepth, depth);
    }
    if (canOpen && size > 0) openers.push({ marker: c, at: i, size, canClose, innerDepth: 0, alive: true });
    i = end;
  }
  return { work };
}
