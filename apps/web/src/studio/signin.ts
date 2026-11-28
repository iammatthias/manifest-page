// The gate's two ways in (DESIGN 33.3, 33.5): "Create a passkey" founds a new account, named by the
// person first; "Sign in" is the one login, and the passkey that answers decides which account opens
// or is added (login.ts `resolveRead`). Only the gate loads this file, so none of it is on the writing page.
//
// An account is one project holding one publisher (33.1). A new one goes beside the others, its whole
// key history in one transaction under S1 (33.9). Nothing is written before the rule has chosen (L6).
import type { FoundedPublisher, LocalId, StudioStore } from '@manifest/adapters-browser';
import type { AuthorService } from '@manifest/core';
import { backupClaim } from '@manifest/core/custody';
import { decodeBase64Url, encodeBase64Url, encodeUserHandle, foundPublisher, readDiscoveryAssertion, type AuthorityCertificate, type PublisherRecord, type VerifierProfile } from '@manifest/protocol';
import type { ValueSealKey } from '@manifest/protocol/v2';
import { markLogin, nameAccount } from './accounts';
import { Author } from './author';
import { unlockKey } from './gate';
import { GATE_NOTE, studioStorage } from './local-keys';
import { resolveRead, type Claim, type HeldAccount, type Resolution } from './login';
import { PasskeyError, type Assertion, type Created } from './passkey';
import { notePasskey, passkeyNote } from './passkey-note';
import { writeCame, type Came } from './passkey-value';
import { applyRestore, previewRestore, SHARED_KEY, type RestorePreview } from './backup';
import { accountsIn } from './publisher';
import { completeRead, discoverRead, merge, merges, nothing, readOwn, type Read, type ReadAssertion } from './read';
import { sessions } from './session';
import type { Kept } from './verdicts';

export type GateContext = { store: StudioStore; service: AuthorService; profile: VerifierProfile };

/**
 * A publisher the gate made or found, ready to save with its whole key history (`founded.later`), with
 * what to merge into it once saved. `name`: the publisher's name typed here, for a new account.
 * `opensWith`: the passkey that must be active in the history held after the merge for the account to
 * open (33.3, step 4). `handle`: its user handle, learned here because its signature verified.
 */
export type Found = {
  founded: FoundedPublisher;
  came: Came;
  merge: ((author: Author) => Promise<Read>) | null;
  created?: (projectId: LocalId) => Promise<void>;
  name?: string;
  opensWith?: { credentialId: string; handle: string };
};

const tabSession = (): Storage | null => {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
};

/** What the line says when a login opens nothing (33.3). `gate` is what the gate holds. */
export function refusedLine(reason: Extract<Resolution, { kind: 'refused' }>['reason'] | 'shared-key', gate: 'new' | 'locked', handleBytes: number): string {
  if (reason === 'removed') return 'This passkey was removed. Use another of your passkeys.';
  if (reason === 'ambiguous' || reason === 'shared-key') return SHARED_KEY;
  if (gate === 'locked') return 'This passkey cannot sign in here. Use another of your passkeys.';
  return handleBytes === 16 ? 'This passkey was added on another device. Restore a backup here to use it.' : 'This passkey cannot sign in here. Restore a backup.';
}

// ---- Every account here, as the login's rule reads it ----

/**
 * Each account's publisher record, selected key history and the key this browser signs with there.
 * resolveRead verifies every chain itself (Note D). An account that does not load counts for no login,
 * and every other account still can (build review 33b, Note 8).
 */
async function heldAccounts({ store, service }: GateContext): Promise<HeldAccount[]> {
  const listed = await accountsIn(store);
  if (listed.kind !== 'ok') throw new Error('storage');
  const each = await Promise.all(
    listed.accounts.map(async ({ projectId }) => {
      try {
        const { publisher, selectedAuthorityChain } = await new Author(service, projectId).call('publisher.read', { projectId });
        const record = await store.getRecord(publisher!.publisherHash);
        const signing = unlockKey(selectedAuthorityChain.at(-1)?.body.activeKeys ?? [], publisher!.credentials);
        if (record.kind !== 'ok' || record.value?.record.kind !== 'publisher' || !signing) return null;
        return { projectId, publisher: record.value.record as PublisherRecord, chain: selectedAuthorityChain, signing: signing.keyId };
      } catch {
        return null;
      }
    }),
  );
  return each.filter((account) => account !== null);
}

