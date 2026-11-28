/**
 * Options: everything past the one-tap path, in one kit dialog (a sheet on phones, a side panel
 * on wide screens). Format, style and marks first; the plotter, images and the rarer
 * settings each behind one disclosure. Every change goes straight back to the page, which lays
 * out a new plan while the panel stays open.
 */
import { clearFieldError, setFieldError } from '@manifest/brand';
import { PRINT_POLICY, defaultBodyMilliPt, type Format, type StyleId } from '@manifest/print';
import type { Job } from '@manifest/print-browser';
import { FORMAT_NAME, STYLE_NAME } from './copy';
import { cropEditors, type CropHooks } from './crop';
import { choices, disclosure, h, icon, numberField, toggle } from './dom';
import { formatFigure, lettersFigure, penWidthFigure, swatchFigure } from './figures';
import type { ImageUrls } from './stage';

/** An entry's own page prints on A4 only (factory/amendments.md, 2026-11-22): the page has no paper setting. */
export const PAPER = 'A4';

export type Settings = {
  format: Format;
  style: StyleId;
  bodyMilliPt: number | null;
  showGuides: boolean;
  showPageNumbers: boolean;
  includeColophon: boolean;
  sheetInsetUm: number;
  panelMarginUm: number | null;
  overlays: boolean;
};

export type Palette = 'black' | 'black-red' | 'black-blue';
export type PlotSettings = {
  palette: Palette;
  widthUm: number;
  letters: 'outline' | 'filled';
  paper: 'white' | 'cream';
  registration: boolean;
  perPen: boolean;
  algorithm: 'floyd-steinberg-serpentine' | 'ordered';
  mark: 'hatch' | 'stipple';
};

export const PALETTES: Record<Palette, { label: string; pens: { label: string; color: string }[] }> = {
  black: { label: 'Black', pens: [{ label: 'Black', color: '#000000' }] },
  'black-red': { label: 'Black, red', pens: [{ label: 'Black', color: '#000000' }, { label: 'Red', color: '#C8102E' }] },
  'black-blue': { label: 'Black, blue', pens: [{ label: 'Black', color: '#000000' }, { label: 'Blue', color: '#1F4E9E' }] },
};
export const PAPER_COLORS: Record<PlotSettings['paper'], string> = { white: '#FFFFFF', cream: '#F3EAD3' };
const PEN_WIDTHS = [100, 300, 500, 800] as const;

export type OptionsHooks = {
  change(patch: Partial<Settings>): void;
  changePlot(patch: Partial<PlotSettings>): void;
  /** Reads a settings file. Resolves with the line to show next to the button when it is refused, else null. */
  openRecipe(file: File): Promise<string | null>;
  crop: CropHooks;
  images: ImageUrls;
};

