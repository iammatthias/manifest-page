/** Synthetic verified editions built on the spec's conformance fixtures. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordHash, snapshotHash, type AssetRecord, type DocumentRecord, type EditionRecord, type PublicationRecord } from '@manifest/protocol';
import type { EditionSource } from '../src/compose';
import { defaultRecipe } from '../src/parse';
import { defaultBodyMilliPt } from '../src/styles';
import type { Format, Paper, PrintRecipe, StyleId } from '../src/types';

export const SPEC = join(import.meta.dir, '../../../spec');
export const readJson = (path: string) => JSON.parse(readFileSync(join(SPEC, path), 'utf8'));

export const FIXTURE_EDITION: EditionRecord = readJson('conformance/fixtures/edition.canonical.json');
export const FIXTURE_DOCUMENT: DocumentRecord = readJson('conformance/fixtures/document.canonical.json');
export const FIXTURE_PUBLICATION: PublicationRecord = readJson('conformance/fixtures/publication.canonical.json');
export const FIXTURE_SNAPSHOT_HASH = await snapshotHash(readJson('conformance/fixtures/valid.bundle.json').snapshot);

export function asset(width: number, height: number, seed = 0): AssetRecord {
  return { v: 1, kind: 'asset', mediaType: 'image/png', width, height, byteLength: 100 + seed, data: `AAAA${seed.toString(36).padStart(4, 'A')}` };
}

/** A signed-looking edition whose records hash correctly, around arbitrary inert HTML. */
export async function edition(html: string, assets: readonly AssetRecord[] = [], title = 'Fixture Edition'): Promise<EditionSource> {
  const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html };
  const documentHash = await recordHash(document);
  const assetHashes = await Promise.all(assets.map((a) => recordHash(a)));
  const record: EditionRecord = { ...FIXTURE_EDITION, title, documentHash, assetHashes };
  return {
    binding: { snapshotHash: FIXTURE_SNAPSHOT_HASH, editionHash: await recordHash(record), documentHash },
    edition: record,
    publication: FIXTURE_PUBLICATION,
    document,
    assets,
  };
}

export const assetHash = (a: AssetRecord) => recordHash(a);

export function recipeFor(source: EditionSource, paper: Paper, format: Format, style: StyleId = 'literary', overrides: Partial<PrintRecipe> = {}): PrintRecipe {
  return { ...defaultRecipe(source.binding, { paper, format, style }, defaultBodyMilliPt(paper, format)), ...overrides };
}

const WORDS = 'the quiet press sets every line of the zine in measured type while the reader folds paper into small books'.split(' ');

/** Deterministic prose: `count` words from a fixed vocabulary. */
export function prose(count: number, seed = 1): string {
  let x = seed;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out.push(WORDS[x % WORDS.length]!);
  }
  return out.join(' ');
}
