// The reader's /s/<slug> page (DESIGN 34.5, 34.13). The fragment's `k` never leaves the browser. An
// issue's row is decrypted with `k`, and the link inside goes through the reader exactly as /read
// opens it. A list's `k` is the list key: each listed issue is unwrapped, decrypted and verified, and
// kept only when its own seed and identity give this `k` and its own publisher signed its listing.
// A missing row, a wrong key and a failed check all show the same one line.
import { showPress } from '@manifest/brand';
import { decodeBase64Url, encodeBase64Url, type VerifierProfile } from '@manifest/protocol';
import { EXPIRY_ALLOWANCE_SECONDS, type VerifiedLink } from '@manifest/protocol/v2';
import { localPreferences, mountReader, verifiedLinkOf, type ReaderHandle, type ReaderSource } from '@manifest/reader';
import Verifier from '@manifest/reader/worker?worker';
import { decryptIssue, listSecretsOf, unwrapKey } from '../short/crypto';
import { parseListingProof, verifyListing } from '../short/proof';
import { isFragmentKey, isSlug, type ListItem } from '../short/shape';

showPress(document);

const root = document.querySelector<HTMLElement>('[data-short]')!;
const profile: VerifierProfile = { origin: root.dataset['studioOrigin']!, rpId: root.dataset['rpId']! };
const FAILED = 'This short link does not open. Check that you copied all of it.';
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

/** A timer that calls `then` once `expiresAt` plus the reader's grace has passed; setTimeout's ceiling is about 24 days. */
function atExpiry(expiresAt: string, then: () => void) {
  clearTimeout(timer);
  const wait = Date.parse(expiresAt) + EXPIRY_ALLOWANCE_SECONDS * 1000 + 1 - Date.now();
  timer = setTimeout(then, Math.max(0, Math.min(wait, 2 ** 31 - 1)));
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string> = {}, ...children: (Node | string)[]) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  for (const child of children) element.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  return element;
};

/** The site's own view: a title line, and whatever follows it. */
function siteView(title: string, ...rest: Node[]) {
  reader?.destroy();
  reader = null;
  root.removeAttribute('data-reader');
  root.setAttribute('data-reader-look', 'site');
  const heading = h('h1', { id: 'mr-view-title', class: 'mr-site-title', tabindex: '-1' }, title);
  root.replaceChildren(h('section', { class: 'mr-site', 'aria-labelledby': 'mr-view-title' }, heading, ...rest));
  document.title = `${title} · manifest.page`;
  return heading;
}

const failed = () => siteView(FAILED);

async function fetchJson(path: string, signal: AbortSignal): Promise<any | null> {
  const response = await fetch(path, { signal, cache: 'no-store' });
  return response.ok ? response.json() : null;
}

// ---- One issue ----

