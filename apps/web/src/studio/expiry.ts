// The expiry choice a writer makes: a publication's default and one entry's override. A choice is
// null for never or one of protocol's lengths; the select holds it as a string.
import { expiryLabel, type ParamsOf2 } from '@manifest/core';
import { EXPIRY_CHOICES, type ExpirySeconds } from '@manifest/protocol/v2';

type Expires = NonNullable<ParamsOf2<'edition.prepare'>['expires']>;

export type Expiry = ExpirySeconds | null;

export const expiryValue = (expiry: Expiry | undefined): string => (expiry ? String(expiry) : '');

/** Never, then each length protocol allows, shortest first. */
export const EXPIRY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [null, ...EXPIRY_CHOICES].map((expiry) => ({ value: expiryValue(expiry), label: expiryLabel(expiry) }));

/** The choice a select value stands for. */
export function expiryOf(value: string): Expiry {
  const seconds = EXPIRY_CHOICES.find((choice) => String(choice) === value);
  return seconds ?? null;
}

/** The `expires` edition.prepare takes for one entry: none while the choice is the publication's default, else the choice itself. */
export function expiresParam(choice: Expiry, byDefault: Expiry | undefined): { expires?: Expires } {
  if (choice === (byDefault ?? null)) return {};
  return { expires: choice === null ? { kind: 'never' } : { kind: 'after', seconds: choice } };
}
