/**
 * Floating parts and the on-screen keyboard (MP-EDT-012).
 *
 * iOS keeps the layout viewport and moves the visual one: the keyboard shortens the visual viewport, and
 * the browser pans it down the layout viewport to show the caret. Fixed parts are laid out against the
 * layout viewport, so the page has to move them itself. This module turns what the page can read into
 * where the parts go (placeFloats), waits for the keyboard to finish moving before it writes anything
 * (followKeyboard), and puts the page back where the writer had it when the browser's pan was not needed
 * (restingScroll). The first two are pure: numbers in, positions out.
 */

/** What a page can read about its two viewports, in CSS px. */
export type ViewportReading = {
  /** The layout viewport's height: what `position: fixed; bottom: 0` is measured against. */
  layoutHeight: number;
  /** How far the visual viewport has been panned down the layout viewport. */
  visualTop: number;
  visualHeight: number;
  /** Pinch zoom: 1 when the page is not zoomed. */
  scale: number;
  /**
   * The height the browser's own bars take from the visual viewport with no keyboard up, as last seen
   * while no text field had focus. iOS 26 reports a layout viewport that runs under its floating bar.
   */
  bars: number;
  /** A text field has focus. Without one there is no keyboard, whatever the heights say. */
  editing: boolean;
};

export type KeyboardState = 'closed' | 'open';

/** Where the floating parts go for one reading. */
export type Floats = {
  keyboard: KeyboardState;
  /** The visual viewport's top edge in the layout viewport: the top corners start here. */
  top: number;
  /** The height at the bottom of the layout viewport that is covered or panned away. */
  inset: number;
};

/**
 * The least height, beyond the browser's bars, that counts as an on-screen keyboard. A hardware keyboard's
 * bar and a browser bar that grows or shrinks stay under it; the shortest on-screen keyboard is well over it.
 */
export const KEYBOARD_MIN = 120;

export function placeFloats({ layoutHeight, visualTop, visualHeight, scale, bars, editing }: ViewportReading): Floats {
  // A zoomed page shows a part of the layout viewport: nothing is covered, so the parts stay put.
  if (scale > 1.01) return { keyboard: 'closed', top: 0, inset: 0 };
  const top = Math.max(0, Math.round(visualTop));
  const inset = Math.max(0, Math.round(layoutHeight - visualHeight - visualTop));
  return { keyboard: editing && layoutHeight - visualHeight - bars >= KEYBOARD_MIN ? 'open' : 'closed', top, inset };
}

/** A run of rows, top to bottom, in visual viewport coordinates. */
export type Band = { top: number; bottom: number };

/**
 * How far to scroll once the keyboard has opened, in CSS px down the page. The browser pans to show the
 * caret and often pans further than it must, which slides the start of the page under the top controls.
 * The page goes back to where the writer had it (`before`) when the caret is clear of the controls
 * there, and otherwise moves the least that brings the caret into the clear band.
 */
export function restingScroll({ pageTop, before, caret, clear }: { pageTop: number; before: number; caret: Band | null; clear: Band }): number {
  if (!caret) return 0;
  const caretTop = pageTop + caret.top;
  const caretBottom = pageTop + caret.bottom;
  const highest = caretTop - clear.top;
  // A caret taller than the band shows its top.
  const lowest = Math.min(highest, caretBottom - clear.bottom);
  const target = Math.max(0, Math.min(Math.max(before, lowest), highest));
  return Math.round(target - pageTop);
}

/** The space the kit keeps between a floating part and the text. */
const GAP = 12;
const TOP_CONTROLS = '.mp-corner-start, .mp-corner-end, .mp-corner-note';
const PILL = '.mp-pill-dock > .mp-pill';
/**
 * Rows kept free above an open keyboard. Safari floats its address pill there (about 55 px with its
 * margin in the owner's recording) and reports it nowhere, so the caret is kept above those rows.
 */
export const BROWSER_BAR = 56;

type VisualViewportPart = Pick<VisualViewport, 'height' | 'offsetTop' | 'addEventListener' | 'removeEventListener'> & { pageTop?: number; scale?: number };

