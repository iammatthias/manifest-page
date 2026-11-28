// SOFTWARE-KEY FIXTURES: the link is vectors/link.json's first vector.
//
// VK-3 (factory/reviews/codex-v2-value-key.md): in a version 2 link, an HTML document over 262,144
// UTF-8 bytes is SIZE_LIMIT whatever its characters (DESIGN 8, MP2-070 step 3). Version 1 keeps its
// reference's order, where the JSON Schema's 262,144-character bound comes first.
import { expect, test } from 'bun:test';
import { canonicalize } from '../../src/json';
import { inspectLink, type Link } from '../../src/v2/link';
import { parseContentRecord } from '../../src/schema';
import { NOW, PROFILE } from './press';
import { loadVectors } from './vectors';

const base = loadVectors<{ vectors: Array<{ link: Link }> }>('link.json').vectors[0]!.link;
const at = base.records.findIndex((r) => r.kind === 'document');

async function rejection(html: unknown) {
  const link = structuredClone(base) as unknown as { records: Array<Record<string, unknown>> };
  link.records[at]!['html'] = html;
  const out = await inspectLink({ form: 'json', bytes: new TextEncoder().encode(canonicalize(link as never)) }, { profile: PROFILE, now: NOW });
  return out.status === 'rejected' ? { code: out.error.code, fieldPath: out.error.fieldPath } : { status: out.status };
}

test('262,145 ASCII characters of HTML are SIZE_LIMIT', async () => {
  expect(await rejection('A'.repeat(262_145))).toEqual({ code: 'SIZE_LIMIT', fieldPath: `/records/${at}/html` });
});

test('131,073 two-byte characters of HTML are SIZE_LIMIT', async () => {
  expect(await rejection('é'.repeat(131_073))).toEqual({ code: 'SIZE_LIMIT', fieldPath: `/records/${at}/html` });
});

test('HTML of exactly 262,144 ASCII bytes passes the HTML bound and is refused by a later check of the records', async () => {
  expect(await rejection('A'.repeat(262_144))).toEqual({ code: 'SCHEMA_INVALID', fieldPath: `/records/${at}` });
});

test('HTML that is not a string is still SCHEMA_INVALID', async () => {
  expect(await rejection(7)).toEqual({ code: 'SCHEMA_INVALID', fieldPath: `/records/${at}/html` });
});

test('a version 1 document over 262,144 characters keeps the version 1 schema code', () => {
  const record = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: 'A'.repeat(262_145) };
  expect(() => parseContentRecord(record)).toThrow(expect.objectContaining({ code: 'SCHEMA_INVALID' }));
});
