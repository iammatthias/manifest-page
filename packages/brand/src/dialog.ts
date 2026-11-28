/**
 * Opens a native <dialog class="mp-dialog"> as a modal: a centred card on wide screens and a bottom sheet
 * on phones (the CSS decides). With data-size="full" it is the full-screen takeover used by Preview.
 *
 * The platform makes the rest of the page inert while it is open and closes it on Escape. This helper adds
 * the rest: focus moves to the [autofocus] element, else the first field, else the dialog itself (never
 * straight onto a button that does something); a click on the backdrop closes it; and when it closes, focus
 * goes back to the control that opened it. The promise resolves with the dialog's returnValue.
 *
 * dismiss: 'explicit' keeps it open on Escape and backdrop clicks, for a step that must not be interrupted.
 */
export type DialogOptions = { opener?: HTMLElement | null; dismiss?: 'any' | 'explicit' };

const FIELDS = 'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])';

export function openDialog(dialog: HTMLDialogElement, { opener, dismiss = 'any' }: DialogOptions = {}): Promise<string> {
  const doc = dialog.ownerDocument;
  const returnTo = opener ?? (doc.activeElement instanceof doc.defaultView!.HTMLElement ? doc.activeElement : null);
  dialog.returnValue = '';
  dialog.showModal();

  const first = dialog.querySelector<HTMLElement>('[autofocus]') ?? dialog.querySelector<HTMLElement>(FIELDS);
  if (first) first.focus();
  else {
    if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
    dialog.focus();
  }

  const onCancel = (event: Event) => {
    if (dismiss === 'explicit') event.preventDefault();
  };
  // A click whose target is the dialog element itself and that falls outside its box landed on the backdrop.
  const onClick = (event: MouseEvent) => {
    if (dismiss === 'explicit' || event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close('dismiss');
  };

  return new Promise((resolve) => {
    const onClose = () => {
      // A close event is delivered a task after close(). If the dialog opened again meanwhile, this
      // event belongs to the earlier opening, not to this one.
      if (dialog.open) return;
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('click', onClick);
      dialog.removeEventListener('close', onClose);
      if (returnTo?.isConnected) returnTo.focus();
      resolve(dialog.returnValue);
    };
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('click', onClick);
    dialog.addEventListener('close', onClose);
  });
}
