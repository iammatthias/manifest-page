// The short links this browser made for one account (DESIGN 34.6, 34.13): the only place outside the
// link itself that holds an issue key. The key is swept with the account (local-keys.ts PROJECT_PREFIXES).
import { ShortError, type KeptShortLink, type Put, type PutStore } from '../../short/client';
import { SHORT_LINKS_PREFIX, accountKey, readKey, writeKey } from '../local-keys';

/** `listed`: the list generation this browser listed it at, or null. It is listed while the list is on at that generation. */
export type Kept = KeptShortLink & { listed: number | null };
/** `unanswered`: what was sent to make it, until the Worker's answer is known. No screen shows such a link. */
type Entry = Kept & { unanswered?: Omit<Put, 'link'> };

function entries(projectId: string): Entry[] {
  try {
    const value: unknown = JSON.parse(readKey(accountKey(SHORT_LINKS_PREFIX, projectId)) ?? '[]');
    return Array.isArray(value) ? (value as Entry[]) : [];
  } catch {
    return [];
  }
}

/** Saves `entry` in place of the one with its words, or only takes that one out. Throws when the browser did not save. */
function save(projectId: string, slug: string, entry: Entry | null) {
  const others = entries(projectId).filter((other) => other.slug !== slug);
  const key = accountKey(SHORT_LINKS_PREFIX, projectId);
  const text = JSON.stringify(entry ? [...others, entry] : others);
  writeKey(key, text);
  // Storage can be blocked or full, which writeKey does not say.
  if (readKey(key) !== text) throw new ShortError('not-kept', 0);
}

export const keptLinks = (projectId: string): Kept[] => entries(projectId).filter((entry) => !entry.unanswered);
export const keepLink = (projectId: string, link: Kept) => save(projectId, link.slug, link);
export const dropLink = (projectId: string, slug: string) => save(projectId, slug, null);

/** The put of this issue that was sent and never answered, if there is one. */
export function unansweredPut(projectId: string, editionId: string): Put | null {
  const entry = entries(projectId).find((other) => other.unanswered && other.editionId === editionId);
  if (!entry) return null;
  const { unanswered, listed: _, ...link } = entry;
  return { link, ...unanswered! };
}

export const putStore = (projectId: string): PutStore => ({
  keep: ({ link, ...unanswered }) => save(projectId, link.slug, { ...link, listed: null, unanswered }),
  drop: ({ link }) => save(projectId, link.slug, null),
});
