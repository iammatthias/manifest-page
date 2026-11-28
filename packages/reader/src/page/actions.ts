/**
 * The reader's own controls for an entry: Copy link (MP-RDR-009, MP-CAT-006), Download file, Print and
 * Display. They sit in one menu, opened by a 44 px "More" button fixed to the window's top right corner,
 * over the publication's page (afloat.ts steps it away while the reader scrolls down). Each action
 * reports its result in the shared status region; none sends anything over the network.
 */
import { createIcon, menu, openDialog, type IconName } from '@manifest/brand';
import { LIMITS, ProtocolError, type Digest } from '@manifest/protocol';
import { fileBytes, printHref, shareLink } from '../source';
import type { Session } from '../state';
import { builder, type Build } from './dom';
import type { StatusTone } from './shell';

export type Clipboard = { writeText(text: string): Promise<void> };

export type ActionHooks = {
  clipboard: Clipboard | undefined;
  readerOrigin: string | undefined;
  status(message: string, tone?: StatusTone): void;
  openDisplay(opener: HTMLElement): void;
};

const fileName = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'issue'}.manifest`;

export function downloadBytes(doc: Document, bytes: Uint8Array, name: string) {
  const view = doc.defaultView!;
  const url = view.URL.createObjectURL(new view.Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
  const a = doc.createElement('a');
  a.setAttribute('href', url);
  a.setAttribute('download', name);
  a.click();
  view.setTimeout(() => view.URL.revokeObjectURL(url), 1000);
}

function menuItem(h: Build, doc: Document, icon: IconName, label: string, tag: 'button' | 'a' = 'button') {
  return h(tag, tag === 'button' ? { type: 'button', class: 'mp-menu-item', role: 'menuitem' } : { class: 'mp-menu-item', role: 'menuitem' }, createIcon(doc, icon), label);
}

export type Actions = {
  /** The More button and its menu, as the brand's top right corner. */
  element: HTMLElement;
  /** Dialogs the controls open; they belong on the page so they take its scheme. */
  dialogs: HTMLElement[];
};

export function actionBar(doc: Document, session: Session, edition: Digest | null, title: string, hooks: ActionHooks): Actions {
  const h = builder(doc);
  const more = h('button', { type: 'button', class: 'mp-corner-button', 'aria-label': 'More', 'data-part': 'reader-menu' }, createIcon(doc, 'more'));
  const copy = menuItem(h, doc, 'link', 'Copy link');
  const file = menuItem(h, doc, 'download', 'Download file');
  const displayItem = menuItem(h, doc, 'settings', 'Display');
  // When the browser refuses the clipboard, the link opens selected in a dialog to copy by hand.
  const field = h('textarea', { class: 'mp-input mr-link-field', id: 'mr-link-field', readonly: true, rows: 4 });
  const closeFallback = h('button', { type: 'button', class: 'mp-icon-button mp-dialog-close', 'aria-label': 'Close' }, createIcon(doc, 'close'));
  const fallback = h(
    'dialog',
    { class: 'mp-dialog mr-link-fallback', 'aria-labelledby': 'mr-link-title' },
    h('h2', { class: 'mp-dialog-title', id: 'mr-link-title' }, 'Copy this link'),
    h('div', { class: 'mp-dialog-body' }, h('label', { class: 'mp-label', for: 'mr-link-field' }, 'Copying was blocked. The link is selected.'), field),
    closeFallback,
  );
  closeFallback.addEventListener('click', () => fallback.close());

  const moreMenu = h('div', { class: 'mp-menu', id: 'mr-more-menu', popover: '', role: 'menu', 'aria-label': 'More' }, copy, file, displayItem);
  menu(moreMenu, more, { side: 'below', align: 'end' });

  copy.addEventListener('click', async () => {
    let link: string;
    try {
      link = await shareLink(session, hooks.readerOrigin);
    } catch (error) {
      hooks.status(
        error instanceof ProtocolError && error.code === 'SIZE_LIMIT'
          ? 'This issue is too long for a link. Download the file to share it.'
          : 'The link could not be made. Download the file instead.',
        'failure',
      );
      return;
    }
    const long = link.length > LIMITS.shareUrlWarningCharacters ? ' Long link. If it does not open, send the file.' : '';
    try {
      if (!hooks.clipboard) throw new Error('no clipboard');
      await hooks.clipboard.writeText(link);
      // The note about a long link follows a copy that worked.
      hooks.status(`Link copied.${long}`);
    } catch {
      field.value = link;
      if (typeof fallback.showModal === 'function') void openDialog(fallback, { opener: more });
      else fallback.setAttribute('open', '');
      field.select();
    }
  });

  file.addEventListener('click', () => {
    void fileBytes(session).then((bytes) => {
      downloadBytes(doc, bytes, fileName(title));
      hooks.status('Downloaded');
    });
  });
  // The menu closes on choice and hands focus back to More, which is where the dialog returns it.
  displayItem.addEventListener('click', () => hooks.openDisplay(more));

  // The print page needs the entry in its link, so an entry too large for a link gets no Print.
  void shareLink(session, hooks.readerOrigin).then(
    (link) => {
      const print = menuItem(h, doc, 'print', 'Print', 'a');
      print.setAttribute('href', printHref(link));
      displayItem.before(print);
    },
    () => {},
  );

  return { element: h('div', { class: 'mp-corner-end mr-actions' }, more, moreMenu), dialogs: [fallback] };
}
