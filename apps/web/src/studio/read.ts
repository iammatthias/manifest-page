// A passkey read from start to finish (DESIGN 32.19, 32.20): the one module every read goes through
// (unlock, the read in front of a write, the settings "Save" read, sign-in, "Check your passkey").
//
//   1. the key, from the read's PRF result and its user verification (`keyFromRead`); none: `no-key`
//   2. the pin, who answered, what the bytes are under the key, `ownWrite`, `holds`
//   3. `judge`, then `pinAfter`, and the pin saved
//   4. with a key and any verdict but `key-changed`, the read completes the session: every such read
//      sets the basis, whatever was made of the value
//   5. the verdict is kept for the tab (verdicts.ts), so a passkey this browser may not write is
//      offered 0 bytes and the screens can ask `verdictOf`
//   6. with a key, core's `value.merge` takes the bytes: a vouched value, or its own refusal reason
//
// The PRF result stops here: `keyFromRead` is the only call it reaches, and what leaves this module is
// a `Read` with no `prf` member (tests/unit/prf-scan.test.ts, T-K4).
import type { StudioStore } from '@manifest/adapters-browser';
import type { DataOf2 } from '@manifest/core';
import { encodeBase64Url, verifyAuthorityChain, type AuthorityCertificate, type KeyDescriptor, type PublisherRecord, type VerifierProfile } from '@manifest/protocol';
import { NO_VALUE, envelopeNames, openValue, sameBytes, valueDigest, type ValueRefusal, type ValueSealKey } from '@manifest/protocol/v2';
import type { Author } from './author';
import { afterRead as learnedFromRead, capacityOf, heldBefore, isSecurityKey, saveCapacity } from './capacity';
import { notePasskey, passkeyNote } from './passkey-note';
import { PasskeyError, type Assertion, type Created } from './passkey';
import { bytesDigest, oversized, recordSupport, supportOf, type Republished } from './passkey-value';
import { judge, keyFromRead, openedAs, pinAfter, pinOf, savePin, type Judged, type OpenedAs, type Pin, type ReadFacts } from './pin';
import { creationKeyIsTheReadKey, ownAuthenticatorAnswered } from './platform';
import { sessions } from './session';
import { creationKeyDiffers, keepVerdict, lastValueOf, madeHereAsRoamingKey, noteCreationKeyDiffers, noteLastValue, noteMadeHere, type Kept } from './verdicts';
import { unlockKey, verifyUnlock } from './gate';

/** An assertion past this module's door: the PRF result dropped. */
export type ReadAssertion = Omit<Assertion, 'prf'>;

/** A key active in a history's last epoch, as value.merge reports it. */
type HistoryKey = NonNullable<DataOf2['value.merge']['histories']>['here'][number];
/** A passkey key as the screen names it: its name in this browser, else when it was added. Never an id. */
export type ShownKey = { name: string | null; added: string | null };
/** Both key lists of a history that diverged (DESIGN 29.5): this browser's and the passkey's, each its last epoch's active keys. */
export type Histories = { here: ShownKey[]; passkey: ShownKey[] };

/**
 * What one read brought: whether anything changed here, publications that need their newest link,
 * entries republished, publications whose settings signed here another browser's head replaced
 * (kept here, "Sign again"), both key lists when the key history diverged, and the verdict of the read.
 * `outcome`: what core's merge answered, null when the bytes went to no merge.
 */
export type Read = { changed: boolean; needs: string[]; forks: Republished[]; resign: string[]; histories?: Histories; judged: Kept; outcome: DataOf2['value.merge']['outcome'] | null };
export const nothing = (judged: Kept): Read => ({ changed: false, needs: [], forks: [], resign: [], judged, outcome: null });

/** Whether the read changed what the act would sign, or leaves this browser unable to write: an act's chain stops (act.ts), and so does the Passkeys dialog's "Save" (credentials.ts). */
export function stops(got: Read): boolean {
  const { verdict, write, replaced } = got.judged;
  // The bytes the person chose to replace: the act writes over them (verdicts.ts).
  if (replaced === true) return false;
  if (verdict !== 'vouched' && verdict !== 'empty' && verdict !== 'rekey') return true;
  if (!write) return true;
  return got.changed || got.outcome === 'refused' || got.forks.length > 0 || got.needs.length > 0 || got.resign.length > 0 || got.histories !== undefined;
}

// ---- Steps 1 to 3: the key, the facts, the verdict ----