export function createOptions(hooks: OptionsHooks) {
  const format = choices<Format>('Format', 'pp-format', (['mini8', 'booklet', 'reading'] as const).map((f) => ({ value: f, label: FORMAT_NAME[f], figure: formatFigure(f) })), (v) => hooks.change({ format: v, panelMarginUm: null }));
  const style = choices<StyleId>('Style', 'pp-style', (['literary', 'dispatch', 'gallery'] as const).map((id) => ({ value: id, label: STYLE_NAME[id] })), (v) => hooks.change({ style: v }));
  const guides = toggle('Fold and cut marks', (on) => hooks.change({ showGuides: on }));

  const palette = choices<Palette>('Pens', 'pp-pens', (Object.keys(PALETTES) as Palette[]).map((p) => ({ value: p, label: PALETTES[p].label, figure: swatchFigure(PALETTES[p].pens.map((x) => x.color)) })), (v) => hooks.changePlot({ palette: v }));
  const width = choices<string>('Pen width', 'pp-pen-width', PEN_WIDTHS.map((w) => ({ value: String(w), label: `${w / 1000} mm`, figure: penWidthFigure(w) })), (v) => hooks.changePlot({ widthUm: Number(v) }));
  const letters = choices<PlotSettings['letters']>('Letters', 'pp-letters', [{ value: 'outline', label: 'Outline', figure: lettersFigure(false) }, { value: 'filled', label: 'Filled', figure: lettersFigure(true) }], (v) => hooks.changePlot({ letters: v }));
  const plotPaper = choices<PlotSettings['paper']>('Paper color', 'pp-plot-paper', [{ value: 'white', label: 'White', figure: swatchFigure([PAPER_COLORS.white]) }, { value: 'cream', label: 'Cream', figure: swatchFigure([PAPER_COLORS.cream]) }], (v) => hooks.changePlot({ paper: v }));
  const registration = toggle('Registration marks', (on) => hooks.changePlot({ registration: on }));
  const perPen = toggle('One file per pen', (on) => hooks.changePlot({ perPen: on }));
  const method = choices<PlotSettings['algorithm']>('Image shading', 'pp-dither', [{ value: 'floyd-steinberg-serpentine', label: 'Diffusion' }, { value: 'ordered', label: 'Pattern' }], (v) => hooks.changePlot({ algorithm: v }));
  const mark = choices<PlotSettings['mark']>('Image marks', 'pp-mark', [{ value: 'hatch', label: 'Lines' }, { value: 'stipple', label: 'Dots' }], (v) => hooks.changePlot({ mark: v }));
  const imagePlot = h('div', { class: 'pp-stack', hidden: true }, method.element, mark.element);
  const plotter = disclosure('Plotter', h('div', { class: 'pp-stack' }, palette.element, width.element, letters.element, plotPaper.element, imagePlot, registration.element, perPen.element));
  plotter.dataset['part'] = 'plotter-options';

  const imagesBox = h('div', { class: 'pp-stack' });
  const images = disclosure('Images', imagesBox);
  images.hidden = true;

  const body = numberField('Text size', { min: 9, max: 24, step: 0.25, unit: 'pt' }, (v) => hooks.change({ bodyMilliPt: Math.round(v * 4) * 250 }));
  const inset = numberField('Printer margin', { min: 0, max: 30, step: 0.5, unit: 'mm' }, (v) => hooks.change({ sheetInsetUm: Math.round(v * 1000) }));
  const margin = numberField('Page margin', { min: 0, max: 40, step: 0.5, unit: 'mm' }, (v) => hooks.change({ panelMarginUm: Math.round(v * 1000) }));
  const marginWarning = h('p', { class: 'mp-hint', hidden: true }, 'Below the default margins, test on your printer first.');
  const folios = toggle('Page numbers', (on) => hooks.change({ showPageNumbers: on }));
  const colophon = toggle('Colophon', (on) => hooks.change({ includeColophon: on }));
  const overlays = toggle('Safe areas', (on) => hooks.change({ overlays: on }));
  const file = h('input', { type: 'file', accept: '.manifest-print,application/json', class: 'mp-file-input', tabindex: -1, 'aria-hidden': 'true' });
  const open = h('button', { type: 'button', class: 'mp-button', 'data-part': 'open-recipe' }, icon('open'), 'Open settings file');
  open.addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    clearFieldError(open);
    void hooks.openRecipe(f).then((refusal) => {
      if (refusal) setFieldError(open, refusal, { focus: false });
    });
  });
  const textPages = h('div', {});
  const more = disclosure('More', h('div', { class: 'pp-stack' }, body.element, inset.element, margin.element, marginWarning, folios.element, colophon.element, overlays.element, h('div', {}, open, file), disclosure('Text by page', textPages)));

  const close = h('button', { type: 'button', class: 'mp-icon-button mp-dialog-close', 'aria-label': 'Close' }, icon('close'));
  const dialog = h(
    'dialog',
    { class: 'mp-dialog pp-options', 'data-size': 'side', 'aria-labelledby': 'pp-options-title', 'data-part': 'options' },
    h('h2', { class: 'mp-dialog-title', id: 'pp-options-title' }, 'Options'),
    h('div', { class: 'mp-dialog-body pp-stack' }, format.element, style.element, guides.element, plotter, images, more),
    close,
  );
  // The panel is not modal: Export, Print and the sheet stay usable while the options change. A modal
  // dialog would make them inert, so this one closes itself on Escape and returns focus (what the
  // platform does only for a modal one).
  let opener: HTMLElement | null = null;
  const closeOptions = () => dialog.close();
  close.addEventListener('click', closeOptions);
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    closeOptions();
  });
  dialog.addEventListener('close', () => {
    if (opener?.isConnected) opener.focus();
  });
  dialog.setAttribute('tabindex', '-1');

  return {
    dialog,
    /** Opens the panel beside the sheet, or closes it when it is open. */
    toggle(from: HTMLElement) {
      if (dialog.open) return closeOptions();
      opener = from;
      dialog.show();
      dialog.focus();
    },
    /** The edition's text by page lives inside More; the stage fills it. */
    textSlot: textPages,
    sync(s: Settings, p: PlotSettings, job: Job | null) {
      format.set(s.format);
      style.set(s.style);
      guides.input.checked = s.showGuides;
      palette.set(p.palette);
      width.set(String(p.widthUm));
      letters.set(p.letters);
      plotPaper.set(p.paper);
      registration.input.checked = p.registration;
      perPen.input.checked = p.perPen;
      method.set(p.algorithm);
      mark.set(p.mark);
      body.set((s.bodyMilliPt ?? defaultBodyMilliPt(PAPER, s.format)) / 1000);
      inset.set(s.sheetInsetUm / 1000);
      const panelMargin = s.panelMarginUm ?? PRINT_POLICY.defaultPanelMarginUm[s.format];
      margin.set(panelMargin / 1000);
      marginWarning.hidden = s.sheetInsetUm >= PRINT_POLICY.defaultSheetInsetUm && panelMargin >= PRINT_POLICY.defaultPanelMarginUm[s.format];
      folios.input.checked = s.showPageNumbers;
      colophon.input.checked = s.includeColophon;
      overlays.input.checked = s.overlays;
      const editors = job ? cropEditors(job, hooks.crop, hooks.images) : [];
      imagesBox.replaceChildren(...editors);
      images.hidden = editors.length === 0;
      imagePlot.hidden = editors.length === 0;
    },
  };
}
