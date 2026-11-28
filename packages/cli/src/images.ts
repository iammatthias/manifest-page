/**
 * Images for agents and the command line (DESIGN.md section 25). The command line has no canvas,
 * so it never re-encodes: the file given is the stored raster (a tone map for dots, a bitmap for a
 * dither, or a photo of at most 16 KB) and its treatment says how it is drawn. An external image is
 * fetched here once, checked for the CORS header a reader's browser needs, hashed, and given the
 * placeholder file as its in-link tone map.
 */
import { readBounded } from '@manifest/adapters-browser/media/bounded';
import { readSourceHeader } from '@manifest/adapters-browser/media/source';
import { DITHER_METHODS, encodeBase64Url, isExternalImageUrl, ORIGINS, parseContentRecord, recordHash, TREATMENT_LIMITS, type AssetRecord2, type DitherMethod, type StillMediaType, type Treatment } from '@manifest/protocol';

/** `dots`, `duotone`, `photo`, or `dither:METHOD:TONES` such as `dither:atkinson:2`. */
export function parseTreatmentFlag(text: string): Treatment | string {
  if (text === 'dots' || text === 'duotone' || text === 'photo') return { kind: text };
  const [kind, method, tones] = text.split(':');
  if (kind === 'dither' && DITHER_METHODS.includes(method as DitherMethod) && (tones === '2' || tones === '4')) return { kind: 'dither', method: method as DitherMethod, tones: Number(tones) as 2 | 4 };
  return `--treatment is dots, duotone, photo or dither:METHOD:2|4 with METHOD one of ${DITHER_METHODS.join(', ')}`;
}

function still(bytes: Uint8Array, what: string): { mediaType: StillMediaType; width: number; height: number } | string {
  const header = readSourceHeader(bytes, bytes.length);
  if (typeof header === 'string' || header.type === 'image/heic' || !header.width || !header.height) return `${what} is not a PNG, JPEG or WebP image`;
  return { mediaType: header.type, width: header.width, height: header.height };
}

/** The asset for a stored raster file and its treatment, checked by the protocol's own parser. */
export async function localAsset(bytes: Uint8Array, treatment: Treatment): Promise<{ hash: string; asset: AssetRecord2 } | string> {
  const size = still(bytes, 'The file');
  if (typeof size === 'string') return size;
  const asset: AssetRecord2 = { v: 2, kind: 'asset', treatment, ...size, byteLength: bytes.length, data: encodeBase64Url(bytes), external: null };
  try {
    parseContentRecord(asset);
  } catch (error) {
    return `The file cannot be stored that way: ${(error as Error).message}`;
  }
  return { hash: await recordHash(asset), asset };
}

/**
 * The asset for an image on another site: fetched once with the reader's origin, following no
 * redirect; refused unless the site answers with an Access-Control-Allow-Origin that lets a
 * reader's browser read it (otherwise no reader could ever check its hash).
 */
export async function externalAsset(url: string, placeholder: Uint8Array, fetcher: typeof fetch = fetch): Promise<{ hash: string; asset: AssetRecord2 } | string> {
  if (!isExternalImageUrl(url)) return 'Use an https address with no user, password or fragment.';
  let response: Response;
  try {
    response = await fetcher(url, { redirect: 'manual', headers: { Origin: ORIGINS.reader } });
  } catch {
    return 'The address could not be fetched.';
  }
  if (response.status >= 300 && response.status < 400) return 'This address redirects. Use the address it leads to.';
  if (response.status !== 200) return `The site answered ${response.status}.`;
  const allowed = response.headers.get('access-control-allow-origin');
  if (allowed !== '*' && allowed !== ORIGINS.reader) return 'This site does not send CORS headers, so a reader\'s browser could not check the image. Download it and add the file.';
  const bytes = await readBounded(response, TREATMENT_LIMITS.externalBytes);
  if (bytes === null) return 'This image is over 20 MB.';
  const size = still(bytes, 'The address');
  if (typeof size === 'string') return size;
  const map = still(placeholder, 'The placeholder');
  if (typeof map === 'string') return map;
  const sha256 = encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  const asset: AssetRecord2 = {
    v: 2,
    kind: 'asset',
    treatment: { kind: 'dots' },
    ...map,
    byteLength: placeholder.length,
    data: encodeBase64Url(placeholder),
    external: { url, sha256, ...size, byteLength: bytes.length },
  };
  try {
    parseContentRecord(asset);
  } catch (error) {
    return `The placeholder cannot be used: ${(error as Error).message}`;
  }
  return { hash: await recordHash(asset), asset };
}
