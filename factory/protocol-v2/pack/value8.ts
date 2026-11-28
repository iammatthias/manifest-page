// Writes factory/protocol-v2/vectors/value8.json: values of format 8 (DESIGN.md 32.19 part 1, 32.20),
// one for each refusal of the reader and the cases the design names, and the cases of a base in a
// publication's proof slot (DESIGN 29.3 item 3), valid and refused. Every value is sealed by the
// model (packages/protocol/test/v2/value-key-model.ts) under a key derived from a SYNTHETIC PRF
// output, a fixed 32 bytes recorded with each vector, so the file reproduces byte for byte. Each
// vector is judged by the model and by the package before it is written, and the two must agree.
//   bun factory/protocol-v2/pack/value8.ts
// SOFTWARE FIXTURES. Nothing here is a passkey's PRF, a provider or a device.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nextAuthority } from '../../../packages/protocol/src/authority';
import { encodeBase64Url } from '../../../packages/protocol/src/base64url';
import { keyIdOf, sha256, type AuthorityCertificate, type KeyDescriptor, type PublisherRecord } from '../../../packages/protocol/src/records';
import { decodeCbor, encodeCbor, type CborValue } from '../../../packages/protocol/src/v2/cbor';
import { deflateRaw } from '../../../packages/protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../../packages/protocol/src/v2/dictionary';
import { FRAME_TAGS } from '../../../packages/protocol/src/v2/frame';
import { inflateWithDictionary } from '../../../packages/protocol/src/v2/pack';
import { deriveValueKey as packageKey } from '../../../packages/protocol/src/v2/value-key';
import { cut } from '../../../packages/protocol/src/v2/carry';
import { encodeValueBody, openValue, packValue, valueHead, VALUE_DECODED_BYTES, type Value, type ValueState } from '../../../packages/protocol/src/v2/value';
import { recordHash2, type Head } from '../../../packages/protocol/src/v2/types';
import { ENVELOPE_BYTES, KEY_CHECK_BYTES, NO_VALUE, concat, deriveValueKey, openEnvelope, seal, sealRaw, valueDigest } from '../../../packages/protocol/test/v2/value-key-model';
import { makeAuthor } from '../../../packages/protocol/test/v2/value-fixtures';
import { fixtureKey, prove, type FixtureKey } from '../es256';

const DIR = join(import.meta.dir, '../vectors');
const PROFILE = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };
const utf8 = (text: string) => new TextEncoder().encode(text);
const b64 = encodeBase64Url;

/** A synthetic PRF output: what a passkey would return for the one input, fixed for the fixtures. */
const prfOf = (label: string) => sha256(utf8(`fixture prf output ${label}`));
const prfOne = await prfOf('passkey 1');
const prfTwo = await prfOf('passkey 2');
const keyOne = await deriveValueKey(prfOne);
const keyTwo = await deriveValueKey(prfTwo);

const author = await makeAuthor();
const founding: FixtureKey = author.identity;
const second = await fixtureKey(2n);
const descriptorOf = async (key: FixtureKey): Promise<KeyDescriptor> => ({ keyId: await keyIdOf(key.publicKey), credentialId: key.credentialId, publicKey: key.publicKey });
const foundingKey = author.publisher.foundingKey;
const secondKey = await descriptorOf(second);

