import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { decodeBase64Url } from '@manifest/protocol';
import { hillPath, publisherMark, seedFromIdentity, shortFingerprint } from '../src/mark';

// Literals produced by running apps/web/src/brand/hills.ts itself on the same inputs.
const FIXTURE_PUBLISHER = 'gFz67QQWwEO8b2C9cgsOUmGBSAC8lnchfAuuJ1wjI2E';
const FIXTURE_SEED = 577198;
const FIXTURE_PATH = 'M 20 64.18 Q 22 65.42 23 66.32 Q 24 67.21 25 68.35 Q 26 69.48 27 70.82 Q 28 72.15 29 73.61 Q 30 75.07 31 76.58 Q 32 78.08 33 79.54 Q 34 80.99 35 82.3 Q 36 83.61 37 84.67 Q 38 85.74 39 86.49 Q 40 87.24 41 87.61 Q 42 87.99 43 87.95 Q 44 87.92 45 87.48 Q 46 87.03 47 86.2 Q 48 85.37 49 84.22 Q 50 83.06 51 81.65 Q 52 80.24 53 78.67 Q 54 77.1 55 75.49 Q 56 73.87 57 72.3 Q 58 70.73 59 69.3 Q 60 67.88 61 66.69 Q 62 65.49 63 64.58 Q 64 63.68 65 63.09 Q 66 62.51 67 62.26 Q 68 62.01 69 62.08 Q 70 62.15 71 62.51 Q 72 62.86 73 63.46 Q 74 64.06 75 64.84 Q 76 65.62 77 66.52 Q 78 67.42 79 68.38 L 80 88 L 20 88 Z';
const BRAND_DEFAULT_PATH = 'M 20 63.1 Q 22 64.04 23 64.8 Q 24 65.56 25 66.57 Q 26 67.57 27 68.76 Q 28 69.95 29 71.26 Q 30 72.56 31 73.91 Q 32 75.26 33 76.57 Q 34 77.88 35 79.07 Q 36 80.27 37 81.28 Q 38 82.29 39 83.06 Q 40 83.83 41 84.32 Q 42 84.8 43 84.98 Q 44 85.15 45 84.99 Q 46 84.84 47 84.38 Q 48 83.91 49 83.16 Q 50 82.4 51 81.4 Q 52 80.41 53 79.23 Q 54 78.05 55 76.75 Q 56 75.45 57 74.11 Q 58 72.77 59 71.47 Q 60 70.17 61 68.98 Q 62 67.8 63 66.79 Q 64 65.78 65 65.02 Q 66 64.25 67 63.76 Q 68 63.28 69 63.11 Q 70 62.94 71 63.08 Q 72 63.23 73 63.69 Q 74 64.16 75 64.9 Q 76 65.65 77 66.63 Q 78 67.62 79 68.79 L 80 88 L 20 88 Z';

test('seedFromIdentity and hillPath match the brand algorithm for fixed inputs', () => {
  expect(seedFromIdentity(decodeBase64Url(FIXTURE_PUBLISHER))).toBe(FIXTURE_SEED);
  expect(seedFromIdentity(new Uint8Array(32))).toBe(1);
  expect(hillPath(FIXTURE_SEED)).toBe(FIXTURE_PATH);
  expect(hillPath(12847)).toBe(BRAND_DEFAULT_PATH);
});

test('the mark is decorative SVG drawn from the publisher fingerprint', () => {
  const { document } = new Window();
  const svg = publisherMark(document as unknown as Document, FIXTURE_PUBLISHER);
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.querySelector('.mr-mark-hills')!.getAttribute('d')).toBe(FIXTURE_PATH);
});

test('the short fingerprint matches the Studio form', () => {
  expect(shortFingerprint(FIXTURE_PUBLISHER)).toBe('805c faed 0416');
});
