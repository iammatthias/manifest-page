// A read's own assertion and a kept proof are checked apart (DESIGN 32.19 part 3): an authenticator
// that answers PRF over hmac-secret sets the extension flag and appends bytes on a READ, so a read is
// checked with `checkReadAssertion`, and every proof that is kept or sent keeps the 37-byte check.
// Also: the reader's page loads none of Studio's value code (astro.config.ts), which holds only while
// the value modules' top level has no effect. SOFTWARE FIXTURES: the PRF output is 32 fixed bytes.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keyFromRead } from '../../apps/web/src/studio/pin';
import { deriveValueKey } from '../../packages/protocol/src/v2';

const ROOT = join(import.meta.dir, '..', '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/<!--[\s\S]*?-->/g, '');
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|svelte)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}
const calls = (dirs: string[], name: string) => dirs.flatMap(sources).filter((path) => new RegExp(`\\b${name}\\(`).test(code(path))).sort();

describe('a read is checked as a read, a kept proof as a kept proof', () => {
  test('in Studio, the read check is called only by verifyUnlock, and verifyUnlock only by the reads', () => {
    expect(calls(['apps/web/src'], 'checkReadAssertion')).toEqual(['apps/web/src/studio/gate.ts']);
    expect(code('apps/web/src/studio/gate.ts').match(/checkReadAssertion\(/g)).toHaveLength(1);
    // login.ts checks a login's read against each account's key for the credential (DESIGN 33.3, step 0): a read too.
    expect(calls(['apps/web/src'], 'verifyUnlock')).toEqual(['apps/web/src/studio/gate.ts', 'apps/web/src/studio/login.ts', 'apps/web/src/studio/read.ts']);
  });

  test('in the protocol, the read check serves the recovery read alone; proofs keep the 37-byte check', () => {
    expect(calls(['packages/protocol/src', 'packages/core/src'], 'checkReadAssertion')).toEqual(['packages/protocol/src/recover.ts']);
    const recover = code('packages/protocol/src/recover.ts');
    const discovery = recover.slice(recover.indexOf('export async function readDiscoveryAssertion'));
    expect(discovery.indexOf('checkReadAssertion(')).toBeGreaterThan(0);
    const webauthn = code('packages/protocol/src/webauthn.ts');
    const verifyProof = webauthn.slice(webauthn.indexOf('export function verifyProof'), webauthn.indexOf('export const checkAssertion'));
    expect(verifyProof).toContain('checkAssertion(');
    expect(verifyProof).not.toContain('checkReadAssertion(');
  });

  test('keyFromRead finds user verification in authenticator data longer than 37 bytes', async () => {
    const prf = new Uint8Array(32).fill(7);
    // Flags 0x85: user present, user verified, extension data; then extension output past byte 37.
    const extended = Uint8Array.from({ length: 37 + 12 }, (_, i) => (i === 32 ? 0x85 : i > 36 ? 0xa1 : 0));
    const key = await keyFromRead({ prf, authenticatorData: extended });
    expect(key && [...key.keyCheck]).toEqual([...(await deriveValueKey(prf)).keyCheck]);
    extended[32] = 0x81;
    expect(await keyFromRead({ prf, authenticatorData: extended })).toBeNull();
  });
});

describe("the reader's page leaves the passkey value code out", () => {
  test('the value modules have only declarations at their top level, so marking them free of effects is true', () => {
    for (const path of ['packages/protocol/src/v2/value.ts', 'packages/protocol/src/v2/value-key.ts']) {
      const statements = code(path)
        .split('\n')
        .filter((line) => /^\S/.test(line) && !/^[}\])]/.test(line));
      const loose = statements.filter((line) => !/^(export\s+)?(import|const|function|async function|type|interface|class|\{|\*)\b|^export\s*\{|^import\b|^export \*/.test(line));
      expect(loose).toEqual([]);
    }
  });

  test('the build marks exactly those two modules, and only for the build', () => {
    const config = code('apps/web/astro.config.ts');
    expect(config).toContain("name: 'manifest:value-modules-are-pure'");
    expect(config).toContain('value(-key)?\\.ts$/');
    expect(config).toContain('moduleSideEffects: false');
  });
});
