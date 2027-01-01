// DESIGN 33: several accounts in one browser. An account is one local project holding one publisher.
// This file holds what this browser keeps for each account (33.1), when an account is idle or locked
// (33.6), what removing one account takes (33.7), and the first load of this build (33.11). It is on
// the writing page, so it stays small: which account a login opens is login.ts, which only the gate loads.
// No DOM global is read at the top level, so the unit tests import it under Bun.
import { USAGE_QUEUE_KEY, USAGE_QUEUE_PREFIX } from '../usage/report';
import { ACCOUNT_PREFIX, CREDENTIAL_PREFIXES, LAST_DRAFT, LAST_DRAFT_PREFIX, LAST_PUBLICATION, LAST_PUBLICATION_PREFIX, LEGACY_KEYS, LOCKS_PREFIX, PROJECT_PREFIXES, studioStorage } from './local-keys';
import { READ_AWAY_MS, sessions } from './session';
import { forgetVerdicts } from './verdicts';

// ---- 33.1: what this browser keeps for each passkey and each account ----

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/**
 * Per project id (ACCOUNT_PREFIX): when the account last had trusted input here or a login. `name`: the
 * publisher's name typed in this browser (33.5), which a passkey added here takes. It never comes from a
 * file, a value, a link or a script. The last Lock is in a key of its own (`lockCount`).
 */
export type AccountNote = { active: number; name?: string };
/** sessionStorage: the one account this tab is logged into, and that account's lock count at the login (R1, N5). */
export const LOGIN = 'manifest.studio.login';
/** `untracked`: this browser would not keep the account's note, so no other tab can lock it and idle is not counted (a stated limit). */
export type Login = { projectId: string; locks: number; untracked?: true };

