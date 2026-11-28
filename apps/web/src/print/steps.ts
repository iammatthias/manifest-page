/**
 * Steps: printer settings, the folding sequence and the test sheet, one drawing and one line at a
 * time (MP-PRT-017, MP-PRT-018). Built from the job's own instructions, so the steps always
 * match the format on screen.
 */
import { openDialog } from '@manifest/brand';
import type { PrintInstructions } from '@manifest/print';
import { foldingStep, MANUAL_DUPLEX, printerSettings } from './copy';
import { h, icon, numberField } from './dom';
import { stepDrawing } from './figures';

type Step = { art: SVGElement; body: HTMLElement };

/** `onTestSheet` hears the booklet test sheet's page count, or null for a mini or pages. */
export function createSteps(onTestSheet: (bookletPages: number | null) => void) {
  let steps: Step[] = [];
  let at = 0;
  const art = h('div', { class: 'pp-step-figure' });
  const body = h('div', { class: 'pp-step-body', 'aria-live': 'polite' });
  const count = h('span', { class: 'pp-step-count', 'data-part': 'step-count' });
  const back = h('button', { type: 'button', class: 'mp-button', 'aria-label': 'Previous step' }, icon('previous'));
  const next = h('button', { type: 'button', class: 'mp-button mp-button-primary', 'data-part': 'next-step' }, 'Next');
  const close = h('button', { type: 'button', class: 'mp-icon-button mp-dialog-close', 'aria-label': 'Close' }, icon('close'));
  const dialog = h(
    'dialog',
    { class: 'mp-dialog pp-steps', 'aria-labelledby': 'pp-steps-title', 'data-part': 'steps' },
    h('h2', { class: 'mp-dialog-title', id: 'pp-steps-title' }, 'Steps'),
    h('div', { class: 'mp-dialog-body' }, art, body),
    h('div', { class: 'mp-dialog-actions pp-step-actions' }, count, back, next),
    close,
  );
  close.addEventListener('click', () => dialog.close());

  const draw = () => {
    const step = steps[at]!;
    art.replaceChildren(step.art);
    body.replaceChildren(step.body);
    count.textContent = `${at + 1} of ${steps.length}`;
    back.disabled = at === 0;
    next.textContent = at === steps.length - 1 ? 'Done' : 'Next';
  };
  back.addEventListener('click', () => {
    at = Math.max(0, at - 1);
    draw();
  });
  next.addEventListener('click', () => {
    if (at === steps.length - 1) return dialog.close();
    at++;
    draw();
  });

  return {
    dialog,
    open(instructions: PrintInstructions, opener: HTMLElement, bookletPages: number | null) {
      let pages = bookletPages;
      const pagesField = numberField('Booklet pages', { min: 4, max: 32, step: 4, multipleOf: 4, unit: '4 to 32' }, (v) => {
        pages = v;
      });
      pagesField.input.setAttribute('data-part', 'proof-pages');
      if (bookletPages !== null) pagesField.set(bookletPages);
      const test = h('button', { type: 'button', class: 'mp-button', 'data-part': 'proof' }, 'Print a test sheet');
      test.addEventListener('click', () => {
        if (pagesField.input.hasAttribute('aria-invalid')) return pagesField.input.focus();
        dialog.close();
        onTestSheet(pages);
      });
      steps = [
        {
          art: stepDrawing('printer'),
          body: h('div', {}, h('p', { class: 'mp-label' }, 'In the print dialog'), h('ul', { class: 'pp-settings', 'data-part': 'printer-settings' }, ...printerSettings(instructions).map((t) => h('li', {}, t))), instructions.manualDuplex ? h('p', { class: 'mp-hint' }, MANUAL_DUPLEX) : null),
        },
        ...instructions.folding.map((f) => ({ art: stepDrawing(f), body: h('p', {}, foldingStep(f)) })),
        { art: stepDrawing('test'), body: h('div', { class: 'pp-stack' }, h('p', {}, 'The ruler should measure 100 mm.'), bookletPages === null ? null : pagesField.element, h('div', {}, test)) },
      ];
      at = 0;
      draw();
      return openDialog(dialog as HTMLDialogElement, { opener });
    },
  };
}
