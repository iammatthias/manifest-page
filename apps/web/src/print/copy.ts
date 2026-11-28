/** Every word the print page shows, in one place: names, the job summary, printer settings and folding steps. */
import type { Diagnostic, FoldingStep, Format, ImageMetric, OverflowChoice, Paper, PrintInstructions, StyleId } from '@manifest/print';

export const FORMAT_NAME: Record<Format, string> = { mini8: 'Mini', booklet: 'Booklet', reading: 'Pages' };
export const STYLE_NAME: Record<StyleId, string> = { literary: 'Literary', dispatch: 'Dispatch', gallery: 'Gallery' };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** "A4 · Mini · 8 pages on 1 sheet · one-sided" */
export function summary(paper: Paper, format: Format, pages: number, instructions: PrintInstructions): string {
  const sides = instructions.duplex === 'simplex' ? 'one-sided' : 'two-sided';
  return [paper, FORMAT_NAME[format], `${plural(pages, 'page')} on ${plural(instructions.sheets, 'sheet')}`, sides].join(' · ');
}

/** The printer dialog settings, as short labels (MP-PRT-017). */
export function printerSettings(i: PrintInstructions): string[] {
  return [
    `${i.paper}, ${i.orientation}`,
    'Actual size (100%)',
    i.duplex === 'simplex' ? 'One-sided' : 'Two-sided, flip on short edge',
    'No headers or footers',
    'No booklet or pages per sheet',
  ];
}

export const MANUAL_DUPLEX = 'No two-sided printing? Print the fronts, turn the stack over on the short edge, print the backs.';

export function foldingStep(step: FoldingStep): string {
  switch (step.action) {
    case 'crease':
      return step.guide === 'vertical-quarters' ? 'Fold in half across, then each half again. Unfold.' : 'Fold in half along the length. Unfold.';
    case 'cut':
      return 'Cut the solid line between the two inner creases.';
    case 'fold':
      return step.guide === 'horizontal-center' ? 'Fold in half along the length again.' : 'Fold the stack in half, page 1 outside.';
    case 'open-slit':
      return 'Push the ends together so the cut opens.';
    case 'close-booklet':
      return 'Fold round into a book, page 1 on the front.';
    case 'stack-sheets':
      return step.outermostFirst.length === 1 ? 'Take the printed sheet.' : `Stack the sheets, sheet ${step.outermostFirst[0]} outside.`;
  }
}

/** What an entry that does not fit can change here: the format. Larger paper is not offered on an entry's page. */
export function choiceLabel(choice: OverflowChoice): string | null {
  switch (choice.kind) {
    case 'paper':
      return null;
    case 'format':
      return choice.format === 'booklet' ? 'Booklet' : choice.format === 'reading' ? 'Pages' : 'Mini';
    case 'edit-source':
      return null;
  }
}

export const WRONG_PAPER = 'This settings file is for A3. This page prints A4.';

/** An image warning in the page's words: images count from 1, as Options names them, and the line states the number only. */
export function diagnosticLine(d: Diagnostic, metrics: readonly ImageMetric[]): string {
  const metric = d.occurrenceId === null ? undefined : metrics.find((m) => m.occurrenceId === d.occurrenceId);
  if (!metric || (d.code !== 'LOW_IMAGE_PPI' && d.code !== 'IMAGE_PPI_BELOW_TARGET')) return d.message;
  const soft = `Image ${metric.occurrenceId + 1} may print soft (${Math.floor(metric.effectivePpiMilli / 1000)} ppi).`;
  return d.requiresAcknowledgement ? `${soft} Use Print anyway to print it.` : soft;
}

/** What a person reads for a failure: a line written for the page, or a plain fallback (the engine's own wording goes to the console). */
export function errorLine(error: { code: string; message: string }): string {
  if (/^[A-Z]/.test(error.message)) return error.message;
  console.error(`print error ${error.code}: ${error.message}`);
  return 'This could not be printed. Try again.';
}

export const doesNotFit = (paper: Paper, format: Format, pages: number) => `Does not fit ${paper} ${FORMAT_NAME[format]}. About ${plural(pages, 'more page')} needed.`;

/** "2 pens · 4,120 lines · about 38 min" */
export function plotSummary(pens: number, marks: number, ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const time = minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`;
  return `${plural(pens, 'pen')} · ${plural(marks, 'line')} · about ${time}`;
}

export const progressLine = (done: number, total: number) => (total > 1 && done > 0 ? `Laying out, ${done} of ${total}` : 'Laying out');
