// Every passkey prompt Studio makes (DESIGN 27.5, 32.18, 32.19). Each prompt is two steps: `arm*`
// builds the whole create() or get() request before the button that causes it is enabled (any
// hashing happens there), and `create`, `sign`, `writeOnly` or `read` is the one call a click handler
// makes. A write goes only in a get() that allows exactly one credential, and never with a read. A
// write is carried prepared and unsealed (32.18 N1): at the tap, with nothing else before the prompt,
// the click path checks the session synchronously (`tapReady`), seals the write with the key of the
// session it names, and calls get(). PRF is asked only in create() and in reads (32.19 part 3).
import {
  challengeFor,
  decodeBase64Url,
  encodeBase64Url,
  encodeUserHandle,
  verifyRegistration,
  type ChallengeInput,
  type PublicKey,
  type VerifierProfile,
} from '@manifest/protocol';
import { deriveValueKey, type ValueSealKey } from '@manifest/protocol/v2';
import type { Ceremony, HeadCeremony, SaveCeremony, SignedCeremony } from '@manifest/core';
import type { Transport } from '@manifest/adapters-browser';
import { holdUpdates } from './update';
import { capacityOf, noteCreated, noteWholeRefusal } from './capacity';
import { notePasskey } from './passkey-note';
import { bytesDigest, closeReadExtensions, createExtensions, readExtensions, readValue, recordCreated, supportOf, writeOutcome } from './passkey-value';
import { keyAtCreation, refusedWholeForItsWrite, sealsAtTheTap, sizeRefused } from './platform';
import { sessions, type TapCheck } from './session';
import { noteWrote, type Wrote } from './verdicts';
import { NOT_SHOWN, shownFor } from './shown';
import { WITHDRAWN_TEXT, withdrawn } from './withdraw';

/**
 * A passkey prompt that did not give what was asked. `too-large`: the browser refused the whole get()
 * over the size of the write. `withdrawn`: this tab's prompts are withdrawn (withdraw.ts), so the
 * browser was not asked; its message is the line to show.
 */
export class PasskeyError extends Error {
  constructor(
    readonly reason: 'cancelled' | 'too-large' | 'rejected' | 'not-recoverable' | 'no-user-handle' | 'withdrawn',
    detail: string,
    /** For a `withdrawn` tap whose write the session no longer allows: what the tap check said. The surface runs the read and prepares again (act.ts). */
    readonly tap: Exclude<TapCheck, 'ok'> | null = null,
  ) {
    super(detail);
  }
}

/** The write a ceremony carries: prepared by core, sealed only at the tap. */
export type PreparedWrite = NonNullable<SignedCeremony['write']>;

/** What a tap says when its write's session no longer holds: the act's own button runs a read first (act.ts). */
export const READ_FIRST = 'Studio reads your passkey before it saves to it.';

const ES256 = -7;
const TRANSPORTS: readonly string[] = ['usb', 'nfc', 'ble', 'internal', 'hybrid'] satisfies Transport[];

/**
 * DESIGN 33.6, N2: the ceremonies in flight in this tab, each from its prompt to its commit's answer. A Lock
 * that reaches the tab lets them end first (watch.ts); nothing else in flight holds it (build review 33b F4).
 */
let ceremonies = 0;
const ceremoniesEnded = new Set<() => void>();
export function holdCeremony<T>(work: Promise<T>): Promise<T> {
  ceremonies++;
  const release = () => {
    ceremonies--;
    for (const listener of ceremoniesEnded) listener();
  };
  work.then(release, release);
  return work;
}
export const ceremonyInFlight = () => ceremonies > 0;
/** Resolves once no ceremony is in flight. */
export const ceremoniesSettled = () =>
  new Promise<void>((resolve) => {
    const settled = () => ceremonies === 0 && (ceremoniesEnded.delete(settled), resolve());
    ceremoniesEnded.add(settled);
    settled();
  });