const activeIn = (chain: readonly AuthorityCertificate[], credentialId: string) => chain.at(-1)?.body.activeKeys.some((key) => key.credentialId === credentialId) ?? false;

/** The passkey a login opened the account with becomes the one Studio asks for first there, as a read of a held account makes it (read.ts `readOwn`). */
async function prefer(store: StudioStore, projectId: LocalId, chain: readonly AuthorityCertificate[], credentialId: string): Promise<void> {
  const key = chain.at(-1)?.body.activeKeys.find((k) => k.credentialId === credentialId);
  if (key) await store.preferCredential(projectId, key.keyId);
}

/** A user handle this browser learned from a login whose signature verified in that account (33.5): Rename may then name the passkey. */
function learnHandle(credentialId: string, handle: string): void {
  if (!passkeyNote(credentialId).handle) notePasskey(credentialId, { handle });
}

// ---- Saving what the gate made or found ----

export type PublisherCommit = { kind: 'ok' } | { kind: 'elsewhere'; projectId: LocalId } | { kind: 'occupied' } | { kind: 'shared-key' } | { kind: 'failed'; message: string };
/** The store surface the commit needs, so tests can pass a fake. */
export type FoundingStore = Pick<StudioStore, 'commitFoundedPublisher'>;

/**
 * Saves a publisher the passkey ceremony made into this project, which holds no publisher. Another tab
 * or an autosave can move the project revision on between the read and the write; then the same
 * publisher is committed again at the new revision, with no new passkey prompt.
 */
export async function commitPublisher(store: FoundingStore, author: Author, founded: FoundedPublisher): Promise<PublisherCommit> {
  const projectId = author.projectId as LocalId;
  for (let attempt = 0; attempt < 5; attempt++) {
    const { projectRevision } = await author.call('publisher.read', { projectId });
    const committed = await store.commitFoundedPublisher(founded, { project: 'existing', projectId, expectedRevision: projectRevision });
    if (committed.kind === 'ok') return committed.value.projectId === projectId ? { kind: 'ok' } : { kind: 'elsewhere', projectId: committed.value.projectId };
    if (committed.kind === 'conflict' && committed.conflict.reason === 'stale-revision') continue;
    if (committed.kind === 'conflict' && committed.conflict.reason === 'occupied') return { kind: 'occupied' };
    if (committed.kind === 'conflict' && committed.conflict.reason === 'shared-key') return { kind: 'shared-key' };
    return { kind: 'failed', message: 'Not saved. Allow this site to store data, then try again.' };
  }
  return { kind: 'failed', message: 'Studio is busy in another tab. Try again.' };
}

const STORAGE = 'This browser blocks storage for this site. Allow it, then try again.';

/**
 * Saves a publisher made or found at the gate as an account (33.1): into the project that already
 * holds it, else into the oldest project that holds no publisher (drafts written there keep their
 * place), else into a new project beside the others. Then merges what came with the passkey, and this
 * tab is logged into that account (R1). The list counts as updated from another browser only where
 * this browser already held this publisher. `refused`: the merge did not leave `opensWith` active, or S1.
 */
