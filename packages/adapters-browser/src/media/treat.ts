/**
 * Every treatment of one picture (DESIGN.md section 25), encoded with this browser's codecs so
 * Studio can show the writer what each costs for this image. The table is the one place a choice is
 * defined: its label, its treatment, and the steps of its size parameter. Photo is not here: it is
 * asset.optimize's size search.
 */
import { DITHERS, levelled, lightnessOf, resizeGray, suggestTreatment, type Gray } from '@manifest/content/treatments';
import { LIMITS, TREATMENT_LIMITS, type DitherMethod, type Treatment } from '@manifest/protocol';
import { decode, blobOf, surface } from './canvas';
import { cleanOutput } from './clean';
import { grayPng } from './png';
import { readSourceHeader } from './source';
import { refuse, type ImageProblem, type StillType } from './types';

/** One way to draw the picture, with the steps of its size parameter. */
export type ChoiceId = 'dots' | 'line' | 'pixels' | 'screen' | 'bayer-4' | 'bayer-8' | 'diffused' | 'atkinson' | 'noise' | 'duotone' | 'photo';

/** A step of a choice's size parameter: the stored width, the gray levels, and for a stored screen its cell. */
export type Step = { width: number; tones?: 2 | 4; method?: DitherMethod };

type ChoiceSpec = { label: string; steps: readonly Step[]; treatment: (step: Step) => Treatment; /** Lossy quality for a tone map; a bitmap is always lossless. */ quality: number };

const dither = (method: DitherMethod) => (step: Step): Treatment => ({ kind: 'dither', method: step.method ?? method, tones: step.tones ?? 2 });
const widthsAndTones = (widths: readonly number[], tones: readonly (2 | 4)[] = [2, 4]) => widths.flatMap((width) => tones.map((t) => ({ width, tones: t })));
const BITMAP_WIDTHS = [360, 480, 720] as const;

/** The choices, in no particular order: Studio sorts them by cost for each picture. Labels are one or two words. */
export const CHOICES: Readonly<Record<Exclude<ChoiceId, 'photo'>, ChoiceSpec>> = {
  dots: { label: 'Dots', steps: [{ width: 96 }, { width: 128 }, { width: 192 }], treatment: () => ({ kind: 'dots' }), quality: 0.6 },
  line: { label: 'Line', steps: widthsAndTones(BITMAP_WIDTHS), treatment: dither('threshold'), quality: 1 },
  pixels: { label: 'Pixels', steps: widthsAndTones([240, 360]), treatment: dither('atkinson'), quality: 1 },
  screen: {
    label: 'Screen',
    steps: (['screen-3', 'screen-4', 'screen-6'] as const).flatMap((method) => ([2, 4] as const).map((tones) => ({ width: 720, tones, method }))),
    treatment: dither('screen-4'),
    quality: 1,
  },
  'bayer-4': { label: 'Bayer 4', steps: widthsAndTones(BITMAP_WIDTHS), treatment: dither('bayer-4'), quality: 1 },
  'bayer-8': { label: 'Bayer 8', steps: widthsAndTones(BITMAP_WIDTHS), treatment: dither('bayer-8'), quality: 1 },
  diffused: { label: 'Diffused', steps: widthsAndTones(BITMAP_WIDTHS), treatment: dither('floyd-steinberg'), quality: 1 },
  atkinson: { label: 'Atkinson', steps: widthsAndTones(BITMAP_WIDTHS), treatment: dither('atkinson'), quality: 1 },
  noise: { label: 'Noise', steps: widthsAndTones(BITMAP_WIDTHS), treatment: dither('blue-noise'), quality: 1 },
  duotone: { label: 'Duotone', steps: BITMAP_WIDTHS.map((width) => ({ width })), treatment: () => ({ kind: 'duotone' }), quality: 0.3 },
};

/** One encoded step of one choice. */
export type Variant = { choice: Exclude<ChoiceId, 'photo'>; step: Step; treatment: Treatment; mediaType: StillType; width: number; height: number; bytes: Uint8Array };

export type TreatOutcome =
  | { kind: 'treated'; suggested: 'dots' | 'line'; sourceWidth: number; sourceHeight: number; variants: Variant[] }
  | { kind: 'refused'; problem: ImageProblem; message: string; attempts: [] };

/** The tone map an external image's placeholder is: 64 pixels wide (DESIGN.md MP2-172). */
export const PLACEHOLDER_WIDTH = 64;

const heightFor = (width: number, source: Gray) => Math.max(1, Math.round((source.height * width) / source.width));

/** The step's width, no wider than the picture, and narrower when the height would pass `edge`. */
const fitWidth = (width: number, source: Gray, edge: number) => Math.max(1, Math.min(width, source.width, Math.floor((edge * source.width) / source.height)));