/** Waits for the browser's answer to a create() or get() the caller has already started, holding reloads meanwhile. */
async function answer(started: Promise<Credential | null>): Promise<PublicKeyCredential> {
  let credential: Credential | null;
  try {
    credential = await holdUpdates(holdCeremony(started));
  } catch (error) {
    if (error instanceof PasskeyError) throw error;
    throw new PasskeyError('cancelled', error instanceof Error ? error.name : 'ceremony failed');
  }
  if (!credential) throw new PasskeyError('cancelled', 'no credential returned');
  const publicKeyCredential = credential as PublicKeyCredential;
  if (credential.type !== 'public-key' || credential.id !== encodeBase64Url(new Uint8Array(publicKeyCredential.rawId))) throw new PasskeyError('rejected', 'credential-identity');
  return publicKeyCredential;
}

/** DESIGN 33.6: the check of the account this tab is logged into, run before every prompt (watch.ts). */
let guard: (() => boolean) | null = null;
export function guardPrompts(check: () => boolean): () => void {
  guard = check;
  return () => {
    if (guard === check) guard = null;
  };
}

/** Why no prompt may start in this tab now, or null: its prompts are withdrawn, or its account is locked or idle. */
export function refusedPrompt(): PasskeyError | null {
  const why = guard && !guard() ? 'locked' : withdrawn();
  return why ? new PasskeyError('withdrawn', WITHDRAWN_TEXT[why]) : null;
}

/**
 * A browser call that throws synchronously (no WebAuthn here) becomes a rejected promise, so `answer`
 * reports it. Once this tab's prompts are withdrawn the browser is not called at all.
 */
function started(call: () => Promise<Credential | null>): Promise<Credential | null> {
  const refused = refusedPrompt();
  if (refused) return Promise.reject(refused);
  try {
    return call();
  } catch (error) {
    return Promise.reject(error);
  }
}

// ---- Signing: a ceremony core prepared, or a challenge input this file hashes ----

/**
 * `head`: the head ceremony this get() signs, when it signs one. Its prompt is made only once the
 * screen has drawn what it covers (shown.ts). `write`: prepared, not sealed. `sealed`: where
 * `sealsAtTheTap` is false, the seal started when armed. `readsValue`: the account close's get(),
 * which also reads the large blob (32.18, "The folds") and never evaluates the PRF.
 */
export type ArmedSign = { options: CredentialRequestOptions; credentialId: string; input: ChallengeInput | SignedCeremony['input']; write: PreparedWrite | null; sealed?: Promise<Uint8Array>; head?: HeadCeremony; readsValue?: boolean };

const allow = (ids: readonly string[]) => ids.map((id) => ({ type: 'public-key' as const, id: decodeBase64Url(id) }));

/** Seals a prepared write with the key of the session it names (32.18 N1). Rejects when that session is gone or this tab holds no key for it. */
const seal = (write: PreparedWrite) => sessions().seal({ session: write.session, previous: decodeBase64Url(write.previous), stream: decodeBase64Url(write.stream) });

/** Where seals cannot wait for the tap (`sealsAtTheTap` false), a write is sealed when it is armed; the tap's checks stay as they are. A failed early seal fails the tap. */
function sealedEarly(write: PreparedWrite | null): Promise<Uint8Array> | undefined {
  if (write === null || sealsAtTheTap()) return undefined;
  const sealed = seal(write);
  sealed.catch(() => {});
  return sealed;
}

function armed(profile: VerifierProfile, challenge: Uint8Array<ArrayBuffer>, credentialId: string, input: ArmedSign['input'], write: PreparedWrite | null): ArmedSign {
  const prepared: ArmedSign = { options: { publicKey: { rpId: profile.rpId, challenge, allowCredentials: allow([credentialId]), userVerification: 'required', extensions: {} } }, credentialId, input, write };
  const sealed = sealedEarly(write);
  return sealed ? { ...prepared, sealed } : prepared;
}

/** The get() for a head or close ceremony core prepared: its one credential, its challenge, and its write unless that passkey is known to hold no large blob. */
export function armCeremony(profile: VerifierProfile, ceremony: SignedCeremony): ArmedSign {
  const write = ceremony.write !== null && supportOf(ceremony.credentialId) !== 'unsupported' ? ceremony.write : null;
  const prepared = armed(profile, decodeBase64Url(ceremony.challenge), ceremony.credentialId, ceremony.input, write);
  // A close signs no head. Every other signed ceremony does, and carries what it covers.
  return ceremony.kind === 'close' ? prepared : { ...prepared, head: ceremony };
}

