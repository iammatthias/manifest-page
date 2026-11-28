/**
 * The unsigned DraftShare (DRAFTS.md MP-DRF-003 and MP-DRF-004): canonical JSON in one bounded
 * gzip member, as `https://manifest.page/draft#d=` links and `.manifest-draft` files. It has its
 * own types, routes and decoder. A draft never decodes as a bundle and a bundle never decodes as
 * a draft, and nothing here makes a publisher-verification claim.
 *
 * Every asset passes the structural raster check. Which images the Markdown shows needs a
 * Markdown parser, which this package does not carry, so it is injected as a DraftReferenceCheck,
 * as inspectBundle takes its ContentPolicy. Without one the result says `unchecked-references`.
 */
import { decodeBase64Url, encodeBase64Url } from './base64url';
import { fragmentParameters, gunzipBounded, gzip, parseCanonicalJson, payloadBytes, tooLarge } from './codec';
import { fail, pointer, ProtocolError } from './errors';
import { canonicalize } from './json';
import { LIMITS, ORIGINS } from './limits';
import { recordHash, sha256, type AssetRecord, type Branding, type Digest, type Timestamp } from './records';
import { checkRaster } from './raster';
import { parseDraftShare } from './schema';

type Bytes = Uint8Array<ArrayBuffer>;

export type DraftAsset = { hash: Digest; record: AssetRecord };

export type DraftShare = {
  v: 1;
  kind: 'draft';
  draft: true;
  createdAt: Timestamp;
  title: string;
  markdown: string;
  publication: { title: string; description: string; branding: Branding };
  /** Zero to three optimized assets, each with its record hash. */
  assets: DraftAsset[];
};

/** The two ways a draft arrives. Bundle transports are a separate type with a separate decoder. */
export type DraftTransport = { form: 'url'; url: string } | { form: 'file'; bytes: Uint8Array };

export type DraftOutputFormat = 'url' | 'file';

/** The shape of api.schema.json `draftShare_encode_Data`, with the bytes still raw. */
export type EncodedDraftShare = {
  /** The asset set equals the set of images the Markdown shows, as the reference check reported. */
  status: 'checked';
  digest: Digest;
  /** The draft link, or null for file output. */
  url: string | null;
  /** The gzip member: the `.manifest-draft` file bytes and the link's `d` payload. */
  bytes: Bytes;
  byteLength: number;
  urlCharacters: number | null;
};

/** Encoded without a reference check: the assets were never compared with the Markdown. */
export type UncheckedEncodedDraftShare = Omit<EncodedDraftShare, 'status'> & { status: 'unchecked-references' };

export type DecodedDraftShare = {
  /** The asset set equals the set of images the Markdown shows, as the reference check reported. */
  status: 'checked';
  draft: DraftShare;
  /** Compares copies of a draft. It proves nothing about who wrote it. */
  digest: Digest;
  /** The canonical DraftShare JSON bytes. */
  json: Bytes;
};

/** Decoded without a reference check: never preview or import it as a checked draft. */
export type UncheckedDecodedDraftShare = Omit<DecodedDraftShare, 'status'> & { status: 'unchecked-references' };

/**
 * The images a draft's Markdown shows (MP-DRF-003): the hash of every `asset:<hash>` image, and
 * how many images point anywhere else. `ok: false` when the Markdown could not be read within
 * its processing bounds. @manifest/content's `draftReferences` is the implementation.
 */
export type DraftReferences = { ok: true; assets: readonly string[]; unresolved: number } | { ok: false; message: string };

export type DraftReferenceCheck = (markdown: string) => DraftReferences | Promise<DraftReferences>;

export type DraftEncodeOptions = {
  outputFormat: DraftOutputFormat;
  readerOrigin?: string | undefined;
  /** Without it the result is `unchecked-references`. */
  references?: DraftReferenceCheck | undefined;
};

