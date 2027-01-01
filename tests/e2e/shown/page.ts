// The signing gate on a page of its own, for tests/e2e/shown.ts: the real Covers.svelte, the real
// shown.ts and passkey.ts, the brand's stylesheets, and each surface's markup as its component writes
// it. No Studio, no store and no passkey: the ceremony is constructed here (SYNTHETIC) and the
// browser's get() is a counter, so nothing is signed.
import { mount, tick, unmount } from 'svelte';
import { applyPublicationLook } from '../../../packages/brand/src';
import { coverLines, type Covers as CoversData, type HeadCeremony, type Unsigned } from '../../../packages/core/src';
import Covers from '../../../apps/web/src/studio/Covers.svelte';
import EditionCard from '../../../apps/web/src/studio/EditionCard.svelte';
import { EXPIRY_OPTIONS, expiryValue } from '../../../apps/web/src/studio/expiry';
import { lookOf } from '../../../apps/web/src/studio/look';
import { PasskeyError, armCeremony, sign } from '../../../apps/web/src/studio/passkey';
import { NOT_SHOWN, shownFor } from '../../../apps/web/src/studio/shown';

type Child = Node | string | null;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(...children.filter((child) => child !== null));
  return element;
}

export type SurfaceName = 'publish' | 'settings' | 'bridge-sign' | 'bridge-publish' | 'delete' | 'home-save' | 'home-row' | 'home-share';
export type StateName = 'plain' | 'whole' | 'planted' | 'many';

type CoverProps = { named?: () => Element | null | undefined; marked?: ReadonlySet<number> | null; block?: boolean };
/** A surface as its component writes it: where Covers goes, what it is given, and the element that names the publication. */
type Host = { root: HTMLElement; dialog: HTMLDialogElement | null; target: HTMLElement; anchor: Node | null; props: CoverProps; named: () => Element | null; marked: Set<number> | null; kind: 'publish' | 'sign' | 'delete' };

