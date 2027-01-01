// "Add all issues" to a list with one signature (DESIGN 34.19): what the list holds as the Worker
// answers it, what one `list-many` can add, and sending it. Everything that takes time is done before
// the tap: after it, the links are saved and the sheet opens.
import { buildMerkleTree, decodeBase64Url, encodeBase64Url } from '@manifest/protocol';
import { ShortError, get, isSettled, shortUrl, signed, unanswered, type Access, type KeptShortLink, type LinkStore, type ListSecrets, type ShortDeps } from './client';
import { digestOf, encryptIssue, newKey, randomSlug, wrapKey } from './crypto';
import type { OpenedItem } from './item';
import { manyLeafHash } from './proof';
import { MANY_ITEMS, MAX_BODY_BYTES, type ListItem, type ManyItem, type ManyLeaf, type Op } from './shape';

/** Room in a body for all that is not `items`: the op, the nonce and an assertion no longer than a listing proof may be. */
const BODY_FRAME = 8_192;

/** What a list holds: every slug the Worker sent, and the issues whose items check out. */
export interface ListRead {
  slugs: ReadonlySet<string>;
  /** Edition hashes, which are edition IDs. */
  issues: ReadonlySet<string>;
  numbers: ReadonlySet<number>;
}

/** Every page of a list. Throws when one does not load: part of a list says nothing of what it lacks. */
export async function readList(deps: ShortDeps, slug: string, open: (items: readonly ListItem[]) => Promise<(OpenedItem | null)[]>): Promise<ListRead> {
  const read = { slugs: new Set<string>(), issues: new Set<string>(), numbers: new Set<number>() };
  let after: string | null = null;
  do {
    const page: { items: ListItem[]; next: string | null } = await get(deps, `/s/api/${slug}/items${after ? `?after=${after}` : ''}`);
    for (const item of page.items) read.slugs.add(item.slug);
    for (const { verified } of (await open(page.items)).filter((item) => item !== null)) {
      read.issues.add(verified.entry.hash);
      read.numbers.add(verified.entry.sequence);
    }
    after = page.next;
  } while (after !== null);
  return read;
}

const unsure = (link: KeptShortLink, generation: number) => link.unconfirmed === true && link.listed === generation;
/** Whether a link made for the list at `generation` may still be on its way: its answer was lost less than six minutes ago. */
export const isWaiting = (links: readonly KeptShortLink[], generation: number, now = Date.now()) => links.some((link) => unsure(link, generation) && !isSettled(link, now));

/**
 * Settles this browser's links of one publication by what its list holds (34.19 item 7). A link found
 * there is confirmed. One that is not, and whose nonce had run out at `asked`, before the list was read,
 * never landed: the op that makes a listed link lists it too, or does nothing.
 */
export function settle(links: readonly KeptShortLink[], read: ListRead, generation: number, asked: number, store: Pick<LinkStore, 'keep' | 'drop'>): void {
  for (const link of links) {
    if (read.slugs.has(link.slug)) {
      const { unconfirmed, ...confirmed } = link;
      if (unconfirmed || link.listed !== generation) store.keep({ ...confirmed, listed: generation });
    } else if (unsure(link, generation) && isSettled(link, asked)) store.drop(link.slug);
  }
}

/** One issue the list lacks, with what its exported and verified link says. */
export interface Missing {
  editionId: string;
  link: string;
  expiresAt: string | null;
  linkKeys: string[];
}

/** One `list-many`, ready to sign. */
export interface Batch {
  op: Extract<Op, { kind: 'list-many' }>;
  items: ManyItem[];
  /** The keys that can sign for every item. */
  keys: string[];
  links: KeptShortLink[];
}

export interface Prepared {
  /** Null when no missing issue can be added. */
  batch: Batch | null;
  /** How many issues can be added: this batch's and, past its bounds, the next ones'. */
  missing: number;
  /** How many cannot: each has no link, or no key here can sign for it. */
  left: number;
}

/**
 * The first batch of `issues` (34.19 item 6), which gives null for an issue that has no link. Issues are
 * taken in order while one key can sign for them all and they fit the op and the body. `kept` are the
 * short links that may be reused.
 */
