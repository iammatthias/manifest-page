/**
 * Source coverage proof (MP-PRT-007). It walks the inert tree on its own, sharing no code with
 * layout, and checks a plan against it: every content text unit and image occurrence is drawn
 * exactly once or listed as overflow, every horizontal rule is drawn or listed, every run's text is the exact source slice, glyph
 * clusters tile their run, content appears in source order, and the plan's declared coverage
 * matches what its commands actually draw.
 */
import type { InertNode } from '@manifest/content/reader';
import type { PrintPlan, SourceRange } from './types';

export type CoverageProblem =
  | { kind: 'missing' | 'duplicate' | 'out-of-bounds'; nodeIndex: number; startUtf16: number; endUtf16: number }
  | { kind: 'not-content' | 'text-mismatch' | 'cluster-gap'; nodeIndex: number; startUtf16: number }
  | { kind: 'reading-order'; pageNumber: number }
  | { kind: 'image-missing' | 'image-duplicate' | 'image-unknown' | 'image-asset-mismatch'; occurrenceId: number }
  | { kind: 'rule-count'; expected: number; drawn: number }
  | { kind: 'declared-mismatch'; field: string };

export type CoverageReport = {
  complete: boolean;
  problems: CoverageProblem[];
  sourceUnits: number;
  placedUnits: number;
  overflowUnits: number;
};

export type OverflowCoverage = { ranges: readonly SourceRange[]; imageOccurrenceIds: readonly number[]; ruleNodeIndexes?: readonly number[] };

type SourceWalk = {
  texts: Map<number, string>;
  images: { nodeIndex: number; assetHash: string }[];
  /** Horizontal rules (`hr`). */
  rules: number;
};

const BLOCKS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'blockquote', 'ol', 'ul', 'pre', 'hr'];

/** Content text nodes by pre-order index, with inter-element whitespace left out. */
function walkSource(nodes: readonly InertNode[]): SourceWalk {
  const texts = new Map<number, string>();
  const images: SourceWalk['images'] = [];
  let rules = 0;
  let counter = 0;
  const ids = new Map<InertNode, number>();
  const assign = (list: readonly InertNode[]) => {
    for (const n of list) {
      ids.set(n, counter++);
      if (n.type === 'element') assign(n.children);
    }
  };
  assign(nodes);

  const onlyWhitespace = (list: readonly InertNode[]): boolean =>
    list.every((n) => (n.type === 'text' ? /^[\t\n\f\r ]*$/.test(n.value) : n.tag !== 'img' && n.tag !== 'br' && onlyWhitespace(n.children)));

  const collect = (list: readonly InertNode[], include: boolean) => {
    for (const n of list) {
      if (n.type === 'text') {
        if (include && n.value.length > 0) texts.set(ids.get(n)!, n.value);
      } else {
        if (n.tag === 'img') images.push({ nodeIndex: ids.get(n)!, assetHash: n.attrs['data-asset'] });
        visit(n, include);
      }
    }
  };
  const visit = (el: Extract<InertNode, { type: 'element' }>, include: boolean) => {
    if (el.tag === 'hr') rules++;
    if (el.tag === 'ol' || el.tag === 'ul') {
      for (const child of el.children) if (child.type === 'element') visit(child, include);
      return;
    }
    if (el.tag === 'blockquote' || el.tag === 'li') {
      container(el.children);
      return;
    }
    collect(el.children, include);
  };
  /** A flow container: runs of inline siblings that hold only whitespace are presentational. */
  const container = (list: readonly InertNode[]) => {
    let run: InertNode[] = [];
    const end = () => {
      collect(run, !onlyWhitespace(run));
      run = [];
    };
    for (const n of list) {
      if (n.type === 'element' && BLOCKS.includes(n.tag)) {
        end();
        visit(n, true);
      } else {
        run.push(n);
      }
    }
    end();
  };
  container(nodes);
  return { texts, images, rules };
}

