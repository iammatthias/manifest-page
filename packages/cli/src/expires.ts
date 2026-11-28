/**
 * `--expires` (DESIGN.md MP2-153): how long an entry lasts, or what a publication's entries last by
 * default. A length is 1d, 1w, 1m (30 days) or 1y (365 days); `never` is no expiry; an entry may
 * also name a date (`2027-05-03`, read as that day's start in UTC) or a date and time
 * (`2027-05-03T10:00:00Z`, UTC when it names no offset). Anything else is refused in one line.
 */
import type { ParamsOf2 } from '@manifest/core';

/** The lengths a publication may default to, by the word the command line takes. */
export const LENGTHS = { '1d': 86_400, '1w': 604_800, '1m': 2_592_000, '1y': 31_536_000 } as const;
type Length = keyof typeof LENGTHS;

/** What an entry's `--expires` stands for: the API's own override. */
export type EntryExpires = NonNullable<ParamsOf2<'edition.prepare'>['expires']>;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/;

/** The time `text` names, as the protocol's Timestamp, or null when it is no date or time. */
function timeOf(text: string): string | null {
  if (!DATE.test(text) && !DATE_TIME.test(text)) return null;
  const date = DATE.test(text) ? `${text}T00:00:00Z` : /(Z|[+-]\d{2}:\d{2})$/.test(text) ? text : `${text}Z`;
  const ms = Date.parse(date);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export const REFUSED = '--expires is 1d, 1w, 1m, 1y, never, or a date such as 2027-05-03 or 2027-05-03T10:00:00Z.';
export const REFUSED_DEFAULT = '--expires is 1d, 1w, 1m, 1y or never.';

/** The override for one entry, or null when `text` is none of the choices. */
export function entryExpires(text: string): EntryExpires | null {
  if (text === 'never') return { kind: 'never' };
  if (Object.hasOwn(LENGTHS, text)) return { kind: 'after', seconds: LENGTHS[text as Length] };
  const at = timeOf(text);
  return at === null ? null : { kind: 'at', at };
}

/** A publication's default: a length in seconds, null for forever, or undefined when `text` is none of the choices. */
export function defaultExpiry(text: string): (typeof LENGTHS)[Length] | null | undefined {
  if (text === 'never') return null;
  return Object.hasOwn(LENGTHS, text) ? LENGTHS[text as Length] : undefined;
}

/** `2027-05-03T10:00:00.000Z` as `2027-05-03T10:00:00Z`: the one line shown for an expiry. */
export const shown = (timestamp: string) => timestamp.replace(/\.000Z$/, 'Z');
