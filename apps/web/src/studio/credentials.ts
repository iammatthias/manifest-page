/**
 * Adding and retiring a publisher's passkeys, for Studio's screens (PROTOCOL.md section 4,
 * MP-PUB-005, MP-LOC-007). Each function returns a plain state the screen shows with its
 * `message`, and reports each passkey prompt as it starts, so the screen can say which passkey
 * to use before the browser asks.
 *
 *   listPasskeys(service, projectId)                        ─▶ PasskeyList
 *   addPasskey(service, projectId, credentials, options)    ─▶ { kind: 'added' } | { kind: 'failed' }
 *   retirePasskey(service, projectId, credentials, keyId)   ─▶ { kind: 'retired' } | { kind: 'failed' }
 *
 * The host gives the author service `credentials: passkeyCredentials(profile).port` once (in
 * write.ts beside the signer), and passes the same object here.
 */
import { decodeBase64Url, encodeBase64Url, type ChallengeInput, type WebAuthnProof } from '@manifest/protocol';
import { SignerError, type ApiError, type AuthorService, type DataOf, type OperationName, type ParamsOf } from '@manifest/core';
import { keyHistory, shortKeyId, type CredentialPort, type KeyEntry, type Registration } from '@manifest/core/custody';
import { Author, AuthorCallError } from './author';
import { PasskeyError, armProof, armRead, armWrite, committing, creationKeyOf, holdCeremony, read, refusedPrompt, sign, tapReady, writeOnly, type CreationKey, type Outcome } from './passkey';
import { passkeyName } from './passkey-name';
import { holdUpdates } from './update';
import { createExtensions, recordCreated } from './passkey-value';
import { noteCreated } from './capacity';
import { mayAsk, notePasskey } from './passkey-note';
import { chained, documentFocus } from './platform';
import { afterCreation, readOwn, stops } from './read';
import { unlockKey } from './gate';
import { observe } from './held';
import { askDeviceToDelete } from './delete-account';

/**
 * A prompt core asked for, waiting for the tap on the button that names it: `fire` makes the
 * prompt and is the first thing that button's click does; `cancel` gives up without one (the
 * dialog closed). `problem` is the line after a cancelled prompt; the same button stays.
 */
export type Waiting = { prompt: Prompt; fire: () => void; cancel: () => void; problem: string | null };

/** Where the screen hears of each waiting prompt (null: none waits). With no listener a prompt starts at once (tests). */
export type Taps = { listener: ((waiting: Waiting | null) => void) | null };

const CANCELLED_NAMES = new Set(['NotAllowedError', 'AbortError']);

/**
 * Runs `start` (the browser call) when the screen's button is tapped. A cancelled prompt leaves the
 * same button waiting with one line; `cancel` rejects with `gaveUp()`; anything else is the caller's failure.
 */
function onTap<T>(taps: Taps, prompt: Prompt, start: () => Promise<T>, cancelled: (error: unknown) => boolean, gaveUp: () => unknown): Promise<T> {
  const listener = taps.listener;
  if (!listener) return start();
  return new Promise<T>((resolve, reject) => {
    const waiting = (problem: string | null): Waiting => ({
      prompt,
      problem,
      cancel: () => {
        listener(null);
        reject(gaveUp());
      },
      fire: () => {
        const started = start();
        listener(null);
        started.then(resolve, (error: unknown) => (cancelled(error) ? listener(waiting('Cancelled.')) : reject(error)));
      },
    });
    listener(waiting(null));
  });
}

/** A passkey prompt the browser is about to show. */
export type Prompt =
  | { step: 'creating' }
  | { step: 'confirming-new' }
  | { step: 'authorizing'; shortId: string }
  | { step: 'saving-new' }
  | { step: 'saving' };

