import { describe, expect, test } from 'bun:test';
import { composeEdition } from '../src/compose';
import { checkCoverage } from '../src/coverage';
import { createFixtureMeasurer } from '../src/testing/fixture-measurer';
import type { Format, GlyphRun, Paper, PrintPlan, StyleId } from '../src/types';
import { asset, assetHash, edition, prose, recipeFor } from './fixtures';
import { composeChecked, nodesOf } from './helpers';
import { schemaErrors } from './schema';

let seed = 11;
const rand = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
};

const SPICE = ['  ', '\n', '  ', 'é', 'é', '漢字', 'שלום', '😀', 'x-y', '&amp;', '—', '\t'];
function text(): string {
  let out = prose(1 + rand(25), rand(1000));
  if (rand(3) === 0) out += SPICE[rand(SPICE.length)]!;
  if (rand(4) === 0) out = ' ' + out;
  return out;
}
function inline(depth: number, inLink = false): string {
  const parts: string[] = [];
  for (let i = 0, n = 1 + rand(4); i < n; i++) {
    const k = depth > 2 ? 0 : rand(8);
    if (k === 1) parts.push(`<strong>${inline(depth + 1, inLink)}</strong>`);
    else if (k === 2) parts.push(`<em>${inline(depth + 1, inLink)}</em>`);
    else if (k === 3) parts.push(`<code>${prose(1 + rand(3))}</code>`);
    else if (k === 4 && !inLink) parts.push(`<a href="https://example.com/${rand(99)}">${inline(depth + 1, true)}</a>`);
    else if (k === 5) parts.push('<br>');
    else parts.push(text());
  }
  return parts.join(rand(2) ? ' ' : '');
}
function block(depth: number, images: string[]): string {
  switch (depth > 2 ? rand(3) : rand(10)) {
    case 0:
    case 1:
      return `<p>${inline(0)}</p>`;
    case 2: {
      const level = 1 + rand(6);
      return `<h${level}>${inline(1)}</h${level}>`;
    }
    case 3:
      return `<ul>${Array.from({ length: 1 + rand(4) }, () => `<li>${rand(3) ? inline(1) : block(depth + 1, images)}</li>`).join('\n')}</ul>`;
    case 4:
      return `<ol start="${1 + rand(20)}">${Array.from({ length: 1 + rand(4) }, () => `<li>${inline(1)}</li>`).join('')}</ol>`;
    case 5:
      return `<blockquote>${block(depth + 1, images)}\n${block(depth + 1, images)}</blockquote>`;
    case 6:
      return `<pre><code>${prose(3 + rand(20)).replace(/ /g, () => (rand(5) ? ' ' : '\n  '))}</code></pre>`;
    case 7:
      return '<hr>';
    case 8:
      return images.length ? `<p>${text()}<img data-asset="${images[rand(images.length)]}" alt="x">${text()}</p>` : '<p>no image</p>';
    default:
      return `<p>${inline(0)}</p>`;
  }
}

async function randomEdition() {
  const assets = [asset(1 + rand(1024), 1 + rand(1024), rand(1000)), asset(1 + rand(1024), 1 + rand(64), rand(1000))];
  const hashes = await Promise.all(assets.map(assetHash));
  const blocks = Array.from({ length: 1 + rand(14) }, () => block(0, hashes));
  return edition(blocks.join(rand(2) ? '\n' : ''), assets);
}

