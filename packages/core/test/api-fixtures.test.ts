// SYNTHETIC signer: the fixtures are recorded with test/deterministic.ts.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AuthorService } from '../src';
import { FIXTURE_DIR, FIXTURE_DIR_V2, generate, serialize, type FixtureFile } from './fixtures/recorder';
import { DEVIATIONS, isAmendment, requestErrors, responseErrors, specErrors } from './schema';

const readDir = (dir: string): FixtureFile[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
// generate() orders version 1 files before version 2 files ("1/…" < "2/…").
const recorded: FixtureFile[] = [...readDir(FIXTURE_DIR), ...readDir(FIXTURE_DIR_V2)];

const cases = recorded.flatMap((file) => file.cases.map((c) => ({ operation: file.operation, format: (file.format ?? 1) as 1 | 2, ...c })));

describe('API fixtures in tests/api-fixtures', () => {
  test('every registered operation has a fixture with a successful call', () => {
    const covered = new Set(cases.filter((c) => c.format === 1 && (c.response as { ok: boolean }).ok).map((c) => c.operation));
    expect(AuthorService.operations.filter((op) => !covered.has(op))).toEqual([]);
  });

  test('every version 2 definition has a format 2 fixture with a successful call', () => {
    const covered = new Set(cases.filter((c) => c.format === 2 && (c.response as { ok: boolean }).ok).map((c) => c.operation));
    expect(AuthorService.reshaped2.filter((op) => !covered.has(op))).toEqual([]);
  });

  test.each(cases.filter((c) => c.expect === 'conforming').map((c) => [`${c.operation}: ${c.name}`, c] as const))('%s conforms to api.schema.json', (_, c) => {
    expect(requestErrors(c.operation, c.request, c.format)).toBeNull();
    if (c.deviation === null || isAmendment(c.deviation)) expect(responseErrors(c.operation, c.response, c.format)).toBeNull();
    else expect(responseErrors(c.operation, c.response, c.format), `the schema now accepts deviation ${c.deviation}; drop it`).not.toBeNull();
    if (c.deviation !== null) expect(specErrors(c.operation, c.request, c.response, c.format), `the spec now accepts deviation ${c.deviation}; drop it`).not.toBeNull();
    else expect(specErrors(c.operation, c.request, c.response, c.format)).toBeNull();
  });

  test.each(cases.filter((c) => c.expect === 'invalid-request').map((c) => [`${c.operation}: ${c.name}`, c] as const))('%s is rejected by the schema and by core', (_, c) => {
    expect(requestErrors(c.operation, c.request, c.format)).not.toBeNull();
    expect(c.response).toMatchObject({ ok: false });
    if (c.deviation === null || isAmendment(c.deviation)) expect(responseErrors(c.operation, c.response, c.format)).toBeNull();
    else expect(responseErrors(c.operation, c.response, c.format)).not.toBeNull();
  });

  test('declared deviations are exactly the ones the fixtures show', () => {
    const shown: string[] = [...new Set(cases.map((c) => c.deviation).filter((d) => d !== null))].sort();
    expect(shown).toEqual(Object.keys(DEVIATIONS).sort());
  });

  test('running the operations again reproduces every fixture byte for byte', async () => {
    const fresh = await generate();
    expect(fresh.map((f) => `${f.format ?? 1}/${f.operation}`)).toEqual(recorded.map((f) => `${f.format ?? 1}/${f.operation}`));
    for (const [i, file] of fresh.entries()) {
      // On an intended change, rewrite them: bun packages/core/test/fixtures/write.ts
      expect(serialize(file)).toBe(serialize(recorded[i]!));
    }
  });
});