/** What the envelope check makes of the bytes under the read key, from the one reader's answer: a refusal after the tag verified is still `ok` here. */
const ENVELOPE: ReadonlySet<ValueRefusal> = new Set(['value-format', 'envelope-malformed', 'value-key', 'value-mac']);

async function openedUnder(bytes: Uint8Array | null, key: ValueSealKey, profile: VerifierProfile): Promise<OpenedAs> {
  if (bytes === null || bytes.length === 0) return 'empty';
  // The one reader (openValue): it compares the key check, then the tag, before it reads anything else.
  const opened = await openValue(bytes, { profile, held: null, key, readBy: () => null });
  const refusal = !opened.ok && ENVELOPE.has(opened.refusal) ? (opened.refusal as Parameters<typeof openedAs>[1]) : null;
  return openedAs(bytes[0]!, refusal);
}

/** The bytes carry the pinned key check and are, by name, the value this browser last wrote to this passkey. */
async function isOwnWrite(credentialId: string, bytes: Uint8Array | null, pin: Pin | null): Promise<boolean> {
  const names = bytes ? envelopeNames(bytes) : null;
  const last = lastValueOf(credentialId);
  if (!bytes || !pin || !names || !last?.wrote || !sameBytes(names.keyCheck, pin.check)) return false;
  return last.name === encodeBase64Url(await valueDigest(bytes));
}

/**
 * Steps 1 to 3 for one read: the key (null without PRF or user verification) and the verdict, judged
 * and not yet kept. `keep` moves and saves the pin and keeps the verdict for the tab: a login calls it
 * only once it has chosen an account, so a refused login writes nothing (DESIGN 33.3, L6).
 */
async function judgeOnly(assertion: Assertion, holds: boolean, profile: VerifierProfile): Promise<{ key: ValueSealKey | null; judged: Judged; read: ReadAssertion; keep: () => Promise<Kept> }> {
  const { prf, ...read } = assertion;
  const key = await keyFromRead({ prf, authenticatorData: assertion.authenticatorData });
  const { credentialId, value } = read;
  const pin = pinOf(credentialId);
  const attachment = ownAuthenticatorAnswered(read.attachment, madeHereAsRoamingKey(credentialId));
  const facts: ReadFacts = { mine: key?.keyCheck ?? null, pin, attachment, opened: key ? await openedUnder(value, key, profile) : 'empty', ownWrite: await isOwnWrite(credentialId, value, pin), holds };
  const judged = judge(facts);
  const keep = async () => {
    // A login's read noted no large-blob support (passkey.ts `read`): bytes read mean the passkey has it.
    if (value !== null) recordSupport(credentialId, 'supported');
    const next = pinAfter(pin, { kind: 'read', mine: facts.mine, attachment, verdict: judged.verdict });
    if (next !== null && next !== pin) savePin(credentialId, next);
    // A creation's key no read returns: this engine's creation result is not used again here (32.19 part 2).
    if (judged.verdict === 'rekey') noteCreationKeyDiffers();
    return keepVerdict(credentialId, judged, value && value.length > 0 ? await bytesDigest(value) : null);
  };
  return { key, judged, read, keep };
}

/** Steps 1 to 3, kept at once: every read but a login's. */
async function judgeRead(assertion: Assertion, holds: boolean, profile: VerifierProfile): Promise<{ key: ValueSealKey | null; judged: Kept; read: ReadAssertion }> {
  const { key, read, keep } = await judgeOnly(assertion, holds, profile);
  return { key, judged: await keep(), read };
}

/** Step 4: the read completes the session of the account it was for, with the key and the name of what the passkey held as the basis. */
export async function completeRead(projectId: string, read: ReadAssertion, keyId: string, key: ValueSealKey | null, judged: Kept): Promise<void> {
  if (key === null || judged.verdict === 'key-changed') return;
  await sessions().completeRead(projectId, { credentialId: read.credentialId, keyId, key }, await valueDigest(read.value));
}

/**
 * Whether core's merge is asked: only with the read's key, never for bytes the verdict says are this
 * browser's own under another key (`rekey`: the next write is this browser's own state under the read
 * key), and never for the bytes the person chose to replace (verdicts.ts): core's copy stays `stale`
 * from that choice, so the write that follows goes.
 */
export const merges = (key: ValueSealKey | null, judged: Kept) => key !== null && judged.replaced !== true && judged.verdict !== 'key-changed' && judged.verdict !== 'rekey' && judged.verdict !== 'no-key';

// ---- Step 6: core's merge ----

/** The bytes a merge takes: null for a value too large to hand over (core then keeps it from being written over). */
const bytesOf = (value: Uint8Array) => (oversized(value) ? null : encodeBase64Url(value));