/** The passkey screens' words. Explanations live in the docs (rule 9); failures stay specific. */
export const PASSKEY_COPY = {
  addSecond: 'Add a second passkey as a spare.',
  explainRetire: 'Studio stops accepting it. Its links, old and new, still open.',
  /** While a prompt the person already started waits for the passkey. */
  waiting: 'Waiting for your passkey',
  added: 'Passkey added.',
  addedWithoutList: 'Passkey added. Save to store your publications on it.',
  saved: 'Saved',
  notSaved: 'Not saved. Try again.',
  /** The read before a save stopped it, and no save is offered now (build review 32 M1). */
  notSavedHeld: 'Not saved. This passkey holds what this browser does not.',
  retired: (_shortId: string) => 'Passkey removed.',
  /** After a retirement, where the browser was asked to drop the passkey or not (32.20 D5). Studio cannot see that it did. */
  deleteRetired: 'Delete the old passkey from your password manager on each device. Studio cannot check that it is gone.',
  usedLast: 'This browser',
  addedOn: (date: string) => `Added ${date}`,
} as const;

/** The button that starts a prompt names its step; a screen says no more than that. */
export const promptMessage = (prompt: Prompt): string => ({ creating: 'Create passkey', 'confirming-new': 'Confirm', authorizing: 'Approve', 'saving-new': 'Save to new passkey', saving: 'Saving' })[prompt.step];

/** A credential port that reports each ceremony before it starts, and the browser's error name after. */
export type WatchedCredentials = {
  port: CredentialPort;
  watch(listener: ((prompt: Prompt) => void) | null): void;
  /** The DOMException name of the last failed ceremony, such as InvalidStateError. */
  lastFailure(): string | null;
  /** The relying party the passkeys belong to. */
  rpId: string;
  /** Where each prompt waits for its tap; absent: prompts start at once. */
  taps?: Taps;
  /** The origin and relying party, for the read in front of "Save to new passkey". */
  profile?: { origin: string; rpId: string };
};

export function watched(inner: CredentialPort, shortIdOf: (keyId: string) => string, rpId = ''): WatchedCredentials {
  let listener: ((prompt: Prompt) => void) | null = null;
  let failure: string | null = null;
  const tell = (prompt: Prompt) => listener?.(prompt);
  const track = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      failure = cause instanceof Error ? cause.name : error instanceof Error && !(error instanceof SignerError) ? error.name : null;
      throw error;
    }
  };
  return {
    port: {
      create: (request) => (tell({ step: 'creating' }), track(() => inner.create(request))),
      prove: (input, credentialId) => {
        tell(input.purpose === 'key-accept' ? { step: 'confirming-new' } : { step: 'authorizing', shortId: shortIdOf(input.keyId) });
        return track(() => inner.prove(input, credentialId));
      },
    },
    watch: (next) => {
      listener = next;
      failure = null;
    },
    lastFailure: () => failure,
    rpId,
  };
}

const ES256 = -7;
const TRANSPORTS: readonly string[] = ['usb', 'nfc', 'ble', 'internal', 'hybrid'];

/**
 * WebAuthn in this page. Each prompt waits for the tap on the button that names it (`taps`), with its
 * request built before that button is enabled. Cancellation and absence both arrive as NotAllowedError.
 */