const BRANDING = { palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8C3B2E' };
const actions = (...labels: string[]) => h('div', { class: 'mp-dialog-actions' }, ...labels.map((label, i) => h('button', { type: 'button', class: i === labels.length - 1 ? 'mp-button mp-button-primary' : 'mp-button' }, label)));

function dialogHost(title: Node | string, body: HTMLElement, buttons: HTMLElement, more: Partial<Host> & Pick<Host, 'kind' | 'anchor' | 'props' | 'named'>): Host {
  const dialog = h('dialog', { class: 'mp-dialog' }, h('h2', { class: 'mp-dialog-title' }, title), body, buttons);
  document.body.append(dialog);
  dialog.showModal();
  return { root: dialog, dialog, target: body, marked: null, ...more };
}

const SURFACES: Record<SurfaceName, (title: string, layout: string) => Host> = {
  // PublishDialog.svelte: the card names the publication; Covers follows the sentence.
  publish(title, layout) {
    const body = h('div', { class: 'mp-dialog-body' });
    mount(EditionCard, { target: body, props: { name: title, look: lookOf({ ...BRANDING, layout }), markSeed: 7, title: 'Notes from the river path', nodes: null, number: 3 } });
    const after = h('details', { class: 'mp-disclosure' }, h('summary', {}, 'Details'), h('dl', { class: 'mp-facts' }, h('dt', {}, 'Publication'), h('dd', {}, title)));
    body.append(h('p', {}, h('button', { type: 'button', class: 'mp-button mp-button-text' }, 'Change look')), h('div', { class: 'mp-field' }, h('label', { class: 'mp-label' }, 'Expires'), h('select', { class: 'mp-input' }, h('option', {}, 'Never'))), h('p', {}, 'It cannot be changed after it is signed.'), after);
    const host = dialogHost('Publish', body, actions('Cancel', 'Sign and publish'), { kind: 'publish', anchor: after, props: { block: true }, named: () => null });
    host.named = () => host.root.querySelector('.mp-pub-name');
    host.props.named = host.named;
    return host;
  },
  // SettingsPage.svelte: the page's title is the publication's name.
  settings(title) {
    const heading = document.createTextNode(title);
    const body = h('div', { class: 'mp-dialog-body' }, h('div', { class: 'mp-field' }, h('label', { class: 'mp-label' }, 'Name'), h('input', { class: 'mp-input', value: title })), h('p', { class: 'mp-hint' }, 'Applies to new issues.'));
    const host = dialogHost(heading, body, actions('Cancel', 'Sign'), { kind: 'sign', anchor: null, props: { block: true }, named: () => null });
    host.named = () => host.root.querySelector('.mp-dialog-title');
    host.props.named = host.named;
    return host;
  },
  // BridgeReview.svelte, a script's "Sign": the name is in the title, in quotation marks.
  'bridge-sign'(title) {
    const name = h('span', {}, `“${title}”`);
    const named = () => (name.isConnected ? name : null);
    const heading = document.createDocumentFragment();
    heading.append('Sign ', name, '?');
    const body = h('div', { class: 'mp-dialog-body' }, h('p', {}, 'A script on this page asks for this.'), h('dl', { class: 'mp-facts' }, h('dt', {}, 'Fingerprint'), h('dd', { class: 'mp-mono' }, 'a1b2 c3d4 e5f6')));
    return dialogHost(heading, body, actions('Cancel', 'Sign'), { kind: 'sign', anchor: null, props: { block: true, named }, named });
  },
  // BridgeReview.svelte, a script's publish: the name is a fact under "Publication".
  'bridge-publish'(title) {
    const name = h('dd', {}, title);
    const named = () => (name.isConnected ? name : null);
    const body = h('div', { class: 'mp-dialog-body' }, h('p', {}, 'A script on this page asks for this.'), h('dl', { class: 'mp-facts' }, h('dt', {}, 'Fingerprint'), h('dd', { class: 'mp-mono' }, 'a1b2 c3d4 e5f6'), h('dt', {}, 'Publication'), name));
    return dialogHost('Publish “Notes from the river path”?', body, actions('Cancel', 'Sign and publish'), { kind: 'publish', anchor: null, props: { block: true, named }, named });
  },
  // EditionRow.svelte's confirm: nothing on it names the publication.
  delete() {
    const body = h('div', { class: 'mp-dialog-body' });
    return dialogHost('Delete “Notes from the river path”?', body, actions('Cancel', 'Delete'), { kind: 'delete', anchor: null, props: { block: true }, named: () => null });
  },
  // Home.svelte's "Save" line.
  'home-save'() {
    const line = h('p', { class: 'mp-notice', 'data-part': 'home-line' }, h('button', { type: 'button', class: 'mp-button mp-button-primary' }, 'Save'));
    const root = h('main', { class: 'mp-page mp-shelf' }, line);
    document.body.append(root);
    return { root, dialog: null, target: line, anchor: null, props: {}, named: () => null, marked: null, kind: 'sign' };
  },
  // Home.svelte's publication, with its "Sign" button: the strip names it.
  'home-row': (title) => homeRow(title, null),
  // The same row when a share tap signs: each entry is marked on its own row.
  'home-share': (title) => homeRow(title, new Set([1, 2, 3, 4, 5, 6])),
};

function homeRow(title: string, marked: Set<number> | null): Host {
  const name = h('span', { class: 'mp-pub-name' }, title);
  const strip = h('h2', { class: 'mp-pub', 'data-size': 'strip' }, h('span', { class: 'mp-pub-masthead' }, name));
  applyPublicationLook(strip, lookOf(BRANDING));
  const notes = h('p', { class: 'mp-list-meta', 'data-part': 'publication-notes' }, h('span', { class: 'mp-chip' }, 'Not signed here'), marked ? null : h('button', { type: 'button', class: 'mp-button mp-button-primary' }, 'Sign'));
  const row = h('section', { class: 'mp-shelf-group' }, h('div', { class: 'mp-list-item' }, strip, h('button', { type: 'button', class: 'mp-icon-button' }, '⚙')), notes, h('ul', { class: 'mp-list mp-shelf-entries' }, h('li', { class: 'mp-list-row' }, 'Notes from the river path')));
  const root = h('main', { class: 'mp-page mp-shelf' }, row);
  document.body.append(root);
  const named = () => (name.isConnected ? name : null);
  return { root, dialog: null, target: notes, anchor: null, props: { named, marked }, named, marked, kind: 'sign' };
}

const none: Unsigned = { whole: false, entries: [], settings: [], look: [], deleted: [] };
const entry = (sequence: number, title: string | null) => ({ sequence, editionId: `id${sequence}`, title, createdAt: null });

/** What the constructed ceremony covers, by state. `title` is the publication's name, used again as an unsigned entry's title. */
function coversFor(state: StateName, title: string): CoversData {
  const base: CoversData = { publicationId: 'cHVi', title, size: 6, expiry: null, unsigned: null, deletedTitles: [], changed: [], changedLook: [] };
  if (state === 'whole') return { ...base, unsigned: { ...none, whole: true } };
  if (state === 'many') return { ...base, unsigned: { ...none, entries: [2, 3, 4, 5, 6].map((n) => entry(n, `Entry ${n}`)) } };
  if (state === 'planted')
    return { ...base, unsigned: { ...none, entries: [entry(5, title), entry(6, null)], settings: ['title', 'description', 'branding', 'expiry'], look: ['palette', 'publisherMark'], deleted: ['h1', 'h2'] }, deletedTitles: [title, 'Gone'], changed: [], changedLook: [] };
  return base;
}

let made = 0;
function ceremonyFor(host: Host, state: StateName, title: string): HeadCeremony {
  return {
    ceremonyId: `synthetic-${++made}`,
    kind: host.kind === 'publish' ? 'publish' : 'sign',
    publicationId: 'cHVi',
    credentialId: 'AQ',
    challenge: 'AA',
    input: { purpose: 'publication-head', commitmentHash: 'h', keyId: 'k', nonce: 'n' },
    write: null,
    ...(host.kind === 'delete' ? { deletes: 'id2' } : {}),
    covers: coversFor(state, title),
  };
}

/** `sign` with the browser's get() counted: whether the browser would have been asked. Nothing is signed. */
async function asked(ceremony: HeadCeremony): Promise<boolean> {
  let calls = 0;
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get: () => (calls++, Promise.reject(new DOMException('synthetic', 'NotAllowedError'))) } });
  const error: unknown = await sign(armCeremony({ rpId: 'localhost' } as never, ceremony) as never).catch((e: unknown) => e);
  if (!(error instanceof PasskeyError)) throw new Error(`sign did not refuse: ${String(error)}`);
  if (calls === 0 && error.message !== NOT_SHOWN) throw new Error(`refused with "${error.message}"`);
  return calls > 0;
}

