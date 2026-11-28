/**
 * What a reader may do with one publication's head (DESIGN 32.1, 32.4). `proven`: its passkey proof is
 * held and counts. `vouched`: no proof is held, and a session a passkey authorized said the passkey
 * signed this head. `unsigned`: neither. It is judged at each use, never stored, so reading a
 * retirement lowers it with no separate step.
 */

/** What standing is judged against: the key ids active in the last epoch of the key history held. */
export type History = { readonly active: readonly string[] };

/**
 * The word a head came on (MP2-222, 32.19): every passkey whose value stood behind it on its way
 * here, the passkey it was read from included.
 */
export type Vouched = { readonly keys: readonly string[] };

export type Standing = 'proven' | 'vouched' | 'unsigned';

/** The head as a log holds it: its proof, and the vouch it was taken under. */
export type HeldStanding = { readonly proof: { readonly keyId: string } | null; readonly vouched: Vouched | null };

/** Whether a vouch counts: every key in it is still active. */
export const vouchCounts = (vouched: Vouched | null, history: History): vouched is Vouched => vouched !== null && vouched.keys.length > 0 && vouched.keys.every((k) => history.active.includes(k));

export const standingOf = (log: HeldStanding, history: History): Standing =>
  log.proof !== null && history.active.includes(log.proof.keyId) ? 'proven' : vouchCounts(log.vouched, history) ? 'vouched' : 'unsigned';

/**
 * How one head goes into a value this browser writes (32.4, "What a writer writes").
 * `signing`: the ceremony about to be made signs it, so the passkey being written vouches. `held`:
 * as this browser holds it.
 */
export type WrittenHead = { kind: 'signing'; signer: string } | { kind: 'held'; log: HeldStanding };

/**
 * The `vouchers` member for one head: indices into `history.active`, strictly ascending, or null.
 * A list comes from two places only: the head this ceremony signs, and a vouch this browser holds
 * that still counts. Everything else is null, so no write raises a head's standing.
 */
export function vouchersFor(head: WrittenHead, history: History): number[] | null {
  const indices = (keys: readonly string[]) => [...new Set(keys.map((k) => history.active.indexOf(k)))].sort((a, b) => a - b);
  if (head.kind === 'signing') return history.active.includes(head.signer) ? indices([head.signer]) : null;
  return standingOf(head.log, history) === 'vouched' ? indices(head.log.vouched!.keys) : null;
}

/** What a reader keeps for a head taken vouched from a vouched value: the listed keys with the key of the passkey the value was read from. */
export const vouchedFrom = (vouchers: readonly string[], readFrom: string): Vouched => ({ keys: [...new Set([...vouchers, readFrom])] });
