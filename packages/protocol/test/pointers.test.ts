// C7: every error fieldPath is an RFC 6901 pointer to the failing member of the decoded bundle.
import { describe, expect, test } from 'bun:test';
import { encodeBundleJson, inspectBundle, nextAuthority, parseBundle, recordHash, type Inspection, type UncheckedInspection } from '../src';
import { PROFILE } from './software-authenticator';
import { indexOf, inspect, world } from './world';

const failure = (inspection: Inspection | UncheckedInspection) => {
  if (inspection.status !== 'rejected') throw new Error(`expected a rejection, got ${inspection.status}`);
  return { code: inspection.error.code, fieldPath: inspection.error.fieldPath };
};

describe('error pointers', async () => {
  const w = await world();
  const config = await w.publication();
  const doc = w.document('<p>Pointers</p>');
  const edition = await w.edition(config, 'One', doc);

  test('a record failing a relationship check points at /records/i/record', async () => {
    const third = await w.publication(7, { revision: 3, previous: await recordHash(config) });
    const bundle = await w.build(w.manifest([await w.listing(third, [])]), [config, third]);
    expect(failure(await inspect(bundle))).toEqual({ code: 'SCHEMA_INVALID', fieldPath: `/records/${indexOf(bundle, third)}/record` });
  });

  test('a changed retained key points at /authorityChain/1/body/activeKeys', async () => {
    const mutated = { ...w.s.key, credentialId: 'AAAA' };
    const { body, authorityHash } = await nextAuthority(w.chain[0]!.body, [mutated], '2026-11-21T12:00:01.000Z');
    const chain = [...w.chain, { body, approvals: [await w.prove('authority', authorityHash)] }];
    const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, edition, doc], chain);
    expect(failure(await inspect(bundle))).toEqual({ code: 'INVALID_AUTHORITY', fieldPath: '/authorityChain/1/body/activeKeys' });
  });

  test('a catalog failure points into the manifest record', async () => {
    const listing = await w.listing(config, [edition, edition]);
    const catalog = w.manifest([listing]);
    const bundle = await w.build(catalog, [config, edition, doc]);
    const at = `/records/${indexOf(bundle, catalog)}/record/publications/0/editions/1`;
    expect(failure(await inspect(bundle))).toEqual({ code: 'SCHEMA_INVALID', fieldPath: at });
  });

  test('a publisher fingerprint failure points into the publisher record', async () => {
    const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, edition, doc]);
    const decoded = parseBundle(JSON.parse(new TextDecoder().decode(encodeBundleJson(bundle))));
    const i = decoded.records.findIndex((entry) => entry.record.kind === 'publisher');
    const publisher = decoded.records[i]!.record as { foundingKey: { keyId: string } };
    publisher.foundingKey.keyId = config.seed;
    const result = await inspectBundle({ form: 'json', bytes: encodeBundleJson(decoded) }, { profile: PROFILE });
    expect(failure(result)).toEqual({ code: 'INVALID_AUTHORITY', fieldPath: `/records/${i}/record/foundingKey` });
  });

  test('a schema failure at the document root uses the empty pointer', async () => {
    const result = await inspectBundle({ form: 'json', bytes: new TextEncoder().encode('[]') }, { profile: PROFILE });
    expect(failure(result)).toEqual({ code: 'SCHEMA_INVALID', fieldPath: '' });
  });
});
