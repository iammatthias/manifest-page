import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { LIMITS, ORIGINS, parseBundle, ProtocolError } from '../src';

const SPEC = join(import.meta.dir, '../../../spec');
const schema = await Bun.file(join(SPEC, 'conformance/protocol.schema.json')).json();
const policy = await Bun.file(join(SPEC, 'policy.json')).json();
const valid = await Bun.file(join(SPEC, 'conformance/fixtures/valid.bundle.json')).json();

type Schema = Record<string, any>;

/** A test-only evaluator for exactly the Draft 2020-12 keywords protocol.schema.json uses. */
function conforms(value: unknown, node: Schema): boolean {
  if (node.$ref) return conforms(value, schema.$defs[node.$ref.replace('#/$defs/', '')]);
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
  const types: Record<string, boolean> = {
    object: isObject,
    array: Array.isArray(value),
    string: typeof value === 'string',
    integer: Number.isInteger(value),
    boolean: typeof value === 'boolean',
    null: value === null,
  };
  if (node.type && !types[node.type]) return false;
  if ('const' in node && value !== node.const) return false;
  if (node.enum && !node.enum.includes(value)) return false;
  if (typeof value === 'string') {
    const length = [...value].length;
    if (node.minLength !== undefined && length < node.minLength) return false;
    if (node.maxLength !== undefined && length > node.maxLength) return false;
    if (node.pattern && !new RegExp(node.pattern, 'u').test(value)) return false;
  }
  if (typeof value === 'number') {
    if (node.minimum !== undefined && value < node.minimum) return false;
    if (node.maximum !== undefined && value > node.maximum) return false;
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) return false;
    if (node.maxItems !== undefined && value.length > node.maxItems) return false;
    if (node.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) return false;
    if (node.items && !value.every((item) => conforms(item, node.items))) return false;
  }
  if (isObject) {
    const object = value as Record<string, unknown>;
    if (node.required && !node.required.every((key: string) => key in object)) return false;
    for (const [key, item] of Object.entries(object)) {
      if (node.properties?.[key]) {
        if (!conforms(item, node.properties[key])) return false;
      } else if (node.additionalProperties === false) return false;
    }
  }
  if (node.allOf && !node.allOf.every((part: Schema) => conforms(value, part))) return false;
  if (node.anyOf && !node.anyOf.some((part: Schema) => conforms(value, part))) return false;
  if (node.oneOf && node.oneOf.filter((part: Schema) => conforms(value, part)).length !== 1) return false;
  if (node.if) {
    const branch = conforms(value, node.if) ? node.then : node.else;
    if (branch && !conforms(value, branch)) return false;
  }
  return true;
}

const parses = (value: unknown) => {
  try {
    parseBundle(value);
    return true;
  } catch (error) {
    if (error instanceof ProtocolError && ['SCHEMA_INVALID', 'UNSUPPORTED_VERSION'].includes(error.code)) return false;
    throw error;
  }
};

/** Every bundle obtained by dropping, adding, or retyping one member anywhere in the valid bundle. */
function* mutations(root: unknown): Generator<[string, unknown]> {
  const replacements = [null, 0, 2, 'AAAA', [], {}, true];
  function* walk(node: unknown, path: (string | number)[]): Generator<[string, unknown]> {
    if (typeof node !== 'object' || node === null) return;
    const entries = Array.isArray(node) ? node.map((v, i) => [i, v] as const) : Object.entries(node);
    if (!Array.isArray(node)) yield [`${path.join('/')}+unknown`, edit(path, (parent) => (parent.unknown = 1))];
    for (const [key, child] of entries) {
      const at = [...path, key];
      if (!Array.isArray(node)) yield [`${at.join('/')}-`, edit(path, (parent) => delete parent[key])];
      for (const replacement of replacements) yield [`${at.join('/')}=${JSON.stringify(replacement)}`, edit(path, (parent) => (parent[key] = replacement))];
      yield* walk(child, at);
    }
  }
  function edit(path: (string | number)[], change: (parent: any) => void) {
    const copy = structuredClone(root) as any;
    change(path.reduce((node, key) => node[key], copy));
    return copy;
  }
  yield* walk(root, []);
}

/** Schema-shaped only: hashes and proofs are not meant to verify. */
function richSeed() {
  const bundle = structuredClone(valid);
  const digest = (fill: string) => fill.repeat(43);
  const records = bundle.records.map((entry: any) => entry.record);
  const publication = records.find((r: any) => r.kind === 'publication');
  Object.assign(publication, { revision: 2, previous: digest('A'), rssEnabled: true });
  const edition = records.find((r: any) => r.kind === 'edition');
  Object.assign(edition, { sequence: 2, previous: digest('E'), assetHashes: [digest('I'), digest('M')] });
  bundle.records.push({
    hash: digest('I'),
    record: { v: 1, kind: 'asset', mediaType: 'image/webp', width: 4, height: 3, byteLength: 3, data: 'AAAA' },
    proof: { index: 6, siblings: [digest('Q')] },
  });
  return bundle;
}

describe('record parsers agree with protocol.schema.json', () => {
  test('on the valid and sparse fixtures', async () => {
    for (const file of ['valid', 'sparse', 'signed-unsafe-html']) {
      const bundle = await Bun.file(join(SPEC, `conformance/fixtures/${file}.bundle.json`)).json();
      expect(conforms(bundle, schema)).toBe(true);
      expect(parses(bundle)).toBe(true);
    }
  });

  test.each([
    ['the valid bundle', valid],
    ['a bundle with assets, revision 2 and a second edition', richSeed()],
  ])('on every single-member mutation of %s', (_, seed) => {
    expect(conforms(seed, schema)).toBe(true);
    const disagreements: string[] = [];
    let count = 0;
    for (const [name, bundle] of mutations(seed)) {
      count++;
      if (conforms(bundle, schema) !== parses(bundle)) disagreements.push(name);
    }
    expect(count).toBeGreaterThan(1000);
    expect(disagreements).toEqual([]);
  });

  test('a version other than 1 is UNSUPPORTED_VERSION, not a schema failure', () => {
    const future = { ...structuredClone(valid), v: 2, extension: {} };
    expect(() => parseBundle(future)).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_VERSION', fieldPath: '/v' }));
  });

  test.each(['2026-02-29T00:00:00.000Z', '2026-04-31T00:00:00.000Z', '2026-11-21T24:00:00.000Z', '2026-11-21T00:00:60.000Z'])(
    'the impossible timestamp %s is SCHEMA_INVALID',
    (createdAt) => {
      const bundle = structuredClone(valid);
      bundle.snapshot.createdAt = createdAt;
      expect(() => parseBundle(bundle)).toThrow(expect.objectContaining({ code: 'SCHEMA_INVALID', fieldPath: '/snapshot/createdAt' }));
    },
  );

  test('a leap day is a real date', () => {
    const bundle = structuredClone(valid);
    bundle.snapshot.createdAt = '2028-02-29T23:59:59.999Z';
    expect(parses(bundle)).toBe(true);
  });
});

describe('limits', () => {
  test('match spec/policy.json', () => {
    for (const [name, value] of Object.entries(LIMITS)) expect([name, policy.limits[name]]).toEqual([name, value]);
    expect(ORIGINS).toEqual(policy.origins);
  });
});
