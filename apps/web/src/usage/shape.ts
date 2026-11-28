// The shapes of a usage report, shared by the Worker's endpoint and the function Studio calls
// (factory/protocol-v2/DESIGN.md section 30). A report is one thing a passkey already signed: the
// head of a publication, the closing of one, or the deletion of the passkey itself. It carries the
// public key and the signature, never the credential id, the publication's or the publisher's id, a
// title, an entry or a link.
import type { ClaimProof, HeadClaim } from '@manifest/protocol/v2';

export const USAGE_PATH = '/usage';

export const USAGE_KINDS = ['passkey_created', 'passkey_deleted', 'publication_created', 'publication_deleted', 'entry_created', 'entry_deleted'] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** A UTC calendar day, `YYYY-MM-DD`. */
export type Day = string;

export const dayOf = (ms: number): Day => new Date(ms).toISOString().slice(0, 10);

/** A P-256 public key's coordinates, unpadded Base64url. */
export interface UsageKey {
  x: string;
  y: string;
}

/** Some entries that expire on one day; `expires` is absent for entries that never expire. Studio's claim: no signature covers it. */
export interface ExpiryLine {
  expires?: Day;
  n: number;
}

interface Signed {
  key: UsageKey;
  /** The proof without its credential id, purpose, commitment and key id: the endpoint derives the last three, and nothing signs the first. */
  proof: ClaimProof;
  /**
   * When the entries this report counts as deleted expire, at most MAX_LINES lines. The endpoint
   * uses as many as it counts, in this order, and counts any more under `unknown`.
   */
  gone: ExpiryLine[];
}

/** A signed head: the publication exists, and when its size is past the one counted, the signature appended one entry. */
export interface HeadReport extends Signed {
  kind: 'head';
  /** The head with its publisher id and publication id folded into `identity` (MP2-211): all a head proof commits to. */
  claim: HeadClaim;
  /** The deleted entry hashes `claim.deleted` names. Absent when the head names none, or more than MAX_DELETED. */
  deleted?: string[];
  /** When the entry this head appended expires: its day, or null for one that never expires. Studio's claim. */
  newest: Day | null;
}

/** A signed close: the publication is deleted, with every entry it still had. */
export interface CloseReport extends Signed {
  kind: 'close';
  /** The publication's identity, the digest a close signs and a head claim carries (MP2-210, MP2-212). */
  identity: string;
}

/** A `publication-close` proof over the signing key's own key id: the passkey is deleted, with every publication it reported. */
export interface AccountReport extends Signed {
  kind: 'account';
}

export type UsageReport = HeadReport | CloseReport | AccountReport;

/** A request body: reports in the order their signatures were made. The endpoint counts all of them or none. */
export interface UsageRequest {
  reports: UsageReport[];
}

/** Reports in one request, lines in one `gone`, hashes in one `deleted`, and the most one line may claim (a head's size bound). */
export const MAX_REPORTS = 3;
export const MAX_LINES = 4;
export const MAX_DELETED = 256;
export const MAX_N = 65_536;
