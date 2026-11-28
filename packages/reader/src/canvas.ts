/**
 * The canvas a treated image is drawn on (DESIGN.md MP2-171), made at once so the page keeps its
 * place; the drawing code (treated.ts) arrives with the first one.
 */
import type { Treatment } from '@manifest/protocol';

export type CanvasTreatment = Exclude<Treatment, { kind: 'photo' }>;

/**
 * A canvas that draws the verified image at `url` in its treatment, named by `alt`. Its width and
 * height attributes reserve the stored aspect until it is drawn at the width it shows at.
 */
export function treatedCanvas(doc: Document, url: string, size: { width: number; height: number }, treatment: CanvasTreatment, alt: string): HTMLCanvasElement {
  const canvas = doc.createElement('canvas');
  canvas.setAttribute('class', `mp-treated mp-treated-${treatment.kind}`);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', alt);
  canvas.setAttribute('width', String(size.width));
  canvas.setAttribute('height', String(size.height));
  void whileOnPage(doc, () => import('./treated'), ({ attachTreated }) => attachTreated(canvas, url, treatment));
  return canvas;
}

const leaving = new WeakSet<Document>();
const tracked = new WeakSet<Document>();
function track(doc: Document) {
  const view = doc.defaultView;
  if (!view || tracked.has(doc)) return;
  tracked.add(doc);
  const leave = () => leaving.add(doc);
  view.addEventListener('beforeunload', leave);
  view.addEventListener('pagehide', leave);
}

/**
 * Runs `use` with what `load` gives, for a picture on `doc`. Leaving the page cancels the loads it
 * started, and WebKit rejects a cancelled import(): once the page is being left, a failed load is
 * not an error. Any other failure is reported as it was, and the canvas keeps its reserved box.
 */
export function whileOnPage<T>(doc: Document, load: () => Promise<T>, use: (loaded: T) => void): Promise<void> {
  track(doc);
  return load().then(use, (error: unknown) => {
    if (!leaving.has(doc)) throw error;
  });
}

/**
 * While a colour is being dragged, pictures wait and only the sheet's colours follow; releasing
 * draws them once in the colours that stand. With no treated image on the page there is nothing to hold.
 */
export const holdTreated = (hold: boolean): void => void import('./treated').then((treated) => treated.holdTreated(hold));
