/**
 * Drawing a treated image (DESIGN.md MP2-171) into the page under the strict content policy: a
 * canvas whose pixels come from `paint` in @manifest/content, sized to the device pixels it shows
 * at, with no style attribute and no injected style. Its colours are the computed `color`,
 * `background-color` and `text-decoration-color` of the canvas, which the stylesheets set from the
 * publication's tokens (or Studio's ink and ground on the writing page), so the canvas follows the
 * reader's light or dark display and is drawn again whenever those change or its width does.
 */
import type { Accent } from '@manifest/content';
import type { Drawable, Gray, Ink, Rgb } from '@manifest/content/treatments';

// The drawing code loads with the first treated image, so a page without one never pays for it.
type Arithmetic = typeof import('@manifest/content/treatments');
let arithmetic: Arithmetic | null = null;
const loading = async (): Promise<Arithmetic> => (arithmetic ??= await import('@manifest/content/treatments'));

import { whileOnPage, type CanvasTreatment } from './canvas';

const drawableOf = (treatment: CanvasTreatment): Drawable => (treatment.kind === 'dither' ? { kind: 'dither', tones: treatment.tones } : { kind: treatment.kind });

type Drawn = { canvas: HTMLCanvasElement; drawable: Drawable; gray: Gray | null; key: string };
const live = new Set<Drawn>();
const byCanvas = new WeakMap<HTMLCanvasElement, Drawn>();

/**
 * The mark and ground the canvas's computed style gives. The stylesheet hands over the accent as marks
 * show it on this ground (already 3:1 or more); outside a publication, or when a colour arrives that
 * is not, the mark is ink.
 */
export function inkOf(style: { color: string; backgroundColor: string; textDecorationColor: string }, { rgbOf, hexOf, contrastRatio, MARK_MINIMUM_CONTRAST }: Arithmetic = arithmetic!): Ink {
  const ground = rgbOf(style.backgroundColor) ?? [255, 255, 255];
  const ink = rgbOf(style.color) ?? [0, 0, 0];
  const accent = rgbOf(style.textDecorationColor) ?? ink;
  const usable = contrastRatio(hexOf(accent) as Accent, hexOf(ground) as Accent) >= MARK_MINIMUM_CONTRAST;
  return { mark: (usable ? accent : ink) as Rgb, ground: ground as Rgb };
}

function draw(drawn: Drawn) {
  const { canvas, gray } = drawn;
  if (!gray || !canvas.isConnected || !arithmetic) return;
  const view = canvas.ownerDocument.defaultView;
  if (!view) return;
  const ratio = view.devicePixelRatio || 1;
  let width: number;
  if (drawn.drawable.kind === 'dither') {
    // A bitmap is drawn at a whole number of device pixels per stored pixel, never in between, which
    // would beat against an ordered pattern: as wide as the column allows, narrower when it must.
    // The column. In a publication it is less when the window is short: no picture there is taller than 70% of it.
    const cap = canvas.closest('.mp-pub') ? (PICTURE_WINDOW_SHARE * view.innerHeight * gray.width) / gray.height || Infinity : Infinity;
    const column = Math.min((canvas.parentElement ?? canvas).getBoundingClientRect().width, cap);
    if (column <= 0) return;
    // Narrower than the bitmap: drawn at the column's own device pixels, nearest neighbour, so the
    // browser never resamples (and blends) it.
    const device = Math.floor(column * ratio);
    const scale = Math.floor(device / gray.width);
    width = scale >= 1 ? gray.width * scale : device;
    canvas.style.setProperty('width', `${width / ratio}px`);
  } else {
    const css = canvas.getBoundingClientRect().width;
    if (css <= 0) return;
    width = Math.max(1, Math.round(css * ratio));
  }
  const height = Math.max(1, Math.round((width * gray.height) / gray.width));
  const ink = inkOf(view.getComputedStyle(canvas));
  const key = `${width}x${height} ${ink.mark.join()} ${ink.ground.join()}`;
  if (key === drawn.key) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  drawn.key = key;
  canvas.width = width;
  canvas.height = height;
  const image = context.createImageData(width, height);
  image.data.set(arithmetic.paint(drawn.drawable, gray, width, height, ink));
  context.putImageData(image, 0, 0);
}

