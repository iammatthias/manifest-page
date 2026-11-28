// DESIGN 33.7: removing one account of several from this browser ("Remove from this browser" in the
// account menu, and Delete account after its prompt). The last account goes with everything instead
// (forget.ts `forgetEverything`). Only the removal dialogs load this file.
import type { LocalId, StudioStore } from '@manifest/adapters-browser';
import type { AuthorService } from '@manifest/core';
import { keyHistory } from '@manifest/core/custody';
import { sealUsageQueue, usageQueueKey } from '../usage/report';
import { clearLogin, sweepAccount } from './accounts';
import { Author } from './author';
import { departureMark, type Departure } from './delete-account';
import { PASSKEY_VALUE, PASSKEY_VALUE_SHOWN, REMOVED, studioStorage } from './local-keys';
import { accountsIn } from './publisher';
import { sessions } from './session';
import { forgetVerdicts } from './verdicts';

/** Whether this browser holds an account besides `projectId`: then a removal takes that one account, else everything. */
export async function othersHeld(store: StudioStore, projectId: string): Promise<boolean> {
  const listed = await accountsIn(store);
  return listed.kind === 'ok' && listed.accounts.some((a) => a.projectId !== projectId);
}

/** Every credential id the selected chain of each other account names, in every epoch, active or retired. */
async function namedByOthers(store: StudioStore, service: AuthorService, projectId: string): Promise<Set<string>> {
  const listed = await accountsIn(store);
  if (listed.kind !== 'ok') throw new Error('storage');
  const named = new Set<string>();
  for (const { projectId: other } of listed.accounts) {
    if (other === projectId) continue;
    const { publisher, selectedAuthorityChain } = await new Author(service, other).call('publisher.read', { projectId: other });
    for (const key of keyHistory(publisher, selectedAuthorityChain)) named.add(key.credentialId);
  }
  return named;
}

/**
 * Removes the account `projectId` alone: its project in one transaction (which keeps every record
 * another project references), then every per-credential key no remaining account names, its own keys
 * and its usage queue (sealed first, so a send still running writes nothing back), its session record
 * in every tab, and this tab's verdicts and login. Every other account stays byte for byte. Other tabs
 * showing it find its note gone at their next check and reload into the gate (watch.ts).
 */
export async function forgetAccount(store: StudioStore, service: AuthorService, projectId: string, departure: Departure = 'removed'): Promise<{ kind: 'removed' } | { kind: 'failed'; message: string }> {
  const failed = { kind: 'failed', message: 'This browser did not remove the data. Try again.' } as const;
  const author = new Author(service, projectId);
  for (let attempt = 0; attempt < 5; attempt++) {
    const { projectRevision } = await author.call('publisher.read', { projectId }).catch(() => ({ projectRevision: -1 }));
    if (projectRevision < 0) return failed;
    const deleted = await store.deleteProject(projectId as LocalId, projectRevision);
    if (deleted.kind === 'ok') break;
    if (deleted.kind !== 'conflict' || attempt === 4) return failed;
  }
  await sessions().end(projectId).catch(() => {});
  const storage = studioStorage();
  sealUsageQueue(storage, usageQueueKey(projectId));
  // Which passkeys another account owns is read now, after the deletion, and the sweep follows with nothing awaited
  // between: an add another account committed while this removal ran keeps its records (Codex accounts review, F1).
  // Unread, no per-credential key goes; the next removal takes what is left.
  const named = await namedByOthers(store, service, projectId).catch(() => null);
  if (storage) sweepAccount(storage, projectId, named);
  forgetVerdicts();
  let session: Storage | null = null;
  try {
    session = globalThis.sessionStorage ?? null;
    session?.removeItem(PASSKEY_VALUE);
    session?.removeItem(PASSKEY_VALUE_SHOWN);
    session?.setItem(REMOVED, departureMark(departure));
  } catch {}
  clearLogin(session);
  return { kind: 'removed' };
}
