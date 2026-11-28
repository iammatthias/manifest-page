/**
 * An exclusive lock file that survives the death of its holder. The lock appears complete or not
 * at all: the owner record is written to a private temporary file and hard-linked into place, and
 * linking fails when the lock exists. The record names the holder by process id, process start
 * time and host name.
 *
 * A lock is stale only when its holder provably ended: same host, and the process id is gone or
 * now belongs to a process that started at another time. Recovery runs behind a second, short
 * lock (`.break`) and re-reads the lock inside it, so two processes that both judge it stale
 * remove it once. A lock that cannot be read, or that names another host, is never taken over:
 * it is reported, with the file to remove once no manifest command is running.
 *
 * Why process identity and not a lease with a heartbeat: the command line blocks its event loop
 * while it reads the terminal for an approval and while `security` runs, so a heartbeat would
 * stop and a live holder would lose its lock. A process id with its start time stays true for
 * exactly as long as the holder runs.
 */
import { spawnSync } from 'node:child_process';
import { linkSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { FILE_CAPS, readCappedText } from './files';

type Owner = { pid: number; started: number; host: string; token: string };

/**
 * `release` never throws: the work done under the lock has already committed or failed on its own.
 * A lock file that cannot be removed stays, naming this process, and the next process to find it
 * after this one ends takes it over as stale.
 */
export type Held = { readonly path: string; release(): void };
export type Busy =
  /** A live process holds it, or a process on another host. */
  | { kind: 'held'; path: string; pid: number; host: string }
  /** The lock exists but has no readable owner record, such as one left by an older version. */
  | { kind: 'unreadable'; path: string }
  /** The file system refused the lock file itself. */
  | { kind: 'failed'; path: string; code: string };

/** When this process started, in milliseconds since the epoch. */
const STARTED = Math.round(performance.timeOrigin);
const HOST = hostname();
/** `ps` reports start times to the second; allow for that and for runtime start-up. */
const START_TOLERANCE_MS = 5_000;
/** Breaking a stale lock takes milliseconds; a `.break` file older than this was left by a crash. */
const BREAKER_STALE_MS = 30_000;

const errorCode = (error: unknown) => (typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown');

function readOwner(path: string): Owner | 'absent' | 'unreadable' {
  let text: string;
  try {
    const read = readCappedText(path, FILE_CAPS.lock);
    if (read.kind === 'too-large') return 'unreadable';
    text = read.text;
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? 'absent' : 'unreadable';
  }
  try {
    const owner = JSON.parse(text) as Owner;
    const valid = Number.isSafeInteger(owner.pid) && owner.pid > 0 && Number.isSafeInteger(owner.started) && typeof owner.host === 'string' && typeof owner.token === 'string';
    return valid ? owner : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/** The start time of another process, or null when the platform will not say. */
function startOf(pid: number): number | null {
  const run = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
  if (run.status !== 0) return null;
  const parsed = Date.parse(`${run.stdout.trim()} UTC`);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Recent live verdicts by owner token, so a waiting writer runs `ps` about once a second, not every poll. */
const seenAlive = new Map<string, number>();
const RECHECK_MS = 1_000;

function alive(owner: Owner): boolean {
  const seen = seenAlive.get(owner.token);
  if (seen !== undefined && Date.now() - seen < RECHECK_MS) return true;
  const verdict = isAlive(owner);
  if (verdict) seenAlive.set(owner.token, Date.now());
  else seenAlive.delete(owner.token);
  return verdict;
}

function isAlive(owner: Owner): boolean {
  if (owner.host !== HOST) return true;
  if (owner.pid === process.pid) return owner.started === STARTED || Math.abs(owner.started - STARTED) < START_TOLERANCE_MS;
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if (errorCode(error) === 'ESRCH') return false;
  }
  const started = startOf(owner.pid);
  return started === null || Math.abs(started - owner.started) < START_TOLERANCE_MS;
}

/** Removes a stale lock once, under the `.break` lock. */
function breakStale(path: string, judged: Owner): void {
  const breaker = `${path}.break`;
  try {
    writeFileSync(breaker, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') return;
    try {
      if (Date.now() - statSync(breaker).mtimeMs > BREAKER_STALE_MS) rmSync(breaker, { force: true });
    } catch {}
    return;
  }
  try {
    const current = readOwner(path);
    if (typeof current === 'object' && current.token === judged.token) rmSync(path, { force: true });
  } finally {
    rmSync(breaker, { force: true });
  }
}

/** One attempt: the lock, or why not. A stale lock is removed and the attempt repeated. */
export function tryLock(path: string): Held | Busy {
  const owner: Owner = { pid: process.pid, started: STARTED, host: HOST, token: crypto.randomUUID() };
  const temporary = `${path}.${owner.token}.tmp`;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      writeFileSync(temporary, JSON.stringify(owner), { flag: 'wx', mode: 0o600 });
      try {
        linkSync(temporary, path);
        return {
          path,
          release() {
            const current = readOwner(path);
            try {
              if (typeof current === 'object' && current.token === owner.token) rmSync(path, { force: true });
            } catch {}
          },
        };
      } catch (error) {
        if (errorCode(error) !== 'EEXIST') return { kind: 'failed', path, code: errorCode(error) };
      } finally {
        try {
          unlinkSync(temporary);
        } catch {}
      }
    } catch (error) {
      return { kind: 'failed', path, code: errorCode(error) };
    }
    const holder = readOwner(path);
    if (holder === 'absent') continue;
    if (holder === 'unreadable') return { kind: 'unreadable', path };
    if (alive(holder)) return { kind: 'held', path, pid: holder.pid, host: holder.host };
    breakStale(path, holder);
  }
  return { kind: 'held', path, pid: 0, host: HOST };
}

const isHeld = (result: Held | Busy): result is Held => 'release' in result;

/** Waits up to `waitMs` for the lock, polling without blocking the event loop. */
export async function lock(path: string, waitMs: number): Promise<Held | Busy> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const result = tryLock(path);
    if (isHeld(result) || result.kind !== 'held' || Date.now() >= deadline) return result;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** The same wait for synchronous callers, such as `init`. */
export function lockSync(path: string, waitMs: number): Held | Busy {
  const deadline = Date.now() + waitMs;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const result = tryLock(path);
    if (isHeld(result) || result.kind !== 'held' || Date.now() >= deadline) return result;
    Atomics.wait(pause, 0, 0, 20);
  }
}

export { isHeld };
