// What pressing Publish leads to, and the steps that start a publication (flow.md, screens 3 and 4).
// Every entry reads the store again, so a cancel, a failure or a reload at any point resumes from
// what was actually saved: nothing half-made blocks a second try.
import type { CurrentLocalPublication, DataOf2 } from '@manifest/core';
import { parseBranding, type Branding } from '@manifest/content/reader';
import { updatePublication } from './assign';
import type { Author } from './author';
import { listPublications, listTargets } from './shelf';
import { pendingStartKey } from './local-keys';
import type { Standalone } from './standalone';

/** What the look chooser edits, and what a publication signs as its look: the ground (a name or its colour), the type, the layout and the accent. */
export type LookChoice = Pick<Branding, 'palette' | 'typeface' | 'layout' | 'accent'>;

/** Preselected so a writer can go on without choosing. */
export const DEFAULT_LOOK: LookChoice = { palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8C3B2E' };

export const brandingOf = (look: LookChoice): Branding => ({ version: 1, palette: look.palette, typeface: look.typeface, layout: look.layout, accent: look.accent, publisherMark: true });
export const lookChoiceOf = (branding: { palette: string; typeface: string; layout: string; accent: string }): LookChoice => {
  const parsed = parseBranding({ version: 1, publisherMark: true, palette: branding.palette, typeface: branding.typeface, layout: branding.layout, accent: branding.accent });
  return parsed.ok ? { palette: parsed.branding.palette, typeface: parsed.branding.typeface, layout: parsed.branding.layout, accent: parsed.branding.accent } : DEFAULT_LOOK;
};
export const sameLook = (a: LookChoice, b: LookChoice) => a.palette === b.palette && a.typeface === b.typeface && a.layout === b.layout && a.accent === b.accent;

/** The first build named every publication this; it was never the writer's choice. */
const PLACEHOLDER_TITLE = 'Untitled publication';
export const isNamed = (publication: CurrentLocalPublication) => publication.title !== PLACEHOLDER_TITLE;
/** No issue without a publication is given the placeholder's title (DESIGN 34.13). */
export const isPlaceholderTitle = (title: string) => title.trim() === PLACEHOLDER_TITLE;

export type PublishRoute =
  /** No named publication yet: start one. `rename` is a first-build publication to name instead of creating one. */
  | { kind: 'start'; hasPublisher: boolean; rename: CurrentLocalPublication | null }
  /** Publish to `publication`; `choices` holds every named publication that may be picked instead, and `notSigned` the ids among them that no signature here covers. One made here for a single issue is never among them. */
  | { kind: 'publish'; publication: CurrentLocalPublication; choices: CurrentLocalPublication[]; notSigned: string[] }
  /** Every named publication is one no signature here covers: Publish asks which, and assumes none (DESIGN 29.3 item 10). */
  | { kind: 'choose'; choices: CurrentLocalPublication[]; notSigned: string[] };

/**
 * Where a draft with no publication goes: the publication used last, else the newest. Publish sends
 * it there, and "Look" opens that look. Never one that no signature here covers (`notSigned`): a
 * passkey's value can carry such a publication, so it is reached by its name alone (29.3 item 10).
 */
export function usualPublication(named: readonly CurrentLocalPublication[], lastUsed: string | null, notSigned: ReadonlySet<string>) {
  const signed = named.filter((publication) => !notSigned.has(publication.publicationId));
  return signed.find((publication) => publication.publicationId === lastUsed) ?? signed.at(-1);
}

/**
 * The first-build placeholder a new name goes to, instead of making a publication: the writer's own
 * only. One no signature here covers is never named for them (`notSigned`; 29.3 item 11), so the
 * name makes a new publication and the arrived one stays listed, marked, on home.
 */
export const nameable = (publications: readonly CurrentLocalPublication[], notSigned: ReadonlySet<string>): CurrentLocalPublication | null =>
  publications.find((publication) => !isNamed(publication) && !notSigned.has(publication.publicationId)) ?? null;

/** `nameable`, read from this browser now, for the first run. */
export async function placeholderToName(author: Author): Promise<CurrentLocalPublication | null> {
  const { publications, notSigned } = await listTargets(author);
  return nameable(publications, notSigned);
}

/**
 * Where Publish goes for this draft: its own publication when it has a named one, else the last one
 * used (or the newest) that a signature here covers, else a choice among the ones none covers, else
 * starting a publication.
 */
export async function routePublish(author: Author, draftId: string, lastUsed: string | null, standalone: Standalone): Promise<PublishRoute> {
  const { projectId } = author;
  const { publisher } = await author.call('publisher.read', { projectId });
  const { publications, notSigned } = publisher ? await listTargets(author) : { publications: [], notSigned: new Set<string>() };
  // An issue without a publication is never assumed for a draft (DESIGN 34.8), and one made here for a single issue is not offered.
  const named = publications.filter((publication) => isNamed(publication) && !standalone.marked.has(publication.publicationId));
  const { draft } = await author.call('draft.read', { projectId, draftId });
  const found = publications.find((publication) => publication.publicationId === draft.publicationId);
  // A draft in a placeholder no signature here covers was put there by an earlier first run, not by
  // the writer: it goes on as a draft with no publication, and Publish assigns it afresh.
  const own = found && (isNamed(found) || !notSigned.has(found.publicationId)) ? found : undefined;
  if (own && !isNamed(own)) return { kind: 'start', hasPublisher: true, rename: own };
  const marked = named.filter((publication) => notSigned.has(publication.publicationId)).map((publication) => publication.publicationId);
  if (own) return { kind: 'publish', publication: own, choices: named, notSigned: marked };
  if (named.length === 0) return { kind: 'start', hasPublisher: !!publisher, rename: nameable(publications, notSigned) };
  // A draft with no publication yet goes to the last one used, with a choice when there are several.
  const target = usualPublication(named.filter((publication) => !standalone.apart.has(publication.publicationId)), lastUsed, notSigned);
  if (!target) return { kind: 'choose', choices: named, notSigned: marked };
  return { kind: 'publish', publication: target, choices: named, notSigned: marked };
}

// ---- the writer's choices, kept across a reload until the publication exists ----

export type StartStep = 'name' | 'look';
/** `made` is the publication once it exists, so a reload after that point reuses it instead of making another. */
export type PendingStart = { name: string; look: LookChoice; step: StartStep; made?: string };

const pendingKey = pendingStartKey;

export function loadPending(projectId: string): PendingStart | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(pendingKey(projectId)) ?? 'null') as PendingStart | null;
    if (!parsed || typeof parsed.name !== 'string' || !parsed.look) return null;
    return { ...parsed, look: lookChoiceOf({ ...DEFAULT_LOOK, ...parsed.look }) };
  } catch {
    return null;
  }
}

