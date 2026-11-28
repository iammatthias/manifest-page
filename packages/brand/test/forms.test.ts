// The error line a field shows, as a screen reader and a keyboard user observe it.
import { beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { applyFieldKind, clearFieldError, setFieldError } from '../src';

let doc: Document;
beforeEach(() => {
  doc = new Window({ width: 390, height: 800 }).document as unknown as Document;
  doc.body.innerHTML = `<div class="mp-field"><label class="mp-label" for="n">Text size</label><input id="n" class="mp-input" aria-describedby="n-hint"><p class="mp-hint" id="n-hint">9 to 24 pt</p></div>`;
});
const field = () => doc.getElementById('n') as HTMLInputElement;

describe('field error', () => {
  test('sits right under the field, is tied to it, and takes focus back', () => {
    setFieldError(field(), 'Enter a number from 9 to 24.');
    const line = doc.getElementById('n-error')!;
    expect(line.textContent).toBe('Enter a number from 9 to 24.');
    expect(field().nextElementSibling).toBe(line);
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(field().getAttribute('aria-describedby')).toBe('n-hint n-error');
    expect(doc.activeElement).toBe(field());
  });

  test('replaces the message instead of stacking lines, and clearing restores the field', () => {
    setFieldError(field(), 'First.');
    setFieldError(field(), 'Second.');
    expect(doc.querySelectorAll('.mp-field-error').length).toBe(1);
    expect(doc.getElementById('n-error')!.textContent).toBe('Second.');
    clearFieldError(field());
    expect(doc.getElementById('n-error')).toBeNull();
    expect(field().hasAttribute('aria-invalid')).toBe(false);
    expect(field().getAttribute('aria-describedby')).toBe('n-hint');
  });

  test('a field in an inline form shows its line under the whole row', () => {
    doc.body.innerHTML = `<form><div class="mp-inline-form"><input id="a" class="mp-input"><button>Add</button></div></form>`;
    setFieldError(doc.getElementById('a')!, 'Enter an address.');
    expect(doc.querySelector('.mp-inline-form')!.nextElementSibling?.id).toBe('a-error');
  });
});

describe('field kinds', () => {
  test('an integer asks for a numeric keypad and an address for the url keyboard', () => {
    const input = doc.createElement('input');
    applyFieldKind(input, 'integer');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    applyFieldKind(input, 'address');
    expect(input.getAttribute('inputmode')).toBe('url');
    expect(input.getAttribute('autocapitalize')).toBe('off');
  });

  test('a textarea keeps no type attribute', () => {
    const area = doc.createElement('textarea');
    applyFieldKind(area, 'sentence');
    expect(area.hasAttribute('type')).toBe(false);
    expect(area.getAttribute('autocapitalize')).toBe('sentences');
  });
});