/**
 * The get() for a version 1 challenge (adding or retiring an identity passkey, recovery, the account
 * close): hashed here, before the button is enabled. `readsValue`: the same get() reads the large blob
 * (the account close, 32.18 "The folds"). No PRF: its assertion leaves the device (32.19 part 3).
 */
export async function armProof(profile: VerifierProfile, input: ChallengeInput, credentialId: string, { readsValue = false }: { readsValue?: boolean } = {}): Promise<ArmedSign> {
  const prepared = armed(profile, (await challengeFor(input)) as Uint8Array<ArrayBuffer>, credentialId, input, null);
  if (!readsValue) return prepared;
  return { ...prepared, readsValue, options: { publicKey: { ...prepared.options.publicKey!, extensions: closeReadExtensions() } } };
}

/**
 * The tap's check, with no await (32.18 N1): `ok` when the armed write may be sealed now, or there is
 * none. Anything else makes no prompt: the act runs a read first (act.ts). A surface calls it first in
 * its click handler, so a read that must come first is the tap's first prompt.
 */
export const tapReady = (armed: { write: PreparedWrite | null; credentialId: string }): TapCheck => (armed.write === null ? 'ok' : sessions().tapCheck(armed.write, armed.credentialId));

/** The options with the sealed write in them. */
const withWrite = (options: CredentialRequestOptions, write: Uint8Array): CredentialRequestOptions => ({ ...options, publicKey: { ...options.publicKey!, extensions: { ...(options.publicKey!.extensions ?? {}), largeBlob: { write } } as AuthenticationExtensionsClientInputs } });

/** The bytes to write at this tap, after the tap check: sealed now, or when armed where seals cannot wait. Throws PasskeyError `withdrawn` with the check's answer, and makes no prompt. */
async function sealAtTap(armed: { write: PreparedWrite | null; credentialId: string; sealed?: Promise<Uint8Array> }): Promise<Uint8Array | null> {
  // A tab whose prompts are withdrawn, or whose account locked, says so first: no read would help it.
  const refused = refusedPrompt();
  if (refused) throw refused;
  const check = tapReady(armed);
  if (check !== 'ok') throw new PasskeyError('withdrawn', READ_FIRST, check);
  if (armed.write === null) return null;
  try {
    return await (armed.sealed ?? seal(armed.write));
  } catch {
    // The session changed between the check and the seal: no prompt, and the act reads first.
    throw new PasskeyError('withdrawn', READ_FIRST, 'changed');
  }
}

/**
 * What a tap with a write leaves the session (32.16 MP2-227, 32.18 N4): call it once the commit's
 * outcome is known. `asked`: the write went with the call (false when the call was made again without
 * it after the browser refused the whole request). A committed write moves the basis's name; any other
 * write that was asked ends the session, so the next tap reads the passkey back.
 */
export async function settleWrite(write: PreparedWrite | null, outcome: Outcome, committed: boolean): Promise<void> {
  if (write === null) return;
  if (committed && outcome.written === true && outcome.wrote) noteWrote(outcome.wrote);
  await sessions().noteWrite(write.session, { asked: outcome.asked, written: outcome.written, committed, digest: decodeBase64Url(write.name) });
}

/** What a tap did to the passkey: `asked`, the write went; `written`, the answer; `wrote`, what was written when it was. */
export type Outcome = { asked: boolean; written: boolean | null; wrote: Wrote | null };

/** The record of a sealed write that went, for `noteWrote` once it is committed. */
async function wroteOf(credentialId: string, write: PreparedWrite, bytes: Uint8Array, digest: string): Promise<Wrote> {
  return { credentialId, keyCheck: bytes.slice(1, 17), name: decodeBase64Url(write.name), bytes: digest };
}

/**
 * Runs `commit` for a performed tap and settles the session after it. Every surface that commits a
 * ceremony with a write goes through here, so no write is left without its `noteWrite`.
 */
