import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { parseMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';
import { serializeMarkdown, serializeWhole } from '../src/markdown/serialize';
import { blockContent, random, sourceBlocks } from './generate';
import { randomAction, viewOver } from './keyboard';

// Writing block by block, with each block cached by node, must give exactly the bytes writing
// the whole document as one tree gives.
describe('the block-by-block writer matches the whole-document writer', () => {
  test('fixtures, generated sources and generated documents', () => {
    const dir = new URL('../../../fixtures/markdown/', import.meta.url);
    const sources = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')).markdown as string);
    for (let seed = 1; seed <= 800; seed++) sources.push(sourceBlocks(random(seed), 0));
    for (const source of sources) {
      const doc = parseMarkdown(source);
      expect(serializeMarkdown(doc), JSON.stringify(source)).toBe(serializeWhole(doc));
    }
    for (let seed = 1; seed <= 800; seed++) {
      const doc = schema.nodes.doc.create(null, blockContent(random(seed), 0, 1 + random(seed).int(6)));
      expect(serializeMarkdown(doc), `seed ${seed}`).toBe(serializeWhole(doc));
    }
  });

  test('after every step of typing sessions, with the cache warm', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = random(seed);
      const view = viewOver(parseMarkdown(sourceBlocks(random(seed + 5000), 0)));
      for (let step = 0; step < 30; step++) {
        randomAction(r, view);
        expect(serializeMarkdown(view.state.doc), `seed ${seed} step ${step}`).toBe(serializeWhole(view.state.doc));
      }
    }
  });
});
