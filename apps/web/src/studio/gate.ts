// Studio's passkey gate (owner, 2026-11-22: "the studio should require a passkey"). Studio shows
// nothing of the writer's until this tab is logged into an account (DESIGN 33).
//
// What the lock is: it gates Studio's interface and its operations bridge. Drafts stay in this
// browser's storage unencrypted, so it does not protect them from someone with the device's files
// or developer tools.
//
// A browser holds any number of accounts, each one project with one publisher (33.1). The gate names
// none of them (R2): "Sign in" is the one login, and the passkey that answers decides which account
// opens or is added (R3; signin.ts, which only the gate loads). A tab is logged into one account (R1).
import type { LocalId, StudioStore } from '@manifest/adapters-browser';
import { assertionSignedBytes, checkReadAssertion, derSignatureToRaw, verifyAssertionSignature, type KeyDescriptor, type VerifierProfile } from '@manifest/protocol';
import { checkAccount, clearLogin, firstLoad, loginOf } from './accounts';
import type { Author } from './author';
import { studioStorage } from './local-keys';
import type { Assertion } from './passkey';
import { accountsIn } from './publisher';

export type { Histories, ShownKey } from './read';

/** What the gate shows: this browser holds no account yet, or holds some, none of them open in this tab. It names none (R2). */
export type GateState = { kind: 'new' } | { kind: 'locked' };

/** The tab's session storage, or null where the browser blocks it. */
export function tabSession(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Where Studio stands before anything of the writer's is read: the account this tab is logged into
 * (R1), while it is held, not locked elsewhere and not idle (33.6), or the gate.
 */
export async function gateFor(store: StudioStore): Promise<{ kind: 'open'; projectId: LocalId } | GateState | { kind: 'unavailable' }> {
  const listed = await accountsIn(store);
  if (listed.kind === 'unavailable') return listed;
  // DESIGN 33.11: what the builds before this one kept once per browser goes to the one account, or goes.
  firstLoad(studioStorage(), listed.projects, listed.accounts.map((a) => a.projectId));
  const login = loginOf(tabSession());
  const account = login ? listed.accounts.find((a) => a.projectId === login.projectId) : undefined;
  if (login && account && checkAccount(studioStorage(), login, Date.now()) === 'open') return { kind: 'open', projectId: account.projectId };
  clearLogin(tabSession());
  return listed.accounts.length > 0 ? { kind: 'locked' } : { kind: 'new' };
}

/**
 * The key Studio asks to read with first: the publisher's most recently used credential that is
 * still active, else the first active key (the same rule as signingKey in @manifest/core).
 */
export function unlockKey(activeKeys: readonly KeyDescriptor[], credentials: readonly { keyId: string }[]): KeyDescriptor | null {
  const byId = new Map(activeKeys.map((key) => [key.keyId, key]));
  return credentials.map((c) => byId.get(c.keyId)).find((key) => key !== undefined) ?? activeKeys[0] ?? null;
}

/**
 * Checks one assertion against the key whose credential answered: the MP-PRO-041 client data,
 * authenticator data and flag checks over `challenge`, then the signature with that key.
 */
export async function verifyUnlock(assertion: Pick<Assertion, 'credentialId' | 'clientDataJSON' | 'authenticatorData' | 'signature'>, challenge: Uint8Array, active: readonly KeyDescriptor[], profile: VerifierProfile): Promise<{ ok: true; key: KeyDescriptor } | { ok: false; failure: string }> {
  const key = active.find((candidate) => candidate.credentialId === assertion.credentialId);
  if (!key) return { ok: false, failure: 'credential-mismatch' };
  const checked = await checkReadAssertion(assertion.clientDataJSON, assertion.authenticatorData, challenge, profile);
  if (!checked.ok) return { ok: false, failure: checked.failure };
  const raw = derSignatureToRaw(assertion.signature);
  if (!raw) return { ok: false, failure: 'signature-malformed' };
  const valid = await verifyAssertionSignature(key.publicKey, raw, await assertionSignedBytes(assertion.authenticatorData, assertion.clientDataJSON));
  return valid ? { ok: true, key } : { ok: false, failure: 'signature-invalid' };
}

/** The identity passkeys an unlock or a read in front of a write may read: the publisher's active keys, the one it signs with first. Read before the button is enabled. */
export async function identityKeys(author: Author): Promise<KeyDescriptor[]> {
  const { publisher, selectedAuthorityChain } = await author.call('publisher.read', { projectId: author.projectId });
  const active = selectedAuthorityChain.at(-1)?.body.activeKeys ?? [];
  const preferred = publisher ? unlockKey(active, publisher.credentials) : null;
  return preferred ? [preferred, ...active.filter((key) => key.keyId !== preferred.keyId)] : [...active];
}
