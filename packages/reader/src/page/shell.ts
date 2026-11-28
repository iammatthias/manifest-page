/**
 * The reader's frame: the view slot, the one file control every view shares, and one polite status
 * region (MP-A11Y-004). The frame draws no header: a publication's page has none, with its mark as the
 * link home and manifest.page as the footer line, and the host page supplies the site header for the
 * other views.
 *
 * The status region is a small notice at the bottom of the window. Results of the reader's own
 * actions show there. The announcement that the signature is valid is spoken but not shown, because
 * the page already shows it in the closing line.
 */
import { builder } from './dom';

export type StatusTone = 'quiet' | 'note' | 'failure';

export type Shell = {
  element: HTMLElement;
  main: HTMLElement;
  /**
   * Shows and announces a result. 'quiet' announces without showing (the text is already on the page);
   * 'note' shows for a few seconds; 'failure' stays until the next result, so a problem never hides.
   */
  status(message: string, tone?: StatusTone): void;
  chooseFile(): void;
  /** Removes the window listeners for dropped files. */
  stop(): void;
};

const SHOWN_FOR = 8000;

export function shell(doc: Document, openFile: (bytes: Uint8Array, name: string) => void): Shell {
  const h = builder(doc);
  const view = doc.defaultView!;
  const file = h('input', { type: 'file', accept: '.manifest,application/octet-stream,application/gzip', class: 'mr-file', tabindex: -1, 'aria-hidden': 'true' });
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (chosen) openFile(new Uint8Array(await chosen.arrayBuffer()), chosen.name);
  });

  // A .manifest file dropped anywhere on the page opens like a chosen one.
  const over = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  };
  const drop = async (event: DragEvent) => {
    const dropped = event.dataTransfer?.files[0];
    if (!dropped) return;
    event.preventDefault();
    openFile(new Uint8Array(await dropped.arrayBuffer()), dropped.name);
  };
  view.addEventListener('dragover', over);
  view.addEventListener('drop', drop);

  const status = h('p', { class: 'mp-notice mp-note mr-status', role: 'status', 'aria-live': 'polite', 'data-quiet': '' });
  const main = h('div', { class: 'mr-main', id: 'mr-main', tabindex: -1 });
  let hide: number | undefined;

  return {
    element: h('div', { class: 'mr-frame' }, main, file, status),
    main,
    status(message, tone = 'note') {
      // Clear first so an identical repeated message is announced again.
      status.textContent = '';
      view.clearTimeout(hide);
      view.setTimeout(() => {
        status.textContent = message;
        if (tone === 'quiet') status.setAttribute('data-quiet', '');
        else status.removeAttribute('data-quiet');
        if (tone === 'failure') status.setAttribute('data-tone', 'error');
        else status.removeAttribute('data-tone');
        if (tone === 'note') hide = view.setTimeout(() => status.setAttribute('data-quiet', ''), SHOWN_FOR);
      }, 30);
    },
    chooseFile: () => file.click(),
    stop() {
      view.removeEventListener('dragover', over);
      view.removeEventListener('drop', drop);
    },
  };
}
