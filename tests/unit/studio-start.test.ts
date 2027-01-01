// Where Publish leads, and how a publisher made by the passkey ceremony is saved into Studio's project.
import { describe, expect, test } from 'bun:test';
import type { FoundedPublisher } from '../../packages/adapters-browser/src/index';
import type { CurrentLocalPublication } from '../../packages/core/src/wire';
import type { Author } from '../../apps/web/src/studio/author';
import { nameTaken, placeholderToName, routePublish, usualPublication, type PublishRoute } from '../../apps/web/src/studio/start';
import { commitPublisher, type FoundingStore } from '../../apps/web/src/studio/signin';
import type { LocalId } from '../../packages/adapters-browser/src/storage/local-data';

const publication = (publicationId: string, title: string): CurrentLocalPublication => ({
  publicationId,
  title,
  seed: 's',
  settingsRevision: 1,
  description: '',
  branding: { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#000000', publisherMark: true },
  frozenPublicationHash: null,
  head: null,
  rssEnabled: false,
});

const NONE = { marked: new Set<string>(), apart: new Set<string>() };

/** An author service answering from fixed data, recording each call. */
/** `unsigned`: the ids of publications that have entries and no proven head in this browser. */
function fakeAuthor(world: { publisher: boolean; publications: ReturnType<typeof publication>[]; draftPublication: string | null; revisions?: number[]; unsigned?: string[] }) {
  const calls: string[] = [];
  let read = 0;
  const author = {
    projectId: 'project-1',
    async call(operation: string) {
      calls.push(operation);
      switch (operation) {
        case 'publisher.read':
          return { publisher: world.publisher ? { publisherId: 'P' } : null, selectedAuthorityChain: [], projectRevision: world.revisions?.[read++] ?? 3 };
        case 'publication.list':
          return { items: world.publications, projectRevision: 3, nextCursor: null };
        case 'draft.read':
          return { draft: { id: 'd1', publicationId: world.draftPublication } };
        default:
          throw new Error(`unexpected ${operation}`);
      }
    },
    async call2(operation: string) {
      calls.push(operation);
      if (operation !== 'publication.list') throw new Error(`unexpected ${operation}`);
      return { items: world.publications.map((p) => ({ publication: p, log: world.unsigned?.includes(p.publicationId) ? { size: 1, coveredSize: null } : null })), projectRevision: 3, nextCursor: null };
    },
  } as unknown as Author;
  return { author, calls };
}

describe('Publish leads', () => {
  test('to starting a publication, with a passkey step, when the browser has no publisher', async () => {
    const { author } = fakeAuthor({ publisher: false, publications: [], draftPublication: null });
    expect(await routePublish(author, 'd1', null, NONE)).toEqual({ kind: 'start', hasPublisher: false, rename: null });
  });

  test('to starting a publication without a passkey step when there is a publisher but no publication', async () => {
    const { author } = fakeAuthor({ publisher: true, publications: [], draftPublication: null });
    expect(await routePublish(author, 'd1', null, NONE)).toEqual({ kind: 'start', hasPublisher: true, rename: null });
  });

  test('to naming a first-build placeholder publication instead of publishing under "Untitled publication"', async () => {
    const placeholder = publication('A', 'Untitled publication');
    const { author } = fakeAuthor({ publisher: true, publications: [placeholder], draftPublication: 'A' });
    expect(await routePublish(author, 'd1', null, NONE)).toEqual({ kind: 'start', hasPublisher: true, rename: placeholder });
  });

  test("to the draft's own publication, with the others to pick instead", async () => {
    const own = publication('A', 'The River');
    const other = publication('B', 'Garden Letters');
    const { author } = fakeAuthor({ publisher: true, publications: [own, other], draftPublication: 'A' });
    expect(await routePublish(author, 'd1', 'B', NONE)).toEqual({ kind: 'publish', publication: own, choices: [own, other], notSigned: [] });
  });

  test('for a draft with no publication, to the last one used, with a choice when there are several', async () => {
    const a = publication('A', 'The River');
    const b = publication('B', 'Garden Letters');
    const { author } = fakeAuthor({ publisher: true, publications: [a, b], draftPublication: null });
    expect(await routePublish(author, 'd1', 'A', NONE)).toEqual({ kind: 'publish', publication: a, choices: [a, b], notSigned: [] });
    expect(await routePublish(author, 'd1', null, NONE)).toEqual({ kind: 'publish', publication: b, choices: [a, b], notSigned: [] });
  });

  test('for a draft with no publication and one publication, straight to it', async () => {
    const a = publication('A', 'The River');
    const { author } = fakeAuthor({ publisher: true, publications: [a], draftPublication: null });
    expect(await routePublish(author, 'd1', null, NONE)).toEqual({ kind: 'publish', publication: a, choices: [a], notSigned: [] });
  });

  // DESIGN 29.3 item 10: a publication no signature here covers is never where a draft goes by default.
  test('never by default to a publication no signature here covers, though it was used last or is the newest', async () => {
    const a = publication('A', 'The River');
    const planted = publication('B', 'The River');
    const { author } = fakeAuthor({ publisher: true, publications: [a, planted], draftPublication: null, unsigned: ['B'] });
    const route: PublishRoute = { kind: 'publish', publication: a, choices: [a, planted], notSigned: ['B'] };
    expect(await routePublish(author, 'd1', null, NONE)).toEqual(route);
    expect(await routePublish(author, 'd1', 'B', NONE)).toEqual(route);
  });

  test('to a choice, with nothing assumed, when no signature here covers any publication', async () => {
    const one = publication('A', 'The River');
    const { author } = fakeAuthor({ publisher: true, publications: [one], draftPublication: null, unsigned: ['A'] });
    expect(await routePublish(author, 'd1', 'A', NONE)).toEqual({ kind: 'choose', choices: [one], notSigned: ['A'] });
    const two = publication('B', 'Garden Letters');
    const both = fakeAuthor({ publisher: true, publications: [one, two], draftPublication: null, unsigned: ['A', 'B'] });
    expect(await routePublish(both.author, 'd1', null, NONE)).toEqual({ kind: 'choose', choices: [one, two], notSigned: ['A', 'B'] });
  });

  // DESIGN 29.3 item 11 (fix review 4, R4-1): a placeholder no signature here covers is never named for the writer.
  test('to a new publication, never to naming a placeholder no signature here covers', async () => {
    const planted = publication('A', 'Untitled publication');
    const none = fakeAuthor({ publisher: true, publications: [planted], draftPublication: null, unsigned: ['A'] });
    expect(await routePublish(none.author, 'd1', null, NONE)).toEqual({ kind: 'start', hasPublisher: true, rename: null });
    // A draft an earlier first run put in it is treated as a draft with no publication, here and once one is named.
    const bound = fakeAuthor({ publisher: true, publications: [planted], draftPublication: 'A', unsigned: ['A'] });
    expect(await routePublish(bound.author, 'd1', 'A', NONE)).toEqual({ kind: 'start', hasPublisher: true, rename: null });
    const own = publication('B', 'Field Notes');
    const after = fakeAuthor({ publisher: true, publications: [planted, own], draftPublication: 'A', unsigned: ['A'] });
    expect(await routePublish(after.author, 'd1', 'A', NONE)).toEqual({ kind: 'publish', publication: own, choices: [own], notSigned: [] });
  });

  test('to naming the writer\'s own placeholder when another no signature here covers is listed first', async () => {
    const planted = publication('A', 'Untitled publication');
    const mine = publication('B', 'Untitled publication');
    const { author } = fakeAuthor({ publisher: true, publications: [planted, mine], draftPublication: null, unsigned: ['A'] });
    expect(await routePublish(author, 'd1', null, NONE)).toEqual({ kind: 'start', hasPublisher: true, rename: mine });
    expect(await placeholderToName(author)).toEqual(mine);
    expect(await placeholderToName(fakeAuthor({ publisher: true, publications: [planted], draftPublication: null, unsigned: ['A'] }).author)).toBeNull();
  });

  test('to a publication chosen by name before, though no signature here covers it', async () => {
    const chosen = publication('A', 'The River');
    const { author } = fakeAuthor({ publisher: true, publications: [chosen, publication('B', 'Garden Letters')], draftPublication: 'A', unsigned: ['A'] });
    expect(await routePublish(author, 'd1', null, NONE)).toMatchObject({ kind: 'publish', publication: chosen, notSigned: ['A'] });
  });
});

describe('issues without a publication (DESIGN 34.8)', () => {
  const zine = publication('A', 'The River');
  const single = publication('B', 'A Postcard');

  test('one made here for a single issue is never assumed for a draft and is not offered, though used last and newest', async () => {
    const { author } = fakeAuthor({ publisher: true, publications: [zine, single], draftPublication: null });
    const standalone = { marked: new Set(['B']), apart: new Set(['B']) };
    expect(await routePublish(author, 'd1', 'B', standalone)).toEqual({ kind: 'publish', publication: zine, choices: [zine], notSigned: [] });
    // Without the mark and the rule it is the one a draft goes to.
    expect(await routePublish(author, 'd1', 'B', NONE)).toMatchObject({ publication: single });
    expect(usualPublication([zine, single], 'B', new Set())).toBe(single);
  });

  test('a writer whose only publications are single issues is asked to start one, or to publish on its own', async () => {
    const { author } = fakeAuthor({ publisher: true, publications: [single], draftPublication: null });
    expect(await routePublish(author, 'd1', null, { marked: new Set(['B']), apart: new Set(['B']) })).toEqual({ kind: 'start', hasPublisher: true, rename: null });
  });

  test('one only the rule finds is never assumed, and is still picked by name', async () => {
    const { author } = fakeAuthor({ publisher: true, publications: [single], draftPublication: null });
    expect(await routePublish(author, 'd1', 'B', { marked: new Set(), apart: new Set(['B']) })).toEqual({ kind: 'choose', choices: [single], notSigned: [] });
  });

  test('its title is outside the duplicate-name check, both ways', async () => {
    const { author } = fakeAuthor({ publisher: true, publications: [zine, single], draftPublication: null });
    expect(await nameTaken(author, ' a postcard ', null, new Set())).toBe(true);
    expect(await nameTaken(author, ' a postcard ', null, new Set(['B']))).toBe(false);
    // Renaming the single issue's publication to a zine's name is not refused either.
    expect(await nameTaken(author, 'The River', 'B', new Set())).toBe(true);
    expect(await nameTaken(author, 'The River', 'B', new Set(['B']))).toBe(false);
  });
});

describe('saving the publisher a passkey made', () => {
  const founded = {} as FoundedPublisher;
  const store = (outcomes: unknown[]) => {
    const targets: unknown[] = [];
    const fake: FoundingStore = {
      commitFoundedPublisher: async (_founded, target) => (targets.push(target), outcomes.shift() as never),
    };
    return { fake, targets };
  };
  const stale = { kind: 'conflict', conflict: { code: 'STALE_REVISION', reason: 'stale-revision' } };
  const ok = (projectId: string) => ({ kind: 'ok', value: { projectId, projectRevision: 5, created: true } });

  test('a stale revision commits the same publisher again at the new revision, with no new prompt', async () => {
    const { author } = fakeAuthor({ publisher: false, publications: [], draftPublication: null, revisions: [3, 4] });
    const { fake, targets } = store([stale, ok('project-1')]);
    expect(await commitPublisher(fake, author, founded)).toEqual({ kind: 'ok' });
    expect(targets).toEqual([
      { project: 'existing', projectId: 'project-1', expectedRevision: 3 },
      { project: 'existing', projectId: 'project-1', expectedRevision: 4 },
    ]);
  });

  test('a publisher that already lives in another project is reported, not taken as this one', async () => {
    const { author } = fakeAuthor({ publisher: false, publications: [], draftPublication: null });
    const { fake } = store([{ ...ok('project-2'), value: { projectId: 'project-2', projectRevision: 1, created: false } }]);
    expect(await commitPublisher(fake, author, founded)).toEqual({ kind: 'elsewhere', projectId: 'project-2' as LocalId });
  });

  test('a project that holds another publisher is not retried', async () => {
    const { author } = fakeAuthor({ publisher: false, publications: [], draftPublication: null });
    const { fake, targets } = store([{ kind: 'conflict', conflict: { code: 'STALE_REVISION', reason: 'occupied' } }]);
    expect(await commitPublisher(fake, author, founded)).toEqual({ kind: 'occupied' });
    expect(targets).toHaveLength(1);
  });

  test('a storage failure stops with a sentence, not a retry loop', async () => {
    const { author } = fakeAuthor({ publisher: false, publications: [], draftPublication: null });
    const { fake, targets } = store([{ kind: 'storage-error', error: { code: 'STORAGE_QUOTA' } }]);
    expect((await commitPublisher(fake, author, founded)).kind).toBe('failed');
    expect(targets).toHaveLength(1);
  });
});
