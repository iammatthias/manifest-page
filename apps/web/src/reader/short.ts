// The reader's /s/<slug> page (DESIGN 34.5, 34.13). The fragment's `k` never leaves the browser. An
// issue's row is decrypted with `k`, and the link inside goes through the reader exactly as /read
// opens it. A list's `k` is the list key: each listed issue is unwrapped, decrypted and verified, and
// kept only when its own seed and identity give this `k` and its own publisher signed its listing.
// A missing row, a wrong key and a failed check all show the same one line; an expired issue shows the
// line its full link shows (34.16).
import { showPress } from '@manifest/brand';
import { decodeBase64Url, encodeBase64Url, type VerifierProfile } from '@manifest/protocol';
import { EXPIRY_ALLOWANCE_SECONDS } from '@manifest/protocol/v2';
import { localPreferences, mountReader, verifiedLinkOf, type ReaderHandle, type ReaderSource } from '@manifest/reader';
import { expiredLine } from '@manifest/reader/verify';
import Verifier from '@manifest/reader/worker?worker';
import { decryptIssue, listSecretsOf, unwrapKey } from '../short/crypto';
import { parseListingProof, verifyListing } from '../short/proof';
import { isFragmentKey, isSlug, type Environment, type ListItem } from '../short/shape';
import { Listing, type Entry } from './short-listing';

showPress(document);

const root = document.querySelector<HTMLElement>('[data-short]')!;
const site = { origin: root.dataset['studioOrigin']!, rpId: root.dataset['rpId']!, environment: root.dataset['environment'] as Environment };
const profile: VerifierProfile = site;
const PAGE_TITLE = document.title;
const FAILED = 'This short link does not open. Check that you copied all of it.';
/** The Worker sent no issue, or each one sent has expired. Issues that did not check out are a failure instead: the key may be wrong. */
const NONE_LISTED = 'No issues are listed here.';
/** The row may be there: the request did not get an answer (offline, a rate limit, a server error). */
const NOT_LOADED = 'This short link did not load. Wait a minute and try again.';
/** Verifications of listed issues at once (34.5): each holds one issue of at most 1.1 MB. */
const AT_ONCE = 4;

let run = 0;
let controller: AbortController | null = null;
let reader: ReaderHandle | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** A timer that calls `then` once `expiresAt` plus the reader's grace has passed, re-armed past setTimeout's ceiling of about 24 days. */
function atExpiry(expiresAt: string, then: () => void) {
  clearTimeout(timer);
  const wait = Date.parse(expiresAt) + EXPIRY_ALLOWANCE_SECONDS * 1000 + 1 - Date.now();
  const ceiling = 2 ** 31 - 1;
  timer = wait > ceiling ? setTimeout(() => atExpiry(expiresAt, then), ceiling) : setTimeout(then, Math.max(0, wait));
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string> = {}, ...children: (Node | string)[]) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  for (const child of children) element.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  return element;
};

/** Nothing of what the last address showed stays while this one is read. */
function checking() {
  reader?.destroy();
  reader = null;
  root.removeAttribute('data-reader-look');
  root.setAttribute('data-reader-state', 'verifying');
  root.replaceChildren(h('section', { class: 'mr-checking mr-verifying', 'aria-busy': 'true' }, h('p', {}, 'Checking')));
  document.title = PAGE_TITLE;
}

/** The site's own view: a title line, and whatever follows it. */
function siteView(title: string, ...rest: Node[]) {
  // A list's timer draws that list again: it ends with the view it was set for.
  clearTimeout(timer);
  reader?.destroy();
  reader = null;
  root.removeAttribute('data-reader-state');
  root.setAttribute('data-reader-look', 'site');
  const heading = h('h1', { id: 'mr-view-title', class: 'mr-site-title', tabindex: '-1' }, title);
  root.replaceChildren(h('section', { class: 'mr-site', 'aria-labelledby': 'mr-view-title' }, heading, ...rest));
  document.title = `${title} · manifest.page`;
  return heading;
}

const failed = () => siteView(FAILED);

/** The answer, or null for a 404. A 410 carries an answer too: the day the issue expired. Anything else throws: it says nothing about the row. */
async function fetchJson<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetch(path, { signal, cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok && response.status !== 410) throw new Error(`${response.status}`);
  return (await response.json()) as T;
}

// ---- One issue ----

function showIssue(fragment: string) {
  reader?.destroy();
  root.replaceChildren();
  root.removeAttribute('data-reader-look');
  let spare: Worker | null = new Verifier();
  const source: ReaderSource = { kind: 'url', url: `${location.origin}/read#${fragment}` };
  reader = mountReader(root, {
    profile,
    readerOrigin: location.origin,
    readerHome: `${location.origin}/`,
    createWorker: () => {
      const worker = spare ?? new Verifier();
      spare = null;
      return worker;
    },
    source,
    preferencesStore: localPreferences(storage()),
    // The address stays the short link: the issue's own link is never put in the address bar.
    onNavigate: () => {},
  });
  void watchExpiry(reader, source, run);
}

/** Once the issue is verified, a timer re-checks it at its signed expiry plus the grace, so it leaves the screen then (34.5). */
async function watchExpiry(handle: ReaderHandle, source: ReaderSource, mine: number) {
  while (mine === run && (handle.state.kind === 'verifying' || handle.state.kind === 'empty')) await new Promise((resolve) => setTimeout(resolve, 50));
  if (mine !== run || handle.state.kind !== 'verified') return;
  const record = handle.state.session.opened.records.get(handle.state.edition) as { expiresAt?: string } | undefined;
  if (record?.expiresAt) atExpiry(record.expiresAt, () => void recheck(handle, source));
}