export type DraftDecodeOptions = {
  /** Without it the result is `unchecked-references`. */
  references?: DraftReferenceCheck | undefined;
  /** The reader origin of the /draft surface. Defaults to production. */
  readerOrigin?: string | undefined;
  /** The Studio origin of the /import surface. Defaults to production. */
  studioOrigin?: string | undefined;
  signal?: AbortSignal | undefined;
};

function bareOrigin(origin: string): string {
  let parsed: string | undefined;
  try {
    parsed = new URL(origin).origin;
  } catch {
    parsed = undefined;
  }
  if (parsed !== origin) throw new TypeError(`not a bare origin: ${origin}`);
  return origin;
}

/** The draft preview surface at a reader origin. */
export const draftUrl = (readerOrigin: string = ORIGINS.reader) => `${bareOrigin(readerOrigin)}/draft`;

/** The Studio import surface that also accepts `#d=` (MP-DRF-006). */
export const draftImportUrl = (studioOrigin: string = ORIGINS.studio) => `${bareOrigin(studioOrigin)}/import`;

const DIGEST_PREFIX = new TextEncoder().encode('manifest:draft:1\u0000');

/** The draft digest of canonical DraftShare JSON bytes. */
async function digestOf(json: Uint8Array): Promise<Digest> {
  const input = new Uint8Array(DIGEST_PREFIX.length + json.length);
  input.set(DIGEST_PREFIX);
  input.set(json, DIGEST_PREFIX.length);
  return encodeBase64Url(await sha256(input));
}

/** Base64url SHA-256 of `manifest:draft:1`, NUL, and the canonical DraftShare. */
export async function draftDigest(draft: DraftShare): Promise<Digest> {
  return digestOf(new TextEncoder().encode(canonicalize(draft as never)));
}

/**
 * Each asset's hash is its record hash, its byteLength its data length, its bytes a still raster
 * of the declared type and dimensions, and no asset repeats.
 */
async function checkAssets(draft: DraftShare) {
  const seen = new Set<Digest>();
  for (const [i, { hash, record }] of draft.assets.entries()) {
    const at = pointer('/assets', i);
    if (seen.has(hash)) fail('SCHEMA_INVALID', 'draft assets must be unique', pointer(at, 'hash'));
    seen.add(hash);
    const bytes = decodeBase64Url(record.data);
    if (bytes.length !== record.byteLength) fail('INVALID_ASSET', 'asset byteLength mismatch', pointer(at, 'record'));
    if ((await recordHash(record)) !== hash) fail('INVALID_HASH', 'draft asset hash mismatch', pointer(at, 'hash'));
    const raster = checkRaster(record, bytes);
    if (!raster.ok) fail('INVALID_ASSET', `asset failed the raster check: ${raster.problem}`, pointer(at, 'record'));
  }
}

/** MP-DRF-003: every image resolves to an included asset, and every included asset is shown. */
async function checkReferences(draft: DraftShare, check: DraftReferenceCheck) {
  const references = await check(draft.markdown);
  if (!references.ok) throw new ProtocolError('PROCESSING_LIMIT', references.message, { fieldPath: '/markdown', resolution: 'reduce-input' });
  if (references.unresolved > 0) fail('INVALID_ASSET', 'an image in the draft is not one of its assets', '/markdown');
  const carried = new Set(draft.assets.map((asset) => asset.hash));
  if (references.assets.some((hash) => !carried.has(hash))) fail('INVALID_ASSET', 'an image in the draft is not one of its assets', '/markdown');
  const shown = new Set(references.assets);
  for (const [i, { hash }] of draft.assets.entries()) {
    if (!shown.has(hash)) fail('INVALID_ASSET', 'a draft asset is not shown by the Markdown', pointer('/assets', i, 'hash'));
  }
}

const sizeForUrl = (message: string) => new ProtocolError('SIZE_LIMIT', message, { resolution: 'export-as-file' });