/** Whether a person can see `element`, judged without anything the gate uses: its box, its glyphs, its paint, and what is on top of it. */
function seen(element: Element | null) {
  if (!element) return null;
  const before = element.getBoundingClientRect();
  const inViewAsDrawn = before.top >= 0 && before.bottom <= innerHeight && before.left >= 0 && before.right <= innerWidth;
  element.scrollIntoView({ block: 'start' });
  const range = document.createRange();
  range.selectNodeContents(element);
  const glyphs = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
  const first = glyphs[0];
  const top = first ? document.elementFromPoint(first.left + Math.min(4, first.width / 2), first.top + first.height / 2) : null;
  let opaque = true;
  for (let node: Element | null = element; node; node = node.parentElement) if (Number(getComputedStyle(node).opacity) < 1) opaque = false;
  const style = getComputedStyle(element);
  const onTop = top !== null && (top === element || element.contains(top) || top.contains(element));
  // A pixel of slack: scrolling to a line leaves it a fraction of a pixel over the edge.
  const inside = first !== undefined && first.top >= -1 && first.bottom <= innerHeight + 1 && first.left >= -1 && first.right <= innerWidth + 1;
  return { visible: glyphs.length > 0 && inside && onTop && opaque && style.visibility === 'visible', inViewAsDrawn, glyphs: glyphs.length, onTop, opaque, text: element.textContent ?? '' };
}

type Staged = { host: Host; ceremony: HeadCeremony; app: Record<string, unknown> };
let staged: Staged | null = null;

const lineOf = (part: 'signs' | 'unsigned') => staged?.host.root.querySelector<HTMLElement>(`[data-part="${part}"]`) ?? null;

async function clear() {
  if (!staged) return;
  await unmount(staged.app);
  staged.host.dialog?.close();
  staged.host.root.remove();
  staged = null;
  await tick();
}

/** Mounts `surface` in `state` for a publication named `title`, and answers before a frame has passed and again after two. */
async function show(surface: SurfaceName, state: StateName, title: string, layout = 'column') {
  await clear();
  const host = SURFACES[surface](title, layout);
  const ceremony = ceremonyFor(host, state, title);
  const app = mount(Covers, { target: host.target, ...(host.anchor && { anchor: host.anchor }), props: { ceremony, ...host.props } });
  staged = { host, ceremony, app };
  // Covers draws after one tick and records after the next.
  for (let i = 0; i < 4; i++) await tick();
  const atOnce = shownFor(ceremony);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const expected = coverLines(ceremony, { named: host.named()?.textContent ?? null, marked: host.marked, expiryLabel: (expiry) => EXPIRY_OPTIONS.find((option) => option.value === expiryValue(expiry))?.label });
  const drawn = { name: lineOf('signs')?.textContent ?? null, also: lineOf('unsigned')?.textContent ?? null };
  return {
    atOnce,
    shown: shownFor(ceremony),
    asked: await asked(ceremony),
    expected: { name: expected.name, also: expected.also },
    drawn,
    seen: { name: seen(lineOf('signs')), also: seen(lineOf('unsigned')), named: expected.name === null ? seen(host.named()) : null },
    overflow: document.documentElement.scrollWidth > innerWidth || (host.dialog ? host.dialog.scrollWidth > host.dialog.clientWidth : false),
  };
}