/** Verifies the same link again: `open` shows a link it already shows without a check, so it is closed first. */
async function recheck(handle: ReaderHandle, source: ReaderSource) {
  if (handle !== reader) return;
  await handle.open(null);
  await handle.open(source);
}

// ---- A list ----

/** One listed issue: unwrapped with the list key, decrypted, verified, bound to this list by HKDF and by its own publisher's listing proof. */
async function checkItem(item: ListItem, listKey: Uint8Array, signal: AbortSignal): Promise<Entry | null> {
  if (!isSlug(item.slug)) return null;
  const proof = parseListingProof(item.proof);
  if (!proof) return null;
  const wrapped = decodeBase64Url(item.wrappedKey);
  const ciphertext = decodeBase64Url(item.ciphertext);
  const issueKey = await unwrapKey(listKey, item.slug, wrapped);
  if (!issueKey) return null;
  const fragment = await decryptIssue(issueKey, item.slug, ciphertext);
  if (!fragment || signal.aborted) return null;
  const verified = await verifiedLinkOf(`${location.origin}/read#${fragment}`, { profile, now: Date.now(), signal });
  if (!verified) return null;
  const secrets = await listSecretsOf(verified);
  if (encodeBase64Url(secrets.listKey) !== encodeBase64Url(listKey)) return null;
  if (!(await verifyListing(proof, { slug: item.slug, locator: secrets.locator, ciphertext, wrappedKey: wrapped }, verified, site))) return null;
  const { entry } = verified;
  return {
    slug: item.slug,
    href: `/s/${item.slug}#k=${encodeBase64Url(issueKey)}`,
    hash: entry.hash,
    sequence: entry.sequence,
    title: entry.edition.title,
    publicationTitle: (entry.publication as { title: string }).title,
    expiresAt: verified.expiresAt,
  };
}

/** Runs `work` over `items`, at most `limit` at a time. */
async function pooled<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await work(items[i]!);
      }
    }),
  );
  return results;
}

function renderList(listing: Listing, progress: 'loading' | 'done' | 'cut') {
  const entries = listing.live();
  if (entries.length === 0 && progress !== 'loading') return void (progress === 'cut' ? siteView(NOT_LOADED) : listing.served > 0 && listing.entries.size === 0 ? failed() : siteView(NONE_LISTED));
  const title = entries[0]?.publicationTitle ?? 'Checking';
  const rows = entries.map((entry) => h('li', {}, h('a', { class: 'mp-list-row', href: entry.href }, h('span', { class: 'mp-list-title mp-list-title-whole' }, `No. ${entry.sequence} · ${entry.title || 'Untitled'}`))));
  const heading = siteView(title, ...(rows.length ? [h('ul', { class: 'mp-list' }, ...rows.reverse())] : []), ...(progress === 'done' ? [] : [h('p', { role: 'status' }, progress === 'loading' ? 'Checking' : 'The rest of this list did not load.')]));
  heading.removeAttribute('tabindex');
  const soonest = entries.map((entry) => entry.expiresAt).filter((at): at is string => at !== null).sort()[0];
  if (soonest) atExpiry(soonest, () => renderList(listing, progress));
}

async function showList(slug: string, listKey: Uint8Array, signal: AbortSignal, mine: number) {
  const listing = new Listing();
  renderList(listing, 'loading');
  let after: string | null = null;
  do {
    let page: { items: ListItem[]; next: string | null } | null;
    try {
      page = await fetchJson(`/s/api/${slug}/items${after ? `?after=${after}` : ''}`, signal);
    } catch {
      if (mine === run) renderList(listing, 'cut');
      return;
    }
    if (mine !== run) return;
    // The list was turned off while it was read.
    if (!page) return void failed();
    listing.served += page.items.length;
    const checked = await pooled(page.items, AT_ONCE, (item) => checkItem(item, listKey, signal).catch(() => null));
    if (mine !== run) return;
    for (const entry of checked) if (entry) listing.add(entry);
    after = page.next;
    renderList(listing, after === null ? 'done' : 'loading');
  } while (after !== null);
}

// ---- The resolver ----

async function resolve() {
  const mine = ++run;
  checking();
  controller?.abort();
  clearTimeout(timer);
  controller = new AbortController();
  const { signal } = controller;
  const slug = location.pathname.slice('/s/'.length);
  const k = new URLSearchParams(location.hash.slice(1)).get('k');
  if (!isSlug(slug) || !/^#k=[^&]*$/.test(location.hash) || !isFragmentKey(k)) return failed();
  const key = decodeBase64Url(k);
  try {
    const row = await fetchJson<{ kind: 'issue' | 'list'; ciphertext?: string } | { error: 'expired'; expiresAt: string }>(`/s/api/${slug}`, signal);
    if (mine !== run) return;
    if (row && 'error' in row) return siteView(expiredLine(row.expiresAt));
    if (row?.kind === 'list') return await showList(slug, key, signal, mine);
    const fragment = row?.kind === 'issue' && row.ciphertext ? await decryptIssue(key, slug, decodeBase64Url(row.ciphertext)) : null;
    if (mine !== run) return;
    return fragment ? showIssue(fragment) : failed();
  } catch {
    if (mine === run) siteView(NOT_LOADED);
  }
}

addEventListener('hashchange', () => void resolve());
addEventListener('popstate', () => void resolve());
addEventListener('pagehide', () => controller?.abort());
// A page restored from the back-forward cache asks for its row again: the short link may have been removed since.
addEventListener('pageshow', (event) => {
  if ((event as PageTransitionEvent).persisted) void resolve();
});
void resolve();