export function committing<T>(write: PreparedWrite | null, performed: Outcome, commit: () => Promise<T>): Promise<T> {
  return holdCeremony(
    (async () => {
      try {
        const done = await commit();
        await settleWrite(write, performed, true);
        return done;
      } catch (error) {
        await settleWrite(write, performed, false);
        throw error;
      }
    })(),
  );
}

/** The proof as the protocol carries it, with the input it answers. */
export type SignedProof<Input> = Input & { profile: 'webauthn-es256-v1'; credentialId: string; clientDataJSON: string; authenticatorData: string; signature: string };

/**
 * The prompt for an armed signature. Call it first in the click handler, after `tapReady`. In order,
 * and nothing else before the prompt: the covers check (shown.ts), the tap check, the seal, the get().
 * `written` is null when no write was asked, the browser has no large blob, or the write was left out;
 * `asked` says whether the write went. Chromium refuses the whole get() over a write larger than it
 * allows, before it asks the authenticator: when `refusedWholeForItsWrite` says so (platform.ts; never
 * by the error's name, since engines differ), the same get() is made again without the write, so the
 * tap still signs, and the refusal is learned only once that call is answered (capacity.ts).
 */
export async function sign<Input extends ArmedSign['input']>(prepared: ArmedSign & { input: Input }): Promise<Outcome & { proof: SignedProof<Input>; value: Uint8Array | null }> {
  // The one door (DESIGN 29.3 item 9): a head is signed only when the publication it belongs to and everything unsigned it
  // covers are on the screen now, drawn from the ceremony itself. Otherwise the browser is not asked.
  if (prepared.head && !shownFor(prepared.head)) throw new PasskeyError('withdrawn', NOT_SHOWN);
  const bytes = await sealAtTap(prepared);
  const options = bytes ? withWrite(prepared.options, bytes) : prepared.options;
  const focused = documentFocused();
  const from = performance.now();
  let asserted: PublicKeyCredential;
  let write = bytes;
  try {
    asserted = await answer(started(() => navigator.credentials.get(options)));
  } catch (error) {
    if (!(bytes && refusedWholeForItsWrite({ error, elapsedMs: performance.now() - from, focused, bytes: bytes.length, largestWritten: largestWritten(prepared.credentialId) }))) throw error;
    write = null;
    const certain = sizeRefused(error, bytes.length);
    if (certain) noteWholeRefusal(prepared.credentialId, bytes);
    asserted = await answer(started(() => navigator.credentials.get(prepared.options)));
    if (!certain) noteWholeRefusal(prepared.credentialId, bytes);
  }
  if (asserted.id !== prepared.credentialId) throw new PasskeyError('rejected', 'credential-mismatch');
  const response = asserted.response as AuthenticatorAssertionResponse;
  const digest = write ? await bytesDigest(write) : null;
  return {
    proof: {
      profile: 'webauthn-es256-v1',
      ...prepared.input,
      credentialId: prepared.credentialId,
      clientDataJSON: encodeBase64Url(new Uint8Array(response.clientDataJSON)),
      authenticatorData: encodeBase64Url(new Uint8Array(response.authenticatorData)),
      signature: encodeBase64Url(new Uint8Array(response.signature)),
    } as SignedProof<Input>,
    written: writeOutcome(prepared.credentialId, asserted, write, digest),
    asked: write !== null,
    wrote: write && digest ? await wroteOf(prepared.credentialId, prepared.write!, write, digest) : null,
    // The account close's get() reads the large blob too: what it held, for Delete account's check (32.20 C4).
    value: prepared.readsValue ? readValue(asserted.id, asserted) : null,
  };
}

/** Whether the page had focus at the call: a refusal for want of focus is not a refusal of the write. */
const documentFocused = () => {
  try {
    return document.hasFocus();
  } catch {
    return false;
  }
};

/** The largest value this browser saw this passkey hold: a write no larger was not what the browser refused. */
const largestWritten = (credentialId: string) => {
  const c = capacityOf(credentialId);
  return Math.max(c.proven, c.last?.length ?? 0);
};