export async function foundStudio({ store, service }: GateContext, found: Found): Promise<{ kind: 'ok'; projectId: LocalId } | { kind: 'failed'; message: string } | { kind: 'refused'; line: string }> {
  const { founded } = found;
  const listed = await accountsIn(store);
  if (listed.kind !== 'ok') return { kind: 'failed', message: STORAGE };
  const holder = listed.accounts.find((a) => a.publisherId === founded.publisher.publisherId);
  let projectId: LocalId;
  if (holder) {
    // A publisher held here takes a longer history only through value.merge, under 29.5's rule.
    projectId = holder.projectId;
  } else {
    const orphan = listed.projects.find((id) => !listed.accounts.some((a) => a.projectId === id));
    if (orphan) {
      const committed = await commitPublisher(store, new Author(service, orphan), founded);
      if (committed.kind === 'failed') return committed;
      if (committed.kind === 'shared-key') return { kind: 'refused', line: SHARED_KEY };
      if (committed.kind === 'occupied') return { kind: 'failed', message: 'Studio is busy in another tab. Try again.' };
      projectId = committed.kind === 'elsewhere' ? committed.projectId : orphan;
    } else {
      const created = await store.commitFoundedPublisher(founded, { project: 'new', label: '' });
      if (created.kind === 'conflict' && created.conflict.reason === 'shared-key') return { kind: 'refused', line: SHARED_KEY };
      if (created.kind !== 'ok') return { kind: 'failed', message: 'Not saved. Allow this site to store data, then try again.' };
      projectId = created.value.projectId;
    }
  }
  let came = found.came;
  if (found.merge) {
    const merged = await found.merge(new Author(service, projectId)).catch(() => null);
    if (came.kind === 'identity' && merged) came = { ...came, changed: holder !== undefined && merged.changed, needs: merged.needs, forks: merged.forks, resign: merged.resign, ...(merged.histories ? { histories: merged.histories } : {}) };
  }
  if (found.opensWith) {
    const { selectedAuthorityChain } = await new Author(service, projectId).call('publisher.read', { projectId });
    if (!activeIn(selectedAuthorityChain, found.opensWith.credentialId)) {
      // Step 4: the passkey is not active in the history held after the merge. Its read does not open the account.
      await sessions().end(projectId);
      return { kind: 'refused', line: refusedLine('unvouched', 'locked', 0) };
    }
    await prefer(store, projectId, selectedAuthorityChain, found.opensWith.credentialId);
    learnHandle(found.opensWith.credentialId, found.opensWith.handle);
  }
  if (found.created) await found.created(projectId);
  if (found.name && !holder) nameAccount(studioStorage(), projectId, found.name);
  markLogin(tabSession(), studioStorage(), projectId, Date.now());
  writeCame(tabSession(), projectId, came);
  return { kind: 'ok', projectId };
}

// ---- Create a passkey ----

/** The identity just made: its publisher, founded with an epoch 0 that carries no approval (DESIGN 24.12). One prompt in all. */
export async function foundIdentity(created: Created, afterCreation: (projectId: LocalId, keyId: string) => Promise<void>): Promise<Found> {
  const { publisher, authority } = await foundPublisher(created.publicKey, created.rawId, created.createdAt);
  const certificate: AuthorityCertificate = { body: authority, approvals: [] };
  const keyId = authority.activeKeys[0]!.keyId;
  return {
    founded: { publisher, certificate, userHandle: created.userHandle, displayLabel: '', credential: { label: created.name, transports: created.transports } },
    came: { via: 'create', kind: 'none' },
    merge: null,
    // Once saved: the creation's key sets the pin and, where it is the read key, the session (read.ts `afterCreation`).
    created: (projectId) => afterCreation(projectId, keyId),
    name: created.name,
  };
}

// ---- Sign in ----

/** The identity's own handle when it is not at hand: time-coded with no random part, it names no passkey (no ceremony reads it). */
const standIn = (publisher: PublisherRecord) => encodeBase64Url(encodeUserHandle(Date.parse(publisher.createdAt), new Uint8Array(24)));

const fromValue = (publisher: PublisherRecord, chain: readonly AuthorityCertificate[], userHandle: string): FoundedPublisher => ({
  publisher,
  certificate: chain[0]!,
  // Without the later epochs a passkey added after epoch 0 could sign in but never be read here.
  later: chain.slice(1),
  userHandle,
  displayLabel: '',
  credential: { label: '', transports: [] },
});

/** After the publisher is saved: the read completes the session under the key it derived, and core merges the value (32.20, sign-in order). */
function mergeAfterSaving(read: ReadAssertion, key: ValueSealKey | null, judged: Kept, keyId: string | null): (author: Author) => Promise<Read> {
  return async (author) => {
    const id = keyId ?? (await author.call('publisher.read', { projectId: author.projectId })).selectedAuthorityChain.at(-1)?.body.activeKeys.find((k) => k.credentialId === read.credentialId)?.keyId ?? null;
    if (id === null) return nothing(judged);
    await completeRead(author.projectId, read, id, key, judged);
    return merges(key, judged) ? merge(author, read, judged) : nothing(judged);
  };
}

