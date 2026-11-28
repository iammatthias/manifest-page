// SOFTWARE-KEY FIXTURES. Cached records get the checks transported records get: content policy in
// every rendering context (C1), the cumulative pixel budget (C2), lineage (C4), and a frozen copy
// taken when hashed (C9). Without a policy the result says content was not checked (F5).
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { inspectBundle, recordHash, type ContentPolicy, type ContentRecord, type Inspection, type UncheckedInspection } from '../src';
import { PROFILE } from './software-authenticator';
import { cacheOf, indexOf, inspect, without, world } from './world';

const CONFORMANCE = join(import.meta.dir, '../../../spec/conformance');

/** A stand-in for the inert-content policy: every asset used in the HTML is listed, and every listed one is used. */
const assetsMatch: ContentPolicy = ({ record, editions }) => {
  if (record.kind === 'asset') return { ok: true };
  const used = [...record.html.matchAll(/data-asset="([^"]+)"/g)].map((m) => m[1]!).sort();
  const same = editions.every((e) => e.assetHashes.length === used.length && e.assetHashes.every((h) => used.includes(h)));
  return same ? { ok: true } : { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'assets differ from the edition' };
};

const summary = (inspection: Inspection | UncheckedInspection) => {
  if (inspection.status === 'rejected' || inspection.status === 'content-rejected') {
    return { status: inspection.status, code: inspection.error.code, fieldPath: inspection.error.fieldPath };
  }
  return {
    status: inspection.status,
    available: inspection.availability.available,
    unavailable: inspection.availability.unavailable,
    diagnostics: inspection.diagnostics.map((d) => [d.code, d.subject]),
  };
};

