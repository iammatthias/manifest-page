// What the shelf lists: drafts, most recent first, and each publication with its editions, newest
// first. Each publication has its own log (publication.list's `log`). Its editions are the rows this
// browser holds, heldFrom+1..size, whose links can be made here, including after it took another
// browser's newer head; the rest are known by number only. Links and files come from link.export,
// which refuses while the head waits for a signature (`signed: false`).
import type { LocalId, StudioStore } from '@manifest/adapters-browser';
import type { CurrentLocalPublication, DataOf2, SettingsMember } from '@manifest/core';
export { numbersText } from '@manifest/core';
import type { DraftId } from '@manifest/editor';
import type { Author } from './author';
import { isExpired } from '@manifest/protocol/v2';
import { parseMarkdown } from '@manifest/editor';

export type ShelfDraft = { id: DraftId; title: string; revision: number; updatedAt: string; publicationId: string | null };
/**
 * An edition this browser holds the record of. `whole`: it holds every record a link of it needs, so
 * its link can be made here. Otherwise it is known by its title and date only (a passkey value that
 * carried its record but not its text).
 */
export type ShelfEdition = { editionId: string; number: number; title: string; createdAt: string; whole: boolean; expiresAt?: string };
/** Where an edition's link is made from: its publication's log. */
export type EditionSource = { publicationId: string };
type Summary2 = DataOf2['publication.list']['items'][number];
/** A publication's log, as the shelf shows it. */
export type ShelfLog = NonNullable<Summary2['log']>;
export type ShelfPublication = {
  publicationId: string;
  title: string;
  /** Null for a publication this browser holds the log of but not the settings. */
  publication: CurrentLocalPublication | null;
  editions: ShelfEdition[];
  /** Null before the first edition. */
  log: ShelfLog | null;
  /** Null before the first edition. */
  source: EditionSource | null;
};
export type Shelf = { drafts: ShelfDraft[]; publications: ShelfPublication[] };
/**
 * What a publication's settings need beyond its settings: its entry count, for the delete confirm;
 * whether anything of it is published (a read comes before a signed change, a signature before a
 * delete); its size; whether no signature here covers any of it (deleted with no prompt, DESIGN 29.3
 * item 6); and the settings that arrived with no signature here, as publication.list reports them.
 */
export type SettingsContext = { entries: number; published: boolean; size: number; unproven: boolean; notSigned: readonly SettingsMember[] };
/** Read from the publication's own listing, so every way into its settings names the same unsigned members (fix review 3, R3-2). */
export const settingsContext = (item: ShelfPublication): SettingsContext => ({
  entries: item.editions.length,
  published: item.log !== null,
  size: item.log?.size ?? 0,
  unproven: unsignedHere(item.log),
  notSigned: item.log?.unsigned?.settings ?? [],
});

const current = (publication: CurrentLocalPublication | (Omit<CurrentLocalPublication, 'rssEnabled'> & { rssEnabled?: boolean })): CurrentLocalPublication => ({
  ...publication,
  rssEnabled: publication.rssEnabled ?? false,
});

type Summary = Omit<ShelfPublication, 'editions' | 'source'>;

