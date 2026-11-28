/**
 * The stage: the one accepted layout, drawn large (MP-PRT-016). Three views of the same frozen
 * plan: the imposed sheet as it prints, the pages in reading order (the folded order), and the
 * plot as the pen will draw it, strokes at their physical width. Sheets are drawn through
 * print.preview and plots through plotter.preview, one item at a time.
 */
import { describePage, describeSheet, pageText, renderPage, renderSheet, toDom, type Job, type PlotJob, type PrintService } from '@manifest/print-browser';
import type { PlotterPage } from '@manifest/print';
import { errorLine } from './copy';
import { h, icon, s, segmented } from './dom';

export type ImageUrls = (job: Job, assetHash: string) => string | null;
export type View = 'sheet' | 'pages' | 'plot';

export type Stage = {
  /** The drawing area, which takes the free space. */
  element: HTMLElement;
  /** The view switch, the pager and zoom, under the drawing. */
  bar: HTMLElement;
  /** The edition's text by page, for screen readers and anyone who wants it (MP-PRT-021). */
  text: HTMLElement;
  view(): View;
  setView(view: View): void;
  show(job: Job): void;
  showPlot(plot: PlotJob | null): void;
  /** The plot could not be made: the stage says so instead of waiting. */
  plotUnavailable(): void;
  /** Marks what is shown as not current while a new plan is prepared. */
  stale(pending: boolean): void;
  clear(message: string): void;
  allowPlot(allowed: boolean): void;
  overlays(on: boolean): void;
};

