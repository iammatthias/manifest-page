// Issues without a publication (DESIGN 34.8 and 34.13): each is an ordinary publication titled with
// its issue's title. This account marks the ones it makes; on another browser the reader's rule over
// signed records finds them again. Studio lists them apart, never picks one for a draft and leaves
// them out of the duplicate-name check. Nothing here closes or deletes a publication.
//
// The rule also answers true for an ordinary publication whose first issue shares its name, so what
// only the rule found is still offered by name; only a mark takes a publication out of "Publish to".
import type { LocalId, StudioStore } from '@manifest/adapters-browser';
import type { DataOf2 } from '@manifest/core';
import { standsAlone } from '@manifest/reader/standalone';
import type { Author } from './author';
import { STANDALONE_PREFIX, accountKey, readKey, writeKey } from './local-keys';

/** The publications this browser made for a single issue. */
export function markedStandalone(projectId: string): Set<string> {
  try {
    const stored: unknown = JSON.parse(readKey(accountKey(STANDALONE_PREFIX, projectId)) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markStandalone(projectId: string, publicationId: string): void {
  writeKey(accountKey(STANDALONE_PREFIX, projectId), JSON.stringify([...markedStandalone(projectId).add(publicationId)]));
}

type Log = DataOf2['publication.list']['items'][number]['log'];

/** The rule over what is signed here alone: entry 1's record and the publication record it froze, never the settings. */
async function signedAlone(store: StudioStore, projectId: string, publicationId: string, log: Log): Promise<boolean> {
  if (log?.size !== 1 || log.coveredSize !== 1) return false;
  const rows = await store.project(projectId as LocalId).readRows(publicationId, 1, 1);
  if (rows.kind !== 'ok' || !rows.value[0]) return false;
  const record = async (hash: string) => {
    const read = await store.getRecord(hash);
    return read.kind === 'ok' ? (read.value?.record as { title?: string; publicationHash?: string } | undefined) : undefined;
  };
  const edition = await record(rows.value[0].editionHash);
  if (edition?.title === undefined || !edition.publicationHash) return false;
  return standsAlone(log.size, (await record(edition.publicationHash))?.title, edition.title);
}

/** `marked`: made here for one issue. `apart`: those, and what the rule finds: listed apart, never assumed for a draft. */
export type Standalone = { marked: ReadonlySet<string>; apart: ReadonlySet<string> };

export async function standaloneIds(author: Author, store: StudioStore): Promise<Standalone> {
  const { projectId } = author;
  const marked = markedStandalone(projectId);
  const found = new Set(marked);
  let cursor: string | null = null;
  do {
    const page: DataOf2['publication.list'] = await author.call2('publication.list', { projectId, cursor, limit: 50 });
    for (const { publicationId, log } of page.items) {
      if (!found.has(publicationId) && (await signedAlone(store, projectId, publicationId, log))) found.add(publicationId);
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return { marked, apart: found };
}
