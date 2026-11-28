/**
 * Writes vectors/transport.json and vectors/client-data.json: the wire cases DESIGN.md MP2-045,
 * MP2-070 steps 1 to 3 and section 13 name, each with its expected code. Expected codes are written
 * here from the design, never taken from the protocol package. Every case is checked before it is
 * written: the fragment rules and the clientDataJSON parse are this model's own code, written from
 * the design; Base64url uses version 1's decoder, and steps 2 and 3's pack cases (DESIGN.md
 * section 21) use the package's own unpacker, so those cases do not check that code independently. Every byte is deterministic, so a
 * second run writes the same files.
 * SOFTWARE-KEY FIXTURES: private scalar 1, deterministic RFC 6979 signatures and labelled nonces.
 */
import { decodeBase64Url, encodeBase64Url } from '../../packages/protocol/src/base64url';
import { gzip } from '../../packages/protocol/src/codec';
import { ProtocolError } from '../../packages/protocol/src/errors';
import { encodeCbor } from '../../packages/protocol/src/v2/cbor';
import { deflateRaw } from '../../packages/protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../packages/protocol/src/v2/dictionary';
import { packFrame } from '../../packages/protocol/src/v2/frame';
import { PACK_FORMAT, unpackJson } from '../../packages/protocol/src/v2/pack';
import { canonicalize, type JsonValue } from '../../packages/protocol/src/json';
import { proveClientData } from './es256';
import { headProofCommitment, makeLink, verifyLink, type Link, type Log, type Press, type SignedHead } from './v2';

const READ = 'https://manifest.page/read#';
const MiB = 1_048_576;
const text = (v: unknown) => canonicalize(v as JsonValue);
const utf8 = (s: string) => new TextEncoder().encode(s);
const e = encodeBase64Url;

const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`wire vector self-check failed: ${what}`);
};

// ---- The model's reading of MP2-045 and MP2-070 steps 1 and 2 ----

type Decoded = { ok: true; bytes: Uint8Array } | { ok: false; code: string };
const no = (code: string): Decoded => ({ ok: false, code });

/**
 * MP2-045, written from the design text: the URL bound, printable ASCII, the prefix, then exactly
 * v=2 and p. Returns the compressed payload, or the code that refuses the URL.
 */
function urlPayload(url: string): Uint8Array | string {
  if (url.length > 32_768) return 'SIZE_LIMIT';
  if (!/^[\x21-\x7e]*$/.test(url) || !url.startsWith(READ)) return 'INVALID_TRANSPORT';
  const params = url.slice(READ.length).split('&').map((part) => /^([a-z]+)=([A-Za-z0-9_-]+)$/.exec(part));
  if (params.some((m) => m === null)) return 'INVALID_TRANSPORT';
  const names = params.map((m) => m![1]!);
  if (names[0] !== 'v') {
    // MP2-002: the version 1 form, p once and e at most once, with no v.
    const v1 = names.includes('p') && names.every((n) => n === 'p' || n === 'e') && new Set(names).size === names.length;
    return v1 ? 'UNSUPPORTED_VERSION' : 'INVALID_TRANSPORT';
  }
  const v = params[0]![2]!;
  if (!/^[1-9][0-9]*$/.test(v)) return 'INVALID_TRANSPORT';
  if (v !== '2') return 'UNSUPPORTED_VERSION';
  if (names.length !== 2 || names[1] !== 'p') return 'INVALID_TRANSPORT';
  const p = params[1]![2]!;
  if (p.length > 32_000) return 'SIZE_LIMIT';
  let payload: Uint8Array;
  try {
    payload = decodeBase64Url(p);
  } catch {
    return 'INVALID_TRANSPORT';
  }
  return payload.length > 24_000 ? 'SIZE_LIMIT' : payload;
}

/** Steps 1 and 2, then the canonical-JSON half of step 3. Step 2 is the package's unpacker (section 21). */
async function decodeTransport(t: { url: string } | { file: Uint8Array }): Promise<Decoded> {
  const compressed = 'url' in t ? urlPayload(t.url) : t.file;
  if (typeof compressed === 'string') return no(compressed);
  if (!('url' in t) && compressed.length > 2 * MiB) return no('SIZE_LIMIT');
  if (compressed[0] === 0x1f && compressed[1] === 0x8b) return no('UNSUPPORTED_VERSION');
  let json: Uint8Array;
  try {
    json = await unpackJson(compressed, { maxDecoded: 'url' in t ? MiB : 8 * MiB });
  } catch (error) {
    if (error instanceof ProtocolError) return no(error.code);
    throw error;
  }
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(json);
  } catch {
    return no('INVALID_UTF8');
  }
  try {
    if (text(JSON.parse(decoded)) !== decoded) return no('INVALID_JSON');
  } catch {
    return no('INVALID_JSON');
  }
  return { ok: true, bytes: json };
}

