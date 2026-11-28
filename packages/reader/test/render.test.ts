// The one renderer (src/render.ts) under each host's options: the reader, Studio's Preview and the
// published card. Trees are hand-built inert nodes, as the compiler or the content policy hands them over.
import { expect, test } from 'bun:test';
import type { InertNode } from '@manifest/content/reader';
import { Window } from 'happy-dom';
import { renderInert, type RenderOptions } from '../src/render';

const edition = 'A'.repeat(43);
const tree: InertNode[] = [
  { type: 'element', tag: 'h2', attrs: { id: 'zine-later' }, children: [{ type: 'text', value: 'Later' }] },
  {
    type: 'element',
    tag: 'p',
    attrs: {},
    children: [
      { type: 'element', tag: 'a', attrs: { href: '#zine-later' }, children: [{ type: 'text', value: 'jump' }] },
      { type: 'element', tag: 'a', attrs: { href: `manifest-edition:${edition}` }, children: [{ type: 'text', value: 'other' }] },
      { type: 'element', tag: 'a', attrs: { href: 'https://example.org/', title: 'Example' }, children: [{ type: 'text', value: 'web' }] },
      { type: 'element', tag: 'img', attrs: { 'data-asset': 'B'.repeat(43), alt: 'Hills' }, children: [] },
    ],
  },
];

function setup() {
  const window = new Window({ url: 'https://studio.manifest.page/write' });
  const document = window.document as unknown as Document;
  const click = (element: Element) => {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    element.dispatchEvent(event as unknown as Event);
    return event.defaultPrevented;
  };
  const container = (options: Omit<RenderOptions, 'document'>) => {
    const div = document.createElement('div');
    div.appendChild(renderInert(tree, { document, ...options }));
    document.body.appendChild(div);
    return div;
  };
  return { window, document, click, container };
}

const link = (root: Element, text: string) => [...root.querySelectorAll('a')].find((a) => a.textContent === text)!;

test('an anchor focuses the heading inside its own rendered content, even when another copy has the same id', () => {
  const { document, click, container } = setup();
  const first = container({ asset: () => null, editions: { kind: 'inert' } });
  const second = container({ asset: () => null, editions: { kind: 'inert' } });
  expect(click(link(second, 'jump'))).toBe(true);
  expect(document.activeElement).toBe(second.querySelector('h2'));
  expect(click(link(first, 'jump'))).toBe(true);
  expect(document.activeElement).toBe(first.querySelector('h2'));
});

test('Preview: an edition link goes nowhere and web links open in a new tab', () => {
  const { window, click, container } = setup();
  const root = container({ asset: () => null, editions: { kind: 'inert' } });
  const other = link(root, 'other');
  expect(other.hasAttribute('href')).toBe(false);
  click(other);
  expect(window.location.href).toBe('https://studio.manifest.page/write');
  const web = link(root, 'web');
  expect([web.getAttribute('href'), web.getAttribute('target'), web.getAttribute('rel'), web.getAttribute('title')]).toEqual(['https://example.org/', '_blank', 'noreferrer noopener', 'Example']);
});

test('the card: no link navigates or takes focus', () => {
  const { container } = setup();
  const root = container({ asset: () => null, editions: { kind: 'inert' }, links: 'inert' });
  for (const a of root.querySelectorAll('a')) {
    expect(a.hasAttribute('href')).toBe(false);
    expect(a.hasAttribute('tabindex')).toBe(false);
  }
  expect(link(root, 'web').getAttribute('title')).toBe('Example');
});

test('the host can take anchors itself, and hears about a missing target', () => {
  const { click, container } = setup();
  const heard: Array<[string, string | null]> = [];
  const root = container({ asset: () => null, editions: { kind: 'inert' }, onAnchor: (id, target) => void heard.push([id, target?.textContent ?? null]) });
  click(link(root, 'jump'));
  expect(heard).toEqual([['zine-later', 'Later']]);
});

test('an image draws only from a Blob URL, with or without its dimensions', () => {
  const { container } = setup();
  const withSize = container({ asset: () => ({ url: 'blob:https://studio.manifest.page/1', width: 720, height: 405 }), editions: { kind: 'inert' } }).querySelector('img')!;
  expect([withSize.getAttribute('src'), withSize.getAttribute('width'), withSize.getAttribute('alt')]).toEqual(['blob:https://studio.manifest.page/1', '720', 'Hills']);
  const bare = container({ asset: () => ({ url: 'blob:https://studio.manifest.page/2' }), editions: { kind: 'inert' } }).querySelector('img')!;
  expect(bare.hasAttribute('width')).toBe(false);
  const remote = container({ asset: () => ({ url: 'https://example.org/hills.png' }), editions: { kind: 'inert' } });
  expect(remote.querySelector('img')).toBeNull();
  expect(remote.querySelector('.mp-missing-image')!.textContent).toBe('Image not available: Hills');
});
