// Images in Studio (MP-EDT-008, MP-EDT-009, API.md MP-API-032). A chosen file is read on this
// device, optimized through asset.optimize, and handed to the editor as an `asset:` image. The
// draft's saves then carry the assets: a save whose text shows a new image attaches it, and one
// whose text no longer shows an image detaches it, so undo and redo stay consistent with no
// separate bookkeeping. Every state and failure is plain data; the screen picks the words.
import { browserMedia, type BrowserMedia, type ImageProblem } from '@manifest/adapters-browser/media';

// The header reader loads with the first picture, so the writing page's first JavaScript stays small.
const readSourceHeader = async (head: Uint8Array, byteLength: number) => (await import('@manifest/adapters-browser/media/source')).readSourceHeader(head, byteLength);
import { imagesIn } from '@manifest/core/assets';
import type { AssetResolver, DraftContent, DraftId, DraftService, ImageChoices, ImageHost, ImageOutcome, InsertedImage, Revision, SaveResult } from '@manifest/editor';
import { decodeBase64Url, LIMITS, treatmentOf, type AssetRecord } from '@manifest/protocol';
import type { RenderedAsset } from '@manifest/reader/render';
import { treatedCanvas } from '@manifest/reader/treated';
import type { Candidate, CandidateSet } from './treatments';

// The treatment code loads with the first picture, beside the image Worker.
const treatments = () => import('./treatments');

/** The bytes an image adds to an entry: its stored bytes plus the record around them, which the pack carries as raw bytes. */
const entryCost = (asset: AssetRecord) => asset.byteLength + 48;
import { AuthorCallError, plainMessage, type Author } from './author';
import { estimatedLinkCharacters } from './size';

let media: BrowserMedia | null = null;
/** The image optimizer for the author service and the image tool, off the page thread. Its Worker starts with the first picture. */
export const studioMedia = (): BrowserMedia => (media ??= browserMedia(() => new Worker(new URL('./images-worker.ts', import.meta.url), { type: 'module' })));

/** An optimized image the writer can still decline: nothing is saved until the editor inserts it. */
export type PreparedImage = {
  hash: string;
  asset: AssetRecord;
  /** Every other way to show the same picture, this one included (DESIGN.md section 25). */
  set: CandidateSet | null;
  /** What the editor inserts: `asset:` and the hash. */
  src: string;
  width: number;
  height: number;
  /** The raster's own bytes. */
  bytes: number;
  /** The compressed bytes this image adds to a link, measured. */
  linkBytes: number;
};

/** Where an add is. `failed` carries the reason and the sentence for it; the draft is untouched. */
export type ImageProgress =
  | { kind: 'reading'; name: string }
  | { kind: 'optimizing'; name: string }
  | { kind: 'ready'; image: PreparedImage }
  | { kind: 'failed'; problem: ImageFailure; message: string };

export type ImageFailure = ImageProblem | 'too-many-images' | 'storage';

/** Whether the open draft, with its images, still fits a link or must be published as a file. */
export type LinkFit = { kind: 'link' | 'file'; linkCharacters: number; compressedBytes: number; imageBytes: number };

/** The few words the image tool shows (design direction rule 9): one short line each. */
export const IMAGE_TEXT = {
  tooMany: 'An issue holds 3 images. Remove one first.',
  heic: 'This browser cannot open HEIC. Choose a JPEG.',
  unreadable: 'This file could not be read. Choose another.',
} as const;

/** Why a picture was refused, as the writer reads it. The API keeps the longer `REFUSALS`. */
export const IMAGE_REFUSALS: Readonly<Record<ImageProblem, string>> = {
  svg: 'SVG cannot be added. Use JPEG, PNG or WebP.',
  gif: 'GIF cannot be added. Use JPEG, PNG or WebP.',
  animated: 'Animated images cannot be added. Use JPEG, PNG or WebP.',
  unsupported: 'This file cannot be added. Use JPEG, PNG or WebP.',
  malformed: 'This image is damaged. Choose another.',
  undecodable: 'This browser cannot open this image. Choose a JPEG.',
  'over-budget': 'This image has too much detail to fit. Crop it and try again.',
  'bad-output': 'This image could not be made smaller. Choose a smaller one.',
};

