// Studio's treatment strip as data (apps/web/src/studio/treatments.ts): which candidate it picks by
// itself, and what each tile says against the image, link and passkey limits.
import { describe, expect, test } from 'bun:test';
import type { AssetRecord2, Treatment } from '../../packages/protocol/src/index';
import { choicesFor, pick, type Candidate, type CandidateSet } from '../../apps/web/src/studio/treatments';

let n = 0;
function candidate(choice: Candidate['choice'], bytes: number, step: Candidate['step'] = null, treatment: Treatment = { kind: 'dots' }): Candidate {
  const asset = { v: 2, kind: 'asset', treatment, mediaType: 'image/webp', width: step?.width ?? 128, height: 80, byteLength: bytes, data: '', external: null } as AssetRecord2;
  return { hash: `hash-${n++}`, asset, choice, step, cost: bytes + 48 };
}

const set = (): CandidateSet => ({
  suggested: 'dots',
  candidates: [
    candidate('dots', 2000, { width: 96 }),
    candidate('dots', 3000, { width: 128 }),
    candidate('dots', 5600, { width: 192 }),
    candidate('line', 3600, { width: 360, tones: 2 }),
    candidate('line', 9400, { width: 360, tones: 4 }),
    candidate('diffused', 35_000, { width: 720, tones: 2 }),
    candidate('photo', 15_000),
  ],
});

describe('the pick', () => {
  test('the suggested treatment at its preferred step when it fits', () => {
    expect(pick(set(), 16_384).step?.width).toBe(128);
  });
  test('a smaller step of the suggestion when the preferred one does not fit, never a four-tone one', () => {
    expect(pick(set(), 2100).step?.width).toBe(96);
    const lines = { ...set(), suggested: 'line' as const };
    expect(pick(lines, 16_384).step).toEqual({ width: 360, tones: 2 });
  });
  test('when nothing of the suggestion fits, the smallest of all', () => {
    expect(pick(set(), 100).cost).toBe(2048);
  });
});

describe('the strip', () => {
  const bounds = { linkWithout: 3000, entryWithout: 1500, passkeyBytes: 128 * 1024 };
  test('one tile per treatment, smallest first, the chosen one marked', () => {
    const s = set();
    const strip = choicesFor(s, s.candidates[1]!.hash, bounds);
    expect(strip.choices.map((c) => c.label)).toEqual(['Dots', 'Line', 'Photo', 'Diffused']);
    expect(strip.choices[0]).toMatchObject({ selected: true, size: '3.0 KB' });
    expect(strip.choices[0]!.steps.map((s) => s.label)).toEqual(['96 px', '128 px', '192 px']);
  });
  test('a tile over the image limit is disabled with its size; one past the link warning says so', () => {
    const s = set();
    const strip = choicesFor(s, s.candidates[1]!.hash, bounds);
    expect(strip.choices.find((c) => c.label === 'Diffused')).toMatchObject({ disabled: true, over: 'Over 16 KB', size: '34 KB' });
    expect(strip.choices.find((c) => c.label === 'Photo')).toMatchObject({ disabled: false, over: 'Long link' });
  });
  test("the entry's numbers: its bytes, the link, the file limit and the passkey's count", () => {
    const s = set();
    const lines = choicesFor(s, s.candidates[1]!.hash, bounds).boundaries.map((l) => `${l.label} ${l.value}`);
    expect(lines).toEqual(['Issue 4.4 KB', 'Link 7,064 of 8,192', 'File 4.4 KB of 2048 KB', 'Passkey 28 issues']);
  });
});

describe('treatments that make the same bytes', () => {
  test('one hash is offered by one tile, so a tile always selects itself', () => {
    // A picture 360 px wide: Soft's steps are Pixels' steps, byte for byte.
    const pixels = candidate('pixels', 900, { width: 360, tones: 2 });
    const soft: Candidate = { ...candidate('atkinson', 900, { width: 360, tones: 2 }), hash: pixels.hash };
    const grid = candidate('bayer-4', 1200, { width: 360, tones: 2 });
    const s: CandidateSet = { suggested: 'dots', candidates: [pixels, soft, grid] };
    const strip = choicesFor(s, soft.hash, { linkWithout: 3000, entryWithout: 1500, passkeyBytes: null });
    expect(strip.choices.map((c) => c.label)).toEqual(['Pixels', 'Grid, fine']);
    expect(strip.choices.find((c) => c.selected)?.label).toBe('Pixels');
    expect(new Set(strip.choices.map((c) => c.src)).size).toBe(strip.choices.length);
  });
  test('a treatment with a step of its own keeps that step', () => {
    const pixels = candidate('pixels', 900, { width: 360, tones: 2 });
    const same: Candidate = { ...candidate('atkinson', 900, { width: 360, tones: 2 }), hash: pixels.hash };
    const wider = candidate('atkinson', 2400, { width: 480, tones: 2 });
    const s: CandidateSet = { suggested: 'dots', candidates: [pixels, same, wider] };
    const strip = choicesFor(s, wider.hash, { linkWithout: 3000, entryWithout: 1500, passkeyBytes: null });
    expect(strip.choices.find((c) => c.selected)?.label).toBe('Soft');
    expect(strip.choices.find((c) => c.label === 'Pixels')!.src).not.toBe(strip.choices.find((c) => c.label === 'Soft')!.src);
  });
});
