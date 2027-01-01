// The home page lists a draft once: a draft that says exactly what an edition of its publication
// says is that edition, not a second entry under Drafts.
import { describe, expect, test } from 'bun:test';
import type { DraftId } from '../../packages/editor/src/index';
import { publishedDrafts, type Candidate } from '../../apps/web/src/studio/home';
import type { ShelfDraft } from '../../apps/web/src/studio/shelf';

const draft = (id: string, title: string, publicationId: string | null, revision = 1): ShelfDraft => ({ id: id as DraftId, title, revision, updatedAt: '2026-11-21T00:00:00Z', publicationId });
const html: Record<string, string> = { a: '<p>river</p>', b: '<p>heron</p>', 'a-edited': '<p>river, then rain</p>' };
const signed: Record<string, string> = { e1: '<p>river</p>', e2: '<p>heron</p>', e3: '<p>river</p>' };
const compiled: string[] = [];
const matching = {
  draftHtml: async (d: ShelfDraft) => (compiled.push(d.id), html[d.id] ?? null),
  editionHtml: async (id: string) => signed[id] ?? null,
};
const editions: Candidate[] = [
  { editionId: 'e2', publicationId: 'p1', title: 'Heron' },
  { editionId: 'e1', publicationId: 'p1', title: 'River' },
];

describe('publishedDrafts', () => {
  test('a published, unedited draft matches its edition', async () => {
    expect([...(await publishedDrafts([draft('a', 'River', 'p1'), draft('b', 'Heron', 'p1')], editions, matching))]).toEqual([
      ['a' as DraftId, 'e1'],
      ['b' as DraftId, 'e2'],
    ]);
  });

  test('a published draft edited afterwards is work in progress again', async () => {
    expect((await publishedDrafts([draft('a-edited', 'River', 'p1')], editions, matching)).size).toBe(0);
    expect((await publishedDrafts([draft('a', 'River, retitled', 'p1')], editions, matching)).size).toBe(0);
  });

  test('a draft with no publication, or of another publication, is never an edition', async () => {
    compiled.length = 0;
    expect((await publishedDrafts([draft('a', 'River', null), draft('b', 'Heron', 'p2')], editions, matching)).size).toBe(0);
    expect(compiled).toEqual([]);
  });

  test('a draft published twice unchanged matches the newer edition', async () => {
    const twice: Candidate[] = [{ editionId: 'e3', publicationId: 'p1', title: 'River' }, ...editions];
    expect((await publishedDrafts([draft('a', 'River', 'p1')], twice, matching)).get('a' as DraftId)).toBe('e3');
  });

  test('only drafts whose title matches an edition are compiled, and one that does not compile is a draft', async () => {
    compiled.length = 0;
    expect((await publishedDrafts([draft('x', 'River', 'p1'), draft('y', 'Untouched', 'p1')], editions, matching)).size).toBe(0);
    expect(compiled).toEqual(['x']);
  });
});
