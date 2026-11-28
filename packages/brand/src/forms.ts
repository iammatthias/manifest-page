/**
 * Form helpers for plain DOM screens (the print page, the reader, Studio's dialogs). The markup and
 * the look are forms.css; these two helpers keep what a stylesheet cannot: the error line tied to its
 * field, and the keyboard attributes each kind of field asks for.
 */
import { createIcon } from './icons';

/** The keyboard hints per kind of field, so an address is the same everywhere. Spread onto an input. */
export const FIELD_ATTRIBUTES = {
  /** A web address someone types or pastes, not their own (so autocomplete is off). Type url, so the browser knows it is not a street; a bare domain is still welcome because no form that holds one validates natively (novalidate). */
  address: { type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' },
  /** A person's or publication's name. */
  name: { type: 'text', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'done' },
  /** A whole number: a numeric keypad. */
  integer: { type: 'number', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'done' },
  /** A number with a fraction. */
  decimal: { type: 'number', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done' },
  /** A sentence or two, such as an image description. */
  sentence: { type: 'text', autocomplete: 'off', autocapitalize: 'sentences', spellcheck: 'true', enterkeyhint: 'done' },
} as const;

export type FieldKind = keyof typeof FIELD_ATTRIBUTES;

export function applyFieldKind(field: HTMLInputElement | HTMLTextAreaElement, kind: FieldKind): void {
  for (const [name, value] of Object.entries(FIELD_ATTRIBUTES[kind])) {
    if (name === 'type' && field.tagName === 'TEXTAREA') continue;
    field.setAttribute(name, value);
  }
}

const errorIdFor = (field: Element) => `${field.id || 'field'}-error`;

/**
 * Shows `message` in a `p.mp-field-error` directly under `field` (inside its `.mp-field`, or right after
 * the field), ties it with `aria-describedby` and `aria-invalid`, and returns focus to the field.
 * Calling it again replaces the message. Call `clearFieldError` once the value is good.
 */
export function setFieldError(field: HTMLElement, message: string, options: { focus?: boolean } = {}): HTMLElement {
  const doc = field.ownerDocument;
  const id = errorIdFor(field);
  let line = doc.getElementById(id);
  if (!line) {
    line = doc.createElement('p');
    line.className = 'mp-field-error';
    line.id = id;
    line.setAttribute('role', 'alert');
    const anchor = field.parentElement?.classList.contains('mp-inline-form') ? field.parentElement : field;
    anchor.insertAdjacentElement('afterend', line);
  }
  const text = doc.createElement('span');
  text.textContent = message;
  line.replaceChildren(createIcon(doc, 'warning'), text);
  const described = new Set((field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean));
  described.add(id);
  field.setAttribute('aria-describedby', [...described].join(' '));
  field.setAttribute('aria-invalid', 'true');
  if (options.focus !== false) field.focus();
  return line;
}

/** Removes the error line and the two attributes `setFieldError` added. */
export function clearFieldError(field: HTMLElement): void {
  const doc = field.ownerDocument;
  const id = errorIdFor(field);
  doc.getElementById(id)?.remove();
  field.removeAttribute('aria-invalid');
  const rest = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((token) => token && token !== id);
  if (rest.length) field.setAttribute('aria-describedby', rest.join(' '));
  else field.removeAttribute('aria-describedby');
}
