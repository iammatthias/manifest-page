// The uncovered rule (DESIGN 29.3 item 11; fix review 4, R4-1): Studio never names, changes or
// assigns a draft to a publication no signature here covers unless the writer picked it by name.
// The second half scans the source, so a new call site cannot make these writes another way.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CurrentLocalPublication } from '../../packages/core/src/index';
import type { SavedDraft } from '../../packages/editor/src/index';
import { NotChosenError, assignDraft, firstDraft, updatePublication } from '../../apps/web/src/studio/assign';
import type { Author } from '../../apps/web/src/studio/author';
import { makePublication } from '../../apps/web/src/studio/start';

const publication = (publicationId: string, title: string) =>
  ({ publicationId, title, seed: 's', settingsRevision: 1, description: '', branding: { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#000000', publisherMark: true }, frozenPublicationHash: null, head: null, rssEnabled: false }) as unknown as CurrentLocalPublication;

type Log = { size: number; coveredSize: number | null } | null;
/** An author service over fixed publications, recording every write it is asked for. */
function fakeAuthor(logs: Record<string, Log>) {
  const writes: { operation: string; publicationId: unknown }[] = [];
  const write = (operation: string, input: { publicationId?: unknown }) => void writes.push({ operation, publicationId: input.publicationId ?? null });
  const author = {
    projectId: 'project-1',
    async call(operation: string, input: { publicationId?: unknown; title?: string }) {
      if (operation === 'publisher.read') return { publisher: { publisherId: 'P' }, projectRevision: 3 };
      if (operation === 'draft.list') return { items: [] };
      if (operation === 'draft.write' || operation === 'draft.create') return write(operation, input), { draft: { id: 'd1', revision: 2 } };
      if (operation === 'publication.create') return write(operation, { publicationId: 'NEW' }), { publication: publication('NEW', input.title ?? '') };
      throw new Error(`unexpected ${operation}`);
    },
    async call2(operation: string, input: { publicationId?: string; title?: string }) {
      if (operation === 'publication.list') return { items: Object.entries(logs).map(([publicationId, log]) => ({ publicationId, title: publicationId, publication: publication(publicationId, publicationId), log })), nextCursor: null };
      if (operation === 'publication.update') return write(operation, input), { publication: { publication: publication(input.publicationId!, input.title ?? '') } };
      throw new Error(`unexpected ${operation}`);
    },
    atProjectRevision: <T>(run: (revision: number) => Promise<T>) => run(3),
  } as unknown as Author;
  return { author, writes };
}

const draft = { id: 'd1', title: 'T', markdown: 'm', revision: 1 } as unknown as SavedDraft;
const fields = { title: 'Field Notes', description: '', branding: publication('x', 'x').branding };
/** `planted`: entries and no signature here. `signed`: a proven head. `mine`: made here, no entry yet. */
const WORLD = { planted: { size: 1, coveredSize: null }, signed: { size: 2, coveredSize: 1 }, mine: null };

describe('a publication no signature here covers', () => {
  test('is not made a draft\'s publication by Studio, and is by the writer\'s choice', async () => {
    const { author, writes } = fakeAuthor(WORLD);
    await expect(assignDraft(author, draft, 'planted', 'studio')).rejects.toBeInstanceOf(NotChosenError);
    await expect(firstDraft(author, 'planted')).rejects.toBeInstanceOf(NotChosenError);
    expect(writes).toEqual([]);
    await assignDraft(author, draft, 'planted', 'writer');
    expect(writes).toEqual([{ operation: 'draft.write', publicationId: 'planted' }]);
  });

  test('is not named or changed by Studio, and is by the writer\'s choice', async () => {
    const { author, writes } = fakeAuthor(WORLD);
    await expect(updatePublication(author, publication('planted', 'Untitled publication'), fields, 'studio')).rejects.toBeInstanceOf(NotChosenError);
    await expect(makePublication(author, 'Field Notes', { palette: 'paper', typeface: 'serif', layout: 'column', accent: '#000000' }, publication('planted', 'Untitled publication'), null)).rejects.toBeInstanceOf(NotChosenError);
    expect(writes).toEqual([]);
    await updatePublication(author, publication('planted', 'Untitled publication'), fields, 'writer');
    expect(writes).toEqual([{ operation: 'publication.update', publicationId: 'planted' }]);
  });

  test('is one this browser does not list, too', async () => {
    const { author, writes } = fakeAuthor(WORLD);
    await expect(assignDraft(author, draft, 'unknown', 'studio')).rejects.toBeInstanceOf(NotChosenError);
    expect(writes).toEqual([]);
  });
});

test('a publication a signature here covers, or one made here with no entry, is taken as before', async () => {
  const { author, writes } = fakeAuthor(WORLD);
  await assignDraft(author, draft, 'signed', 'studio');
  await firstDraft(author, 'mine');
  await updatePublication(author, publication('mine', 'Untitled publication'), fields, 'studio');
  await makePublication(author, 'Field Notes', { palette: 'paper', typeface: 'serif', layout: 'column', accent: '#000000' }, null, null);
  expect(writes).toEqual([
    { operation: 'draft.write', publicationId: 'signed' },
    { operation: 'draft.create', publicationId: 'mine' },
    { operation: 'publication.update', publicationId: 'mine' },
    { operation: 'publication.create', publicationId: 'NEW' },
  ]);
});

// ---- Nothing goes round the rule ----

const STUDIO = join(import.meta.dir, '../../apps/web/src');
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((file) => (file.isDirectory() ? sources(join(dir, file.name)) : /\.(ts|svelte)$/.test(file.name) && !file.name.endsWith('.test.ts') ? [join(dir, file.name)] : []));
const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
const filesWith = (pattern: RegExp) => sources(STUDIO).filter((file) => pattern.test(code(file))).map((file) => file.slice(STUDIO.length + 1)).sort();
/** The object literal that follows each call of `operation` in `text`, to its matching brace. */
function inputsOf(text: string, operation: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(new RegExp(`\\(\\s*'${operation.replace('.', '\\.')}'\\s*,\\s*\\{`, 'g'))) {
    let depth = 1;
    let at = match.index + match[0].length;
    for (; depth > 0 && at < text.length; at++) depth += text[at] === '{' ? 1 : text[at] === '}' ? -1 : 0;
    found.push(text.slice(match.index + match[0].length, at));
  }
  return found;
}

describe('the source', () => {
  // The operation reference describes the operation; it calls nothing.
  test('writes a publication\'s settings in assign.ts alone', () => {
    expect(filesWith(/'publication\.update'/)).toEqual(['docs/operations.ts', 'studio/assign.ts']);
  });

  test('gives a draft a publication in assign.ts alone: every other draft write names none', () => {
    const writing = filesWith(/\(\s*'draft\.(create|write)'/).filter((file) => file !== 'docs/operations.ts');
    expect(writing).toContain('studio/assign.ts');
    for (const file of writing.filter((name) => name !== 'studio/assign.ts')) {
      const inputs = [...inputsOf(code(join(STUDIO, file)), 'draft.create'), ...inputsOf(code(join(STUDIO, file)), 'draft.write')];
      expect(inputs.length).toBeGreaterThan(0);
      for (const input of inputs) expect([file, /\bpublicationId\b(?!\s*:\s*null\b)/.test(input) || /\.\.\./.test(input)]).toEqual([file, false]);
    }
  });

  test('asks the rule before each of its writes', () => {
    const text = code(join(STUDIO, 'studio/assign.ts'));
    for (const name of ['updatePublication', 'assignDraft', 'firstDraft']) {
      const body = text.slice(text.indexOf(`export async function ${name}(`));
      const first = body.search(/\.call2?\(\s*'(publication\.update|draft\.write|draft\.create)'/);
      expect([name, first > 0 && body.slice(0, first).includes('await take(author, ')]).toEqual([name, true]);
    }
    // Nothing else in the file is exported that writes.
    expect([...text.matchAll(/export (?:async )?function (\w+)/g)].map((match) => match[1])).toEqual(['updatePublication', 'assignDraft', 'firstDraft']);
  });

  test('claims the writer\'s choice in two places: "Publish to", and settings opened from home', () => {
    // Publish's chooser, and SettingsDialog when it shows all of a publication's settings (home's button).
    expect(filesWith(/'writer'/)).toEqual(['studio/PublishDialog.svelte', 'studio/SettingsDialog.svelte', 'studio/assign.ts']);
    const publish = code(join(STUDIO, 'studio/PublishDialog.svelte'));
    expect(publish.match(/'writer'/g)?.length).toBe(1);
    expect(/function choose\(publicationId: string\) \{[^}]*\{[^}]*\}[^}]*bindThenPrepare\(target, 'writer'\)/.test(publish)).toBe(true);
    const settings = code(join(STUDIO, 'studio/SettingsDialog.svelte'));
    expect(settings.match(/'writer'/g)?.length).toBe(1);
    expect(settings).toContain("showing === 'all' ? 'writer' : 'studio'");
  });

  test('picks a placeholder to name through nameable alone, never by position', () => {
    expect(filesWith(/\brename:(?!\s*(?:null\b|CurrentLocalPublication\b|route\.rename\b|placeholder\b|own\b|nameable\())/)).toEqual([]);
    expect(filesWith(/listPublications\(author\)\)\[0\]/)).toEqual([]);
  });
});