/** A picture is never taller than this share of the window (publication.css holds the same number for pictures it sizes). */
const PICTURE_WINDOW_SHARE = 0.7;

let held = false;
/**
 * While a colour is being dragged, the sheet's colours follow every frame and the pictures wait:
 * hold them, and release when the drag rests. Releasing draws them once in the colours that stand.
 */
export function holdTreated(hold: boolean, view: Window = globalThis as unknown as Window) {
  held = hold;
  if (!hold) redrawTreated(view);
}

let scheduled = false;
/** Draws every treated image on the page again where its size or colours changed, once per frame. */
export function redrawTreated(view: Window = globalThis as unknown as Window) {
  if (scheduled || held) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    for (const drawn of live) {
      if (drawn.canvas.isConnected) draw(drawn);
      else if (drawn.gray) live.delete(drawn);
    }
  };
  if (typeof view.requestAnimationFrame === 'function') view.requestAnimationFrame(run);
  else run();
}

const watched = new WeakSet<Document>();
/** Colours change with the reader's display, the publication's look and the system's settings: watch all three once per document. */
function watch(doc: Document) {
  if (watched.has(doc)) return;
  watched.add(doc);
  const view = doc.defaultView;
  if (!view) return;
  const redraw = () => redrawTreated(view);
  if (typeof view.MutationObserver === 'function') {
    new view.MutationObserver(redraw).observe(doc.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-palette', 'data-theme', 'data-contrast', 'data-color-mode', 'data-accent', 'style', 'class'],
    });
  }
  for (const query of ['(prefers-color-scheme: dark)', '(prefers-contrast: more)', '(forced-colors: active)']) view.matchMedia?.(query).addEventListener?.('change', redraw);
  view.addEventListener('resize', redraw);
}

/** The gray pixels of a verified image, through an image element (the policy allows `blob:` images) and a canvas of its own size. */
async function grayOf(doc: Document, url: string): Promise<Gray | null> {
  const image = doc.createElement('img');
  image.src = url;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const canvas = doc.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || canvas.width === 0) return null;
  context.drawImage(image, 0, 0);
  const { lightnessOf } = await loading();
  return lightnessOf(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

/** Starts drawing `canvas` (made by canvas.ts) from the verified image at `url`, and keeps it drawn. */
export function attachTreated(canvas: HTMLCanvasElement, url: string, treatment: CanvasTreatment) {
  const doc = canvas.ownerDocument;
  const drawn: Drawn = { canvas, drawable: drawableOf(treatment), gray: null, key: '' };
  live.add(drawn);
  byCanvas.set(canvas, drawn);
  // Its shape, for the stylesheet: a picture taller than 70% of the window is narrower, not cropped.
  const [width, height] = [Number(canvas.getAttribute('width')), Number(canvas.getAttribute('height'))];
  if (width > 0 && height > 0) canvas.style.setProperty('--ar', String(width / height));
  watch(doc);
  const view = doc.defaultView;
  // A resize draws at the next frame, not inside the observer's own delivery: drawing sets a bitmap's width,
  // and a size changed there makes the browser report a ResizeObserver loop (seen in WebKit's console when a
  // window with a dithered picture is resized). The next-frame pass also waits while a dragged colour holds the pictures.
  if (view && typeof view.ResizeObserver === 'function') new view.ResizeObserver(() => redrawTreated(view)).observe(canvas);
  void whileOnPage(doc, () => grayOf(doc, url), (gray) => {
    drawn.gray = gray;
    draw(drawn);
  });
}

/** For tests and print: draw now rather than at the next frame. */
export function drawNow(canvas: HTMLCanvasElement) {
  const drawn = byCanvas.get(canvas);
  if (drawn) draw(drawn);
}