/** The parts of a window that the keyboard follow reads. Tests pass a stand-in. */
export type ViewportWindow = Pick<Window, 'innerHeight' | 'document'> &
  Partial<Pick<Window, 'addEventListener' | 'removeEventListener' | 'scrollBy' | 'scrollY'>> & {
    visualViewport: VisualViewportPart | null;
    setTimeout?: (run: () => void, ms: number) => unknown;
    clearTimeout?: (id: never) => void;
  };

/**
 * The rows of the visual viewport that no floating control covers, measured from the page as it is laid
 * out now. The tool pill counts with the top controls when it sits nearer to them than to the bottom edge,
 * as it does while the keyboard is up; the rows a browser may cover above the keyboard are then left out.
 */
export function clearBand(win: Pick<ViewportWindow, 'innerHeight' | 'document' | 'visualViewport'>): Band {
  const doc = win.document;
  const { offsetTop, height } = win.visualViewport ?? { offsetTop: 0, height: win.innerHeight };
  const corners = Math.max(0, ...[...doc.querySelectorAll(TOP_CONTROLS)].map((part) => part.getBoundingClientRect().bottom - offsetTop));
  const pill = doc.querySelector(PILL)?.getBoundingClientRect();
  if (!pill) return { top: corners ? corners + GAP : 0, bottom: height };
  const middle = (pill.top + pill.bottom) / 2 - offsetTop;
  const atTop = middle - corners < height - middle;
  const covered = atTop ? Math.max(corners, pill.bottom - offsetTop) : corners;
  return { top: covered ? covered + GAP : 0, bottom: atTop ? height - BROWSER_BAR : Math.min(height, pill.top - offsetTop - GAP) };
}

/** The caret's rows in visual viewport coordinates: the selection in editable text, or a short field. */
function caretBand(win: ViewportWindow, clear: Band): Band | null {
  const doc = win.document;
  const active = doc.activeElement;
  // A field in a dialog or a popover is placed by that part: the page behind it stays where it is.
  if (!active || active === doc.body || active.closest('dialog, [popover]')) return null;
  const offsetTop = win.visualViewport?.offsetTop ?? 0;
  const selection = doc.getSelection?.();
  const inText = selection && selection.rangeCount > 0 && active.contains(selection.focusNode);
  const range = inText ? selection.getRangeAt(0) : null;
  // A caret in an empty line has no box of its own: the line stands in for it.
  const line = range && (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement);
  const empty = (rect: DOMRect | undefined) => !rect || (rect.width === 0 && rect.height === 0);
  const drawn = range ? [range.getClientRects()[0], range.getBoundingClientRect(), line?.getBoundingClientRect()].find((rect) => !empty(rect)) : active.getBoundingClientRect();
  if (!drawn || empty(drawn)) return null;
  const box = drawn;
  // A field's caret cannot be read. A field that fits the band is shown whole; a longer one is left alone.
  if (!range && box.height > clear.bottom - clear.top) return null;
  return { top: box.top - offsetTop, bottom: box.bottom - offsetTop };
}

/** How long the viewport must hold still before the parts are placed: longer than the gaps between the
 * events one keyboard movement sends, shorter than a person notices. */
export const SETTLE_MS = 150;

/**
 * Keeps floating parts on screen when the on-screen keyboard opens. It writes --viewport-top and
 * --keyboard-inset on <html>, and data-keyboard="open" while a keyboard is up; kit.css places the parts
 * from those. A keyboard opening or closing sends several events with half-moved geometry, so the parts
 * the change will move are hidden (data-settling names them) until the viewport has held still for
 * SETTLE_MS, then placed once. A pan under a keyboard that has not changed is followed at once. After the
 * keyboard opens, the page is scrolled once by restingScroll. Returns a function that stops and removes it all.
 */
