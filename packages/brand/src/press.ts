/*
 * A press under a finger. A mouse and the keyboard show a press through :active. iOS Safari applies
 * :active to a tap only on a page that listens for touches, and a short tap can end before any browser
 * paints it, so a touch or a pen sets data-pressed on the control instead; depth.css reads it beside
 * :active. One passive listener per event on the document, so it delays no tap and no scroll.
 * While it runs the root carries data-press; a page without it (a document, which carries no script)
 * keeps Safari's own tap highlight on a button instead (buttons.css).
 */

/** The parts that show a press (depth.css, buttons.css). */
const PRESSABLE = '.mp-button, .mp-corner-button, .mp-corner-control, .mp-tool, .mp-icon-button, .mp-pill-button, .mp-choice';
const UNAVAILABLE = ':disabled, [aria-disabled="true"]';
const LISTENING = { passive: true, capture: true } as const;

/**
 * Marks the control under a touch or a pen with data-pressed until the pointer lifts or the browser
 * takes the touch for a scroll (pointercancel). Call it once per page. Returns a function that stops it.
 */
export function showPress(doc: Document): () => void {
  let pressed: Element | null = null;
  const release = () => {
    pressed?.removeAttribute('data-pressed');
    pressed = null;
  };
  const press = (event: Event) => {
    release();
    const { pointerType, isPrimary, target } = event as PointerEvent;
    if (pointerType === 'mouse' || !isPrimary) return;
    const control = (target as Element | null)?.closest?.(PRESSABLE);
    if (!control || control.matches(UNAVAILABLE)) return;
    control.setAttribute('data-pressed', '');
    pressed = control;
  };
  const root = doc.documentElement;
  root.setAttribute('data-press', '');
  doc.addEventListener('pointerdown', press, LISTENING);
  doc.addEventListener('pointerup', release, LISTENING);
  doc.addEventListener('pointercancel', release, LISTENING);
  return () => {
    release();
    root.removeAttribute('data-press');
    doc.removeEventListener('pointerdown', press, LISTENING);
    doc.removeEventListener('pointerup', release, LISTENING);
    doc.removeEventListener('pointercancel', release, LISTENING);
  };
}
