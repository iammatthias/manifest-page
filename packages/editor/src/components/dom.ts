// Small DOM helpers. Styles are set through the CSSOM only: the host CSP forbids style attributes.
import { type Band, clearBand } from '@manifest/brand';

/** The least room ProseMirror keeps between the caret and the edge of the window. */
const EDGE = 5;

/**
 * A clear band (rows of the visual viewport that no floating control covers) as ProseMirror's top and
 * bottom scroll margins. ProseMirror compares the caret's client box, which is measured from the layout
 * viewport, with a window that runs from 0 to the visual viewport's height. Once iOS has panned the
 * visual viewport by `offsetTop` the two differ by that much, so the pan is added at the top and taken
 * off at the bottom. The bottom margin may be negative: the rows that show then end below ProseMirror's window.
 */
export function scrollEdgesFor(clear: Band, visual: { offsetTop: number; height: number }): { top: number; bottom: number } {
  return {
    top: Math.max(EDGE, clear.top) + visual.offsetTop,
    bottom: Math.max(EDGE, visual.height - clear.bottom) - visual.offsetTop,
  };
}

/**
 * How much of the window the floating controls cover, for ProseMirror's scrollMargin and scrollThreshold,
 * so typing keeps the caret clear of them. Read live at each scroll, because the on-screen keyboard and a
 * notice under the corner change the answer.
 */
export function obscuredEdges() {
  const edges = () => scrollEdgesFor(clearBand(window), window.visualViewport ?? { offsetTop: 0, height: window.innerHeight });
  return {
    left: EDGE,
    right: EDGE,
    get top() {
      return edges().top;
    },
    get bottom() {
      return edges().bottom;
    },
  };
}

/**
 * Sizes a textarea to its content. The parent keeps its height while the field is measured, so the
 * page never gets shorter for a moment and the scroll position is not clamped.
 */
export function fitHeight(field: HTMLTextAreaElement, extra = 0): void {
  const holder = field.parentElement;
  holder?.style.setProperty('min-height', `${holder.offsetHeight}px`);
  field.style.setProperty('height', 'auto');
  field.style.setProperty('height', `${field.scrollHeight + extra}px`);
  holder?.style.removeProperty('min-height');
}

/** Saves `text` as a file the browser downloads. */
export function download(text: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file name from a title: letters and digits joined by hyphens. */
export function fileNameOf(title: string, fallback: string, extension: string): string {
  const slug = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60);
  return `${slug || fallback}.${extension}`;
}

/** Asks the writer for one file, or null when they cancel. */
export function chooseFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}
