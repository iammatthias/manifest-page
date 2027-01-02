// What a short-link op that did not happen says.
import { refusalText } from '@manifest/short/client';
import { PASSKEY_CANCELLED, PasskeyError } from '../passkey';

export function failureText(error: unknown): string {
  if (error instanceof PasskeyError) return error.reason === 'withdrawn' ? error.message : PASSKEY_CANCELLED;
  if (error instanceof DOMException && error.name === 'NotAllowedError') return PASSKEY_CANCELLED;
  return refusalText(error);
}
