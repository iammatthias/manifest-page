/**
 * Display: the reader's own text size, colors and contrast (MP-RDR-005), in a kit dialog that the
 * reading page opens from its controls. The choices are local and never change the edition.
 */
import { createIcon, openDialog } from '@manifest/brand';
import { READER_SIZE_PERCENT } from '@manifest/content/reader';
import { clampScale, DEFAULT_READER_PREFERENCES, type ReaderPreferences } from '../preferences';
import { builder } from './dom';

const MODES: Array<[ReaderPreferences['colorMode'], string]> = [
  ['publication', 'Publication'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];

export type Display = {
  dialog: HTMLDialogElement;
  open(opener: HTMLElement): void;
  show(preferences: ReaderPreferences): void;
};

export function displayDialog(doc: Document, change: (preferences: ReaderPreferences) => void): Display {
  const h = builder(doc);
  let current = DEFAULT_READER_PREFERENCES;
  const patch = (next: Partial<ReaderPreferences>) => change({ ...current, ...next });

  const size = h('input', { type: 'range', id: 'mr-text-size', min: READER_SIZE_PERCENT.min, max: READER_SIZE_PERCENT.max, step: 10 });
  const sizeOutput = h('output', { for: 'mr-text-size' });
  size.addEventListener('input', () => patch({ textScale: clampScale(Number(size.value)) }));
  const radios = MODES.map(([mode, label]) => {
    const input = h('input', { type: 'radio', name: 'mr-color-mode', value: mode });
    input.addEventListener('change', () => input.checked && patch({ colorMode: mode }));
    return { mode, input, label: h('label', { class: 'mp-check' }, input, label) };
  });
  const contrast = h('input', { type: 'checkbox' });
  contrast.addEventListener('change', () => patch({ contrast: contrast.checked ? 'high' : 'normal' }));
  const reset = h('button', { type: 'button', class: 'mp-button' }, 'Reset');
  reset.addEventListener('click', () => change(DEFAULT_READER_PREFERENCES));
  const close = h('button', { type: 'button', class: 'mp-icon-button mp-dialog-close', 'aria-label': 'Close' }, createIcon(doc, 'close'));

  const dialog = h(
    'dialog',
    { class: 'mp-dialog mr-prefs', 'aria-labelledby': 'mr-display-title' },
    h('h2', { class: 'mp-dialog-title', id: 'mr-display-title' }, 'Display'),
    h(
      'div',
      { class: 'mp-dialog-body' },
      h('div', { class: 'mp-field' }, h('label', { class: 'mp-label', for: 'mr-text-size' }, 'Text size'), h('div', { class: 'mp-range' }, size, sizeOutput)),
      h('fieldset', { class: 'mp-fieldset' }, h('legend', {}, 'Colors'), h('div', { class: 'mp-checks' }, ...radios.map((radio) => radio.label))),
      h('label', { class: 'mp-check' }, contrast, 'Increase contrast'),
    ),
    h('div', { class: 'mp-dialog-actions' }, reset),
    close,
  );
  close.addEventListener('click', () => dialog.close());

  return {
    dialog,
    open(opener) {
      if (typeof dialog.showModal === 'function') void openDialog(dialog, { opener });
      else dialog.setAttribute('open', '');
    },
    show(next) {
      current = next;
      size.value = String(next.textScale);
      sizeOutput.textContent = `${next.textScale}%`;
      for (const radio of radios) radio.input.checked = radio.mode === next.colorMode;
      contrast.checked = next.contrast === 'high';
    },
  };
}
