/**
 * Crop controls, one per image occurrence (MP-PRT-013, MP-PRT-014): fit, focal point and zoom
 * as numbers, with a picture of the whole image and the part the plan keeps. Dragging on the
 * picture moves the focal point; the numbers are the accessible way to do the same thing.
 */
import { DEFAULT_PLACEMENT, type ImageMetric, type ImagePlacement } from '@manifest/print';
import type { Job } from '@manifest/print-browser';
import { choices, h, notice, numberField } from './dom';
import type { ImageUrls } from './stage';

export type CropHooks = { change(placement: ImagePlacement): void; reset(occurrenceId: number): void };

const pct = (millionths: number) => Math.round(millionths / 1000) / 10;
const toMillionths = (percent: number) => Math.round(percent * 10_000);

function editor(job: Job, metric: ImageMetric, placement: ImagePlacement, hooks: CropHooks, images: ImageUrls): HTMLElement {
  const set = (patch: Partial<ImagePlacement>) => hooks.change({ ...placement, ...patch });
  const src = images(job, metric.assetHash);
  const kept = h('div', { class: 'pp-crop-kept' });
  const { xMillionths: x, yMillionths: y, widthMillionths: w, heightMillionths: hh } = metric.crop;
  kept.style.setProperty('left', `${x / 10_000}%`);
  kept.style.setProperty('top', `${y / 10_000}%`);
  kept.style.setProperty('width', `${w / 10_000}%`);
  kept.style.setProperty('height', `${hh / 10_000}%`);
  const frame = h('div', { class: 'pp-crop-frame', 'aria-hidden': 'true' }, src ? h('img', { src, alt: '', draggable: 'false' }) : null, kept);
  frame.style.setProperty('aspect-ratio', `${metric.sourceWidthPx} / ${metric.sourceHeightPx}`);
  let dragging = false;
  const focusAt = (event: PointerEvent) => {
    const r = frame.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (event.clientX - r.left) / r.width));
    const fy = Math.min(1, Math.max(0, (event.clientY - r.top) / r.height));
    set({ focalXMillionths: Math.round(fx * 1_000_000), focalYMillionths: Math.round(fy * 1_000_000) });
  };
  frame.addEventListener('pointerdown', (event) => {
    dragging = true;
    frame.setPointerCapture(event.pointerId);
  });
  frame.addEventListener('pointerup', (event) => {
    if (dragging) focusAt(event);
    dragging = false;
  });

  const fit = choices<ImagePlacement['fit']>('Fit', `pp-fit-${metric.occurrenceId}`, [{ value: 'contain', label: 'Whole' }, { value: 'cover', label: 'Fill' }], (v) => set({ fit: v }));
  fit.set(placement.fit);
  const across = numberField('Focus across', { min: 0, max: 100, step: 0.1, unit: '%' }, (v) => set({ focalXMillionths: toMillionths(v) }));
  across.set(pct(placement.focalXMillionths));
  const down = numberField('Focus down', { min: 0, max: 100, step: 0.1, unit: '%' }, (v) => set({ focalYMillionths: toMillionths(v) }));
  down.set(pct(placement.focalYMillionths));
  const zoom = numberField('Zoom', { min: 100, max: 400, step: 1, unit: '%' }, (v) => set({ zoomMillionths: Math.round(v * 10_000) }));
  zoom.set(pct(placement.zoomMillionths));
  const reset = h('button', { type: 'button', class: 'mp-button mp-button-text' }, 'Reset crop');
  reset.addEventListener('click', () => hooks.reset(metric.occurrenceId));

  const ppi = Math.floor(metric.effectivePpiMilli / 1000);
  const quality =
    metric.quality === 'severe' ? notice('error', 'warning', `May print soft (${ppi} ppi).`) : metric.quality === 'warning' ? notice(null, 'warning', `May print soft (${ppi} ppi).`) : h('p', { class: 'mp-hint' }, `${ppi} ppi`);
  return h('section', { class: 'pp-crop pp-stack', 'aria-label': `Image ${metric.occurrenceId + 1}` }, h('p', { class: 'mp-label' }, `Image ${metric.occurrenceId + 1}`), frame, quality, fit.element, across.element, down.element, zoom.element, reset);
}

/** Editors for every placed image of `job`, using the recipe's settings or the defaults. */
export function cropEditors(job: Job, hooks: CropHooks, images: ImageUrls): HTMLElement[] {
  const recipe = job.preparation.recipe;
  if (!recipe) return [];
  return job.preparation.metrics.imageMetrics.map((metric) => {
    const placement = recipe.imagePlacements.find((p) => p.occurrenceId === metric.occurrenceId) ?? { occurrenceId: metric.occurrenceId, assetHash: metric.assetHash, ...DEFAULT_PLACEMENT };
    return editor(job, metric, placement, hooks, images);
  });
}