// ---- Writing only: Save, and the value onto a passkey just added (value.prepareSave) ----

export type ArmedWrite = { options: CredentialRequestOptions; credentialId: string; write: PreparedWrite; sealed?: Promise<Uint8Array> };

/** The get() for a save ceremony: its one credential, its challenge (nothing it returns is kept), and the write, sealed at the tap. */
export function armWrite(profile: Pick<VerifierProfile, 'rpId'>, ceremony: SaveCeremony): ArmedWrite {
  const challenge = decodeBase64Url(ceremony.challenge) as Uint8Array<ArrayBuffer>;
  const prepared: ArmedWrite = { options: { publicKey: { rpId: profile.rpId, challenge, allowCredentials: allow([ceremony.credentialId]), userVerification: 'required', extensions: {} } }, credentialId: ceremony.credentialId, write: ceremony.write };
  const sealed = sealedEarly(ceremony.write);
  return sealed ? { ...prepared, sealed } : prepared;
}

/** Either prompt a prepared ceremony asks for: a head or a close signed (and the value written), or the value written alone. */
export type ArmedCeremony = { ceremony: SignedCeremony; armed: ArmedSign } | { ceremony: SaveCeremony; armed: ArmedWrite };

export const armAny = (profile: VerifierProfile, ceremony: Ceremony): ArmedCeremony =>
  ceremony.kind === 'save' ? { ceremony, armed: armWrite(profile, ceremony) } : { ceremony, armed: armCeremony(profile, ceremony) };

/** What a performed ceremony gives its commit, and what `committing` settles the session with. */
export type Performed = Outcome & { proof: SignedProof<SignedCeremony['input']> | null };

/** The prompt for an armed ceremony, first in the click handler after `tapReady`: what ceremony.commit takes. */
export async function perform(ready: ArmedCeremony): Promise<Performed> {
  if (ready.ceremony.kind === 'save') return { proof: null, ...(await writeOnly(ready.armed as ArmedWrite)) };
  const { proof, written, asked, wrote } = await sign(ready.armed as ArmedSign & { input: SignedCeremony['input'] });
  return { proof, written, asked, wrote };
}

/**
 * The prompt for an armed write. Call it first in the click handler, after `tapReady`. `written` null
 * when the browser has no large blob. A get() that `refusedWholeForItsWrite` says was refused for its
 * write's size is made once more without the write, as `sign` does: only an answer to that call
 * shows the refusal was the browser's and not a quick cancel, so only then is the limit learned
 * (capacity.ts) and the tap ends `too-large`; the next tap writes what fits. A cancel of either call
 * is a cancel, and nothing is learned.
 */
export async function writeOnly(prepared: ArmedWrite): Promise<Outcome> {
  const bytes = (await sealAtTap(prepared))!;
  const focused = documentFocused();
  const from = performance.now();
  let asserted: PublicKeyCredential;
  try {
    asserted = await answer(started(() => navigator.credentials.get(withWrite(prepared.options, bytes))));
  } catch (error) {
    if (!refusedWholeForItsWrite({ error, elapsedMs: performance.now() - from, focused, bytes: bytes.length, largestWritten: largestWritten(prepared.credentialId) })) throw error;
    // Nothing is signed or written by this call; its answer is what tells a refusal from a cancel, unless the error already said so.
    if (!sizeRefused(error, bytes.length)) await answer(started(() => navigator.credentials.get(prepared.options)));
    noteWholeRefusal(prepared.credentialId, bytes);
    throw new PasskeyError('too-large', 'refused whole');
  }
  if (asserted.id !== prepared.credentialId) throw new PasskeyError('rejected', 'credential-mismatch');
  const digest = await bytesDigest(bytes);
  return { written: writeOutcome(prepared.credentialId, asserted, bytes, digest), asked: true, wrote: await wroteOf(prepared.credentialId, prepared.write, bytes, digest) };
}

// ---- Reading: unlock, the read in front of a write, "Check your passkey" and sign-in ----

export type ArmedRead = { options: CredentialRequestOptions; challenge: Uint8Array<ArrayBuffer> };

