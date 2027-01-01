import { describe, expect, test } from 'bun:test';
import { canonicalBytes } from '../src/digest';
import { composeEdition } from '../src/compose';
import { unitsToUm } from '../src/measure';
import { createFixtureMeasurer } from '../src/testing/fixture-measurer';
import type { Format, Paper, StyleId } from '../src/types';
import { asset, assetHash, edition, prose, recipeFor } from './fixtures';
import { baselines, composeChecked, contentRuns } from './helpers';
import { schemaErrors } from './schema';

const PAPERS: Paper[] = ['A4', 'A3'];
const FORMATS: Format[] = ['mini8', 'booklet', 'reading'];
const STYLES: StyleId[] = ['literary', 'dispatch', 'gallery'];

const img = asset(600, 400, 1);
const MIXED = `<h1>A small zine</h1>
<p>${prose(60, 3)} <strong>bold ${prose(3, 4)}</strong> and <em>italic</em> with <code>inline code</code> and <a href="https://example.com">a link</a>.</p>
<h2>List</h2>
<ol start="3"><li>${prose(8, 5)}</li><li>${prose(9, 6)}<ul><li>nested</li></ul></li></ol>
<blockquote><p>${prose(25, 7)}</p></blockquote>
<pre><code>function fold(sheet) {
  return sheet.slit &amp;&amp; sheet.fold;
}
</code></pre>
<hr>
<p>Before <img data-asset="${await assetHash(img)}" alt="a figure"> after.<br>Second line.</p>
<p>${prose(40, 8)}</p>`;

const MIXED_SOURCE = await edition(MIXED, [img]);

describe('every style, paper and format composes a valid, complete plan', () => {
  const source = MIXED_SOURCE;
  for (const style of STYLES) {
    for (const paper of PAPERS) {
      for (const format of FORMATS) {
        test(`${style} ${paper} ${format}`, async () => {
          const c = await composeChecked(source, recipeFor(source, paper, format, style));
          expect(c.state).toBe('ready');
          expect(c.plan.coverage.coveredUtf16Units).toBe(c.plan.coverage.sourceUtf16Units);
          expect(c.plan.coverage.imageOccurrenceIds).toEqual([0]);
          if (format === 'mini8') expect(c.plan.pages).toHaveLength(8);
          if (format === 'booklet') expect(c.plan.pages.length % 4).toBe(0);
          const floor = format === 'mini8' ? 9000 : 10000;
          for (const run of contentRuns(c.plan)) expect(run.fontSizeMilliPt).toBeGreaterThanOrEqual(floor);
          expect(c.metrics.minimumBodyMilliPt).toBeGreaterThanOrEqual(floor);
        });
      }
    }
  }
});

describe('determinism', () => {
  test('the same recipe, source and measurer give byte-identical plans and digests', async () => {
    const source = await edition(MIXED, [img]);
    const recipe = recipeFor(source, 'A4', 'booklet', 'dispatch');
    const a = await composeEdition(source, recipe, { measurer: createFixtureMeasurer() });
    const b = await composeEdition(source, structuredClone(recipe), { measurer: createFixtureMeasurer() });
    expect(schemaErrors('print', 'PrintPlan', a.plan)).toBeNull();
    expect(Buffer.from(canonicalBytes(a.plan)).equals(Buffer.from(canonicalBytes(b.plan)))).toBe(true);
    expect(a.layoutDigest).toBe(b.layoutDigest);
    expect(a.recipeDigest).toBe(b.recipeDigest);
    expect(a.diagnostics).toEqual(b.diagnostics);
  });
  test('a paper or crop change yields a new layout digest', async () => {
    const source = await edition(MIXED, [img]);
    const base = await composeEdition(source, recipeFor(source, 'A4', 'reading'), { measurer: createFixtureMeasurer() });
    const a3 = await composeEdition(source, recipeFor(source, 'A3', 'reading'), { measurer: createFixtureMeasurer() });
    const crop = await composeEdition(source, recipeFor(source, 'A4', 'reading', 'literary', {
      imagePlacements: [{ occurrenceId: 0, assetHash: await assetHash(img), fit: 'cover', focalXMillionths: 0, focalYMillionths: 0, zoomMillionths: 2_000_000 }],
    }), { measurer: createFixtureMeasurer() });
    expect(new Set([base.layoutDigest, a3.layoutDigest, crop.layoutDigest]).size).toBe(3);
    for (const c of [base, a3, crop]) expect(schemaErrors('print', 'PrintPlan', c.plan)).toBeNull();
  });
});

