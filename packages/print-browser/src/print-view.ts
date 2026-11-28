/**
 * The native print view (MP-PRT-017): one element per physical sheet side (or reading page),
 * each the exact paper size, drawn from the frozen plan. print.css hides everything else when
 * printing and names one `@page` rule per paper size and orientation, with zero margins, so
 * the browser is asked for exactly the plan's sheet and does no scaling of its own.
 *
 * The view is built before the print button is pressed, so `print()` runs synchronously inside
 * the click that requested it.
 */
import { sheetSize, type PreviewView } from '@manifest/print';
import { describeSheet } from './describe';
import { renderPage, renderSheet, toDom, type RenderContext } from './render';
import type { Job } from './service';

/** The `@page` name print.css defines for a sheet: a4-landscape, a3-portrait and so on. */
export function pageName(job: Pick<Job, 'plan'>): string {
  const size = sheetSize(job.plan.paper, job.plan.format);
  return `${job.plan.paper.toLowerCase()}-${size.widthUm > size.heightUm ? 'landscape' : 'portrait'}`;
}

/** Whether this browser applies named `@page` rules; without them the paper size must be set by hand. */
export const namedPagesSupported = () => typeof CSS !== 'undefined' && CSS.supports('page', 'a4-landscape');

/** Builds the print output for `job` into `container`, replacing what was there. */
export function buildPrintView(container: HTMLElement, job: Job, view: PreviewView, image: RenderContext['image']): void {
  // Each SVG defines its own glyphs, and element IDs are global to the document: one prefix per sheet.
  const ctx = (i: number): RenderContext => ({ outlines: job.outlines, image, idPrefix: `print-${job.id.slice(0, 8)}-${i}`, overlays: null });
  const pages = new Map(job.plan.pages.map((p) => [p.pageNumber, p]));
  const doc = container.ownerDocument;
  const sheets =
    view === 'reading'
      ? job.plan.pages.map((p, i) => renderPage(p, ctx(i), `Page ${p.pageNumber}`))
      : job.plan.sheetSides.map((side, i) => renderSheet(side, pages, ctx(i), describeSheet(side, job.plan)));
  const name = pageName(job);
  container.replaceChildren(
    ...sheets.map((svg) => {
      const sheet = doc.createElement('div');
      sheet.className = `mp-print-sheet mp-page-${name}`;
      sheet.appendChild(toDom(svg, doc));
      return sheet;
    }),
  );
  container.dataset['printJob'] = job.id;
  container.dataset['printView'] = view;
}
