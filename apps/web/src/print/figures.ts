/**
 * The page's own line drawings: small figures for the choice cards and one drawing per folding
 * step. Plain strokes in currentColor on fixed grids, built as elements (no markup is parsed).
 */
import type { FoldingStep, Format } from '@manifest/print';
import { s } from './dom';

const figure = (viewBox: string, ...children: SVGElement[]) =>
  s('svg', { class: 'mp-choice-figure', viewBox, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' }, ...children);
const rect = (x: number, y: number, w: number, h: number, extra: Record<string, string | number> = {}) => s('rect', { x, y, width: w, height: h, rx: 1, ...extra });
const line = (x1: number, y1: number, x2: number, y2: number, extra: Record<string, string | number> = {}) => s('line', { x1, y1, x2, y2, ...extra });
const dashed = { 'stroke-dasharray': '2 2', 'stroke-width': 1 };

export function formatFigure(format: Format): SVGElement {
  switch (format) {
    case 'mini8':
      return figure('0 0 60 36', rect(13, 6, 34, 24), line(21.5, 6, 21.5, 30, dashed), line(30, 6, 30, 30, dashed), line(38.5, 6, 38.5, 30, dashed), line(13, 18, 47, 18, dashed), line(21.5, 18, 38.5, 18));
    case 'booklet':
      return figure('0 0 60 36', s('path', { d: 'M30 9C25 6 18 6 12 7v22c6-1 13-1 18 2c5-3 12-3 18-2V7c-6-1-13-1-18 2z' }), line(30, 9, 30, 31));
    case 'reading':
      return figure('0 0 60 36', rect(26, 4, 17, 24), rect(20, 8, 17, 24, { class: 'pp-figure-paper' }));
  }
}

export function swatchFigure(colors: readonly string[]): SVGElement {
  const start = 30 - (colors.length - 1) * 7;
  return figure('0 0 60 36', ...colors.map((c, i) => s('circle', { cx: start + i * 14, cy: 18, r: 6, fill: c, class: 'pp-figure-swatch' })));
}

export function penWidthFigure(widthUm: number): SVGElement {
  return figure('0 0 60 36', line(12, 18, 48, 18, { 'stroke-width': Math.max(0.75, widthUm / 200) }));
}

export function lettersFigure(filled: boolean): SVGElement {
  const d = 'M22 29L30 7l8 22M25.5 21h9';
  return filled ? figure('0 0 60 36', s('path', { d, 'stroke-width': 4 })) : figure('0 0 60 36', s('path', { d, 'stroke-width': 4 }), s('path', { d, 'stroke-width': 2, class: 'pp-figure-hollow' }));
}

/** One drawing per folding step, on a 160 × 110 grid with the sheet in the middle. */
export function stepDrawing(step: FoldingStep | 'printer' | 'test'): SVGElement {
  const art = (...children: SVGElement[]) =>
    s('svg', { class: 'pp-step-art', viewBox: '0 0 160 110', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' }, ...children);
  const sheet = () => rect(20, 13, 120, 84);
  const quarters = (y1 = 13, y2 = 97) => [50, 80, 110].map((x) => line(x, y1, x, y2, dashed));
  if (step === 'printer') {
    return art(s('path', { d: 'M48 40V20h64v20M48 76H36a6 6 0 0 1-6-6V46a6 6 0 0 1 6-6h88a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6h-12' }), rect(48, 60, 64, 34));
  }
  if (step === 'test') {
    const ticks = Array.from({ length: 11 }, (_, i) => line(30 + i * 10, 62, 30 + i * 10, i % 5 === 0 ? 50 : 56));
    return art(sheet(), line(30, 62, 130, 62), ...ticks);
  }
  switch (step.action) {
    case 'crease':
      return step.guide === 'vertical-quarters' ? art(sheet(), ...quarters()) : art(sheet(), line(20, 55, 140, 55, dashed));
    case 'cut':
      return art(sheet(), ...quarters(), line(20, 55, 50, 55, dashed), line(110, 55, 140, 55, dashed), line(50, 55, 110, 55, { 'stroke-width': 2.5 }));
    case 'fold':
      return step.guide === 'horizontal-center'
        ? art(rect(20, 34, 120, 42), ...quarters(34, 76), line(50, 55, 110, 55, { 'stroke-width': 2.5 }))
        : art(rect(20, 13, 120, 84), line(80, 13, 80, 97, dashed), s('path', { d: 'M112 40c-8-10-24-10-32 0M80 40l-2-7M80 40l7-1' }));
    case 'open-slit':
      return art(s('path', { d: 'M80 18L98 55 80 92 62 55z' }), line(30, 55, 62, 55), line(98, 55, 130, 55), line(30, 45, 30, 65), line(130, 45, 130, 65));
    case 'close-booklet':
    {
      const one = s('text', { x: 82, y: 62, 'font-size': 18, 'text-anchor': 'middle', fill: 'currentColor', stroke: 'none' });
      one.textContent = '1';
      return art(rect(60, 20, 40, 70), line(64, 20, 64, 90, dashed), one);
    }
    case 'stack-sheets':
      return art(rect(32, 25, 104, 72), rect(26, 19, 104, 72, { class: 'pp-figure-paper' }), rect(20, 13, 104, 72, { class: 'pp-figure-paper' }));
  }
}
