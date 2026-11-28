// DESIGN 29.9 "Tabs": once a newer build takes Studio's database, this tab makes no passkey call.
// The browser's credentials are a recording stub; nothing here is a passkey.
import { describe, expect, test } from 'bun:test';
import { PasskeyError, armRead, read, sign, writeOnly } from '../../apps/web/src/studio/passkey';
import { loadPrfInput } from '../../apps/web/src/studio/passkey-value';
import { onWithdraw, withdraw, withdrawn } from '../../apps/web/src/studio/withdraw';

const asked: string[] = [];
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { credentials: { get: async () => (asked.push('get'), null), create: async () => (asked.push('create'), null) } },
});

const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' } as Parameters<typeof armRead>[0];
// A read evaluates the PRF (DESIGN 32.19): its input is computed before anything is armed, as write.ts does.
await loadPrfInput();
/** A write as core prepares it: unsealed, named by the session it was packed under (32.18 N1). */
const prepared = { session: 's1', previous: 'AA', stream: 'AA', name: 'AA' };
const options = armRead(profile, []).options;
const armedSign = { options, credentialId: 'AQ', input: { purpose: 'publication-head', commitmentHash: 'x', keyId: 'k', nonce: 'n' }, write: prepared } as const;

describe('withdrawn prompts', () => {
  test('before: a prompt reaches the browser', async () => {
    await expect(read({ options, challenge: new Uint8Array(32) })).rejects.toBeInstanceOf(PasskeyError);
    expect(asked).toEqual(['get']);
  });

  test('after a newer build takes the database: every screen hears it once, and no prompt reaches the browser', async () => {
    const heard: string[] = [];
    onWithdraw((why) => heard.push(why));
    withdraw('updated');
    withdraw('removed');
    expect(withdrawn()).toBe('updated');
    expect(heard).toEqual(['updated']);
    // A screen that mounts afterwards hears it at once.
    onWithdraw((why) => heard.push(`late ${why}`));
    expect(heard).toEqual(['updated', 'late updated']);

    asked.length = 0;
    for (const prompt of [() => sign(armedSign as never), () => writeOnly({ options, credentialId: 'AQ', write: prepared }), () => read({ options, challenge: new Uint8Array(32) })]) {
      const refused = await prompt().then(
        () => null,
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(PasskeyError);
      expect((refused as PasskeyError).reason).toBe('withdrawn');
      expect((refused as PasskeyError).message).toBe('Studio was updated. Reload.');
    }
    expect(asked).toEqual([]);
  });
});
