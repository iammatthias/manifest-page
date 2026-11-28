// What the layout journeys share: the eight looks they publish, the saved links, the preview build
// they ran against, and screenshots of a whole page taken a window at a time (a capture beyond the
// viewport resizes it, which moves every height set in vh: the 70% picture cap and cover's block).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SampleName } from './layout-samples';

export const ROOT = join(dirname(import.meta.path), '..', '..');
export const OUT = join(ROOT, 'tests', 'e2e', 'out', 'layouts');
export const LINKS = join(OUT, 'links.json');
mkdirSync(OUT, { recursive: true });

export type Look = { layout: string; typeface: string; palette: string; accent: string; publisherMark: boolean; name: string; description: string };
/**
 * Each layout in its own look, so every pairing (Fraunces in display and book), light and dark named
 * grounds and one ground colour appear; card has no mark and chapbook no name (the default title
 * shows the mark alone); folio, broadsheet and letter carry a description.
 */
export const LOOKS: Look[] = [
  { layout: 'column', typeface: 'serif', palette: 'paper', accent: '#8C3B2E', publisherMark: true, name: 'Ferry Notes', description: '' },
  { layout: 'folio', typeface: 'sans', palette: 'mist', accent: '#1F5FA8', publisherMark: true, name: 'Ferry Notes', description: 'Notes from the crossing, written on the way over.' },
  { layout: 'broadsheet', typeface: 'gazette', palette: '#F8EEEB', accent: '#8C3B2E', publisherMark: true, name: 'Ferry Notes', description: 'The harbour’s own paper, when there is news.' },
  { layout: 'margin', typeface: 'mono', palette: 'sage', accent: '#2F5D3F', publisherMark: true, name: 'Ferry Notes', description: '' },
  { layout: 'cover', typeface: 'display', palette: 'dusk', accent: '#D4A012', publisherMark: true, name: 'Ferry Notes', description: '' },
  { layout: 'chapbook', typeface: 'book', palette: 'wheat', accent: '#75560A', publisherMark: true, name: 'Untitled publication', description: '' },
  { layout: 'card', typeface: 'sans', palette: 'night', accent: '#E0A458', publisherMark: false, name: 'Ferry Notes', description: '' },
  { layout: 'letter', typeface: 'serif', palette: 'clay', accent: '#753A66', publisherMark: true, name: 'Ferry Notes', description: 'Letters from the island.' },
];

export type Saved = { layout: string; sample: SampleName; title: string; words: number; pictures: number; url: string; look: Look };
export const readLinks = (): { commit: string; pictures: string[]; links: Saved[] } => JSON.parse(readFileSync(LINKS, 'utf8'));

/**
 * The commit the owner's preview serves, from its watcher's log; it must be a commit of this repository. PREVIEW_LOG names another log with the
 * same lines, for a run against a Worker built from a checkout the watcher does not watch (its last "serving" line then says which
 * commit that checkout was at; uncommitted edits are in the build either way).
 */
export function servedCommit(): string {
  const log = readFileSync(process.env['PREVIEW_LOG'] ?? '/tmp/manifest-preview-watch.log', 'utf8').trim().split('\n');
  const serving = log.filter((line) => / serving [0-9a-f]{40}$/.test(line)).at(-1);
  if (!serving) throw new Error('the preview watcher has served nothing');
  if (/ building [0-9a-f]{40}$/.test(log.at(-1)!)) throw new Error(`the preview is rebuilding: ${log.at(-1)}`);
  const hash = serving.split(' ').at(-1)!;
  try {
    execFileSync('git', ['-C', ROOT, 'cat-file', '-e', `${hash}^{commit}`]);
  } catch {
    throw new Error(`the preview serves ${hash}, which is not a commit of this repository`);
  }
  return hash;
}

/**
 * The watcher builds the checkout as it stands when a commit lands, so other workers' unsaved edits to the
 * reader's files are in the build too. Named here so a run's evidence says which files were not at their commit.
 */
export function uncommitted(): string[] {
  return execFileSync('git', ['-C', ROOT, 'status', '--porcelain', '--', 'packages/brand', 'packages/reader', 'packages/content', 'apps/web/src/reader'], { encoding: 'utf8' }).split('\n').filter(Boolean).map((line) => line.slice(3));
}

/** Whether the preview moved to a build whose reader could differ from `commit`'s: apps/ or packages/ outside Studio's own screens. */
export function productMoved(commit: string): string | null {
  const now = servedCommit();
  if (now === commit) return null;
  const changed = execFileSync('git', ['-C', ROOT, 'diff', '--name-only', commit, now, '--', 'apps', 'packages', ':!apps/web/src/studio'], { encoding: 'utf8' }).trim();
  return changed ? `the preview moved to ${now} during the run, changing ${changed.split('\n').join(', ')}` : null;
}

/** Stitches window-high pieces into one picture with ImageMagick, then removes the pieces. */
export async function stitched(capture: (y: number, path: string) => Promise<void>, from: number, to: number, height: number, path: string) {
  const pieces: string[] = [];
  for (let y = from, i = 0; y < to; y += height, i++) {
    const piece = `${path}.${i}.png`;
    await capture(y, piece);
    pieces.push(piece);
  }
  // The last window is scrolled only as far as the page goes, so its top overlaps the piece before: crop it.
  const last = Math.max(0, from + pieces.length * height - to);
  if (pieces.length > 1 && last > 0) execFileSync('magick', [pieces.at(-1)!, '-gravity', 'south', '-crop', `x${height - last}+0+0`, '+repage', pieces.at(-1)!]);
  execFileSync('magick', [...pieces, '-append', path]);
  for (const piece of pieces) if (existsSync(piece)) rmSync(piece);
}
