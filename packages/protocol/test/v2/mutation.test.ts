// SOFTWARE-KEY FIXTURES throughout (see press.ts).
//
// Every structural point of several valid links is mutated: each object member dropped or joined by an
// unknown one, each array element dropped, duplicated or swapped with its neighbour, each array cut at
// every length, each string changed in one character or cut, each number moved by one, each boolean
// and null replaced. Every result must be refused with a documented code, never accepted and never
// thrown.
import { describe, expect, test } from 'bun:test';
import { canonicalize, type JsonValue } from '../../src/json';
import { encodeLinkJson, encodeLinkUrl } from '../../src/v2/codec';
import { inspectLink } from '../../src/v2/link';
import { packJson, unpackJson } from '../../src/v2/pack';
import type { Link } from '../../src/v2/link';
import { NOW, PROFILE, inspectJson, makePress, standInPolicy } from './press';
import { makeIdentityPress } from './identity-press';
import { png } from './raster';
import { loadVectors } from './vectors';

const DOCUMENTED = new Set([
  'INVALID_TRANSPORT',
  'SIZE_LIMIT',
  'INVALID_GZIP',
  'INVALID_UTF8',
  'INVALID_JSON',
  'UNSUPPORTED_VERSION',
  'SCHEMA_INVALID',
  'INVALID_HASH',
  'INVALID_AUTHORITY',
  'INVALID_SIGNATURE',
  'WRONG_ORIGIN',
  'INVALID_PROOF',
  'MISSING_CONTENT',
  'INVALID_ASSET',
  'CONTENT_POLICY_VIOLATION',
]);

type Json = JsonValue;
type Mutation = { where: string; what: string; value: Json };

const otherChar = (c: string) => (c === 'A' ? 'B' : c === '0' ? '1' : c === 'a' ? 'b' : 'A');

/** Every mutation of `value`, each a whole new value with one change at one point. */
function* mutations(value: Json, where = ''): Generator<Mutation> {
  const at = (replacement: Json, what: string, path = where): Mutation => ({ where: path, what, value: replacement });
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      yield at([...value.slice(0, i), ...value.slice(i + 1)], `drop [${i}]`);
      yield at([...value.slice(0, i + 1), value[i]!, ...value.slice(i + 1)], `duplicate [${i}]`);
      if (i + 1 < value.length && canonicalize(value[i]!) !== canonicalize(value[i + 1]!)) yield at([...value.slice(0, i), value[i + 1]!, value[i]!, ...value.slice(i + 2)], `swap [${i}]`);
    }
    for (let n = 0; n < value.length - 1; n++) yield at(value.slice(0, n), `truncate to ${n}`);
    for (let i = 0; i < value.length; i++) for (const m of mutations(value[i]!, `${where}/${i}`)) yield { ...m, value: [...value.slice(0, i), m.value, ...value.slice(i + 1)] };
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const { [key]: _, ...rest } = value;
      yield at(rest, `drop ${key}`);
    }
    yield at({ ...value, zz: null }, 'add an unknown member');
    for (const key of Object.keys(value)) for (const m of mutations(value[key]!, `${where}/${key}`)) yield { ...m, value: { ...value, [key]: m.value } };
    return;
  }
  if (typeof value === 'string') {
    for (const i of new Set([0, Math.floor(value.length / 2), value.length - 1])) {
      if (i < 0 || i >= value.length) continue;
      yield at(value.slice(0, i) + otherChar(value[i]!) + value.slice(i + 1), `change character ${i}`);
    }
    if (value.length > 0) yield at(value.slice(0, -1), 'cut one character');
    yield at(`${value}A`, 'add one character');
    return;
  }
  if (typeof value === 'number') {
    yield at(value + 1, 'plus one');
    if (value > 0) yield at(value - 1, 'minus one');
    yield at(String(value), 'as a string');
    return;
  }
  if (typeof value === 'boolean') yield at(!value, 'negate');
  if (value === null) yield at('', 'replace null');
  yield at(value === null ? 0 : null, 'replace with null');
}

async function outcome(link: Json) {
  const result = await inspectLink({ form: 'json', bytes: new TextEncoder().encode(canonicalize(link)) }, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy });
  return result;
}

/**
 * The pack carries every mutation unchanged (DESIGN.md section 21): unpacking gives the mutated
 * canonical bytes, and the file form reaches the same outcome as the JSON form.
 */
async function samePacked(name: string, mutation: Mutation, json: Awaited<ReturnType<typeof outcome>>) {
  const bytes = new TextEncoder().encode(canonicalize(mutation.value));
  const pack = await packJson(mutation.value);
  const unpacked = await unpackJson(pack).catch((error) => {
    throw new Error(`${name}: ${mutation.where} ${mutation.what} did not unpack: ${error.message}`);
  });
  if (new TextDecoder().decode(unpacked) !== canonicalize(mutation.value)) throw new Error(`${name}: ${mutation.where} ${mutation.what} did not round-trip`);
  if (bytes.length > 1_048_576) return;
  const file = await inspectLink({ form: 'file', bytes: pack }, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy });
  const label = (r: typeof json) => (r.status === 'rejected' || r.status === 'content-rejected' ? r.error.code : r.status);
  if (label(file) !== label(json)) throw new Error(`${name}: ${mutation.where} ${mutation.what}: ${label(json)} as JSON, ${label(file)} packed`);
}

/**
 * Mutations of a link that are the same signed statement, and so verify. MP2-190 and
 * DESIGN 27.11: nothing in the link names how far its key history runs, so dropping trailing epochs
 * verifies whenever the signer stays active in the last epoch left (a link made before them, which
 * revocation does not reach). 24.12 item 1: epoch 0's approval is optional. Only these may be accepted.
 */
