// A browser script that no command runs checks nothing: on 2027-01-01 five had been left out, and one of
// them was failing on a real fault. Each is in the suite (run.ts), imported by another script, or named here.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BY_HAND: Record<string, string> = {
  'accounts-look': 'draws screens for a person to look at',
  'hands-on': 'Studio used key by key, to look at',
  hosts: 'run against a deployed pair of origins',
  'large-photo': 'measures how long a 48-megapixel photo takes',
  offline: 'bun run test:offline, which builds two versions',
  'page-errors': 'prints the console of one address',
  'print-shapes': 'writes sheets to look at',
  probe: 'the passkey storage probe, which production does not serve',
  'public-screenshots': 'screenshots to look at',
  run: 'the suite',
  'settings-screens': 'draws screens for a person to look at',
  update: 'builds two versions and serves them in turn',
  words: 'counts the words on each screen',
};

test('every browser script is run by the suite, used by another script, or named as run by hand', () => {
  const dir = join(import.meta.dir, '../e2e');
  const files = readdirSync(dir).filter((file) => file.endsWith('.ts'));
  const source = new Map(files.map((file) => [file, readFileSync(join(dir, file), 'utf8')]));
  const suite = source.get('run.ts')!;
  const loose = files.filter((file) => {
    const name = file.slice(0, -'.ts'.length);
    return !suite.includes(`tests/e2e/${file}`) && !files.some((other) => other !== file && source.get(other)!.includes(`'./${name}'`));
  });
  expect(loose.map((file) => file.slice(0, -'.ts'.length)).sort()).toEqual(Object.keys(BY_HAND).sort());
});
