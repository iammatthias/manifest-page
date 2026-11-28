// SYNTHETIC signer: see software-authenticator.ts.
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'bun:test';
import { decodeBase64Url, encodeBundleJson, gunzipBounded, LIMITS } from '@manifest/protocol';
import { reviewOf } from '../src';
import { inspect, verified, world } from './harness';

/** Text that gzip cannot shrink much, so a modest draft exceeds the URL tier. */
function noise(characters: number) {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const bytes = crypto.getRandomValues(new Uint8Array(characters));
  let text = '';
  for (const [i, byte] of bytes.entries()) text += i % 9 === 8 ? ' ' : letters[byte % 26];
  return text;
}

describe('preparation blockers', () => {
  test('raw HTML prepares with blockers and cannot be published', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, '# Hi\n\n<script>alert(1)</script>');
    // draft.read does not compile, so raw HTML first shows up at preparation.
    const read = await w.data('draft.read', { projectId: w.projectId, draftId: draft.id });
    expect(read.diagnostics).toEqual([]);

    const prepared = await w.prepare(draft.id);
    expect(prepared.state).toBe('blocked');
    expect(prepared.preparationId).toBeNull();
    expect(prepared.diagnostics).toContainEqual(expect.objectContaining({ code: 'raw-html', severity: 'error', fieldPath: '/markdown' }));
    expect(w.signer.calls).toBe(0);
  });

  test('a draft without a title is blocked', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, '# Body', '');
    const prepared = await w.prepare(draft.id);
    expect(prepared.state === 'blocked' && prepared.diagnostics.map((d) => d.code)).toEqual(['missing-title']);
  });

  // MP-CNT-001: an empty body is a draft and saves; an edition needs one visible content node, which readers also require.
  test.each(['', ' \n\t', '&#32;'])('a draft with nothing visible (%j) saves but is blocked from publishing', async (markdown) => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, markdown);
    const read = await w.data('draft.read', { projectId: w.projectId, draftId: draft.id });
    expect(read.diagnostics).toEqual([]);
    const prepared = await w.prepare(draft.id);
    expect(prepared.state === 'blocked' && prepared.diagnostics.map((d) => d.code)).toEqual(['empty-edition']);
    expect(w.signer.calls).toBe(0);
  });

  test('a stale expected draft revision is rejected', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId);
    const error = await w.error('edition.prepare', {
      projectId: w.projectId,
      draftId: draft.id,
      expectedRevision: draft.revision + 1,
      selection: { publications: [], featuredEditionId: null, newEdition: { position: 'last', featured: false }, includeExistingSources: false },
      includeSource: false,
      outputFormat: 'url',
    });
    expect(error).toMatchObject({ code: 'STALE_REVISION', fieldPath: '/params/expectedRevision' });
  });

  test('preparation leaves the project revision unchanged and reads back', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId);
    const before = (await w.data('publisher.read', { projectId: w.projectId })).projectRevision;
    const prepared = await w.ready(draft.id, { includeSource: true });
    expect((await w.data('publisher.read', { projectId: w.projectId })).projectRevision).toBe(before);
    expect(await w.data('preparation.read', { projectId: w.projectId, preparationId: prepared.preparationId })).toEqual(prepared);
    expect(reviewOf(prepared).sourceIncluded).toBe(true);
  });
});

describe('size reporting', () => {
  test('published sizes equal the encoded output, and the estimate covers them', async () => {
    const w = await world();
    const publication = await w.publication();
    const prepared = await w.ready((await w.draft(publication.publicationId, `# Walk\n\n${noise(4000)}`)).id);
    const response = await w.publish(prepared.preparationId);
    if (!response.ok) throw new Error(JSON.stringify(response.error));
    const result = response.data;
    const compressed = decodeBase64Url(result.bundleBytes);
    expect(result.compressedByteLength).toBe(compressed.length);
    expect(result.urlCharacters).toBe(result.url!.length);
    expect(result.url!.split('#p=')[1]!.split('&')[0]).toBe(result.bundleBytes);

    const canonical = encodeBundleJson(verified(await inspect({ form: 'url', url: result.url! })).verified.bundle).length;
    expect((await gunzipBounded(compressed)).length).toBe(canonical);
    expect(prepared.estimatedCompressedBytes).toBeGreaterThanOrEqual(result.compressedByteLength);
    expect(prepared.estimatedUrlCharacters).toBeGreaterThanOrEqual(result.urlCharacters!);
    expect(prepared.canonicalBundleBytes).toBeGreaterThanOrEqual(canonical);
  });

  test('links above 8,192 characters carry a warning, not a blocker', async () => {
    const w = await world();
    const publication = await w.publication();
    const prepared = await w.ready((await w.draft(publication.publicationId, `# Walk\n\n${noise(9000)}`)).id);
    const review = reviewOf(prepared);
    expect(review.sizes.overWarning).toBe(true);
    expect(review.sizes.overLimit).toBe(false);
    expect(review.warnings.map((d) => d.code)).toEqual(['SHARE_SIZE_WARNING']);
    expect(review.blockers).toEqual([]);
  });

  test('a draft too large for a URL points to file export and still yields verifiable .manifest bytes', async () => {
    const w = await world();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, `# Long walk\n\n${noise(60_000)}`);

    const asUrl = await w.ready(draft.id);
    expect(asUrl.estimatedCompressedBytes).toBeGreaterThan(LIMITS.urlCompressedBytes);
    expect(reviewOf(asUrl).blockers.map((d) => d.code)).toContain('SIZE_LIMIT');
    const error = await w.error('edition.publish', { projectId: w.projectId, preparationId: asUrl.preparationId });
    expect(error).toMatchObject({ code: 'SIZE_LIMIT', resolution: 'export-as-file' });
    expect(error.limitDetails).toMatchObject({ allowed: LIMITS.urlCompressedBytes, unit: 'bytes' });
    expect(w.signer.calls).toBe(0);

    const asFile = await w.ready(draft.id, { outputFormat: 'file' });
    expect(asFile.diagnostics).toEqual([]);
    const response = await w.publish(asFile.preparationId);
    if (!response.ok) throw new Error(JSON.stringify(response.error));
    expect(response.data).toMatchObject({ url: null, urlCharacters: null, outputFormat: 'file' });
    const bytes = decodeBase64Url(response.data.bundleBytes);
    expect(bytes.length).toBe(response.data.compressedByteLength);
    expect(verified(await inspect({ form: 'file', bytes })).verified.selectedEdition).toBe(response.data.editionId);
  });
});

