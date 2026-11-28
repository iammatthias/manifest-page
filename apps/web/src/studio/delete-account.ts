// Delete account (owner, 2026-11-23: "users need a way to delete their passkey from within the app").
// One passkey prompt confirms it (DeleteAccountDialog.svelte). Studio then removes its own data from
// this browser (forget.ts) and asks the device to delete each passkey of this publisher (WebAuthn's
// signalUnknownCredential). Nothing is written to the passkey: a write would reach only the passkey
// on this device, and a provider that honours the signal deletes the passkey with its value. A
// resolved signal proves only that the device was asked, so the screens never say the passkey is gone.

/** How Studio was left, said once on the gate of the next page load (sessionStorage `REMOVED`). */
export type Departure = 'removed' | 'deleted-asked' | 'deleted-manual';

/** What `REMOVED` holds. "1" is what removal has always written. */
export const departureMark = (departure: Departure): string => (departure === 'removed' ? '1' : departure);

export function departureOf(stored: string | null): Departure | null {
  if (stored === null) return null;
  return stored === 'deleted-asked' || stored === 'deleted-manual' ? stored : 'removed';
}

/** The one status line the gate shows for that page load. */
export const DEPARTURE_LINE: Record<Departure, string> = {
  removed: 'Removed.',
  'deleted-asked': 'Publisher deleted here. Your device was asked to delete the passkey.',
  'deleted-manual': "Publisher deleted here. Delete the passkey in your device's passwords settings.",
};

/** Every passkey of the publisher this browser knows, active and removed: each credential id once, in order. */
export function credentialIdsOf(entries: readonly { credentialId: string }[]): string[] {
  return [...new Set(entries.map((entry) => entry.credentialId).filter((id) => id !== ''))];
}

export type Signal = (options: { rpId: string; credentialId: string }) => Promise<void>;

/** The browser's signal, or undefined where it has none (Firefox, older Safari and Chromium). */
export const browserSignal = (): Signal | undefined => {
  const api = (globalThis as { PublicKeyCredential?: { signalUnknownCredential?: Signal } }).PublicKeyCredential;
  return typeof api?.signalUnknownCredential === 'function' ? (options) => api.signalUnknownCredential!(options) : undefined;
};

/**
 * Signals each credential id once, catching each failure. 'asked' only when the method exists, there
 * was something to ask about and every call resolved; anything else leaves the person to the device's settings.
 */
export async function askDeviceToDelete(rpId: string, credentialIds: readonly string[], signal: Signal | undefined = browserSignal()): Promise<Extract<Departure, 'deleted-asked' | 'deleted-manual'>> {
  if (!signal || credentialIds.length === 0) return 'deleted-manual';
  let every = true;
  for (const credentialId of credentialIds) {
    try {
      await signal({ rpId, credentialId });
    } catch {
      every = false;
    }
  }
  return every ? 'deleted-asked' : 'deleted-manual';
}