// ---- Key histories ----
type Held = { publisher: PublisherRecord; authorityChain: AuthorityCertificate[] };
const bare: AuthorityCertificate[] = author.authorityChain;
const epoch = async (chain: AuthorityCertificate[], keys: KeyDescriptor[], createdAt: string, approvers: Array<[FixtureKey, 'authority' | 'key-accept']>, label: string): Promise<AuthorityCertificate[]> => {
  const { body, authorityHash } = await nextAuthority(chain.at(-1)!.body, keys, createdAt);
  const approvals = [];
  for (const [key, purpose] of approvers) approvals.push(await prove(key, await keyIdOf(key.publicKey), purpose, authorityHash, `${label} ${purpose}`));
  approvals.sort((a, b) => (a.purpose === b.purpose ? 0 : a.purpose === 'authority' ? -1 : 1));
  return [...chain, { body, approvals: approvals as never }];
};
/** Epoch 1 adds the second key; epoch 2 retires it again. And the same addition made at another time: a history that diverged. */
const added = await epoch(bare, [foundingKey, secondKey], '2026-11-24T10:00:00.000Z', [[founding, 'authority'], [second, 'key-accept']], 'value8 add');
const retired = await epoch(added, [foundingKey], '2026-11-24T11:00:00.000Z', [[founding, 'authority']], 'value8 retire');
const addedElsewhere = await epoch(bare, [foundingKey, secondKey], '2026-11-24T10:30:00.000Z', [[founding, 'authority'], [second, 'key-accept']], 'value8 add elsewhere');
const held = (authorityChain: AuthorityCertificate[]): Held => ({ publisher: author.publisher, authorityChain });
/** Another publisher's record, for a reader that holds it: only its id matters to the reader. */
const stranger: Held = { publisher: { ...author.publisher, publisherId: b64(await sha256(utf8('another publisher'))) }, authorityChain: bare };

// ---- Bodies ----
/** One publication of two entries under `chain`, its head with no proof and `vouchers` as given. */
async function body(chain: AuthorityCertificate[], vouchers: number[] | null): Promise<Value> {
  const state = await author.state([await author.held(await author.publication(1), 2)], { signed: false });
  return { ...state, authorityChain: chain, content: [...state.content.values()], publications: state.publications.map((p) => ({ ...p, vouchers })) };
}
const streamOf = async (chain: AuthorityCertificate[] = bare, vouchers: number[] | null = [0]) => encodeValueBody(await body(chain, vouchers));
/** A stream the packer refuses to write: the honest one with its first publication's last member replaced. */
async function streamWith(vouchers: CborValue) {
  const top = decodeCbor(inflateWithDictionary(await streamOf(), 1 << 23), { maxDepth: 10, maxItems: 1 << 20, tags: FRAME_TAGS }) as CborValue[];
  ((top[1] as CborValue[][])[0] as CborValue[])[6] = vouchers;
  return deflateRaw(encodeCbor(top), DICTIONARY_1);
}

/** What format 6 wrote: a format byte of 6 and the stream of a body with no `vouchers` member (the one this package no longer reads or writes). */
async function formatSix() {
  const top = decodeCbor(inflateWithDictionary(await streamOf(bare, null), 1 << 23), { maxDepth: 10, maxItems: 1 << 20, tags: FRAME_TAGS }) as CborValue[];
  for (const row of top[1] as CborValue[][]) row.splice(6, 1);
  return concat(Uint8Array.of(6), deflateRaw(encodeCbor(top), DICTIONARY_1));
}

// ---- The vectors ----
/** The members of a base vector: the head the value stands for, the base fields and carried run a model rebuilds the base from, and the base a reader returns (null when it refuses). */
type BaseFacts = { head: Head; fields: ReturnType<typeof fieldsOf>; run: Awaited<ReturnType<typeof runOf>>; base: Head | null };
type Vector = { name: string; rule: string; why: string; value: string; prf: string; held: Held | null; readBy: string; refusal: string | null } & Partial<BaseFacts>;
const vectors: Vector[] = [];
/** The refusals the envelope decides. Past the envelope the model says ok: it reads no body. */
const ENVELOPE = new Set(['value-format', 'envelope-malformed', 'value-key', 'value-mac']);

