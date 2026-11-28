// What Studio calls to report usage (DESIGN.md section 30), from apps/web/src/studio/usage.ts.
//
// A report is something the passkey just signed: a head, a close, or the account deletion. Call
// `reportUsage` once, on the device that made the signature, when the signature is committed.
// Never on sync, merge, restore or import: those sign nothing here. It sends at once and keeps a
// report the endpoint did not answer, so the next call or `flushUsage` sends it first, in order.
import type { AuthorityCertificate } from '@manifest/protocol';
import { closeCommitment, epochZeroHash, headClaim, historyKeys, type Head, type WebAuthnProof2 } from '@manifest/protocol/v2';
import { MAX_DELETED, MAX_LINES, MAX_REPORTS, USAGE_PATH, type ExpiryLine, type UsageReport, type UsageRequest } from './shape';

/** An entry counted as deleted: its signed `expiresAt`, or null when it never expires. Never a time read from this device's clock. */
export type Gone = { expiresAt: string | null };

interface Signature {
  /** The proof the ceremony returned. Its credential id is not sent. */
  proof: WebAuthnProof2;
  /** The key history this browser holds: it names the signing key's public key, and its epoch 0 is part of what a head or a close signs. */
  chain: readonly AuthorityCertificate[];
}

/** What was signed, in the engine's own types. */
export type UsageEvent =
  | (Signature & {
      kind: 'head';
      head: Head;
      /** The deleted entry hashes the head names: empty when it names none. */
      deleted: readonly string[];
      /** The signed `expiresAt` of the entry this head appended; null when that entry never expires or the head appended none. */
      expiresAt: string | null;
      /** The entries whose deletion this head signs for the first time. */
      gone: readonly Gone[];
    })
  /** `gone`: the entries the publication still had. */
  | (Signature & { kind: 'close'; publicationId: string; gone: readonly Gone[] })
  /** A `publication-close` proof over the signing key's own key id. `gone`: the entries of every publication still open. */
  | (Signature & { kind: 'account'; gone: readonly Gone[] });

const dayOfExpiry = (expiresAt: string | null) => (expiresAt ? expiresAt.slice(0, 10) : null);

/** The expiry days of some entries as lines, the most common days first, MAX_LINES at most. The endpoint counts the rest under `unknown`. */
function goneLines(gone: readonly Gone[]): ExpiryLine[] {
  const days = new Map<string | null, number>();
  for (const entry of gone) days.set(dayOfExpiry(entry.expiresAt), (days.get(dayOfExpiry(entry.expiresAt)) ?? 0) + 1);
  return [...days]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_LINES)
    .map(([expires, n]) => ({ ...(expires ? { expires } : {}), n }));
}

/**
 * The report for an event: the public key from the key history, the proof without its credential
 * id, and the head as a claim, in which one digest stands for the publication id and the publisher id.
 */
export async function reportOf(event: UsageEvent): Promise<UsageReport> {
  const signer = historyKeys(event.chain as AuthorityCertificate[]).find((key) => key.keyId === event.proof.keyId);
  if (!signer) throw new Error('the key history does not name the signing key');
  const { nonce, clientDataJSON, authenticatorData, signature } = event.proof;
  const signed = { key: { x: signer.publicKey.x, y: signer.publicKey.y }, proof: { nonce, clientDataJSON, authenticatorData, signature }, gone: goneLines(event.gone) };
  if (event.kind === 'close') return { kind: 'close', identity: await closeCommitment(event.chain, event.publicationId), ...signed };
  if (event.kind === 'account') return { kind: 'account', ...signed };
  const listed = event.deleted.length > 0 && event.deleted.length <= MAX_DELETED;
  return { kind: 'head', claim: await headClaim(await epochZeroHash(event.chain), event.head), ...(listed ? { deleted: [...event.deleted] } : {}), newest: dayOfExpiry(event.expiresAt), ...signed };
}

/**
 * localStorage, one queue per account (DESIGN 33.7, L3), keyed by project id: reports the endpoint has
 * not answered, oldest first (JSON). A request is built from one account's queue only, so no request
 * carries two accounts' keys (33.8). Studio removes an account's queue with the account.
 */
export const USAGE_QUEUE_PREFIX = 'manifest.studio.usage-queue.';
export const usageQueueKey = (projectId: string): string => USAGE_QUEUE_PREFIX + projectId;
/** The one queue of the builds before DESIGN 33, moved to the one account at the first load or dropped (accounts.ts `firstLoad`). */
export const USAGE_QUEUE_KEY = 'manifest.studio.usage-queue';
/** The most reports kept. Beyond it the oldest is dropped, which costs one entry in the counts. */
export const MAX_QUEUED = 32;
/** A request with keepalive may not be larger than this, so a larger one goes without it. */
const KEEPALIVE_BYTES = 60_000;

/** How long one request may take. A request that has not answered by then counts as not answered, so the next report is never held behind it. */
export const SEND_TIMEOUT_MS = 10_000;

/** What sending needs, so a test can pass its own. */
export interface UsageDeps {
  /** Null where the browser blocks storage: reports are then sent once and not kept. */
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** The account's queue (`usageQueueKey`). */
  queue: string;
  fetch: typeof fetch;
  /** SEND_TIMEOUT_MS unless a test passes its own. */
  timeoutMs?: number;
}

