// What a passkey is called in the device's passkey list and sign-in picker: the identity passkey is
// named for the minute it was made and never renamed. Names are public, like the credential id.
const minute = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The identity: "manifest.page · 23 Nov 2026, 10:28"; a second identity passkey adds " · passkey 2". */
export function passkeyName(at: Date, place: number | null = null): string {
  return `manifest.page · ${minute.format(at)}${place !== null && place > 1 ? ` · passkey ${place}` : ''}`;
}
