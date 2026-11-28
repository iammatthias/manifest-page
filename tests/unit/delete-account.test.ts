// Delete account: which passkeys Studio asks the device to delete, and what the gate says after.
import { describe, expect, test } from 'bun:test';
import { DEPARTURE_LINE, askDeviceToDelete, credentialIdsOf, departureMark, departureOf, type Signal } from '../../apps/web/src/studio/delete-account';
import { forgetEverything } from '../../apps/web/src/studio/forget';

describe('credentialIdsOf', () => {
  test('lists every passkey the browser knows, active and removed, each once', () => {
    expect(credentialIdsOf([{ credentialId: 'a' }, { credentialId: 'b' }, { credentialId: 'a' }, { credentialId: '' }])).toEqual(['a', 'b']);
    expect(credentialIdsOf([])).toEqual([]);
  });
});

describe('askDeviceToDelete', () => {
  const recorder = (fail: string[] = []) => {
    const calls: Array<{ rpId: string; credentialId: string }> = [];
    const signal: Signal = async (options) => {
      calls.push(options);
      if (fail.includes(options.credentialId)) throw new Error('refused');
    };
    return { calls, signal };
  };

  test('signals each id with the relying party, and says the device was asked when every call resolved', async () => {
    const { calls, signal } = recorder();
    expect(await askDeviceToDelete('manifest.page', ['a', 'b'], signal)).toBe('deleted-asked');
    expect(calls).toEqual([{ rpId: 'manifest.page', credentialId: 'a' }, { rpId: 'manifest.page', credentialId: 'b' }]);
  });

  test('a failed call is caught, the others still go out, and the person is sent to the device settings', async () => {
    const { calls, signal } = recorder(['a']);
    expect(await askDeviceToDelete('manifest.page', ['a', 'b'], signal)).toBe('deleted-manual');
    expect(calls.map((call) => call.credentialId)).toEqual(['a', 'b']);
  });

  test('a browser without the method, or nothing to ask about, sends the person to the device settings', async () => {
    expect(await askDeviceToDelete('manifest.page', ['a'], undefined)).toBe('deleted-manual');
    const { calls, signal } = recorder();
    expect(await askDeviceToDelete('manifest.page', [], signal)).toBe('deleted-manual');
    expect(calls).toEqual([]);
  });
});

describe('what the gate says', () => {
  test('removal keeps its old mark and line; each deletion has its own', () => {
    expect(departureMark('removed')).toBe('1');
    expect(departureOf('1')).toBe('removed');
    expect(departureOf(departureMark('deleted-asked'))).toBe('deleted-asked');
    expect(departureOf(departureMark('deleted-manual'))).toBe('deleted-manual');
    expect(departureOf(null)).toBeNull();
    expect(DEPARTURE_LINE.removed).toBe('Removed.');
    expect(DEPARTURE_LINE['deleted-asked']).toBe('Publisher deleted here. Your device was asked to delete the passkey.');
    expect(DEPARTURE_LINE['deleted-manual']).toBe("Publisher deleted here. Delete the passkey in your device's passwords settings.");
    // Asking the device is not the passkey being gone.
    expect(DEPARTURE_LINE['deleted-asked']).not.toMatch(/is deleted|was deleted|gone/);
  });

  test('forgetEverything leaves the mark of how Studio was left', async () => {
    const session = new Map<string, string>();
    const idb = {
      deleteDatabase() {
        const request = { onsuccess: null as null | (() => void), onerror: null, onblocked: null };
        setTimeout(() => request.onsuccess?.(), 0);
        return request as unknown as IDBOpenDBRequest;
      },
    };
    await forgetEverything(
      { indexedDB: idb, storage: null, close: () => {}, lock: () => {}, session: { removeItem: (key) => void session.delete(key), setItem: (key, value) => void session.set(key, value) } },
      () => {},
      'deleted-asked',
    );
    expect([...session]).toEqual([['manifest.studio.removed', 'deleted-asked']]);
  });
});