/** The browser's storage and fetch, for the queue of the account `projectId`. */
export function accountUsage(projectId: string): UsageDeps {
  let storage: Storage | null = null;
  try {
    storage = globalThis.localStorage ?? null;
  } catch {}
  return { storage, queue: usageQueueKey(projectId), fetch: (input, init) => globalThis.fetch(input, init) };
}

function readQueue({ storage, queue }: Pick<UsageDeps, 'storage' | 'queue'>): UsageReport[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(queue) ?? '[]');
    return Array.isArray(parsed) ? (parsed as UsageReport[]) : [];
  } catch {
    return [];
  }
}

/** The reports waiting in this account's queue, to send from memory once the queue's key is gone (an account's deletion). */
export const waitingReports = (deps: Pick<UsageDeps, 'storage' | 'queue'>): UsageReport[] => readQueue(deps);

/** Per storage, the queues removed for good in this page (an account's removal or deletion), or every queue (Remove everything). */
const removed = new WeakMap<object, Set<string> | 'all'>();

/**
 * Called when Studio removes a queue's key for good, one account's (`queue`) or every one ('all'):
 * from here nothing in this page writes that key again, whatever send is still running. A send
 * already made may still be answered; its reports are in memory only.
 */
export function sealUsageQueue(storage: object | null, queue: string | 'all'): void {
  if (!storage) return;
  const before = removed.get(storage);
  if (queue === 'all' || before === 'all') return void removed.set(storage, 'all');
  removed.set(storage, new Set([...(before ?? []), queue]));
}

function writeQueue({ storage, queue }: Pick<UsageDeps, 'storage' | 'queue'>, reports: readonly UsageReport[]): void {
  const sealed = storage ? removed.get(storage) : undefined;
  if (sealed === 'all' || sealed?.has(queue)) return;
  try {
    if (reports.length === 0) storage?.removeItem(queue);
    else storage?.setItem(queue, JSON.stringify(reports.slice(-MAX_QUEUED)));
  } catch {}
}

/** Forgets every report of this account not yet answered. */
export function clearUsageQueue(deps: Pick<UsageDeps, 'storage' | 'queue'>): void {
  writeQueue(deps, []);
}

/** 'taken': answered 204. 'refused': the endpoint will never take it (a shape or a signature it refuses). 'later': offline, limited or a server fault. */
async function send(reports: readonly UsageReport[], deps: Pick<UsageDeps, 'fetch' | 'timeoutMs'>): Promise<'taken' | 'refused' | 'later'> {
  const body = JSON.stringify({ reports: [...reports] } satisfies UsageRequest);
  // The request is aborted at the timeout, and the wait ends there even if the abort is ignored.
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'later'>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve('later');
    }, deps.timeoutMs ?? SEND_TIMEOUT_MS);
  });
  const answered = (async () => {
    try {
      const { status } = await deps.fetch(USAGE_PATH, { method: 'POST', credentials: 'omit', keepalive: body.length < KEEPALIVE_BYTES, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body, signal: abort.signal });
      return status === 204 ? 'taken' : status === 400 || status === 401 || status === 413 ? 'refused' : 'later';
    } catch {
      return 'later';
    }
  })();
  try {
    return await Promise.race([answered, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends one report once, alone, and keeps it nowhere: not in the queue, and not behind a send
 * already running. For the account deletion, whose proof must not outlive the page. It never rejects.
 */
export function sendUsageOnce(report: UsageReport, deps: Pick<UsageDeps, 'fetch' | 'timeoutMs'> = { fetch: (input, init) => globalThis.fetch(input, init) }): Promise<void> {
  return send([report], deps).then(
    () => {},
    () => {},
  );
}

let sending: Promise<void> = Promise.resolve();

/**
 * Sends what is waiting, oldest first, MAX_REPORTS to a request, and stops at the first request
 * the endpoint does not answer. A refused request counts none of its reports, so they go again one
 * at a time and only the refused one is dropped. Call it after a login, for that account only. One
 * send runs at a time. It never rejects.
 */
export function flushUsage(deps: UsageDeps, fresh: readonly UsageReport[] = []): Promise<void> {
  sending = sending
    .then(async () => {
      const queue = [...readQueue(deps), ...fresh].slice(-MAX_QUEUED);
      writeQueue(deps, queue);
      let together = MAX_REPORTS;
      while (queue.length > 0) {
        const sent = Math.min(together, queue.length);
        const answer = await send(queue.slice(0, sent), deps);
        if (answer === 'later') return;
        if (answer === 'refused' && sent > 1) {
          together = 1;
          continue;
        }
        queue.splice(0, sent);
        writeQueue(deps, queue);
      }
    })
    .catch(() => {});
  return sending;
}

/**
 * Reports one signature and forgets it once the endpoint answers. It never throws and never
 * rejects, and nothing it does can be seen by the caller: offline, a refusal and a server error
 * all look the same, which is nothing. The answer says nothing about what was counted.
 */
export function reportUsage(event: UsageEvent, deps: UsageDeps): Promise<void> {
  return reportOf(event)
    .then((report) => flushUsage(deps, [report]))
    .catch(() => {});
}
