/**
 * Bundle transport (PROTOCOL.md section 6): canonical JSON, one bounded gzip member,
 * `.manifest` file bytes, and the `https://manifest.page/read#p=` URL form.
 */
import { decodeBase64Url, encodeBase64Url } from './base64url';
import { fail, ProtocolError } from './errors';
import { inflateRaw } from './inflate';
import { canonicalize, parseProtocolJson } from './json';
import { LIMITS, ORIGINS } from './limits';
import type { Bundle, Digest } from './records';
import { hash } from './schema';

type Bytes = Uint8Array<ArrayBuffer>;

/** The reader path at `origin`, which must be a bare origin such as `http://manifest.localhost:4321`. */
export function readerUrl(origin: string = ORIGINS.reader): string {
  let parsed: string | undefined;
  try {
    parsed = new URL(origin).origin;
  } catch {
    parsed = undefined;
  }
  if (parsed !== origin) throw new TypeError(`not a bare origin: ${origin}`);
  return `${origin}/read`;
}

export const READER_URL = readerUrl();

/**
 * The share link for already compressed bundle bytes, without checking any limit. Use it to
 * measure; encodeBundleUrl is the checked writer.
 */
export const formatShareUrl = (compressed: Uint8Array, edition: Digest | null = null, readerOrigin: string = ORIGINS.reader) =>
  `${readerUrl(readerOrigin)}#p=${encodeBase64Url(compressed)}${edition === null ? '' : `&e=${edition}`}`;

/** Options for decoding a transport. */
export type DecodeOptions = { readerOrigin?: string | undefined; signal?: AbortSignal | undefined };

/** The three ways a bundle arrives. `json` is the uncompressed canonical form used by fixtures and tools. */
export type Transport =
  | { form: 'url'; url: string }
  | { form: 'file'; bytes: Uint8Array }
  | { form: 'json'; bytes: Uint8Array };

/** Canonical bundle bytes plus the edition the URL selected, still unchecked against the manifest. */
export type DecodedTransport = { json: Bytes; edition: Digest | null };

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

const FLAG = { FHCRC: 0x02, FEXTRA: 0x04, FNAME: 0x08, FCOMMENT: 0x10, RESERVED: 0xe0 };

/** Returns the header length after bounding every optional field to 1,024 bytes and checking FHCRC. */
function gzipHeaderLength(data: Uint8Array): number {
  if (data.length < 10) fail('INVALID_GZIP', 'truncated gzip header');
  if (data[0] !== 0x1f || data[1] !== 0x8b || data[2] !== 0x08 || data[3]! & FLAG.RESERVED) {
    fail('INVALID_GZIP', 'invalid gzip magic, method, or reserved flags');
  }
  const flags = data[3]!;
  let position = 10;
  const take = (size: number) => {
    const end = position + size;
    if (end > LIMITS.gzipHeaderBytes) fail('SIZE_LIMIT', 'gzip header exceeds 1,024 bytes');
    if (end > data.length) fail('INVALID_GZIP', 'truncated optional gzip header field');
    position = end;
  };
  if (flags & FLAG.FEXTRA) {
    take(2);
    take(data[position - 2]! | (data[position - 1]! << 8));
  }
  for (const flag of [FLAG.FNAME, FLAG.FCOMMENT]) {
    if (!(flags & flag)) continue;
    const end = data.subarray(0, Math.min(data.length, LIMITS.gzipHeaderBytes)).indexOf(0, position);
    if (end < 0) {
      if (data.length >= LIMITS.gzipHeaderBytes) fail('SIZE_LIMIT', 'gzip header exceeds 1,024 bytes');
      fail('INVALID_GZIP', 'unterminated gzip header string');
    }
    take(end + 1 - position);
  }
  if (flags & FLAG.FHCRC) {
    take(2);
    const stored = data[position - 2]! | (data[position - 1]! << 8);
    if ((crc32(data.subarray(0, position - 2)) & 0xffff) !== stored) fail('INVALID_GZIP', 'gzip header CRC mismatch');
  }
  return position;
}

