/**
 * The publication's page (flow.md section 7, amendments: the reader page row). It is the publication's
 * own page, in its look, top to bottom: the masthead (the publication's name, plain text), the number
 * and date, the edition's title as the largest text, the body, the one line that the signature is
 * valid, and one footer line of manifest.page. No site header stands over it: the publication's mark is
 * the link to the reader's home, and the reader's menu floats at the window's corner, outside the sheet.
 * It shows this one edition and nothing about the publication's others.
 *
 * The same page holds an edition the signed structure names whose content is not in the link: the
 * masthead, its number and title, and one short line.
 *
 * Author content goes only inside the body; everything else is the reader's (MP-CNT-003).
 */
import { arrangeSheet, createPublishedWith } from '@manifest/brand';
import type { Branding, Digest } from '@manifest/protocol';
import { LAYOUTS, parseBranding, type InertNode, type Layout } from '@manifest/content/reader';
import { publicationMark } from '../mark';
import { renderInert, type RenderOptions } from '../render';
import { expiresAtOf } from '../opened';
import { editionView, type EditionView, type Session } from '../state';
import { builder, publicationName, timeElement, type Build, type DateFormat } from './dom';
import { signatureLine, type DetailsHooks } from './signature';

export type Sheet = { element: HTMLElement; body: HTMLElement | null; branding: Branding | null; focus: HTMLElement; title: string };

export type SheetParts = {
  render: Omit<RenderOptions, 'document' | 'onAnchor'>;
  dates: DateFormat;
  /** Dialogs that belong to the page, so they take its scheme (Display). */
  dialogs: HTMLElement[];
  /** Where the publication's mark and "manifest.page" in the footer go: the reader's home. */
  home: string;
  /** Copy and the date format for the signature's Details. */
  details: DetailsHooks;
};

export type Face = { publicationId: Digest; name: string | null; showMark: boolean };

/** The publication's mark as the page's link home: the page has no site header to carry one. */
function homeMark(doc: Document, publicationId: Digest, home: string) {
  return builder(doc)('a', { class: 'mp-pub-home', href: home, 'aria-label': 'manifest.page home' }, publicationMark(doc, publicationId, 24));
}

/** The mark and the name, as plain text. A publication with no name shows its mark alone, and with no mark either there is no masthead. */
export function masthead(doc: Document, { publicationId, name, showMark }: Face, home: string) {
  const h = builder(doc);
  if (name === null && !showMark) return null;
  return h('div', { class: 'mp-pub-masthead mr-masthead' }, showMark ? homeMark(doc, publicationId, home) : null, name === null ? null : h('p', { class: 'mp-pub-name' }, name));
}

/** The letter layout signs the name at the end, where a letter is signed, in place of a masthead. */
function signoff(doc: Document, { publicationId, name, showMark }: Face, home: string) {
  const h = builder(doc);
  if (name === null && !showMark) return null;
  return h('div', { class: 'mp-pub-signoff' }, name === null ? null : h('p', { class: 'mp-pub-name' }, name), showMark ? homeMark(doc, publicationId, home) : null);
}

/** "No. 3 · 21 November 2026", and "Expires 3 May 2027" under it when the entry has a time of its own (MP2-156). */
function dateline(h: Build, view: EditionView, dates: DateFormat) {
  const until = expiresAtOf(view.record);
  return h(
    'p',
    { class: 'mp-pub-dateline' },
    // Two spans, so a layout that sets the number large gives it a word space of its own.
    view.alone ? null : h('span', { class: 'mp-pub-number' }, h('span', {}, 'No.'), ' ', h('span', {}, String(view.listing.sequence))),
    view.alone ? null : h('span', { class: 'mp-pub-dot', 'aria-hidden': 'true' }, '·'),
    timeElement(h, view.listing.createdAt, dates),
    until === null ? null : h('span', { class: 'mp-pub-until' }, 'Expires ', timeElement(h, until, dates)),
  );
}

const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLocaleLowerCase('en') === b.replace(/\s+/g, ' ').trim().toLocaleLowerCase('en');