async function modelVerdict(t: { url: string } | { file: Uint8Array }): Promise<string> {
  const decoded = await decodeTransport(t);
  if (!decoded.ok) return decoded.code;
  const checked = await verifyLink(JSON.parse(new TextDecoder().decode(decoded.bytes)));
  return checked.ok ? 'valid' : checked.code;
}

// ---- Gzip members built by hand around one deflate body ----

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const join = (...parts: ArrayLike<number>[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
};

type Header = { flags?: number; method?: number; mtime?: number; os?: number; extra?: Uint8Array; name?: string; comment?: string; hcrc?: 'good' | 'bad' };

/** RFC 1952 member: header (with any optional fields), the raw deflate body, CRC-32 and ISIZE. */
function member(deflated: Uint8Array, plain: Uint8Array, h: Header = {}, trailer: { crc?: number; size?: number } = {}) {
  let flags = h.flags ?? 0;
  if (h.extra) flags |= 0x04;
  if (h.name !== undefined) flags |= 0x08;
  if (h.comment !== undefined) flags |= 0x10;
  if (h.hcrc) flags |= 0x02;
  const parts: ArrayLike<number>[] = [[0x1f, 0x8b, h.method ?? 8, flags, ...le32(h.mtime ?? 0), 0, h.os ?? 0xff]];
  if (h.extra) parts.push([h.extra.length & 0xff, h.extra.length >>> 8], h.extra);
  if (h.name !== undefined) parts.push(utf8(h.name), [0]);
  if (h.comment !== undefined) parts.push(utf8(h.comment), [0]);
  if (h.hcrc) {
    const crc = crc32(join(...parts)) & 0xffff;
    const stored = h.hcrc === 'good' ? crc : crc ^ 0x0001;
    parts.push([stored & 0xff, stored >>> 8]);
  }
  return join(...parts, deflated, le32(trailer.crc ?? crc32(plain)), le32(trailer.size ?? plain.length));
}

/** Stored DEFLATE blocks of `data` behind the dictionary block: a valid stream no encoder would choose. */
function storedBlocks(data: Uint8Array): number[] {
  const out: number[] = [];
  for (let at = 0; at < data.length || at === 0; at += 65_535) {
    const chunk = data.subarray(at, at + 65_535);
    const last = at + 65_535 >= data.length ? 1 : 0;
    out.push(last, chunk.length & 0xff, chunk.length >>> 8, ~chunk.length & 0xff, (~chunk.length >>> 8) & 0xff, ...chunk);
    if (last) break;
  }
  return out;
}

/** The package's writer emits a 10-byte header, the deflate body and an 8-byte trailer: take the body. */
async function deflateBody(plain: Uint8Array) {
  const gz = await gzip(plain);
  return gz.subarray(10, gz.length - 8);
}

// ---- transport.json ----

type TransportVector = { rule: string; expect: string; why: string; url?: string; file?: string };

export async function writeTransportVectors(write: (name: string, value: unknown) => Promise<unknown>, valid: Link, validUrl: string) {
  const vectors: TransportVector[] = [];
  const add = async (rule: string, expected: string, why: string, t: { url: string } | { file: Uint8Array }) => {
    const got = await modelVerdict(t);
    expect(got === expected, `transport ${why}: model gives ${got}, vector says ${expected}`);
    vectors.push({ rule, expect: expected, why, ...('url' in t ? { url: t.url } : { file: e(t.file) }) });
  };

  const P = validUrl.slice(validUrl.indexOf('&p=') + 3);
  expect(validUrl === `${READ}v=2&p=${P}`, 'the valid URL has the v=2&p= form');
  const json = utf8(text(valid));

  // Step 1: the fragment.
  await add('MP2-045', 'valid', 'the edition link of link.json vectors[0]', { url: validUrl });
  await add('MP2-045', 'INVALID_TRANSPORT', 'parameters reordered: p before v', { url: `${READ}p=${P}&v=2` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'p twice', { url: `${READ}v=2&p=${P}&p=${P}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'v twice', { url: `${READ}v=2&v=2&p=${P}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'p missing', { url: `${READ}v=2` });
  await add('MP2-002', 'UNSUPPORTED_VERSION', 'v missing: the version 1 form #p=, refused with the older-format message', { url: `${READ}p=${P}` });
  await add('MP2-002', 'UNSUPPORTED_VERSION', 'the version 1 form with its e parameter', { url: `${READ}p=${P}&e=${'A'.repeat(43)}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'a version 1 e parameter after v=2&p', { url: `${READ}v=2&p=${P}&e=${'A'.repeat(43)}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'an unknown parameter after v=2&p', { url: `${READ}v=2&p=${P}&q=1` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'p empty', { url: `${READ}v=2&p=` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'v=02: a leading zero is not a version number', { url: `${READ}v=02&p=${P}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'v=two', { url: `${READ}v=two&p=${P}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'V=2: parameter names are lower case', { url: `${READ}V=2&p=${P}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'a percent-encoded separator', { url: `${READ}v%3D2&p=${P}` });
  await add('MP2-001', 'UNSUPPORTED_VERSION', 'v=3: another version, refused before the payload is read', { url: `${READ}v=3&p=${P}` });
  await add('MP2-001', 'UNSUPPORTED_VERSION', 'v=1 with the version 2 shape', { url: `${READ}v=1&p=${P}` });
  await add('MP2-001', 'UNSUPPORTED_VERSION', 'v=3 with a parameter set version 2 would refuse: the version is read first', { url: `${READ}v=3&q=1` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'v=3 with an empty p: every parameter is checked for its form before the version is read', { url: `${READ}v=3&p=` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'a trailing line feed (whitespace is not stripped)', { url: `${validUrl}\n` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'a trailing CR LF', { url: `${validUrl}\r\n` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'a leading space', { url: ` ${validUrl}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'a trailing space', { url: `${validUrl} ` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'another origin', { url: `https://manifest.page.example/read#v=2&p=${P}` });
  await add('MP2-045', 'INVALID_TRANSPORT', 'http instead of https', { url: `http://manifest.page/read#v=2&p=${P}` });
  await add('MP2-004', 'INVALID_TRANSPORT', 'the draft path', { url: `https://manifest.page/draft#v=2&p=${P}` });

  // Step 1: Base64url (MP-PRO-012). These are refused before anything decodes, so when the payload
  // fills its last group the cases are made from it without its last character, which ends in one.
  const G = P.length % 4 === 0 ? P.slice(0, -1) : P;
  const last = G.length % 4;
  expect(last === 2 || last === 3, 'the payload ends in a partial group, so it has unused bits');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const unused = last === 2 ? 0x0f : 0x03;
  const tail = alphabet.indexOf(G.at(-1)!);
  expect((tail & unused) === 0, 'the canonical payload has zero unused bits');
  await add('MP-PRO-012', 'INVALID_TRANSPORT', 'the last character sets an unused bit', { url: `${READ}v=2&p=${G.slice(0, -1)}${alphabet[tail | 1]}` });
  await add('MP-PRO-012', 'INVALID_TRANSPORT', 'padding', { url: `${READ}v=2&p=${G}${'='.repeat(4 - last)}` });
  const standard = P.replace(/-/g, '+').replace(/_/g, '/');
  expect(standard !== P, 'the payload uses - or _');
  await add('MP-PRO-012', 'INVALID_TRANSPORT', 'the standard alphabet (+ and /)', { url: `${READ}v=2&p=${standard}` });
  await add('MP-PRO-012', 'INVALID_TRANSPORT', 'a length of 1 mod 4', { url: `${READ}v=2&p=${G.slice(0, G.length - last)}A` });

  // Step 1: bounds, before Base64url is decoded and before anything inflates.
  await add('MP2-070 step 1', 'SIZE_LIMIT', 'a URL of 32,769 characters', { url: `${READ}v=2&p=${'A'.repeat(32_769 - `${READ}v=2&p=`.length)}` });
  await add('MP2-070 step 1', 'SIZE_LIMIT', 'a payload of 24,001 compressed bytes, inside the character bound', { url: `${READ}v=2&p=${e(new Uint8Array(24_001))}` });

  // Step 2: the pack (DESIGN.md section 21).
  const frame = await packFrame(JSON.parse(text(valid)) as JsonValue);
  const pack = (stream: Uint8Array, format = PACK_FORMAT) => join([format], stream);
  const validPack = decodeBase64Url(P);
  expect(e(pack(deflateRaw(frame, DICTIONARY_1))) === P, "the pack equals the writer's bytes");
  await add('MP2-045', 'valid', 'the same pack bytes as a .manifest file', { file: validPack });
  await add('MP-PRO-014', 'valid', 'another DEFLATE stream of the same frame: compression output may differ', { file: pack(join(storedBlocks(frame))) });
  await add('section 22.10', 'UNSUPPORTED_VERSION', 'pack format 1, the form before the author head', { file: pack(deflateRaw(frame, DICTIONARY_1), 1) });
  await add('section 24.12', 'UNSUPPORTED_VERSION', 'pack format 2, the author-head form', { file: pack(deflateRaw(frame, DICTIONARY_1), 2) });
  await add('section 27.2', 'UNSUPPORTED_VERSION', 'pack format 3, the form before MP2-190', { file: pack(deflateRaw(frame, DICTIONARY_1), 3) });
  await add('section 21.1', 'UNSUPPORTED_VERSION', 'pack format 5', { file: pack(deflateRaw(frame, DICTIONARY_1), 5) });
  await add('section 21.1', 'UNSUPPORTED_VERSION', 'pack format 0', { file: pack(deflateRaw(frame, DICTIONARY_1), 0) });
  await add('section 21.1', 'UNSUPPORTED_VERSION', 'a gzip member of the canonical JSON, the earlier form', { file: member(await deflateBody(json), json) });
  await add('section 21.1', 'INVALID_GZIP', 'one trailing zero byte', { file: join(validPack, [0]) });
  await add('section 21.1', 'INVALID_GZIP', 'the last byte removed', { file: validPack.subarray(0, -1) });
  await add('section 21.1', 'INVALID_GZIP', 'the format byte alone', { file: Uint8Array.of(PACK_FORMAT) });
  await add('section 21.1', 'INVALID_GZIP', 'DEFLATE block type 3', { file: Uint8Array.of(PACK_FORMAT, 0x07) });
  await add('section 21.1', 'INVALID_TRANSPORT', 'an empty file', { file: new Uint8Array() });
  await add('MP2-070 step 2', 'SIZE_LIMIT', 'a URL payload whose frame inflates to 1 MiB + 1 bytes', { url: `${READ}v=2&p=${e(pack(deflateRaw(new Uint8Array(MiB + 1), DICTIONARY_1)))}` });
  await add('MP2-070 step 2', 'INVALID_JSON', 'a URL payload whose frame inflates to exactly 1 MiB, malformed after its first item', { url: `${READ}v=2&p=${e(pack(deflateRaw(join([0xf6], new Uint8Array(MiB - 1)), DICTIONARY_1)))}` });
  await add('MP2-070 step 2', 'SIZE_LIMIT', 'a file whose frame inflates to 8 MiB + 1 bytes', { file: pack(deflateRaw(new Uint8Array(8 * MiB + 1), DICTIONARY_1)) });
  await add('MP2-070 step 2', 'INVALID_JSON', 'a file whose frame inflates to exactly 8 MiB, malformed after its first item', { file: pack(deflateRaw(join([0xf6], new Uint8Array(8 * MiB - 1)), DICTIONARY_1)) });

  // Step 3's first half, on the frame (section 21.2 to 21.5).
  const framed = (bytes: ArrayLike<number>) => ({ file: pack(deflateRaw(join(bytes), DICTIONARY_1)) });
  await add('section 21.2', 'INVALID_UTF8', 'a text string that is not UTF-8', framed([0x62, 0xff, 0xfe]));
  await add('section 21.2', 'INVALID_JSON', 'a byte after the frame', framed(join(frame, [0xf6])));
  await add('section 21.2', 'INVALID_JSON', 'an integer not in its shortest form', framed([0x18, 0x05]));
  await add('section 21.2', 'INVALID_JSON', 'map keys out of order', framed([0xa2, 0x02, 0xf6, 0x01, 0xf6]));
  await add('section 21.2', 'INVALID_JSON', 'a negative integer', framed([0x20]));
  await add('section 21.2', 'INVALID_JSON', 'a float', framed([0xf9, 0x3c, 0x00]));
  await add('section 21.2', 'INVALID_JSON', 'an indefinite length', framed([0x9f, 0xff]));
  await add('section 21.4', 'INVALID_JSON', 'a tag outside 6 to 10', framed([0xc5, 0xf6]));
  await add('section 21.5', 'INVALID_JSON', 'the same link with every derivable member written out: not its canonical frame', framed(await packFrame(JSON.parse(text(valid)) as JsonValue, { derive: false })));
  await add('section 21.5', 'INVALID_JSON', 'a hole where nothing derives', framed([0xa1, 0x02, 0xf7]));
  const host = utf8('studio.manifest.page');
  const rpAt = Buffer.from(frame).indexOf(Buffer.from(host));
  expect(frame[rpAt - 1] === 0x60 + host.length, 'the first occurrence of the host is tag 7\'s rpId');
  const otherRp = frame.slice();
  otherRp[rpAt + host.length - 1] = 0x66;
  await add('section 21.5', 'INVALID_JSON', 'authenticatorData as tag 7 naming a relying party other than the origin\'s host: a second frame of a link', framed(otherRp));
  await add('section 21.7', 'SIZE_LIMIT', 'a file whose canonical JSON is 8 MiB + 1 bytes', framed(encodeCbor(`${'\u0001'.repeat(1_398_101)}${'a'.repeat(8 * MiB + 1 - 2 - 6 * 1_398_101)}`)));

  await write('transport.json', {
    description:
      'MP2-045 and MP2-070 steps 1 to 3 on the wire. Each vector is a URL (`url`) or the bytes of a .manifest file (`file`, unpadded Base64url). `expect` is the code a version 2 reader returns, or `valid` when the link verifies. Packs (DESIGN.md section 21) are built around the frame of link.json vectors[0]. Decoded bounds: 1 MiB for a URL, 8 MiB for a file (policy.json fileDecodedBytes).',
    vectors,
  });
}

// ---- The model's reading of clientDataJSON (section 13) ----

/**
 * Strict JSON written from MP-PRO-010 and MP-PRO-011: strict UTF-8 with no byte order mark, no
 * duplicate member after unescaping, no unpaired surrogate, and numbers that are non-negative safe
 * integers in plain decimal. Whitespace is allowed. Throws on anything else.
 */
function strictJson(source: string): unknown {
  let at = 0;
  const ws = () => {
    while (/[ \t\n\r]/.test(source[at] ?? '')) at++;
  };
  const fail = (what: string): never => {
    throw new Error(`${what} at ${at}`);
  };
  const string = (): string => {
    const m = /^"(?:[^"\\\u0000-\u001f]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"/.exec(source.slice(at));
    if (!m) return fail('string');
    at += m[0].length;
    const value = JSON.parse(m[0]) as string;
    if (!value.isWellFormed()) fail('unpaired surrogate');
    return value;
  };
  const value = (): unknown => {
    ws();
    const c = source[at];
    if (c === '{') {
      at++;
      const out: Record<string, unknown> = {};
      ws();
      if (source[at] === '}') return at++, out;
      for (;;) {
        ws();
        const key = string();
        if (Object.hasOwn(out, key)) fail('duplicate member');
        ws();
        if (source[at++] !== ':') fail('colon');
        out[key] = value();
        ws();
        const next = source[at++];
        if (next === '}') return out;
        if (next !== ',') fail('comma');
      }
    }
    if (c === '[') {
      at++;
      const out: unknown[] = [];
      ws();
      if (source[at] === ']') return at++, out;
      for (;;) {
        out.push(value());
        ws();
        const next = source[at++];
        if (next === ']') return out;
        if (next !== ',') fail('comma');
      }
    }
    if (c === '"') return string();
    for (const [word, v] of [['true', true], ['false', false], ['null', null]] as const) if (source.startsWith(word, at)) return (at += word.length), v;
    const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(source.slice(at));
    if (!m || /^0[0-9]/.test(source.slice(at))) return fail('value');
    at += m[0].length;
    if (!/^(?:0|[1-9][0-9]*)$/.test(m[0]) || Number(m[0]) > Number.MAX_SAFE_INTEGER) fail('number outside the protocol rule');
    return Number(m[0]);
  };
  const out = value();
  ws();
  if (at !== source.length) fail('trailing text');
  return out;
}

/** The code a head proof gets from its client data, given a valid signature (MP-PRO-041 checks after the parse). */
function clientDataVerdict(bytes: Uint8Array, origin: string): string {
  let parsed: unknown;
  try {
    parsed = strictJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return 'INVALID_JSON';
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return 'INVALID_JSON';
  const data = parsed as Record<string, unknown>;
  if (data['type'] !== 'webauthn.get') return 'INVALID_PROOF';
  if (data['origin'] !== origin) return 'WRONG_ORIGIN';
  return 'valid';
}

// ---- client-data.json ----

type ClientDataVector = { rule: string; expect: string; why: string; clientData: string; link: Link };

/**
 * Section 13: clientDataJSON parses with the protocol number rule (MP-PRO-011) and the strict
 * UTF-8 and duplicate-member rules (MP-PRO-010), so `-0`, fractions, exponents and a byte order
 * mark are refused. It is not canonical JSON: whitespace and member order are the browser's.
 */
export async function writeClientDataVectors(write: (name: string, value: unknown) => Promise<unknown>, press: Press, log9: Log, signed: SignedHead) {
  const vectors: ClientDataVector[] = [];
  const commitment = await headProofCommitment(press.authorityChain[0]!.body, signed.head);
  expect(commitment === signed.authorization.commitmentHash, 'the head proof commits to epoch 0 and the head');
  const origin = 'https://studio.manifest.page';
  const add = async (expected: string, why: string, clientData: (challenge: string) => string | Uint8Array) => {
    // proveClientData checks its own signature with WebCrypto, so the signature holds in every vector.
    const authorization = await proveClientData(press.key, signed.authorization.keyId, 'publication-head', commitment, `client data: ${why}`, clientData);
    const link = await makeLink(press, log9, { ...signed, authorization }, 8);
    const bytes = decodeBase64Url(authorization.clientDataJSON);
    const got = clientDataVerdict(bytes, origin);
    expect(got === expected, `client data ${why}: model gives ${got}, vector says ${expected}`);
    vectors.push({ rule: 'MP-PRO-041, section 13', expect: expected, why, clientData: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), link });
  };
  const head = (c: string) => `{"type":"webauthn.get","challenge":"${c}","origin":"${origin}","crossOrigin":false`;

  await add('valid', 'the compact form a browser writes', (c) => `${head(c)}}`);
  await add('valid', 'an extra member with the integer 7', (c) => `${head(c)},"other":7}`);
  await add('valid', 'the integer 0', (c) => `${head(c)},"other":0}`);
  await add('valid', 'the largest safe integer, 9007199254740991', (c) => `${head(c)},"other":9007199254740991}`);
  await add('valid', 'whitespace between tokens and another member order: client data is not canonical', (c) => `{ "challenge" : "${c}", "type" : "webauthn.get", "origin" : "${origin}", "crossOrigin" : false }`);
  await add('INVALID_JSON', 'a leading byte order mark', (c) => join([0xef, 0xbb, 0xbf], utf8(`${head(c)}}`)));
  for (const [number, why] of [
    ['-0', 'negative zero'],
    ['-1', 'a negative integer'],
    ['1.5', 'a fraction'],
    ['1.0', 'an integral value written with a fraction'],
    ['1e3', 'an exponent'],
    ['1E3', 'an upper-case exponent'],
    ['01', 'a leading zero'],
    ['9007199254740992', 'one past the largest safe integer'],
  ] as const) {
    await add('INVALID_JSON', `${why}: ${number}`, (c) => `${head(c)},"other":${number}}`);
  }
  await add('INVALID_JSON', 'a duplicate member', (c) => `${head(c)},"type":"webauthn.get"}`);
  await add('INVALID_JSON', 'a duplicate member spelled with an escape', (c) => `${head(c)},"typ\\u0065":"webauthn.get"}`);
  await add('INVALID_JSON', 'an unpaired surrogate escape', (c) => `${head(c)},"other":"\\ud800"}`);
  await add('INVALID_JSON', 'bytes that are not UTF-8', (c) => join(utf8(`${head(c)},"other":"`), [0xff], utf8('"}')));
  await add('INVALID_JSON', 'an array, not an object', (c) => `["webauthn.get","${c}"]`);

  await write('client-data.json', {
    description:
      'Head proofs over hand-written clientDataJSON (section 13, MP-PRO-041). Each link is link.json vectors[0] with its publication-head proof re-signed by its publication key over `clientData`; the signature is valid in every vector, so only the parse decides. `clientData` shows the bytes as text; the bytes themselves are `link.authorization.clientDataJSON`. `expect` is the code a version 2 reader returns for the link, or `valid`.',
    vectors,
  });
}