export function createStage(service: PrintService, images: ImageUrls, onView: (view: View) => void): Stage {
  let job: Job | null = null;
  let plot: PlotJob | null = null;
  let plotFailed = false;
  let view: View = 'sheet';
  let offset = 0;
  let zoomed = false;
  let showOverlays = false;
  const hiddenPens = new Set<number>();

  const switcher = segmented<View>('View', 'pp-view', [['sheet', 'Sheet'], ['pages', 'Pages'], ['plot', 'Plot']], (v) => {
    view = v;
    offset = 0;
    onView(v);
    draw();
  });
  switcher.set(view);
  const prev = h('button', { type: 'button', class: 'mp-icon-button', 'aria-label': 'Previous', 'data-part': 'previous' }, icon('previous'));
  const next = h('button', { type: 'button', class: 'mp-icon-button', 'aria-label': 'Next', 'data-part': 'next' }, icon('next'));
  const position = h('span', { class: 'pp-position', 'aria-live': 'polite', 'data-part': 'position' });
  const pager = h('div', { class: 'pp-pager' }, prev, position, next);
  const zoom = h('button', { type: 'button', class: 'mp-icon-button', 'aria-label': 'Zoom in', 'aria-pressed': 'false', 'data-tip': 'Zoom', 'data-part': 'zoom' }, icon('zoom-in'));
  const pens = h('div', { class: 'pp-pens', role: 'group', 'aria-label': 'Pens shown', hidden: true });
  const bar = h('div', { class: 'pp-bar' }, switcher.element, pager, zoom);
  const canvas = h('div', { class: 'pp-canvas', 'data-part': 'stage', tabindex: 0, 'aria-label': 'Preview. Left and right arrow keys turn the page.' });
  const caption = h('p', { class: 'mp-visually-hidden', 'data-part': 'caption' });
  const element = h('section', { class: 'pp-stage', 'aria-label': 'Preview' }, canvas, pens, caption);
  const textList = h('ol', { class: 'pp-text-pages' });
  const text = h('div', {}, textList);

  const total = () => {
    if (view === 'plot') return plot?.plot.pages.length ?? 0;
    if (!job) return 0;
    return view === 'pages' ? job.plan.pages.length : job.plan.sheetSides.length;
  };
  const turn = (by: number) => {
    const n = total();
    if (n === 0) return;
    offset = Math.min(n - 1, Math.max(0, offset + by));
    draw();
  };
  prev.addEventListener('click', () => turn(-1));
  next.addEventListener('click', () => turn(1));
  canvas.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') turn(-1);
    else if (event.key === 'ArrowRight') turn(1);
    else return;
    event.preventDefault();
  });
  zoom.addEventListener('click', () => {
    zoomed = !zoomed;
    zoom.setAttribute('aria-pressed', String(zoomed));
    zoom.setAttribute('aria-label', zoomed ? 'Zoom out' : 'Zoom in');
    zoom.replaceChildren(icon(zoomed ? 'zoom-out' : 'zoom-in'));
    canvas.toggleAttribute('data-zoomed', zoomed);
  });

  const place = (svg: SVGElement, widthUm: number, heightUm: number) => {
    svg.classList.add('mp-paper', 'pp-paper');
    svg.style.setProperty('aspect-ratio', `${widthUm} / ${heightUm}`);
    canvas.style.setProperty('--pp-ratio', String(widthUm / heightUm));
    canvas.replaceChildren(svg);
  };

  function drawPlot() {
    if (!plot) {
      canvas.replaceChildren(h('p', { class: 'pp-empty' }, plotFailed ? 'No plot' : 'Preparing the plot'));
      position.textContent = '';
      return;
    }
    const recipe = plot.plot.recipe;
    const shown = recipe.penOrder.filter((id) => !hiddenPens.has(id));
    const result = service.plotterPreview({ plotterJobId: plot.id, penIds: shown.length ? shown : recipe.penOrder, offset, limit: 1 });
    if (!result.ok) {
      canvas.replaceChildren(h('p', { class: 'pp-empty' }, errorLine(result.error)));
      return;
    }
    const page = result.data.pages[0]!;
    const svg = plotSvg(page, recipe.paperColor, recipe.pens.filter((p) => shown.includes(p.penId)), recipe.penOrder);
    svg.setAttribute('aria-label', `Plot of sheet ${page.pageNumber}`);
    place(svg, page.widthUm, page.heightUm);
    position.textContent = `${offset + 1} of ${total()}`;
    caption.textContent = `Plot of sheet ${page.pageNumber}, ${page.marks.length} lines.`;
  }

  function draw() {
    pens.hidden = view !== 'plot' || !plot || plot.plot.recipe.pens.length < 2;
    if (view === 'plot') drawPlot();
    else if (job) {
      const result = service.preview({ printJobId: job.id, view: view === 'pages' ? 'reading' : 'imposed', offset, limit: 1 });
      if (!result.ok) {
        canvas.replaceChildren(h('p', { class: 'pp-empty' }, errorLine(result.error)));
        return;
      }
      const { data } = result;
      const ctx = { outlines: job.outlines, image: (hash: string) => images(job!, hash), idPrefix: `pv-${view}-${offset}`, overlays: showOverlays ? { sheetInsetUm: inset(job) } : null };
      if (view === 'sheet') {
        const side = data.sheetSides[0]!;
        const label = describeSheet(side, job.plan);
        const svg = toDom(renderSheet(side, new Map(data.pages.map((p) => [p.pageNumber, p])), ctx, label));
        place(svg, side.widthUm, side.heightUm);
        position.textContent = job.plan.format === 'booklet' ? `${side.sheetNumber} ${side.side} · ${offset + 1} of ${total()}` : `${offset + 1} of ${total()}`;
        caption.textContent = label;
      } else {
        const page = data.pages[0]!;
        const label = describePage(page);
        place(toDom(renderPage(page, ctx, label)), page.widthUm, page.heightUm);
        position.textContent = `Page ${page.pageNumber} of ${total()}`;
        caption.textContent = label;
      }
      canvas.dataset['layoutDigest'] = job.preparation.layoutDigest;
    }
    canvas.dataset['view'] = view;
    canvas.dataset['offset'] = String(offset);
    pager.hidden = total() < 2;
    prev.disabled = offset === 0;
    next.disabled = offset >= total() - 1;
  }

  function fillText() {
    if (!job) return;
    textList.replaceChildren(
      ...job.plan.pages.map((page) => {
        const { content } = pageText(page);
        return h('li', {}, h('p', { class: 'pp-text-head' }, describePage(page)), content ? h('p', {}, content) : null);
      }),
    );
  }

  function fillPens() {
    if (!plot) return pens.replaceChildren();
    const recipe = plot.plot.recipe;
    pens.replaceChildren(
      ...recipe.penOrder.map((id) => {
        const pen = recipe.pens.find((p) => p.penId === id)!;
        const b = h('button', { type: 'button', class: 'mp-button pp-pen', 'aria-pressed': String(!hiddenPens.has(id)) }, s('svg', { viewBox: '0 0 12 12', class: 'pp-swatch', 'aria-hidden': 'true' }, s('circle', { cx: 6, cy: 6, r: 5, fill: pen.color })), pen.label);
        b.addEventListener('click', () => {
          if (hiddenPens.has(id)) hiddenPens.delete(id);
          else if (recipe.penOrder.length - hiddenPens.size > 1) hiddenPens.add(id);
          fillPens();
          draw();
        });
        return b;
      }),
    );
  }

  return {
    element,
    bar,
    text,
    view: () => view,
    setView(v) {
      view = v;
      switcher.set(v);
      offset = 0;
      draw();
    },
    show(nextJob) {
      const sameShape = job && job.plan.format === nextJob.plan.format && job.plan.pages.length === nextJob.plan.pages.length;
      job = nextJob;
      if (!sameShape) offset = 0;
      if (view !== 'plot') offset = Math.min(offset, Math.max(0, total() - 1));
      draw();
      fillText();
    },
    showPlot(next) {
      plot = next;
      plotFailed = false;
      hiddenPens.clear();
      fillPens();
      if (view === 'plot') {
        offset = Math.min(offset, Math.max(0, total() - 1));
        draw();
      }
    },
    plotUnavailable() {
      plot = null;
      plotFailed = true;
      fillPens();
      if (view === 'plot') draw();
    },
    stale(pending) {
      element.toggleAttribute('aria-busy', pending);
      canvas.toggleAttribute('data-stale', pending);
    },
    clear(message) {
      job = null;
      canvas.replaceChildren(h('p', { class: 'pp-empty' }, message));
      position.textContent = '';
      caption.textContent = '';
      textList.replaceChildren();
      pager.hidden = true;
      delete canvas.dataset['layoutDigest'];
    },
    allowPlot(allowed) {
      switcher.show('plot', allowed);
      if (!allowed && view === 'plot') {
        view = 'sheet';
        switcher.set(view);
        onView(view);
      }
    },
    overlays(on) {
      showOverlays = on;
      draw();
    },
  };
}

