/**
 * Element builders for the print page, each producing a part of @manifest/brand's kit. Text
 * always becomes a text node, never markup.
 */
import { clearFieldError, createIcon, FIELD_ATTRIBUTES, setFieldError, type IconName } from '@manifest/brand';

export type Child = Node | string | null | undefined | false;
export type Attributes = Record<string, string | number | boolean | null | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    element.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return element;
}

const SVG = 'http://www.w3.org/2000/svg';
/** An SVG element with attributes; drawings on this page are built, never parsed. */
export function s(tag: string, attributes: Record<string, string | number> = {}, ...children: SVGElement[]): SVGElement {
  const el = document.createElementNS(SVG, tag) as SVGElement;
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, String(v));
  for (const c of children) el.appendChild(c);
  return el;
}

export const icon = (name: IconName, label?: string) => createIcon(document, name, label);

let ids = 0;
export const uid = (prefix: string) => `${prefix}-${++ids}`;

export type Choice<T extends string> = { value: T; label: string; figure?: SVGElement };

/** `fieldset.mp-choices`: radio cards, each with a word and an optional drawing. */
export function choices<T extends string>(legend: string, name: string, options: readonly Choice<T>[], onChange: (value: T) => void) {
  const inputs = options.map((o) => {
    const input = h('input', { type: 'radio', name, value: o.value });
    input.addEventListener('change', () => input.checked && onChange(o.value));
    const label = h('label', { class: 'mp-choice' }, input, h('span', { class: 'mp-choice-label' }, icon('check'), o.label), o.figure ?? null);
    return { value: o.value, input, label };
  });
  const element = h('fieldset', { class: 'mp-choices', 'data-compact': true }, h('legend', {}, legend), ...inputs.map((i) => i.label));
  return {
    element,
    set(value: T) {
      for (const i of inputs) i.input.checked = i.value === value;
    },
  };
}

/** `div.mp-segmented`: two to four views of one thing. */
export function segmented<T extends string>(label: string, name: string, options: readonly (readonly [T, string])[], onChange: (value: T) => void) {
  const inputs = options.map(([value, text]) => {
    const input = h('input', { type: 'radio', name, value });
    input.addEventListener('change', () => input.checked && onChange(value));
    return { value, input, label: h('label', {}, input, text) };
  });
  const element = h('div', { class: 'mp-segmented', role: 'radiogroup', 'aria-label': label }, ...inputs.map((i) => i.label));
  return {
    element,
    set(value: T) {
      for (const i of inputs) i.input.checked = i.value === value;
    },
    show(value: T, shown: boolean) {
      const i = inputs.find((x) => x.value === value);
      if (i) i.label.hidden = !shown;
    },
  };
}

/** `label.mp-switch`: one setting that is on or off. */
export function toggle(label: string, onChange: (on: boolean) => void) {
  const input = h('input', { type: 'checkbox', role: 'switch' });
  input.addEventListener('change', () => onChange(input.checked));
  return { element: h('label', { class: 'mp-switch' }, h('span', {}, label), input), input };
}

export type NumberRange = { min: number; max: number; step: number; unit: string; multipleOf?: number };

/** What a number field says when its value is out of range, in a few words. */
export const rangeMessage = ({ min, max, multipleOf }: Pick<NumberRange, 'min' | 'max' | 'multipleOf'>) =>
  multipleOf ? `Enter a multiple of ${multipleOf} from ${min} to ${max}.` : `Enter a number from ${min} to ${max}.`;

/**
 * A kit number field in display units. `onChange` hears only a number in range. Anything else keeps
 * its place in the box and gets an error line under it (the field is left in focus when the change came
 * from Enter; a change that came from moving on does not pull focus back).
 */
export function numberField(label: string, options: NumberRange, onChange: (value: number) => void) {
  const id = uid('pp-num');
  const input = h('input', { ...FIELD_ATTRIBUTES[Number.isInteger(options.step) ? 'integer' : 'decimal'], id, min: options.min, max: options.max, step: options.step, class: 'mp-input' });
  const valid = () => {
    const value = Number(input.value);
    const inRange = input.value.trim() !== '' && Number.isFinite(value) && value >= options.min && value <= options.max;
    return inRange && (!options.multipleOf || value % options.multipleOf === 0) ? value : null;
  };
  input.addEventListener('change', () => {
    const value = valid();
    if (value === null) return void setFieldError(input, rangeMessage(options), { focus: document.activeElement === input });
    clearFieldError(input);
    onChange(value);
  });
  input.addEventListener('input', () => {
    if (input.hasAttribute('aria-invalid') && valid() !== null) clearFieldError(input);
  });
  const element = h('div', { class: 'mp-field' }, h('label', { class: 'mp-label', for: id }, `${label} (${options.unit})`), input);
  return {
    element,
    input,
    set(value: number) {
      clearFieldError(input);
      input.value = String(value);
    },
  };
}

/** `details.mp-disclosure`. */
export const disclosure = (summary: string, ...children: Child[]) => h('details', { class: 'mp-disclosure' }, h('summary', {}, icon('caret'), summary), ...children);

/** `p.mp-notice` with its icon and words, and optional actions after. */
export function notice(tone: 'error' | 'success' | null, iconName: IconName | null, text: string, ...actions: Child[]) {
  return h('p', { class: 'mp-notice', ...(tone ? { 'data-tone': tone } : {}) }, iconName ? icon(iconName) : null, h('span', {}, text), ...actions);
}
