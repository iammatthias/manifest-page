// DESIGN 33.3: which account a login opens, decided by the passkey that answers. Only the gate loads
// this file (Gate.svelte), so none of it is on the writing page.
// No DOM global is read at the top level, so the unit tests import it under Bun.
import { verifyAuthorityChain, type AuthorityCertificate, type KeyDescriptor, type PublisherRecord, type VerifierProfile } from '@manifest/protocol';
import { relateHistories } from '@manifest/protocol/v2';
import { verifyUnlock } from './gate';
import type { Assertion } from './passkey';


/** An account this browser holds, or a backup chosen on a gate that holds none: its publisher and its selected key history. */
export type Claim = { publisher: PublisherRecord; chain: readonly AuthorityCertificate[] };
/** `signing`: the key id this browser signs with there (core's `signingKey`), which a history the account takes must keep active. */
export type HeldAccount = Claim & { projectId: string; signing: string };
/** One discovery read: the assertion as it came, with the user handle the device returned. */
export type LoginRead = Pick<Assertion, 'credentialId' | 'clientDataJSON' | 'authenticatorData' | 'signature' | 'challenge'> & { userHandle: Uint8Array | null };

/**
 * What a login does (33.3's steps). `open`: that held account opens; after step 4 (a held publisher's
 * longer history) only once the merge leaves this passkey active there. `add`: a new account from the
 * passkey's value (step 4) or from the waiting backup (step 5), its whole chain under S1. `recover`:
 * step 6, two more prompts. `refused`: nothing opens and nothing is written.
 */
export type Resolution =
  | { kind: 'open'; projectId: string }
  | { kind: 'add'; from: 'value' | 'backup' }
  | { kind: 'recover' }
  | { kind: 'refused'; reason: 'ambiguous' | 'removed' | 'unvouched' | 'shared-key' };

/** The key `chain` gives `credentialId` in the last epoch that names it (I2), and whether that epoch is the last. */
function keyIn(chain: readonly AuthorityCertificate[], credentialId: string): { key: KeyDescriptor; active: boolean } | null {
  for (let at = chain.length - 1; at >= 0; at--) {
    const key = chain[at]!.body.activeKeys.find((k) => k.credentialId === credentialId);
    if (key) return { key, active: at === chain.length - 1 };
  }
  return null;
}

/** A founding passkey's user handle: 32 bytes whose first 8, big-endian milliseconds, are its publisher's `createdAt` (I1: compared directly, with no window). */
export function foundedBy(handle: Uint8Array | null, publisher: PublisherRecord): boolean {
  return handle?.length === 32 && Number(new DataView(handle.buffer, handle.byteOffset, 8).getBigUint64(0)) === Date.parse(publisher.createdAt);
}

/**
 * Step 0 (M1, H1): whether this read counts for `claim`. The assertion's signature must verify under the
 * key the claim's chain gives this credential id, since a history may give its own key another passkey's
 * id. A founding key must also show its own user handle, or a value that names the claim's publisher,
 * since a file can found a publisher on any passkey's public key. Null when it does not count;
 * `founding` when the signature verified under the claim's founding key and neither showed.
 */
async function counts(read: LoginRead, claim: Claim, value: Claim | null, profile: VerifierProfile): Promise<{ active: boolean } | 'founding' | null> {
  const found = keyIn(claim.chain, read.credentialId);
  if (!found || !(await verifyUnlock(read, read.challenge, [found.key], profile)).ok) return null;
  const founding = found.key.keyId === claim.publisher.foundingKey.keyId;
  return founding && !foundedBy(read.userHandle, claim.publisher) && value?.publisher.publisherId !== claim.publisher.publisherId ? 'founding' : found;
}
const active = (found: Awaited<ReturnType<typeof counts>>) => typeof found === 'object' && found?.active === true;

