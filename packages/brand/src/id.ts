/**
 * An identifier a person takes away: its label, the whole value (shortened in the middle when the
 * box is narrow) and Copy. The text in the page is always the whole value, so a selection copies it
 * too. The look is `.mp-id` in kit.css, and its menu row in studio.css.
 */

/** Copies text; resolves false when the browser refuses. */
export type CopyText = (text: string) => Promise<boolean>;

const COPIED_FOR = 2000;
/** The characters that stay whole at the end: with the start, they are what people compare. */
const TAIL = 6;

/**
 * Makes `trigger` copy `value`: `word` inside it says "Copied" for a moment, and `note` tells a screen
 * reader. A refusal is said in `note`, in sight. Returns a stop function.
 */
export function copyOnPress(trigger: HTMLElement, word: HTMLElement, note: HTMLElement, value: string, copy?: CopyText): () => void {
  const view = trigger.ownerDocument.defaultView!;
  const write: CopyText = copy ?? ((text) => (view.navigator.clipboard ? view.navigator.clipboard.writeText(text).then(() => true, () => false) : Promise.resolve(false)));
  const idle = word.textContent;
  let timer = 0;
  const say = (copied: boolean) => {
    view.clearTimeout(timer);
    word.textContent = copied ? 'Copied' : idle;
    note.textContent = copied ? 'Copied' : 'Copying was blocked.';
    note.classList.toggle('mp-visually-hidden', copied);
    trigger.closest('.mp-id')?.toggleAttribute('data-blocked', !copied);
    if (copied) timer = view.setTimeout(() => ((word.textContent = idle), (note.textContent = '')), COPIED_FOR);
  };
  const press = (event: Event) => {
    // A menu closes on a press of its item; this one stays open to say what happened.
    event.stopPropagation();
    void write(value).then(say);
  };
  trigger.addEventListener('click', press);
  return () => {
    view.clearTimeout(timer);
    trigger.removeEventListener('click', press);
  };
}

/**
 * Fills `host` with one identifier. A `<button>` host (a menu item) copies on a press anywhere on it;
 * any other host gets its own Copy button. Returns a stop function that empties the host.
 */
export function showId(host: HTMLElement, { label, value, copy }: { label: string; value: string; copy?: CopyText | undefined }): () => void {
  const doc = host.ownerDocument;
  const make = (tag: string, className: string, ...children: Array<Node | string>) => {
    const element = doc.createElement(tag);
    element.className = className;
    element.append(...children);
    return element;
  };
  const whole = make('code', 'mp-id-value', make('span', '', value.slice(0, -TAIL)), make('span', '', value.slice(-TAIL)));
  whole.title = value;
  const row = host.tagName === 'BUTTON';
  const word = row ? make('span', 'mp-id-copy mp-menu-action', 'Copy') : make('button', 'mp-button mp-button-text mp-id-copy', 'Copy');
  if (!row) {
    word.setAttribute('type', 'button');
    word.setAttribute('aria-label', `Copy ${label}`);
  }
  const note = make('span', 'mp-id-note mp-visually-hidden');
  note.setAttribute('role', 'status');
  host.classList.add('mp-id');
  host.append(make('span', 'mp-id-label', label), whole, word, note);
  const stop = copyOnPress(row ? host : word, word, note, value, copy);
  return () => {
    stop();
    host.replaceChildren();
  };
}