export function webAuthnCredentials(profile: { origin: string; rpId: string }, taps: Taps = { listener: null }): CredentialPort {
  return {
    async create({ challenge, userHandle, userName, excludeCredentialIds }): Promise<Registration> {
      const options: CredentialCreationOptions = {
        publicKey: {
          rp: { id: profile.rpId, name: 'manifest.page' },
          user: { id: decodeBase64Url(userHandle), name: userName, displayName: userName },
          challenge: decodeBase64Url(challenge),
          pubKeyCredParams: [{ type: 'public-key', alg: ES256 }],
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          attestation: 'none',
          excludeCredentials: excludeCredentialIds.map((id) => ({ type: 'public-key' as const, id: decodeBase64Url(id) })),
          extensions: createExtensions(),
        },
      };
      let created: Credential | null;
      try {
        created = await onTap(
          taps,
          { step: 'creating' },
          () => {
            const refused = refusedPrompt();
            return refused ? Promise.reject(refused) : holdUpdates(holdCeremony(navigator.credentials.create(options)));
          },
          (error) => error instanceof Error && CANCELLED_NAMES.has(error.name),
          () => new DOMException('closed', 'NotAllowedError'),
        );
      } catch (error) {
        const failed = new SignerError(error instanceof Error && error.name === 'InvalidStateError' ? 'unavailable' : 'cancelled');
        failed.cause = error;
        throw failed;
      }
      if (!created || created.type !== 'public-key') throw new SignerError('cancelled');
      const credential = created as PublicKeyCredential;
      const credentialId = encodeBase64Url(new Uint8Array(credential.rawId));
      recordCreated(credentialId, credential);
      const response = credential.response as AuthenticatorAttestationResponse;
      const transports = response.getTransports().filter((t) => TRANSPORTS.includes(t)) as Registration['transports'];
      noteCreated(credentialId, transports);
      notePasskey(credentialId, { name: userName, handle: userHandle });
      // The new passkey's key comes from its creation (32.19 part 7), kept in this tab for "Save to new passkey".
      made.set(credentialId, { creation: await creationKeyOf(credential), attachment: credential.authenticatorAttachment ?? null, transports });
      return {
        credentialId,
        clientDataJSON: encodeBase64Url(new Uint8Array(response.clientDataJSON)),
        authenticatorData: encodeBase64Url(new Uint8Array(response.getAuthenticatorData())),
        transports,
      };
    },
    async prove(input: ChallengeInput, credentialId: string) {
      const armed = await armProof(profile, input, credentialId);
      const prompt: Prompt = input.purpose === 'key-accept' ? { step: 'confirming-new' } : { step: 'authorizing', shortId: shortKeyId(input.keyId) };
      try {
        const cancelled = (error: unknown) => error instanceof PasskeyError && error.reason === 'cancelled';
        return (await onTap(taps, prompt, () => sign(armed), cancelled, () => new PasskeyError('cancelled', 'closed'))).proof as WebAuthnProof;
      } catch (error) {
        if (!(error instanceof PasskeyError)) throw error;
        const failed = new SignerError(error.reason === 'cancelled' ? 'cancelled' : 'unavailable');
        failed.cause = error;
        throw failed;
      }
    },
  };
}

/** What a creation in this tab gave, per credential id: its key (in memory only), how it answered, its transports. */
const made = new Map<string, { creation: CreationKey; attachment: string | null; transports: Registration['transports'] }>();

/** Studio's credential provider. Give `.port` to the author service and the whole object to the functions below. */
export function passkeyCredentials(profile: { origin: string; rpId: string }): WatchedCredentials & { taps: Taps } {
  const taps: Taps = { listener: null };
  return { ...watched(webAuthnCredentials(profile, taps), shortKey, profile.rpId), taps, profile };
}

/** The short id of a key, as the passkey list shows it. */
export const shortKey = shortKeyId;

class CallError extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
  }
}

async function call<Op extends OperationName>(service: AuthorService, operation: Op, params: ParamsOf<Op>): Promise<DataOf[Op]> {
  const response = await service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
  if (!response.ok) throw new CallError(response.error);
  return response.data;
}

/** value.prepareSave for the passkey `credentialId`: its save ceremony, `read-needed` when no session is for that passkey, or null when no write is offered. */
async function prepareSaveTo(service: AuthorService, projectId: string, credentialId: string) {
  const answer = await service.call2({ apiVersion: 1, operation: 'value.prepareSave', requestId: crypto.randomUUID(), params: { projectId, credentialId } });
  // Core holds one save per passkey: home's "Save" for the same passkey hears that this one replaced it (held.ts).
  observe(answer);
  if (!answer.ok) return answer.error.code === 'STALE_PREPARATION' && answer.error.diagnosticCode === 'read-needed' ? ('read-needed' as const) : null;
  return answer.data.ceremony?.kind === 'save' ? answer.data.ceremony : null;
}

