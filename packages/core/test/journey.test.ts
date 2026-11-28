// SYNTHETIC signer: see software-authenticator.ts.
import { describe, expect, test } from 'bun:test';
import { compileMarkdown, defaultBranding } from '@manifest/content';
import { decodeBase64Url } from '@manifest/protocol';
import { AuthorService, reviewOf } from '../src';
import { conform, defaultSelection, inspect, verified, world } from './harness';

const MARKDOWN = '# Issue one\n\nWe walked to the *river* and back.\n\n- a heron\n- two coots';

describe('author journey', () => {
  test('a new publication gets default branding and RSS off', async () => {
    const w = await world();
    const publication = await w.publication();
    expect(publication.branding).toEqual({ ...(await defaultBranding(publication.publicationId)) });
    expect(publication.rssEnabled).toBe(false);
    const listed = await w.data('publication.list', { projectId: w.projectId, cursor: null, limit: 12 });
    expect(listed.items.map((p) => p.publicationId)).toEqual([publication.publicationId]);
  });

  test('prepare, publish, and the share URL verifies with the compiled document', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, MARKDOWN);
    const prepared = await w.ready(draft.id);
    expect(prepared.state).toBe('ready');
    expect(prepared.preview.verification).toBe('unsigned-preparation');
    expect(w.signer.calls).toBe(0);

    const review = reviewOf(prepared);
    expect(review.publisherFingerprint).toBe(w.publisherId);
    expect(review.publication).toEqual({ publicationId: publication.publicationId, title: 'Field Notes' });
    expect(review.editionTitle).toBe('Issue one');
    expect(review.catalog).toEqual([
      { publicationId: publication.publicationId, title: 'Field Notes', editions: [expect.objectContaining({ isNew: true, included: true, sequence: 1 })] },
    ]);
    expect(review.blockers).toEqual([]);

    const response = await w.publish(prepared.preparationId);
    if (!response.ok) throw new Error(JSON.stringify(response.error));
    const result = response.data;
    expect(w.signer.calls).toBe(1);
    expect(w.phases).toEqual(['prepared', 'awaiting-proof', 'verifying', 'committing', 'published']);
    expect(result.url).toStartWith('https://manifest.page/read#p=');
    expect(result.editionId).toBe(prepared.editionId);

    const inspection = verified(await inspect({ form: 'url', url: result.url! }));
    expect(inspection.contentPolicyValidated).toBe(true);
    expect(inspection.verified.selectedEdition).toBe(result.editionId);
    const edition = inspection.verified.records.get(result.editionId!);
    if (edition?.kind !== 'edition') throw new Error('edition missing');
    const document = inspection.verified.records.get(edition.documentHash);
    const compiled = compileMarkdown(MARKDOWN, []);
    if (!compiled.ok) throw new Error('fixture does not compile');
    expect(document?.kind === 'document' && document.html).toBe(compiled.html);

    // The publication now heads at the new edition, and the service's own inspection agrees.
    const [listed] = (await w.data('publication.list', { projectId: w.projectId, cursor: null, limit: 12 })).items;
    expect(listed?.head).toBe(result.editionId);
    const inspected = await w.data('bundle.inspect', { input: { kind: 'url', url: result.url! }, useLocalLibrary: false });
    expect(inspected).toMatchObject({ valid: true, snapshotHash: result.snapshotHash, publisherId: w.publisherId });
    expect(inspected.availability).toEqual([{ editionId: result.editionId!, state: 'included', missingHashes: [] }]);
  });

  test('a second edition links to the first, both are listed, and the first URL still verifies', async () => {
    const w = await world();
    const publication = await w.publication();
    const first = await w.draft(publication.publicationId, '# One\n\nFirst walk.', 'One');
    const firstResult = await w.publish((await w.ready(first.id)).preparationId);
    if (!firstResult.ok) throw new Error(JSON.stringify(firstResult.error));
    const firstEdition = firstResult.data.editionId!;

    const second = await w.draft(publication.publicationId, '# Two\n\nSecond walk.', 'Two');
    const selection = defaultSelection({
      publications: [{ publicationId: publication.publicationId, editionIds: [firstEdition], contentEditionIds: [firstEdition], head: null }],
    });
    const prepared = await w.ready(second.id, { selection });
    expect(reviewOf(prepared).catalog[0]?.editions.map((e) => [e.title, e.isNew])).toEqual([
      ['One', false],
      ['Two', true],
    ]);
    const secondResult = await w.publish(prepared.preparationId);
    if (!secondResult.ok) throw new Error(JSON.stringify(secondResult.error));

    const inspection = verified(await inspect({ form: 'url', url: secondResult.data.url! }));
    const edition = inspection.verified.records.get(secondResult.data.editionId!);
    expect(edition).toMatchObject({ kind: 'edition', sequence: 2, previous: firstEdition });
    expect(inspection.verified.manifest.publications[0]?.editions.map((e) => e.editionHash)).toEqual([firstEdition, secondResult.data.editionId!]);
    expect(inspection.availability.available).toEqual([firstEdition, secondResult.data.editionId!]);
    expect(inspection.verified.bundle.snapshot).toMatchObject({ sequence: 2, previous: firstResult.data.snapshotHash });
    // Unchanged settings reuse the frozen configuration.
    const firstRecord = inspection.verified.records.get(firstEdition);
    expect(edition?.kind === 'edition' && firstRecord?.kind === 'edition' && edition.publicationHash === firstRecord.publicationHash).toBe(true);

    verified(await inspect({ form: 'url', url: firstResult.data.url! }));
  });

  test('a fresh service continues the stored catalog into a third edition', async () => {
    const w = await world();
    const publication = await w.publication();
    const editions: string[] = [];
    for (const title of ['One', 'Two', 'Three']) {
      const draft = await w.draft(publication.publicationId, `# ${title}`, title);
      // A new service instance over the same store has only stored state to go on.
      const fresh = new AuthorService(w.deps);
      const selection = await fresh.continuingSelection(w.projectId, { includeContent: true });
      const prepared = await w.ready(draft.id, { selection });
      const request = { apiVersion: 1, operation: 'edition.publish', requestId: crypto.randomUUID(), params: { projectId: w.projectId, preparationId: prepared.preparationId } } as const;
      const published = await fresh.call(request);
      conform('edition.publish', request, published);
      if (!published.ok) throw new Error(JSON.stringify(published.error));
      editions.push(published.data.editionId!);
      const inspection = verified(await inspect({ form: 'url', url: published.data.url! }));
      expect(inspection.verified.manifest.publications[0]?.editions.map((e) => e.editionHash)).toEqual(editions);
      expect(inspection.availability.available).toEqual(editions);
    }
  });

  test('changed branding freezes the next publication revision', async () => {
    const w = await world();
    const publication = await w.publication();
    const first = await w.draft(publication.publicationId, '# One');
    const firstResult = await w.publish((await w.ready(first.id)).preparationId);
    if (!firstResult.ok) throw new Error('first publish failed');
    await w.data('publication.update', {
      projectId: w.projectId,
      publicationId: publication.publicationId,
      expectedRevision: publication.settingsRevision,
      title: publication.title,
      description: publication.description,
      branding: { ...publication.branding, palette: publication.branding.palette === 'night' ? 'paper' : 'night' },
      rssEnabled: false,
    });
    const second = await w.draft(publication.publicationId, '# Two');
    const result = await w.publish((await w.ready(second.id)).preparationId);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const inspection = verified(await inspect({ form: 'url', url: result.data.url! }));
    const config = inspection.verified.records.get(inspection.verified.manifest.publications[0]!.publicationHash);
    expect(config).toMatchObject({ kind: 'publication', revision: 2, rssEnabled: false });
  });

  test('bundle.export re-emits the committed snapshot as a URL and as .manifest bytes', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, MARKDOWN);
    const published = await w.publish((await w.ready(draft.id)).preparationId);
    if (!published.ok) throw new Error('publish failed');
    const { snapshotHash, editionId } = published.data;
    const asUrl = await w.data('bundle.export', { sessionId: null, snapshotHash, editionIds: [], selectedEditionId: editionId, outputFormat: 'url' });
    expect(asUrl.url).toBe(published.data.url);
    const asFile = await w.data('bundle.export', { sessionId: null, snapshotHash, editionIds: [], selectedEditionId: null, outputFormat: 'file' });
    expect(asFile.url).toBeNull();
    expect(asFile.byteLength).toBe(decodeBase64Url(asFile.bytes).length);
    expect(verified(await inspect({ form: 'file', bytes: decodeBase64Url(asFile.bytes) })).verified.snapshotHash).toBe(snapshotHash);
  });

  test('local builds produce local links that the service inspects', async () => {
    const w = await world({ readerOrigin: 'http://manifest.localhost:4321' });
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, MARKDOWN);
    const published = await w.publish((await w.ready(draft.id)).preparationId);
    if (!published.ok) throw new Error('publish failed');
    expect(published.data.url).toStartWith('http://manifest.localhost:4321/read#p=');
    const inspected = await w.data('bundle.inspect', { input: { kind: 'url', url: published.data.url! }, useLocalLibrary: false });
    expect(inspected.valid).toBe(true);
  });
});
