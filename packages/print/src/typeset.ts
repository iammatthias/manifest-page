/**
 * Measured line breaking for one block (MP-PRT-007 to MP-PRT-009). Text is shaped once per
 * word through the injected measurer, in design units, and scaled to micrometres with exact
 * integer arithmetic, so the same input always gives the same lines.
 *
 * Collapsible whitespace keeps its source range: the first character of a run draws one space
 * advance, the rest draw zero-advance space glyphs, and a run at a line edge draws nothing.
 * Every source unit therefore lands in exactly one glyph cluster of one run.
 */
import { checkShape, linePitchUm, unitsToUm, type FontFace, type ShapedGlyph, type TextMeasurer } from './measure';
import type { Inline, InlineStyle, TextPiece } from './source';
import type { Color, Direction, Glyph, GlyphRun, RunPurpose } from './types';

export type MissingGlyph = { nodeIndex: number | null; offset: number };

/** Shaping with a cache. Cached results are size-independent, so every layout candidate reuses them. */
export class Shaper {
  private readonly cache = new Map<string, { glyphs: ShapedGlyph[]; missing: number[] }>();
  private readonly faces: Map<string, FontFace>;
  private readonly reported = new Set<string>();
  /** Characters with no glyph, once per source location. */
  readonly missing: MissingGlyph[] = [];

  constructor(
    readonly measurer: TextMeasurer,
    private readonly checkpoint: () => void,
  ) {
    this.faces = new Map(measurer.faces.map((f) => [f.fontId, f]));
  }

  face(fontId: string): FontFace | undefined {
    return this.faces.get(fontId);
  }

  /**
   * Splits `text` into runs by the face that draws them: the requested face where it has a
   * glyph, else the first fallback that does. Combining marks, joiners and variation selectors
   * stay in the run of the character before them. A character no face has stays in the
   * requested face, where it is reported missing.
   */
  segments(text: string, face: FontFace): { start: number; end: number; face: FontFace }[] {
    const { fallbacks } = this.measurer;
    if (!this.measurer.hasGlyph || !fallbacks || fallbacks.length === 0) return [{ start: 0, end: text.length, face }];
    const has = (f: FontFace, cp: number) => this.measurer.hasGlyph!(f.fontId, cp);
    const chain = [face, ...fallbacks.flatMap((id) => this.faces.get(id) ?? [])];
    const out: { start: number; end: number; face: FontFace }[] = [];
    for (let i = 0; i < text.length; ) {
      const cp = text.codePointAt(i)!;
      const size = cp > 0xffff ? 2 : 1;
      const last = out.at(-1);
      const pick = last && ATTACHES.test(String.fromCodePoint(cp)) ? last.face : (chain.find((f) => has(f, cp)) ?? face);
      if (last && last.face === pick) last.end = i + size;
      else out.push({ start: i, end: i + size, face: pick });
      i += size;
    }
    return out.length > 0 ? out : [{ start: 0, end: 0, face }];
  }

  /** Cooperative boundary inside synchronous layout: cancellation and the deadline. */
  check(): void {
    this.checkpoint();
  }

  shape(text: string, face: FontFace, direction: Direction, location: { nodeIndex: number | null; start: number }): ShapedGlyph[] {
    const key = `${face.fontId}\u0000${direction}\u0000${text}`;
    let entry = this.cache.get(key);
    if (!entry) {
      this.checkpoint();
      entry = checkShape(this.measurer.shape(text, face.fontId, direction), text);
      this.cache.set(key, entry);
    }
    for (const offset of entry.missing) {
      const at = location.start + offset;
      const id = `${location.nodeIndex}:${at}`;
      if (this.reported.has(id)) continue;
      this.reported.add(id);
      this.missing.push({ nodeIndex: location.nodeIndex, offset: at });
    }
    return entry.glyphs;
  }
}

export type TypesetParams = {
  widthUm: number;
  sizeMilliPt: number;
  lineHeightMillionths: number;
  preformatted: boolean;
  fontFor: (style: InlineStyle) => FontFace;
  color: Color;
  /** Purpose for generated pieces; source pieces are always `content`. */
  furniturePurpose: Exclude<RunPurpose, 'content'>;
  align: 'start' | 'center';
};

/** A run of one piece's text in one face, with glyphs in logical order and offsets absolute in the piece text. */
type Frag = {
  piece: TextPiece;
  start: number;
  end: number;
  face: FontFace;
  dir: Direction;
  glyphs: ShapedGlyph[];
  /** Sum of glyph advances, kept so width checks never rescan a long fragment. */
  units: number;
};