/** Gray pixels on a canvas, as the canvas encoders take them. */
function canvasOf(gray: Gray) {
  const { canvas, context } = surface(gray.width, gray.height);
  const image = context.createImageData(gray.width, gray.height);
  for (let i = 0; i < gray.data.length; i++) {
    const v = gray.data[i]!;
    image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

type Encoded = { mediaType: StillType; bytes: Uint8Array };
const bytesOf = async (blob: Blob): Promise<Encoded> => ({ mediaType: blob.type as StillType, bytes: new Uint8Array(await blob.arrayBuffer()) });

/**
 * A tone map (dots, duotone): lossy WebP, or where this browser cannot write WebP (Safari), a gray
 * JPEG a step lower in quality.
 */
async function encodeTone(gray: Gray, quality: number): Promise<Encoded> {
  const canvas = canvasOf(gray);
  const webp = await blobOf(canvas, 'image/webp', quality);
  // Safari's JPEG of a gray map at the WebP quality measured 1.8 times the WebP bytes (people, 128 px); a step lower closes most of that, and the screen hides the difference.
  return bytesOf(webp.type === 'image/webp' ? webp : await blobOf(canvas, 'image/jpeg', Math.max(0.2, quality - 0.2)));
}

/**
 * A dithered bitmap: the smaller of a 1 or 2 bit gray PNG written here and, where this browser
 * writes it, lossless WebP (quality 1 in Chromium), which the study found up to 31% smaller.
 */
async function encodeBitmap(gray: Gray, tones: 2 | 4): Promise<Encoded> {
  const png: Encoded = { mediaType: 'image/png', bytes: await grayPng(gray, tones === 2 ? 1 : 2) };
  const webp = await blobOf(canvasOf(gray), 'image/webp', 1);
  if (webp.type !== 'image/webp' || webp.size >= png.bytes.length) return png;
  return bytesOf(webp);
}

/** The source's lightness, levelled, at most `edge` pixels wide. */
async function sourceGray(bytes: Uint8Array, declared: string, edge: number): Promise<Gray | ImageProblem> {
  const header = readSourceHeader(bytes, bytes.length);
  if (typeof header === 'string') return header as ImageProblem;
  if (header.type !== declared) return 'malformed';
  let bitmap: ImageBitmap;
  try {
    bitmap = await decode(bytes, header.type, header);
  } catch {
    return header.type === 'image/heic' ? 'undecodable' : 'malformed';
  }
  try {
    const scale = Math.min(1, edge / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const { context } = surface(width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    return levelled(lightnessOf(context.getImageData(0, 0, width, height).data, width, height));
  } finally {
    bitmap.close();
  }
}

/** Every step of every choice for one picture, smallest map first. A step wider than the picture is left out. */
export async function treatHere(bytes: Uint8Array, declared: string): Promise<TreatOutcome> {
  // Decoded at twice the widest step, so the area resize below has detail to average.
  const source = await sourceGray(bytes, declared, 1440);
  if (typeof source === 'string') return refuse(source) as TreatOutcome;
  const variants: Variant[] = [];
  const sizes = new Map<number, Gray>();
  const at = (width: number) => sizes.get(width) ?? sizes.set(width, resizeGray(source, width, heightFor(width, source))).get(width)!;
  for (const [choice, spec] of Object.entries(CHOICES) as [Exclude<ChoiceId, 'photo'>, ChoiceSpec][]) {
    for (const step of spec.steps) {
      const width = fitWidth(step.width, source, spec.treatment(step).kind === 'dots' ? TREATMENT_LIMITS.dotsMaxEdge : LIMITS.assetMaxEdge);
      const treatment = spec.treatment(step);
      // A picture narrower than a step makes the same bitmap as the step before it.
      if (variants.some((v) => v.choice === choice && v.width === width && v.step.tones === step.tones && v.step.method === step.method)) continue;
      const gray = at(width);
      const { mediaType, bytes: encoded } = treatment.kind === 'dither' ? await encodeBitmap(DITHERS[treatment.method](gray, treatment.tones), treatment.tones) : await encodeTone(gray, spec.quality);
      // The encoder's extra segments go; output the raster check still refuses is not offered.
      const clean = cleanOutput(encoded, mediaType);
      if (!clean.ok) continue;
      variants.push({ choice, step: { ...step, width }, treatment, mediaType, width: clean.width, height: clean.height, bytes: clean.bytes });
    }
  }
  return { kind: 'treated', suggested: suggestTreatment(at(Math.min(128, source.width))), sourceWidth: source.width, sourceHeight: source.height, variants };
}

/** An external image's placeholder: a 64 pixel tone map, drawn as dots until the image loads. */
export type PlaceholderOutcome = { kind: 'placeholder'; mediaType: StillType; width: number; height: number; bytes: Uint8Array } | ReturnType<typeof refuse>;

export async function placeholderHere(bytes: Uint8Array, declared: string): Promise<PlaceholderOutcome> {
  const source = await sourceGray(bytes, declared, 4 * PLACEHOLDER_WIDTH);
  if (typeof source === 'string') return refuse(source);
  const width = fitWidth(PLACEHOLDER_WIDTH, source, TREATMENT_LIMITS.placeholderMaxEdge);
  const map = resizeGray(source, width, heightFor(width, source));
  const encoded = await encodeTone(map, CHOICES.dots.quality);
  const clean = cleanOutput(encoded.bytes, encoded.mediaType);
  if (!clean.ok) return refuse('bad-output');
  return { kind: 'placeholder', mediaType: encoded.mediaType, bytes: clean.bytes, width: clean.width, height: clean.height };
}
