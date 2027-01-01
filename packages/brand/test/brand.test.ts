import { SURFACE_LABELS, WORDMARK, WORDMARK_UNITS } from '../src/wordmark';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createLockup, hillPath, seedFromIdentity } from '../src';

test('the hill path for a seed is stable', () => {
  expect(hillPath(12847)).toBe(hillPath(12847));
  expect(hillPath(12847)).not.toBe(hillPath(12848));
  expect(hillPath(12847)).toMatch(/^M 20 [\d.]+ Q .* L 80 88 L 20 88 Z$/);
});

test('an identity seeds from its first four bytes', () => {
  expect(seedFromIdentity(new Uint8Array([0, 0, 0, 0, 9]))).toBe(1);
  expect(seedFromIdentity(new Uint8Array([0, 0, 0, 5]))).toBe(6);
  expect(seedFromIdentity(new Uint8Array([255, 255, 255, 255]))).toBe((4294967295 % 1_000_000) + 1);
});

test('the lockup carries the mark, the wordmark and the surface label', () => {
  const doc = new Window().document as unknown as Document;
  const lockup = createLockup(doc, { surface: 'Studio', href: '/' });
  expect(lockup.tagName).toBe('A');
  expect(lockup.getAttribute('href')).toBe('/');
  expect(lockup.querySelector('svg.mp-mark')).not.toBeNull();
  // The words are text for a screen reader and outlines for the eye; ".page" is its own path, to be muted.
  expect(lockup.textContent).toBe('manifest.page Studio');
  const outlines = [...lockup.querySelectorAll('.mp-wordmark > svg')];
  expect(outlines.map((svg) => [svg.getAttribute('class'), svg.getAttribute('aria-hidden')])).toEqual([['mp-wordmark-words', 'true'], ['mp-surface', 'true']]);
  expect(lockup.querySelectorAll('.mp-wordmark-words > path').length).toBe(2);
  expect(lockup.querySelector('path.mp-wordmark-tld')?.getAttribute('d')).toMatch(/^m[\d.-]/);
  expect(createLockup(doc).querySelector('.mp-surface')).toBeNull();
});

/** The on-curve points a path of relative commands passes through. */
function pointsOf(d: string): Array<[number, number]> {
  const arity: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, q: 4, c: 6 };
  const points: Array<[number, number]> = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  for (const [, command, rest] of d.matchAll(/([mlhvqcz])([^mlhvqcz]*)/g)) {
    const values = (rest!.match(/-?\d+/g) ?? []).map(Number);
    if (command === 'z') [x, y] = [startX, startY];
    else {
      expect(values.length).toBe(arity[command!]!);
      if (command === 'h') x += values[0]!;
      else if (command === 'v') y += values[0]!;
      else [x, y] = [x + values.at(-2)!, y + values.at(-1)!];
      if (command === 'm') [startX, startY] = [x, y];
    }
    points.push([x, y]);
  }
  return points;
}

test("the lockup's outlines stay in their words' boxes", () => {
  // Fraunces at 400 units to the em: nothing rises past the f (0.74em) or hangs past the g (0.25em).
  const inBox = (d: string, from: number, to: number) => pointsOf(d).every(([x, y]) => x >= from && x <= to && y >= -0.74 * WORDMARK_UNITS && y <= 0.25 * WORDMARK_UNITS);
  expect(inBox(WORDMARK.manifest, 0, WORDMARK.width * 0.63)).toBe(true);
  expect(inBox(WORDMARK.page, WORDMARK.width * 0.63, WORDMARK.width)).toBe(true);
  for (const label of Object.values(SURFACE_LABELS)) expect(inBox(label.d, 0, label.width)).toBe(true);
});
