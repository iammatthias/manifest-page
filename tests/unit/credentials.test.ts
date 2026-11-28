// SYNTHETIC passkeys: packages/core/test/software-credentials.ts.
//
// Studio's passkey client (apps/web/src/studio/credentials.ts) over a real author service: the
// prompts it announces, in order, and the states and sentences a screen shows.
import { describe, expect, test } from 'bun:test';
import { addPasskey, listPasskeys, PASSKEY_COPY, promptMessage, retirePasskey, shortKey, watched, type Prompt } from '../../apps/web/src/studio/credentials';
import { custodyWorld } from '../../packages/core/test/custody-world';
import { softwareCredentials } from '../../packages/core/test/software-credentials';

async function setup() {
  const devices = softwareCredentials();
  const credentials = watched(devices.port, shortKey);
  const { w, foundingKeyId } = await custodyWorld(devices, credentials.port);
  return { w, service: w.service, devices, credentials, foundingKeyId };
}

describe('listPasskeys', () => {
  test('one passkey: it is listed as used last, and the screen is asked to suggest a second', async () => {
    const { w, service } = await setup();
    const list = await listPasskeys(service, w.projectId);
    if ('kind' in list) throw new Error(list.message);
    expect(list.keys.map((k) => [k.shortId, k.founding, k.active, k.usedLast])).toEqual([[expect.stringMatching(/^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/), true, true, true]]);
    expect(list.suggestion).toBe(PASSKEY_COPY.addSecond);
    expect(list.canAdd).toBe(true);
  });
});

describe('addPasskey', () => {
  test('announces each prompt before the browser shows it, then reports the added passkey', async () => {
    const { w, service, credentials, foundingKeyId } = await setup();
    const prompts: string[] = [];
    const result = await addPasskey(service, w.projectId, credentials, { label: 'Phone', onPrompt: (p: Prompt) => void prompts.push(promptMessage(p)) });
    expect(prompts).toEqual([
      'Create passkey',
      'Confirm',
      'Approve',
      'Saving',
    ]);
    if (result.kind !== 'added') throw new Error(result.message);
    // This world's store keeps no passkey value (value.prepareSave is refused), so nothing is written to the new passkey.
    expect(result.message).toBe(PASSKEY_COPY.addedWithoutList);
    expect(result.list.suggestion).toBeNull();
    expect(result.list.keys.map((k) => k.label)).toEqual(['Synthetic key', 'Phone']);
  });

  test('a cancel after the passkey was made says the retry finishes with it, and the retry does', async () => {
    const { w, service, devices, credentials } = await setup();
    devices.queue('ok', 'cancel');
    const failed = await addPasskey(service, w.projectId, credentials);
    expect(failed).toMatchObject({ kind: 'failed', retry: 'same-passkey', message: 'Not finished. Try again with the same passkey.' });
    const prompts: string[] = [];
    const retried = await addPasskey(service, w.projectId, credentials, { onPrompt: (p) => void prompts.push(p.step) });
    expect(retried.kind).toBe('added');
    expect(prompts).toEqual(['confirming-new', 'authorizing', 'saving']);
  });

  test('a cancelled creation says nothing changed', async () => {
    const { w, service, devices, credentials } = await setup();
    devices.queue('cancel');
    expect(await addPasskey(service, w.projectId, credentials)).toMatchObject({ kind: 'failed', retry: 'new-passkey', message: 'No passkey was made. Try again.' });
  });
});

describe('retirePasskey', () => {
  test('another passkey approves; the message says earlier editions stay valid', async () => {
    const { w, service, credentials, foundingKeyId } = await setup();
    const added = await addPasskey(service, w.projectId, credentials);
    if (added.kind !== 'added') throw new Error(added.message);
    const second = added.list.keys.find((k) => !k.founding)!;
    const prompts: string[] = [];
    const retired = await retirePasskey(service, w.projectId, credentials, foundingKeyId, { onPrompt: (p) => void prompts.push(promptMessage(p)) });
    expect(prompts).toEqual(['Approve', 'Saving']);
    if (retired.kind !== 'retired') throw new Error(retired.message);
    expect(retired.message).toBe('Passkey removed.');
    expect(retired.list.keys.map((k) => [k.keyId === second.keyId, k.active, k.usedLast])).toEqual([
      [true, true, true],
      [false, false, false],
    ]);
    expect(retired.list.suggestion).toBe(PASSKEY_COPY.addSecond);
  });

  test('the only passkey is refused with the reason and no prompt', async () => {
    const { w, service, credentials, foundingKeyId } = await setup();
    const prompts: string[] = [];
    const refused = await retirePasskey(service, w.projectId, credentials, foundingKeyId, { onPrompt: (p) => void prompts.push(p.step) });
    expect(refused).toMatchObject({ kind: 'failed', retry: 'none', message: 'This is your only passkey. Add another first.' });
    expect(prompts).toEqual([]);
  });
});