function readJson<T>(storage: Pick<Storage, 'getItem'> | null, key: string): T | null {
  try {
    return JSON.parse(storage?.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
function writeJson(storage: Pick<Storage, 'setItem'> | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {}
}

export const accountNote = (storage: Store | null, projectId: string): AccountNote => ({ active: 0, ...readJson<AccountNote>(storage, ACCOUNT_PREFIX + projectId) });

/**
 * Per project id (LOCKS_PREFIX): the account's last Lock, a count that only rises (33.6, N5). Only
 * `raiseLock` writes its key, so no tab's write of the note, made from a copy that has not seen another
 * tab's Lock yet, can carry an older count back (build review 33b F5). The builds before kept it in the
 * note: the higher of the two counts.
 */
export function lockCount(storage: Store | null, projectId: string): number {
  let own: number;
  try {
    own = Number(storage?.getItem(LOCKS_PREFIX + projectId) ?? 0);
  } catch {
    own = 0;
  }
  return Math.max(Number.isFinite(own) ? own : 0, readJson<{ locks?: number }>(storage, ACCOUNT_PREFIX + projectId)?.locks ?? 0);
}

/** How often trusted input moves the stored last activity: so the last input is less than this after the time stored. */
const ACTIVE_STEP_MS = 60_000;

/** Trusted input in a tab showing the account, or its login: the last activity moves, at most once a minute but for a login. */
export function noteActive(storage: Store | null, projectId: string, now: number, login = false): void {
  const note = accountNote(storage, projectId);
  if (login || now - note.active >= ACTIVE_STEP_MS) writeJson(storage, ACCOUNT_PREFIX + projectId, { ...note, active: now });
}

/** Lock, a switch, or the first tab that finds the account idle: the count rises, so every tab whose login saw a lower one leaves. */
export function raiseLock(storage: Store | null, projectId: string): void {
  writeJson(storage, LOCKS_PREFIX + projectId, lockCount(storage, projectId) + 1);
}

export const loginOf = (session: Store | null): Login | null => readJson<Login>(session, LOGIN);

/** Lock, a switch, a removal or an idle account: this tab is logged into none. */
export function clearLogin(session: Store | null): void {
  try {
    session?.removeItem(LOGIN);
  } catch {}
}

/** The publisher's name this browser knows for the account, or null (33.5). */
export const accountName = (storage: Store | null, projectId: string): string | null => accountNote(storage, projectId).name ?? null;

/** A name typed here for the account: at the creation that founded it, at a passkey's add, or by Rename. */
export function nameAccount(storage: Store | null, projectId: string, name: string): void {
  writeJson(storage, ACCOUNT_PREFIX + projectId, { ...accountNote(storage, projectId), name });
}

/** A login in this tab: its one flag, by project id (R1; a project id is never reused, so a stale flag never matches), and the account's last activity. */
export function markLogin(session: Store | null, storage: Store | null, projectId: string, now: number): void {
  const locks = lockCount(storage, projectId);
  noteActive(storage, projectId, now, true);
  const untracked = readJson<AccountNote>(storage, ACCOUNT_PREFIX + projectId) === null;
  writeJson(session, LOGIN, untracked ? { projectId, locks, untracked: true } : { projectId, locks });
}

/**
 * Lock (33.6, R1): the account's session ends in every tab, its last Lock rises so every tab showing
 * it leaves, and this tab is logged into none. The caller reloads into the gate, or a switch reads at once.
 */
export async function lockAccount(projectId: string): Promise<void> {
  raiseLock(studioStorage(), projectId);
  try {
    globalThis.sessionStorage?.removeItem(LOGIN);
  } catch {}
  forgetVerdicts();
  await sessions().end(projectId).catch(() => {});
}

/**
 * 33.6, R4 and N5: a check of the account this tab is logged into, at every trusted input, on
 * `visibilitychange`, `pageshow` and `storage`, once a minute while visible, and before every bridge
 * call and prompt. `idle`: 30 minutes with no input in any tab of it; the first tab to find it raises
 * its last Lock. `locked`: a Lock, a switch or an idle check elsewhere since this tab's login. Either
 * way the caller saves the open draft and reloads into the gate.
 */
export function checkAccount(storage: Store | null, login: Login, now: number): 'open' | 'idle' | 'locked' {
  // A login always writes the account's note (markLogin), and only removing the account takes it: gone, the account is.
  if (readJson<AccountNote>(storage, ACCOUNT_PREFIX + login.projectId) === null) return login.untracked ? 'open' : 'locked';
  if (lockCount(storage, login.projectId) > login.locks) return 'locked';
  // Input in the minute after the stored time is not written, so the limit counts from the end of that minute: never early, at most a minute late.
  if (now - accountNote(storage, login.projectId).active < READ_AWAY_MS + ACTIVE_STEP_MS) return 'open';
  raiseLock(storage, login.projectId);
  return 'idle';
}

const keysOf = (storage: Store): string[] => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key): key is string => key !== null);

/**
 * 33.7: the localStorage keys removing one account takes. Every per-credential key whose credential no
 * remaining account names (`named`: the credential ids of every other account's selected chain, every
 * epoch), so the account's passkeys of every epoch and any creation never saved go; and the account's
 * own keys. `named` null (the other accounts could not be read): no per-credential key goes. Another
 * account's keys stay byte for byte. Returns the keys removed.
 */
export function sweepAccount(storage: Store, projectId: string, named: ReadonlySet<string> | null): string[] {
  const removed = keysOf(storage).filter((key) => {
    if (PROJECT_PREFIXES.some((prefix) => key === prefix + projectId || key.startsWith(`${prefix}${projectId}.`))) return true;
    const prefix = CREDENTIAL_PREFIXES.find((p) => key.startsWith(p));
    return prefix !== undefined && named !== null && !named.has(key.slice(prefix.length));
  });
  for (const key of removed) storage.removeItem(key);
  return removed;
}

/**
 * 33.11, at every load before the gate: the keys the builds before this one kept once per browser go
 * to the one account when the browser holds exactly one, and are dropped otherwise; and a usage queue
 * whose project is gone (a removal in a tab that closed before its sends answered) is dropped, so no
 * account's reports stay behind it (L3, `stray-queue`). `projects`: every project here; `accounts`: those with a publisher.
 */
export function firstLoad(storage: Store | null, projects: readonly string[], accounts: readonly string[]): void {
  if (!storage) return;
  try {
    const moved: Record<string, string> = { [LAST_DRAFT]: LAST_DRAFT_PREFIX, [LAST_PUBLICATION]: LAST_PUBLICATION_PREFIX, [USAGE_QUEUE_KEY]: USAGE_QUEUE_PREFIX };
    for (const legacy of LEGACY_KEYS) {
      const value = storage.getItem(legacy);
      if (value === null) continue;
      const to = moved[legacy];
      if (to && accounts.length === 1 && storage.getItem(to + accounts[0]) === null) storage.setItem(to + accounts[0], value);
      storage.removeItem(legacy);
    }
    for (const key of keysOf(storage)) if (key.startsWith(USAGE_QUEUE_PREFIX) && !projects.includes(key.slice(USAGE_QUEUE_PREFIX.length))) storage.removeItem(key);
  } catch {}
}