/** Recovery's next two prompts, for a founding passkey that holds nothing of ours (33.3, step 6). */
export type Recovery = { kind: 'recover'; start: Extract<Awaited<ReturnType<typeof readDiscoveryAssertion>>, { ok: true }>['start']; userHandle: string; credentialId: string; held: boolean; merge: (author: Author) => Promise<Read> };

/** Step 5: the waiting backup is the account this passkey opens. `complete` completes the read's session in the restored project. */
export type FromBackup = { kind: 'backup'; credentialId: string; handle: string; complete: (author: Author) => Promise<Read> };

export type SignedIn = { kind: 'open'; projectId: LocalId } | { kind: 'save'; found: Found } | Recovery | FromBackup | { kind: 'refused'; line: string };

/**
 * "Sign in": the one login (R3). The read is judged and its value opened without writing anything;
 * resolveRead decides; only then does the read keep its pin and verdict, complete a session and merge.
 * `chosen`: a backup waiting on the gate (33.4). It counts only while the browser holds no account; an
 * account this login finds held drops it (`holdsAccounts`), so it never merges into an account held
 * before the login (build review 33b F2).
 */
export async function signIn(context: GateContext, assertion: Assertion, chosen: Claim | null): Promise<{ signed: SignedIn; holdsAccounts: boolean }> {
  const { userHandle } = assertion;
  if (userHandle === null) throw new PasskeyError('no-user-handle', 'user-handle-missing');
  const held = await heldAccounts(context);
  return { signed: await opened(context, assertion, userHandle, held, held.length === 0 ? chosen : null), holdsAccounts: held.length > 0 };
}

async function opened(context: GateContext, assertion: Assertion, userHandle: Uint8Array, held: HeldAccount[], chosen: Claim | null): Promise<SignedIn> {
  const { profile, store, service } = context;
  const found = await discoverRead(profile, assertion);
  const resolved = await resolveRead({ ...found.read, userHandle }, held, found.value, chosen, profile);
  if (resolved.kind === 'refused') return { kind: 'refused', line: refusedLine(resolved.reason, held.length > 0 ? 'locked' : 'new', userHandle.length) };
  const handle = encodeBase64Url(userHandle);
  const { credentialId } = found.read;
  const account = resolved.kind === 'open' ? held.find((a) => a.projectId === resolved.projectId) : undefined;
  if (account && activeIn(account.chain, credentialId)) {
    // Steps 1: a passkey of this account. Read as every read of a held account is: checked against its keys, the session completed, the value merged under its history.
    const projectId = account.projectId as LocalId;
    const read = await readOwn(profile, new Author(service, projectId), store, assertion);
    learnHandle(credentialId, handle);
    markLogin(tabSession(), studioStorage(), projectId, Date.now());
    const { judged: _, outcome: __, ...news } = read;
    writeCame(tabSession(), projectId, { via: 'unlock', kind: 'identity', ...news });
    return { kind: 'open', projectId };
  }
  // The rule chose: from here this read may write (L6).
  const kept = await found.keep();
  if (resolved.kind === 'recover') {
    // An identity with no value of ours: its user handle gives the creation time, and two proofs settle its key.
    const read = found.read;
    const discovered = await readDiscoveryAssertion({ credentialId: read.rawId, clientDataJSON: read.clientDataJSON, authenticatorData: read.authenticatorData, signature: read.signature, userHandle }, read.challenge, profile, Date.now());
    if (!discovered.ok) {
      const why = discovered.failure;
      if (why === 'user-handle-missing') throw new PasskeyError('no-user-handle', why);
      if (why === 'user-handle-length' || why === 'user-handle-time') throw new PasskeyError('not-recoverable', why);
      throw new PasskeyError('rejected', why);
    }
    return { kind: 'recover', start: discovered.start, userHandle: handle, credentialId, held: read.value !== null, merge: mergeAfterSaving(read, found.key, kept, null) };
  }
  if (resolved.kind === 'add' && resolved.from === 'backup') return { kind: 'backup', credentialId, handle, complete: mergeAfterSaving(found.read, found.key, kept, null) };
  // Step 4: the passkey's own value: a new account beside the others, or a held publisher's longer history.
  const value = found.value!;
  return {
    kind: 'save',
    found: {
      // An identity passkey added later has a 16-byte handle; the founding one's is 32 bytes and time-coded.
      founded: fromValue(value.publisher, value.chain, userHandle.length === 32 ? handle : standIn(value.publisher)),
      came: { via: 'sign-in', kind: 'identity', changed: false },
      merge: mergeAfterSaving(found.read, found.key, kept, value.authorizedBy),
      opensWith: { credentialId, handle },
    },
  };
}

