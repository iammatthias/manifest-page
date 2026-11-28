// Builds the pack's preset DEFLATE dictionary (DESIGN.md section 21.6).
//
// Run: bun factory/protocol-v2/pack/train.ts <training-text-dir> [size=...]
//
// The dictionary is built from material the measurements never evaluate on:
//   1. common English phrases, counted over general-English training text (Wikipedia article extracts,
//      read from <training-text-dir>; only phrase counts enter the dictionary, never sentences),
//   2. the tag sequences the real compiler emits for that text,
//   3. the frame's own constants (kinds, profiles, policies, branding names).
// It never sees spec/*.md, which is what the measurements cut editions from, and it holds no hash,
// key or signature: every byte string is dropped from the frame skeleton.
// The output is frozen: packages/protocol/src/v2/dictionary.ts is committed and its SHA-256 is in the
// pack vectors; rerunning this script is how a new dictionary version would be made, never how the
// current one is checked.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, pieces, proseBlocks } from './corpus';

export const CONSTANTS = [
  'webauthn-es256-v1', 'manifest-html/1', 'text/html', 'manifest-markdown/1', 'text/markdown', 'image/png', 'image/jpeg', 'image/webp',
  'publication-link', 'publication', 'publisher', 'authority', 'document', 'edition', 'head', 'link', 'asset', 'source', 'ES256', 'P-256',
  'paper', 'night', 'newsprint', 'serif', 'sans', 'mono', 'column', 'folio', 'https://studio.manifest.page', 'studio.manifest.page',
];

/** Plain text from a Wikipedia extract as Markdown: `== Heading ==` lines become headings. */
export function extractToMarkdown(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const heading = /^(=+)\s*(.+?)\s*=+$/.exec(line);
      return heading ? `${'#'.repeat(Math.min(heading[1]!.length, 4))} ${heading[2]}` : line;
    })
    .join('\n\n');
}

/**
 * Word n-grams (1 to 4 words, each with its leading space) scored by how many bytes a match saves.
 * A phrase must occur in at least 3 of the training texts, so topic words of one article stay out.
 */
function phrases(texts: string[], size: number): string[] {
  const counts = new Map<string, number>();
  const documents = new Map<string, Set<number>>();
  for (const [d, text] of texts.entries()) {
    const tokens = text.split(/\s+/).filter(Boolean);
    for (let n = 1; n <= 4; n++) {
      for (let i = 0; i + n <= tokens.length; i++) {
        const gram = ` ${tokens.slice(i, i + n).join(' ')}`;
        if (gram.length < 4 || /[<>"=]/.test(gram)) continue;
        counts.set(gram, (counts.get(gram) ?? 0) + 1);
        let seen = documents.get(gram);
        if (!seen) documents.set(gram, (seen = new Set()));
        seen.add(d);
      }
    }
  }
  const scored = [...counts].filter(([gram, c]) => c >= 4 && documents.get(gram)!.size >= 3).map(([gram, c]) => [gram, c * (gram.length - 3)] as const);
  scored.sort((a, b) => b[1] - a[1]);
  const out: string[] = [];
  let used = 0;
  for (const [gram] of scored) {
    if (used + gram.length > size) break;
    // Skip a phrase already inside a chosen one: deflate finds it there.
    if (out.some((chosen) => chosen.includes(gram))) continue;
    out.push(gram);
    used += gram.length;
  }
  return out.reverse(); // the most valuable last, nearest the data
}

/** The compiler's own tag sequences, most frequent last. */
function tagRuns(html: string[], size: number): string[] {
  const counts = new Map<string, number>();
  for (const doc of html) for (const m of doc.matchAll(/(?:<\/?[a-z0-9]+(?: [a-z]+="zine-)?[^>]*>)+/g)) {
    const run = m[0].replace(/ id="zine-[^"]*">/g, ' id="zine-');
    counts.set(run, (counts.get(run) ?? 0) + 1);
  }
  const sorted = [...counts].filter(([run]) => run.length >= 3).sort((a, b) => b[1] * b[0].length - a[1] * a[0].length);
  const out: string[] = [];
  let used = 0;
  for (const [run] of sorted) {
    if (used + run.length > size) break;
    out.push(run);
    used += run.length;
  }
  return out.reverse();
}

export function train(texts: string[], size: number): Uint8Array {
  const markdown = texts.map(extractToMarkdown);
  const blocks = markdown.flatMap(proseBlocks);
  const html = pieces(blocks, 250, Math.floor(blocks.length / 6)).map((p) => compile(p).html);
  const constants = CONSTANTS.join(' ');
  const tags = tagRuns(html, Math.max(64, Math.floor(size / 8))).join('');
  const prose = phrases(texts.map((t) => t.replace(/=+[^=]+=+/g, ' ')), size - tags.length - constants.length - 1).join('');
  const dictionary = new TextEncoder().encode(`${prose}${tags} ${constants}`);
  return dictionary.subarray(Math.max(0, dictionary.length - size));
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: train.ts <training-text-dir> [size]');
  const size = Number(process.argv[3] ?? 4096);
  const files = readdirSync(dir).filter((f) => f.endsWith('.txt')).sort();
  const dictionary = train(files.map((f) => readFileSync(join(dir, f), 'utf8')), size);
  const out = process.argv[4];
  if (out) writeFileSync(out, dictionary);
  console.log(`${dictionary.length} bytes from ${files.join(', ')}`);
}
