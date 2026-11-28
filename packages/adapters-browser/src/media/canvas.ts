/**
 * Decoding and encoding with the browser's own codecs, in a Worker (OffscreenCanvas) or on the
 * page (a detached canvas). Nothing is fetched: bytes become a Blob, the Blob an ImageBitmap with
 * its EXIF orientation applied, and each encode draws that bitmap afresh at the asked size. A
 * canvas encoder writes only pixels and its own structural chunks, so source metadata (EXIF, XMP,
 * comments, GPS, maker notes) cannot reach the output.
 */
import { search, sizeAt, MAX_EDGE, type Picture } from './search';
import { cleanOutput } from './clean';
import { exifOrientation, readSourceHeader } from './source';
import { refuse, type OptimizeOutcome, type OptimizeRequest, type SourceHeader } from './types';

/**
 * The longest edge a source is decoded at: twice the largest published edge, so the size search
 * still downsamples with care. A 48-megapixel photo decoded whole is about 190 MB of pixels; at this
 * edge it is about 12 MB.
 */
export const DECODE_EDGE = 2 * MAX_EDGE;

/**
 * The width to ask the decoder for, keeping the aspect, or null to decode as stored. Only the width
 * is given, so a browser that turns the picture (EXIF orientation) before resizing still keeps its
 * proportions; it then decodes a little larger, never squashed.
 */
export function decodeWidth(header: SourceHeader): number | null {
  if (header.width === null || header.height === null) return null;
  const longest = Math.max(header.width, header.height);
  return longest > DECODE_EDGE ? Math.max(1, Math.round(header.width * (DECODE_EDGE / longest))) : null;
}

/**
 * Decodes oriented pixels, at a reduced size when the header gives one. WebCodecs' ImageDecoder
 * decodes a large JPEG at that size directly (Chromium measured +22 MB for 48 megapixels, against
 * +193 MB whole); createImageBitmap's resize options, the fallback, still decode the whole picture
 * first in Chromium, then scale it.
 */
export async function decode(bytes: Uint8Array, type: string, header: SourceHeader | null): Promise<ImageBitmap> {
  const width = header ? decodeWidth(header) : null;
  if (width !== null && header?.width && header.height && typeof ImageDecoder === 'function') {
    const height = Math.max(1, Math.round((header.height * width) / header.width));
    try {
      if (await ImageDecoder.isTypeSupported(type)) {
        const decoder = new ImageDecoder({ data: bytes as Uint8Array<ArrayBuffer>, type, desiredWidth: width, desiredHeight: height });
        try {
          const { image } = await decoder.decode();
          try {
            // The frame carries the EXIF turn as its rotation and flip, and the bitmap applies them.
            // A browser whose frames do not say how they are turned falls back, so no photo comes out sideways.
            if (typeof (image as VideoFrame & { rotation?: unknown }).rotation === 'number') return await createImageBitmap(image);
          } finally {
            image.close();
          }
        } finally {
          decoder.close();
        }
      }
    } catch {
      // Fall back to the decoder every browser has.
    }
  }
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
  const bitmap = await createImageBitmap(blob, width === null ? { imageOrientation: 'from-image' } : { imageOrientation: 'from-image', resizeWidth: width, resizeQuality: 'high' });
  return upright(bitmap, bytes, type, header);
}

/**
 * A quarter-turned JPEG (EXIF orientation 5 to 8, how a phone stores a portrait) that the browser
 * decoded without turning: WebKit drops `imageOrientation` when it also resizes. Turned here, so no
 * photo comes out sideways. A bitmap the browser already turned is left as it is.
 */
async function upright(bitmap: ImageBitmap, bytes: Uint8Array, type: string, header: SourceHeader | null): Promise<ImageBitmap> {
  if (type !== 'image/jpeg' || !header?.width || !header.height || header.width === header.height) return bitmap;
  const orientation = exifOrientation(bytes);
  if (orientation < 5 || bitmap.width > bitmap.height !== header.width > header.height) return bitmap;
  const { width: w, height: h } = bitmap;
  const { canvas, context } = surface(h, w);
  const turn: Record<number, [number, number, number, number, number, number]> = { 5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, h, 0], 7: [0, -1, -1, 0, h, w], 8: [0, -1, 1, 0, 0, w] };
  context.setTransform(...turn[orientation]!);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return createImageBitmap(canvas);
}