function isSameStatement(original: Json, mutated: Json): boolean {
  type Shape = { authorityChain: Array<{ body: Json; approvals: Json[] }> };
  const bare = (value: Json) => {
    const chain = (value as Shape).authorityChain;
    if (!Array.isArray(chain) || chain.length === 0) return null;
    return { ...(value as object), authorityChain: chain.map((c, i) => (i === 0 ? { ...c, approvals: [] } : c)) } as Shape;
  };
  const [before, after] = [bare(original), bare(mutated)];
  if (!before || !after || after.authorityChain.length > before.authorityChain.length) return false;
  return canonicalize({ ...after } as never) === canonicalize({ ...before, authorityChain: before.authorityChain.slice(0, after.authorityChain.length) } as never);
}

async function mutateAll(name: string, link: Link, packEvery = 1) {
  const before = await outcome(link as unknown as Json);
  expect(before.status).toBe('verified');
  if (before.status !== 'verified') return;
  const codes = new Map<string, number>();
  let count = 0;
  for (const mutation of mutations(link as unknown as Json)) {
    count++;
    const result = await outcome(mutation.value);
    if (count % packEvery === 0) await samePacked(name, mutation, result);
    if (result.status === 'expired') throw new Error(`${name}: ${mutation.where} ${mutation.what} was read as expired`);
    if (result.status === 'verified' && isSameStatement(link as unknown as Json, mutation.value)) {
      codes.set('same statement accepted', (codes.get('same statement accepted') ?? 0) + 1);
      continue;
    }
    if (result.status === 'verified') throw new Error(`${name}: ${mutation.where} ${mutation.what} was accepted`);
    const code = result.error.code;
    if (!DOCUMENTED.has(code)) throw new Error(`${name}: ${mutation.where} ${mutation.what} gave ${code}`);
    codes.set(code, (codes.get(code) ?? 0) + 1);
  }
  if (process.env['MUTATION_REPORT']) console.log(name, count, Object.fromEntries(codes));
  return { count, codes };
}

const linkVectors = loadVectors<{ vectors: Array<{ expect: string; link: Link }> }>('link.json').vectors.filter((v) => v.expect === 'valid');

describe('mutations of valid links are refused with documented codes', () => {
  for (const [i, { link }] of linkVectors.entries()) {
    test(`link.json valid link ${i}`, async () => {
      const { count } = (await mutateAll(`link.json ${i}`, link))!;
      expect(count).toBeGreaterThan(300);
    }, 120_000);
  }

  test('a link with images in its records', async () => {
    const press = await makePress();
    const images = new Map([
      [2, [await png(3, 3, 9)]],
      [3, [await png(4, 4, 1), await png(5, 5, 2)]],
    ]);
    const published = await press.editions(3, images);
    const state = await press.state(published);
    const link = await state.link(3);
    // A changed asset no longer hashes to its reference, so it fails closure before step 8 sees it.
    const { count } = (await mutateAll('images', link))!;
    expect(count).toBeGreaterThan(300);
  }, 120_000);

  test('a link whose edition and publication carry expiry (MP2-153): every mutation is refused, never read as expired', async () => {
    const press = await makePress({ expiry: 604_800 });
    const published = await press.editions(3, new Map(), undefined, (s) => `2031-0${s}-01T00:00:00.000Z`);
    const state = await press.state(published);
    const link = await state.link(3);
    expect(JSON.stringify(link)).toContain('"expiresAt":"2031-03-01T00:00:00.000Z"');
    const { count } = (await mutateAll('expiry', link))!;
    expect(count).toBeGreaterThan(300);
  }, 120_000);

  // MP2-190: a head signed by an identity key, every vector of head-key.json that verifies.
  const headKeyVectors = loadVectors<{ vectors: Array<{ name: string; expect: string; link: Link }> }>('head-key.json').vectors.filter((v) => v.expect === 'verified');
  for (const { name, link } of headKeyVectors) {
    test(`head-key.json: ${name}`, async () => {
      const { count } = (await mutateAll(`head-key.json ${name}`, link))!;
      expect(count).toBeGreaterThan(300);
    }, 120_000);
  }

  test('a head of a second publication signed by the second identity key after the founding key retired', async () => {
    const press = await makeIdentityPress();
    const published = await press.editions(await press.publication(8, 'Notes'), 2);
    const link = await (await press.state(published, { signer: press.second, authorityChain: press.chains.retired })).link(2);
    const { count } = (await mutateAll('retired', link))!;
    expect(count).toBeGreaterThan(300);
  }, 120_000);

  test('the text, pack and URL forms cut at every structural point', async () => {
    const link = linkVectors[1]!.link;
    const json = new TextDecoder().decode(encodeLinkJson(link));
    for (let i = 0; i < json.length; i++) {
      if (!'{}[],:"'.includes(json[i]!)) continue;
      for (const cut of [json.slice(0, i), json.slice(0, i) + json.slice(i + 1)]) {
        const result = await inspectLink({ form: 'json', bytes: new TextEncoder().encode(cut) }, { profile: PROFILE, now: NOW });
        expect(result.status === 'rejected' && DOCUMENTED.has(result.error.code)).toBe(true);
      }
    }
    const url = await encodeLinkUrl(link);
    const marks = [...url.matchAll(/[#&=]/g)].map((m) => m.index!);
    const payloadAt = url.indexOf('&p=') + 3;
    for (let i = payloadAt; i < url.length; i += 97) marks.push(i);
    for (const i of marks) {
      const result = await inspectLink({ form: 'url', url: url.slice(0, i) }, { profile: PROFILE, now: NOW });
      expect(result.status === 'rejected' && DOCUMENTED.has(result.error.code)).toBe(true);
    }
  }, 120_000);
});
