// DESIGN 32.19 part 3 and 32.20, as facts about Studio's source (T-K3, T-K4). PRF is asked only in
// create() and in reads, never in a get() whose assertion leaves the device and never in a write; the
// PRF result is handed to the key derivation and to nothing else; no credential is serialised with
// `toJSON()`, which would carry the PRF result. Each scan pins a whole list, so a new site fails here
// and is looked at before the list moves.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|svelte|astro)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}
/** The source with its comments taken out, so a sentence about `prf` is not a use of it. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/<!--[\s\S]*?-->/g, '');
const filesWith = (dirs: string[], pattern: RegExp) => dirs.flatMap(sources).filter((path) => pattern.test(code(path))).sort();
const STUDIO = ['apps/web/src/studio', 'apps/web/src/bridge'];
const VALUE = 'apps/web/src/studio/passkey-value.ts';
const PASSKEY = 'apps/web/src/studio/passkey.ts';

describe('T-K3, 32.19 part 3: PRF is asked in create() and in reads only', () => {
  test('a PRF evaluation (`eval` or `evalByCredential`) is written in passkey-value.ts and the probe page only', () => {
    // The probe page is a device test with its own input string (32.19 part 1), and holds no ceremony.
    expect(filesWith(['apps/web/src'], /\beval(ByCredential)?\s*:/)).toEqual(['apps/web/src/probe/probe.ts', VALUE]);
  });

  test('in passkey-value.ts the evaluation goes into `createExtensions` and `readExtensions`, and into no other extensions object', () => {
    const lines = code(VALUE).split('\n');
    const uses = lines.filter((line) => /\bprfEval\(\)/.test(line) && !/const prfEval\b/.test(line));
    expect(uses.length).toBe(2);
    expect(uses.every((line) => /export const (createExtensions|readExtensions) = /.test(line))).toBe(true);
    // The account close's get() signs and reads the large blob, and evaluates no PRF (32.18, "The folds").
    const close = lines.find((line) => /export const closeReadExtensions = /.test(line))!;
    expect(close).toContain('largeBlob: { read: true }');
    expect(close).not.toContain('prf');
  });

  test('`createExtensions` is used by the two create() calls, `readExtensions` by `armRead` alone', () => {
    expect(filesWith(STUDIO, /\bcreateExtensions\(\)/)).toEqual(['apps/web/src/studio/credentials.ts', PASSKEY]);
    expect(filesWith(STUDIO, /\breadExtensions\(\)/)).toEqual([PASSKEY]);
    const passkey = code(PASSKEY);
    const armRead = passkey.slice(passkey.indexOf('export function armRead('), passkey.indexOf('export type Assertion'));
    expect([...passkey.matchAll(/\breadExtensions\(\)/g)].length).toBe(1);
    expect(armRead).toContain('readExtensions()');
    // The signing path's get() (sign, writeOnly) and armProof attach no PRF: their extensions are a write, a blob read, or none.
    const signing = passkey.slice(passkey.indexOf('function armed('), passkey.indexOf('export type ArmedRead'));
    expect(signing).not.toMatch(/\bprf\b|readExtensions|createExtensions/);
  });
});

describe('T-K4, 32.19 part 3: the PRF result reaches the key derivation and nothing else', () => {
  test('no file in Studio or the bridge calls `toJSON()`, which serialises a credential with its PRF result', () => {
    expect(filesWith(STUDIO, /\.toJSON\s*\(/)).toEqual([]);
  });

  test('the PRF result is read from a credential in passkey.ts and platform.ts alone', () => {
    expect(filesWith(STUDIO, /getClientExtensionResults\(\)[^;]*\.prf\b|\.prf\?\.results/)).toEqual(['apps/web/src/studio/passkey.ts', 'apps/web/src/studio/platform.ts']);
  });

  test('it is handed only to `keyFromRead` (a read) and `deriveValueKey` (a creation)', () => {
    // Every member read of a `prf` value in Studio, file by file: the result read off the credential, the creation's
    // outcome handed to deriveValueKey, and the read's handed to keyFromRead, which hands it to deriveValueKey.
    const reads = Object.fromEntries(
      sources('apps/web/src/studio')
        .map((path) => [path, [...code(path).matchAll(/\b\w+\??\.prf\b/g)].map((m) => m[0])] as const)
        .filter(([, found]) => found.length > 0),
    );
    expect(reads).toEqual({
      'apps/web/src/studio/passkey.ts': ['outcome.prf'],
      'apps/web/src/studio/pin.ts': ['read.prf', 'read.prf'],
      'apps/web/src/studio/platform.ts': ['results?.prf', 'results?.prf'],
    });
    expect(code(PASSKEY)).toContain('deriveValueKey(outcome.prf)');
    expect(code('apps/web/src/studio/pin.ts')).toContain('return deriveValueKey(read.prf);');
    // read.ts takes the member off the assertion at its door and gives it to keyFromRead in the same breath.
    const readTs = code('apps/web/src/studio/read.ts');
    // The identifier, not the string 'prf' of the type that drops it nor the 'no-prf' outcome.
    expect([...readTs.matchAll(/(?<![\w'-])prf(?![\w'-])/g)].length).toBe(2);
    expect(readTs).toMatch(/const \{ prf, \.\.\.read \} = assertion;\n\s*const key = await keyFromRead\(\{ prf, authenticatorData: assertion\.authenticatorData \}\);/);
    // Nothing that stores, logs or posts a value is on a line that names the PRF result.
    for (const path of STUDIO.flatMap(sources)) {
      for (const line of code(path).split('\n')) if (/\bprf\b/.test(line) && !/'extension:prf'|no-prf|PrfCreation|prf === |let prf|prf = |prf\?: \{|prfResult|prfEval/.test(line)) expect([path, line, /console\.|postMessage|setItem|fetch\(|JSON\.stringify|writeKey|savePin|\.put\(/.test(line)]).toEqual([path, line, false]);
    }
  });
});