async function add(name: string, rule: string, why: string, value: Uint8Array, prf: Uint8Array, reader: Held | null, readBy: string, refusal: string | null, facts?: Omit<BaseFacts, 'base'>) {
  const opened = await openValue(value, { profile: PROFILE, held: reader, key: await packageKey(prf), readBy: (active) => (active.some((k) => k.keyId === readBy) ? readBy : null) });
  const ours = opened.ok ? null : opened.refusal;
  if (ours !== refusal) throw new Error(`value8 ${name}: the package says ${ours ?? 'ok'}, the vector expects ${refusal ?? 'ok'}`);
  const model = await openEnvelope(value, await deriveValueKey(prf));
  const theirs = model.ok ? null : model.refusal;
  if (theirs !== (refusal !== null && ENVELOPE.has(refusal) ? refusal : null)) throw new Error(`value8 ${name}: the model says ${theirs ?? 'ok'}, the vector expects ${refusal ?? 'ok'}`);
  let extra = {};
  if (facts) {
    // A base vector's value is the newest head's, and an opened one returns the base it carries.
    if (opened.ok && JSON.stringify(await valueHead(opened.value.publications[0]!)) !== JSON.stringify(facts.head)) throw new Error(`value8 ${name}: the head is not the newest`);
    extra = { ...facts, base: opened.ok ? opened.value.publications[0]!.base!.head : null };
  }
  vectors.push({ name, rule, why, value: b64(value), prf: b64(prf), held: reader, readBy, refusal, ...extra });
}

const stream = await streamOf();
const honest = await seal(keyOne, stream);
const one = author.keyId;
const two = secondKey.keyId;

await add('ok', '32.19 part 1', 'a value sealed under the key of the passkey that is read, by a browser that holds the same key history', honest, prfOne, held(bare), one, null);
await add('ok, no publisher held', '32.19 part 1 step 5', 'the same value read by a browser that holds no publisher: it is judged under its own key history', honest, prfOne, null, one, null);
await add('older format 6', '32.19 part 1 step 1', 'a format 6 value: a format byte and a stream', await formatSix(), prfOne, held(bare), one, 'value-format');
await add('older format 7', '32.19 part 1, "Why format 8"', 'bytes laid out as the unbuilt format 7 was: 0x07, a length, then other bytes', concat(Uint8Array.of(7, 1, 234), honest.subarray(3)), prfOne, held(bare), one, 'value-format');
await add('newer format', '32.19 part 1 step 1', 'the honest value under first byte 9', concat(Uint8Array.of(9), honest.subarray(1)), prfOne, held(bare), one, 'value-format');
await add('envelope and no stream', '32.19 part 1 step 2', 'first byte 8 and exactly an envelope: no stream', honest.subarray(0, ENVELOPE_BYTES), prfOne, held(bare), one, 'envelope-malformed');
await add('stripped envelope', 'rule 1', 'the honest stream under byte 8 with no envelope: its first bytes read as another key check', concat(Uint8Array.of(8), stream), prfOne, held(bare), one, 'value-key');
await add('moved value', '32.19 part 7', 'a value sealed under the second passkey\'s key, served to a read of the first', await seal(keyTwo, stream), prfOne, held(bare), one, 'value-key');
await add('wrong key', '32.19 part 2', 'the honest value read by a device whose PRF output differs', honest, prfTwo, held(bare), one, 'value-key');
const swapped = concat(Uint8Array.of(8), keyTwo.keyCheck, honest.subarray(1 + KEY_CHECK_BYTES));
await add('swapped key check, first reader', '32.19 part 2', 'the honest value with another key\'s check put in: the first key\'s reader sees another key', swapped, prfOne, held(bare), one, 'value-key');
await add('swapped key check, second reader', '32.19 part 2', 'the same bytes read under the key whose check was put in: the key check is under the tag', swapped, prfTwo, held(bare), one, 'value-mac');
await add('swapped body', 'rule 1', 'the honest envelope in front of another body', concat(honest.subarray(0, ENVELOPE_BYTES), await streamOf(bare, null)), prfOne, held(bare), one, 'value-mac');
const repointed = concat(honest.subarray(0, 1 + KEY_CHECK_BYTES), await valueDigest(honest), honest.subarray(1 + KEY_CHECK_BYTES + 32));
await add('repointed predecessor', '32.16, MP2-228', 'the honest value pointed at another predecessor: `previous` is under the tag', repointed, prfOne, held(bare), one, 'value-mac');
await add('forged tag', '32.19 part 2', 'the honest key check over the honest stream with 32 other bytes for a tag', sealRaw(keyOne.keyCheck, NO_VALUE, await sha256(utf8('not a tag')), stream), prfOne, held(bare), one, 'value-mac');
await add('junk under the tag', 'rule 1', 'an honest tag over bytes that are no stream', await seal(keyOne, utf8('not a deflate stream of a value body')), prfOne, held(bare), one, 'body-malformed');
await add('another publisher', '32.19 part 1 step 5', 'the honest value read by a browser that holds another publisher', honest, prfOne, stranger, one, 'another-publisher');