export async function prepareMany(
  deps: ShortDeps,
  granted: Access,
  list: ListSecrets & { generation: number; publicationId: string },
  issues: AsyncIterable<Missing | null>,
  kept: readonly KeptShortLink[],
  store: Pick<LinkStore, 'has'>,
): Promise<Prepared> {
  const usable = (linkKeys: readonly string[]) => deps.keys.filter((id) => granted.keyIds.includes(id) && linkKeys.includes(id));
  const items: ManyItem[] = [];
  const leaves: ManyLeaf[] = [];
  const links: KeptShortLink[] = [];
  let keys: string[] = [];
  let bytes = BODY_FRAME;
  let full = false;
  let missing = 0;
  let left = 0;
  for await (const issue of issues) {
    const held = issue && kept.find((link) => link.editionId === issue.editionId && !link.unconfirmed && usable(link.linkKeys).length > 0);
    const signers = issue ? usable((held ?? issue).linkKeys) : [];
    if (!issue || signers.length === 0) {
      left++;
      continue;
    }
    missing++;
    const shared = items.length === 0 ? signers : keys.filter((id) => signers.includes(id));
    full ||= shared.length === 0 || items.length === MANY_ITEMS;
    if (full) continue;
    const { link, ciphertext, wrappedKey } = held ? await again(list, held) : await fresh(deps, list, issue, (slug) => store.has(slug) || links.some((other) => other.slug === slug));
    const { slug } = link;
    const { expiresAt } = issue;
    const beside = { slug, expiresAt, wrappedKey: encodeBase64Url(wrappedKey) };
    const item: ManyItem = ciphertext ? { ...beside, made: true, ciphertext: encodeBase64Url(ciphertext) } : { ...beside, made: false, digest: link.ciphertext };
    const size = JSON.stringify(item).length + 1;
    full = bytes + size > MAX_BODY_BYTES;
    if (full) continue;
    bytes += size;
    keys = shared;
    items.push(item);
    leaves.push({ slug, ciphertext: link.ciphertext, wrappedKey: await digestOf(wrappedKey), expiresAt, made: item.made });
    links.push(link);
  }
  if (items.length === 0) return { batch: null, missing, left };
  const { root } = await buildMerkleTree(await Promise.all(leaves.map(manyLeafHash)));
  const op = { kind: 'list-many', locator: list.locator, listGeneration: list.generation, size: items.length, root: encodeBase64Url(root) } as const;
  return { batch: { op, items, keys, links }, missing, left };
}

type Entry = { link: KeptShortLink; ciphertext: Uint8Array | null; wrappedKey: Uint8Array };

const again = async (list: ListSecrets, held: KeptShortLink): Promise<Entry> => ({ link: held, ciphertext: null, wrappedKey: await wrapKey(list.listKey, held.slug, decodeBase64Url(held.key)) });

async function fresh(deps: ShortDeps, list: ListSecrets & { generation: number; publicationId: string }, issue: Missing, taken: (slug: string) => boolean): Promise<Entry> {
  let slug = randomSlug();
  while (taken(slug)) slug = randomSlug();
  const issueKey = newKey();
  const ciphertext = await encryptIssue(issueKey, slug, issue.link.slice(issue.link.indexOf('#') + 1));
  const link: KeptShortLink = {
    slug,
    key: encodeBase64Url(issueKey),
    url: shortUrl(deps.readerOrigin, slug, issueKey),
    publicationId: list.publicationId,
    editionId: issue.editionId,
    ciphertext: await digestOf(ciphertext),
    linkKeys: issue.linkKeys,
    createdAt: '',
    listed: list.generation,
  };
  return { link, ciphertext, wrappedKey: await wrapKey(list.listKey, slug, issueKey) };
}

/**
 * Signs and sends a batch: one sheet. The links it makes are saved first, unconfirmed, and taken out
 * again by a refusal or a cancelled sheet; with no answer they stay, for `settle` (34.19 item 7).
 * Their time is the tap's, not the preparation's: a nonce cannot outlive it by six minutes.
 */
export async function addMany(deps: ShortDeps, publisher: string, batch: Batch, store: LinkStore, now = new Date()): Promise<'added' | 'no-answer'> {
  const { op, items, keys } = batch;
  const links = batch.links.map((link, i) => (items[i]!.made ? { ...link, createdAt: now.toISOString() } : link));
  const saved: string[] = [];
  let sent = false;
  try {
    for (const [i, link] of links.entries()) {
      if (!items[i]!.made) continue;
      if (store.has(link.slug)) throw new ShortError('slug-taken', 0);
      store.keep({ ...link, unconfirmed: true });
      saved.push(link.slug);
    }
    const send = await signed(deps, publisher, op, { items }, keys);
    sent = true;
    await send();
  } catch (error) {
    if (sent && unanswered(error)) return 'no-answer';
    for (const slug of saved) store.drop(slug);
    throw error;
  }
  for (const link of links) store.keep({ ...link, listed: op.listGeneration });
  return 'added';
}