/**
 * The file chooser's types; on phones these also offer the photo library and the camera. HEIC is
 * left out on purpose: then the iPhone's photo picker converts a HEIC photo to JPEG itself. A HEIC
 * that arrives another way (a drop, a paste, the Files app) still goes through the HEIC decode.
 */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';

/**
 * Sources larger than this go to the Worker as bytes and come back as a small PNG before
 * asset.optimize. The protocol's Base64url encoder, which asset.optimize uses to check its input,
 * adds one character at a time: a 16 MB photo peaked over 500 MB that way (tests/e2e/large-photo.ts).
 */
const STILL_FIRST_BYTES = 1024 * 1024;

/** Base64url built in 32 KiB chunks, for the same reason. */
function base64UrlOf(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

const failed = (problem: ImageFailure, message: string): ImageProgress => ({ kind: 'failed', problem, message });


const COMPRESSED_PER_CHARACTER = 3 / 4;
/** The default and largest per-image target (policy.json limits.assetBytes). */
const MAX_TARGET = LIMITS.assetBytes;
/** Below this the link has no room worth shrinking an image into, so the image keeps its full budget and the edition becomes a file. */
const MIN_TARGET = 4096;

/** Removes every image of `hash` from the Markdown, with the space around a lone one. */
export function withoutImage(markdown: string, hash: string): string {
  const reference = `asset:${hash}`;
  // A hash is Base64url, so it has no regular-expression syntax in it.
  const pattern = new RegExp(String.raw`!\[(?:[^\]\\]|\\.)*\]\(${reference}\)`, 'g');
  return markdown
    .replace(new RegExp(String.raw`(^|\n)[ \t]*${pattern.source}[ \t]*(?=\n|$)`, 'g'), '$1')
    .replace(pattern, '')
    .replace(/\n{3,}/g, '\n\n');
}

/** Points every image of `from` at `to`, keeping its alt text. */
export const withImageReplaced = (markdown: string, from: string, to: string) => markdown.split(`(asset:${from})`).join(`(asset:${to})`);

export class StudioImages {
  /** Every asset this page has seen, by hash: attached, prepared, or detached and still undoable. */
  private readonly known = new Map<string, AssetRecord>();
  private readonly urls = new Map<string, string>();
  /** The treatments of each picture added on this page, by any of their hashes. */
  private readonly sets = new Map<string, CandidateSet>();
  /** The attached hashes of each draft, as last saved through this page. */
  private readonly saved = new Map<string, { assetHashes: string[] }>();

  /** `onProblem` hears why an image could not be attached or detached; the text itself was saved. */
  constructor(
    private readonly author: Author,
    private readonly onProblem?: (message: string) => void,
    /** The bytes the writer's passkey holds at its learned capacity, or null when none is known (capacity.ts). */
    private readonly passkeyBytes: () => number | null = () => null,
  ) {}

  // ---- Showing ----

  /** Reads a draft's attached images so Writing and Preview can show them. Missing ones stay missing. */
  async open(draftId: string): Promise<void> {
    const { draft } = await this.author.call('draft.read', { projectId: this.author.projectId, draftId });
    this.saved.set(draftId, { assetHashes: draft.assetHashes });
    await Promise.all(draft.assetHashes.filter((hash) => !this.known.has(hash)).map((hash) => this.read(hash)));
  }

  private async read(hash: string) {
    try {
      const { asset } = await this.author.call('asset.read', { projectId: this.author.projectId, assetHash: hash });
      this.known.set(hash, asset);
    } catch (error) {
      if (!(error instanceof AuthorCallError && error.error.code === 'MISSING_CONTENT')) throw error;
    }
  }

  private url(hash: string): string | undefined {
    const cached = this.urls.get(hash);
    if (cached) return cached;
    const asset = this.known.get(hash);
    if (!asset) return undefined;
    // The bytes passed asset.read's raster check; a Blob URL is the only image source the page allows.
    const url = URL.createObjectURL(new Blob([decodeBase64Url(asset.data)], { type: asset.mediaType }));
    this.urls.set(hash, url);
    return url;
  }

  /** The editor's `assets` prop. */
  readonly resolver: AssetResolver = {
    resolve: (reference) => (reference.startsWith('asset:') ? this.url(reference.slice(6)) : undefined),
    size: (reference) => {
      const asset = reference.startsWith('asset:') ? this.known.get(reference.slice(6)) : undefined;
      return asset ? { width: asset.width, height: asset.height } : undefined;
    },
    // The writing page draws a treatment unthemed: outside a publication the canvas takes the brand's ink and ground.
    draw: (reference, alt) => {
      const hash = reference.startsWith('asset:') ? reference.slice(6) : '';
      const asset = this.known.get(hash);
      const url = this.url(hash);
      if (!asset || !url) return null;
      const treatment = treatmentOf(asset);
      return treatment.kind === 'photo' ? null : treatedCanvas(document, url, asset, treatment, alt);
    },
    choices: (reference, content) => this.choices(reference.replace(/^asset:/, ''), content),
    external: (url) => this.external(url),
  };

  /** Each external address fetched on this page, so an undo or a second copy does not fetch it again. */
  private readonly externals = new Map<string, Promise<{ src: string } | { refused: string }>>();

  /**
   * An image on another site (DESIGN.md MP2-172): fetched once, here, without credentials or a
   * referrer and following no redirect; hashed; and made into an asset whose data is a 64 pixel
   * placeholder drawn as dots. The site must send CORS headers, or the browser hides the bytes and
   * the image cannot be signed.
   */
  private external(url: string): Promise<{ src: string } | { refused: string }> {
    let pending = this.externals.get(url);
    if (!pending) {
      pending = (async () => {
        const { externalAsset } = await treatments();
        const made = await externalAsset(url, studioMedia());
        if ('refused' in made) return made;
        this.known.set(made.hash, made.asset);
        return { src: `asset:${made.hash}` };
      })();
      this.externals.set(url, pending);
      // A refusal may be passing (offline): the next try fetches again.
      void pending.then((answer) => 'refused' in answer && this.externals.delete(url));
    }
    return pending;
  }

  /** The image tool's strip for the image `hash` in `content`, or null for an image with no other treatments here. */
  private async choices(hash: string, content: { title: string; markdown: string }): Promise<ImageChoices | null> {
    const set = this.sets.get(hash);
    if (!set) return null;
    const without = withoutImage(content.markdown, hash);
    const fit = await this.fit(content.title, without, this.linkBefore());
    return (await treatments()).choicesFor(set, hash, { linkWithout: fit.linkCharacters, entryWithout: fit.compressedBytes, passkeyBytes: this.passkeyBytes() });
  }

  private linkBefore: () => number = () => 0;

  /** The reader renderer's `asset` option, for Preview and cards: the Blob URL with the image's own size. */
  readonly renderAsset = (hash: string): RenderedAsset | null => {
    const url = this.url(hash);
    const asset = this.known.get(hash);
    return url && asset ? { url, width: asset.width, height: asset.height, treatment: treatmentOf(asset), external: asset.v === 2 ? asset.external : null } : null;
  };

  /** Releases every Blob URL. */
  dispose() {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }

  // ---- Adding ----

  /**
   * Reads and optimizes a file the writer chose, dropped or pasted. `targetBytes` defaults to 16 KiB;
   * pass `targetFor(...)` to keep the edition inside a link when it can be. Nothing is saved: the
   * result is inserted by the editor, and the next save attaches it.
   */
  async addImage(file: File, options: { targetBytes?: number; onProgress?: (progress: ImageProgress) => void } = {}): Promise<ImageProgress> {
    const report = (progress: ImageProgress) => (options.onProgress?.(progress), progress);
    // No picture is refused for its bytes, pixels or detail (owner, 2026-11-23): it is decoded at a reduced size and made to fit.
    report({ kind: 'reading', name: file.name });
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      console.warn('Image refused', (await treatments()).diagnostic('read', file, null));
      return report(failed('malformed', IMAGE_TEXT.unreadable));
    }
    const header = await readSourceHeader(bytes, bytes.length);
    if (typeof header === 'string') return report(failed(header, IMAGE_REFUSALS[header]));
    const source = header;
    let declared = header.type;
    // HEIC, which the optimizer cannot take, and a camera-sized file, which would cost hundreds of
    // megabytes as text on its way to asset.optimize, become a lossless PNG at the largest published
    // edge in the Worker first. Nothing lossy happens twice.
    if (declared === 'image/heic' || bytes.length > STILL_FIRST_BYTES) {
      const png = await studioMedia().still(bytes, declared);
      if (png.kind === 'refused') {
        const line = png.problem === 'undecodable' && declared === 'image/heic' ? IMAGE_TEXT.heic : IMAGE_REFUSALS[png.problem];
        console.warn('Image refused', (await treatments()).diagnostic('decode', file, source));
        return report(failed(png.problem, line));
      }
      bytes = new Uint8Array(png.bytes);
      declared = 'image/png';
    }
    report({ kind: 'optimizing', name: file.name });
    const target = options.targetBytes ?? MAX_TARGET;
    // Every treatment is made from the same bytes, at once, so the strip can show what each costs for this picture.
    const { candidateOf, pick } = await treatments();
    const [photo, treated] = await Promise.all([this.photo(bytes, declared, target), studioMedia().treat(bytes, declared).catch(() => null)]);
    // A Photo the browser could not write is one tile less, never a refused picture, as long as the treatments were made.
    if (photo.kind === 'failed' && treated?.kind !== 'treated') {
      console.warn('Image refused', (await treatments()).diagnostic('optimize', file, source, photo.detail));
      return report(photo);
    }
    const candidates: Candidate[] = photo.kind === 'photo' ? [photo.candidate] : [];
    if (treated?.kind === 'treated') candidates.push(...(await Promise.all(treated.variants.map(candidateOf))));
    const set: CandidateSet = { candidates, suggested: treated?.kind === 'treated' ? treated.suggested : 'dots' };
    for (const c of candidates) {
      this.known.set(c.hash, c.asset);
      this.sets.set(c.hash, set);
    }
    const chosen = treated?.kind === 'treated' || photo.kind !== 'photo' ? pick(set, target + 48) : photo.candidate;
    const image: PreparedImage = { hash: chosen.hash, asset: chosen.asset, set, src: `asset:${chosen.hash}`, width: chosen.asset.width, height: chosen.asset.height, bytes: chosen.asset.byteLength, linkBytes: entryCost(chosen.asset) };
    return report({ kind: 'ready', image });
  }

  /** The Photo treatment: asset.optimize's size search under `target`. */
  private async photo(bytes: Uint8Array, declared: string, target: number): Promise<{ kind: 'photo'; candidate: Candidate } | (Extract<ImageProgress, { kind: 'failed' }> & { detail: string })> {
    try {
      const result = await this.author.call('asset.optimize', { bytes: base64UrlOf(bytes), declaredMediaType: declared as 'image/png', targetBytes: target, preferredMediaType: 'image/webp' });
      return { kind: 'photo', candidate: await (await treatments()).photoCandidate(result.asset) };
    } catch (error) {
      if (!(error instanceof AuthorCallError)) throw error;
      const problem = (error.error.diagnosticCode ?? '') as ImageProblem;
      const line = problem in IMAGE_REFUSALS ? IMAGE_REFUSALS[problem] : plainMessage(error.error);
      // The rule that refused the output and what the encoder wrote, for the refusal's numbers.
      return { kind: 'failed', problem: problem in IMAGE_REFUSALS ? problem : 'bad-output', message: line, detail: [error.error.diagnosticCode, error.error.message.match(/\(([^)]*)\)$/)?.[1]].filter(Boolean).join(' · ') };
    }
  }

  /** The image as the editor inserts it. Alt text starts empty; the writer describes it in place. */
  inserted = (image: PreparedImage, alt = ''): InsertedImage => ({ src: image.src, alt });

  /** Optimizes `file` and returns the Markdown with every image of `hash` pointing at it. */
  async replaceImage(markdown: string, hash: string, file: File, options: Parameters<StudioImages['addImage']>[1] = {}) {
    const progress = await this.addImage(file, options);
    return progress.kind === 'ready' ? { progress, markdown: withImageReplaced(markdown, hash, progress.image.hash) } : { progress, markdown };
  }

  /** The Markdown without the image. The next save detaches it; undo brings it back and the save after attaches it again. */
  removeImage = (markdown: string, hash: string) => withoutImage(markdown, hash);

  /**
   * The editor's image tool. Each picture is made as small as keeps the edition inside a link when
   * it can be (`linkBefore()` is the measured link to the publication's latest catalog). A fourth
   * image is refused before anything is read.
   */
  tool(linkBefore: () => number): ImageHost {
    this.linkBefore = linkBefore;
    const outcome = (progress: ImageProgress): ImageOutcome =>
      progress.kind === 'ready' ? { kind: 'image', image: this.inserted(progress.image) } : { kind: 'refused', message: progress.kind === 'failed' ? progress.message : IMAGE_REFUSALS['bad-output'] };
    return {
      accept: IMAGE_ACCEPT,
      ratio: async (file) => {
        const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
        const header = await readSourceHeader(head, file.size);
        if (typeof header === 'string' || !header.width || !header.height) return null;
        // EXIF orientations 5 to 8 turn the picture a quarter: the width shown is its stored height.
        return header.type === 'image/jpeg' && (await import('@manifest/adapters-browser/media/source')).exifOrientation(head) >= 5 ? header.height / header.width : header.width / header.height;
      },
      add: async (file, { title, markdown }, adding) => {
        const shown = new Set((imagesIn(markdown) ?? []).map((image) => image.hash)).size;
        if (shown + adding >= LIMITS.editionAssets) return { kind: 'refused', message: IMAGE_TEXT.tooMany };
        return outcome(await this.addImage(file, { targetBytes: await this.targetFor(title, markdown, linkBefore()) }));
      },
      replace: async (file, { title, markdown }, src) => {
        const without = this.removeImage(markdown, src.replace(/^asset:/, ''));
        return outcome(await this.addImage(file, { targetBytes: await this.targetFor(title, without, linkBefore()) }));
      },
    };
  }

  // ---- Size ----

  /**
   * Whether the draft still fits a link with its images. `before` is the measured length of a link
   * to the publication's latest catalog, as for `estimatedLinkCharacters`. An estimate: the exact
   * length is measured when publishing.
   */
  async fit(title: string, markdown: string, before: number): Promise<LinkFit> {
    const hashes = markdown.includes('asset:') ? [...new Set((imagesIn(markdown) ?? []).map((image) => image.hash))] : [];
    let imageBytes = 0;
    for (const hash of hashes) {
      const asset = this.known.get(hash);
      if (asset) imageBytes += entryCost(asset);
    }
    const text = await estimatedLinkCharacters(title, markdown, before);
    const linkCharacters = text + Math.ceil(imageBytes / COMPRESSED_PER_CHARACTER);
    const compressedBytes = Math.ceil(linkCharacters * COMPRESSED_PER_CHARACTER);
    const fits = linkCharacters <= LIMITS.shareUrlCharacters && compressedBytes <= LIMITS.urlCompressedBytes;
    return { kind: fits ? 'link' : 'file', linkCharacters, compressedBytes, imageBytes };
  }

  /** The per-image target that keeps the draft inside a link when it can: what is left, at most 16 KiB. */
  async targetFor(title: string, markdown: string, before: number): Promise<number> {
    const { compressedBytes } = await this.fit(title, markdown, before);
    const room = LIMITS.urlCompressedBytes - compressedBytes - 512;
    return room < MIN_TARGET ? MAX_TARGET : Math.min(MAX_TARGET, room);
  }

  // ---- Saving ----

  /**
   * The editor's draft service, with images carried by the saves. A save that shows an image the
   * draft does not hold attaches it (asset.attach with the whole Markdown); a save that drops one
   * detaches it. An image the page has never seen is left for the compiler's finding.
   */
  drafts(inner: DraftService): DraftService {
    return {
      ...inner,
      load: async (id) => {
        const draft = await inner.load(id);
        await this.open(id);
        return draft;
      },
      save: (id, content, expectedRevision) => this.save(inner, id, content, expectedRevision),
    };
  }

  /**
   * The text and title are saved first, exactly as without images, so a conflict or failure means
   * what it always does. Then each new image is attached, or a dropped one detached, with the same
   * Markdown. If that second step fails the text is still saved; the reason goes to `onProblem` and
   * the image stays a finding ("not in this draft") until the next save tries again.
   */
  private async save(inner: DraftService, id: DraftId, content: DraftContent, expectedRevision: Revision): Promise<SaveResult> {
    // A draft this page did not open (an import, a conflicting copy) is read once first.
    if (!this.saved.has(id)) await this.open(id).catch(() => undefined);
    const last = this.saved.get(id);
    const saved = await inner.save(id, content, expectedRevision);
    if (saved.kind === 'conflict') this.saved.delete(id);
    if (saved.kind !== 'saved' || !last || (last.assetHashes.length === 0 && !content.markdown.includes('asset:'))) return saved;
    const images = imagesIn(content.markdown);
    if (images === null) return saved;

    const shown = [...new Set(images.map((image) => image.hash))];
    const adds = shown.filter((hash) => !last.assetHashes.includes(hash) && this.known.has(hash));
    const drops = last.assetHashes.filter((hash) => !shown.includes(hash));
    if (adds.length === 0 && drops.length === 0) return saved;
    const { projectId } = this.author;
    let revision: number = saved.revision;
    let assetHashes = last.assetHashes;
    try {
      if (shown.filter((hash) => last.assetHashes.includes(hash) || adds.includes(hash)).length > LIMITS.editionAssets) throw new Error(IMAGE_TEXT.tooMany);
      for (const hash of adds) {
        const alt = images.find((image) => image.hash === hash)!.alt;
        ({ revision, assetHashes } = (await this.author.call('asset.attach', { projectId, draftId: id, expectedRevision: revision, asset: this.known.get(hash)!, alt, markdown: content.markdown })).draft);
      }
      if (adds.length === 0) {
        ({ revision, assetHashes } = (await this.author.call('asset.detach', { projectId, draftId: id, expectedRevision: revision, assetHash: drops[0]!, markdown: content.markdown })).draft);
      }
    } catch (error) {
      if (error instanceof AuthorCallError && error.error.code === 'STALE_REVISION') {
        this.saved.delete(id);
        return { kind: 'conflict', current: await inner.load(id) };
      }
      this.onProblem?.(error instanceof AuthorCallError ? plainMessage(error.error) : error instanceof Error ? error.message : String(error));
    }
    this.saved.set(id, { assetHashes });
    return { kind: 'saved', revision: revision as Revision };
  }
}
