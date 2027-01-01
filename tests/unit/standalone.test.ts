// Issues without a publication in Studio (DESIGN 34.8, 34.13): which publications are one, and which
// publication such an issue is published to.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { StudioStore } from '../../packages/adapters-browser/src/index';
import type { CurrentLocalPublication } from '../../packages/core/src/index';
import type { Author } from '../../apps/web/src/studio/author';
import { markStandalone, markedStandalone, standaloneIds } from '../../apps/web/src/studio/standalone';
import { standaloneFor } from '../../apps/web/src/studio/standalone-make';

const kept = new Map<string, string>();
const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
beforeEach(() => {
  kept.clear();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
});
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'localStorage', before);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

type Log = { size: number; coveredSize: number | null } | null;
type Held = { publication: CurrentLocalPublication; log: Log; drafts?: string[] };
const branding = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#000000', publisherMark: true };
const held = (publicationId: string, title: string, log: Log = null, drafts: string[] = []): Held => ({
  publication: { publicationId, title, seed: 's', settingsRevision: 1, description: '', branding, frozenPublicationHash: null, head: null, rssEnabled: false } as unknown as CurrentLocalPublication,
  log,
  drafts,
});

function fakeAuthor(world: Held[]) {
  const writes: string[] = [];
  const author = {
    projectId: 'project-1',
    async call(operation: string, input: { publicationId?: string; title?: string }) {
      if (operation === 'publisher.read') return { publisher: { publisherId: 'P' }, projectRevision: 3 };
      if (operation === 'draft.list') return { items: (world.find((h) => h.publication.publicationId === input.publicationId)?.drafts ?? []).map((id) => ({ id })) };
      if (operation === 'publication.create') {
        writes.push(`create ${input.title}`);
        const made = held(`NEW${writes.length}`, input.title!);
        world.push(made);
        return { publication: made.publication };
      }
      throw new Error(`unexpected ${operation}`);
    },
    async call2(operation: string, input: { publicationId?: string; title?: string }) {
      if (operation === 'publication.list') return { items: world.map(({ publication, log }) => ({ publicationId: publication.publicationId, title: publication.title, publication, log })), nextCursor: null };
      if (operation === 'publication.update') {
        writes.push(`retitle ${input.publicationId} ${input.title}`);
        const found = world.find((h) => h.publication.publicationId === input.publicationId)!;
        return { publication: { publication: { ...found.publication, title: input.title } } };
      }
      throw new Error(`unexpected ${operation}`);
    },
    atProjectRevision: <T>(run: (revision: number) => Promise<T>) => run(3),
  } as unknown as Author;
  return { author, writes };
}

describe('the publication an issue without one is published to', () => {
  const draft = { id: 'd1', title: 'A Postcard' } as never;

  test('is made under the issue\'s title and marked, though a publication already has that name', async () => {
    const { author, writes } = fakeAuthor([held('Z', 'A Postcard', { size: 3, coveredSize: 3 })]);
    const made = await standaloneFor(author, draft, null);
    expect([made.title, writes]).toEqual(['A Postcard', ['create A Postcard']]);
    expect([...markedStandalone('project-1')]).toEqual([made.publicationId]);
  });

  test('is the one made for a publish that was never signed, retitled to the draft\'s title now', async () => {
    markStandalone('project-1', 'S');
    const { author, writes } = fakeAuthor([held('S', 'A Postcrad', null, ['d1'])]);
    expect(await standaloneFor(author, draft, 'S')).toMatchObject({ publicationId: 'S', title: 'A Postcard' });
    expect(writes).toEqual(['retitle S A Postcard']);
  });

  test('is never one that holds an entry, one another draft is in, or one not made for a single issue', async () => {
    markStandalone('project-1', 'PUBLISHED');
    markStandalone('project-1', 'TAKEN');
    const { author, writes } = fakeAuthor([
      held('PUBLISHED', 'A Postcard', { size: 1, coveredSize: 1 }, ['d1']),
      held('TAKEN', 'Other', null, ['d2']),
      held('ZINE', 'The River', null),
    ]);
    await standaloneFor(author, draft, 'PUBLISHED');
    expect(writes).toEqual(['create A Postcard']);
  });
});

describe('without the mark, the rule over signed records', () => {
  /** A store holding one entry per publication: its title, and the title in the publication record it froze. */
  const storeOf = (entries: Record<string, { edition: string; frozen: string }>) =>
    ({
      project: () => ({ readRows: async (publicationId: string) => ({ kind: 'ok', value: entries[publicationId] ? [{ sequence: 1, editionHash: `e:${publicationId}` }] : [] }) }),
      getRecord: async (hash: string) => {
        const [kind, id] = hash.split(':') as [string, string];
        const entry = entries[id]!;
        return { kind: 'ok', value: { record: kind === 'e' ? { title: entry.edition, publicationHash: `p:${id}` } : { title: entry.frozen } } };
      },
    }) as unknown as StudioStore;

  test('finds the one whose signed entry froze its own title, whatever the settings say now', async () => {
    const { author } = fakeAuthor([
      held('ALONE', 'renamed since', { size: 1, coveredSize: 1 }),
      // Settings renamed to the issue's title after publishing: settings are not asked.
      held('ZINE', 'A Postcard', { size: 1, coveredSize: 1 }),
      held('LONGER', 'A Postcard', { size: 2, coveredSize: 2 }),
      held('UNSIGNED', 'A Postcard', { size: 1, coveredSize: null }),
      held('EMPTY', 'A Postcard'),
    ]);
    const same = { edition: 'A Postcard', frozen: 'A Postcard' };
    const found = await standaloneIds(author, storeOf({ ALONE: same, ZINE: { edition: 'A Postcard', frozen: 'The River' }, LONGER: same, UNSIGNED: same }));
    expect([...found.apart]).toEqual(['ALONE']);
    expect([...found.marked]).toEqual([]);
  });

  test('a marked one stays one when its entry is gone', async () => {
    markStandalone('project-1', 'S');
    const { author } = fakeAuthor([held('S', 'A Postcard', { size: 1, coveredSize: 1 })]);
    expect([...(await standaloneIds(author, storeOf({}))).apart]).toEqual(['S']);
  });
});
