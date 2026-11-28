// Which draft opens once the gate has opened this browser's project, and where `/` lands.
import type { DraftId } from '@manifest/editor';
import type { Author } from './author';
import { LAST_DRAFT_PREFIX, accountKey, readKey, writeKey } from './local-keys';

/** Remembers the draft that is open in the account, so the next visit to it opens it again. */
export function rememberDraft(projectId: string, id: DraftId): void {
  writeKey(accountKey(LAST_DRAFT_PREFIX, projectId), id);
}

const lastDraft = (projectId: string) => readKey(accountKey(LAST_DRAFT_PREFIX, projectId));

/**
 * The draft that opens: the one the address names, else the last one open in this browser, else the
 * most recently edited, else a new empty draft with no publication. Found again on reload rather than
 * created twice: a new draft is only made when the project has none.
 */
export async function openDraft(author: Author, requested: string | null): Promise<DraftId> {
  const { projectId } = author;
  const { items } = await author.call('draft.list', { projectId, publicationId: null, cursor: null, limit: 50 });
  const wanted = [requested, lastDraft(projectId)].find((id) => id && items.some((draft) => draft.id === id));
  const found = wanted ?? items[0]?.id;
  if (found) return found as DraftId;
  const created = await author.atProjectRevision((expectedRevision) =>
    author.call('draft.create', { projectId, publicationId: null, expectedRevision, title: '', markdown: '' }),
  );
  return created.draft.id as string as DraftId;
}

/**
 * Where `/` lands. With no entry yet and at most one untouched empty draft, the writing page: a
 * writer who named a publication and wrote nothing returns to the page they left, not to a home
 * that would list an "Untitled" draft. With any entry or any writing, home.
 */
export async function landsOnWriting(author: Author): Promise<boolean> {
  const { projectId } = author;
  const [{ items }, publications] = await Promise.all([
    author.call('draft.list', { projectId, publicationId: null, cursor: null, limit: 2 }),
    author.call2('publication.list', { projectId, cursor: null, limit: 50 }),
  ]);
  if (publications.items.some((item) => item.log !== null) || items.length !== 1) return false;
  const only = items[0]!;
  if (only.title !== '') return false;
  const { draft } = await author.call('draft.read', { projectId, draftId: only.id });
  return draft.markdown === '';
}
