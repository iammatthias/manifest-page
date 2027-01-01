import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { showId } from '../src';

const ID = 'aedd38908942kQ3vZr7mXo1TtB9wYcLpN5sHd2GfJ8u';
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function page(tag: 'div' | 'button') {
  const doc = new Window().document as unknown as Document;
  const outer = doc.createElement('div');
  const host = doc.createElement(tag);
  outer.append(host);
  return { host, outer };
}

test('the whole identifier is in the page and on the clipboard, and Copy says Copied', async () => {
  const { host } = page('div');
  const copied: string[] = [];
  const stop = showId(host, { label: 'Publisher ID', value: ID, copy: async (text) => (copied.push(text), true) });
  expect(host.querySelector('.mp-id-label')!.textContent).toBe('Publisher ID');
  expect(host.querySelector('.mp-id-value')!.textContent).toBe(ID);
  const button = host.querySelector<HTMLButtonElement>('button')!;
  expect(button.getAttribute('aria-label')).toBe('Copy Publisher ID');
  button.click();
  await settled();
  expect(copied).toEqual([ID]);
  expect(button.textContent).toBe('Copied');
  expect(host.querySelector('[role="status"]')!.textContent).toBe('Copied');
  await new Promise((resolve) => host.ownerDocument.defaultView!.setTimeout(resolve, 2100));
  expect(button.textContent).toBe('Copy');
  stop();
  expect(host.childElementCount).toBe(0);
});

test('a refused copy is said in sight', async () => {
  const { host } = page('div');
  showId(host, { label: 'Issue ID', value: ID, copy: async () => false });
  host.querySelector<HTMLButtonElement>('button')!.click();
  await settled();
  const note = host.querySelector('[role="status"]')!;
  expect(note.textContent).toBe('Copying was blocked.');
  expect(note.classList.contains('mp-visually-hidden')).toBe(false);
  expect(host.hasAttribute('data-blocked')).toBe(true);
});

test('a menu item copies on a press anywhere and keeps its menu open', async () => {
  const { host, outer } = page('button');
  const copied: string[] = [];
  let closed = 0;
  outer.addEventListener('click', () => closed++);
  showId(host, { label: 'Issue ID', value: ID, copy: async (text) => (copied.push(text), true) });
  expect(host.querySelector('button')).toBeNull();
  host.querySelector<HTMLElement>('.mp-id-value')!.click();
  await settled();
  expect(copied).toEqual([ID]);
  expect(closed).toBe(0);
});