/** Every publication in the project, in the order they were made, with its log. */
async function listSummaries(author: Author): Promise<Summary[]> {
  const found: Summary[] = [];
  let cursor: string | null = null;
  do {
    const page: DataOf2['publication.list'] = await author.call2('publication.list', { projectId: author.projectId, cursor, limit: 50 });
    found.push(...page.items.map((item) => ({ publicationId: item.publicationId, title: item.title, publication: item.publication && current(item.publication), log: item.log })));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return found;
}

/** Every publication this browser has the settings of, in the order they were made. */
export async function listPublications(author: Author): Promise<CurrentLocalPublication[]> {
  return (await listSummaries(author)).flatMap(({ publication }) => (publication ? [publication] : []));
}

/**
 * Whether no signed state here covers any of a publication: it has entries, and this browser holds
 * no proven head of it and no vouched one (DESIGN 29.3, 32.4: `coveredSize`). One made here with no
 * entry yet has nothing to cover.
 */
export const unsignedHere = (log: Pick<ShelfLog, 'coveredSize'> | null): boolean => log !== null && log.coveredSize === null;

/** listPublications, with the ids of the publications no signature here covers: never a default, chosen by name only (29.3 item 10). */
export async function listTargets(author: Author): Promise<{ publications: CurrentLocalPublication[]; notSigned: ReadonlySet<string> }> {
  const held = (await listSummaries(author)).flatMap(({ publication, log }) => (publication ? [{ publication, log }] : []));
  return { publications: held.map(({ publication }) => publication), notSigned: new Set(held.filter(({ log }) => unsignedHere(log)).map(({ publication }) => publication.publicationId)) };
}

/** The publications nothing was ever published to. */
export async function neverPublished(author: Author): Promise<ReadonlySet<string>> {
  return new Set((await listSummaries(author)).filter(({ log }) => log === null).map(({ publicationId }) => publicationId));
}

/**
 * Whether no signature here covers `publicationId`, read now. A publication this browser does not
 * list answers true: nothing here says the writer made it.
 */
export async function uncoveredNow(author: Author, publicationId: string): Promise<boolean> {
  const found = (await listSummaries(author)).find((summary) => summary.publicationId === publicationId);
  return !found || unsignedHere(found.log);
}

/** The title of the entry `hash` names, when this browser holds its record. */
export async function recordTitle(store: StudioStore, hash: string): Promise<string | null> {
  const read = await store.getRecord(hash).catch(() => null);
  const record = read?.kind === 'ok' ? (read.value?.record as { kind?: string; title?: unknown } | undefined) : undefined;
  return record?.kind === 'edition' && typeof record.title === 'string' ? record.title : null;
}

/** Whether the record store holds `hash`. */
async function holds(store: StudioStore, hash: unknown): Promise<boolean> {
  if (typeof hash !== 'string') return false;
  const read = await store.getRecord(hash);
  return read.kind === 'ok' && read.value !== null;
}

/**
 * The editions of a publication this browser holds a record of, newest first: its rows and their
 * records. A row below heldFrom, or one whose document or images are not held, is an edition a
 * passkey value carried by title and date only.
 */
async function storedEditions(store: StudioStore, projectId: string, publicationId: string, log: ShelfLog): Promise<{ editions: ShelfEdition[]; lapsed: number[] }> {
  const rows = await store.project(projectId as LocalId).readRows(publicationId, 1, log.size);
  if (rows.kind !== 'ok') return { editions: [], lapsed: [] };
  // Past its time (a reader no longer opens it) but not yet dropped by the store: not listed, not counted.
  const now = Date.now();
  const lapsed = rows.value.filter((row) => row.content === undefined && isExpired(row.expiresAt, now)).map((row) => row.sequence);
  const editions = await Promise.all(
    rows.value.map(async ({ sequence, editionHash, expiresAt, content }) => {
      // Dropped after it expired, or deleted by the author: not listed.
      if (content !== undefined || lapsed.includes(sequence)) return null;
      const read = await store.getRecord(editionHash);
      const record = read.kind === 'ok' ? (read.value?.record as { kind?: string; title?: unknown; createdAt?: unknown; documentHash?: unknown; assetHashes?: unknown } | undefined) : undefined;
      if (record?.kind !== 'edition' || typeof record.title !== 'string' || typeof record.createdAt !== 'string') return null;
      const images: unknown[] = Array.isArray(record.assetHashes) ? record.assetHashes : [];
      const whole = sequence > log.heldFrom && (await holds(store, record.documentHash)) && (await Promise.all(images.map((h) => holds(store, h)))).every(Boolean);
      return { editionId: editionHash, number: sequence, title: record.title, createdAt: record.createdAt, whole, ...(expiresAt === undefined ? {} : { expiresAt }) };
    }),
  );
  return { editions: editions.filter((edition) => edition !== null).reverse(), lapsed };
}

/**
 * Everything the shelf lists, from the list operations and the stored records only: titles, dates
 * and edition entries. Excerpts and links are made later, for what the writer looks at or uses.
 */
export async function readShelf(author: Author, store: StudioStore): Promise<Shelf> {
  const { projectId } = author;
  const drafts: ShelfDraft[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof author.call<'draft.list'>>> = await author.call('draft.list', { projectId, publicationId: null, cursor, limit: 50 });
    for (const item of page.items) drafts.push({ id: item.id as DraftId, title: item.title, revision: item.revision, updatedAt: item.updatedAt, publicationId: item.publicationId });
    cursor = page.nextCursor;
  } while (cursor !== null);

  const summaries = await listSummaries(author);
  const publications = await Promise.all(
    summaries.map(async (summary): Promise<ShelfPublication> => {
      const { log, publicationId } = summary;
      const { editions, lapsed } = log ? await storedEditions(store, projectId, publicationId, log) : { editions: [], lapsed: [] };
      return { ...summary, log: log && { ...log, expired: [...log.expired, ...lapsed] }, editions, source: log ? { publicationId } : null };
    }),
  );
  return { drafts, publications };
}

/**
 * A few words from a draft: the text of its first paragraph as the editor reads it, never Markdown
 * with symbols stripped. Raw HTML and other syntax Writing cannot show stays out.
 */
export function excerptFrom(markdown: string, length = 120): string {
  let found = '';
  parseMarkdown(markdown).descendants((node) => {
    if (found) return false;
    if (node.type.name === 'paragraph') {
      found = node.textContent.replace(/\s+/g, ' ').trim();
      return false;
    }
    return node.type.name !== 'literal_block' && node.type.name !== 'code_block';
  });
  return found.length > length ? `${found.slice(0, length - 1).trimEnd()}…` : found;
}

const excerpts = new Map<string, string>();

/** The excerpt of one draft at one revision, read once and kept. */
export async function draftExcerpt(author: Author, draft: ShelfDraft): Promise<string> {
  const key = `${draft.id}@${draft.revision}`;
  const known = excerpts.get(key);
  if (known !== undefined) return known;
  const { draft: stored } = await author.call('draft.read', { projectId: author.projectId, draftId: draft.id });
  const excerpt = excerptFrom(stored.markdown);
  excerpts.set(key, excerpt);
  return excerpt;
}

/**
 * A publication's newest edition, for showing it again after a reload, and its size: the next
 * edition is number size + 1. `edition` is null when this browser does not hold the newest one.
 */
export async function latestEdition(author: Author, store: StudioStore, publicationId: string): Promise<{ source: EditionSource; edition: ShelfEdition | null; size: number } | null> {
  const found = (await listSummaries(author)).find((item) => item.publicationId === publicationId);
  if (!found?.log) return null;
  const [newest] = (await storedEditions(store, author.projectId, publicationId, found.log)).editions;
  return { source: { publicationId }, edition: newest?.number === found.log.size && newest.whole ? newest : null, size: found.log.size };
}

/**
 * A link to one edition. Null when it is too long for a link. Throws when it is refused (the head
 * waits for a signature, or the edition is not held here).
 */
export async function editionLink(author: Author, source: EditionSource, editionId: string): Promise<string | null> {
  const exported = await author.call2('link.export', { projectId: author.projectId, publicationId: source.publicationId, editionId, outputFormat: 'url' }).catch((error: unknown) => {
    if ((error as { error?: { code?: string } }).error?.code === 'SIZE_LIMIT') return null;
    throw error;
  });
  return exported?.url ?? null;
}

/** The edition as a .manifest file, for Download file. */
export async function editionFile(author: Author, source: EditionSource, editionId: string): Promise<Blob> {
  const { decodeBase64Url } = await import('@manifest/protocol');
  const { bytes } = await author.call2('link.export', { projectId: author.projectId, publicationId: source.publicationId, editionId, outputFormat: 'file' });
  return new Blob([decodeBase64Url(bytes) as BlobPart], { type: 'application/octet-stream' });
}

const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** "Today, 14:05", or "21 Nov 2026". */
export function whenText(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return date.toDateString() === now.toDateString() ? `Today, ${time.format(date)}` : day.format(date);
}

/** "3 May 2027": when an entry expires, for "Until ...". */
export const untilText = (iso: string): string => day.format(new Date(iso));

/** The numbers of a publication's editions whose link this browser cannot make, oldest first: known by number, or by title and date only. An entry that expired or was deleted is not one. */
export function unstored(log: ShelfLog | null, editions: readonly ShelfEdition[]): number[] {
  if (!log) return [];
  const gone = new Set([...editions.filter((edition) => edition.whole).map((edition) => edition.number), ...log.expired, ...(log.deleted ?? [])]);
  return Array.from({ length: log.size }, (_, i) => i + 1).filter((n) => !gone.has(n));
}
