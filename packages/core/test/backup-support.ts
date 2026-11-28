// SYNTHETIC passkeys: see software-authenticator.ts and v2/support.ts.
// Helpers for the restore tests that save the release review's backup findings (B1 to B6).
import type { StudioStore } from '@manifest/adapters-browser';
import { canonicalize, gzip, type JsonValue } from '@manifest/protocol';
import { IDBFactory } from 'fake-indexeddb';
import { backupChecksum, BACKUP_HEADER_2, gunzipBackup, inventoryOf, parseBackupJson, withHeader, type ProjectBackup, type ProjectBackupBody2 } from '../src/backup/format';
import { over, revisionOf, type Caller } from './custody-world';
import { PROFILE } from './software-authenticator';
import { openV2, over2, type Browser2, type World2 } from './v2/support';

type Clock = Pick<World2, 'now' | 'random' | 'deps'>;

/** The version 2 calls on `store` for one project. */
export const sideOf = (w: Clock, store: StudioStore, projectId: string): Browser2 =>
  over2(store, { profile: PROFILE, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, now: w.now, random: w.random, ...(w.deps.pointerBudget ? { pointerBudget: w.deps.pointerBudget } : {}) }, projectId);

/** A fresh browser with the version 2 stores, sharing the world's clock and passkeys. */
export async function freshV2(w: Clock) {
  const store = await openV2(new IDBFactory(), w.now);
  return { store, caller: over(store, { ...w.deps, format: 2 }), side: (projectId: string) => sideOf(w, store, projectId) };
}

export const decodeBackup = async (file: { bytes: string }) => structuredClone(parseBackupJson(await gunzipBackup(Buffer.from(file.bytes, 'base64url')))) as ProjectBackup;

/** An edited format 2 backup, its inventory and checksum resealed as a forger would, as import bytes. */
export async function resealed(file: { bytes: string }, edit: (body: ProjectBackupBody2) => void | Promise<void>): Promise<string> {
  const backup = await decodeBackup(file);
  await edit(backup.body as ProjectBackupBody2);
  const { inventory: _, ...rest } = backup.body;
  backup.body.inventory = (await inventoryOf(rest)) as never;
  backup.checksum = await backupChecksum(backup.body);
  return Buffer.from(withHeader(await gzip(new TextEncoder().encode(canonicalize(backup as unknown as JsonValue))), BACKUP_HEADER_2)).toString('base64url');
}

/** Preview, then apply with the preview's digest, as a merge into `projectId`. A refusal at either step is returned, never thrown. */
export async function mergeFile(b: Caller, bytes: string, projectId: string) {
  const preview = await b.call('project.import', { bytes, mode: 'preview', destinationProjectId: projectId, expectedRevision: await revisionOf(b, projectId), previewDigest: null, strategy: 'merge' });
  if (!preview.ok || preview.data.mode !== 'preview') return { preview, apply: null };
  const apply = await b.call('project.import', { bytes, mode: 'apply', destinationProjectId: projectId, expectedRevision: await revisionOf(b, projectId), previewDigest: preview.data.summary.previewDigest, strategy: 'merge' });
  return { preview, apply };
}