/** A get() that reads the value of whichever of `credentialIds` answers; none: any passkey of this site (sign-in). Nothing is signed. */
export function armRead(profile: VerifierProfile, credentialIds: readonly string[]): ArmedRead {
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  return { challenge, options: { publicKey: { rpId: profile.rpId, challenge, allowCredentials: allow(credentialIds), userVerification: 'required', extensions: readExtensions() } } };
}

/**
 * An assertion as the browser returned it, with the user handle, the value it read, the PRF result
 * and how the passkey answered. `prf` goes to `keyFromRead` in read.ts and nowhere else: it is never
 * stored, logged or posted (tests/unit/prf-scan.test.ts, T-K4); read.ts drops it at its door.
 */
export type Assertion = {
  credentialId: string;
  rawId: Uint8Array;
  clientDataJSON: Uint8Array;
  authenticatorData: Uint8Array;
  signature: Uint8Array;
  userHandle: Uint8Array | null;
  value: Uint8Array | null;
  challenge: Uint8Array<ArrayBuffer>;
  prf: Uint8Array | null;
  /** `authenticatorAttachment`: `platform`, `cross-platform`, or null where the browser does not say. */
  attachment: string | null;
};

/** `getClientExtensionResults().prf.results.first`, as bytes, or null. */
function prfResult(credential: PublicKeyCredential): Uint8Array | null {
  const first = (credential.getClientExtensionResults() as { prf?: { results?: { first?: unknown } } }).prf?.results?.first;
  if (first instanceof ArrayBuffer) return new Uint8Array(first);
  return ArrayBuffer.isView(first) ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength) : null;
}

/** The prompt for an armed read. Call it first in the click handler. A read with no allow list is a login's, which notes nothing of the passkey until it has chosen an account (DESIGN 33.3, L6). */
export async function read(prepared: ArmedRead): Promise<Assertion> {
  const asserted = await answer(started(() => navigator.credentials.get(prepared.options)));
  const response = asserted.response as AuthenticatorAssertionResponse;
  const login = prepared.options.publicKey?.allowCredentials?.length === 0;
  return {
    credentialId: asserted.id,
    rawId: new Uint8Array(asserted.rawId),
    clientDataJSON: new Uint8Array(response.clientDataJSON),
    authenticatorData: new Uint8Array(response.authenticatorData),
    signature: new Uint8Array(response.signature),
    userHandle: response.userHandle ? new Uint8Array(response.userHandle) : null,
    value: readValue(asserted.id, asserted, !login),
    challenge: prepared.challenge,
    prf: prfResult(asserted),
    attachment: asserted.authenticatorAttachment ?? null,
  };
}

// ---- Creating: the identity at the gate ----

export type ArmedCreate = { options: CredentialCreationOptions; userHandle: Uint8Array<ArrayBuffer>; name: string; challenge: Uint8Array<ArrayBuffer>; createdAt: string };

