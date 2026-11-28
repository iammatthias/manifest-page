// What the home page needs beyond the shelf's lists: which drafts are already published (so they
// are not listed twice, as a draft and as an edition), and a compact fact of what this browser holds.
//
// A draft is published when its title and compiled document are exactly an edition of its own
// publication. Nothing records "this draft was published": it is worked out from what is stored, so
// drafts published before this existed are classified too, and an edit after publishing (a changed
// title or text) brings the draft back to the list at once. Results are kept per draft revision.
import type { StudioStore } from '@manifest/adapters-browser';
import type { Compile } from '@manifest/core';
import type { DraftId } from '@manifest/editor';
import type { DocumentRecord, EditionRecord } from '@manifest/protocol';
import type { Author } from './author';
import type { ShelfDraft, ShelfPublication } from './shelf';

/** An edition a draft could repeat. */
export type Candidate = { editionId: string; publicationId: string; title: string };

export type Matching = {
  /** The html of the draft as it would be signed, or null when it does not compile. */
  draftHtml: (draft: ShelfDraft) => Promise<string | null>;
  /** The signed html of an edition, or null when it is not stored here. */
  editionHtml: (editionId: string) => Promise<string | null>;
};

/**
 * Drafts that say exactly what an edition of their own publication says, each with that edition.
 * `candidates` are newest first, so a draft published twice unchanged matches the newer edition.
 * Only drafts whose title equals an edition's title are compiled.
 */
export async function publishedDrafts(drafts: readonly ShelfDraft[], candidates: readonly Candidate[], matching: Matching): Promise<Map<DraftId, string>> {
  const found = new Map<DraftId, string>();
  await Promise.all(
    drafts.map(async (draft) => {
      if (!draft.publicationId || !draft.title) return;
      const same = candidates.filter((c) => c.publicationId === draft.publicationId && c.title === draft.title);
      if (same.length === 0) return;
      const html = await matching.draftHtml(draft);
      if (html === null) return;
      for (const candidate of same) {
        if ((await matching.editionHtml(candidate.editionId)) === html) {
          found.set(draft.id, candidate.editionId);
          return;
        }
      }
    }),
  );
  return found;
}

const known = new Map<string, string | null>();
const revisionKey = (draft: Pick<ShelfDraft, 'id' | 'revision'>) => `${draft.id}@${draft.revision}`;

/** Publishing tells the home page at once, so it need not compile the draft to find out. */
export function notePublished(draft: Pick<ShelfDraft, 'id' | 'revision'>, editionId: string): void {
  known.set(revisionKey(draft), editionId);
}

/** An edition was deleted: a draft that said exactly what it said is a draft again. */
export function forgetPublished(editionId: string): void {
  for (const [key, known_] of known) if (known_ === editionId) known.delete(key);
}

/** The published drafts on the shelf, read from the store and the compiler, remembered per revision. */
export async function readPublishedDrafts(author: Author, store: StudioStore, compile: Compile, drafts: readonly ShelfDraft[], publications: readonly ShelfPublication[]): Promise<Map<DraftId, string>> {
  const result = new Map<DraftId, string>();
  const unknown = drafts.filter((draft) => {
    const key = revisionKey(draft);
    if (!known.has(key)) return true;
    const editionId = known.get(key);
    if (editionId) result.set(draft.id, editionId);
    return false;
  });
  if (unknown.length === 0) return result;
  const candidates = publications.flatMap(({ publicationId, editions }) => editions.map((e) => ({ editionId: e.editionId, publicationId, title: e.title })));
  const record = async (hash: string) => {
    const read = await store.getRecord(hash);
    return read.kind === 'ok' ? (read.value?.record ?? null) : null;
  };
  const matched = await publishedDrafts(unknown, candidates, {
    async draftHtml(draft) {
      const { draft: stored } = await author.call('draft.read', { projectId: author.projectId, draftId: draft.id });
      // The Worker compiler stops itself at the processing deadline.
      const outcome = await compile(stored.markdown, stored.assetHashes, new AbortController().signal).catch(() => null);
      return outcome?.kind === 'compiled' && outcome.result.ok ? outcome.result.html : null;
    },
    async editionHtml(editionId) {
      const edition = (await record(editionId)) as Partial<EditionRecord> | null;
      if (edition?.kind !== 'edition' || typeof edition.documentHash !== 'string') return null;
      const document = (await record(edition.documentHash)) as Partial<DocumentRecord> | null;
      return document?.kind === 'document' && typeof document.html === 'string' ? document.html : null;
    },
  });
  for (const draft of unknown) {
    const editionId = matched.get(draft.id) ?? null;
    known.set(revisionKey(draft), editionId);
    if (editionId) result.set(draft.id, editionId);
  }
  return result;
}
