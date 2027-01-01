/**
 * A publication's own page: its mark, its name as the title, its description, and its issues, newest
 * first. It is drawn in the publication's look and holds nothing of manifest.page but the footer line,
 * as an issue's page does. Used for the list behind a short link (DESIGN 34.5).
 */
import { arrangeSheet, createPublishedWith } from '@manifest/brand';
import type { PublicationRecord2 } from '@manifest/protocol/v2';
import { applyPreferences, type PreferencesStore, DEFAULT_READER_PREFERENCES } from '../preferences';
import { builder, publicationName, timeElement, type DateFormat } from './dom';
import { masthead } from './edition';

export type PublicationIssue = { href: string; sequence: number; title: string; createdAt: string; expiresAt: string | null };

export type PublicationSheetOptions = {
  publication: PublicationRecord2;
  issues: readonly PublicationIssue[];
  /** Where the mark and "manifest.page" in the footer go. */
  home: string;
  preferencesStore?: PreferencesStore;
  dates?: DateFormat;
  /** One line under the issues while they load, or when the rest did not. */
  status?: string;
};

/** Draws the page in `root` and returns the name it shows as its title. */
export function showPublication(root: HTMLElement, { publication, issues, home, preferencesStore, dates = {}, status }: PublicationSheetOptions): string {
  const doc = root.ownerDocument;
  const h = builder(doc);
  const name = publicationName(publication.title) ?? 'Issues';
  const list = h(
    'ol',
    { class: 'mp-pub-index', reversed: true },
    // Its line is not the dateline part: a layout draws that one as the head of a single issue.
    ...issues.map((issue) =>
      h(
        'li',
        {},
        h(
          'a',
          { href: issue.href },
          h('p', { class: 'mp-pub-index-line' }, h('span', { class: 'mp-pub-index-number' }, `No. ${issue.sequence}`), ' ', timeElement(h, issue.createdAt, dates), issue.expiresAt === null ? null : h('span', {}, 'Expires ', timeElement(h, issue.expiresAt, dates))),
          h('h2', { class: 'mp-pub-index-title' }, issue.title || 'Untitled'),
        ),
      ),
    ),
  );
  const sheet = h('article', { class: 'mp-pub mr-sheet', 'data-index': '', 'aria-labelledby': 'mr-title' });
  arrangeSheet(sheet, null, { title: name, runs: false });
  sheet.append(
    h(
      'div',
      { class: 'mp-pub-page' },
      h(
        'header',
        { class: 'mp-pub-head' },
        masthead(doc, { publicationId: publication.publicationId, name: null, showMark: publication.branding.publisherMark }, home),
        h('h1', { id: 'mr-title', class: 'mp-pub-title' }, name),
        publication.description ? h('p', { class: 'mp-pub-description' }, publication.description) : null,
      ),
      list,
      status ? h('p', { role: 'status' }, status) : null,
    ),
    h('footer', { class: 'mp-pub-footer' }, createPublishedWith(doc, home)),
  );
  root.replaceChildren(sheet);
  applyPreferences(root, sheet, publication.branding, preferencesStore?.load() ?? DEFAULT_READER_PREFERENCES);
  return name;
}
