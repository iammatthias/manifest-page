import { describe, expect, test } from 'bun:test';
import { paginate, type FlowBlock } from '../src/paginate';

/** Unit-height lines, frames of ten units. */
const para = (lines: number, gap = 0): FlowBlock => ({ gapBeforeUm: gap, units: Array(lines).fill(1), splittable: true, keepWithNext: false });
const heading = (lines = 1): FlowBlock => ({ gapBeforeUm: 0, units: Array(lines).fill(1), splittable: false, keepWithNext: true });
const box = (height: number): FlowBlock => ({ gapBeforeUm: 0, units: [height], splittable: false, keepWithNext: false });
const frames = (blocks: FlowBlock[], max = 10) => paginate(blocks, () => 10, max);
const where = (r: ReturnType<typeof frames>) => r.placements.map((p) => [p.block, p.frame, p.from, p.to]);

describe('paginate', () => {
  test('a long paragraph splits with two lines either side', () => {
    expect(where(frames([para(8), para(6)]))).toEqual([[0, 0, 0, 8], [1, 0, 0, 2], [1, 1, 2, 6]]);
  });
  test('a split that would leave one widow moves a line forward', () => {
    expect(where(frames([para(6), para(5)]))).toEqual([[0, 0, 0, 6], [1, 0, 0, 3], [1, 1, 3, 5]]);
  });
  test('a split that would leave one orphan moves the paragraph', () => {
    expect(where(frames([para(9), para(5)]))).toEqual([[0, 0, 0, 9], [1, 1, 0, 5]]);
  });
  test('a short paragraph stays whole', () => {
    expect(where(frames([para(8), para(3)]))).toEqual([[0, 0, 0, 8], [1, 1, 0, 3]]);
  });
  test('a heading moves to keep two following lines', () => {
    expect(where(frames([para(8), heading(), para(6)]))).toEqual([[0, 0, 0, 8], [1, 1, 0, 1], [2, 1, 0, 6]]);
    expect(where(frames([para(7), heading(), para(6)]))).toEqual([[0, 0, 0, 7], [1, 0, 0, 1], [2, 0, 0, 2], [2, 1, 2, 6]]);
  });
  test('chained headings move together', () => {
    expect(where(frames([para(7), heading(), heading(), para(6)]))).toEqual([[0, 0, 0, 7], [1, 1, 0, 1], [2, 1, 0, 1], [3, 1, 0, 6]]);
  });
  test('space above a block is dropped at the top of a frame', () => {
    const r = frames([para(10), para(2, 3)]);
    expect(r.placements[1]).toMatchObject({ frame: 1, yUm: 0 });
  });
  test('a block taller than an empty frame is placed with a reported relaxation', () => {
    const r = frames([box(14)]);
    expect(r.relaxations).toEqual([{ block: 0, rule: 'keep-together' }]);
    const chain = frames([heading(9), para(6)]);
    expect(chain.relaxations).toEqual([{ block: 0, rule: 'keep-with-next' }]);
  });
  test('running out of frames reports the first unplaced unit', () => {
    const r = frames([para(8), para(30)], 2);
    expect(r.overflow).toEqual({ block: 1, unit: 12 });
    expect(r.framesUsed).toBe(2);
  });
  test('thousands of consecutive headings stay linear', () => {
    const blocks = Array.from({ length: 5000 }, () => heading());
    const started = Date.now();
    const r = paginate(blocks, () => 10, 64);
    expect(Date.now() - started).toBeLessThan(500);
    expect(r.relaxations.length).toBeGreaterThan(0);
  });
});
