// Loads factory/protocol-v2/vectors/*.json. Each test file calls `expectEveryVector` so a vector
// that no branch handles, or a file that grows, fails instead of being skipped silently.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const VECTORS = join(import.meta.dir, '../../../../factory/protocol-v2/vectors');

export const loadVectors = <T>(name: string): T => JSON.parse(readFileSync(join(VECTORS, name), 'utf8')) as T;

/** Tracks which vectors of one list a file consumed; the returned test fails unless all were. */
export function tracker(file: string, list: readonly unknown[]) {
  const consumed = new Set<number>();
  return {
    mark(index: number) {
      if (index < 0 || index >= list.length) throw new Error(`${file}: no vector ${index}`);
      consumed.add(index);
    },
    expectAll() {
      test(`${file}: every one of ${list.length} vectors was consumed`, () => {
        const missing = list.map((_, i) => i).filter((i) => !consumed.has(i));
        expect(missing).toEqual([]);
      });
    },
  };
}