// More than one passkey (32.19 part 7).
const bySecond = await seal(keyTwo, await streamOf(added));
await add('second passkey', '32.19 part 7', 'the second passkey\'s value, read through the second passkey under the key history in which it is active', bySecond, prfTwo, held(added), two, null);
await add('longer history', '32.19 part 1 step 5', 'the same value read by a browser that has not seen the second key added: longer by an epoch that verifies', bySecond, prfTwo, held(bare), two, null);
await add('older history', '32.19 part 1 step 5', 'the first passkey\'s value from before the addition, read by a browser that holds the longer history', honest, prfOne, held(added), one, null);
await add('passkey retired', '32.19 part 1 step 6', 'the second passkey\'s value read through it by a browser that holds its retirement', bySecond, prfTwo, held(retired), two, 'passkey-retired');
await add('diverged history', '29.5, 32.18 N5', 'a value under a key history that added the same key in another record', await seal(keyOne, await streamOf(addedElsewhere)), prfOne, held(added), one, 'key-history');

// The body's own rules, under an honest tag (MP2-222).
await add('unsigned head', 'MP2-222', 'vouchers null beside no proof: the head is unsigned, and the value opens', await seal(keyOne, await streamOf(bare, null)), prfOne, held(bare), one, null);
for (const [name, why, vouchers] of [
  ['voucher out of range', 'an index outside the last epoch\'s active keys', [7]],
  ['empty vouchers', 'an empty list', []],
  ['repeated voucher', 'a repeated index', [0, 0]],
] as const)
  await add(name, 'MP2-222', why, await seal(keyOne, await streamWith([...vouchers])), prfOne, held(bare), one, 'body-malformed');

// A base in the proof slot (DESIGN 29.3 item 3). Eight entries at revision 10 with no proof; as its
// base the signed head of the first four at revision 4. The stream is the product's; the tag is valid,
// so that only the base rule can refuse it. `fields` and `run` are what the stream carries, for a model
// to rebuild the base from.
const record = await author.publication(1);
const newest = await author.held(record, 8, { revision: 10 });
const earlier = await author.held(record, 4, { revision: 4 });
const based = async (base: Head, run: 'whole' | number | null = 'whole'): Promise<ValueState> => {
  const state = await author.state([newest], { signed: false });
  const p = state.publications[0]!;
  const { editions, ...bare } = p.publication;
  const publication = run === 'whole' ? p.publication : run === null ? bare : { ...bare, editions: await cut(editions!, run) };
  state.publications = [{ ...p, publication, base: { head: base, proof: await author.signHead(base) } }];
  return state;
};
const topOf = (stream: Uint8Array) => decodeCbor(inflateWithDictionary(stream, VALUE_DECODED_BYTES), { maxDepth: 10, maxItems: 1 << 20, tags: FRAME_TAGS }) as CborValue[];
const rewrite = (stream: Uint8Array, change: (top: CborValue[]) => void) => {
  const top = topOf(stream);
  change(top);
  return deflateRaw(encodeCbor(top), DICTIONARY_1);
};
const slotOf = (top: CborValue[]) => (top[1] as CborValue[][])[0]![3] as CborValue[];
/** The run of a state's only publication as the value carries it: from, peaks before it, and its edition hashes. */
async function runOf(state: ValueState) {
  const editions = state.publications[0]!.publication.editions;
  if (!editions) return null;
  return { from: editions.from, peaks: editions.peaks, leaves: await Promise.all(editions.records.map((r) => ('hash' in r && (r.kind === 'deleted' || r.kind === 'expired') ? r.hash : recordHash2(r as never)))) };
}
function fieldsOf(h: Head) {
  return { revision: h.revision, size: h.size, createdAt: h.createdAt, publicationHash: h.publicationHash, ...(h.deleted === undefined ? {} : { deleted: h.deleted }) };
}
const BASE_RULE = '29.3 item 3';
const addBase = async (name: string, why: string, stream: Uint8Array, state: ValueState, fields: ReturnType<typeof fieldsOf>, refusal: string | null) =>
  add(name, BASE_RULE, why, await seal(keyOne, stream), prfOne, held(bare), one, refusal, { head: newest.head, fields, run: await runOf(state) });

