/**
 * The entry's menu floats over the publication's page. It steps away while the reader scrolls down and
 * returns when they scroll up or reach the top. This file only marks the control with `data-away`;
 * reader.css decides what that looks like, and keeps the control shown while it holds keyboard focus
 * or its menu is open. A page too short to scroll never marks it.
 */
export type Afloat = {
  /** The scroll position the next change of state is measured from. */
  anchor: number;
  away: boolean;
};

/** Within this many CSS px of the top the control always shows. */
export const TOP_ZONE = 48;
/** Travel down that hides it, and travel up that returns it. Smaller moves are jitter. */
export const HIDE_AFTER = 32;
export const SHOW_AFTER = 12;

/**
 * The state after a scroll to `y` on a page that can scroll `max` px. `y` is clamped to the page, so
 * the bounce past either end on iOS changes nothing.
 */
export function scrolled(previous: Afloat, y: number, max: number): Afloat {
  const at = Math.min(Math.max(y, 0), Math.max(max, 0));
  if (max <= 0 || at <= TOP_ZONE) return { anchor: at, away: false };
  if (previous.away) return previous.anchor - at >= SHOW_AFTER ? { anchor: at, away: false } : { anchor: Math.max(previous.anchor, at), away: true };
  return at - previous.anchor >= HIDE_AFTER ? { anchor: at, away: true } : { anchor: Math.min(previous.anchor, at), away: false };
}

export type Floating = {
  /** The control now on the page, shown and measured from the current position; null when no entry shows. */
  follow(control: HTMLElement | null): void;
  stop(): void;
};

export function hideOnScroll(view: Window): Floating {
  const page = view.document.documentElement;
  let control: HTMLElement | null = null;
  let state: Afloat = { anchor: 0, away: false };
  const read = () => {
    if (control === null) return;
    state = scrolled(state, view.scrollY, page.scrollHeight - view.innerHeight);
    control.toggleAttribute('data-away', state.away);
  };
  view.addEventListener('scroll', read, { passive: true });
  view.addEventListener('resize', read, { passive: true });
  return {
    follow(next) {
      control = next;
      state = { anchor: Math.max(view.scrollY, 0), away: false };
    },
    stop() {
      view.removeEventListener('scroll', read);
      view.removeEventListener('resize', read);
    },
  };
}
