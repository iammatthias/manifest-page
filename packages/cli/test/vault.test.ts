// A stand-in `security` program records its arguments and input, so this checks how the vault
// talks to the keychain without touching the login keychain.
import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { macosKeychain } from '../src/vault';

/** A fake `security` on PATH. `stores` makes find-generic-password print what the -i command wrote. */
function withFakeSecurity<T>(stores: boolean, run: (log: string) => Promise<T>): Promise<T> {
  const bin = mkdtempSync(join(tmpdir(), 'fake-security-'));
  const log = join(bin, 'log');
  const kept = join(bin, 'kept');
  const find = stores ? `sed -n 's/.* -w \\([A-Za-z0-9_-]*\\).*/\\1/p' ${kept}; exit 0` : 'exit 44';
  writeFileSync(join(bin, 'security'), `#!/bin/sh\necho "ARGV $*" >> ${log}\nif [ "$1" = "-i" ]; then cat | tee -a ${log} > ${kept}; exit 0; fi\nif [ "$1" = "find-generic-password" ]; then ${find}; fi\nexit 0\n`);
  chmodSync(join(bin, 'security'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  return run(log).finally(() => (process.env.PATH = path));
}

test('the secret reaches security on standard input, never in its argument list', () =>
  withFakeSecurity(true, async (log) => {
    const secret = JSON.stringify({ d: 'PRIVATE-SCALAR-MARKER' });
    await macosKeychain().put('credential:abc', secret);
    const recorded = readFileSync(log, 'utf8');
    for (const line of recorded.split('\n').filter((l) => l.startsWith('ARGV'))) expect(line).not.toContain(Buffer.from(secret).toString('base64url'));
    expect(recorded).toContain('ARGV -i');
    expect(recorded).toContain(Buffer.from(secret).toString('base64url'));
  }));

test('a keychain that accepts the command but keeps nothing fails the write', () =>
  withFakeSecurity(false, async () => {
    await expect(macosKeychain().put('credential:abc', '{"d":"x"}')).rejects.toThrow('did not keep');
  }));

test('a reference outside the account alphabet is refused before security runs', async () => {
  expect(macosKeychain().put('credential:a b; rm', 'x')).rejects.toThrow();
});

/** A fake `security` whose delete-generic-password exits with `status`. */
async function removeWith(status: number) {
  const bin = mkdtempSync(join(tmpdir(), 'fake-security-'));
  writeFileSync(join(bin, 'security'), `#!/bin/sh\nif [ "$1" = "delete-generic-password" ]; then exit ${status}; fi\nexit 0\n`);
  chmodSync(join(bin, 'security'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    return await macosKeychain().remove('credential:abc').then(() => 'removed', (error: Error) => error.message);
  } finally {
    process.env.PATH = path;
  }
}

test('a removal the keychain refuses is reported, and an absent item counts as removed', async () => {
  expect(await removeWith(1)).toBe('the keychain did not remove the key');
  expect(await removeWith(0)).toBe('removed');
  expect(await removeWith(44)).toBe('removed');
});
