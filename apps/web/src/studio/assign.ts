// The one place a draft is given a publication, and the one place a publication's name and settings
// are written (DESIGN 29.3 item 11). A passkey's value can bring a publication no signature in this
// browser covers. Studio never takes one over: it is not named, not changed and not made a draft's
// publication unless the writer picked it by its name on a screen that marks it "Not signed here".
// Every write below asks `take` first, and tests/unit/assign.test.ts holds that no other file in
// Studio makes these writes.
import type { CurrentLocalPublication } from '@manifest/core';
import type { DraftId, SavedDraft } from '@manifest/editor';
import { AuthorCallError, type Author } from './author';
import type { Expiry } from './expiry';
import { uncoveredNow } from './shelf';

/**
 * Who picked the publication. `writer`: the person, by its name, on a screen that marks one no
 * signature here covers ("Publish to", or its settings opened from home). `studio`: anything else,
 * such as the usual publication, the first run, or a look opened from the writing page.
 */
export type PickedBy = 'writer' | 'studio';

/** Studio picked a publication no signature here covers. The screens never offer this; it is a fault, not a message. */
export class NotChosenError extends Error {
  constructor(readonly publicationId: string) {
    super('Studio does not take over a publication that no signature here covers.');
    this.name = 'NotChosenError';
  }
}

/** The uncovered rule. Whether a signature covers the publication is read here, at the write, never taken from the caller. */
async function take(author: Author, publicationId: string, by: PickedBy): Promise<void> {
  if (by === 'studio' && (await uncoveredNow(author, publicationId))) throw new NotChosenError(publicationId);
}

/**
 * Saves a publication's name, description, look and default expiry (absent keeps it). Its result is
 * a publication.list item.
 */
export async function updatePublication(
  author: Author,
  publication: CurrentLocalPublication,
  fields: { title: string; description: string; branding: CurrentLocalPublication['branding']; expiry?: Expiry },
  by: PickedBy,
): Promise<CurrentLocalPublication> {
  await take(author, publication.publicationId, by);
  const { projectId } = author;
  const target = { projectId, publicationId: publication.publicationId, expectedRevision: publication.settingsRevision, ...fields };
  const saved = (await author.call2('publication.update', target)).publication.publication;
  if (!saved) throw new Error('The publication is missing from this browser.');
  return { ...saved, rssEnabled: saved.rssEnabled ?? false };
}

/**
 * Assigns the draft to a publication with the content the editor confirmed saved. Resolves with the
 * draft at its new revision, for the editor to continue from.
 */
export async function assignDraft(author: Author, draft: SavedDraft, publicationId: string, by: PickedBy): Promise<SavedDraft> {
  await take(author, publicationId, by);
  const { projectId } = author;
  try {
    const written = await author.call('draft.write', {
      projectId,
      draftId: draft.id,
      expectedRevision: draft.revision,
      title: draft.title,
      markdown: draft.markdown,
      publicationId,
    });
    return { ...draft, revision: written.draft.revision as SavedDraft['revision'] };
  } catch (error) {
    if (!(error instanceof AuthorCallError && error.error.code === 'STALE_REVISION')) throw error;
    // The draft moved on in another tab: bind what is stored now.
    const { draft: stored } = await author.call('draft.read', { projectId, draftId: draft.id });
    const written = await author.call('draft.write', {
      projectId,
      draftId: draft.id,
      expectedRevision: stored.revision,
      title: stored.title,
      markdown: stored.markdown,
      publicationId,
    });
    return { id: draft.id, title: stored.title, markdown: stored.markdown, revision: written.draft.revision as SavedDraft['revision'] };
  }
}

/**
 * The first draft of a first run: made after the publication is named, already in it, for the
 * writing page to open on. Null when the browser already has drafts: they are home's to show.
 */
export async function firstDraft(author: Author, publicationId: string): Promise<DraftId | null> {
  const { projectId } = author;
  const { items } = await author.call('draft.list', { projectId, publicationId: null, cursor: null, limit: 1 });
  if (items.length > 0) return null;
  await take(author, publicationId, 'studio');
  const created = await author.atProjectRevision((expectedRevision) => author.call('draft.create', { projectId, publicationId, expectedRevision, title: '', markdown: '' }));
  return created.draft.id as string as DraftId;
}
