// The publication an issue without one is published to (DESIGN 34.8). Loaded with the publish
// dialog, not with the writing page.
import type { CurrentLocalPublication } from '@manifest/core';
import type { SavedDraft } from '@manifest/editor';
import { updatePublication } from './assign';
import type { Author } from './author';
import { listTargets, neverPublished } from './shelf';
import { markStandalone, markedStandalone } from './standalone';
import { DEFAULT_LOOK, makePublication } from './start';

/** Whether no other draft is in this publication, so this draft may take it. */
async function unclaimed(author: Author, publicationId: string, draftId: string): Promise<boolean> {
  const { items } = await author.call('draft.list', { projectId: author.projectId, publicationId, cursor: null, limit: 2 });
  return items.every((item) => item.id === draftId);
}

/**
 * A publication titled with this issue's title, with no entry yet. One made for a publish that was
 * never signed is taken again and retitled: the reader's rule needs the two titles to match, and the
 * draft may have been renamed since. `own` is the draft's current one, taken first.
 */
export async function standaloneFor(author: Author, draft: Pick<SavedDraft, 'id' | 'title'>, own: string | null): Promise<CurrentLocalPublication> {
  const marked = markedStandalone(author.projectId);
  const empty = await neverPublished(author);
  const { publications } = await listTargets(author);
  const candidates = publications.filter((publication) => marked.has(publication.publicationId) && empty.has(publication.publicationId));
  candidates.sort((a, b) => Number(b.publicationId === own) - Number(a.publicationId === own));
  for (const publication of candidates) {
    if (!(await unclaimed(author, publication.publicationId, draft.id))) continue;
    if (publication.title === draft.title) return publication;
    return updatePublication(author, publication, { title: draft.title, description: publication.description, branding: publication.branding }, 'studio');
  }
  const made = await makePublication(author, draft.title, DEFAULT_LOOK, null, null);
  markStandalone(author.projectId, made.publicationId);
  return made;
}
