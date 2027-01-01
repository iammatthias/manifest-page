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
  // The words are outlines, each an image named by its words; ".page" is its own path, to be muted.
  const images = [...lockup.querySelectorAll('.mp-wordmark > svg[role="img"]')];
  expect(images.map((image) => image.getAttribute('aria-label'))).toEqual(['manifest.page', 'Studio']);
  expect(images.map((image) => image.getAttribute('class'))).toEqual(['mp-wordmark-words', 'mp-surface']);
  expect(lockup.querySelectorAll('.mp-wordmark-words > path').length).toBe(2);
  expect(lockup.querySelector('path.mp-wordmark-tld')?.getAttribute('d')).toMatch(/^M[\d.-]/);
  expect(createLockup(doc).querySelector('.mp-surface')).toBeNull();
});
