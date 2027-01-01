import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createIcon, createPublishedWith, ICON_NAMES, ICONS, iconMarkup } from '../src';

const REQUIRED = [
  'menu', 'home', 'lock', 'shelf', 'write', 'preview', 'markdown', 'publish', 'text-style', 'bold', 'italic', 'link', 'quote', 'bullet-list', 'numbered-list',
  'code', 'image', 'rule', 'undo', 'redo', 'more', 'close', 'copy', 'download', 'open', 'check', 'warning', 'print', 'save', 'settings',
  'back', 'previous', 'next', 'zoom-in', 'zoom-out', 'fold', 'refresh', 'trash', 'docs', 'passkey', 'switch',
];

test('the set has every icon the screens need, plus the caret', () => {
  expect<string[]>(ICON_NAMES.toSorted()).toEqual([...REQUIRED, 'caret'].toSorted());
});

test('every icon is drawn on the 20-unit grid with absolute coordinates inside it', () => {
  for (const [name, paths] of Object.entries(ICONS)) {
    for (const d of paths) {
      // Each subpath starts with an absolute move inside the grid.
      expect({ name, d, starts: d.startsWith('M') }).toEqual({ name, d, starts: true });
      for (const move of d.matchAll(/M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/g)) {
        const [x, y] = [Number(move[1]), Number(move[2])];
        expect({ name, inside: x >= 0 && x <= 20 && y >= 0 && y <= 20 }).toEqual({ name, inside: true });
      }
    }
  }
});

test('an icon is decorative unless labelled, in markup and in the DOM alike', () => {
  const doc = new Window().document as unknown as Document;
  const plain = createIcon(doc, 'close');
  expect(plain.getAttribute('aria-hidden')).toBe('true');
  expect(plain.getAttribute('viewBox')).toBe('0 0 20 20');
  expect(plain.getAttribute('stroke-width')).toBe('1.5');
  const labelled = createIcon(doc, 'warning', 'Warning');
  expect([labelled.getAttribute('role'), labelled.getAttribute('aria-label'), labelled.hasAttribute('aria-hidden')]).toEqual(['img', 'Warning', false]);

  const host = doc.createElement('div');
  host.innerHTML = iconMarkup('close') + iconMarkup('warning', 'Say "hi" <b>');
  const [a, b] = [...host.querySelectorAll('svg')];
  expect(a!.outerHTML).toBe(plain.outerHTML);
  expect(b!.getAttribute('aria-label')).toBe('Say "hi" <b>');
  expect(host.querySelectorAll('b')).toHaveLength(0);
});

// Words only (language 3): the publication's own mark is the one arch on its page.
test('the publication footer is one line of words: Published with manifest.page', () => {
  const doc = new Window().document as unknown as Document;
  const line = createPublishedWith(doc, 'https://manifest.page/');
  expect(line.className).toBe('mp-published-with');
  expect(line.textContent).toBe('Published with manifest.page');
  expect(line.querySelector('a')?.getAttribute('href')).toBe('https://manifest.page/');
  expect(line.querySelector('svg')).toBeNull();
});