export function savePending(projectId: string, pending: PendingStart): void {
  try {
    localStorage.setItem(pendingKey(projectId), JSON.stringify(pending));
  } catch {}
}

export function clearPending(projectId: string): void {
  try {
    localStorage.removeItem(pendingKey(projectId));
  } catch {}
}

// ---- the steps that write ----

/**
 * Whether this browser knows a named publication: one made here, or one a passkey's list brought,
 * even before its settings are held here. The first run names one when there is none.
 */
export async function hasNamedPublication(author: Author): Promise<boolean> {
  const { projectId } = author;
  let cursor: string | null = null;
  do {
    const page: DataOf2['publication.list'] = await author.call2('publication.list', { projectId, cursor, limit: 50 });
    if (page.items.some((item) => item.title !== PLACEHOLDER_TITLE)) return true;
    cursor = page.nextCursor;
  } while (cursor !== null);
  return false;
}

/**
 * Whether another publication of the writer's already has this name (ignoring case and edges).
 * `except` is the one being renamed. Issues without a publication (`standalone`) are outside the check
 * both ways: their titles are issue titles, which may repeat.
 */
export async function nameTaken(author: Author, name: string, except: string | null, standalone: ReadonlySet<string>): Promise<boolean> {
  if (except !== null && standalone.has(except)) return false;
  const wanted = name.trim().toLowerCase();
  return (await listPublications(author)).some((publication) => publication.publicationId !== except && !standalone.has(publication.publicationId) && isNamed(publication) && publication.title.trim().toLowerCase() === wanted);
}

/**
 * Makes the publication the writer named: names a first-build placeholder when there is one, reuses
 * the one this start already made before a reload (`made`), and otherwise creates it. Two
 * publications may not share a name, which the screens check with nameTaken (amendments.md; MP-PUB-003 allows it).
 */
export async function makePublication(
  author: Author,
  name: string,
  look: LookChoice,
  rename: CurrentLocalPublication | null,
  made: string | null,
): Promise<CurrentLocalPublication> {
  const { projectId } = author;
  const { publisher } = await author.call('publisher.read', { projectId });
  if (!publisher) throw new Error('There is no publisher in this browser yet.');
  if (rename) return updatePublication(author, rename, { title: name, description: rename.description, branding: brandingOf(look) }, 'studio');
  const existing = made ? (await listPublications(author)).find((publication) => publication.publicationId === made) : undefined;
  if (existing) return existing;
  const { publication } = await author.atProjectRevision((expectedRevision) =>
    author.call('publication.create', { projectId, expectedRevision, publisherId: publisher.publisherId, title: name, description: '', branding: brandingOf(look) }),
  );
  return publication;
}