const genuineState = await based(earlier.head);
const genuine = (await packValue(genuineState, (1 << 22) - ENVELOPE_BYTES)).bytes;
await addBase('base of four entries', 'a base of the first four entries at revision 4 under a head of eight at revision 10', genuine, genuineState, fieldsOf(earlier.head), null);
const settings: Head = { ...newest.head, revision: 9 };
const settingsState = await based(settings, null);
await addBase('base of the head size, no run', 'a base of the head size with no run: its root is the head root', await encodeValueBody({ ...settingsState, content: [] }), settingsState, fieldsOf(settings), null);
for (const [name, why, at, to] of [
  ['base revision is the head revision', 'a base whose revision is the head revision', 0, 10],
  ['base revision above the head revision', 'a base whose revision is above the head revision', 0, 11],
  ['base revision above 2^32 - 1', 'a base revision above 2^32 - 1', 0, 4_294_967_296],
  ['base larger than its head', 'a base larger than its head', 1, 9],
] as const) {
  const fields = { ...fieldsOf(earlier.head), ...(at === 0 ? { revision: to } : { size: to }) };
  await addBase(name, why, rewrite(genuine, (top) => ((slotOf(top)[0] as number[])[at] = to)), genuineState, fields, 'body-malformed');
}
/** The genuine base slot pasted beside a run cut to its last `count` entries, or no run. */
const pasted = async (count: number | null) => {
  const state = await based(earlier.head, count);
  const without = await encodeValueBody({ ...state, publications: [{ ...state.publications[0]!, base: null }], content: [] });
  const slot = slotOf(topOf(genuine));
  return { state, stream: rewrite(without, (top) => ((top[1] as CborValue[][])[0]![3] = slot)) };
};
const below = await pasted(3);
await addBase('base below the run from', 'a base below the run from', below.stream, below.state, fieldsOf(earlier.head), 'body-malformed');
const none = await pasted(null);
await addBase('base with no run, size not the head size', 'a base with no run whose size is not the head size', none.stream, none.state, fieldsOf(earlier.head), 'body-malformed');

writeFileSync(
  join(DIR, 'value8.json'),
  `${JSON.stringify({ fixtureClass: 'SOFTWARE FIXTURE; EVERY PRF OUTPUT HERE IS SYNTHETIC AND PUBLIC; PRIVATE SCALARS 1 AND 2 ARE PUBLIC; NOT A PASSKEY CEREMONY', description: 'Values of format 8 (DESIGN.md 32.19 part 1, 32.20). `value` is the whole value, Base64url. `prf` is the synthetic PRF output the reader derives its key from: HKDF-SHA-256 with a salt of 32 zero bytes, info "manifest:value-mac:1" for the HMAC-SHA-256 key and "manifest:value-key-check:1" for the 16-byte key check. `held` is the publisher and key history the reader holds, or null for a reader that holds none. `readBy` is the key id of the passkey that was read. `refusal` is what openValue answers under the production profile, null when the value opens. The vectors named "base ..." (DESIGN.md 29.3 item 3) carry a base in a publication\'s proof slot under a valid tag, so only the base rule can refuse them, and have four more members: `head`, the head the value stands for; `fields`, the base fields it carries; `run`, its carried run (from, the peaks before it, the edition hashes), from which a model rebuilds the base root; and `base`, the base head a reader returns, null when it refuses the value.', vectors }, null, 2)}\n`,
);
console.log(`value8.json: ${vectors.length} vectors`);
