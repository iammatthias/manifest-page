/**
 * Loading an external image (DESIGN.md MP2-173): the signed address is fetched once, from the page
 * thread, without credentials or a referrer, and following no redirect. The bytes are hashed
 * before anything decodes them; only bytes whose SHA-256 is the signed one are ever drawn, and only
 * when their header names the signed type and size, so a small file cannot unpack into a huge image.
 * Verified bytes are kept for this page's life, so print can use them and a second tap costs
 * nothing.
 *
 * A page of staging or production never requests an address on a private network (image-host.ts in
 * @manifest/content): the check here is the last one before the request, and external-view.ts makes
 * the same check before it offers a button. It reads the address as written. A public name that
 * resolves to a private address is not caught; only the browser or the network can refuse that.
 */
import { readBounded } from '@manifest/adapters-browser/media/bounded';
import { exifOrientation, readSourceHeader } from '@manifest/adapters-browser/media/source';
import { IMAGE_HOSTS_META, mayRequestImage } from '@manifest/content/reader';
import { encodeBase64Url, type ExternalImage } from '@manifest/protocol';

/**
 * `not-as-signed`: the bytes are the signed ones, but their length, or the type or size their header names, is not the record's.
 * `private-address`: this page does not request the address, and nothing was sent.
 */
export type ExternalFailure = 'network' | 'status' | 'redirect' | 'too-large' | 'timeout' | 'not-as-signed' | 'private-address';

export type ExternalResult = { kind: 'verified'; blob: Blob } | { kind: 'changed' } | { kind: 'failed'; reason: ExternalFailure };

/** The longest a load may take before the placeholder stays. */
export const EXTERNAL_TIMEOUT_MS = 20_000;

/** Bytes kept by hash. Each record that names the hash is checked against them before they count as its image. */
const verified = new Map<string, { bytes: Uint8Array; blob: Blob }>();

/** Bytes this page already verified for a signed hash, or null. Print reads this; it never fetches. */
export const verifiedExternal = (sha256: string): Blob | null => verified.get(sha256)?.blob ?? null;

async function digest(bytes: Uint8Array): Promise<string> {
  return encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)));
}

/**
 * Whether the bytes have the signed length and their header names the signed type and size. The size may be the stored one or, for a JPEG
 * whose EXIF turns it on its side, the upright one: both have the signed number of pixels.
 */
function asSigned(bytes: Uint8Array, external: ExternalImage): boolean {
  if (bytes.length !== external.byteLength) return false;
  const header = readSourceHeader(bytes, bytes.length);
  if (typeof header === 'string' || header.type !== external.mediaType) return false;
  const stored = header.width === external.width && header.height === external.height;
  const upright = header.type === 'image/jpeg' && exifOrientation(bytes) >= 5 && header.width === external.height && header.height === external.width;
  return stored || upright;
}

/**
 * Whether the page `doc` may request `url`. The server writes a marker in the head of a local page
 * only (Head.astro); with no page, no marker or any other marker, a private address is refused.
 */
export function mayRequest(url: string, doc: Document | undefined = globalThis.document): boolean {
  return mayRequestImage(url, doc?.head?.querySelector(`meta[name="${IMAGE_HOSTS_META}"]`)?.getAttribute('content'));
}

/** Fetches and checks one external image. Never throws; every outcome is data. */
export async function loadExternal(external: ExternalImage, options: { fetch?: typeof fetch; timeoutMs?: number; document?: Document } = {}): Promise<ExternalResult> {
  if (!mayRequest(external.url, options.document)) return { kind: 'failed', reason: 'private-address' };
  const known = verified.get(external.sha256);
  if (known) return asSigned(known.bytes, external) ? { kind: 'verified', blob: known.blob } : { kind: 'failed', reason: 'not-as-signed' };
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), options.timeoutMs ?? EXTERNAL_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await (options.fetch ?? fetch)(external.url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual', mode: 'cors', cache: 'no-store', signal: timeout.signal });
    } catch {
      return { kind: 'failed', reason: timeout.signal.aborted ? 'timeout' : 'network' };
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) return { kind: 'failed', reason: 'redirect' };
    if (response.status !== 200) return { kind: 'failed', reason: 'status' };
    let bytes: Uint8Array | null;
    try {
      bytes = await readBounded(response, external.byteLength);
    } catch {
      return { kind: 'failed', reason: timeout.signal.aborted ? 'timeout' : 'network' };
    }
    if (bytes === null) return { kind: 'changed' };
    if ((await digest(bytes)) !== external.sha256) return { kind: 'changed' };
    if (!asSigned(bytes, external)) return { kind: 'failed', reason: 'not-as-signed' };
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: external.mediaType });
    verified.set(external.sha256, { bytes, blob });
    return { kind: 'verified', blob };
  } finally {
    clearTimeout(timer);
  }
}
