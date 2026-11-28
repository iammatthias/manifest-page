// DESIGN 29.10, L1: retiring a passkey is not revoking it. A retired passkey still makes links that
// verify, so no shipped string under apps/web/src may say "revoke" (the browser's URL.revokeObjectURL
// is code, not words).
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../../apps/web/src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test('no shipped string under apps/web/src says revoke', () => {
  const found = files(ROOT).flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .map((line, index) => ({ at: `${path.slice(ROOT.length + 1)}:${index + 1}`, line: line.replace(/URL\.revokeObjectURL/g, '') }))
      .filter(({ line }) => /revok/i.test(line))
      .map(({ at }) => at),
  );
  expect(found).toEqual([]);
  expect(files(ROOT).length).toBeGreaterThan(100);
});
