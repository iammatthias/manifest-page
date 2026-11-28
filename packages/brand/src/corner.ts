/**
 * Floating controls step back while the person types, and return when they move the pointer, scroll,
 * press anywhere or move focus out of the writing. Stepped-back controls carry data-receded; kit.css fades
 * them on devices with a hover-capable pointer only, so a phone, where nothing moves a pointer while typing,
 * never loses its controls.
 *
 * Two controls never step back: one that holds keyboard focus, and one that shows a failure. A screen marks
 * a failure with data-keep on the control or anything inside it; an error notice (.mp-notice[data-tone=
 * "error"]) counts too.
 */
export type StepBackState = 'shown' | 'receded';

const CONTROLS = '.mp-corner-start, .mp-corner-end, .mp-pill-dock';
const KEPT = '[data-keep], .mp-notice[data-tone="error"]';
/** Pointer travel, in CSS px, that counts as the person reaching for the controls. */
const REACH = 6;

export function stepBack(writing: HTMLElement, onChange?: (state: StepBackState) => void): () => void {
  const doc = writing.ownerDocument;
  const win = doc.defaultView!;
  let state: StepBackState = 'shown';
  let pointer: { x: number; y: number } | null = null;
  let anchor: { x: number; y: number } | null = null;

  const controls = () => [...doc.querySelectorAll<HTMLElement>(CONTROLS)];
  const kept = (control: HTMLElement) => control.contains(doc.activeElement) || control.matches(KEPT) || control.querySelector(KEPT) !== null;
  const set = (next: StepBackState) => {
    for (const control of controls()) control.toggleAttribute('data-receded', next === 'receded' && !kept(control));
    if (next !== state) onChange?.(next);
    state = next;
  };

  const onInput = () => {
    anchor = pointer;
    set('receded');
  };
  const onPointermove = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (state === 'shown') return;
    if (anchor === null) anchor = pointer;
    if (Math.hypot(pointer.x - anchor.x, pointer.y - anchor.y) >= REACH) set('shown');
  };
  const show = () => {
    if (state === 'receded') set('shown');
  };
  const onFocusin = (event: FocusEvent) => {
    if (!writing.contains(event.target as Node)) show();
  };
  // A control can start failing while stepped back: show it at once.
  const observer = new win.MutationObserver(() => {
    if (state === 'receded') set('receded');
  });

  writing.addEventListener('input', onInput);
  win.addEventListener('pointermove', onPointermove, { passive: true });
  win.addEventListener('pointerdown', show, { passive: true });
  win.addEventListener('wheel', show, { passive: true });
  win.addEventListener('touchmove', show, { passive: true });
  doc.addEventListener('focusin', onFocusin);
  observer.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['data-keep', 'data-tone'], childList: true });
  return () => {
    writing.removeEventListener('input', onInput);
    win.removeEventListener('pointermove', onPointermove);
    win.removeEventListener('pointerdown', show);
    win.removeEventListener('wheel', show);
    win.removeEventListener('touchmove', show);
    doc.removeEventListener('focusin', onFocusin);
    observer.disconnect();
    for (const control of controls()) control.removeAttribute('data-receded');
  };
}
