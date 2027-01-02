/**
 * The views in the site's own look, never the publication's: opening a file, checking, the failures,
 * and a catalog with no editions (MP-RDR-001, MP-RDR-010, MP-A11Y-004). Each says what happened in one
 * line and offers the actions that help. Error codes and identifiers wait in Details (rule 9 of
 * factory/reference/design-direction.md: screens do not explain the product).
 */
import { createIcon } from '@manifest/brand';
import type { ProtocolError } from '@manifest/protocol';
import type { Opened } from '../opened';
import { shortFingerprint } from '../mark';
import { builder, type Build, type DateFormat } from './dom';
import { errorCopy, expiredLine, RENDER_FAILED } from './messages';
import { technicalDetails, type DetailsHooks } from './signature';

export type OpenHooks = {
  /** The file control the frame owns, so every view can point at the same one. */
  chooseFile(): void;
};

/** Keeps the received bytes: the file as it arrived, or the link as a text file (MP-RDR-010). */
export type KeepHooks = { saveReceived(): void };

function keep(doc: Document, hooks: KeepHooks) {
  const button = builder(doc)('button', { type: 'button', class: 'mp-button' }, 'Download file');
  button.addEventListener('click', () => hooks.saveReceived());
  return button;
}

/** "Open a file": a link opens itself, a downloaded .manifest file needs this. */
function openFile(doc: Document, hooks: OpenHooks, primary = false) {
  const button = builder(doc)('button', { type: 'button', class: primary ? 'mp-button mp-button-primary' : 'mp-button', 'data-open-file': '' }, 'Open a file');
  button.addEventListener('click', () => hooks.chooseFile());
  return button;
}

function details(doc: Document, ...children: Array<Node | null>) {
  const h = builder(doc);
  return h('details', { class: 'mp-disclosure mr-details' }, h('summary', {}, createIcon(doc, 'caret'), 'Details'), ...children);
}

/** The identifiers that verified, with Copy, and a status line for the copy result. */
function facts(doc: Document, opened: Opened, hooks: DetailsHooks) {
  const h = builder(doc);
  const status = h('p', { class: 'mr-details-status', role: 'status' });
  return [...technicalDetails(h, doc, opened, undefined, { copy: hooks.copy, said: (text) => (status.textContent = text) }), status];
}

const code = (h: Build, error: ProtocolError) =>
  h('p', { class: 'mr-code' }, 'Error code ', h('code', {}, error.code), error.fieldPath ? h('span', {}, ' at ', h('code', {}, error.fieldPath)) : null);

/** What verified, as a label: the signature and the short fingerprint. */
const verifiedLine = (h: Build, opened: Opened) => h('p', { class: 'mr-verified-line' }, `Signature valid · ${shortFingerprint(opened.publisherId)}`);

/** `/read` with nothing to open: a link opens itself, so the page is its title and the file button. */
export function emptyView(doc: Document, hooks: OpenHooks): HTMLElement {
  const h = builder(doc);
  return h('section', { class: 'mr-site', 'aria-labelledby': 'mr-view-title' }, h('h1', { id: 'mr-view-title', class: 'mr-site-title', tabindex: -1 }, 'Read an issue'), openFile(doc, hooks, true));
}

/** One line, and nothing from the edition until every check passes. */
export function verifyingView(doc: Document): HTMLElement {
  const h = builder(doc);
  return h('section', { class: 'mr-checking mr-verifying', 'aria-busy': 'true' }, h('p', { id: 'mr-view-title', tabindex: -1 }, 'Checking'));
}

/** The line under a refusal's title that says what to do, when the code has one. */
const action = (h: ReturnType<typeof builder>, error: ProtocolError) => {
  const { action: line } = errorCopy(error);
  return line ? h('p', { class: 'mr-action' }, line) : null;
};

/** A check that failed: what happened, then the actions that help. Nothing from the edition. */
export function rejectedView(doc: Document, error: ProtocolError, hooks: OpenHooks & KeepHooks & { retry(): void }): HTMLElement {
  const h = builder(doc);
  const retry = error.retryable ? h('button', { type: 'button', class: 'mp-button mp-button-primary' }, 'Try again') : null;
  retry?.addEventListener('click', () => hooks.retry());
  return h(
    'section',
    { class: 'mr-site mr-rejected', 'aria-labelledby': 'mr-view-title' },
    h('h1', { id: 'mr-view-title', class: 'mr-site-title', tabindex: -1 }, errorCopy(error).title),
    action(h, error),
    h('p', { class: 'mr-row' }, retry, keep(doc, hooks), openFile(doc, hooks)),
    details(doc, code(h, error)),
  );
}

/**
 * MP2-156: valid, but past the entry's own time. One line with the date in the reader's locale and nothing
 * of the entry: no title, no text, no publisher, and no action to take it away (copy, file, print).
 */
export function expiredView(doc: Document, expiresAt: string, dates: DateFormat): HTMLElement {
  const h = builder(doc);
  return h('section', { class: 'mr-site mr-rejected', 'aria-labelledby': 'mr-view-title' }, h('h1', { id: 'mr-view-title', class: 'mr-site-title', tabindex: -1 }, expiredLine(expiresAt, dates)));
}

/** Signed correctly, but the content failed the inert policy: none of it is shown. */
export function contentRejectedView(doc: Document, error: ProtocolError, opened: Opened, hooks: OpenHooks & KeepHooks & { details: DetailsHooks }): HTMLElement {
  const h = builder(doc);
  return h(
    'section',
    { class: 'mr-site mr-rejected', 'aria-labelledby': 'mr-view-title' },
    h('h1', { id: 'mr-view-title', class: 'mr-site-title', tabindex: -1 }, errorCopy(error).title),
    action(h, error),
    verifiedLine(h, opened),
    h('p', { class: 'mr-row' }, keep(doc, hooks)),
    details(doc, code(h, error), ...facts(doc, opened, hooks.details)),
  );
}

/**
 * The signature was valid, but building the page failed. What was verified is stated, the bytes
 * can be kept, and the failure is shown only by its error name as text (MP-RDR-010).
 */
export function renderFailedView(doc: Document, opened: Opened, failure: string, hooks: OpenHooks & KeepHooks & { details: DetailsHooks }): HTMLElement {
  const h = builder(doc);
  return h(
    'section',
    { class: 'mr-site mr-rejected', 'aria-labelledby': 'mr-view-title' },
    h('h1', { id: 'mr-view-title', class: 'mr-site-title', tabindex: -1 }, RENDER_FAILED),
    verifiedLine(h, opened),
    h('p', { class: 'mr-row' }, keep(doc, hooks)),
    details(doc, h('p', { class: 'mr-code' }, 'Error ', h('code', {}, failure.slice(0, 80))), ...facts(doc, opened, hooks.details)),
  );
}

