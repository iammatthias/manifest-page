/**
 * DESIGN 33.9, S1: one key, one account. A store holds several publishers, one per project, and
 * every per-credential record a browser keeps is keyed by credential id, so no two held publishers
 * may name one key. A key history may give its own key another passkey's credential id and still
 * verify, so key ids and credential ids are both compared, over every epoch of each publisher's
 * selected chain. Run inside the transaction of every commit that moves a selected authority, after
 * its certificates are put, so a refusal aborts them with the rest.
 */
import type { Tx } from './database';
import { localPublisher, storedAuthority } from './local-data';
import { conflict, type Failure, type Target } from './outcome';

type Stores = { publishers: string; authorities: string };

/** Every key the chain ending at `selected` names, or null when one of its certificates is missing. */
async function chainKeys(tx: Tx, S: Stores, selected: string): Promise<{ keyId: string; credentialId: string }[] | null> {
  const keys = [];
  for (let at: string | null = selected; at !== null; ) {
    const body: { activeKeys: { keyId: string; credentialId: string }[]; previous: string | null } | undefined = (await tx.get(S.authorities, at, storedAuthority))?.certificate.body;
    if (!body) return null;
    keys.push(...body.activeKeys);
    at = body.previous;
  }
  return keys;
}

/**
 * `shared-key` when the chain ending at `selected` shares a key with a publisher other than `publisherId`. Names neither
 * the key nor the other project. A chain with a missing certificate cannot be counted, so beside another account it
 * answers `shared-key` too: S1 holds whatever a writer leaves (build review 33, Note B).
 */
export async function sharedKey(tx: Tx, S: Stores, publisherId: string, selected: string, target: Target): Promise<Failure | null> {
  const mine = await chainKeys(tx, S, selected);
  const ids = new Set(mine?.flatMap((k) => [k.keyId, `c:${k.credentialId}`]));
  for (const other of await tx.getAll(S.publishers, localPublisher)) {
    if (other.publisherId === publisherId) continue;
    const theirs = await chainKeys(tx, S, other.selectedAuthorityHash);
    if (!mine || !theirs || theirs.some((k) => ids.has(k.keyId) || ids.has(`c:${k.credentialId}`))) return conflict({ code: 'STALE_REVISION', reason: 'shared-key', target });
  }
  return null;
}
