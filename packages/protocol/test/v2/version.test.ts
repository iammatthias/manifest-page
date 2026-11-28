// SOFTWARE-KEY FIXTURES throughout (see press.ts).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { gzip } from '../../src/codec';
import { decodeDraftShare } from '../../src/draft';
import { ProtocolError } from '../../src/errors';
import { inspectBundle } from '../../src/inspect';
import { encodeLinkJson } from '../../src/v2/codec';
import { inspectLink } from '../../src/v2/link';
import { shareFormat } from '../../src/v2/version';
import { recordHash2 } from '../../src/v2/types';
import type { Link } from '../../src/v2/link';
import { makePress, NOW, PROFILE, verdict } from './press';
import { loadVectors } from './vectors';

const SPEC = join(import.meta.dir, '../../../../spec');
const v1Url = readFileSync(join(SPEC, 'conformance/fixtures/valid.url.txt'), 'utf8').trim();
const v1File = new Uint8Array(readFileSync(join(SPEC, 'conformance/fixtures/valid.manifest')));
const v1Json = new Uint8Array(readFileSync(join(SPEC, 'conformance/fixtures/valid.bundle.json')));
const draftUrlText = readFileSync(join(SPEC, 'fixtures/draft-share.url.txt'), 'utf8').trim();
const draftFile = new Uint8Array(readFileSync(join(SPEC, 'fixtures/draft-share.manifest-draft')));
const v2 = loadVectors<{ vectors: Array<{ link: Link; url?: string }> }>('link.json').vectors[0]!;

const v2Code = async (transport: Parameters<typeof inspectLink>[0]) => {
  const result = await inspectLink(transport, { profile: PROFILE, now: NOW });
  return result.status === 'rejected' ? result.error.code : result.status;
};
const v1Code = async (transport: Parameters<typeof inspectBundle>[0]) => {
  const result = await inspectBundle(transport, { profile: PROFILE });
  return result.status === 'rejected' ? result.error.code : result.status;
};

describe('share formats are told apart before decoding (MP2-001)', () => {
  test('each kind of URL', () => {
    expect(shareFormat(v2.url!)).toEqual({ format: 'link', version: 2 });
    expect(shareFormat(v1Url)).toEqual({ format: 'bundle', version: 1 });
    expect(shareFormat(draftUrlText)).toEqual({ format: 'draft' });
    expect(shareFormat('https://manifest.page/read#v=3&p=AAAA')).toEqual({ format: 'link', version: 3 });
    expect(shareFormat('https://manifest.page/read#q=1')).toEqual({ format: 'unknown' });
    expect(shareFormat('https://example.test/read#v=2&p=AAAA')).toEqual({ format: 'unknown' });
    expect(shareFormat(v2.url!.replace('https://manifest.page', 'http://manifest.localhost:4321'), 'http://manifest.localhost:4321')).toEqual({ format: 'link', version: 2 });
  });
});

describe('a version 2 reader given version 1 input (MP2-002, MP2-003)', () => {
  test('a version 1 URL, file or JSON is UNSUPPORTED_VERSION and nothing is rendered', async () => {
    expect(await v2Code({ form: 'url', url: v1Url })).toBe('UNSUPPORTED_VERSION');
    expect(await v2Code({ form: 'file', bytes: v1File })).toBe('UNSUPPORTED_VERSION');
    expect(await v2Code({ form: 'json', bytes: v1Json })).toBe('UNSUPPORTED_VERSION');
  });

  test('a draft is never a link: its URL is INVALID_TRANSPORT, its gzip file an older format (MP2-004, section 21.1)', async () => {
    expect(await v2Code({ form: 'url', url: draftUrlText })).toBe('INVALID_TRANSPORT');
    expect(await v2Code({ form: 'file', bytes: draftFile })).toBe('UNSUPPORTED_VERSION');
  });

  test('version 1 records outside MP2-011 are refused inside a version 2 link', async () => {
    const press = await makePress();
    const state = await press.state(await press.editions(1));
    const link = (await state.link(1)) as Link;
    const bundle = JSON.parse(new TextDecoder().decode(v1Json));
    const manifest = bundle.records.find((r: { record: { kind: string } }) => r.record.kind === 'manifest').record;
    expect(await verdict({ ...link, records: [...link.records, manifest] })).toBe('SCHEMA_INVALID');
    expect(await verdict({ ...link, records: [...link.records, bundle.snapshot] })).toBe('SCHEMA_INVALID');
    // A format 4 link carries no version 1 PublicationRecord at all (DESIGN 29.10, L2), so the record parser refuses it.
    const v1Publication = { v: 1, kind: 'publication', ...Object.fromEntries(Object.entries(press.publication).filter(([k]) => !['v', 'kind'].includes(k))) };
    const head = { ...link.head, publicationHash: await recordHash2(v1Publication as never) };
    const authorization = await press.signHead(head as never);
    const records = [...link.records.filter((r) => r.kind !== 'publication'), v1Publication as never];
    expect(await verdict({ ...link, head, authorization, records })).toBe('UNSUPPORTED_VERSION');
  });
});

describe('a version 1 reader given version 2 input', () => {
  test('a version 2 URL is INVALID_TRANSPORT: v is an unknown parameter (MP-PRO-050)', async () => {
    expect(await v1Code({ form: 'url', url: v2.url! })).toBe('INVALID_TRANSPORT');
  });

  test('a version 2 file is SCHEMA_INVALID: its kind is not bundle', async () => {
    expect(await v1Code({ form: 'file', bytes: await gzip(encodeLinkJson(v2.link)) })).toBe('SCHEMA_INVALID');
  });

  test('the draft decoder refuses version 2 links and files', async () => {
    const outcome = async (run: () => Promise<unknown>) => {
      try {
        await run();
        return 'accepted';
      } catch (error) {
        return error instanceof ProtocolError ? error.code : `threw ${String(error)}`;
      }
    };
    expect(await outcome(() => decodeDraftShare({ form: 'url', url: v2.url! }))).toBe('INVALID_TRANSPORT');
    expect(await outcome(() => decodeDraftShare({ form: 'file', bytes: new Uint8Array(gzipSync(encodeLinkJson(v2.link))) }))).toBe('SCHEMA_INVALID');
  });
});
