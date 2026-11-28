// The image tool's choices (DESIGN.md section 25): every treatment of one picture as an AssetRecord
// the writer can switch to, its measured cost in the entry, and the limits the whole entry meets.
// Plain data; the editor draws the strip and the host decides nothing else.
import { readBounded } from '@manifest/adapters-browser/media/bounded';
import { readSourceHeader, type BrowserMedia, type ChoiceId, type SourceHeader, type Step, type Variant } from '@manifest/adapters-browser/media';
import type { ImageChoice, ImageChoices } from '@manifest/editor';
import { encodeBase64Url, isExternalImageUrl, LIMITS, recordHash, TREATMENT_LIMITS, type AssetRecord, type AssetRecord2 } from '@manifest/protocol';
import { mayRequest } from '@manifest/reader/external';
import { WARNING_CHARACTERS } from './size';

/** Labels of one or two words (design direction rule 9). */
export const CHOICE_LABELS: Readonly<Record<ChoiceId, string>> = {
  dots: 'Dots',
  line: 'Line',
  pixels: 'Pixels',
  screen: 'Screen',
  'bayer-4': 'Grid, fine',
  'bayer-8': 'Grid, coarse',
  diffused: 'Diffused',
  atkinson: 'Soft',
  noise: 'Noise',
  duotone: 'Duotone',
  photo: 'Photo',
};

/** The step a choice starts at when the writer picks it: the study's recommended map or bitmap. */
const PREFERRED: Partial<Record<ChoiceId, (step: Step) => boolean>> = {
  dots: (s) => s.width === 128,
  pixels: (s) => s.width === 360 && s.tones === 2,
  screen: (s) => s.method === 'screen-4' && s.tones === 2,
};
const preferred = (choice: ChoiceId, step: Step) => (PREFERRED[choice] ?? ((s: Step) => s.tones !== 4 && s.width === 720))(step);

/** One way to show the picture, ready to insert. */
export type Candidate = { hash: string; asset: AssetRecord2; choice: ChoiceId; step: Step | null; cost: number };

/** All the ways one picture can be shown. Any candidate's hash finds the set. */
export type CandidateSet = { candidates: Candidate[]; suggested: 'dots' | 'line' };

/** The bytes an image adds to an entry: its stored bytes plus the record around them, which the pack carries as raw bytes. images.ts keeps the same rule. */
const entryCost = (asset: AssetRecord) => asset.byteLength + 48;

const SPACING: Readonly<Record<string, string>> = { 'screen-3': 'Fine', 'screen-4': 'Medium', 'screen-6': 'Coarse' };

/** A step's short label: the stored width (or a stored screen's dot spacing), and the tones when four. */
export function stepLabel(step: Step | null): string {
  if (!step) return '';
  return [step.method ? SPACING[step.method] : `${step.width} px`, step.tones === 4 ? '4 tones' : null].filter(Boolean).join(' · ');
}

export async function candidateOf(variant: Variant): Promise<Candidate> {
  const asset: AssetRecord2 = {
    v: 2,
    kind: 'asset',
    treatment: variant.treatment,
    mediaType: variant.mediaType,
    width: variant.width,
    height: variant.height,
    byteLength: variant.bytes.length,
    data: encodeBase64Url(variant.bytes),
    external: null,
  };
  return { hash: await recordHash(asset), asset, choice: variant.choice, step: variant.step, cost: entryCost(asset) };
}

/** The photo the size search made, as a version 2 asset. */
export async function photoCandidate(photo: AssetRecord): Promise<Candidate> {
  const asset: AssetRecord2 = { v: 2, kind: 'asset', treatment: { kind: 'photo' }, mediaType: photo.mediaType, width: photo.width, height: photo.height, byteLength: photo.byteLength, data: photo.data, external: null };
  return { hash: await recordHash(asset), asset, choice: 'photo', step: null, cost: entryCost(asset) };
}