/**
 * draftShare.encode: validates `share` as an untrusted DraftShare, then writes the gzip bytes and,
 * for URL output, the draft link. A draft over a link bound fails with SIZE_LIMIT and the
 * export-as-file resolution; one over the 1 MiB decoded bound fails with reduce-input. The input
 * is read once, before the first await, and the digest is computed over the bytes returned, so
 * changing `share` while encoding runs cannot change either.
 */
export function encodeDraftShare(share: DraftShare, options: DraftEncodeOptions & { references: DraftReferenceCheck }): Promise<EncodedDraftShare>;
export function encodeDraftShare(share: DraftShare, options: DraftEncodeOptions): Promise<EncodedDraftShare | UncheckedEncodedDraftShare>;
export async function encodeDraftShare(share: DraftShare, options: DraftEncodeOptions): Promise<EncodedDraftShare | UncheckedEncodedDraftShare> {
  const json = new TextEncoder().encode(canonicalize(parseDraftShare(share) as never));
  if (json.length > LIMITS.bundleDecodedBytes) throw tooLarge('canonical draft exceeds 1 MiB');
  const draft = parseCanonicalJson(json) as DraftShare;
  await checkAssets(draft);
  if (options.references) await checkReferences(draft, options.references);
  const status = options.references ? 'checked' : 'unchecked-references';
  const bytes = await gzip(json);
  if (bytes.length > LIMITS.fileCompressedBytes) throw tooLarge('compressed draft exceeds 2 MiB');
  const digest = await digestOf(json);
  if (options.outputFormat === 'file') return { status, digest, url: null, bytes, byteLength: bytes.length, urlCharacters: null };
  if (bytes.length > LIMITS.urlCompressedBytes) throw sizeForUrl('compressed draft exceeds the 24,000-byte URL payload');
  const url = formatDraftUrl(bytes, options.readerOrigin);
  if (url.length > LIMITS.shareUrlCharacters) throw sizeForUrl('draft link exceeds 32,768 characters');
  return { status, digest, url, bytes, byteLength: bytes.length, urlCharacters: url.length };
}

/** The draft link for already compressed bytes, without checking any limit. */
export const formatDraftUrl = (compressed: Uint8Array, readerOrigin?: string) => `${draftUrl(readerOrigin)}#d=${encodeBase64Url(compressed)}`;

/**
 * draftShare decoding: the link (on /draft or Studio's /import) or file bytes, bounded gzip,
 * canonical JSON, the DraftShare schema, the asset hashes and rasters, and with a reference check
 * the match between images and assets. Bundle links and bundle files fail.
 */
export function decodeDraftShare(transport: DraftTransport, options: DraftDecodeOptions & { references: DraftReferenceCheck }): Promise<DecodedDraftShare>;
export function decodeDraftShare(transport: DraftTransport, options?: DraftDecodeOptions): Promise<DecodedDraftShare | UncheckedDecodedDraftShare>;
export async function decodeDraftShare(transport: DraftTransport, options: DraftDecodeOptions = {}): Promise<DecodedDraftShare | UncheckedDecodedDraftShare> {
  let compressed: Uint8Array;
  if (transport.form === 'url') {
    const prefixes = [`${draftUrl(options.readerOrigin)}#`, `${draftImportUrl(options.studioOrigin)}#`];
    const payload = fragmentParameters(transport.url, prefixes, ['d']).get('d');
    if (payload === undefined) fail('INVALID_TRANSPORT', 'missing d parameter');
    compressed = payloadBytes(payload, 'd');
  } else {
    compressed = transport.bytes;
  }
  const json = await gunzipBounded(compressed, LIMITS.bundleDecodedBytes, options.signal);
  const draft = parseDraftShare(parseCanonicalJson(json));
  await checkAssets(draft);
  if (options.references) await checkReferences(draft, options.references);
  return { status: options.references ? 'checked' : 'unchecked-references', draft, digest: await digestOf(json), json };
}
