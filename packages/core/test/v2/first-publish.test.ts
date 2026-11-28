// SYNTHETIC keys: see ./support.ts. The first publish with one identity passkey (DESIGN 27): the
// identity founded with one prompt (epoch 0 unapproved, DESIGN 24.12), then one prompt by that
// passkey that signs the publication's first head and writes the whole value. A fresh AuthorService
// over the same store stands in for a reloaded Studio page.
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { AuthorService } from '../../src';
import { commitmentOf, identityBlob, opened, over2, perform, prepare2, publishPrepared, readable, v2World, identityValue } from './support';

describe('first publish with one identity passkey', () => {
  test('prepare, publish: the link verifies, the value holds the entry, and a reload prepares again', async () => {
    const w = await v2World();
    const publication = await w.publication('Field Notes');
    const draft = await w.draft(publication.publicationId);
    const { publicationId } = publication;
    let [item] = (await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 50 })).items;
    expect(item).toMatchObject({ publicationId, log: null });

    // A reload loses the ceremony: the page prepares again.
    const prepared = await prepare2(w, draft.id);
    if (prepared.state === 'blocked' || prepared.state === 'unsigned') throw new Error('blocked');
    expect(prepared.ceremony).toMatchObject({ kind: 'publish', publicationId, credentialId: encodeBase64Url(w.authenticator.credentialId), input: { purpose: 'publication-head', commitmentHash: await commitmentOf(w, prepared.preview.head) } });
    const reloaded = over2(w.store, { profile: w.deps.profile, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, now: w.now, random: w.random }, w.projectId);
    expect(reloaded.service).toBeInstanceOf(AuthorService);
    expect(await reloaded.error2('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(w.authenticator, prepared.ceremony), written: true })).toMatchObject({
      code: 'STALE_PREPARATION',
      diagnosticCode: 'ceremony-not-found',
    });
    // That tap wrote, so the passkey holds a value this browser never committed (S3): the copy is stale, and the page prepares again.
    expect((await w.data2('identity.read', { projectId: w.projectId })).passkey).toBe('stale');
    const again = await prepare2(w, draft.id);
    if (again.state === 'blocked' || again.state === 'unsigned') throw new Error('blocked');

    const published = await publishPrepared(w, w.authenticator, again, true);
    const link = await readable(published.url!);
    expect([link.entry.hash, link.head.publisherId, link.size, link.signer.keyId]).toEqual([published.editionId, w.publisherId, 1, w.founded.publisher.foundingKey.keyId]);
    // The founding certificate the link carries has no approval: the gate's one prompt.
    expect(link.link.authorityChain[0]!.approvals).toEqual([]);

    // The value holds the publication and its entry; the head this ceremony signed has no proof in it.
    const value = await identityValue(w);
    expect(value.publications.map((p) => [p.publication.publication.publicationId, p.publication.size, p.proof])).toEqual([[publicationId, 1, null]]);
    expect(value.publications[0]!.publication.editions?.records.map((r) => ('title' in r ? r.title : r.kind))).toEqual(['Issue one']);
    [item] = (await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 50 })).items;
    expect(item).toMatchObject({ log: { size: 1, signed: true, needsSignature: false } });
    expect(await w.data2('identity.read', { projectId: w.projectId })).toEqual({ passkey: 'current', unread: null, publications: 1, unsigned: [] });

    // A retry with another requestId replays the receipt; the next preparation warns of a repeat.
    expect(await reloaded.data2('edition.publish', { projectId: w.projectId, preparationId: again.preparationId, ceremonyId: again.ceremony.ceremonyId, proof: await perform(w.authenticator, again.ceremony), written: true })).toEqual(published);
    expect(await w.data2('edition.prepare', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' })).toMatchObject({
      state: 'ready',
      diagnostics: [expect.objectContaining({ code: 'repeats-latest-edition' })],
    });
  });

  test('a ceremony prepared before another browser state change is stale, and a write it made leaves the copy stale', async () => {
    const w = await v2World();
    const publication = await w.publication('Field Notes');
    const draft = await w.draft(publication.publicationId);
    const prepared = await prepare2(w, draft.id);
    if (prepared.state === 'blocked' || prepared.state === 'unsigned') throw new Error('blocked');
    // Something moves the identity row (a deletion elsewhere in the project) after the ceremony was prepared.
    const other = await w.publication('Recipes');
    const otherDraft = await w.draft(other.publicationId, '# R1\n\nText.', 'R1');
    const first = await prepare2(w, otherDraft.id);
    if (first.state === 'blocked' || first.state === 'unsigned') throw new Error('blocked');
    await publishPrepared(w, w.authenticator, first);
    expect(await w.data2('identity.read', { projectId: w.projectId })).toMatchObject({ passkey: 'current' });
    // The older ceremony's get() wrote its value (without Recipes) before core refused it.
    expect(await w.error2('edition.publish', { projectId: w.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(w.authenticator, prepared.ceremony), written: true })).toMatchObject({
      code: 'STALE_PREPARATION',
      diagnosticCode: 'identity-moved',
    });
    expect((await w.data2('identity.read', { projectId: w.projectId })).passkey).toBe('stale');
  });
});
