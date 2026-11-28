import { expect } from 'bun:test';
import { validateInertHtml } from '@manifest/content/reader';
import { canonicalBytes } from '../src/digest';
import { composeEdition, type Composition, type EditionSource, type EngineOptions } from '../src/compose';
import { checkCoverage } from '../src/coverage';
import { toPreparation } from '../src/preview';
import { createFixtureMeasurer } from '../src/testing/fixture-measurer';
import type { GlyphRun, PrintPlan } from '../src/types';
import * as oracle from './oracle';
import { schemaErrors } from './schema';

export const JOB = '12345678-1234-4234-8234-123456789abc';

export const nodesOf = (source: EditionSource) => {
  const v = validateInertHtml(source.document.html);
  if (!v.ok) throw new Error(v.reason);
  return v.nodes;
};

/** Compose, then hold the result to every contract: schema, reference plan checks and coverage. */
export async function composeChecked(source: EditionSource, recipe: unknown, options: Partial<EngineOptions> = {}): Promise<Composition> {
  const c = await composeEdition(source, recipe, { measurer: createFixtureMeasurer(), ...options });
  expect(schemaErrors('print', 'PrintPlan', c.plan)).toBeNull();
  expect(schemaErrors('print', 'Preparation', toPreparation(c, JOB, source.binding))).toBeNull();
  const report = checkCoverage(nodesOf(source), c.plan, c.overflow);
  expect(report.problems).toEqual([]);
  if (c.state === 'ready' && !c.overflow) {
    expect(() => oracle.validate_plan(c.plan as never, canonicalBytes(c.plan).length)).not.toThrow();
  }
  if (c.overflow) expect(report.placedUnits + report.overflowUnits).toBe(report.sourceUnits);
  checkInsideContentBoxes(c.plan);
  return c;
}

/** Every content glyph origin and image lies inside its page's content box. */
export function checkInsideContentBoxes(plan: PrintPlan) {
  for (const page of plan.pages) {
    const b = page.contentBox;
    for (const c of page.commands) {
      if (c.kind === 'glyphRun') {
        for (const g of c.glyphs) {
          expect(g.xUm).toBeGreaterThanOrEqual(b.xUm);
          expect(g.xUm + g.advanceUm).toBeLessThanOrEqual(b.xUm + b.widthUm);
          expect(g.yUm).toBeGreaterThanOrEqual(b.yUm);
          expect(g.yUm).toBeLessThanOrEqual(b.yUm + b.heightUm);
        }
      } else if (c.kind === 'raster') {
        expect(c.box.xUm).toBeGreaterThanOrEqual(b.xUm);
        expect(c.box.yUm).toBeGreaterThanOrEqual(b.yUm);
        expect(c.box.xUm + c.box.widthUm).toBeLessThanOrEqual(b.xUm + b.widthUm);
        expect(c.box.yUm + c.box.heightUm).toBeLessThanOrEqual(b.yUm + b.heightUm);
      }
    }
  }
}

export const contentRuns = (plan: PrintPlan): (GlyphRun & { page: number })[] =>
  plan.pages.flatMap((p) => p.commands.flatMap((c) => (c.kind === 'glyphRun' && c.purpose === 'content' ? [{ ...c, page: p.pageNumber }] : [])));

/** Visual lines of content on a page: distinct baselines in order. */
export const baselines = (plan: PrintPlan, pageNumber: number) =>
  [...new Set(plan.pages[pageNumber - 1]!.commands.flatMap((c) => (c.kind === 'glyphRun' && c.purpose === 'content' ? c.glyphs.map((g) => g.yUm) : [])))].sort((a, b) => a - b);