describe('call envelopes', () => {
  test('unknown params members are rejected with their path', async () => {
    const w = await world();
    const response = await w.service.call({
      apiVersion: 1,
      operation: 'publisher.read',
      requestId: crypto.randomUUID(),
      params: { projectId: w.projectId, extra: true },
    });
    expect(response).toMatchObject({ ok: false, operation: 'publisher.read', error: { code: 'INVALID_ARGUMENT', fieldPath: '/params/extra' } });
  });

  test('a malformed requestId and an unknown operation fail structurally', async () => {
    const w = await world();
    const badId = await w.service.call({ apiVersion: 1, operation: 'publisher.read', requestId: 'one', params: { projectId: w.projectId } });
    expect(badId).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT', fieldPath: '/requestId' } });
    const unknown = await w.service.call({ apiVersion: 1, operation: 'project.teleport', requestId: crypto.randomUUID(), params: {} });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT', fieldPath: '/operation' } });
  });

  test('every failure carries the full schema error shape', async () => {
    const w = await world();
    const error = await w.error('draft.read', { projectId: w.projectId, draftId: crypto.randomUUID() });
    expect(Object.keys(error).sort()).toEqual(['code', 'diagnosticCode', 'fieldPath', 'limitDetails', 'message', 'resolution', 'retryable']);
  });

  test('a tampered share URL inspects as invalid with its protocol code', async () => {
    const w = await world();
    const publication = await w.publication();
    const published = await w.publish((await w.ready((await w.draft(publication.publicationId)).id)).preparationId);
    if (!published.ok) throw new Error('publish failed');
    const url = published.data.url!;
    // One changed character of a gzip payload can inflate to the same bytes (about 1 link in 400 at this
    // position): that is the same bundle in another encoding, not a tampered one. Take the first position that changes the bytes.
    const payload = url.split('#p=')[1]!;
    const inflated = (text: string) => {
      try {
        return gunzipSync(Buffer.from(text, 'base64url')).toString('hex');
      } catch {
        return null;
      }
    };
    const changedAt = (at: number) => `${payload.slice(0, at)}${payload[at] === 'A' ? 'B' : 'A'}${payload.slice(at + 1)}`;
    let at = 40;
    while (inflated(changedAt(at)) === inflated(payload)) at += 1;
    const tampered = `${url.split('#p=')[0]}#p=${changedAt(at)}`;
    const result = await w.data('bundle.inspect', { input: { kind: 'url', url: tampered }, useLocalLibrary: false });
    expect(result.valid).toBe(false);
    expect(result.diagnostics[0]?.severity).toBe('error');
  });
});

describe('lists and cursors', () => {
  test('drafts page with a cursor bound to the project revision', async () => {
    const w = await world();
    const publication = await w.publication();
    for (const title of ['a', 'b', 'c']) await w.draft(publication.publicationId, '# x', title);
    const first = await w.data('draft.list', { projectId: w.projectId, publicationId: null, cursor: null, limit: 2 });
    expect(first.items.map((d) => d.title)).toEqual(['c', 'b']);
    const second = await w.data('draft.list', { projectId: w.projectId, publicationId: null, cursor: first.nextCursor, limit: 2 });
    expect(second.items.map((d) => d.title)).toEqual(['a']);
    expect(second.nextCursor).toBeNull();

    await w.draft(publication.publicationId, '# y', 'd');
    const stale = await w.error('draft.list', { projectId: w.projectId, publicationId: null, cursor: first.nextCursor, limit: 2 });
    expect(stale.code).toBe('INVALID_CURSOR');
  });
});