/** A save to one passkey, armed before its button is enabled: `tap` is the button's first call, `commit` follows its answer. `ceremonyId`: the save core holds for it now, null before a read. */
type ArmedSave = { tap: () => Promise<Outcome | 'needs-tap' | 'stopped'>; commit: (outcome: Outcome) => Promise<'written' | 'unwritten'>; ceremonyId: () => string | null };

/**
 * The whole value written to one passkey (value.prepareSave with its credential id), in a get() that
 * allows only it, under that passkey's own key (32.19 part 7): the key a creation here gave, where that
 * is measured to be the read key, with the basis "nothing held"; else, or when no session is for that
 * passkey, one read of it first, from the same tap. Null when no write is offered.
 */
async function armSave(service: AuthorService, projectId: string, credentials: WatchedCredentials, credentialId: string): Promise<ArmedSave | null> {
  const { selectedAuthorityChain } = await call(service, 'publisher.read', { projectId });
  const keyId = selectedAuthorityChain.at(-1)?.body.activeKeys.find((k) => k.credentialId === credentialId)?.keyId;
  const creation = made.get(credentialId);
  if (keyId && creation) {
    await afterCreation(projectId, { credentialId, ...creation }, keyId);
    // The creation's key is used once: a later save of this passkey reads it.
    made.delete(credentialId);
  }
  let prepared = await prepareSaveTo(service, projectId, credentialId);
  if (prepared === null || !credentials.profile) {
    // No write is offered (or the passkey is gone): asking again would answer the same.
    unfinishedSaves.delete(projectId);
    return null;
  }
  unfinishedSaves.set(projectId, credentialId);
  const profile = { ...credentials.profile };
  const reading = armRead(profile, [credentialId]);
  let armed = prepared === 'read-needed' ? null : armWrite(profile, prepared);
  return {
    ceremonyId: () => (prepared === null || prepared === 'read-needed' ? null : prepared.ceremonyId),
    /**
     * The write, or the read and then the write, chained (32.18, "One tap, two prompts"). `stopped`: the
     * read stops the chain as it stops an act (act.ts), or core offers no write after it, as for a copy the
     * read left `ahead` (build review 32 M1). Nothing is written.
     */
    async tap() {
      if (armed && tapReady(armed) === 'ok') return writeOnly(armed);
      const assertion = await read(reading);
      if (stops(await readOwn(profile, new Author(service, projectId), null, assertion))) return 'stopped';
      prepared = await prepareSaveTo(service, projectId, credentialId);
      if (prepared === null || prepared === 'read-needed') return 'stopped';
      armed = armWrite(profile, prepared);
      const next = armed;
      const second = await chained(() => writeOnly(next), documentFocus(document));
      return second.ok ? second.value : 'needs-tap';
    },
    async commit(outcome) {
      const ceremonyId = (prepared as Exclude<typeof prepared, null | 'read-needed'>).ceremonyId;
      const committed = await committing(armed!.write, outcome, async () => {
        const done = await service.call2({ apiVersion: 1, operation: 'ceremony.commit', requestId: crypto.randomUUID(), params: { projectId, ceremonyId, proof: null, written: outcome.written } });
        if (!done.ok) throw new AuthorCallError(done.error);
        return done;
      }).catch(() => null);
      if (!committed || outcome.written !== true) return 'unwritten';
      unfinishedSaves.delete(projectId);
      return 'written';
    },
  };
}

/**
 * The save to a passkey just added, so that passkey alone signs in and lists every publication. The
 * value carries the key history with the new passkey in it, which exists only once the approval
 * commits: so this is a prompt of its own, after the three that add it, behind its own button.
 * `unwritten`: no write is offered, or it was given up or refused; the dialog then offers "Save"
 * beside that passkey (`unfinishedSaveOf`).
 */