function showIssue(fragment: string) {
  reader?.destroy();
  root.replaceChildren();
  root.removeAttribute('data-reader-look');
  root.setAttribute('data-reader', '');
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

interface Entry {
  slug: string;
  href: string;
  hash: string;
  sequence: number;
  title: string;
  publicationTitle: string;
  expiresAt: string | null;
}

/** State across pages (34.13): one entry per edition; two entries that claim one sequence with different hashes both go, wherever they were. */
class Listing {
  readonly entries = new Map<string, Entry>();
  private readonly bySequence = new Map<number, string>();
  private readonly conflicted = new Set<number>();

  add(entry: Entry) {
    if (this.conflicted.has(entry.sequence) || this.entries.has(entry.hash)) return;
    const claimed = this.bySequence.get(entry.sequence);
    if (claimed !== undefined && claimed !== entry.hash) {
      this.conflicted.add(entry.sequence);
      this.entries.delete(claimed);
      return;
    }
    this.bySequence.set(entry.sequence, entry.hash);
    this.entries.set(entry.hash, entry);
  }

  /** The entries still within their signed expiry and grace, by sequence. */
  live(now = Date.now()): Entry[] {
    return [...this.entries.values()].filter((entry) => entry.expiresAt === null || now <= Date.parse(entry.expiresAt) + EXPIRY_ALLOWANCE_SECONDS * 1000).sort((a, b) => a.sequence - b.sequence);
  }
}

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
  const verified: VerifiedLink | null = await verifiedLinkOf(`${location.origin}/read#${fragment}`, { profile, now: Date.now(), signal });
  if (!verified) return null;
  const secrets = await listSecretsOf(verified);
  if (encodeBase64Url(secrets.listKey) !== encodeBase64Url(listKey)) return null;
  if (!(await verifyListing(proof, { slug: item.slug, locator: secrets.locator, ciphertext, wrappedKey: wrapped }, verified, profile))) return null;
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

function renderList(listing: Listing, loading: boolean) {
  const entries = listing.live();
  if (entries.length === 0 && !loading) return void failed();
  const title = entries[0]?.publicationTitle ?? 'Checking';
  const rows = entries.map((entry) => h('li', {}, h('a', { href: entry.href }, `No. ${entry.sequence} · ${entry.title || 'Untitled'}`)));
  const heading = siteView(title, ...(rows.length ? [h('ol', { class: 'mr-short-list', reversed: '' }, ...rows.reverse())] : []), ...(loading ? [h('p', { role: 'status' }, 'Checking')] : []));
  heading.removeAttribute('tabindex');
  const soonest = entries.map((entry) => entry.expiresAt).filter((at): at is string => at !== null).sort()[0];
  if (soonest) atExpiry(soonest, () => renderList(listing, false));
}

async function showList(slug: string, listKey: Uint8Array, signal: AbortSignal, mine: number) {
  const listing = new Listing();
  renderList(listing, true);
  let after: string | null = null;
  do {
    const page: { items: ListItem[]; next: string | null } | null = await fetchJson(`/s/api/${slug}/items${after ? `?after=${after}` : ''}`, signal);
    if (!page || mine !== run) break;
    const checked = await pooled(page.items, AT_ONCE, (item) => checkItem(item, listKey, signal).catch(() => null));
    if (mine !== run) return;
    for (const entry of checked) if (entry) listing.add(entry);
    after = page.next;
    renderList(listing, after !== null);
  } while (after !== null && mine === run);
  if (mine === run) renderList(listing, false);
}

// ---- The resolver ----

async function resolve() {
  const mine = ++run;
  controller?.abort();
  clearTimeout(timer);
  controller = new AbortController();
  const { signal } = controller;
  const slug = location.pathname.slice('/s/'.length);
  const k = new URLSearchParams(location.hash.slice(1)).get('k');
  if (!isSlug(slug) || !/^#k=[^&]*$/.test(location.hash) || !isFragmentKey(k)) return failed();
  const key = decodeBase64Url(k);
  try {
    const row: { kind: 'issue' | 'list'; ciphertext?: string } | null = await fetchJson(`/s/api/${slug}`, signal);
    if (mine !== run) return;
    if (row?.kind === 'list') return await showList(slug, key, signal, mine);
    const fragment = row?.kind === 'issue' && row.ciphertext ? await decryptIssue(key, slug, decodeBase64Url(row.ciphertext)) : null;
    if (mine !== run) return;
    return fragment ? showIssue(fragment) : failed();
  } catch {
    if (mine === run) failed();
  }
}

addEventListener('hashchange', () => void resolve());
addEventListener('popstate', () => void resolve());
addEventListener('pagehide', () => controller?.abort());
// A page restored from the back-forward cache is checked again: an issue or a list entry past its expiry goes.
addEventListener('pageshow', (event) => {
  if (!(event as PageTransitionEvent).persisted) return;
  const state = reader?.state;
  if (reader && state?.kind === 'verified') void recheck(reader, state.session.source);
  else void resolve();
});
void resolve();