/** Every key id and credential id a key history names, in any epoch. */
const named = (chain: readonly AuthorityCertificate[]) => new Set(chain.flatMap((c) => c.body.activeKeys.flatMap((k) => [k.keyId, k.credentialId])));
/** S1 (33.9): whether `chain` names a key or a passkey that another account here names. */
function clashes(chain: readonly AuthorityCertificate[], others: readonly HeldAccount[]): boolean {
  const ours = named(chain);
  return others.some((a) => [...named(a.chain)].some((id) => ours.has(id)));
}

/** The claim when its chain verifies from epoch 0 (an epoch 0 with no approval, as Studio founds), else null. */
const verified = async <C extends Claim>(claim: C | null, profile: VerifierProfile): Promise<C | null> =>
  claim && (await verifyAuthorityChain(claim.publisher, claim.chain, profile, undefined, undefined, { epochZeroApproval: 'optional' }).then(() => claim, () => null));

/**
 * 33.3: the one rule, run before the read writes anything (L6). `value`: what the passkey held, opened
 * under this read's key with nothing held, or null. `backup`: a backup chosen on this gate while it held
 * no account, still waiting, or null. Step 0's founding test and key lookup are sound only on a chain
 * that verifies (a later epoch's key-accept proofs, epoch 0's founding key), so each claim's chain is
 * verified here, and one that fails counts for nothing (build review 33, Note D).
 */
export async function resolveRead(read: LoginRead, accounts: readonly HeldAccount[], opened: Claim | null, chosen: Claim | null, profile: VerifierProfile): Promise<Resolution> {
  const held = (await Promise.all(accounts.map((a) => verified(a, profile)))).filter((a) => a !== null);
  const [value, backup] = [await verified(opened, profile), await verified(chosen, profile)];
  const refused = (reason: Extract<Resolution, { kind: 'refused' }>['reason']): Resolution => ({ kind: 'refused', reason });
  // Steps 0 to 3: the held accounts this read counts for.
  const counted: { account: HeldAccount; active: boolean }[] = [];
  // A held account's founding passkey whose handle and value both failed (33.12): recovery would rebuild that account, so it is refused.
  let founding = false;
  for (const account of held) {
    const found = await counts(read, account, value, profile);
    if (found === 'founding') founding = true;
    else if (found) counted.push({ account, active: found.active });
  }
  const holders = counted.filter((c) => c.active);
  if (holders.length > 1) return refused('ambiguous');
  if (holders.length === 1) return { kind: 'open', projectId: holders[0]!.account.projectId };
  if (counted.length > 0) return refused('removed');
  // Step 4: the passkey's own value decides. Its history must name this passkey active (N1), and the assertion verify under it.
  // Whatever the store or core's merge would refuse after the read kept its pin, verdict and session is refused here first
  // (build review 33b F3): a history naming another account's passkey (S1), and for a held publisher Q one core would not take
  // (29.5), which forked from Q's or retires the key this browser signs with there.
  if (value) {
    const names = active(await counts(read, value, value, profile));
    const q = held.find((a) => a.publisher.publisherId === value.publisher.publisherId);
    if (!names) return refused('unvouched');
    if (clashes(value.chain, held.filter((a) => a !== q))) return refused('shared-key');
    if (!q) return { kind: 'add', from: 'value' };
    const takes = (await relateHistories(q.chain, value.chain)) === 'longer' && value.chain.at(-1)!.body.activeKeys.some((k) => k.keyId === q.signing);
    return takes ? { kind: 'open', projectId: q.projectId } : refused('unvouched');
  }
  // Step 5: a waiting backup this passkey counts for, of a publisher no account here holds.
  if (backup && !held.some((a) => a.publisher.publisherId === backup.publisher.publisherId) && active(await counts(read, backup, null, profile))) return { kind: 'add', from: 'backup' };
  // Step 6: recovery from a founding handle, which a passkey added later (16 random bytes) does not have.
  return read.userHandle?.length === 32 && !founding ? { kind: 'recover' } : refused('unvouched');
}