async function saveToPasskey(service: AuthorService, projectId: string, credentials: WatchedCredentials, credentialId: string, onPrompt: (prompt: Prompt) => void): Promise<'written' | 'unwritten'> {
  const armed = await armSave(service, projectId, credentials, credentialId);
  if (!armed) return 'unwritten';
  const prompt: Prompt = { step: 'saving-new' };
  onPrompt(prompt);
  const cancelled = (error: unknown) => error instanceof PasskeyError && error.reason === 'cancelled';
  const taps = credentials.taps ?? { listener: null };
  try {
    let answered = await onTap(taps, prompt, armed.tap, cancelled, () => new PasskeyError('cancelled', 'closed'));
    // The second prompt did not start: the same button makes it with its own tap.
    while (answered === 'needs-tap') answered = await onTap(taps, prompt, armed.tap, cancelled, () => new PasskeyError('cancelled', 'closed'));
    return answered === 'stopped' ? 'unwritten' : armed.commit(answered);
  } catch {
    return 'unwritten';
  }
}

/**
 * A passkey whose copy this session knows lacks this browser's state, by project: one just added
 * whose save did not finish, or the one that stays after a retirement (its copy lacks the retirement
 * until it is written, DESIGN 27.11). The Passkeys dialog shows "Save" beside it.
 */
const unfinishedSaves = new Map<string, string>();

/** The passkey the Passkeys dialog shows "Save" beside, or null. */
export const unfinishedSaveOf = (projectId: string): string | null => unfinishedSaves.get(projectId) ?? null;

/**
 * "Save" beside a stale passkey, armed when the dialog shows it: `run` is the button's first call,
 * one tap that writes this browser's state to the passkey, or reads it and then writes it when no
 * session is for it (32.19 part 5: 2 prompts, one tap). `needs-tap`: the second prompt did not start,
 * and the same button makes it. `stopped`: the read stopped the chain, and nothing was written. Null
 * when no write is offered.
 */
export async function armStaleSave(service: AuthorService, projectId: string, credentials: WatchedCredentials): Promise<{ credentialId: string; ceremonyId: () => string | null; run: () => Promise<'written' | 'unwritten' | 'needs-tap' | 'stopped'> } | null> {
  const credentialId = unfinishedSaves.get(projectId);
  const armed = credentialId === undefined ? null : await armSave(service, projectId, credentials, credentialId);
  if (!armed || credentialId === undefined) return null;
  return {
    credentialId,
    ceremonyId: armed.ceremonyId,
    run: () => {
      const tapped = armed.tap();
      return tapped.then((outcome) => (outcome === 'needs-tap' || outcome === 'stopped' ? outcome : armed.commit(outcome)));
    },
  };
}

export type PasskeyList = {
  publisherId: string;
  /** Active keys first, the one this browser used last at the top, then removed ones. */
  keys: KeyEntry[];
  activeCount: number;
  /** The prompt to add a second passkey, while there is only one. */
  suggestion: string | null;
  canAdd: boolean;
};

export async function listPasskeys(service: AuthorService, projectId: string): Promise<PasskeyList | { kind: 'failed'; error: ApiError; message: string }> {
  try {
    const { publisher, selectedAuthorityChain } = await call(service, 'publisher.read', { projectId });
    if (!publisher) return { kind: 'failed', error: { code: 'PASSKEY_UNAVAILABLE', message: 'no publisher', retryable: false, fieldPath: null, diagnosticCode: 'no-publisher', resolution: null, limitDetails: null }, message: 'Create a passkey first.' };
    const keys = keyHistory(publisher, selectedAuthorityChain);
    const activeCount = keys.filter((k) => k.active).length;
    return { publisherId: publisher.publisherId, keys, activeCount, suggestion: activeCount === 1 ? PASSKEY_COPY.addSecond : null, canAdd: activeCount < 8 && selectedAuthorityChain.length < 33 };
  } catch (error) {
    if (error instanceof CallError) return { kind: 'failed', error: error.error, message: changeMessage(error.error, null) };
    throw error;
  }
}