describe('structure', () => {
  test('mini covers: page 1 holds the titles, page 8 the colophon, body pages 2 to 7', async () => {
    const source = await edition(`<p>${prose(30)}</p>`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8'));
    const runs = (n: number) => c.plan.pages[n - 1]!.commands.filter((x) => x.kind === 'glyphRun');
    expect(runs(1).map((r) => (r as { text: string }).text).join(' ').replace(/\s+/g, ' ')).toContain('Fixture Journal');
    expect(runs(1).every((r) => r.kind === 'glyphRun' && r.purpose !== 'content')).toBe(true);
    expect(runs(8).some((r) => r.kind === 'glyphRun' && r.purpose === 'colophon')).toBe(true);
    expect(contentRuns(c.plan).every((r) => r.page >= 2 && r.page <= 7)).toBe(true);
    expect(c.plan.pages.filter((p) => p.blank).map((p) => p.pageNumber)).toEqual([3, 4, 5, 6, 7]);
  });
  test('an issue without a publication prints its own title once, with no publication name or number', async () => {
    const source = { ...(await edition(`<p>${prose(30)}</p>`)), alone: true };
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8'));
    const text = (n: number) => c.plan.pages[n - 1]!.commands.flatMap((x) => (x.kind === 'glyphRun' ? [x.text] : [])).join(' ').replace(/\s+/g, ' ');
    expect(text(1).match(/Fixture Edition/g)).toHaveLength(1);
    expect(text(8)).toContain('Fixture Edition');
    expect(`${text(1)} ${text(8)}`).not.toMatch(/Fixture Journal|No\. \d/);
  });
  test('booklet padding sits before the back cover and is marked blank', async () => {
    const source = await edition(`<p>${prose(250)}</p>`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'booklet'));
    const pages = c.plan.pages;
    const last = pages.length;
    const bodyPages = [...new Set(contentRuns(c.plan).map((r) => r.page))];
    expect(bodyPages[0]).toBe(2);
    expect(pages[last - 1]!.commands.some((x) => x.kind === 'glyphRun' && x.purpose === 'colophon')).toBe(true);
    const padding = pages.slice(Math.max(...bodyPages), last - 1);
    expect(padding.every((p) => p.blank && p.commands.length === 0)).toBe(true);
    expect(c.metrics.blankPages).toBe(padding.length);
    expect(bodyPages.length + 2 + padding.length).toBe(last);
  });
  test('ordered list numbering starts at the source start value and markers are furniture', async () => {
    const source = await edition('<ol start="7"><li>alpha</li><li>beta</li><li>gamma</li></ol>');
    const c = await composeChecked(source, recipeFor(source, 'A3', 'reading'));
    const markers = c.plan.pages[0]!.commands.flatMap((x) => (x.kind === 'glyphRun' && x.purpose === 'folio' && /^\d+\.$/.test(x.text) ? [x.text] : []));
    expect(markers).toEqual(['7.', '8.', '9.']);
  });
  test('a quote gets an indent and a rule; a hard break starts a new line; hr draws a rule', async () => {
    const source = await edition('<p>one<br>two</p><blockquote><p>quoted</p></blockquote><hr><p>end</p>');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'reading'));
    const runs = contentRuns(c.plan);
    const [one, two, quoted, end] = runs;
    expect(two!.glyphs[0]!.yUm).toBeGreaterThan(one!.glyphs[0]!.yUm);
    expect(quoted!.glyphs[0]!.xUm).toBeGreaterThan(end!.glyphs[0]!.xUm);
    expect(c.plan.pages[0]!.commands.filter((x) => x.kind === 'rule' && x.purpose === 'content')).toHaveLength(2);
  });
  test('code keeps its line breaks and indentation', async () => {
    const source = await edition('<pre><code>a\n    b\n</code></pre><p>x</p>');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'reading'));
    const node = contentRuns(c.plan)[0]!.sourceRange!.nodeIndex;
    const glyphs = contentRuns(c.plan).filter((r) => r.sourceRange!.nodeIndex === node).flatMap((r) => r.glyphs);
    const a = glyphs.find((g) => g.clusterStartUtf16 === 0)!;
    const b = glyphs.find((g) => g.clusterStartUtf16 === 6)!;
    expect(b.yUm).toBeGreaterThan(a.yUm);
    // Four mono spaces of 600 design units each, scaled once.
    expect(b.xUm - a.xUm).toBe(unitsToUm(2400, contentRuns(c.plan)[0]!.fontSizeMilliPt, 1000));
  });
  test('long tokens wrap at cluster boundaries inside the column', async () => {
    const source = await edition(`<p>${'x'.repeat(400)}</p><pre><code>${'y'.repeat(300)}</code></pre>`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8'));
    expect(c.state).toBe('ready');
    expect(baselines(c.plan, 2).length).toBeGreaterThan(5);
  });
  test('right-to-left paragraphs align to the right edge and keep logical run order', async () => {
    const source = await edition('<p>שלום עולם וגם עוד מילים</p>');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'reading'));
    const run = contentRuns(c.plan)[0]!;
    expect(run.direction).toBe('rtl');
    const page = c.plan.pages[0]!;
    const right = Math.max(...run.glyphs.map((g) => g.xUm + g.advanceUm));
    expect(right).toBe(page.contentBox.xUm + page.contentBox.widthUm);
    // The first logical cluster is drawn rightmost.
    expect(run.glyphs[0]!.xUm).toBe(Math.max(...run.glyphs.filter((g) => g.advanceUm > 0).map((g) => g.xUm)));
  });
  test('CJK text breaks between ideographs', async () => {
    const source = await edition(`<p>${'漢字仮名交じり文'.repeat(40)}</p>`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8'));
    expect(baselines(c.plan, 2).length).toBeGreaterThan(3);
  });
  test('combining marks stay in one cluster', async () => {
    const source = await edition('<p>café naïve</p>');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'reading'));
    const run = contentRuns(c.plan)[0]!;
    expect(run.glyphs.some((g) => g.clusterEndUtf16 - g.clusterStartUtf16 === 2)).toBe(true);
  });
  test('gallery puts a leading image on the cover, once', async () => {
    const source = await edition(`<p><img data-asset="${await assetHash(img)}"></p><p>${prose(40)}</p>`, [img]);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'booklet', 'gallery'));
    const rasters = c.plan.pages.flatMap((p) => p.commands.filter((x) => x.kind === 'raster').map(() => p.pageNumber));
    expect(rasters).toEqual([1]);
  });
  test('whitespace between blocks is presentational; whitespace inside a paragraph is covered', async () => {
    const source = await edition('<p>  a   b  </p>\n\n<ul>\n<li>c</li>\n</ul>\n');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'reading'));
    expect(c.plan.coverage.sourceUtf16Units).toBe('  a   b  '.length + 1);
  });
});