export function followKeyboard(win: ViewportWindow): () => void {
  const viewport = win.visualViewport;
  const root = win.document.documentElement;
  if (!viewport) return () => {};
  const later = (run: () => void) => (win.setTimeout ?? setTimeout)(run, SETTLE_MS);
  const cancel = (id: unknown) => (win.clearTimeout ?? clearTimeout)(id as never);
  const editing = () => win.document.activeElement?.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])') ?? false;
  /** The browser's bars with no keyboard. */
  let bars: number | null = null;
  const read = () => placeFloats({ layoutHeight: win.innerHeight, visualTop: viewport.offsetTop, visualHeight: viewport.height, scale: viewport.scale ?? 1, bars: bars ?? 0, editing: editing() });
  /** The height the keyboard and the browser's bars take, wherever the visual viewport is panned. */
  const taken = () => ((viewport.scale ?? 1) > 1.01 ? 0 : Math.round(win.innerHeight - viewport.height));
  const pageTop = () => viewport.pageTop ?? win.scrollY ?? 0;

  let placed: Floats | null = null;
  let placedTaken = 0;
  let timer: unknown = null;
  /** The parts hidden until the viewport holds still. */
  const hidden = new Set<'dock' | 'corners'>();
  /** Where the writer had the page when they last pressed or focused with the keyboard down. */
  let before = pageTop();

  const place = (next: Floats) => {
    placed = next;
    placedTaken = taken();
    root.style.setProperty('--viewport-top', `${next.top}px`);
    root.style.setProperty('--keyboard-inset', `${next.inset}px`);
    if (next.keyboard === 'open') root.setAttribute('data-keyboard', 'open');
    else root.removeAttribute('data-keyboard');
  };
  const wait = () => {
    root.setAttribute('data-settling', [...hidden].join(' '));
    timer = later(settle);
  };
  const settle = () => {
    timer = null;
    const opened = placed?.keyboard !== 'open';
    place(read());
    if (opened && placed?.keyboard === 'open') {
      const clear = clearBand(win);
      const by = restingScroll({ pageTop: pageTop(), before, caret: caretBand(win, clear), clear });
      if (by !== 0 && win.scrollBy) {
        // The scroll moves the visual viewport again: stay hidden until that has been read.
        win.scrollBy(0, by);
        hidden.add('corners');
        return wait();
      }
    }
    hidden.clear();
    root.removeAttribute('data-settling');
  };
  const update = () => {
    // With no text field in focus the height taken is the browser's bars, unless a keyboard is still on its way down.
    if (!editing() && (bars === null || taken() - bars < KEYBOARD_MIN)) bars = Math.max(0, taken());
    const next = read();
    if (timer === null) {
      if (!placed) return place(next);
      if (next.top === placed.top && next.inset === placed.inset && next.keyboard === placed.keyboard) return;
      // A pan under a keyboard that has not changed is followed at once.
      if (taken() === placedTaken && next.keyboard === placed.keyboard) return place(next);
    } else cancel(timer);
    if (taken() !== placedTaken || next.keyboard !== placed?.keyboard) hidden.add('dock');
    if (next.top !== placed?.top) hidden.add('corners');
    wait();
  };
  const remember = () => {
    if (timer === null && placed?.keyboard === 'closed') before = pageTop();
    update();
  };

  update();
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  // The browser's bars change the layout viewport without a visual viewport event.
  win.addEventListener?.('resize', update);
  // A press or a focus comes before the keyboard it raises, and after one the geometry may be stale.
  win.document.addEventListener('pointerdown', remember, { passive: true, capture: true });
  win.document.addEventListener('focusin', remember);
  win.document.addEventListener('focusout', update);
  return () => {
    if (timer !== null) cancel(timer);
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
    win.removeEventListener?.('resize', update);
    win.document.removeEventListener('pointerdown', remember, { capture: true });
    win.document.removeEventListener('focusin', remember);
    win.document.removeEventListener('focusout', update);
    for (const name of ['--viewport-top', '--keyboard-inset']) root.style.removeProperty(name);
    for (const name of ['data-keyboard', 'data-settling']) root.removeAttribute(name);
  };
}
