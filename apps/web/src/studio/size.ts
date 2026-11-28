// A quiet early warning while writing: whether the entry will be too long for some messaging apps.
// It is an estimate from the compressed text, never shown as a number; the exact length is measured
// when publishing and shown in Details.

/** Links longer than this are cut by some apps (MP-EDT-011's warning threshold). */
export const WARNING_CHARACTERS = 8192;
/** Signature, publisher, catalog and framing around the text, measured on short first editions. */
const OVERHEAD_CHARACTERS = 2600;

/**
 * `before` is the measured length of a link to the publication's latest catalog (each publish carries
 * the earlier editions' text), or 0 before the first edition.
 */
export async function estimatedLinkCharacters(title: string, markdown: string, before: number): Promise<number> {
  const bytes = new TextEncoder().encode(`${title}\n${markdown}`);
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const compressed = (await new Response(stream).arrayBuffer()).byteLength;
  // The edition carries its text as compiled HTML as well as its records, so the text counts about 1.6 times.
  return Math.ceil(compressed * 1.6 * (4 / 3)) + (before > 0 ? before : OVERHEAD_CHARACTERS);
}

export const LONG_LINK_NOTE = 'Too long for some apps. The file always works.';
/** The edition no longer fits a link at all (usually because of its images): the writing page and the publish card say the same. */
export const FILE_NOTE = 'Too long for a link. Publishes as a file.';
