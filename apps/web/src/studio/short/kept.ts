// The short links this browser made for one account (DESIGN 34.6, 34.13): the only place outside the
// link itself that holds an issue key. The key is swept with the account (local-keys.ts PROJECT_PREFIXES).
import type { KeptShortLink } from '../../short/client';
import { SHORT_LINKS_PREFIX, accountKey, readKey, writeKey } from '../local-keys';

/** `listed`: the list generation this browser listed it at, or null. It is listed while the list is on at that generation. */
export type Kept = KeptShortLink & { listed: number | null };

export function keptLinks(projectId: string): Kept[] {
  try {
    const value: unknown = JSON.parse(readKey(accountKey(SHORT_LINKS_PREFIX, projectId)) ?? '[]');
    return Array.isArray(value) ? (value as Kept[]) : [];
  } catch {
    return [];
  }
}

const store = (projectId: string, links: Kept[]) => writeKey(accountKey(SHORT_LINKS_PREFIX, projectId), JSON.stringify(links));

export const keepLink = (projectId: string, link: Kept) => store(projectId, [...keptLinks(projectId).filter((other) => other.slug !== link.slug), link]);

export const dropLink = (projectId: string, slug: string) => store(projectId, keptLinks(projectId).filter((link) => link.slug !== slug));
