// What the screen has drawn of what a head ceremony covers (DESIGN 29.3 item 9; fix review 3, R3-1).
// Covers.svelte is the one writer: it draws `coverLines(ceremony, surface)` and records the elements
// it drew them in. passkey.ts is the one reader: `sign` asks `shownFor` before it calls the browser,
// so no prompt signs a head whose publication and unsigned input are not on the screen at the tap.
// A surface that forgets the component gets a button that makes no prompt.
import { coverLines, coveredKeys, type CoverSurface, type HeadCeremony } from '@manifest/core';

/** One line as drawn: the element that holds it. */
type Line = { element: Element };
type Drawn = {
  ceremony: HeadCeremony;
  /** What the surface shows now, read again at the tap. */
  surface: () => CoverSurface;
  /** The element that holds the "Signs" line, when one was drawn. */
  name: Line | null;
  /** The element that holds the "Also signs" line, when one was drawn. */
  also: Line | null;
};

const drawn = new Map<string, Drawn>();

/** Records what Covers.svelte drew for `ceremony`. Returns the call that forgets it (the component left the page, or draws another ceremony). */
export function noteDrawn(entry: Drawn): () => void {
  drawn.set(entry.ceremony.ceremonyId, entry);
  return () => {
    if (drawn.get(entry.ceremony.ceremonyId) === entry) drawn.delete(entry.ceremony.ceremonyId);
  };
}

/** Whether `element` is in the page and takes up room in it. */
const visible = (element: Element) => element.isConnected && (typeof element.checkVisibility === 'function' ? element.checkVisibility() : element.getClientRects().length > 0);
const holds = (line: Line | null, text: string | null) => (text === null ? true : line !== null && visible(line.element) && (line.element.textContent ?? '').trim() === text);

/**
 * Whether everything `ceremony` covers is on the screen now: the lines `coverLines` gives for the
 * surface as it is at this moment are the text of visible elements Covers.svelte drew for this very
 * ceremony, and together with the surface's own name and marks they account for every covered key.
 */
export function shownFor(ceremony: HeadCeremony): boolean {
  const entry = drawn.get(ceremony.ceremonyId);
  if (!entry) return false;
  const lines = coverLines(ceremony, entry.surface());
  const shown = new Set(lines.shown);
  return coveredKeys(ceremony).every((key) => shown.has(key)) && holds(entry.name, lines.name) && holds(entry.also, lines.also);
}

/** What a tap says when its prompt was not made because what it would sign is not on the screen. */
export const NOT_SHOWN = 'This changed. Try again.';