const readUint32LE = (bytes: Uint8Array, at: number) =>
  (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;

/**
 * Inflates exactly one gzip member with a cumulative output bound. The deflate stream must end
 * exactly where the 8-byte trailer begins, so trailing data and concatenated members fail on every
 * runtime; the CRC32 and ISIZE trailer are then checked. No buffer is sized from the untrusted footer.
 */
export async function gunzipBounded(
  data: Uint8Array,
  maximumOutput: number = LIMITS.bundleDecodedBytes,
  signal?: AbortSignal,
): Promise<Bytes> {
  if (data.length > LIMITS.fileCompressedBytes) fail('SIZE_LIMIT', 'compressed input exceeds 2 MiB');
  const start = gzipHeaderLength(data);
  if (data.length < start + 8) fail('INVALID_GZIP', 'truncated gzip member');
  if (signal?.aborted) fail('PROCESSING_LIMIT', 'bundle validation was cancelled');
  const body = data.subarray(start, data.length - 8);
  const { output, consumed } = inflateRaw(body, maximumOutput);
  if (consumed !== body.length) fail('INVALID_GZIP', 'trailing data or another member after the deflate stream');
  const trailer = data.length - 8;
  if (readUint32LE(data, trailer) !== crc32(output) || readUint32LE(data, trailer + 4) !== output.length >>> 0) {
    fail('INVALID_GZIP', 'gzip trailer mismatch');
  }
  return output;
}

/** One gzip member with mtime zero, no optional fields, and OS "unknown". */
export async function gzip(data: Uint8Array): Promise<Bytes> {
  const deflated = new Uint8Array(
    await new Response(new Blob([data as Bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer(),
  );
  const output = new Uint8Array(10 + deflated.length + 8);
  output.set([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff]);
  output.set(deflated, 10);
  const view = new DataView(output.buffer, 10 + deflated.length);
  view.setUint32(0, crc32(data), true);
  view.setUint32(4, data.length >>> 0, true);
  return output;
}

export const encodeBundleJson = (bundle: Bundle) => new TextEncoder().encode(canonicalize(bundle)) as Bytes;

/**
 * The `.manifest` file bytes: the gzip-compressed canonical bundle. Fails with SIZE_LIMIT when the
 * canonical bundle exceeds the 1 MiB that every reader accepts.
 */
export async function encodeBundleFile(bundle: Bundle): Promise<Bytes> {
  const json = encodeBundleJson(bundle);
  if (json.length > LIMITS.bundleDecodedBytes) throw tooLarge('canonical bundle exceeds 1 MiB');
  return gzip(json);
}

/**
 * The share URL. `edition` selects a listed edition; omit it for the manifest default.
 * Fails with SIZE_LIMIT beyond the compressed-payload or URL bound; compare the length with
 * LIMITS.shareUrlWarningCharacters to warn.
 */
export async function encodeBundleUrl(bundle: Bundle, edition?: Digest, readerOrigin: string = ORIGINS.reader): Promise<string> {
  const compressed = await encodeBundleFile(bundle);
  if (compressed.length > LIMITS.urlCompressedBytes) {
    throw sizeForUrl('compressed bundle exceeds the 24,000-byte URL payload');
  }
  const url = formatShareUrl(compressed, edition ?? null, readerOrigin);
  if (url.length > LIMITS.shareUrlCharacters) throw sizeForUrl('share URL exceeds 32,768 characters');
  return url;
}

const sizeForUrl = (message: string) => new ProtocolError('SIZE_LIMIT', message, { resolution: 'export-as-file' });

/** A writer's own output exceeds what every reader accepts, so the author must share less. */
export const tooLarge = (message: string) => new ProtocolError('SIZE_LIMIT', message, { resolution: 'reduce-input' });

/**
 * The `name=value` parameters of a fragment link that starts with `prefix`. The URL must be
 * printable ASCII within the character cap; unknown, repeated, empty or encoded parameters fail.
 */
export function fragmentParameters(url: string, prefixes: readonly string[], names: readonly string[]): Map<string, string> {
  if (url.length > LIMITS.shareUrlCharacters) fail('SIZE_LIMIT', 'URL exceeds 32,768 characters');
  if (!/^[\x21-\x7e]*$/.test(url)) fail('INVALID_TRANSPORT', 'URL must be printable ASCII without spaces');
  const prefix = prefixes.find((candidate) => url.startsWith(candidate));
  if (prefix === undefined) fail('INVALID_TRANSPORT', `expected a ${prefixes.join(' or ')} link`);
  const params = new Map<string, string>();
  for (const part of url.slice(prefix.length).split('&')) {
    const match = /^([a-z]+)=([A-Za-z0-9_-]+)$/.exec(part);
    if (!match) fail('INVALID_TRANSPORT', 'malformed, empty, or encoded fragment parameter');
    const [, name, value] = match as unknown as [string, string, string];
    if (!names.includes(name) || params.has(name)) fail('INVALID_TRANSPORT', 'duplicate or unknown fragment parameter');
    params.set(name, value);
  }
  return params;
}

/** A URL payload parameter as compressed bytes, within the 24,000-byte URL bound. */
export function payloadBytes(payload: string, name: string): Uint8Array {
  if (payload.length > Math.ceil((LIMITS.urlCompressedBytes * 4) / 3)) fail('SIZE_LIMIT', 'URL payload exceeds 24,000 bytes');
  let compressed: Uint8Array;
  try {
    compressed = decodeBase64Url(payload);
  } catch {
    return fail('INVALID_TRANSPORT', `${name} is not canonical Base64url`);
  }
  if (compressed.length > LIMITS.urlCompressedBytes) fail('SIZE_LIMIT', 'URL payload exceeds 24,000 bytes');
  return compressed;
}

function parseFragment(url: string, readerOrigin: string): { payload: string; edition: Digest | null } {
  const params = fragmentParameters(url, [`${readerUrl(readerOrigin)}#`], ['p', 'e']);
  const payload = params.get('p');
  if (payload === undefined) fail('INVALID_TRANSPORT', 'missing p parameter');
  const edition = params.get('e');
  if (edition !== undefined) {
    try {
      hash(edition, '');
    } catch {
      fail('INVALID_TRANSPORT', 'e is not a complete edition hash');
    }
  }
  return { payload, edition: edition ?? null };
}

function strictUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return fail('INVALID_UTF8', 'malformed UTF-8');
  }
}

/**
 * MP-PRO-070 steps 1 and 2: parse the transport, enforce its encoded and compressed bounds,
 * and decompress with the cumulative output limit.
 */
export async function decodeTransport(transport: Transport, options: DecodeOptions = {}): Promise<DecodedTransport> {
  const { readerOrigin = ORIGINS.reader, signal } = options;
  if (transport.form === 'url') {
    const { payload, edition } = parseFragment(transport.url, readerOrigin);
    return { json: await gunzipBounded(payloadBytes(payload, 'p'), LIMITS.bundleDecodedBytes, signal), edition };
  }
  if (transport.form === 'file') return { json: await gunzipBounded(transport.bytes, LIMITS.bundleDecodedBytes, signal), edition: null };
  if (transport.bytes.length > LIMITS.bundleDecodedBytes) fail('SIZE_LIMIT', 'bundle exceeds 1 MiB');
  return { json: transport.bytes.slice(), edition: null };
}

/**
 * MP-PRO-070 step 3, first half: strict UTF-8, duplicate-rejecting bounded JSON, and the rule
 * that the received bytes equal the canonical serialization of what they parse to.
 */
export function parseCanonicalJson(bytes: Uint8Array): unknown {
  if (bytes.length > LIMITS.bundleDecodedBytes) fail('SIZE_LIMIT', 'bundle exceeds 1 MiB');
  const text = strictUtf8(bytes);
  const value = parseProtocolJson(text);
  if (canonicalize(value as never) !== text) fail('INVALID_JSON', 'received bytes are not canonical protocol JSON');
  return value;
}
