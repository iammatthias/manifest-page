// showPress as a finger meets it: a touch marks the control, lifting or a scroll clears it, and a
// mouse, a second finger and an unavailable control are left to the browser.
import { beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { showPress } from '../src';

let win: Window;
let doc: Document;
let button: HTMLElement;
beforeEach(() => {
  win = new Window();
  doc = win.document as unknown as Document;
  doc.body.innerHTML = '<button class="mp-button"><span>Publish</span></button><button class="mp-tool" aria-disabled="true"></button><p>text</p>';
  button = doc.querySelector('.mp-button')!;
});

const pointer = (target: Element, type: string, init: { pointerType?: string; isPrimary?: boolean } = {}) =>
  target.dispatchEvent(Object.assign(new win.Event(type, { bubbles: true }), { pointerType: 'touch', isPrimary: true, ...init }) as unknown as Event);
const pressed = (element: Element) => element.hasAttribute('data-pressed');

test('a touch on a control, or on something inside it, shows the press until the finger lifts', () => {
  showPress(doc);
  pointer(button.querySelector('span')!, 'pointerdown');
  expect(pressed(button)).toBe(true);
  pointer(button, 'pointerup');
  expect(pressed(button)).toBe(false);
});

test('a touch that turns into a scroll clears the press', () => {
  showPress(doc);
  pointer(button, 'pointerdown');
  pointer(doc.body, 'pointercancel');
  expect(pressed(button)).toBe(false);
});

test('a pen presses like a finger; a mouse and a second finger do not', () => {
  showPress(doc);
  pointer(button, 'pointerdown', { pointerType: 'pen' });
  expect(pressed(button)).toBe(true);
  pointer(button, 'pointerup');
  pointer(button, 'pointerdown', { pointerType: 'mouse' });
  expect(pressed(button)).toBe(false);
  pointer(button, 'pointerdown', { isPrimary: false });
  expect(pressed(button)).toBe(false);
});

test('an unavailable control and plain text show no press', () => {
  showPress(doc);
  const tool = doc.querySelector('.mp-tool')!;
  pointer(tool, 'pointerdown');
  expect(pressed(tool)).toBe(false);
  pointer(doc.querySelector('p')!, 'pointerdown');
  expect(doc.querySelector('[data-pressed]')).toBeNull();
});

test('a press that another handler stops from bubbling is still seen, and stopping the helper ends it', () => {
  const stop = showPress(doc);
  button.addEventListener('pointerdown', (event) => event.stopPropagation());
  pointer(button, 'pointerdown');
  expect(pressed(button)).toBe(true);
  stop();
  expect(pressed(button)).toBe(false);
  pointer(button, 'pointerdown');
  expect(pressed(button)).toBe(false);
});

test('while it runs the root says so, so a page without it keeps the browser tap highlight', () => {
  const stop = showPress(doc);
  expect(doc.documentElement.hasAttribute('data-press')).toBe(true);
  stop();
  expect(doc.documentElement.hasAttribute('data-press')).toBe(false);
});