/** A read value says how much its passkey holds: a value of ours fit; one cut short of this browser's own write did not (capacity.ts). */
async function learn(credentialId: string, value: Uint8Array | null, ours: boolean): Promise<void> {
  saveCapacity(credentialId, learnedFromRead(capacityOf(credentialId), value, ours, value ? await bytesDigest(value) : null));
}

/** The keys of a diverged history as the screen shows them: by the name this browser gave each (never a file's label, DESIGN 33.5), else the date of the epoch that added it. */
async function shownHistories(author: Author, histories: { here: HistoryKey[]; passkey: HistoryKey[] }): Promise<Histories> {
  const { selectedAuthorityChain } = await author.call('publisher.read', { projectId: author.projectId });
  const name = (key: HistoryKey) => passkeyNote(key.credentialId).name ?? null;
  // The passkey's keys come from the merge's answer and never from the bytes: nothing of a refused value is read. The
  // answer names each key's epoch and no date, so a key this browser never saw shows by no date.
  const at = (key: HistoryKey) => (selectedAuthorityChain[key.epoch]?.body.activeKeys.some((k) => k.keyId === key.keyId) ? (selectedAuthorityChain[key.epoch]!.body.createdAt ?? null) : null);
  return { here: histories.here.map((key) => ({ name: name(key), added: at(key) })), passkey: histories.passkey.map((key) => ({ name: name(key), added: at(key) })) };
}

/**
 * value.merge with what the passkey held, under the session the read just completed. Bytes that do not
 * open go too, and so do no bytes from a passkey this browser saw hold a value (`heldValue`): core then
 * keeps the copy `ahead`, so nothing writes over them unless the person chooses (MP2-202). A passkey
 * known to hold no large blob reads nothing, so there is nothing to merge.
 */
export async function merge(author: Author, read: ReadAssertion, judged: Kept): Promise<Read> {
  const { value, credentialId } = read;
  if (value === null && supportOf(credentialId) === 'unsupported') return nothing(judged);
  const heldValue = value === null && heldBefore(capacityOf(credentialId));
  try {
    const merged = await author.call2('value.merge', { projectId: author.projectId, bytes: value === null ? '' : bytesOf(value), ...(heldValue ? { heldValue } : {}) });
    const ours = merged.outcome !== 'refused';
    await learn(credentialId, value, ours);
    if (ours && value) noteLastValue(credentialId, { name: encodeBase64Url(await valueDigest(value)), bytes: await bytesDigest(value), wrote: false });
    const forks = merged.forks
      .filter((fork) => fork.kept === 'other-browser' && fork.republished.length > 0)
      .map((fork) => ({ publicationId: fork.publicationId, moves: fork.republished.map(({ from, to }) => ({ from, to })) }));
    const out: Read = { changed: merged.outcome === 'merged', needs: merged.needs, forks, resign: merged.resign, judged, outcome: merged.outcome };
    return merged.histories ? { ...out, histories: await shownHistories(author, merged.histories) } : out;
  } catch (error) {
    // A diagnostic that names only the code, never the value.
    console.info(`passkey value ignored: ${(error as { error?: { diagnosticCode?: string } })?.error?.diagnosticCode ?? 'error'}`);
    await learn(credentialId, value, false);
    // Nothing of the bytes was taken, and the session's basis already names them (build review 32 L1): the session
    // ends, so no write goes over them until a read is merged, and the read reports a refusal, so the act stops.
    await sessions().end(author.projectId);
    return { ...nothing(judged), outcome: 'refused' };
  }
}

// ---- A read of this browser's publisher's own passkey ----

/** Whether this browser holds a publication of this publisher (32.20 C2): only such a browser is offered "Replace". */
async function holdsPublications(author: Author): Promise<boolean> {
  const identity = await author.call2('identity.read', { projectId: author.projectId }).catch(() => null);
  return (identity?.publications ?? 0) > 0;
}

/**
 * Unlock, the read in front of a write, the settings "Save" read, "Check your passkey": the assertion
 * checked against the publisher's active keys (with `store`, the passkey that answered becomes the one
 * Studio asks for first), then judged, the session completed and the value merged. Throws PasskeyError.
 */
