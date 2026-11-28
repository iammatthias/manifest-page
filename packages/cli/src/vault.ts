/**
 * Private-key custody for the identity key the command holds (HUMAN-AGENTS.md MP-ACT-007). On macOS the key
 * is a generic password item in the user's login keychain, written through `security -i` so the
 * secret travels on the child's standard input and never appears in a process argument list. It
 * is read back into this process only to sign, and never printed.
 *
 * What this protects against: the key never reaches the project directory, a backup, command
 * output, logs or a model's prompt. What it does not: any program running as this user that the
 * keychain lets read the item (the `security` tool among them) can read the key. It is not
 * hardware isolated.
 *
 * Linux and Windows have no vault in this build: the command line reports the credential as
 * unavailable there.
 */
import { spawnSync } from 'node:child_process';
import type { KeyVault } from '@manifest/core/signer';

const SERVICE = 'page.manifest.cli';

const toSafe = (secret: string) => Buffer.from(secret, 'utf8').toString('base64url');
const fromSafe = (text: string) => Buffer.from(text.trim(), 'base64url').toString('utf8');
/** Keychain account names stay within the Base64url alphabet and a colon. */
const account = (reference: string) => {
  if (!/^[A-Za-z0-9_:-]{1,128}$/.test(reference)) throw new Error('vault reference');
  return reference;
};

export class VaultUnavailable extends Error {}

export function macosKeychain(): KeyVault {
  const interactive = (command: string) => {
    const run = spawnSync('security', ['-i'], { input: `${command}\n`, encoding: 'utf8' });
    if (run.status !== 0 || /error|could not/i.test(run.stderr ?? '')) throw new VaultUnavailable('the keychain refused the change');
  };
  const get = async (reference: string) => {
    const run = spawnSync('security', ['find-generic-password', '-s', SERVICE, '-a', account(reference), '-w'], { encoding: 'utf8' });
    if (run.status === 44) return null;
    if (run.status !== 0) throw new VaultUnavailable('the keychain is locked or unavailable');
    return fromSafe(run.stdout);
  };
  return {
    kind: 'macos-keychain',
    async put(reference, secret) {
      interactive(`add-generic-password -U -s ${SERVICE} -a ${account(reference)} -l "manifest.page signing key" -w ${toSafe(secret)}`);
      // `security -i` can exit 0 without storing (a locked keychain over ssh), so read it back.
      if ((await get(reference)) !== secret) throw new VaultUnavailable('the keychain did not keep the key');
    },
    get,
    async remove(reference) {
      const run = spawnSync('security', ['delete-generic-password', '-s', SERVICE, '-a', account(reference)], { encoding: 'utf8' });
      // 44: no such item, which is the state removal asks for.
      if (run.status !== 0 && run.status !== 44) throw new VaultUnavailable('the keychain did not remove the key');
    },
  };
}

/** The vault for this platform, or null when this build has none. */
export function platformVault(): KeyVault | null {
  return process.platform === 'darwin' ? macosKeychain() : null;
}