/** The sentence for a passkey change that did not happen. `browserError` is the ceremony's DOMException name. */
export function changeMessage(error: ApiError, browserError: string | null): string {
  switch (error.diagnosticCode) {
    case 'creation-cancelled':
      return browserError === 'InvalidStateError'
        ? 'This device already has your passkey. Add the new one on another device or a security key.'
        : 'No passkey was made. Try again.';
    case 'new-passkey-cancelled':
      return 'Not finished. Try again with the same passkey.';
    case 'pending-credential-dropped':
      return 'That passkey did not confirm. Try again, then delete the unused one in your device’s passkey settings.';
    case 'credential-already-active':
      return 'That passkey is already added.';
    case 'active-key-limit':
      return 'You have 8 passkeys, the most allowed. Remove one first.';
    case 'authority-transition-limit':
      return 'Passkeys cannot change again. You can still publish.';
    case 'last-active-key':
      return 'This is your only passkey. Add another first.';
    case 'key-not-active':
      return 'That passkey was already removed.';
    case 'approval-cancelled':
      return 'Not finished. Try again with the same passkey.';
    case 'authorization-cancelled':
      return 'Not confirmed. Nothing was removed. Try again.';
  }
  if (error.diagnosticCode?.startsWith('registration-')) return 'The new passkey could not be verified. Nothing was added.';
  switch (error.code) {
    case 'STALE_REVISION':
      return 'The passkeys changed in another tab. Reload to see them.';
    case 'PASSKEY_UNAVAILABLE':
      return error.diagnosticCode === 'CREDENTIAL_UNAVAILABLE' ? 'This browser cannot use passkeys here.' : 'That passkey is not on this device. Use the device that holds it.';
    case 'STORAGE_QUOTA':
      return 'This browser is out of space. Free some, then try again.';
    case 'STORAGE_UNAVAILABLE':
      return 'Storage is not available. Try again.';
    default:
      console.warn(error.code, error.diagnosticCode, error.message);
      return 'Passkeys were not changed. Try again.';
  }
}

export type ChangeResult =
  | { kind: 'added'; list: PasskeyList; message: string }
  | { kind: 'retired'; list: PasskeyList; message: string }
  | { kind: 'failed'; error: ApiError; message: string; retry: 'same-passkey' | 'new-passkey' | 'none' };

type Expected = { projectId: string; publisherId: string; expectedRevision: number; expectedAuthorityHash: string };

async function expectedOf(service: AuthorService, projectId: string): Promise<Expected> {
  const { publisher, projectRevision } = await call(service, 'publisher.read', { projectId });
  if (!publisher) throw new CallError({ code: 'PASSKEY_UNAVAILABLE', message: 'no publisher', retryable: false, fieldPath: null, diagnosticCode: 'no-publisher', resolution: null, limitDetails: null });
  return { projectId, publisherId: publisher.publisherId, expectedRevision: projectRevision, expectedAuthorityHash: publisher.selectedAuthorityHash };
}

const retryOf = (error: ApiError): 'same-passkey' | 'new-passkey' | 'none' =>
  error.diagnosticCode === 'new-passkey-cancelled' || error.diagnosticCode === 'approval-cancelled'
    ? 'same-passkey'
    : error.diagnosticCode === 'pending-credential-dropped' || error.diagnosticCode === 'creation-cancelled'
      ? 'new-passkey'
      : error.retryable
        ? 'same-passkey'
        : 'none';