/** The candidate Studio picks by itself: the suggested treatment at its preferred step when it fits, else the smallest that does. */
export function pick(set: CandidateSet, room: number): Candidate {
  const fits = set.candidates.filter((c) => c.asset.byteLength <= LIMITS.assetBytes && c.cost <= room);
  const choice = set.suggested;
  return (
    fits.find((c) => c.choice === choice && c.step && preferred(c.choice, c.step)) ??
    fits.filter((c) => c.choice === choice && c.step?.tones !== 4).sort((a, b) => b.cost - a.cost)[0] ??
    [...set.candidates].sort((a, b) => a.cost - b.cost)[0]!
  );
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
const thousands = (n: number) => n.toLocaleString('en-US');

/** What the entry is measured against. */
export type Bounds = {
  /** The entry's estimated link length without this image, in characters. */
  linkWithout: number;
  /** The bytes the writer's passkey holds at its learned capacity, or null when none is known. */
  passkeyBytes: number | null;
  /** The entry's estimated bytes without this image, as the passkey's value carries it. */
  entryWithout: number;
};

const CHARACTERS_PER_BYTE = 4 / 3;

/** The limit an entry of `bytes` with this image crosses, as one or two words, or null. */
function crossed(cost: number, bounds: Bounds): { over: string | null; disabled: boolean } {
  if (cost - 48 > LIMITS.assetBytes) return { over: `Over ${kb(LIMITS.assetBytes)}`, disabled: true };
  const characters = bounds.linkWithout + Math.ceil(cost * CHARACTERS_PER_BYTE);
  if (characters > LIMITS.shareUrlCharacters || Math.ceil(characters / CHARACTERS_PER_BYTE) > LIMITS.urlCompressedBytes) return { over: 'File only', disabled: false };
  if (characters > WARNING_CHARACTERS) return { over: 'Long link', disabled: false };
  return { over: null, disabled: false };
}

/** The choices for the image `hash` shows now, smallest first, with the entry's numbers against its limits. */
export function choicesFor(set: CandidateSet, hash: string, bounds: Bounds): ImageChoices {
  const current = set.candidates.find((c) => c.hash === hash)!;
  const byChoice = new Map<ChoiceId, Candidate[]>();
  // Two treatments can make the same bytes (Soft at 360 px is Pixels). One asset has one hash and
  // cannot say which tile chose it, so the tile met first keeps it and the other offers only its own.
  const owner = new Map<string, ChoiceId>();
  for (const c of set.candidates) {
    if ((owner.get(c.hash) ?? c.choice) !== c.choice) continue;
    owner.set(c.hash, c.choice);
    byChoice.set(c.choice, [...(byChoice.get(c.choice) ?? []), c]);
  }
  const choices: ImageChoice[] = [...byChoice].map(([choice, all]) => {
    const steps = [...all].sort((a, b) => a.cost - b.cost);
    const usable = steps.filter((c) => !crossed(c.cost, bounds).disabled);
    const shown = choice === current.choice ? current : (usable.find((c) => c.step && preferred(choice, c.step)) ?? usable.at(-1) ?? steps[0]!);
    return {
      id: choice,
      label: CHOICE_LABELS[choice],
      src: `asset:${shown.hash}`,
      bytes: shown.cost,
      size: kb(shown.cost),
      selected: choice === current.choice,
      ...crossed(shown.cost, bounds),
      steps:
        steps.length < 2
          ? []
          : steps.map((c) => ({ label: stepLabel(c.step), src: `asset:${c.hash}`, bytes: c.cost, size: kb(c.cost), selected: c.hash === current.hash, ...crossed(c.cost, bounds) })),
    };
  });
  choices.sort((a, b) => a.bytes - b.bytes);
  const entry = bounds.entryWithout + current.cost;
  const characters = bounds.linkWithout + Math.ceil(current.cost * CHARACTERS_PER_BYTE);
  const lines = [
    { label: 'Issue', value: kb(entry), over: false },
    { label: 'Link', value: `${thousands(characters)} of ${thousands(WARNING_CHARACTERS)}`, over: characters > WARNING_CHARACTERS },
    { label: 'File', value: `${kb(entry)} of ${kb(LIMITS.fileCompressedBytes)}`, over: entry > LIMITS.fileCompressedBytes },
    ...(bounds.passkeyBytes ? [{ label: 'Passkey', value: `${thousands(Math.floor(bounds.passkeyBytes / entry))} issues`, over: entry > bounds.passkeyBytes }] : []),
  ];
  return { choices, boundaries: lines };
}

let webpWritable: boolean | null = null;
/** Whether this page's canvas writes WebP (Safari writes PNG instead), for the diagnostic. */
function canWriteWebp(): boolean {
  if (webpWritable === null) {
    try {
      webpWritable = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).toDataURL('image/webp').startsWith('data:image/webp');
    } catch {
      webpWritable = false;
    }
  }
  return webpWritable;
}

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