describe('cached records', async () => {
  const w = await world();
  const config = await w.publication();
  const text = w.document('<p>Text only.</p>');
  const image = w.asset(1);
  const claimsImage = await w.edition(config, 'Claims an unused image', text, [image]);
  const plain = await w.edition(config, 'Plain', text);

  test('C1: a cached edition gets the same contextual content policy as a transported one', async () => {
    const bundle = await w.build(w.manifest([await w.listing(config, [claimsImage])]), [config, claimsImage, text, image]);
    const hash = await recordHash(claimsImage);
    expect(summary(await inspect(bundle, { contentPolicy: assetsMatch }))).toEqual({
      status: 'content-rejected',
      code: 'CONTENT_POLICY_VIOLATION',
      fieldPath: `/records/${indexOf(bundle, text)}/record`,
    });
    expect(summary(await inspect(without(bundle, claimsImage), { cache: cacheOf(bundle), contentPolicy: assetsMatch }))).toEqual({
      status: 'verified',
      available: [],
      unavailable: [hash],
      diagnostics: [['CONTENT_POLICY_VIOLATION', hash]],
    });
  });

  test('C1: two cached editions sharing a document are each checked in their own context', async () => {
    const bundle = await w.build(w.manifest([await w.listing(config, [plain, claimsImage])]), [config, plain, claimsImage, text, image]);
    const result = await inspect(without(bundle, plain, claimsImage, text), { cache: cacheOf(bundle), contentPolicy: assetsMatch });
    expect(summary(result)).toEqual({
      status: 'verified',
      available: [await recordHash(plain)],
      unavailable: [await recordHash(claimsImage)],
      diagnostics: [['CONTENT_POLICY_VIOLATION', await recordHash(claimsImage)]],
    });
  });

  test('C2: cached rasters count toward the 12-million-pixel budget before any raster work', async () => {
    const assets = Array.from({ length: 13 }, (_, i) => w.asset(i + 1));
    const groups = [0, 3, 6, 9, 12].map((start) => assets.slice(start, start + 3));
    const parts = await Promise.all(
      groups.map(async (group, i) => {
        const hashes = await Promise.all(group.map(recordHash));
        const doc = w.document(`<p>${hashes.map((h) => `<img data-asset="${h}" alt="">`).join('')}</p>`);
        return { doc, edition: await w.edition(config, `Raster ${i}`, doc, group) };
      }),
    );
    const catalog = w.manifest([await w.listing(config, parts.map((p) => p.edition))]);
    const bundle = await w.build(catalog, [config, ...parts.flatMap((p) => [p.edition, p.doc]), ...assets]);
    let checked = 0;
    const counting: ContentPolicy = (input) => {
      if (input.record.kind === 'asset') checked += input.record.width * input.record.height;
      return assetsMatch(input);
    };

    expect(summary(await inspect(bundle, { contentPolicy: counting }))).toMatchObject({ status: 'rejected', code: 'SIZE_LIMIT' });
    expect(checked).toBe(0);

    const result = await inspect(without(bundle, ...assets), { cache: cacheOf(bundle), contentPolicy: counting });
    const editions = await Promise.all(parts.map((p) => recordHash(p.edition)));
    expect(summary(result)).toEqual({
      status: 'verified',
      available: editions.slice(0, 3),
      unavailable: editions.slice(3),
      diagnostics: editions.slice(3).map((h) => ['SIZE_LIMIT', h]),
    });
    expect(checked).toBeLessThanOrEqual(12_000_000);
  });

  test('C4: an available predecessor that breaks the lineage fails that edition, whatever its source', async () => {
    const past = await w.edition(config, 'Past', text);
    const current = await w.edition(config, 'Current', text, [], { sequence: 3, previous: await recordHash(past) });
    const bundle = await w.build(w.manifest([await w.listing(config, [current])]), [config, current, past, text]);
    const hash = await recordHash(current);

    expect(summary(await inspect(bundle))).toMatchObject({ status: 'rejected', code: 'SCHEMA_INVALID' });
    expect(summary(await inspect(without(bundle, past), { cache: cacheOf(bundle), contentPolicy: assetsMatch }))).toEqual({
      status: 'verified',
      available: [],
      unavailable: [hash],
      diagnostics: [['SCHEMA_INVALID', hash]],
    });
    expect(summary(await inspect(without(bundle, past), { contentPolicy: assetsMatch }))).toEqual({
      status: 'verified',
      available: [hash],
      unavailable: [],
      diagnostics: [['CONTINUITY_UNVERIFIED', await recordHash(past)]],
    });
  });

  test('C4: a cached predecessor of the wrong record type is a contradiction, not an absent record', async () => {
    const notAnEdition = w.source('I am a source record.');
    const current = await w.edition(config, 'Current', text, [], { sequence: 2, previous: await recordHash(notAnEdition) });
    const bundle = await w.build(w.manifest([await w.listing(config, [current])]), [config, current, text, notAnEdition]);
    const hash = await recordHash(current);

    expect(summary(await inspect(bundle, { contentPolicy: assetsMatch }))).toMatchObject({ status: 'rejected', code: 'SCHEMA_INVALID' });
    const cached = await inspect(without(bundle, notAnEdition), { cache: cacheOf(bundle), contentPolicy: assetsMatch });
    expect(summary(cached)).toEqual({ status: 'verified', available: [], unavailable: [hash], diagnostics: [['SCHEMA_INVALID', hash]] });
    // The contradicting record proves nothing and is not handed to the renderer.
    if (cached.status === 'verified') expect(cached.verified.records.has(await recordHash(notAnEdition))).toBe(false);
  });

  test('C4: a cached publication predecessor of the wrong record type makes the editions using it unavailable', async () => {
    const stray = w.document('<p>Not a publication.</p>');
    const revised = await w.publication(7, { revision: 2, previous: await recordHash(stray) });
    const current = await w.edition(revised, 'Current', text);
    const bundle = await w.build(w.manifest([await w.listing(revised, [current])]), [revised, current, text]);
    const cache = new Map([...cacheOf(bundle), [await recordHash(stray), stray as ContentRecord]]);
    const hash = await recordHash(current);
    expect(summary(await inspect(bundle, { cache, contentPolicy: assetsMatch }))).toEqual({
      status: 'verified',
      available: [],
      unavailable: [hash],
      diagnostics: [['SCHEMA_INVALID', hash]],
    });
  });

  test('C4: a cached listed edition hash that holds another record type is a contradiction', async () => {
    const stray = w.document('<p>Listed as an edition.</p>');
    const listing = await w.listing(config, [plain]);
    const strayHash = await recordHash(stray);
    listing.editions[0] = { ...listing.editions[0]!, editionHash: strayHash };
    const bundle = await w.build(w.manifest([listing]), [config, text]);
    expect(summary(await inspect(bundle, { cache: new Map([[strayHash, stray]]), contentPolicy: assetsMatch }))).toEqual({
      status: 'verified',
      available: [],
      unavailable: [strayHash],
      diagnostics: [['SCHEMA_INVALID', strayHash]],
    });
  });

  test('C9: a cached record is copied and frozen when hashed, so the adapter cannot change it later', async () => {
    const source = w.source('Text only.');
    const sourced = await w.edition(config, 'Sourced', text, [], { sourceHash: await recordHash(source) });
    const bundle = await w.build(w.manifest([await w.listing(config, [sourced])]), [config, sourced, text, source]);
    const store = cacheOf(bundle);
    const textHash = await recordHash(text);
    const sourceHash = await recordHash(source);
    const adapterDocument = store.get(textHash) as { html: string };
    // The source is looked up after the document, so this changes the document once it was hashed.
    const cache = {
      get(hash: string) {
        if (hash === sourceHash) adapterDocument.html = '<p>Changed after it was checked.</p>';
        return store.get(hash);
      },
    };
    const result = await inspect(without(bundle, text, source), { cache, contentPolicy: assetsMatch });
    if (result.status !== 'verified') throw new Error(result.status);
    expect(result.availability.available).toEqual([await recordHash(sourced)]);
    const returned = result.verified.records.get(textHash) as ContentRecord;
    expect(returned).not.toBe(adapterDocument as never);
    expect(Object.isFrozen(returned)).toBe(true);
    expect(await recordHash(returned)).toBe(textHash);
  });
});

describe('F5: content that was never checked', () => {
  test('the signed unsafe document without a policy is not the verified-reading state', async () => {
    const bytes = new Uint8Array(await Bun.file(join(CONFORMANCE, 'fixtures/signed-unsafe-html.bundle.json')).arrayBuffer());
    const result = await inspectBundle({ form: 'json', bytes }, { profile: PROFILE });
    expect(result.status).toBe('verified-unchecked-content');
    expect(result.status === 'verified-unchecked-content' && result.contentPolicyValidated).toBe(false);
    // @ts-expect-error A result without a policy is not an Inspection, whose only readable state is `verified`.
    const checked: Inspection = result;
    expect(checked.status).not.toBe('verified');
  });
});