/** Runs one change with the prompts reported, retrying once if an autosave moved the revision first. */
async function change<T extends 'added' | 'retired'>(
  service: AuthorService,
  projectId: string,
  credentials: WatchedCredentials,
  onPrompt: (prompt: Prompt) => void,
  run: (expected: Expected) => Promise<unknown>,
  done: (list: PasskeyList) => Extract<ChangeResult, { kind: T }>,
): Promise<ChangeResult> {
  credentials.watch(onPrompt);
  try {
    const attempt = async () => run(await expectedOf(service, projectId));
    await attempt().catch((error: unknown) => {
      // Only a revision that moved before any prompt is retried; a prompt never repeats unasked.
      if (error instanceof CallError && error.error.code === 'STALE_REVISION' && error.error.fieldPath === '/params/expectedRevision') return attempt();
      throw error;
    });
    onPrompt({ step: 'saving' });
    const list = await listPasskeys(service, projectId);
    if ('kind' in list) return { ...list, retry: 'none' };
    return done(list);
  } catch (error) {
    if (error instanceof CallError) return { kind: 'failed', error: error.error, message: changeMessage(error.error, credentials.lastFailure()), retry: retryOf(error.error) };
    throw error;
  } finally {
    credentials.watch(null);
  }
}

/**
 * Adds a passkey: four prompts, the new passkey made, then confirmed, then approved by a passkey
 * this browser already uses, then the whole value written to the new one. After a cancel in
 * the first three, call it again: it finishes with the passkey already made instead of making another.
 */
export function addPasskey(service: AuthorService, projectId: string, credentials: WatchedCredentials, options: { label?: string; onPrompt?: (prompt: Prompt) => void } = {}) {
  const onPrompt = options.onPrompt ?? (() => {});
  let listed: 'written' | 'unwritten' | null = null;
  return change(
    service,
    projectId,
    credentials,
    onPrompt,
    async (expected) => {
      const { selectedAuthorityChain } = await call(service, 'publisher.read', { projectId });
      const place = (selectedAuthorityChain.at(-1)?.body.activeKeys.length ?? 0) + 1;
      const added = await call(service, 'publisher.addCredential', { ...expected, label: options.label ?? passkeyName(new Date(), place) });
      const before = new Set(added.authorityChain.at(-2)?.body.activeKeys.map((k) => k.keyId) ?? []);
      const fresh = added.authorityChain.at(-1)!.body.activeKeys.find((k) => !before.has(k.keyId));
      // DESIGN 33.7, H1: the account this browser made the new passkey for, once its add committed.
      if (fresh) notePasskey(fresh.credentialId, { made: projectId });
      listed = fresh ? await saveToPasskey(service, projectId, credentials, fresh.credentialId, onPrompt) : 'unwritten';
      return added;
    },
    (list) => ({ kind: 'added', list, message: listed === 'unwritten' ? PASSKEY_COPY.addedWithoutList : PASSKEY_COPY.added }),
  );
}

/**
 * Removes a passkey with one prompt from another of the publisher's passkeys. Once that is committed
 * the browser is asked to drop the removed passkey (`signalUnknownCredential`, where it has it), and
 * the passkey this browser signs with is offered "Save", so its copy carries the removal (32.20 D5).
 */
export function retirePasskey(service: AuthorService, projectId: string, credentials: WatchedCredentials, keyId: string, options: { onPrompt?: (prompt: Prompt) => void } = {}) {
  let retired: string | null = null;
  return change(
    service,
    projectId,
    credentials,
    options.onPrompt ?? (() => {}),
    async (expected) => {
      const { selectedAuthorityChain } = await call(service, 'publisher.read', { projectId });
      retired = selectedAuthorityChain.at(-1)?.body.activeKeys.find((k) => k.keyId === keyId)?.credentialId ?? null;
      const done = await call(service, 'publisher.retireCredential', { ...expected, keyId });
      const { publisher } = await call(service, 'publisher.read', { projectId });
      const staying = publisher ? unlockKey(done.authorityChain.at(-1)?.body.activeKeys ?? [], publisher.credentials) : null;
      if (staying) unfinishedSaves.set(projectId, staying.credentialId);
      // Only a passkey this browser made for this account (DESIGN 33.7, H1; review 33b's n15).
      if (retired !== null && mayAsk(retired, projectId)) void askDeviceToDelete(credentials.rpId, [retired]).catch(() => undefined);
      return done;
    },
    (list) => ({ kind: 'retired', list, message: PASSKEY_COPY.retired(shortKey(keyId)) }),
  );
}