export function checkCoverage(nodes: readonly InertNode[], plan: PrintPlan, overflow: OverflowCoverage | null = null): CoverageReport {
  const { texts, images, rules } = walkSource(nodes);
  const problems: CoverageProblem[] = [];
  const spans = new Map<number, { start: number; end: number; placed: boolean }[]>();
  const add = (r: SourceRange, placed: boolean) => {
    const text = texts.get(r.nodeIndex);
    if (text === undefined) {
      problems.push({ kind: 'not-content', nodeIndex: r.nodeIndex, startUtf16: r.startUtf16 });
      return false;
    }
    if (r.startUtf16 >= r.endUtf16 || r.endUtf16 > text.length) {
      problems.push({ kind: 'out-of-bounds', nodeIndex: r.nodeIndex, startUtf16: r.startUtf16, endUtf16: r.endUtf16 });
      return false;
    }
    const list = spans.get(r.nodeIndex) ?? [];
    list.push({ start: r.startUtf16, end: r.endUtf16, placed });
    spans.set(r.nodeIndex, list);
    return true;
  };

  const drawnImages: number[] = [];
  // Content rules: horizontal ones draw an hr, vertical ones mark a quotation.
  let drawnRules = 0;
  const drawnRanges: SourceRange[] = [];
  let lastKey: [number, number] = [-1, -1];
  for (const page of plan.pages) {
    for (const c of page.commands) {
      let key: [number, number] | null = null;
      if (c.kind === 'glyphRun' && c.purpose === 'content' && c.sourceRange) {
        const r = c.sourceRange;
        drawnRanges.push(r);
        if (add(r, true)) {
          const text = texts.get(r.nodeIndex)!;
          if (c.text !== text.slice(r.startUtf16, r.endUtf16)) problems.push({ kind: 'text-mismatch', nodeIndex: r.nodeIndex, startUtf16: r.startUtf16 });
          let at = r.startUtf16;
          for (const g of c.glyphs) {
            if (g.clusterStartUtf16 === at && g.clusterEndUtf16 > at) at = g.clusterEndUtf16;
            else if (!(g.clusterEndUtf16 === at && g.clusterStartUtf16 < at)) {
              at = -1;
              break;
            }
          }
          if (at !== r.endUtf16) problems.push({ kind: 'cluster-gap', nodeIndex: r.nodeIndex, startUtf16: r.startUtf16 });
        }
        key = [r.nodeIndex, r.startUtf16];
      } else if (c.kind === 'rule' && c.purpose === 'content' && c.from.yUm === c.to.yUm) {
        drawnRules++;
      } else if (c.kind === 'raster') {
        drawnImages.push(c.occurrenceId);
        const source = images[c.occurrenceId];
        if (!source) problems.push({ kind: 'image-unknown', occurrenceId: c.occurrenceId });
        else {
          if (source.assetHash !== c.assetHash) problems.push({ kind: 'image-asset-mismatch', occurrenceId: c.occurrenceId });
          key = [source.nodeIndex, 0];
        }
      }
      if (key) {
        if (key[0] < lastKey[0] || (key[0] === lastKey[0] && key[1] <= lastKey[1])) problems.push({ kind: 'reading-order', pageNumber: page.pageNumber });
        lastKey = key;
      }
    }
  }
  for (const r of overflow?.ranges ?? []) add(r, false);

  let placedUnits = 0;
  let overflowUnits = 0;
  let sourceUnits = 0;
  for (const [nodeIndex, text] of texts) {
    sourceUnits += text.length;
    const list = (spans.get(nodeIndex) ?? []).sort((a, b) => a.start - b.start);
    let at = 0;
    for (const s of list) {
      if (s.start > at) problems.push({ kind: 'missing', nodeIndex, startUtf16: at, endUtf16: s.start });
      if (s.start < at) problems.push({ kind: 'duplicate', nodeIndex, startUtf16: s.start, endUtf16: Math.min(at, s.end) });
      if (s.placed) placedUnits += s.end - s.start;
      else overflowUnits += s.end - s.start;
      at = Math.max(at, s.end);
    }
    if (at < text.length) problems.push({ kind: 'missing', nodeIndex, startUtf16: at, endUtf16: text.length });
  }

  const allImages = [...drawnImages, ...(overflow?.imageOccurrenceIds ?? [])];
  for (let id = 0; id < images.length; id++) {
    const count = allImages.filter((x) => x === id).length;
    if (count === 0) problems.push({ kind: 'image-missing', occurrenceId: id });
    if (count > 1) problems.push({ kind: 'image-duplicate', occurrenceId: id });
  }

  const expectedRules = rules - (overflow?.ruleNodeIndexes?.length ?? 0);
  if (drawnRules !== expectedRules) problems.push({ kind: 'rule-count', expected: expectedRules, drawn: drawnRules });

  // The plan's own declaration must describe exactly what it draws.
  const declared = plan.coverage;
  const sortedRanges = [...drawnRanges].sort((a, b) => a.nodeIndex - b.nodeIndex || a.startUtf16 - b.startUtf16);
  const merged: SourceRange[] = [];
  for (const r of sortedRanges) {
    const last = merged.at(-1);
    if (last && last.nodeIndex === r.nodeIndex && last.endUtf16 === r.startUtf16) last.endUtf16 = r.endUtf16;
    else merged.push({ ...r });
  }
  const expect = (field: string, ok: boolean) => ok || problems.push({ kind: 'declared-mismatch', field });
  expect('textNodes', declared.textNodes === texts.size);
  expect('sourceUtf16Units', declared.sourceUtf16Units === sourceUnits);
  expect('coveredUtf16Units', declared.coveredUtf16Units === placedUnits);
  expect('imageOccurrences', declared.imageOccurrences === images.length);
  expect('coveredImageOccurrences', declared.coveredImageOccurrences === new Set(drawnImages).size);
  expect('imageOccurrenceIds', JSON.stringify(declared.imageOccurrenceIds) === JSON.stringify([...new Set(drawnImages)].sort((a, b) => a - b)));
  expect('sourceRanges', JSON.stringify(declared.sourceRanges) === JSON.stringify(merged));

  return { complete: problems.length === 0, problems, sourceUnits, placedUnits, overflowUnits };
}