type Surface = OffscreenCanvas | HTMLCanvasElement;
type Context2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export function surface(width: number, height: number): { canvas: Surface; context: Context2D } {
  const canvas: Surface =
    typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  // sRGB, said outright: a wide-gamut photo must not leave the canvas in Display P3 (iOS).
  const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' }) as Context2D | null;
  if (!context) throw new Error('2d canvas unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  return { canvas, context };
}

export async function blobOf(canvas: Surface, type: string, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode failed'))), type, quality));
}

/** Whether any pixel is not fully opaque, read at the largest allowed size. */
function anyTransparency(bitmap: ImageBitmap): boolean {
  const { width, height } = sizeAt(bitmap.width, bitmap.height, MAX_EDGE);
  const { context } = surface(width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}

function picture(bitmap: ImageBitmap, hasAlpha: boolean): Picture {
  return {
    width: bitmap.width,
    height: bitmap.height,
    hasAlpha,
    async encode(width, height, mediaType, quality) {
      const { canvas, context } = surface(width, height);
      // JPEG has no transparency: the search only asks for it with a transparent picture when WebP cannot be written, and then the ground is white.
      if (mediaType === 'image/jpeg' && hasAlpha) {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(bitmap, 0, 0, width, height);
      const blob = await blobOf(canvas, mediaType, quality);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (blob.type !== mediaType) return { type: blob.type, bytes };
      // The encoder's own extra segments go, and the size is the one its bytes state.
      const clean = cleanOutput(bytes, mediaType);
      return clean.ok ? { type: blob.type, bytes: clean.bytes, width: clean.width, height: clean.height } : { type: blob.type, bytes, failed: `${clean.problem}, ${clean.facts}` };
    },
  };
}

/** Optimizes one source in this context. Every failure is a refusal with its reason, never a throw. */
export async function optimizeHere(request: OptimizeRequest, signal?: AbortSignal): Promise<OptimizeOutcome> {
  const header = readSourceHeader(request.bytes, request.bytes.length);
  if (typeof header === 'string') return refuse(header);
  if (header.type !== request.declaredMediaType) return refuse('malformed');
  let bitmap: ImageBitmap;
  try {
    bitmap = await decode(request.bytes, header.type, header);
  } catch {
    return refuse(header.type === 'image/heic' ? 'undecodable' : 'malformed');
  }
  try {
    const hasAlpha = header.type !== 'image/jpeg' && anyTransparency(bitmap);
    return await search(picture(bitmap, hasAlpha), {
      targetBytes: request.targetBytes,
      preferred: request.preferredMediaType,
      sourceType: header.type,
      ...(signal ? { signal } : {}),
    });
  } finally {
    bitmap.close();
  }
}

/**
 * A source as a lossless PNG at most 1,024 pixels on its longest edge (the largest published edge),
 * oriented: HEIC, which the asset operation cannot take (where this browser decodes it), or a
 * camera-sized file the host would rather not send whole. The PNG then goes through the same
 * optimization as any other image; nothing lossy happens twice. On a page, a browser whose
 * createImageBitmap does not read HEIC but whose image element does (Safari) is used through it.
 */
export async function stillPng(bytes: Uint8Array, type: string): Promise<{ kind: 'png'; bytes: Uint8Array } | ReturnType<typeof refuse>> {
  let source: ImageBitmap | HTMLImageElement;
  let release = () => {};
  try {
    const header = readSourceHeader(bytes, bytes.length);
    const bitmap = await decode(bytes, type, typeof header === 'string' ? null : header);
    source = bitmap;
    release = () => bitmap.close();
  } catch {
    const element = typeof document === 'undefined' ? null : await imageElement(bytes, type);
    if (!element) return refuse('undecodable');
    source = element.image;
    release = element.release;
  }
  try {
    const width = source instanceof ImageBitmap ? source.width : source.naturalWidth;
    const height = source instanceof ImageBitmap ? source.height : source.naturalHeight;
    const size = sizeAt(width, height, MAX_EDGE);
    const { canvas, context } = surface(size.width, size.height);
    context.drawImage(source, 0, 0, size.width, size.height);
    const blob = await blobOf(canvas, 'image/png', 1);
    return { kind: 'png', bytes: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    release();
  }
}

/** The page's image element, which orients by EXIF on its own; null when it cannot decode the bytes. */
async function imageElement(bytes: Uint8Array, type: string): Promise<{ image: HTMLImageElement; release: () => void } | null> {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image.naturalWidth > 0 ? { image, release: () => URL.revokeObjectURL(url) } : (URL.revokeObjectURL(url), null);
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}
