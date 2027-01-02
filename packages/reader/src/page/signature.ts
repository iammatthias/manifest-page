/**
 * The one line that states the check, and its Details (PRODUCT.md MP-RDR-003, MP-SEC-006, CONTENT.md
 * MP-CNT-008). "Signature valid" with the short fingerprint opens a kit dialog (a card on wide screens,
 * a sheet on phones) in the page's scheme but the kit's own type: the Details are the reader's tool, not
 * the publication's page, like Display.
 *
 * First what a person came for: "Signature valid", and what was signed. Then the Publisher ID (the full
 * fingerprint), the Publication ID and the Issue ID, each in the shared control (showId), and a link to
 * the page that says what this proves. Every other fact a verifier reports sits behind "Technical details", grouped,
 * and all of them as JSON in the protocol's own terms. Nothing here claims more than that the signature is
 * valid for the publisher with this fingerprint.
 */
import { createIcon, openDialog, showId, type CopyText } from '@manifest/brand';
import type { Fact, FactGroup, Opened } from '../opened';
import { shortFingerprint } from '../mark';
import type { EditionView, Session } from '../state';
import { builder, formatDate, publicationName, utcInstant, type Build, type DateFormat } from './dom';

export type { CopyText };

export type DetailsHooks = { copy: CopyText; dates: DateFormat; /** Where "What this proves" goes. */ proves: string };

/** The facts a verifier reports, grouped as a reader looks for them (MP-CNT-008, PROTOCOL.md section 9). */
export function reportedFacts(opened: Opened, view: EditionView | undefined): FactGroup[] {
  return [
    ...(view
      ? [
          {
            title: 'This issue',
            facts: [
              { label: 'Issue', value: view.hash, key: 'editionHash', id: true },
              { label: 'Issue date', value: view.listing.createdAt, key: 'editionCreatedAt', instant: true },
              { label: 'Publication', value: view.listing.publicationId, key: 'publicationId', id: true },
              ...(view.record ? [{ label: 'Publication settings', value: view.record.publicationHash, key: 'publicationHash', id: true }] : []),
            ],
          },
        ]
      : []),
    ...opened.facts,
  ];
}

/** A fact as shown and copied: a timestamp as its UTC instant. */
const shown = (fact: Fact): Fact => (fact.instant ? { ...fact, value: utcInstant(fact.value) } : fact);

/**
 * The grouped identifiers as definition lists, each value on one line with its own Copy, then "Copy all
 * as JSON". Shared by the Details dialog and the site-look failure pages.
 */
export function technicalDetails(h: Build, doc: Document, opened: Opened, view: EditionView | undefined, hooks: Pick<DetailsHooks, 'copy'> & { said(text: string): void; /** Keys already shown elsewhere: copied with the rest, not listed again. */ shownAbove?: readonly string[] }) {
  const groups = reportedFacts(opened, view).map((group) => ({ ...group, facts: group.facts.map(shown) }));
  const value = (fact: Fact) => {
    if (!fact.id) return h('dd', {}, fact.value);
    const host = h('dd', {});
    showId(host, { label: fact.label, value: fact.value, copy: hooks.copy });
    return host;
  };
  const json = JSON.stringify(Object.fromEntries(groups.flatMap((group) => group.facts.map((fact) => [fact.key, fact.id || /^\d+$/.test(fact.value) === false ? fact.value : Number(fact.value)]))), null, 2);
  const all = h('button', { type: 'button', class: 'mp-button mr-copy-all' }, createIcon(doc, 'copy'), 'Copy all as JSON');
  all.addEventListener('click', () => void hooks.copy(json).then((ok) => hooks.said(ok ? 'Copied' : 'Copying was blocked.')));
  return [
    ...groups.map((group) => h('section', { class: 'mr-facts' }, h('h3', { class: 'mr-facts-title' }, group.title), h('dl', { class: 'mp-facts' }, ...group.facts.filter((fact) => !hooks.shownAbove?.includes(fact.key)).flatMap((fact) => [h('dt', {}, fact.label), value(fact)])))),
    all,
  ];
}

/** The Details dialog, closed. */
export function detailsDialog(doc: Document, opened: Opened, view: EditionView | undefined, hooks: DetailsHooks) {
  const h = builder(doc);
  const close = h('button', { type: 'button', class: 'mp-icon-button mp-dialog-close', 'aria-label': 'Close' }, createIcon(doc, 'close'));
  const status = h('p', { class: 'mr-details-status', role: 'status' });
  const said = (text: string) => (status.textContent = text);
  const id = (label: string, value: string) => {
    const host = h('div', {});
    showId(host, { label, value, copy: hooks.copy });
    return host;
  };
  const name = view && !view.alone ? publicationName(view.publication?.title) : null;
  const title = view?.listing.title || null;
  const signed = view
    ? h(
        'div',
        { class: 'mr-details-signed' },
        title === null ? null : h('p', {}, title),
        h('p', { class: 'mp-hint' }, [name, view.alone ? null : `No. ${view.listing.sequence}`, formatDate(view.listing.createdAt, hooks.dates)].filter((part): part is string => part !== null).join(' · ')),
      )
    : null;
  const dialog = h(
    'dialog',
    { class: 'mp-dialog mr-details', 'aria-labelledby': 'mr-details-title' },
    h('h2', { class: 'mp-dialog-title mr-details-title', id: 'mr-details-title', tabindex: -1, autofocus: true }, createIcon(doc, 'check'), 'Signature valid'),
    h(
      'div',
      { class: 'mp-dialog-body' },
      signed,
      id('Publisher ID', opened.publisherId),
      view ? id('Publication ID', view.listing.publicationId) : null,
      view ? id('Issue ID', view.hash) : null,
      h('p', { class: 'mr-details-meaning' }, h('a', { href: hooks.proves }, 'What this proves')),
      h('details', { class: 'mp-disclosure mr-technical' }, h('summary', {}, createIcon(doc, 'caret'), 'Technical details'), ...technicalDetails(h, doc, opened, view, { copy: hooks.copy, said, shownAbove: view ? ['publisherId', 'publicationId', 'editionHash'] : ['publisherId'] })),
      status,
    ),
    close,
  );
  close.addEventListener('click', () => dialog.close());
  return dialog;
}

/**
 * "✓ Signature valid · aedd 3890 8942" as the closing line's signature slot. The fingerprint is a
 * button that opens the Details dialog (placed after it, so it shares the sheet's scheme).
 */
export function signatureLine(doc: Document, session: Session, view: EditionView | undefined, hooks: DetailsHooks) {
  const h = builder(doc);
  const { opened } = session;
  const short = shortFingerprint(opened.publisherId);
  const dialog = detailsDialog(doc, opened, view, hooks);
  const button = h('button', { type: 'button', class: 'mr-fingerprint', 'aria-haspopup': 'dialog', 'aria-label': `${short}, signature details` }, short);
  button.addEventListener('click', () => {
    if (typeof dialog.showModal === 'function') void openDialog(dialog, { opener: button });
    else dialog.setAttribute('open', '');
  });
  const line = h('span', { class: 'mp-pub-signature mr-verdict' }, createIcon(doc, 'check'), h('span', {}, 'Signature valid'), h('span', { 'aria-hidden': 'true' }, '·'), button);
  return { line, dialog };
}
