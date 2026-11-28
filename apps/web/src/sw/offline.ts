// What works without a network (MP-OPS-003, MP-DAT-008, MP-LOC-009). Writing, preview, reading,
// decoding and export run on this device once the site's files are stored. Signing depends on the
// passkey provider, so it is never promised offline: the ceremony runs and its outcome is reported.

/** `ready` once this origin's service worker has stored the files of a whole version. */
export type OfflineReadiness = 'ready' | 'preparing' | 'unsupported';

export async function offlineReadiness(container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker): Promise<OfflineReadiness> {
  if (!container) return 'unsupported';
  const registration = await container.getRegistration();
  return registration?.active ? 'ready' : 'preparing';
}

export const OFFLINE_SIGNING_MESSAGE =
  'Offline. Nothing was published. Try again when you are online.';

/** The message for a passkey that failed: the offline explanation when the device is offline. */
export const signingFailureMessage = (message: string, online: boolean = globalThis.navigator?.onLine ?? true) =>
  online ? message : OFFLINE_SIGNING_MESSAGE;

export function offlineMessage(surface: 'reader' | 'studio'): string {
  return surface === 'studio'
    ? 'Offline. You can still write. Publishing may need a connection.'
    : 'Offline. Links still open.';
}
