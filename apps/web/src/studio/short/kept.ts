// The short links this browser made for one account (DESIGN 34.6, 34.13): the only place outside the
// link itself that holds an issue key. Each has a storage key of its own, so two tabs never write over
// each other's (34.17 item 3). They go with the account (accounts.ts `sweepAccount`).
import { ShortError, type KeptShortLink, type LinkStore } from '@manifest/short/client';
import { SHORT_LINKS_PREFIX, accountKey, readKey, removeKey, studioStorage, writeKey } from '../local-keys';

const under = (projectId: string) => `${accountKey(SHORT_LINKS_PREFIX, projectId)}.`;

/** Whether a storage key, as a `storage` event names it, is one of this account's short links; null is all of storage cleared. */
export const isLinkKey = (projectId: string, key: string | null) => key === null || key.startsWith(under(projectId));

export function keptLinks(projectId: string): KeptShortLink[] {
  const links: KeptShortLink[] = [];
  try {
    const storage = studioStorage();
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      const key = storage!.key(i)!;
      if (key.startsWith(under(projectId))) links.push(JSON.parse(storage!.getItem(key)!) as KeptShortLink);
    }
  } catch {}
  return links.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Throws when the browser did not save it. */
export function keepLink(projectId: string, link: KeptShortLink): void {
  const key = under(projectId) + link.slug;
  const text = JSON.stringify(link);
  writeKey(key, text);
  // Storage can be blocked or full, which writeKey does not say.
  if (readKey(key) !== text) throw new ShortError('not-kept', 0);
}

export const dropLink = (projectId: string, slug: string): void => removeKey(under(projectId) + slug);

export const linkStore = (projectId: string): LinkStore => ({ keep: (link) => keepLink(projectId, link), drop: (slug) => dropLink(projectId, slug), has: (slug) => readKey(under(projectId) + slug) !== null });
