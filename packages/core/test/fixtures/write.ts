// Rewrites tests/api-fixtures/ from the fixture modules: bun packages/core/test/fixtures/write.ts
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURE_DIR, FIXTURE_DIR_V2, generate, serialize } from './recorder';

for (const dir of [FIXTURE_DIR, FIXTURE_DIR_V2]) {
  mkdirSync(dir, { recursive: true });
  for (const stale of readdirSync(dir).filter((f) => f.endsWith('.json'))) rmSync(join(dir, stale));
}
const files = await generate();
for (const file of files) writeFileSync(join(file.format === 2 ? FIXTURE_DIR_V2 : FIXTURE_DIR, `${file.operation}.json`), serialize(file));
console.log(`wrote ${files.length} fixture files, ${files.reduce((n, f) => n + f.cases.length, 0)} cases, to ${FIXTURE_DIR}`);
