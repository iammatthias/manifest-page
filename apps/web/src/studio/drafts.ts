import type { DataOf, DraftListData } from '@manifest/core';
import type { Draft, DraftId, DraftService, DraftSummary, Revision } from '@manifest/editor';
import { AuthorCallError, plainMessage, type Author } from './author';
import { excerptFrom } from './shelf';

const toEditor = (draft: DataOf['draft.read']['draft']): Draft => ({
  id: draft.id as DraftId,
  title: draft.title,
  markdown: draft.markdown,
  revision: draft.revision as Revision,
});


/** The asset hashes a draft has attached, for compiling it. */
export const draftAssets = async (author: Author, draftId: string) => (await author.call('draft.read', { projectId: author.projectId, draftId })).draft.assetHashes;

/**
 * The editor's draft operations over the author service. A draft keeps its publication when it is
 * saved; a new draft has none until it is published.
 */
export function draftService(author: Author): DraftService {
  const { projectId } = author;
  const read = async (draftId: string) => (await author.call('draft.read', { projectId, draftId })).draft;

  return {
    load: async (id) => toEditor(await read(id)),

    async save(id, { title, markdown }, expectedRevision) {
      try {
        const { draft } = await author.call('draft.write', { projectId, draftId: id, expectedRevision, title, markdown });
        return { kind: 'saved', revision: draft.revision as Revision };
      } catch (error) {
        if (!(error instanceof AuthorCallError)) return { kind: 'failed', message: String(error) };
        if (error.error.code !== 'STALE_REVISION') return { kind: 'failed', message: plainMessage(error.error) };
        try {
          return { kind: 'conflict', current: toEditor(await read(id)) };
        } catch {
          return { kind: 'failed', message: plainMessage(error.error) };
        }
      }
    },

    async create({ title, markdown }) {
      const { draft } = await author.atProjectRevision((expectedRevision) =>
        author.call('draft.create', { projectId, publicationId: null, expectedRevision, title, markdown }),
      );
      return toEditor(draft);
    },

    async list() {
      const summaries: DraftSummary[] = [];
      let cursor: string | null = null;
      do {
        const page: DraftListData = await author.call('draft.list', { projectId, publicationId: null, cursor, limit: 50 });
        for (const { id, title } of page.items) {
          summaries.push({ id: id as DraftId, title, excerpt: excerptFrom((await read(id)).markdown) });
        }
        cursor = page.nextCursor;
      } while (cursor !== null);
      return summaries;
    },
  };
}
