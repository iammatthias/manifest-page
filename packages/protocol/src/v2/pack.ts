/**
 * Pack format 4 (DESIGN.md sections 21, 22.10 and 27.2): one format byte, then raw DEFLATE of the link's frame with
 * preset dictionary 1. This is transport only. Unpacking yields exactly the canonical JSON bytes the
 * link had, and inspectLink verifies those bytes as before; no hash, signature or record changes.
 *
 * Bounds, in the order they are checked: the format byte; the inflated frame at most `maxDecoded`
 * (1 MiB for a URL, 8 MiB for a file), enforced while inflating; the frame's CBOR lengths against the
 * remaining input before any allocation, at most 64 levels of nesting; the rebuilt canonical JSON at
 * most `maxDecoded`.
 */
import { fail, ProtocolError } from '../errors';
import { inflateRaw } from '../inflate';
import { canonicalize, type JsonValue } from '../json';
import { LIMITS } from '../limits';
import { deflateRaw } from './deflate';
import { DICTIONARY_1 } from './dictionary';
import { packFrame, unpackFrame } from './frame';
import { ITEMS2 } from './limits';

type Bytes = Uint8Array<ArrayBuffer>;

/** The first byte of every pack: link format 4 (MP2-190). Any other first byte, 3 included, is UNSUPPORTED_VERSION. */
export const PACK_FORMAT = 4;

/** CBOR nesting allowed in a frame: twice the JSON depth bound, since a shaped object is a tag around an array. */
export const FRAME_DEPTH = 64;

/** A stored, non-final DEFLATE block holding `dictionary`: prefixed to a stream, it presets the window. */
export function dictionaryBlock(dictionary: Uint8Array): Bytes {
  const n = dictionary.length;
  const block = new Uint8Array(5 + n);
  block.set([0x00, n & 0xff, n >>> 8, ~n & 0xff, (~n >>> 8) & 0xff]);
  block.set(dictionary, 5);
  return block;
}

const PRESET = dictionaryBlock(DICTIONARY_1);

/**
 * One raw DEFLATE stream that may refer into dictionary 1, inflated to at most `maxOutput` bytes and
 * consumed exactly. INVALID_GZIP for a malformed stream or trailing bytes, SIZE_LIMIT past the bound.
 */
export function inflateWithDictionary(stream: Uint8Array, maxOutput: number): Bytes {
  const input = new Uint8Array(PRESET.length + stream.length);
  input.set(PRESET);
  input.set(stream, PRESET.length);
  const { output, consumed } = inflateRaw(input, DICTIONARY_1.length + maxOutput);
  if (consumed !== input.length) fail('INVALID_GZIP', 'trailing bytes after the DEFLATE stream');
  return output.subarray(DICTIONARY_1.length);
}

/** Packs canonical JSON link bytes. Throws TypeError or RangeError for bytes that are not protocol JSON. */
export async function packJson(json: JsonValue): Promise<Bytes> {
  const stream = deflateRaw(await packFrame(json), DICTIONARY_1);
  const out = new Uint8Array(1 + stream.length);
  out[0] = PACK_FORMAT;
  out.set(stream, 1);
  return out;
}

/**
 * The canonical JSON bytes of a pack. Codes: INVALID_TRANSPORT (empty), UNSUPPORTED_VERSION (another
 * format), INVALID_GZIP (malformed DEFLATE or trailing bytes), SIZE_LIMIT, INVALID_JSON (malformed,
 * noncanonical or underivable frame), INVALID_UTF8, PROCESSING_LIMIT (cancelled).
 */
export async function unpackJson(pack: Uint8Array, options: { maxDecoded?: number; signal?: AbortSignal | undefined } = {}): Promise<Bytes> {
  const { maxDecoded = LIMITS.bundleDecodedBytes, signal } = options;
  if (pack.length < 1) fail('INVALID_TRANSPORT', 'a pack is a format byte and a DEFLATE stream');
  if (pack[0] !== PACK_FORMAT) throw new ProtocolError('UNSUPPORTED_VERSION', `pack format ${pack[0]} is not one this reader opens`, { resolution: 'update-application' });
  const frame = inflateWithDictionary(pack.subarray(1), maxDecoded);
  const checkpoint = () => {
    if (signal?.aborted) fail('PROCESSING_LIMIT', 'link validation was cancelled');
  };
  checkpoint();
  const value = await unpackFrame(frame, { maxDepth: FRAME_DEPTH, maxItems: ITEMS2.link }, checkpoint);
  const json = new TextEncoder().encode(canonicalize(value)) as Bytes;
  if (json.length > maxDecoded) fail('SIZE_LIMIT', `unpacked link exceeds ${maxDecoded} bytes`);
  return json;
}