/**
 * The numbers behind a refusal, for the console, never the screen: the stage that refused, the source's
 * type, size and bytes, and the codec the browser actually wrote. Example: "(decode · image/heic ·
 * 4032 × 3024 · 3.1 MB)".
 */
export function diagnostic(stage: 'read' | 'decode' | 'optimize', file: { type: string; size: number }, header: SourceHeader | null, detail = ''): string {
  const size = header?.width && header.height ? `${header.width} × ${header.height}` : null;
  return `(${[stage, header?.type ?? (file.type || 'unknown type'), size, megabytes(file.size), `WebP ${canWriteWebp() ? 'yes' : 'no'}`, detail].filter(Boolean).join(' · ')})`;
}

/** Why an external image could not be added, in one line each (design direction rule 9). */
export const EXTERNAL_REFUSALS = {
  address: 'Use an https address.',
  /** Staging and production: a reader's page would not request it either (image-host.ts in @manifest/content). */
  private: 'This address is private. Use a public address.',
  blocked: 'This site does not allow it. Download the image and add the file.',
  redirect: 'This address redirects. Use the address it leads to.',
  status: (status: number) => `The site answered ${status}.`,
  large: 'This image is over 20 MB.',
  type: 'This address is not a JPEG, PNG or WebP image.',
  timeout: 'The site did not answer in time.',
} as const;

/** How long Studio waits for an external image. */
const EXTERNAL_TIMEOUT_MS = 30_000;

/** Fetches `url` once and makes its signed record: the address, the SHA-256 of its bytes, its size, and a 64 px placeholder. */
export async function externalAsset(url: string, media: BrowserMedia): Promise<{ hash: string; asset: AssetRecord2 } | { refused: string }> {
  if (!isExternalImageUrl(url)) return { refused: EXTERNAL_REFUSALS.address };
  if (!mayRequest(url)) return { refused: EXTERNAL_REFUSALS.private };
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), EXTERNAL_TIMEOUT_MS);
  let bytes: Uint8Array;
  try {
    let response: Response;
    try {
      response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual', mode: 'cors', cache: 'no-store', signal: timeout.signal });
    } catch {
      // A site without CORS headers and a network failure look the same from here: the browser says only "failed".
      return { refused: timeout.signal.aborted ? EXTERNAL_REFUSALS.timeout : EXTERNAL_REFUSALS.blocked };
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) return { refused: EXTERNAL_REFUSALS.redirect };
    if (response.status !== 200) return { refused: EXTERNAL_REFUSALS.status(response.status) };
    if (Number(response.headers.get('content-length') ?? 0) > TREATMENT_LIMITS.externalBytes) return { refused: EXTERNAL_REFUSALS.large };
    const read = await readBounded(response, TREATMENT_LIMITS.externalBytes);
    if (read === null) return { refused: EXTERNAL_REFUSALS.large };
    bytes = read;
  } catch {
    return { refused: timeout.signal.aborted ? EXTERNAL_REFUSALS.timeout : EXTERNAL_REFUSALS.blocked };
  } finally {
    clearTimeout(timer);
  }
  const header = readSourceHeader(bytes, bytes.length);
  if (typeof header === 'string' || header.type === 'image/heic' || !header.width || !header.height) return { refused: EXTERNAL_REFUSALS.type };
  const placeholder = await media.placeholder(bytes, header.type);
  if (placeholder.kind === 'refused') return { refused: EXTERNAL_REFUSALS.type };
  // The placeholder is decoded upright; a JPEG turned by EXIF stores its size the other way round.
  const turned = placeholder.width > placeholder.height !== header.width > header.height;
  const sha256 = encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)));
  const asset: AssetRecord2 = {
    v: 2,
    kind: 'asset',
    treatment: { kind: 'dots' },
    mediaType: placeholder.mediaType,
    width: placeholder.width,
    height: placeholder.height,
    byteLength: placeholder.bytes.length,
    data: encodeBase64Url(placeholder.bytes),
    external: { url, sha256, mediaType: header.type, width: turned ? header.height : header.width, height: turned ? header.width : header.height, byteLength: bytes.length },
  };
  return { hash: await recordHash(asset), asset };
}