describe('typographic rules', () => {
  test('headings keep with two following lines', async () => {
    // Fill most of mini page 2, then a heading and a long paragraph.
    let moved = 0;
    for (let lead = 60; lead < 200; lead += 2) {
      const source = await edition(`<p>${prose(lead, 2)}</p><h2>Heading here</h2><p>${prose(120, 9)}</p>`);
      const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: 9000 }));
      if (c.state !== 'ready') continue;
      const headingRun = c.plan.pages.flatMap((p) => p.commands.map((x) => ({ x, page: p.pageNumber }))).find(({ x }) => x.kind === 'glyphRun' && x.text.startsWith('Heading'))!;
      const after = contentRuns(c.plan).filter((r) => r.sourceRange!.nodeIndex > (headingRun.x as { sourceRange: { nodeIndex: number } }).sourceRange.nodeIndex);
      const sameLines = new Set(after.filter((r) => r.page === headingRun.page).map((r) => r.glyphs[0]!.yUm));
      expect(sameLines.size, `lead ${lead}`).toBeGreaterThanOrEqual(2);
      const firstOnPage = contentRuns(c.plan).find((r) => r.page === headingRun.page)!;
      if (firstOnPage.text.startsWith('Heading') && headingRun.page > 2) moved++;
    }
    // At least one lead length forced the heading over to the next page.
    expect(moved).toBeGreaterThan(0);
  });
  test('no widow or orphan lines for long paragraphs', async () => {
    let splits = 0;
    for (let words = 150; words < 400; words += 37) {
      const source = await edition(`<p>${prose(words, words)}</p><p>${prose(words, words + 1)}</p>`);
      const c = await composeChecked(source, recipeFor(source, 'A4', 'booklet'));
      for (const node of new Set(contentRuns(c.plan).map((r) => r.sourceRange!.nodeIndex))) {
        const runs = contentRuns(c.plan).filter((r) => r.sourceRange!.nodeIndex === node);
        const perPage = new Map<number, Set<number>>();
        for (const r of runs) {
          const set = perPage.get(r.page) ?? new Set();
          for (const g of r.glyphs) set.add(g.yUm);
          perPage.set(r.page, set);
        }
        if (perPage.size > 1) splits++;
        if (perPage.size > 1) for (const lines of perPage.values()) expect(lines.size, `words ${words}`).toBeGreaterThanOrEqual(2);
      }
    }
    expect(splits).toBeGreaterThan(0);
  });
  test('mini text shrinks in 0.25 pt steps but never below 9 pt', async () => {
    const source = await edition(`<p>${prose(900, 4)}</p>`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: 10_000 }));
    expect(c.state).toBe('ready');
    expect(c.metrics.minimumBodyMilliPt).toBeLessThan(10_000);
    expect(c.metrics.minimumBodyMilliPt % 250).toBe(0);
    expect(c.metrics.minimumBodyMilliPt).toBeGreaterThanOrEqual(9_000);
    expect(c.diagnostics.map((d) => d.code)).toContain('FIT_SIZE_REDUCED');
  });
  test('from 24 pt the search still reaches the largest size that fits', async () => {
    const source = await edition(`<p>${prose(900, 4)}</p>`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: 24_000 }));
    expect(c.state).toBe('ready');
    expect(c.metrics.layoutCandidates).toBeLessThanOrEqual(10);
    const size = c.metrics.minimumBodyMilliPt;
    // One step larger does not fit at its own size.
    const larger = await composeChecked(source, recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: size + 250 }));
    expect(larger.metrics.minimumBodyMilliPt).toBeLessThanOrEqual(size);
    // The chosen size fits when asked for directly.
    const exact = await composeChecked(source, recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: size }));
    expect(exact.metrics.minimumBodyMilliPt).toBe(size);
  });
  test('text that fits nowhere is blocked after trying the preferred size and the floor', async () => {
    const source = await edition(`<p>${prose(4000, 4)}</p>`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8', 'literary', { bodyMilliPt: 24_000 }));
    expect(c.state).toBe('blocked');
    expect(c.metrics.layoutCandidates).toBe(2);
    expect(c.metrics.minimumBodyMilliPt).toBe(9_000);
  });
});