function armCreate(profile: VerifierProfile, userHandle: Uint8Array<ArrayBuffer>, name: string, createdAt: string): ArmedCreate {
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  return {
    userHandle,
    name,
    challenge,
    createdAt,
    options: {
      publicKey: {
        rp: { id: profile.rpId, name: 'manifest.page' },
        user: { id: userHandle, name, displayName: name },
        challenge,
        pubKeyCredParams: [{ type: 'public-key', alg: ES256 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        // No excludeCredentials: Chromium refuses a create that excludes a passkey on the same device, and iOS ignores it.
        extensions: createExtensions(),
      },
    },
  };
}

/** The identity passkey: its user handle encodes the minute it is made (sign-in rebuilds the publisher from it), so it is armed at the tap. */
export function armIdentity(profile: VerifierProfile, name: (at: Date) => string): ArmedCreate {
  const now = Date.now();
  return armCreate(profile, encodeUserHandle(now, crypto.getRandomValues(new Uint8Array(24))), name(new Date(now)), new Date(now).toISOString());
}

/**
 * What a creation's PRF gave (32.19 part 5, `keyAtCreation`): a key, derived here at once so the 32
 * bytes go no further; `read-first`, a passkey with PRF that gave no result at creation; `no-prf`.
 */
export type CreationKey = { kind: 'key'; key: ValueSealKey } | { kind: 'read-first' } | { kind: 'no-prf' };

/** A creation's PRF outcome, from what create() returned. */
export async function creationKeyOf(credential: PublicKeyCredential): Promise<CreationKey> {
  const outcome = keyAtCreation(credential.getClientExtensionResults() as Parameters<typeof keyAtCreation>[0]);
  return outcome.kind === 'key' ? { kind: 'key', key: await deriveValueKey(outcome.prf) } : outcome;
}

export type Created = { credentialId: string; rawId: Uint8Array; publicKey: PublicKey; userHandle: string; name: string; transports: Transport[]; createdAt: string; creation: CreationKey; attachment: string | null };

/** The prompt for an armed create. Call it first in the click handler. The new credential is checked here. */
export async function create(prepared: ArmedCreate, profile: VerifierProfile): Promise<Created> {
  const made = await answer(started(() => navigator.credentials.create(prepared.options)));
  const attestation = made.response as AuthenticatorAttestationResponse;
  const rawId = new Uint8Array(made.rawId);
  recordCreated(made.id, made);
  const registration = await verifyRegistration(
    { credentialId: rawId, clientDataJSON: new Uint8Array(attestation.clientDataJSON), authenticatorData: new Uint8Array(attestation.getAuthenticatorData()), challenge: prepared.challenge },
    profile,
  );
  if (!registration.ok) throw new PasskeyError('rejected', registration.failure);
  const transports = attestation.getTransports().filter((transport) => TRANSPORTS.includes(transport)) as Transport[];
  noteCreated(made.id, transports);
  // DESIGN 33.5, I3: the name and handle are kept at the creation, before anything is saved.
  notePasskey(made.id, { name: prepared.name, handle: encodeBase64Url(prepared.userHandle) });
  return { credentialId: made.id, rawId, publicKey: registration.publicKey, userHandle: encodeBase64Url(prepared.userHandle), name: prepared.name, transports, createdAt: prepared.createdAt, creation: await creationKeyOf(made), attachment: made.authenticatorAttachment ?? null };
}

// ---- What a failed prompt says ----

export const PASSKEY_CANCELLED = 'Cancelled. Nothing was saved.';
export const NOT_SIGNED = 'Cancelled. Nothing was signed.';
export const NOT_DELETED = 'Cancelled. Nothing was deleted.';
/** A prepared prompt whose ground moved (another tab, a read): the button is prepared again. */
export const CHANGED = 'Changed in another tab. Try again.';
/** A prepared prompt a script's prepare replaced (held.ts): the button waits until it is prepared again. */
export const REPLACED = 'A script on this page changed this. Try again.';

/**
 * What a tap says when its commit was refused after the prompt: whether the passkey was written is
 * part of what happened. `written` is the get()'s answer for a write it asked (null: the browser did
 * not say), false when it asked none; `not` names what did not happen ("Not published").
 */
export function refusedAfterPrompt(written: boolean | null, not: string, otherwise: string): string {
  if (written === true) return `${not}, but the passkey was written. Try again.`;
  if (written === null) return `${not}. The passkey may have been written. Try again.`;
  return otherwise;
}

/** A write the passkey refused: the next tap offers less. */
export const TOO_LARGE = 'The passkey could not store this. Back up, then try again.';

/** What a failed ceremony at the gate says to the writer. Nothing is ever saved by one. */
export function ceremonyProblem(error: PasskeyError, _signIn: boolean): string {
  switch (error.reason) {
    case 'cancelled':
      return PASSKEY_CANCELLED;
    case 'too-large':
      return TOO_LARGE;
    case 'not-recoverable':
      return error.message === 'user-handle-length'
        ? 'This passkey was added on another device. Restore a backup here to use it.'
        : 'This passkey cannot sign in here. Restore a backup.';
    case 'no-user-handle':
      return 'This passkey cannot sign in here. Try another device, or restore a backup.';
    case 'withdrawn':
      return error.message;
    case 'rejected':
      console.warn(error.message);
      return 'The passkey could not be verified. Try again.';
  }
}
