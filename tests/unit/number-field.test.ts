// The print page's number fields: a value out of range is shown, not swallowed.
import { expect, test } from 'bun:test';
import { Window } from '../../packages/brand/node_modules/happy-dom';

const win = new Window({ width: 390, height: 800 });
Object.assign(globalThis, { document: win.document });
const { numberField } = await import('../../apps/web/src/print/dom');

const change = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new win.Event('change') as unknown as Event);
};

test('a multiple-of field refuses 7, says why under the field, and accepts 8 after', () => {
  const heard: number[] = [];
  const field = numberField('Booklet pages', { min: 4, max: 32, step: 4, multipleOf: 4, unit: '4 to 32' }, (v) => heard.push(v));
  document.body.append(field.element);
  change(field.input, '7');
  expect(heard).toEqual([]);
  expect(field.input.getAttribute('aria-invalid')).toBe('true');
  expect(field.element.querySelector('.mp-field-error')?.textContent).toBe('Enter a multiple of 4 from 4 to 32.');
  change(field.input, '8');
  expect(heard).toEqual([8]);
  expect(field.element.querySelector('.mp-field-error')).toBeNull();
  expect(field.input.hasAttribute('aria-invalid')).toBe(false);
});

test('empty, letters and out-of-range values all get the range line', () => {
  const field = numberField('Zoom', { min: 100, max: 400, step: 1, unit: '%' }, () => {});
  document.body.append(field.element);
  for (const bad of ['', 'abc', '99', '401']) {
    change(field.input, bad);
    expect(field.element.querySelector('.mp-field-error')?.textContent).toBe('Enter a number from 100 to 400.');
  }
  expect(field.input.getAttribute('inputmode')).toBe('numeric');
});