const inset = (job: Job) => job.preparation.recipe?.sheetInsetUm ?? job.preparation.proofSettings?.sheetInsetUm ?? 5_000;

/** A plot page as the pen draws it: the paper colour, then each pen's marks at the pen's own width. */
function plotSvg(page: PlotterPage, paperColor: string, pens: readonly { penId: number; color: string; widthUm: number }[], order: readonly number[]): SVGElement {
  const layers = order.flatMap((id) => {
    const pen = pens.find((p) => p.penId === id);
    if (!pen) return [];
    const d = page.marks
      .filter((m) => m.penId === id)
      .map((m) => (m.kind === 'stipple' ? [m.from, m.to] : m.points).map((p, i) => `${i === 0 ? 'M' : 'L'}${p.xUm} ${p.yUm}`).join(''))
      .join('');
    return d ? [s('path', { d, fill: 'none', stroke: pen.color, 'stroke-width': pen.widthUm, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-pen': id })] : [];
  });
  return s(
    'svg',
    { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${page.widthUm} ${page.heightUm}`, width: `${page.widthUm / 1000}mm`, height: `${page.heightUm / 1000}mm`, role: 'img', 'data-plot': page.pageNumber },
    s('rect', { x: 0, y: 0, width: page.widthUm, height: page.heightUm, fill: paperColor }),
    ...layers,
  );
}