type Item =
  | { kind: 'word'; frags: Frag[]; dir: Direction }
  | { kind: 'space'; frags: Frag[]; collapsible: boolean }
  | { kind: 'break'; frag: Frag | null };

export type Line = {
  heightUm: number;
  /** Baseline offset from the line top. */
  baselineUm: number;
  widthUm: number;
  /** Runs with x relative to the line box and y relative to the baseline (y down). */
  runs: GlyphRun[];
  /** Zero-height carrier for whitespace-only content. */
  invisible: boolean;
};

export type TypesetResult = { lines: Line[]; overwide: { nodeIndex: number | null; offset: number }[] };

const WS = /[\t\n\f\r ]/;
/** Characters that belong to the run of the character before them. */
const ATTACHES = /[\p{M}\u200D\uFE00-\uFE0F]/u;
const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const STRONG = /\p{L}/u;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function directionOf(text: string): Direction | null {
  for (const char of text) {
    if (RTL.test(char)) return 'rtl';
    if (STRONG.test(char)) return 'ltr';
  }
  return null;
}

const sumAdvances = (glyphs: readonly ShapedGlyph[]) => glyphs.reduce((sum, g) => sum + g.advance, 0);
const fragWidth = (frag: Frag, size: number) => unitsToUm(frag.units, size, frag.face.unitsPerEm);
const withGlyphs = (frag: Frag, glyphs: ShapedGlyph[]): Frag => ({ ...frag, glyphs, units: sumAdvances(glyphs) });

/** Positions inside `text` after which a line may break without whitespace: CJK boundaries and after a hyphen. */
function breakPoints(text: string, start: number, end: number): number[] {
  const points: number[] = [];
  let prev: string | null = null;
  for (let i = start; i < end; ) {
    const cp = text.codePointAt(i)!;
    const char = String.fromCodePoint(cp);
    if (prev !== null && i > start && (WIDE.test(prev) || WIDE.test(char) || (prev === '-' && STRONG.test(char)))) points.push(i);
    prev = char;
    i += char.length;
  }
  return points;
}

/** Split before glyph `index`, which starts a cluster; `leftUnits` is the advance sum of the glyphs before it. */
function splitFrag(frag: Frag, index: number, leftUnits: number): [Frag, Frag] {
  const at = frag.glyphs[index]!.clusterStart;
  return [
    { ...frag, end: at, glyphs: frag.glyphs.slice(0, index), units: leftUnits },
    { ...frag, start: at, glyphs: frag.glyphs.slice(index), units: frag.units - leftUnits },
  ];
}

/**
 * The longest cluster-aligned prefix of `frag` that fits `availableUm`, as a glyph index and its
 * advance sum. One pass over the glyphs; 0 when not even the first cluster fits.
 */
function fittingPrefix(frag: Frag, size: number, availableUm: number): { index: number; units: number } {
  let units = 0;
  let best = { index: 0, units: 0 };
  for (let k = 0; k < frag.glyphs.length; k++) {
    units += frag.glyphs[k]!.advance;
    const next = frag.glyphs[k + 1];
    if (next && next.clusterStart === frag.glyphs[k]!.clusterStart) continue;
    if (unitsToUm(units, size, frag.face.unitsPerEm) > availableUm) break;
    best = { index: k + 1, units };
  }
  return best;
}

/**
 * Unicode bidi rule L2 at word level: a word's level is odd when it is right-to-left, words in
 * the paragraph's own direction take the base level (0, or 2 inside a right-to-left paragraph),
 * and a space takes its neighbours' level when both sides share it. Runs are then reversed from
 * the highest level down, so consecutive Hebrew words inside English read right to left as a
 * group, and English words inside Hebrew keep their own order.
 */
export function visualOrder<T extends { dir: Direction; mode: string }>(groups: readonly T[], paragraphDir: Direction): T[] {
  const base = paragraphDir === 'rtl' ? 1 : 0;
  const wordLevel = (g: T) => (g.dir === 'rtl' ? 1 : base === 1 ? 2 : 0);
  const levels = groups.map((g, i) => {
    if (g.mode === 'word') return wordLevel(g);
    const before = groups.slice(0, i).reverse().find((x) => x.mode === 'word');
    const after = groups.slice(i + 1).find((x) => x.mode === 'word');
    return before && after && wordLevel(before) === wordLevel(after) ? wordLevel(before) : base;
  });
  const order = groups.map((_, i) => i);
  const max = Math.max(base, ...levels);
  for (let level = max; level >= 1; level--) {
    for (let i = 0; i < order.length; ) {
      if (levels[order[i]!]! < level) {
        i++;
        continue;
      }
      let j = i;
      while (j < order.length && levels[order[j]!]! >= level) j++;
      order.splice(i, j - i, ...order.slice(i, j).reverse());
      i = j;
    }
  }
  return order.map((i) => groups[i]!);
}

