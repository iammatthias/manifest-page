// Differential check of every operation's params parser against api.schema.json (MP-API-002,
// MP-API-029): each fixture request is mutated one field at a time, and core must reject exactly
// the mutations the schema rejects, naming the mutated field.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiFailure } from '../src/envelope';
import { DOMAINS } from '../src/ops';
import { DOMAINS2 } from '../src/ops/v2';
import { FIXTURE_DIR, FIXTURE_DIR_V2, type FixtureFile } from './fixtures/recorder';
import { requestErrors } from './schema';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Mutation = { label: string; path: string; params: Json };

type ParserOf = (value: unknown, path: string) => unknown;
const parsers = new Map<string, ParserOf>(DOMAINS.flat().map((op) => [op.name, op.params]));
/** Format 2: version 2 definitions over version 1's, by name. */
const parsers2 = new Map<string, ParserOf>([...parsers, ...DOMAINS2.flat().map((op): [string, ParserOf] => [op.name, op.params])]);

function replaceAt(value: Json, keys: string[], replace: (old: Json) => Json | undefined): Json {
  if (keys.length === 0) return replace(value) as Json;
  const [head, ...rest] = keys as [string, ...string[]];
  if (Array.isArray(value)) return value.map((v, i) => (String(i) === head ? replaceAt(v, rest, replace) : v));
  const object = value as Record<string, Json>;
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(object)) {
    if (k !== head) out[k] = v;
    else if (rest.length > 0 || replace(v) !== undefined) out[k] = rest.length > 0 ? replaceAt(v, rest, replace) : (replace(v) as Json);
  }
  return out;
}

/** Replacements for a value of each JSON kind: wrong types, then out-of-range or malformed values of the right type. */
const WRONG: Record<string, (value: Json) => Json[]> = {
  string: (value) => [1, null, '', `${value}!`, `${value}A`, 'x'.repeat(2000)],
  number: () => ['1', 1.5, -1, 0, 51, 2 ** 53],
  boolean: () => ['true', 0],
  object: () => [[], 'x'],
  array: (value) => ['x', Array<Json>(2049).fill((value as Json[])[0] ?? 'A'.repeat(43))],
  null: () => [0, 'x'],
};

const shown = (value: Json) => (JSON.stringify(value).length > 40 ? `${JSON.stringify(value).slice(0, 40)}...` : JSON.stringify(value));

function mutations(params: Json, keys: string[] = []): Mutation[] {
  const path = `/params${keys.map((k) => `/${k}`).join('')}`;
  const kind = params === null ? 'null' : Array.isArray(params) ? 'array' : typeof params;
  const out: Mutation[] = (WRONG[kind]?.(params) ?? []).map((wrong) => ({ label: `${path} = ${shown(wrong)}`, path, params: wrong }));
  if (kind === 'object') {
    out.push({ label: `${path}/unexpected added`, path: `${path}/unexpected`, params: { ...(params as object), unexpected: true } });
    for (const [key, value] of Object.entries(params as Record<string, Json>)) {
      out.push({ label: `${path}/${key} removed`, path: `${path}/${key}`, params: replaceAt(params, [key], () => undefined) });
      for (const inner of mutations(value, [...keys, key])) out.push({ ...inner, params: replaceAt(params, [key], () => inner.params) });
    }
  }
  if (kind === 'array') {
    for (const [i, value] of (params as Json[]).entries()) {
      for (const inner of mutations(value, [...keys, String(i)])) out.push({ ...inner, params: replaceAt(params, [String(i)], () => inner.params) });
    }
  }
  return out;
}

function coreRejection(operation: string, params: unknown, format: 1 | 2): string | null {
  try {
    (format === 2 ? parsers2 : parsers).get(operation)!(params, '/params');
    return null;
  } catch (error) {
    if (error instanceof ApiFailure && error.error.code === 'INVALID_ARGUMENT') return error.error.fieldPath ?? '';
    throw error;
  }
}

const requests = [FIXTURE_DIR, FIXTURE_DIR_V2].flatMap((dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as FixtureFile)
    .flatMap((file) => file.cases.filter((c) => c.expect === 'conforming').map((c) => ({ ...(c.request as { operation: string; params: Json; requestId: string }), format: (file.format ?? 1) as 1 | 2 }))),
);

describe('params parsers agree with api.schema.json', () => {
  test.each(requests.map((r) => [`${r.format === 2 ? 'v2 ' : ''}${r.operation} ${JSON.stringify(r.params).slice(0, 60)}`, r] as const))('%s', (_, { format, ...request }) => {
    const disagreements: string[] = [];
    for (const mutation of mutations(request.params)) {
      const schemaRejects = requestErrors(request.operation, { ...request, params: mutation.params }, format) !== null;
      const rejectedAt = coreRejection(request.operation, mutation.params, format);
      if (schemaRejects !== (rejectedAt !== null)) disagreements.push(`${mutation.label}: schema ${schemaRejects ? 'rejects' : 'accepts'}, core ${rejectedAt === null ? 'accepts' : 'rejects'}`);
      else if (rejectedAt !== null && !mutation.path.startsWith(rejectedAt)) disagreements.push(`${mutation.label}: core names ${rejectedAt}`);
    }
    expect(disagreements).toEqual([]);
  });
});