describe('fuzzed documents', () => {
  const cases: [Paper, Format, StyleId][] = [];
  for (let i = 0; i < 60; i++) cases.push([(['A4', 'A3'] as const)[i % 2]!, (['mini8', 'booklet', 'reading'] as const)[i % 3]!, (['literary', 'dispatch', 'gallery'] as const)[i % 3 === 0 ? 2 : i % 3]!]);
  test.each(cases.map((c, i) => [i, ...c] as const))('document %i on %s %s %s is covered exactly once or reported', async (_, paper, format, style) => {
    const source = await randomEdition();
    const c = await composeChecked(source, recipeFor(source, paper, format, style));
    if (c.state === 'ready') expect(c.plan.coverage.coveredUtf16Units).toBe(c.plan.coverage.sourceUtf16Units);
    else expect(c.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });
});

describe('the checker detects tampering', () => {
  const tamper = async (mutate: (plan: PrintPlan) => void) => {
    const img = asset(400, 300, 3);
    const source = await edition(`<h1>Title</h1><p>${prose(80)}</p><p>x <img data-asset="${await assetHash(img)}"> y</p><p>${prose(40, 5)}</p>`, [img]);
    const c = await composeEdition(source, recipeFor(source, 'A4', 'reading'), { measurer: createFixtureMeasurer() });
    expect(checkCoverage(nodesOf(source), c.plan).complete).toBe(true);
    const plan = structuredClone(c.plan);
    mutate(plan);
    // The tampered plan is still schema-valid: only the coverage proof can catch it.
    expect(schemaErrors('print', 'PrintPlan', plan)).toBeNull();
    return checkCoverage(nodesOf(source), plan).problems.map((p) => p.kind);
  };
  const contentIndexes = (plan: PrintPlan) => plan.pages[0]!.commands.flatMap((c, i) => (c.kind === 'glyphRun' && c.purpose === 'content' ? [i] : []));

  test('a dropped run is missing', async () => {
    const kinds = await tamper((plan) => {
      plan.pages[0]!.commands.splice(contentIndexes(plan)[3]!, 1);
    });
    expect(kinds).toContain('missing');
  });
  test('a duplicated run is a duplicate and breaks reading order', async () => {
    const kinds = await tamper((plan) => {
      const i = contentIndexes(plan)[2]!;
      plan.pages[0]!.commands.push(structuredClone(plan.pages[0]!.commands[i]!));
    });
    expect(kinds).toContain('duplicate');
    expect(kinds).toContain('reading-order');
  });
  test('a rewritten run is a text mismatch', async () => {
    const kinds = await tamper((plan) => {
      const run = plan.pages[0]!.commands[contentIndexes(plan)[1]!] as GlyphRun;
      run.text = run.text.replace(/[a-z]/, 'Z');
    });
    expect(kinds).toEqual(['text-mismatch']);
  });
  test('a dropped image is missing, a doubled one is a duplicate', async () => {
    const raster = (plan: PrintPlan) => plan.pages[0]!.commands.findIndex((c) => c.kind === 'raster');
    expect(await tamper((plan) => void plan.pages[0]!.commands.splice(raster(plan), 1))).toContain('image-missing');
    expect(await tamper((plan) => void plan.pages[0]!.commands.push(structuredClone(plan.pages[0]!.commands[raster(plan)]!)))).toContain('image-duplicate');
  });
  test('a shortened range leaves a gap and a declaration mismatch', async () => {
    const kinds = await tamper((plan) => {
      const run = plan.pages[0]!.commands[contentIndexes(plan)[1]!] as GlyphRun;
      run.sourceRange!.endUtf16 -= 1;
      run.text = run.text.slice(0, -1);
      run.glyphs = run.glyphs.filter((g) => g.clusterEndUtf16 <= run.sourceRange!.endUtf16);
    });
    expect(kinds).toContain('missing');
    expect(kinds).toContain('declared-mismatch');
  });
  test('a forged coverage declaration is caught', async () => {
    const kinds = await tamper((plan) => {
      plan.coverage.coveredUtf16Units += 1;
    });
    expect(kinds).toEqual(['declared-mismatch']);
  });
});

test('a dropped horizontal rule is caught', async () => {
  const source = await edition('<p>a</p><hr><p>b</p>');
  const c = await composeEdition(source, recipeFor(source, 'A4', 'reading'), { measurer: createFixtureMeasurer() });
  const plan = structuredClone(c.plan);
  plan.pages[0]!.commands = plan.pages[0]!.commands.filter((x) => x.kind !== 'rule');
  expect(checkCoverage(nodesOf(source), plan).problems).toEqual([{ kind: 'rule-count', expected: 1, drawn: 0 }]);
});

describe('overflow is explicit', () => {
  test('a mini that cannot hold the text is blocked, and placed plus overflow is the whole source', async () => {
    const source = await edition(`<h1>Long</h1>${Array.from({ length: 12 }, (_, i) => `<p>${prose(120, i)}</p>`).join('')}`);
    const c = await composeChecked(source, recipeFor(source, 'A4', 'mini8'));
    expect(c.state).toBe('blocked');
    const d = c.diagnostics.find((x) => x.code === 'LAYOUT_OVERFLOW')!;
    expect(d.severity).toBe('error');
    expect(c.overflow!.choices).toEqual([{ kind: 'paper', paper: 'A3' }, { kind: 'format', format: 'booklet' }, { kind: 'format', format: 'reading' }, { kind: 'edit-source' }]);
    expect(c.overflow!.deficitUm).toBeGreaterThan(0);
    expect(c.overflow!.deficitPages).toBeGreaterThanOrEqual(1);
    expect(c.overflow!.firstBlock.sourceRange).not.toBeNull();
    expect(c.metrics.minimumBodyMilliPt).toBe(9000);
    expect(c.metrics.overflowItems).toBeGreaterThan(0);
    // The blocked attempt is not an acceptable plan.
    expect(checkCoverage(nodesOf(source), c.plan).complete).toBe(false);
  });
  test('a 33rd booklet page and a 65th reading page are refused', async () => {
    const body = Array.from({ length: 120 }, (_, i) => `<p>${prose(200, i)}</p>`).join('');
    const source = await edition(body);
    const booklet = await composeChecked(source, recipeFor(source, 'A4', 'booklet'));
    expect(booklet.state).toBe('blocked');
    expect(booklet.plan.pages).toHaveLength(32);
    const huge = await edition(Array.from({ length: 200 }, (_, i) => `<p>${prose(200, i)}</p>`).join(''));
    // The document cap (256 KiB) fits 64 default pages, so widen the margins and line height.
    const reading = await composeChecked(huge, recipeFor(huge, 'A4', 'reading', 'literary', { panelMarginUm: 30_000, lineHeightMillionths: 2_000_000 }));
    expect(reading.state).toBe('blocked');
    expect(reading.plan.pages).toHaveLength(64);
    expect(reading.overflow!.choices).toEqual([{ kind: 'paper', paper: 'A3' }, { kind: 'edit-source' }]);
  });
});
