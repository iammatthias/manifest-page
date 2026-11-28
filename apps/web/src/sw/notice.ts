// The compact notice the site shell shows, such as being offline. One sentence and at most one
// action; it fades.

export interface Notice {
  text: string;
  action?: { label: string; run: () => void } | null;
}

type Slot = 'info';

const INFO_MS = 10_000;
const slots: Record<Slot, Notice | null> = { info: null };
let element: HTMLElement | null = null;
let infoTimer: ReturnType<typeof setTimeout> | undefined;

type Listener = (notice: Notice | null) => void;
let listener: Listener | null = null;

/**
 * A page that has its own place for one line (Studio's corner note, which moves the page down and
 * covers no text) takes the notices there instead of the floating one. Nothing floats over writing.
 */
export function routeNotices(next: Listener | null): void {
  listener = next;
  if (element) element.hidden = true;
  render();
}

function render() {
  const notice = slots.info;
  if (listener) return listener(notice);
  if (!element) {
    if (!notice) return;
    element = document.createElement('div');
    element.className = 'mp-shell-notice';
    element.setAttribute('role', 'status');
    element.setAttribute('aria-live', 'polite');
    document.body.appendChild(element);
  }
  element.hidden = !notice;
  if (!notice) return element.replaceChildren();
  const text = document.createElement('span');
  text.textContent = notice.text;
  const parts: Node[] = [text];
  if (notice.action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mp-button';
    button.textContent = notice.action.label;
    button.addEventListener('click', notice.action.run, { once: true });
    parts.push(button);
  }
  element.replaceChildren(...parts);
}

export function showNotice(slot: Slot, notice: Notice | null): void {
  slots[slot] = notice;
  if (slot === 'info') {
    clearTimeout(infoTimer);
    if (notice) infoTimer = setTimeout(() => showNotice('info', null), INFO_MS);
  }
  render();
}
