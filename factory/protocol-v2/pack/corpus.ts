// Real material for the pack measurements: editions cut from the repository's own Markdown (spec/*.md),
// compiled by the real compiler (@manifest/content compileMarkdown) into real DocumentRecords, titled
// with the documents' real headings, chained into a real log and signed by the vectors' fixture signer.
// SOFTWARE-KEY FIXTURES: every proof is the deterministic software key of factory/protocol-v2/es256.ts,
// never a passkey ceremony.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileMarkdown } from '../../../packages/content/src/index';
import { recordHash2, type PublicationRecord2 } from '../../../packages/protocol/src/v2/types';
import type { DocumentRecord, EditionRecord } from '../../../packages/protocol/src/records';
import type { PublishedEdition } from '../../../packages/protocol/src/v2/build';
import { makePress } from '../../../packages/protocol/test/v2/press';

const ROOT = join(import.meta.dir, '../../..');

/** Markdown blocks the compiler takes: prose paragraphs, headings and lists; no code, tables or raw HTML. */
export function proseBlocks(markdown: string): string[] {
  const blocks = markdown.replace(/```[\s\S]*?```/g, '').split(/\n\s*\n/).map((b) => b.trim());
  return blocks.filter((b) => b.length > 0 && !/^[|<>]|^\s*[-*]{3,}\s*$|^\[[^\]]+\]:/m.test(b) && compileMarkdown(b, []).ok);
}

export const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Cuts `blocks` into pieces of about `size` words, wrapping at the end, starting piece k at block k * step. */
export function pieces(blocks: string[], size: number, count: number): string[] {
  const out: string[] = [];
  let at = 0;
  for (let k = 0; k < count; k++) {
    const piece: string[] = [];
    let n = 0;
    while (n < size) {
      const block = blocks[at % blocks.length]!;
      piece.push(block);
      n += words(block);
      at++;
    }
    out.push(piece.join('\n\n'));
  }
  return out;
}

export const specMarkdown = () =>
  readdirSync(join(ROOT, 'spec'))
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => readFileSync(join(ROOT, 'spec', f), 'utf8'));

/** Real headings, deduplicated, without Markdown or rule numbers. */
export function titles(markdowns: string[]): string[] {
  const seen = new Set<string>();
  for (const md of markdowns) {
    for (const match of md.matchAll(/^#{1,4}\s+(.+)$/gm)) {
      const title = match[1]!.replace(/[`*_]/g, '').replace(/^[0-9.]+\s+/, '').trim();
      if (title.length >= 3 && title.length <= 80) seen.add(title);
    }
  }
  return [...seen];
}

export function compile(markdown: string): DocumentRecord {
  const result = compileMarkdown(markdown, []);
  if (!result.ok) throw new Error(`compile failed: ${JSON.stringify(result.diagnostics[0])}`);
  return { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: result.html };
}

/** A publication of `n` editions whose body for `sequence` is `body(sequence)`, signed at size n. */
export async function publication(body: (sequence: number) => DocumentRecord, names: string[], n: number) {
  const press = await makePress();
  const publication: PublicationRecord2 = press.publication;
  const publicationHash = press.publicationHash;
  const out: PublishedEdition[] = [];
  let previous: string | null = null;
  // Irregular real-looking dates: one to nine days apart, at varied times.
  let time = Date.UTC(2024, 0, 3, 9, 12, 0);
  for (let sequence = 1; sequence <= n; sequence++) {
    time += ((sequence * 7919) % 9) * 86_400_000 + ((sequence * 104729) % 86_400) * 1000 + 86_400_000;
    const document = body(sequence);
    const edition: EditionRecord = {
      v: 1,
      kind: 'edition',
      publisherId: press.publisher.publisherId,
      publicationId: publication.publicationId,
      sequence,
      previous,
      title: names[(sequence - 1) % names.length]!,
      createdAt: new Date(time).toISOString(),
      publicationHash,
      documentHash: await recordHash2(document),
      assetHashes: [],
      sourceHash: null,
    };
    previous = await recordHash2(edition);
    out.push({ edition, document, assets: [], publication });
  }
  const state = await press.state(out, n);
  return { press, published: out, state };
}
