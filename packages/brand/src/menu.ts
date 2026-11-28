/**
 * A small menu that opens from a button: a corner control or a pill tool.
 *
 * Markup: <button> and <div class="mp-menu" id="…" popover role="menu" aria-label="…"> holding
 * <button class="mp-menu-item" role="menuitem"> (or menuitemradio with aria-checked). The menu is a native
 * popover, so it sits in the top layer (never clipped by the pill), and Escape and a click outside close it.
 * This helper adds what the platform does not: the button's ARIA state, placement next to the button,
 * focus on the checked or first item, arrow keys, Tab, closing after a choice, and focus back on the button.
 */

export type MenuPlacement = { side: 'below' | 'above'; align: 'start' | 'center' | 'end' };

const MARGIN = 8;

/**
 * Places a fixed popover next to its anchor, kept inside the part of the window that shows. It opens on
 * the side asked for when it fits there, and on the other side when only that one has room: the tool pill
 * sits at the bottom of the window, and under the top corners while the on-screen keyboard is up. A
 * popover taller than the room it gets scrolls. Uses the CSSOM only.
 */
export function placeNear(popover: HTMLElement, anchor: HTMLElement, { side, align }: MenuPlacement): void {
  const win = anchor.ownerDocument.defaultView!;
  const box = anchor.getBoundingClientRect();
  popover.style.removeProperty('max-height');
  const width = popover.offsetWidth;
  const height = popover.offsetHeight;
  const wanted = align === 'start' ? box.left : align === 'end' ? box.right - width : box.left + box.width / 2 - width / 2;
  const left = Math.max(MARGIN, Math.min(wanted, win.innerWidth - width - MARGIN));
  const shownTop = win.visualViewport?.offsetTop ?? 0;
  const shownBottom = shownTop + (win.visualViewport?.height ?? win.innerHeight);
  const room = { above: box.top - shownTop - 2 * MARGIN, below: shownBottom - box.bottom - 2 * MARGIN };
  const other = side === 'below' ? 'above' : 'below';
  const chosen = height <= room[side] || room[side] >= room[other] ? side : other;
  const shown = Math.min(height, Math.max(0, room[chosen]));
  if (shown < height) popover.style.setProperty('max-height', `${Math.round(shown)}px`);
  const top = chosen === 'below' ? box.bottom + MARGIN : box.top - shown - MARGIN;
  popover.style.setProperty('left', `${Math.round(left)}px`);
  popover.style.setProperty('top', `${Math.round(Math.max(shownTop + MARGIN, top))}px`);
}

/**
 * Places an open popover again each time the floating parts have been placed (keyboard.ts): the tool pill
 * changes rows when the on-screen keyboard opens or closes, and its menu goes with it. Returns a stop function.
 */
export function keepNear(popover: HTMLElement, anchor: () => HTMLElement | null, placement: MenuPlacement): () => void {
  const root = popover.ownerDocument.documentElement;
  const observer = new (popover.ownerDocument.defaultView!.MutationObserver)(() => {
    const near = anchor();
    if (near && !root.hasAttribute('data-settling') && popover.matches(':popover-open')) placeNear(popover, near, placement);
  });
  observer.observe(root, { attributes: true, attributeFilter: ['data-settling'] });
  return () => observer.disconnect();
}

const itemsOf = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')];

export function menu(popover: HTMLElement, button: HTMLElement, placement: MenuPlacement = { side: 'below', align: 'start' }): () => void {
  const doc = popover.ownerDocument;
  if (!popover.id) throw new Error('A menu needs an id for aria-controls');
  if (!popover.getAttribute('role')) popover.setAttribute('role', 'menu');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-controls', popover.id);
  button.setAttribute('aria-expanded', 'false');
  let open = false;
  // A press on the button of an open menu is outside the popover, so light dismiss closes the menu
  // before the click arrives. The click must not open it again.
  let pressedWhileOpen = false;

  // The toggle event arrives a task after the change, so a quick click on an item can come first.
  // beforetoggle fires at once, so the state is known from the moment the menu opens or closes.
  const isOpen = () => open;
  const onBeforetoggle = (event: Event) => {
    open = (event as ToggleEvent).newState === 'open';
  };
  const close = () => {
    if (isOpen()) popover.hidePopover();
  };
  // A finger on the button while the writer is in a text field: focus stays in the field, so the on-screen
  // keyboard stays up and nothing moves. The items are pressed, never reached with arrow keys.
  let touched = false;
  const onPointerdown = (event: PointerEvent) => {
    pressedWhileOpen = isOpen();
    touched = event.pointerType === 'touch';
  };
  const onButton = () => {
    const wasOpen = isOpen() || pressedWhileOpen;
    pressedWhileOpen = false;
    if (wasOpen) return close();
    (popover.showPopover as (options?: { source?: HTMLElement }) => void)({ source: button });
    placeNear(popover, button, placement);
    const inField = touched && doc.activeElement?.matches('input, textarea, [contenteditable]:not([contenteditable="false"])');
    touched = false;
    if (inField) return;
    const items = itemsOf(popover);
    (items.find((item) => item.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
  };
  const onToggle = (event: Event) => {
    open = (event as ToggleEvent).newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    // Escape, a click outside or a choice closed it: focus goes back to the button, unless the person
    // already moved focus somewhere else on purpose.
    const focus = doc.activeElement;
    if (!open && (focus === null || focus === doc.body || popover.contains(focus))) button.focus();
  };
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      close();
      button.focus();
      return;
    }
    const items = itemsOf(popover);
    const index = items.indexOf(doc.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  };
  const onClick = (event: Event) => {
    const item = (event.target as Element).closest('[role^="menuitem"]');
    if (item && item.getAttribute('aria-disabled') !== 'true') close();
  };

  const stopKeeping = keepNear(popover, () => button, placement);
  button.addEventListener('pointerdown', onPointerdown);
  button.addEventListener('click', onButton);
  popover.addEventListener('beforetoggle', onBeforetoggle);
  popover.addEventListener('toggle', onToggle);
  popover.addEventListener('keydown', onKeydown);
  popover.addEventListener('click', onClick);
  return () => {
    stopKeeping();
    button.removeEventListener('pointerdown', onPointerdown);
    button.removeEventListener('click', onButton);
    popover.removeEventListener('beforetoggle', onBeforetoggle);
    popover.removeEventListener('toggle', onToggle);
    popover.removeEventListener('keydown', onKeydown);
    popover.removeEventListener('click', onClick);
  };
}
