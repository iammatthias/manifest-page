/**
 * Version 2 transport (MP2-045 as amended by DESIGN.md section 21, MP2-001, MP2-002):
 * `https://manifest.page/read#v=2&p=` and unpadded Base64url of the link's pack (format byte, then
 * DEFLATE of its frame with the preset dictionary), or the same pack bytes as a `.manifest` file.
 * Decoding returns the canonical JSON bytes the link was packed from. Nothing here trims whitespace.
 */
import { payloadBytes, readerUrl } from '../codec';
import { encodeBase64Url } from '../base64url';
import { fail, ProtocolError } from '../errors';
import { canonicalize, parseProtocolJson, type JsonValue } from '../json';
import { LIMITS, ORIGINS } from '../limits';
import { LIMITS2 } from './limits';
import { packJson, unpackJson } from './pack';
import type { Link } from './link';

type Bytes = Uint8Array<ArrayBuffer>;

/** The ways a link arrives. `json` is the uncompressed canonical form used by fixtures and tools. */
export type LinkTransport = { form: 'url'; url: string } | { form: 'file'; bytes: Uint8Array } | { form: 'json'; bytes: Uint8Array };

export type LinkDecodeOptions = { readerOrigin?: string | undefined; signal?: AbortSignal | undefined };

/** MP2-002's message for a version 1 link opened by a version 2 reader. */
export const OLDER_FORMAT_MESSAGE = 'This link uses an older format. Ask the publisher for a new link.';

const VERSION = /^[1-9][0-9]*$/;

/**
 * MP2-070 step 1 for a URL: the character bound, printable ASCII, the reader path, then exactly
 * `v=2` and `p`, once each and in that order. A version 1 link (`p`, optionally `e`, no `v`) and a
 * link naming another version are UNSUPPORTED_VERSION; anything else malformed is INVALID_TRANSPORT.
 * Returns the compressed payload, within the 24,000-byte URL bound.
 */
export function linkPayload(url: string, readerOrigin: string = ORIGINS.reader): Uint8Array {
  if (url.length > LIMITS.shareUrlCharacters) fail('SIZE_LIMIT', 'URL exceeds 32,768 characters');
  if (!/^[\x21-\x7e]*$/.test(url)) fail('INVALID_TRANSPORT', 'URL must be printable ASCII without spaces');
  const prefix = `${readerUrl(readerOrigin)}#`;
  if (!url.startsWith(prefix)) fail('INVALID_TRANSPORT', `expected a ${prefix} link`);
  const params: Array<[string, string]> = [];
  for (const part of url.slice(prefix.length).split('&')) {
    const match = /^([a-z]+)=([A-Za-z0-9_-]+)$/.exec(part);
    if (!match) fail('INVALID_TRANSPORT', 'malformed, empty, or encoded fragment parameter');
    params.push([match[1]!, match[2]!]);
  }
  const names = params.map(([name]) => name);
  if (names[0] === 'v') {
    const version = params[0]![1];
    if (!VERSION.test(version)) fail('INVALID_TRANSPORT', 'v is not a version number');
    if (version !== '2') fail('UNSUPPORTED_VERSION', `this reader opens version 2 links, not version ${version}`);
    if (names.length !== 2 || names[1] !== 'p') fail('INVALID_TRANSPORT', 'a version 2 link has exactly the parameters v and p, in that order');
    return payloadBytes(params[1]![1], 'p');
  }
  const v1 = names.includes('p') && names.every((name) => name === 'p' || name === 'e') && new Set(names).size === names.length;
  if (v1) throw new ProtocolError('UNSUPPORTED_VERSION', OLDER_FORMAT_MESSAGE, { resolution: 'request-new-copy' });
  return fail('INVALID_TRANSPORT', 'expected the parameters v=2 and p');
}

/** MP2-070 steps 1 and 2: transport bounds, then the bounded unpack. Returns canonical-JSON candidate bytes. */
export async function decodeLinkTransport(transport: LinkTransport, options: LinkDecodeOptions = {}): Promise<Bytes> {
  const { readerOrigin = ORIGINS.reader, signal } = options;
  if (transport.form === 'url') return unpack(linkPayload(transport.url, readerOrigin), LIMITS.bundleDecodedBytes, signal);
  if (transport.form === 'file') {
    if (transport.bytes.length > LIMITS.fileCompressedBytes) fail('SIZE_LIMIT', 'file exceeds 2 MiB');
    return unpack(transport.bytes, LIMITS2.fileDecodedBytes, signal);
  }
  if (transport.bytes.length > LIMITS.bundleDecodedBytes) fail('SIZE_LIMIT', 'link exceeds 1 MiB');
  return transport.bytes.slice();
}

/** A gzip member where a pack belongs is the earlier gzip-JSON form (section 21.1): an older format. */
function unpack(bytes: Uint8Array, maxDecoded: number, signal: AbortSignal | undefined) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) throw new ProtocolError('UNSUPPORTED_VERSION', OLDER_FORMAT_MESSAGE, { resolution: 'request-new-copy' });
  return unpackJson(bytes, { maxDecoded, signal });
}

/**
 * MP2-070 step 3's first half on decoded link bytes: within the file bound (the larger of the two;
 * each transport already enforced its own), strict UTF-8, duplicate-rejecting bounded JSON, and the
 * bytes equal to their canonical serialization. Version 1's rule with version 2's file bound.
 */
export function parseCanonicalLinkJson(bytes: Uint8Array): unknown {
  if (bytes.length > LIMITS2.fileDecodedBytes) fail('SIZE_LIMIT', 'link exceeds 8 MiB');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return fail('INVALID_UTF8', 'malformed UTF-8');
  }
  const value = parseProtocolJson(text);
  if (canonicalize(value as JsonValue) !== text) fail('INVALID_JSON', 'received bytes are not canonical protocol JSON');
  return value;
}

export const encodeLinkJson = (link: Link): Bytes => new TextEncoder().encode(canonicalize(link as unknown as JsonValue)) as Bytes;

const tooLarge = (message: string, resolution: 'reduce-input' | 'export-as-file') => new ProtocolError('SIZE_LIMIT', message, { resolution });

/** The `.manifest` file bytes: the pack. SIZE_LIMIT when the canonical link exceeds 8 MiB or its pack 2 MiB. */
export async function encodeLinkFile(link: Link): Promise<Bytes> {
  const json = encodeLinkJson(link);
  if (json.length > LIMITS2.fileDecodedBytes) throw tooLarge('canonical link exceeds 8 MiB', 'reduce-input');
  const compressed = await packJson(JSON.parse(new TextDecoder().decode(json)) as JsonValue);
  if (compressed.length > LIMITS.fileCompressedBytes) throw tooLarge('packed link exceeds 2 MiB', 'reduce-input');
  return compressed;
}

/** The share URL. SIZE_LIMIT beyond 24,000 compressed bytes or 32,768 characters; the file still works. */
export async function encodeLinkUrl(link: Link, readerOrigin: string = ORIGINS.reader): Promise<string> {
  if (encodeLinkJson(link).length > LIMITS.bundleDecodedBytes) throw tooLarge('canonical link exceeds the 1 MiB a link may decode to', 'export-as-file');
  const compressed = await encodeLinkFile(link);
  if (compressed.length > LIMITS.urlCompressedBytes) throw tooLarge('packed link exceeds the 24,000-byte URL payload', 'export-as-file');
  const url = `${readerUrl(readerOrigin)}#v=2&p=${encodeBase64Url(compressed)}`;
  if (url.length > LIMITS.shareUrlCharacters) throw tooLarge('link exceeds 32,768 characters', 'export-as-file');
  return url;
}
