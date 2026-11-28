/**
 * Entry expiry (DESIGN.md MP2-153 and MP2-156). An edition may carry one signed time, `expiresAt`.
 * After it the link stops opening, and the entry later leaves the author's stores. The verifier is
 * given the time (`now`, epoch milliseconds); nothing in the protocol package reads a clock.
 */
import type { Timestamp } from '../records';

/** A verifier shows an entry until now > expiresAt + this many seconds, so an ordinary clock error never hides one early. */
export const EXPIRY_ALLOWANCE_SECONDS = 300;

/**
 * A device removes an entry's content from its own stores once its clock reads at least
 * expiresAt + this many seconds (24 hours), which absorbs an ordinary clock error. Used by core's store.
 */
export const PRUNE_AFTER_SECONDS = 86_400;

/** The durations a publication's `expiry` setting may take (MP2-153): one day, week, month (30 days) and year (365 days). */
export const EXPIRY_CHOICES = [86_400, 604_800, 2_592_000, 31_536_000] as const;
export type ExpirySeconds = (typeof EXPIRY_CHOICES)[number];

/**
 * MP2-156: an entry is expired when `now` is more than the allowance past its `expiresAt`. At
 * exactly expiresAt + 300 s it is not. An entry with no `expiresAt` never expires.
 */
export function isExpired(expiresAt: Timestamp | null | undefined, now: number): boolean {
  return expiresAt !== null && expiresAt !== undefined && now > Date.parse(expiresAt) + EXPIRY_ALLOWANCE_SECONDS * 1000;
}