export type Tamper =
  // Refused: the lines are not this ceremony's, not in the page, or take up no room.
  | 'other-ceremony' | 'unmounted' | 'closed' | 'line-edited' | 'line-detached' | 'line-display-none' | 'ancestor-display-none' | 'details-closed' | 'named-changed' | 'named-removed' | 'marked-shrunk'
  // Not looked at by the gate: the line has a box, and is not where a person can see it.
  | 'opacity-0' | 'visibility-hidden' | 'scrolled-out' | 'covered';

/** Changes the staged surface and answers again. Null when the change does not apply to this surface and state. */
async function tamper(kind: Tamper): Promise<{ shown: boolean; asked: boolean; lines: number } | null> {
  if (!staged) throw new Error('nothing staged');
  const { host } = staged;
  let ceremony = staged.ceremony;
  const line = lineOf('unsigned') ?? lineOf('signs');
  const lines = [lineOf('signs'), lineOf('unsigned')].filter(Boolean).length;
  const needsLine: Tamper[] = ['line-edited', 'line-detached', 'line-display-none', 'opacity-0', 'visibility-hidden', 'scrolled-out', 'covered'];
  if (needsLine.includes(kind) && !line) return null;
  switch (kind) {
    case 'other-ceremony':
      ceremony = { ...ceremony, ceremonyId: `synthetic-${++made}` };
      break;
    case 'unmounted':
      await unmount(staged.app);
      break;
    case 'closed':
      if (!host.dialog) return null;
      host.dialog.close();
      break;
    case 'line-edited':
      line!.textContent = `${line!.textContent} and more`;
      break;
    case 'line-detached':
      line!.remove();
      break;
    case 'line-display-none':
      line!.style.setProperty('display', 'none');
      break;
    case 'ancestor-display-none':
      host.target.style.setProperty('display', 'none');
      break;
    case 'details-closed': {
      const details = h('details', {}, h('summary', {}, 'More'));
      host.target.replaceWith(details);
      details.append(host.target);
      break;
    }
    case 'named-changed':
      if (!host.named() || lineOf('signs')) return null;
      host.named()!.textContent = 'Another name';
      break;
    case 'named-removed':
      if (!host.named() || lineOf('signs')) return null;
      host.named()!.remove();
      break;
    case 'marked-shrunk':
      if (!host.marked || lineOf('unsigned') || !ceremony.covers.unsigned?.entries.length) return null;
      host.marked.delete(ceremony.covers.unsigned.entries[0]!.sequence);
      break;
    case 'opacity-0':
      line!.style.setProperty('opacity', '0');
      break;
    case 'visibility-hidden':
      line!.style.setProperty('visibility', 'hidden');
      break;
    case 'scrolled-out': {
      const scroller = host.dialog ?? document.documentElement;
      const filler = h('div', {});
      filler.style.setProperty('height', '3000px');
      line!.after(filler);
      scroller.scrollTop = scroller.scrollHeight;
      const rect = line!.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < innerHeight) throw new Error('the line did not scroll out');
      break;
    }
    case 'covered': {
      const cover = h('div', {});
      for (const [name, value] of [['position', 'fixed'], ['inset', '0'], ['background', 'white'], ['z-index', '9999']] as const) cover.style.setProperty(name, value);
      host.root.append(cover);
      break;
    }
  }
  await tick();
  return { shown: shownFor(ceremony), asked: await asked(ceremony), lines };
}

/** Takes `Element.checkVisibility` away, as a browser without it (Safari before 17.4). */
function withoutCheckVisibility() {
  delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
  return typeof document.body.checkVisibility;
}

const gate = { show, tamper, clear, withoutCheckVisibility, has: () => typeof document.body.checkVisibility === 'function' };
export type Gate = typeof gate;
Object.assign(globalThis, { gate, ready: true });