export async function readOwn(profile: VerifierProfile, author: Author, store: Pick<StudioStore, 'preferCredential'> | null, assertion: Assertion): Promise<Read> {
  const { publisher, selectedAuthorityChain } = await author.call('publisher.read', { projectId: author.projectId });
  if (!publisher) throw new PasskeyError('rejected', 'no-publisher');
  const active = selectedAuthorityChain.at(-1)?.body.activeKeys ?? [];
  const verified = await verifyUnlock(assertion, assertion.challenge, active, profile);
  if (!verified.ok) throw new PasskeyError('rejected', verified.failure);
  // `store` null: a read in front of a write to another passkey (one just added), which does not change the passkey Studio asks for first.
  if (store && unlockKey(active, publisher.credentials)?.keyId !== verified.key.keyId) {
    const saved = await store.preferCredential(author.projectId, verified.key.keyId);
    if (saved.kind !== 'ok') throw new PasskeyError('rejected', 'storage');
  }
  const { key, judged, read } = await judgeRead(assertion, await holdsPublications(author), profile);
  await completeRead(author.projectId, read, verified.key.keyId, key, judged);
  return merges(key, judged) ? merge(author, read, judged) : nothing(judged);
}

// ---- A login: the read that decides which account opens (DESIGN 33.3) ----

/** What a login's discovery read brought, judged and not kept: the value's publisher and key history when it opened under the read's key (login.ts). */
export type Discovered = {
  key: ValueSealKey | null;
  judged: Judged;
  read: ReadAssertion;
  value: { publisher: PublisherRecord; chain: AuthorityCertificate[]; authorizedBy: string } | null;
  keep: () => Promise<Kept>;
};

/**
 * "Sign in": one discoverable read. The value is opened by the one reader with `held: null` under the
 * key the read derived; `readBy` verifies the sign-in's own assertion against the active keys the
 * value's verified key history gives. Nothing is written: login.ts decides, then keeps.
 */
export async function discoverRead(profile: VerifierProfile, assertion: Assertion): Promise<Discovered> {
  const { key, judged, read, keep } = await judgeOnly(assertion, false, profile);
  const { value } = read;
  let failure: string | null = null;
  const opened =
    key && value && judged.verdict === 'vouched'
      ? await openValue(value, {
          profile,
          held: null,
          key,
          readBy: async (active: readonly KeyDescriptor[]) => {
            const verified = await verifyUnlock(read, read.challenge, active, profile);
            if (!verified.ok) failure = verified.failure;
            return verified.ok ? verified.key.keyId : null;
          },
        })
      : null;
  if (failure !== null) throw new PasskeyError('rejected', failure);
  if (!opened?.ok) return { key, judged, read, value: null, keep };
  const { value: vouched } = opened;
  // A history that verified inside openValue; checked once more as the gate stores it.
  await verifyAuthorityChain(vouched.publisher, vouched.authorityChain, profile, '/authorityChain', '/publisher', { epochZeroApproval: 'optional' });
  return { key, judged, read, value: { publisher: vouched.publisher, chain: vouched.authorityChain, authorizedBy: opened.authorizedBy }, keep };
}

// ---- The first visit (32.19 part 5) ----

/**
 * After the identity passkey is made and its publisher saved. A creation that returned a key sets a
 * provisional pin; where that key is measured to be the read key, the creation completes a read with
 * the basis "nothing held", so the first publish is one prompt. `no-prf`: Studio signs and does not
 * write (the copy is `unsupported`, as for a passkey with no large blob). Otherwise the first write
 * runs a read first, from the same tap.
 */
export async function afterCreation(projectId: string, created: Pick<Created, 'credentialId' | 'creation' | 'attachment' | 'transports'>, keyId: string): Promise<void> {
  const roaming = isSecurityKey(created.transports);
  noteMadeHere(created.credentialId, roaming);
  // DESIGN 33.7, H1: the account this browser made the passkey for, once its creation committed. No file can set it.
  notePasskey(created.credentialId, { made: projectId });
  const { creation } = created;
  if (creation.kind === 'no-prf') return void keepVerdict(created.credentialId, { verdict: 'no-key', write: false, replace: 'withheld' });
  if (creation.kind !== 'key') return;
  const attachment = ownAuthenticatorAnswered(created.attachment, roaming);
  const pin = pinAfter(pinOf(created.credentialId), { kind: 'created', mine: creation.key.keyCheck, attachment });
  if (pin) savePin(created.credentialId, pin);
  if (!creationKeyIsTheReadKey(navigator.userAgent, creationKeyDiffers())) return;
  await sessions().completeRead(projectId, { credentialId: created.credentialId, keyId, key: creation.key }, NO_VALUE);
  keepVerdict(created.credentialId, { verdict: 'empty', write: true, replace: 'withheld' });
}