describe('pathological input', () => {
  test('preformatted indentation wider than the column stays inside it', async () => {
    const lines = [' '.repeat(60) + 'sixty', ' '.repeat(300) + 'three hundred', '\t'.repeat(40) + 'tabs'];
    const source = await edition(`<pre><code>${lines.join('\n')}\n</code></pre>`);
    for (const paper of ['A4', 'A3'] as const) {
      const c = await composeChecked(source, recipeFor(source, paper, 'mini8'));
      expect(c.state).toBe('ready');
    }
  });
  test('a 200,000-character token composes well inside the deadline', async () => {
    for (const html of [`<p>${'x'.repeat(200_000)}</p>`, `<pre><code>${'y'.repeat(200_000)}</code></pre>`]) {
      const source = await edition(html);
      const started = Date.now();
      const c = await composeChecked(source, recipeFor(source, 'A3', 'reading'));
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(c.plan.coverage.coveredUtf16Units).toBe(200_000);
    }
  });
  test('shaper mark offsets reach the plan', async () => {
    const source = await edition('<p>café</p>');
    const c = await composeChecked(source, recipeFor(source, 'A4', 'reading'));
    const glyphs = contentRuns(c.plan)[0]!.glyphs;
    const mark = glyphs.find((g) => g.clusterStartUtf16 === 3 && g.advanceUm === 0 && g.yUm !== glyphs[0]!.yUm)!;
    expect(mark.yUm).toBeLessThan(glyphs[0]!.yUm);
    const base = glyphs.find((g) => g.clusterStartUtf16 === 3 && g.advanceUm > 0)!;
    expect(mark.xUm).toBeGreaterThan(base.xUm);
    expect(mark.xUm).toBeLessThan(base.xUm + base.advanceUm);
  });
});