/**
 * The body nodes to draw. A document that opens with the edition's title as a plain-text heading would
 * show the title twice; that first heading is left out and the page title stands for it. A heading that
 * holds anything but text (a link, emphasis) is kept, so no signed content is dropped. Returns the left-out
 * heading's id, if any, so an anchor to it lands on the page title.
 */
function withoutRepeatedTitle(nodes: readonly InertNode[], title: string): { nodes: readonly InertNode[]; titleId: string | null } {
  const at = nodes.findIndex((node) => node.type === 'element' || /\S/.test(node.value));
  const first = nodes[at];
  if (first?.type !== 'element' || !/^h[1-6]$/.test(first.tag) || !first.children.every((child) => child.type === 'text')) return { nodes, titleId: null };
  const text = first.children.map((child) => (child.type === 'text' ? child.value : '')).join('');
  if (!same(text, title)) return { nodes, titleId: null };
  return { nodes: nodes.filter((_, index) => index !== at), titleId: (first.attrs as { id?: string }).id ?? null };
}

/** The publication's name, mark setting and description for an edition, from its own configuration. */
export function publicationFace(view: EditionView) {
  return {
    publicationId: view.listing.publicationId,
    // An issue without a publication has no masthead and no signoff: its name would repeat the title.
    name: view.alone ? null : publicationName(view.publication?.title),
    showMark: !view.alone && (view.publication?.branding.publisherMark ?? true),
    description: view.publication?.description || null,
  };
}

/** The layout an entry is built in: its publication's, or column when the publication's look does not parse. */
function layoutOf(view: EditionView): Layout {
  const parsed = view.publication ? parseBranding(view.publication.branding) : null;
  return parsed?.ok ? parsed.branding.layout : 'column';
}

type PageContent = { title: HTMLElement; description: HTMLElement | null; body: HTMLElement; line: HTMLElement; dialog: HTMLElement };

function page(doc: Document, view: EditionView, parts: Omit<SheetParts, 'render'>, { title, description, body, line, dialog }: PageContent) {
  const h = builder(doc);
  const face = publicationFace(view);
  const layout = layoutOf(view);
  const structure = LAYOUTS[layout].structure;
  const sheet = h('article', { class: 'mp-pub mr-sheet', 'aria-labelledby': 'mr-title' });
  arrangeSheet(sheet, body, { title: view.listing.title, runs: structure === 'runs' });
  sheet.append(
    h(
      'div',
      { class: 'mp-pub-page' },
      h('header', { class: 'mp-pub-head' }, structure === 'letter' ? null : masthead(doc, face, parts.home), dateline(h, view, parts.dates), title, description),
      body,
      structure === 'letter' ? signoff(doc, face, parts.home) : null,
      h('footer', { class: 'mp-pub-closing' }, line),
    ),
    h('footer', { class: 'mp-pub-footer' }, createPublishedWith(doc, parts.home)),
    dialog,
    ...parts.dialogs,
  );
  return sheet;
}

export function editionSheet(doc: Document, session: Session, edition: Digest, parts: SheetParts): Sheet {
  const h = builder(doc);
  const view = editionView(session.opened, edition);
  const record = view?.record;
  const nodes = record ? session.content.document(record.documentHash) : undefined;
  if (!view || !nodes) throw new Error('MissingEditionContent');
  const name = publicationFace(view).name;

  const title = h('h1', { class: 'mp-pub-title mr-title', id: 'mr-title', tabindex: -1 }, view.listing.title);
  const { nodes: shown, titleId } = withoutRepeatedTitle(nodes, view.listing.title);
  const body = h('div', { class: 'mp-pub-body mr-body' });
  body.appendChild(
    renderInert(shown, {
      document: doc,
      ...parts.render,
      onAnchor(id, target) {
        const landing = target ?? (id === titleId ? title : null);
        if (!landing) return;
        landing.scrollIntoView?.({ block: 'start' });
        landing.focus({ preventScroll: true });
      },
    }),
  );
  const { line, dialog } = signatureLine(doc, session, view, parts.details);
  const description = view.publication?.description ? h('p', { class: 'mp-pub-description' }, view.publication.description) : null;
  const element = page(doc, view, parts, { title, description, body, line, dialog });
  return { element, body, branding: view.publication?.branding ?? null, focus: title, title: name ? `${view.listing.title} · ${name}` : view.listing.title };
}
