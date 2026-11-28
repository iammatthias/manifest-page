// Persistent storage and storage pressure (MP-ARC-009, MP-DAT-006). Studio asks the browser to keep
// its data once the writer has saved real work, says plainly what the browser answered, and warns
// before the storage quota runs out. Browser storage is never described as a backup.
import { PERSISTENCE_ANSWER } from './local-keys';

/** What the browser answered. `unsupported` when it has no persistence API or the call failed. */
export type PersistenceResult = 'granted' | 'denied' | 'unsupported';

/** The parts of `navigator.storage` used here, so tests can pass their own. */
export interface StorageApi {
  persisted?(): Promise<boolean>;
  persist?(): Promise<boolean>;
  estimate?(): Promise<{ usage?: number; quota?: number }>;
}

/** Work that is worth keeping: a publisher, a saved draft with text, or a published edition. */
export type Work = { kind: 'publisher-created' } | { kind: 'draft-saved'; hasText: boolean } | { kind: 'edition-published' };

/** Ask once per page load, and only after meaningful work. */
export function shouldRequestPersistence(work: Work, alreadyAsked: boolean): boolean {
  if (alreadyAsked) return false;
  return work.kind !== 'draft-saved' || work.hasText;
}

export async function requestPersistentStorage(storage: StorageApi | undefined = globalThis.navigator?.storage): Promise<PersistenceResult> {
  if (!storage?.persist) return 'unsupported';
  try {
    if (storage.persisted && (await storage.persisted())) return 'granted';
    return (await storage.persist()) ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

export function persistenceMessage(result: PersistenceResult): string {
  switch (result) {
    case 'granted':
      return 'This browser keeps drafts until its site data is cleared.';
    case 'denied':
    case 'unsupported':
      return 'This browser may delete drafts.';
  }
}

export type StoragePressure =
  | { kind: 'unknown' }
  | { kind: 'ok' | 'low' | 'critical'; usage: number; quota: number };

const MIB = 1024 * 1024;

/** `low` at 80 % of the quota or under 50 MiB free; `critical` at 95 % or under 10 MiB free. */
export function pressureOf(estimate: { usage?: number; quota?: number } | undefined): StoragePressure {
  const usage = estimate?.usage;
  const quota = estimate?.quota;
  if (usage === undefined || !quota) return { kind: 'unknown' };
  const free = quota - usage;
  const share = usage / quota;
  const kind = share >= 0.95 || free < 10 * MIB ? 'critical' : share >= 0.8 || free < 50 * MIB ? 'low' : 'ok';
  return { kind, usage, quota };
}

export async function storagePressure(storage: StorageApi | undefined = globalThis.navigator?.storage): Promise<StoragePressure> {
  if (!storage?.estimate) return { kind: 'unknown' };
  try {
    return pressureOf(await storage.estimate());
  } catch {
    return { kind: 'unknown' };
  }
}

const megabytes = (bytes: number) => `${(bytes / MIB).toFixed(bytes < 10 * MIB ? 1 : 0)} MB`;

/** The warning for a pressure, or null when there is nothing to say. */
export function pressureMessage(pressure: StoragePressure): string | null {
  if (pressure.kind !== 'low' && pressure.kind !== 'critical') return null;
  return pressure.kind === 'critical' ? 'Storage is nearly full. New saves may fail.' : `Storage is running low: ${megabytes(pressure.usage)} of ${megabytes(pressure.quota)} used.`;
}

// The page side: Studio calls `keepWork` after meaningful work. It asks for persistent storage once
// per page load and keeps the answer and the storage pressure for the shelf, which shows them next
// to the custody line. Nothing here is shown over the writing.

let asked = false;
let answer: PersistenceResult | null = null;
let pressure: StoragePressure = { kind: 'unknown' };
let lastPressureCheck = 0;
const PRESSURE_CHECK_MS = 30_000;
const ANSWER_KEY = PERSISTENCE_ANSWER;

export async function keepWork(work: Work): Promise<PersistenceResult | null> {
  let result: PersistenceResult | null = null;
  if (shouldRequestPersistence(work, asked)) {
    asked = true;
    result = await requestPersistentStorage();
    answer = result;
    try {
      localStorage.setItem(ANSWER_KEY, result);
    } catch {}
  }
  if (Date.now() - lastPressureCheck >= PRESSURE_CHECK_MS) {
    lastPressureCheck = Date.now();
    pressure = await storagePressure();
  }
  return result;
}

/** A line home shows beside "Back up". `urgent`: saves will fail without action (storage nearly full), so the account button shows its dot. */
export type StorageNote = { text: string; urgent: boolean };

/**
 * What home says about storage: that the browser did not grant persistent storage (a plain line),
 * and that space runs low (urgent only when it is nearly full).
 */
export async function storageNotes(storage: StorageApi | undefined = globalThis.navigator?.storage): Promise<StorageNote[]> {
  let known = answer;
  if (!known) {
    try {
      const stored = localStorage.getItem(ANSWER_KEY);
      if (stored === 'granted' || stored === 'denied' || stored === 'unsupported') known = stored;
    } catch {}
  }
  if (known && known !== 'granted' && storage?.persisted && (await storage.persisted().catch(() => false))) known = 'granted';
  const notes: StorageNote[] = [];
  if (known && known !== 'granted') notes.push({ text: persistenceMessage(known), urgent: false });
  const now = pressure.kind === 'unknown' ? await storagePressure(storage) : pressure;
  const warning = pressureMessage(now);
  if (warning) notes.push({ text: warning, urgent: now.kind === 'critical' });
  return notes;
}