export function typeset(inlines: readonly Inline[], params: TypesetParams, shaper: Shaper): TypesetResult {
  const size = params.sizeMilliPt;
  const pieces = inlines.filter((i): i is TextPiece => i.kind === 'text');
  const paragraphDir = directionOf(pieces.map((p) => p.text.slice(p.start, p.end)).join('')) ?? 'ltr';

  /** One fragment per face run of the text, in logical order. */
  const shaped = (piece: TextPiece, start: number, end: number, dir: Direction): Frag[] =>
    shaper.segments(piece.text.slice(start, end), params.fontFor(piece.style)).map((segment) => {
      const from = start + segment.start;
      const to = start + segment.end;
      const local = shaper.shape(piece.text.slice(from, to), segment.face, dir, { nodeIndex: piece.source?.nodeIndex ?? null, start: from });
      const glyphs = local.map((g) => ({ ...g, clusterStart: g.clusterStart + from, clusterEnd: g.clusterEnd + from }));
      return { piece, start: from, end: to, face: segment.face, dir, glyphs, units: sumAdvances(glyphs) };
    });

  /** Whitespace as one space-glyph cluster per UTF-16 unit; advances are decided at placement. */
  const whitespace = (piece: TextPiece, start: number, end: number): Frag => {
    const face = params.fontFor(piece.style);
    const space = shaper.shape(' ', face, paragraphDir, { nodeIndex: null, start: 0 })[0]!;
    const glyphs: ShapedGlyph[] = [];
    for (let i = start; i < end; i++) {
      const char = piece.text[i]!;
      const advance = params.preformatted && char !== '\n' ? (char === '\t' ? space.advance * 4 : space.advance) : 0;
      glyphs.push({ glyphId: space.glyphId, advance, clusterStart: i, clusterEnd: i + 1 });
    }
    return { piece, start, end, face, dir: paragraphDir, glyphs, units: sumAdvances(glyphs) };
  };

  // 1. Items in logical order.
  const items: Item[] = [];
  let word: Frag[] | null = null;
  const endWord = () => {
    if (word && word.length > 0) {
      const dir = directionOf(word.map((f) => f.piece.text.slice(f.start, f.end)).join('')) ?? paragraphDir;
      items.push({ kind: 'word', frags: word.flatMap((f) => (f.dir === dir ? [f] : shaped(f.piece, f.start, f.end, dir))), dir });
    }
    word = null;
  };
  const addSpace = (frag: Frag) => {
    endWord();
    const last = items.at(-1);
    if (last?.kind === 'space' && !params.preformatted) last.frags.push(frag);
    else items.push({ kind: 'space', frags: [frag], collapsible: !params.preformatted });
  };

  for (const inline of inlines) {
    if (inline.kind === 'break') {
      endWord();
      items.push({ kind: 'break', frag: null });
      continue;
    }
    const { text, start, end } = inline;
    let i = start;
    while (i < end) {
      if (params.preformatted && text[i] === '\n') {
        endWord();
        items.push({ kind: 'break', frag: whitespace(inline, i, i + 1) });
        i++;
        continue;
      }
      if (WS.test(text[i]!)) {
        let j = i;
        while (j < end && WS.test(text[j]!) && !(params.preformatted && text[j] === '\n')) j++;
        addSpace(whitespace(inline, i, j));
        i = j;
        continue;
      }
      let j = i;
      while (j < end && !WS.test(text[j]!)) j++;
      let from = i;
      for (const point of [...breakPoints(text, i, j), j]) {
        word ??= [];
        word.push(...shaped(inline, from, point, paragraphDir));
        if (point !== j) endWord();
        from = point;
      }
      i = j;
    }
  }
  endWord();

  // 2. Greedy first-fit lines. A space group is drawn between words, or left at the line edge with no advance.
  type Group = { frags: Frag[]; dir: Direction; mode: 'word' | 'space' | 'edge'; collapsible: boolean };
  const spaceAdvance = (frag: Frag) => shaper.shape(' ', frag.face, paragraphDir, { nodeIndex: null, start: 0 })[0]!.advance;
  const widthOf = (group: Group) => {
    if (group.mode === 'edge') return 0;
    if (group.mode === 'space' && group.collapsible) return unitsToUm(spaceAdvance(group.frags[0]!), size, group.frags[0]!.face.unitsPerEm);
    return group.frags.reduce((s, f) => s + fragWidth(f, size), 0);
  };
  const lines: Group[][] = [];
  const overwide: { nodeIndex: number | null; offset: number }[] = [];
  let current: Group[] = [];
  let currentWidth = 0;
  let pending: Group | null = null;
  const hasWord = () => current.some((g) => g.mode === 'word');
  const push = (group: Group) => {
    current.push(group);
    currentWidth += widthOf(group);
  };
  const endLine = () => {
    shaper.check();
    if (pending) current.push({ ...pending, mode: 'edge' });
    pending = null;
    lines.push(current);
    current = [];
    currentWidth = 0;
  };
  const wordWidth = (frags: Frag[]) => frags.reduce((s, f) => s + fragWidth(f, size), 0);
  /** Preformatted indentation draws at most the room left on the line; the rest has no advance. */
  const capIndent = (group: Group, roomUm: number): Group => {
    let units = 0;
    const frags = group.frags.map((f) =>
      withGlyphs(f, f.glyphs.map((glyph) => {
        if (unitsToUm(units + glyph.advance, size, f.face.unitsPerEm) > roomUm) return { ...glyph, advance: 0 };
        units += glyph.advance;
        return glyph;
      })),
    );
    return { ...group, frags };
  };

  for (const item of items) {
    if (item.kind === 'break') {
      if (item.frag) {
        if (pending) current.push({ ...pending, mode: 'edge' });
        pending = null;
        current.push({ frags: [item.frag], dir: paragraphDir, mode: 'edge', collapsible: false });
      }
      endLine();
      continue;
    }
    if (item.kind === 'space') {
      const group: Group = { frags: [...item.frags], dir: paragraphDir, mode: 'space', collapsible: item.collapsible };
      if (!hasWord()) {
        // Leading whitespace: collapsible runs draw nothing, preformatted indentation keeps its width.
        if (item.collapsible) current.push({ ...group, mode: 'edge' });
        else push(capIndent(group, params.widthUm - currentWidth));
      } else if (pending && item.collapsible) {
        pending.frags.push(...item.frags);
      } else if (pending) {
        push(pending);
        pending = group;
      } else {
        pending = group;
      }
      continue;
    }
    let frags = item.frags;
    const spacing = pending ? widthOf(pending) : 0;
    if (hasWord() && currentWidth + spacing + wordWidth(frags) > params.widthUm) endLine();
    while (frags.length > 0) {
      const lead = pending ? widthOf(pending) : 0;
      const available = params.widthUm - currentWidth - lead;
      const width = wordWidth(frags);
      if (width <= available) {
        if (pending) push(pending);
        pending = null;
        push({ frags, dir: item.dir, mode: 'word', collapsible: false });
        break;
      }
      // Emergency break at the last cluster boundary that fits.
      const head: Frag[] = [];
      let used = 0;
      let rest = frags;
      while (rest.length > 0) {
        const frag = rest[0]!;
        const width = fragWidth(frag, size);
        if (used + width <= available) {
          head.push(frag);
          used += width;
          rest = rest.slice(1);
          continue;
        }
        const prefix = fittingPrefix(frag, size, available - used);
        if (prefix.index > 0) {
          const [left, right] = splitFrag(frag, prefix.index, prefix.units);
          head.push(left);
          rest = [right, ...rest.slice(1)];
        }
        break;
      }
      if (head.length === 0) {
        if (hasWord() || currentWidth > 0) {
          endLine();
          continue;
        }
        // A single cluster wider than the line: place it and report the overflow.
        const frag = rest[0]!;
        overwide.push({ nodeIndex: frag.piece.source?.nodeIndex ?? null, offset: frag.start });
        let index = 1;
        while (index < frag.glyphs.length && frag.glyphs[index]!.clusterStart === frag.glyphs[0]!.clusterStart) index++;
        if (index >= frag.glyphs.length) {
          head.push(frag);
          rest = rest.slice(1);
        } else {
          const [left, right] = splitFrag(frag, index, sumAdvances(frag.glyphs.slice(0, index)));
          head.push(left);
          rest = [right, ...rest.slice(1)];
        }
      }
      if (pending) push(pending);
      pending = null;
      push({ frags: head, dir: item.dir, mode: 'word', collapsible: false });
      endLine();
      frags = rest;
    }
  }
  if (current.length > 0 || pending) endLine();

  // 3. Placement.
  const pitch = linePitchUm(size, params.lineHeightMillionths);
  const invisible = !params.preformatted && !items.some((i) => i.kind !== 'space');
  const base = params.fontFor({ bold: false, italic: false, code: params.preformatted });
  const asc = unitsToUm(base.ascent, size, base.unitsPerEm);
  const desc = unitsToUm(base.descent, size, base.unitsPerEm);
  const result: Line[] = [];
  for (const groups of lines) {
    const placed = groups.map((g) => {
      const frags = g.frags.map((f, index) => {
        if (g.mode === 'edge') return withGlyphs(f, f.glyphs.map((glyph) => ({ ...glyph, advance: 0 })));
        if (g.mode === 'space' && g.collapsible) return withGlyphs(f, f.glyphs.map((glyph, k) => ({ ...glyph, advance: index === 0 && k === 0 ? spaceAdvance(f) : 0 })));
        return f;
      });
      return { ...g, frags };
    });
    const width = placed.reduce((s, g) => s + wordWidth(g.frags), 0);
    const visual = visualOrder(placed, paragraphDir);
    let x =
      params.align === 'center'
        ? Math.max(0, Math.floor((params.widthUm - width) / 2))
        : paragraphDir === 'rtl'
          ? Math.max(0, params.widthUm - width)
          : 0;
    // x positions in visual order; runs are emitted in logical order so reading order follows the source.
    const left = new Map<Frag, number>();
    for (const group of visual) {
      for (const frag of group.dir === 'rtl' ? [...group.frags].reverse() : group.frags) {
        left.set(frag, x);
        x += fragWidth(frag, size);
      }
    }
    // Contiguous frags of one piece in one face become one run.
    const drafts: { frag: Frag; end: number; glyphs: Glyph[] }[] = [];
    for (const group of placed) {
      for (const frag of group.frags) {
        const fx = left.get(frag)!;
        const w = fragWidth(frag, size);
        const glyphs: Glyph[] = [];
        let units = 0;
        for (const g of frag.glyphs) {
          const before = unitsToUm(units, size, frag.face.unitsPerEm);
          const after = unitsToUm(units + g.advance, size, frag.face.unitsPerEm);
          const dx = g.xOffset ? unitsToUm(g.xOffset, size, frag.face.unitsPerEm) : 0;
          const dy = g.yOffset ? unitsToUm(g.yOffset, size, frag.face.unitsPerEm) : 0;
          glyphs.push({
            glyphId: g.glyphId,
            xUm: (frag.dir === 'rtl' ? fx + w - after : fx + before) + dx,
            // Relative to the baseline until the run is placed on a page.
            yUm: -dy,
            advanceUm: after - before,
            clusterStartUtf16: g.clusterStart,
            clusterEndUtf16: g.clusterEnd,
          });
          units += g.advance;
        }
        if (glyphs.length === 0) continue;
        const last = drafts.at(-1);
        if (last && last.frag.piece === frag.piece && last.frag.face === frag.face && last.frag.dir === frag.dir && last.end === frag.start) {
          last.end = frag.end;
          last.glyphs.push(...glyphs);
        } else {
          drafts.push({ frag, end: frag.end, glyphs });
        }
      }
    }
    const runs: GlyphRun[] = drafts.map(({ frag, end, glyphs }) => {
      const source = frag.piece.source;
      return {
        kind: 'glyphRun',
        purpose: source ? 'content' : params.furniturePurpose,
        sourceRange: source ? { nodeIndex: source.nodeIndex, startUtf16: frag.start, endUtf16: end } : null,
        text: frag.piece.text.slice(frag.start, end),
        fontDigest: frag.face.digest,
        faceIndex: frag.face.faceIndex,
        fontSizeMilliPt: size,
        direction: frag.dir,
        color: params.color,
        glyphs,
      };
    });
    result.push({
      heightUm: invisible ? 0 : pitch,
      baselineUm: invisible ? 0 : Math.max(0, Math.floor((pitch - asc - desc) / 2)) + asc,
      widthUm: width,
      runs,
      invisible,
    });
  }
  return { lines: result, overwide };
}
