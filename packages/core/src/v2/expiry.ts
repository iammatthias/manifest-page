/**
 * Entry expiry in core (DESIGN.md MP2-153, 24.8). An edition may carry one signed time, `expiresAt`.
 * After it the link stops opening, and each device drops the entry's content from its own stores and
 * from the value it offers the passkey, deciding by its own clock alone (see `standing`).
 */
import type { Timestamp } from '@manifest/protocol';
import { PRUNE_AFTER_SECONDS, type ExpirySeconds } from '@manifest/protocol/v2';
import { unwrap } from '../boundary';
import { fail } from '../envelope';
import type { LogRow, ProjectLogPort } from '../ports/log';
import type { HashedRecord } from '../ports/store';

/** How long one entry lasts (MP2-153): the publication's default, forever, a length, or an exact time. */
export type Expires = { kind: 'default' } | { kind: 'never' } | { kind: 'after'; seconds: ExpirySeconds } | { kind: 'at'; at: Timestamp };

/**
 * The `expiresAt` of an entry created at `createdAt`: absent for forever, else a time strictly after
 * it. An exact time that is not after `createdAt` is refused here, before anything is frozen.
 */
export function expiresAtOf(expires: Expires | undefined, byDefault: ExpirySeconds | undefined, createdAt: Timestamp): Timestamp | null {
  const choice = expires ?? { kind: 'default' };
  const seconds = choice.kind === 'default' ? byDefault : choice.kind === 'after' ? choice.seconds : undefined;
  if (choice.kind === 'never' || (choice.kind === 'default' && seconds === undefined)) return null;
  if (choice.kind === 'at') {
    if (!(Date.parse(choice.at) > Date.parse(createdAt))) {
      return fail('INVALID_ARGUMENT', 'An issue has to expire after it is made.', { fieldPath: '/params/expires/at', diagnosticCode: 'expires-not-after-created' });
    }
    return choice.at;
  }
  return new Date(Date.parse(createdAt) + seconds! * 1000).toISOString();
}

// ---- What a device's own clock says (24.8 "Clock rule") ----

/**
 * Where an entry stands on this device's clock, and only on it (signed times are not used: each is
 * only the clock of whichever device signed it). `live`: the clock reads earlier than expiresAt, or
 * the entry has none. `lapsed`: expiresAt has passed, the 24 hours that absorb an ordinary clock
 * error have not. `prunable`: the clock reads at least expiresAt + 24 hours.
 */
export type Standing = 'live' | 'lapsed' | 'prunable';

export function standing(expiresAt: Timestamp | undefined, nowMs: number): Standing {
  if (expiresAt === undefined) return 'live';
  const at = Date.parse(expiresAt);
  return nowMs >= at + PRUNE_AFTER_SECONDS * 1000 ? 'prunable' : nowMs >= at ? 'lapsed' : 'live';
}

/** Whether this browser no longer holds the row's entry: it expired (`pruned`) or its author deleted it (`deleted`). */
export const isPruned = (row: Pick<LogRow, 'content'>) => row.content !== undefined;
export const isDeleted = (row: Pick<LogRow, 'content'>) => row.content === 'deleted';

/**
 * Which rows a sweep drops. `clock`: those this device's clock reads `prunable` (24.8 bullet 1).
 * `stubs`: those a value just read listed as expired, once this device's clock has reached their
 * expiresAt (bullet 4); before it the device keeps its copy (bullet 3).
 */
export type PruneRule = { kind: 'clock' } | { kind: 'stubs'; hashes: ReadonlySet<string> };

/**
 * Drops the content of every entry the rule names, in every log, through the store's one
 * transaction per publication. Idempotent. The clock is read once, and only when some row holds an
 * expiresAt, so a project with no expiring entry never reads it here. It writes no identity row and
 * moves no project revision (ports/log.ts pruneEditions): it never makes a signature or a
 * preparation stale, and it never costs a prompt. Returns how many editions it dropped.
 */
export async function pruneExpired(log: ProjectLogPort, now: () => string, rule: PruneRule = { kind: 'clock' }): Promise<number> {
  let nowMs: number | null = null;
  const clock = () => (nowMs ??= Date.parse(now()));
  let dropped = 0;
  for (const state of unwrap(await log.listLogs())) {
    const { publicationId, size } = state.continuation.head;
    // The store keeps a lower bound on the soonest expiry, so a log with nothing due reads no row (publishing stays bounded by the passkey).
    const earliest = unwrap(await log.earliestExpiry(publicationId));
    if (earliest === null) continue;
    const reached = standing(earliest, clock());
    if (rule.kind === 'clock' ? reached !== 'prunable' : reached === 'live') continue;
    const rows = unwrap(await log.readRows(publicationId, 1, size));
    const due = rows.filter((row) => {
      if (isPruned(row) || row.expiresAt === undefined) return false;
      if (rule.kind === 'stubs') return rule.hashes.has(row.editionHash) && standing(row.expiresAt, clock()) !== 'live';
      return standing(row.expiresAt, clock()) === 'prunable';
    });
    // Even with nothing due the store recomputes its bound, which was too early.
    dropped += unwrap(await log.pruneEditions({ publicationId, editions: due.map(({ sequence, editionHash }) => ({ sequence, editionHash })) })).rows;
  }
  return dropped;
}

// ---- Not storing again what this device dropped ----

/** The records an edition names besides itself and its publication record. */
const contentOf = (edition: unknown): string[] => {
  const { documentHash, sourceHash, assetHashes } = edition as { documentHash?: unknown; sourceHash?: unknown; assetHashes?: unknown };
  return [documentHash, sourceHash, ...(Array.isArray(assetHashes) ? assetHashes : [])].filter((h): h is string => typeof h === 'string');
};

/**
 * `records` without the editions in `pruned` and the documents, sources and images only they name:
 * this browser dropped those after they expired, and another browser's value carrying them live
 * must not store them again. `named` are hashes something else keeps (a draft's images, a snapshot's records).
 */
export function withoutPruned(records: readonly HashedRecord[], pruned: ReadonlySet<string>, named: ReadonlySet<string> = new Set()): HashedRecord[] {
  if (pruned.size === 0) return [...records];
  const editions = records.filter((r) => r.record.kind === 'edition');
  const kept = new Set([...named, ...editions.filter((r) => !pruned.has(r.hash)).flatMap((r) => contentOf(r.record))]);
  const dropped = new Set(editions.filter((r) => pruned.has(r.hash)).flatMap((r) => contentOf(r.record)));
  return records.filter((r) => !pruned.has(r.hash) && !(dropped.has(r.hash) && !kept.has(r.hash)));
}

