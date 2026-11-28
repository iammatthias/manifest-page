// Treated images on paper (DESIGN.md MP2-171): each is drawn at print resolution before the print
// page shows anything, with the same arithmetic as the reader's canvas, so the preview and the
// sheet show one drawing. Dots keep the screen's 120 rows across the image (a 1.4 mm pitch over a
// 170 mm column); a bitmap is drawn at a whole number of print pixels per stored pixel. Paper is
// the ground; the mark is the publication's accent as picked when it has 3:1 against white, else the
// same hue darkened until it reads (accentOnPaper), so a dark publication's pictures print in its
// colour and not in black. A publication with no accent prints them black.
import { accentOnPaper, type Accent } from '@manifest/content/reader';
import { lightnessOf, paint, rgbOf, type Drawable } from '@manifest/content/treatments';
import { decodeBase64Url, treatmentOf, type AssetRecord, type Digest } from '@manifest/protocol';

import { PRINT_TREATED_WIDTH as PRINT_WIDTH } from '@manifest/print';
const PAPER: Accent = '#FFFFFF';
const BLACK: Accent = '#000000';

async function grayOf(asset: AssetRecord) {
  const bitmap = await createImageBitmap(new Blob([decodeBase64Url(asset.data) as Uint8Array<ArrayBuffer>], { type: asset.mediaType }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    return lightnessOf(context.getImageData(0, 0, bitmap.width, bitmap.height).data, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** A PNG of `asset` drawn for paper, or null for a photo, which prints as it is. */
export async function printedTreatment(asset: AssetRecord, accent: Accent | null): Promise<Blob | null> {
  const treatment = treatmentOf(asset);
  if (treatment.kind === 'photo') return null;
  const drawable: Drawable = treatment.kind === 'dither' ? { kind: 'dither', tones: treatment.tones } : { kind: treatment.kind };
  const gray = await grayOf(asset);
  const width = drawable.kind === 'dither' ? gray.width * Math.max(1, Math.round(PRINT_WIDTH / gray.width)) : PRINT_WIDTH;
  const height = Math.max(1, Math.round((width * gray.height) / gray.width));
  const mark = accent ? accentOnPaper(accent) : BLACK;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(width, height);
  image.data.set(paint(drawable, gray, width, height, { mark: rgbOf(mark)!, ground: rgbOf(PAPER)! }));
  context.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

/** Blob URLs of every treated image among `assets`, drawn for paper; a failure leaves that image as stored. */
export async function printedTreatments(assets: Iterable<[Digest, AssetRecord]>, accent: Accent | null): Promise<Map<Digest, string>> {
  const urls = new Map<Digest, string>();
  for (const [hash, asset] of assets) {
    try {
      const blob = await printedTreatment(asset, accent);
      if (blob) urls.set(hash, URL.createObjectURL(blob));
    } catch {
      // The stored tone map or bitmap prints instead.
    }
  }
  return urls;
}
