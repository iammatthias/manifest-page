/**
 * The print font bundle (MP-PRT-008): which file draws each engine font ID, the fallback order
 * for scripts the Latin faces lack, and the digests a plan records. `fonts/manifest.json` is
 * written by `fonts/build.ts` from pinned upstream files; nothing here guesses a font.
 */
import { domainDigest, STYLES, type Hash, type StyleId } from '@manifest/print';
import { encodeBase64Url } from '@manifest/protocol';
import manifest from '../fonts/manifest.json';

export type FontFileEntry = {
  id: string;
  file: string;
  family: string;
  style: string;
  version: string;
  license: { spdx: string; file: string };
  source: { url: string; sha256: string };
  subset: { tool: string; charset: string } | null;
  /** Hex SHA-256 of the served file. */
  sha256: string;
  bytes: number;
  glyphs: number;
  /** Code point ranges, inclusive, for fallback faces only. */
  coverage: [number, number][] | null;
};

export type FontManifest = {
  v: 1;
  shaper: string;
  roles: Record<string, string>;
  fallbacks: string[];
  files: FontFileEntry[];
};

export const FONT_MANIFEST = manifest as FontManifest;
export const SHAPER = FONT_MANIFEST.shaper;

const fileById = new Map(FONT_MANIFEST.files.map((f) => [f.id, f]));

/** The manifest entry behind an engine font ID such as `serif-bold`. */
export function fileForFont(fontId: string): FontFileEntry {
  const id = FONT_MANIFEST.roles[fontId];
  const file = id === undefined ? undefined : fileById.get(id);
  if (!file) throw new Error(`no print font for ${fontId}`);
  return file;
}

const hexToBytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));

/** A font file's digest as the plan records it: Base64url of the file's SHA-256. */
export const fileDigest = (file: FontFileEntry): Hash => encodeBase64Url(hexToBytes(file.sha256));

/** One digest over the shaper version and every file in the bundle, loaded or not. */
export const BUNDLE_DIGEST: Promise<Hash> = domainDigest('manifest:print-font-bundle:1', {
  shaper: SHAPER,
  files: FONT_MANIFEST.files.map((f) => ({ id: f.id, sha256: f.sha256 })).sort((a, b) => (a.id < b.id ? -1 : 1)),
});

/** The engine font IDs a job draws with before any fallback: a style's roles, or the proof's two faces. */
export function primaryFonts(job: StyleId | 'proof'): string[] {
  if (job === 'proof') return ['sans', 'sans-bold'];
  return [...new Set(Object.values(STYLES[job].fonts))].sort();
}

const covers = (ranges: readonly [number, number][], cp: number) => {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = ranges[mid]!;
    if (cp < a) hi = mid - 1;
    else if (cp > b) lo = mid + 1;
    else return true;
  }
  return false;
};

/**
 * Fallback font IDs worth loading for `text`: those that cover a code point no primary face
 * has. `hasPrimary` answers from the loaded primary faces. Loading a fallback the layout then
 * does not use changes nothing in the plan, so scanning more text than is printed is safe.
 */
export function fallbacksFor(text: string, hasPrimary: (cp: number) => boolean): string[] {
  const needed = new Set<string>();
  const seen = new Set<number>();
  for (const char of text) {
    const cp = char.codePointAt(0)!;
    if (cp < 0x80 || seen.has(cp)) continue;
    seen.add(cp);
    if (hasPrimary(cp)) continue;
    const role = FONT_MANIFEST.fallbacks.find((r) => covers(fileForFont(r).coverage ?? [], cp));
    if (role) needed.add(role);
  }
  return FONT_MANIFEST.fallbacks.filter((r) => needed.has(r));
}

/** Font bytes from wherever the host keeps them. */
export type FontSource = (file: FontFileEntry) => Promise<Uint8Array>;

export type FontLoadFailure = { file: string; reason: 'unavailable' | 'digest-mismatch' };

/** Fetches a file and checks it against the manifest digest; a mismatch is refused. */
export async function loadVerified(file: FontFileEntry, source: FontSource): Promise<Uint8Array | FontLoadFailure> {
  let bytes: Uint8Array;
  try {
    bytes = await source(file);
  } catch {
    return { file: file.file, reason: 'unavailable' };
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex === file.sha256 ? bytes : { file: file.file, reason: 'digest-mismatch' };
}