// ---- A backup chosen on a gate that holds no account (33.4, H1, N6) ----

/** How long a chosen backup waits for the login that decides it. */
export const WAIT_MS = 30 * 60_000;

/**
 * A backup chosen on a gate that holds no account: checked by the restore's preview and written
 * nowhere, waiting in page memory for the next "Sign in" in this page. `claim`: the publisher and the
 * selected key history the file names (resolveRead verifies every chain it is handed again, Note D).
 * Null for a file with no publisher.
 */
export type Waiting = { checked: Extract<RestorePreview, { kind: 'ready' }>; claim: Claim | null; publisherId: string | null };

/** What the file names as its publisher and selected key history, from core's one backup reader (its staging checks every hash and chain). */
export async function waitingOf(checked: Extract<RestorePreview, { kind: 'ready' }>, profile: VerifierProfile): Promise<Waiting> {
  const publisherId = checked.summary.publisherIds[0] ?? null;
  const claim = await backupClaim(checked.bytes, profile).catch(() => null);
  return { checked, publisherId, claim: claim && claim.publisher.publisherId === publisherId ? claim : null };
}

/**
 * Step 5: the waiting backup restored as a new account, beside nothing. What core stored must be the
 * publisher and history the passkey counted for, with this passkey active; else the project goes again
 * at once and nothing opens. Then the read completes its session there, and this tab is logged in.
 */
export async function addBackup(context: GateContext, waiting: Waiting, signed: FromBackup): Promise<{ kind: 'ok'; projectId: LocalId } | { kind: 'refused'; line: string } | { kind: 'failed'; message: string }> {
  const { service, store } = context;
  const restored = await applyRestore(service, waiting.checked);
  if (restored.kind === 'failed') return { kind: 'failed', message: restored.message };
  const projectId = restored.projectId as LocalId;
  const author = new Author(service, projectId);
  const { publisher, selectedAuthorityChain, projectRevision } = await author.call('publisher.read', { projectId });
  if (publisher?.publisherId !== waiting.publisherId || !activeIn(selectedAuthorityChain, signed.credentialId)) {
    await store.deleteProject(projectId, projectRevision);
    return { kind: 'refused', line: refusedLine('unvouched', 'new', 0) };
  }
  await prefer(store, projectId, selectedAuthorityChain, signed.credentialId);
  await signed.complete(author).catch(() => null);
  learnHandle(signed.credentialId, signed.handle);
  markLogin(tabSession(), studioStorage(), projectId, Date.now());
  writeCame(tabSession(), projectId, { via: 'sign-in', kind: 'none' });
  return { kind: 'ok', projectId };
}

/**
 * After a login that opened another way (steps 1 to 4, 6): the waiting backup merges into the account
 * that opened when it is that account's, and is dropped with a line when it is not (33.3). Home says the line.
 */
export async function settleWaiting(context: GateContext, waiting: Waiting, projectId: LocalId): Promise<void> {
  const { service } = context;
  const { publisher } = await new Author(service, projectId).call('publisher.read', { projectId });
  let line = 'This backup is for another publisher.';
  if (publisher && publisher.publisherId === waiting.publisherId) {
    const preview = await previewRestore(service, new Blob([decodeBase64Url(waiting.checked.bytes)]), context.profile);
    const restored = preview.kind === 'ready' && preview.canRestore && preview.destinationProjectId === projectId ? await applyRestore(service, preview) : null;
    line = restored?.kind === 'restored' ? 'Restored.' : preview.kind === 'refused' ? preview.message : NOT_RESTORED;
  }
  noteForHome(line);
}

/** A waiting backup that went without being restored (33.4, N6). */
export const NOT_RESTORED = 'The backup was not restored. Choose it again.';

/** One line home says once after the login (GATE_NOTE). */
export function noteForHome(line: string): void {
  try {
    tabSession()?.setItem(GATE_NOTE, line);
  } catch {}
}

