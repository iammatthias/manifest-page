// The passkey probe page. Every WebAuthn call is wrapped so a thrown error, a missing API or a
// missing extension output becomes a result line. Nothing leaves the browser: results go to the
// page, the report text and localStorage.
import { base64url, derToRaw, field, fromBase64url, hex, show, toBytes } from './bytes';
import { describeVerdict, makePayload, maxSearchWrites, nextSize, recordWrite, resolutionAt, SEARCH_CAP, verifyPayload, writeRefusal, type Bounds } from './payload';

type Step = 'capabilities' | 'create' | 'write' | 'read' | 'sign-write' | 'conflict' | 'prf' | 'cleanup';

interface Stored {
  credentialId: string;
  userHandle: string;
  /** SPKI, base64url; null for a passkey adopted from a sign-in, whose key this browser never saw. */
  publicKey: string | null;
  algorithm: number | null;
  source: 'created' | 'adopted';
  counter: number;
}

type Outcome<T> = { kind: 'ok'; value: T } | { kind: 'threw'; name: string; message: string } | { kind: 'missing'; what: string };

const STORE_KEY = 'manifest-probe';
const LOG_KEY = 'manifest-probe-log';
/** Credential ids whose blob was read back as something other than a probe blob: never written or signalled. */
const FOREIGN_KEY = 'manifest-probe-foreign';
const PAUSE_MS = 1500;
const text = new TextEncoder();

const root = document.querySelector<HTMLElement>('[data-probe]')!;
const rpId = root.dataset['rpId']!;
const part = <E extends HTMLElement>(name: string) => root.querySelector<E>(`[data-part="${name}"]`)!;
const control = (name: string) => root.querySelector<HTMLButtonElement>(`[data-run="${name}"]`)!;
const sha256 = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
const short = (id: string) => id.slice(0, 8);

// The fixed challenge and PRF input, hashed at load, so a click reaches get() with no await in
// between: Safari may refuse a WebAuthn call that has lost the click's user activation.
const fixed: { challenge: Uint8Array | null; prfInput: Uint8Array | null } = { challenge: null, prfInput: null };
const fixedReady = Promise.all([
  sha256(text.encode('manifest.page probe challenge')).then((bytes) => (fixed.challenge = bytes)),
  sha256(text.encode('manifest.page probe prf input')).then((bytes) => (fixed.prfInput = bytes)),
]);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- storage ----------

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function loadStored(): Stored | null {
  const value = readJson(STORE_KEY) as Partial<Stored> | null;
  if (!value || typeof value.credentialId !== 'string' || typeof value.userHandle !== 'string') return null;
  return {
    credentialId: value.credentialId,
    userHandle: value.userHandle,
    publicKey: typeof value.publicKey === 'string' ? value.publicKey : null,
    algorithm: typeof value.algorithm === 'number' ? value.algorithm : null,
    source: value.source === 'adopted' ? 'adopted' : 'created',
    counter: typeof value.counter === 'number' ? value.counter : 0,
  };
}

function saveStored(stored: Stored | null) {
  writeJson(STORE_KEY, stored);
  showStored();
}

function showStored() {
  const stored = loadStored();
  part('stored').textContent = stored
    ? `Stored: ${stored.credentialId} (${stored.source}), user handle ${stored.userHandle}`
    : 'Stored: none';
}

function foreign(): Set<string> {
  const value = readJson(FOREIGN_KEY);
  return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
}

function markForeign(credentialId: string) {
  writeJson(FOREIGN_KEY, [...foreign().add(credentialId)]);
}

/** Logs and returns true when the probe must not write to or signal the stored passkey. */
function refuses(step: Step, stored: Stored): boolean {
  const reason = writeRefusal(stored, foreign());
  if (reason) line(step, `refused for ${short(stored.credentialId)}: ${reason}`);
  return reason !== null;
}

/** The next counter for a write from this browser. */
function takeCounter(stored: Stored): number {
  const counter = stored.counter + 1;
  saveStored({ ...stored, counter });
  return counter;
}

// ---------- report ----------

const loggedEntries = readJson(LOG_KEY);
const entries: string[] = Array.isArray(loggedEntries) ? loggedEntries.filter((entry): entry is string => typeof entry === 'string') : [];

function report(): string {
  const stored = loadStored();
  return [
    'manifest.page passkey probe',
    `date: ${new Date().toISOString()}`,
    `origin: ${location.origin}`,
    `rp id: ${rpId}`,
    `user agent: ${navigator.userAgent}`,
    `stored credential: ${stored ? `${stored.credentialId} (${stored.source}), user handle ${stored.userHandle}` : 'none'}`,
    '---',
    ...entries,
  ].join('\n');
}

function refreshReport() {
  part<HTMLTextAreaElement>('report').value = report();
}

function line(step: Step, message: string) {
  const item = document.createElement('li');
  item.textContent = message;
  root.querySelector<HTMLUListElement>(`[data-results="${step}"]`)!.appendChild(item);
  entries.push(`${new Date().toISOString().slice(11, 19)} ${step}: ${message}`);
  writeJson(LOG_KEY, entries);
  refreshReport();
}

// ---------- WebAuthn calls ----------

async function attempt<T>(call: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { kind: 'ok', value: await call() };
  } catch (error) {
    if (error instanceof Error || error instanceof DOMException) return { kind: 'threw', name: error.name, message: error.message };
    return { kind: 'threw', name: 'unknown', message: String(error) };
  }
}

const describeFailure = (outcome: Exclude<Outcome<unknown>, { kind: 'ok' }>) =>
  outcome.kind === 'missing' ? `${outcome.what} not available` : `threw ${outcome.name}: ${outcome.message}`;

const webAuthnMissing = () => (!window.PublicKeyCredential || !navigator.credentials ? 'PublicKeyCredential' : null);

interface Assertion {
  credential: PublicKeyCredential;
  response: AuthenticatorAssertionResponse;
  extensions: Record<string, unknown>;
  id: string;
  userHandle: string | null;
}

async function assert(allow: string | null, extensions: Record<string, unknown>, challenge?: Uint8Array): Promise<Outcome<Assertion>> {
  const missing = webAuthnMissing();
  if (missing) return { kind: 'missing', what: missing };
  const outcome = await attempt(() =>
    navigator.credentials.get({
      publicKey: {
        rpId,
        challenge: (challenge ?? crypto.getRandomValues(new Uint8Array(32))) as BufferSource,
        allowCredentials: allow ? [{ type: 'public-key', id: fromBase64url(allow) as BufferSource }] : [],
        userVerification: 'required',
        timeout: 120_000,
        extensions: extensions as AuthenticationExtensionsClientInputs,
      },
    }),
  );
  if (outcome.kind !== 'ok') return outcome;
  const credential = outcome.value as PublicKeyCredential | null;
  if (!credential) return { kind: 'threw', name: 'null', message: 'get() returned null' };
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    kind: 'ok',
    value: {
      credential,
      response,
      extensions: credential.getClientExtensionResults() as Record<string, unknown>,
      id: credential.id,
      userHandle: response.userHandle ? hex(toBytes(response.userHandle)) : null,
    },
  };
}

function blobOf(extensions: Record<string, unknown>): Uint8Array | null {
  const blob = (extensions['largeBlob'] as { blob?: unknown } | undefined)?.blob;
  return blob instanceof ArrayBuffer || ArrayBuffer.isView(blob) ? toBytes(blob) : null;
}

// ---------- steps ----------

async function capabilities() {
  const PKC = window.PublicKeyCredential as (typeof PublicKeyCredential & {
    getClientCapabilities?: () => Promise<Record<string, boolean>>;
  }) | undefined;
  if (!PKC) return line('capabilities', 'PublicKeyCredential not available');
  if (typeof PKC.getClientCapabilities !== 'function') {
    line('capabilities', 'getClientCapabilities not available');
  } else {
    const outcome = await attempt(() => PKC.getClientCapabilities!());
    if (outcome.kind !== 'ok') line('capabilities', `getClientCapabilities ${describeFailure(outcome)}`);
    else {
      const capabilities = outcome.value;
      for (const name of Object.keys(capabilities).sort()) line('capabilities', `${name}: ${show(capabilities[name])}`);
      line('capabilities', `extension:largeBlob ${field(capabilities, 'extension:largeBlob')}, extension:prf ${field(capabilities, 'extension:prf')}`);
    }
  }
  const platform = await attempt(() => PKC.isUserVerifyingPlatformAuthenticatorAvailable());
  line('capabilities', `user-verifying platform authenticator: ${platform.kind === 'ok' ? show(platform.value) : describeFailure(platform)}`);
  if (typeof PKC.isConditionalMediationAvailable !== 'function') line('capabilities', 'conditional mediation: isConditionalMediationAvailable not available');
  else {
    const conditional = await attempt(() => PKC.isConditionalMediationAvailable());
    line('capabilities', `conditional mediation: ${conditional.kind === 'ok' ? show(conditional.value) : describeFailure(conditional)}`);
  }
}

async function create() {
  const missing = webAuthnMissing();
  if (missing) return line('create', `${missing} not available`);
  const userHandle = crypto.getRandomValues(new Uint8Array(16));
  const name = `manifest.page probe ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
  const outcome = await attempt(() =>
    navigator.credentials.create({
      publicKey: {
        rp: { id: rpId, name: 'manifest.page' },
        user: { id: userHandle as BufferSource, name, displayName: name },
        challenge: crypto.getRandomValues(new Uint8Array(32)) as BufferSource,
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        timeout: 120_000,
        extensions: { largeBlob: { support: 'preferred' }, prf: {}, credProps: true } as AuthenticationExtensionsClientInputs,
      },
    }),
  );
  if (outcome.kind !== 'ok') return line('create', describeFailure(outcome));
  const credential = outcome.value as PublicKeyCredential | null;
  if (!credential) return line('create', 'create() returned null');
  const response = credential.response as AuthenticatorAttestationResponse;
  const extensions = credential.getClientExtensionResults() as Record<string, unknown>;
  line('create', `made ${credential.id} named "${name}", user handle ${hex(userHandle)}`);
  line('create', `clientExtensionResults ${show(extensions)}`);
  line('create', `largeBlob.supported ${field(extensions, 'largeBlob', 'supported')}, prf.enabled ${field(extensions, 'prf', 'enabled')}, credProps.rk ${field(extensions, 'credProps', 'rk')}`);
  line('create', `authenticatorAttachment ${show(credential.authenticatorAttachment)}, transports ${typeof response.getTransports === 'function' ? show(response.getTransports()) : 'getTransports not available'}`);

  let publicKey: string | null = null;
  let algorithm: number | null = null;
  if (typeof response.getPublicKey !== 'function') line('create', 'getPublicKey not available: step 5 cannot verify');
  else {
    const key = response.getPublicKey();
    algorithm = typeof response.getPublicKeyAlgorithm === 'function' ? response.getPublicKeyAlgorithm() : null;
    publicKey = key ? base64url(new Uint8Array(key)) : null;
    line('create', `public key ${key ? `${key.byteLength} bytes` : 'null'}, algorithm ${show(algorithm)}`);
  }
  saveStored({ credentialId: credential.id, userHandle: hex(userHandle), publicKey, algorithm, source: 'created', counter: 0 });
}

type WriteResult = { kind: 'done'; written: boolean } | { kind: 'failed'; name: string } | { kind: 'no-credential' };

async function write(step: Step, size: number, counter?: number, challenge?: Uint8Array): Promise<{ result: WriteResult; assertion?: Assertion }> {
  const stored = loadStored();
  if (!stored) {
    line(step, 'no stored passkey: create one in step 2, or read with any passkey in step 4 and use it here');
    return { result: { kind: 'no-credential' } };
  }
  if (refuses(step, stored)) return { result: { kind: 'no-credential' } };
  const value = counter ?? takeCounter(stored);
  const outcome = await assert(stored.credentialId, { largeBlob: { write: makePayload(size, value) } }, challenge);
  const label = `${size} bytes, counter ${value}, ${short(stored.credentialId)}`;
  if (outcome.kind !== 'ok') {
    line(step, `${label}: ${describeFailure(outcome)}`);
    return { result: { kind: 'failed', name: outcome.kind === 'threw' ? outcome.name : 'missing' } };
  }
  const { extensions, response } = outcome.value;
  const signature = response.signature ? `${response.signature.byteLength} bytes` : 'none';
  line(step, `${label}: written ${field(extensions, 'largeBlob', 'written')}, signature ${signature}, largeBlob ${field(extensions, 'largeBlob')}`);
  return { result: { kind: 'done', written: (extensions['largeBlob'] as { written?: unknown } | undefined)?.written === true }, assertion: outcome.value };
}

let found: { id: string; userHandle: string | null } | null = null;

async function read(step: Step, mode: 'stored' | 'any'): Promise<Uint8Array | null> {
  const stored = loadStored();
  if (mode === 'stored' && !stored) {
    line(step, 'no stored passkey: use "Read with any passkey"');
    return null;
  }
  const outcome = await assert(mode === 'stored' ? stored!.credentialId : null, { largeBlob: { read: true } });
  if (outcome.kind !== 'ok') {
    line(step, `${mode === 'stored' ? 'stored id' : 'any passkey'}: ${describeFailure(outcome)}`);
    return null;
  }
  const { id, userHandle, extensions } = outcome.value;
  const blob = blobOf(extensions);
  const content = !('largeBlob' in extensions)
    ? 'largeBlob absent'
    : blob === null
      ? `blob ${field(extensions, 'largeBlob', 'blob')}`
      : `blob ${blob.length} bytes, ${describeVerdict(verifyPayload(blob))}`;
  const which = stored && stored.credentialId !== id ? ' (not the stored passkey)' : '';
  if (blob !== null && blob.length > 0 && verifyPayload(blob).kind === 'not-probe') {
    markForeign(id);
    line(step, `${short(id)} holds ${blob.length} bytes that are not a probe blob: write steps are refused for this passkey`);
  }
  line(step, `${mode === 'stored' ? 'stored id' : 'any passkey'}: ${id}${which}, user handle ${userHandle ?? 'none'}: ${content}`);
  if (mode === 'any' && stored?.credentialId !== id) {
    found = { id, userHandle };
    control('adopt').hidden = false;
  }
  return blob;
}

function adopt() {
  if (!found) return;
  const previous = loadStored();
  saveStored({ credentialId: found.id, userHandle: found.userHandle ?? '', publicKey: null, algorithm: null, source: 'adopted', counter: previous?.counter ?? 0 });
  line('read', `using ${found.id} in this browser${previous ? `, replacing ${short(previous.credentialId)}` : ''}`);
  found = null;
  control('adopt').hidden = true;
}

async function verifySignature(stored: Stored, assertion: Assertion, challenge: Uint8Array): Promise<string> {
  const { response } = assertion;
  const clientDataBytes = new Uint8Array(response.clientDataJSON);
  const clientData = JSON.parse(new TextDecoder().decode(clientDataBytes)) as { type?: string; challenge?: string; origin?: string };
  const authenticatorData = new Uint8Array(response.authenticatorData);
  const checks = [
    `type ${clientData.type === 'webauthn.get' ? 'ok' : show(clientData.type)}`,
    `challenge ${clientData.challenge === base64url(challenge) ? 'matches' : 'differs'}`,
    `origin ${clientData.origin === location.origin ? 'matches' : show(clientData.origin)}`,
    `rp id hash ${hex(authenticatorData.subarray(0, 32)) === hex(await sha256(text.encode(rpId))) ? 'matches' : 'differs'}`,
    `flags UP ${(authenticatorData[32]! & 0x01) !== 0} UV ${(authenticatorData[32]! & 0x04) !== 0}`,
  ];
  if (!stored.publicKey) return `${checks.join(', ')}; signature returned, no public key in this browser to verify`;
  const signed = new Uint8Array(authenticatorData.length + 32);
  signed.set(authenticatorData);
  signed.set(await sha256(clientDataBytes), authenticatorData.length);
  const signature = new Uint8Array(response.signature);
  const spki = fromBase64url(stored.publicKey) as BufferSource;
  let valid: boolean;
  if (stored.algorithm === -7) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(signature) as BufferSource, signed as BufferSource);
  } else if (stored.algorithm === -257) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature as BufferSource, signed as BufferSource);
  } else return `${checks.join(', ')}; algorithm ${show(stored.algorithm)} not checked`;
  return `${checks.join(', ')}; signature ${valid ? 'valid' : 'INVALID'}`;
}

async function signAndWrite() {
  const challenge = fixed.challenge ?? (await fixedReady, fixed.challenge!);
  const { result, assertion } = await write('sign-write', 256, undefined, challenge);
  if (!assertion) return;
  const stored = loadStored()!;
  const verification = await attempt(() => verifySignature(stored, assertion, challenge));
  line('sign-write', `challenge ${hex(challenge.subarray(0, 8))}…: ${result.kind === 'done' && result.written ? 'written' : 'not written'}; ${verification.kind === 'ok' ? verification.value : describeFailure(verification)}`);
}

async function conflictWrite() {
  const value = Number(part<HTMLInputElement>('counter').value);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) return line('conflict', 'counter must be a whole number from 0');
  await write('conflict', 256, value);
}

async function prf() {
  const stored = loadStored();
  const input = fixed.prfInput ?? (await fixedReady, fixed.prfInput!);
  const outcome = await assert(stored?.credentialId ?? null, { prf: { eval: { first: input } } });
  if (outcome.kind !== 'ok') return line('prf', `${stored ? 'stored id' : 'any passkey'}: ${describeFailure(outcome)}`);
  const { id, extensions } = outcome.value;
  const first = (extensions['prf'] as { results?: { first?: unknown } } | undefined)?.results?.first;
  const output = first instanceof ArrayBuffer || ArrayBuffer.isView(first) ? `first 8 bytes ${hex(toBytes(first).subarray(0, 8))} of ${toBytes(first).length}` : `results.first ${field(extensions, 'prf', 'results', 'first')}`;
  line('prf', `${id}: prf ${field(extensions, 'prf') === 'absent' ? 'absent' : 'present'}, ${output}`);
}

function forget() {
  const stored = loadStored();
  saveStored(null);
  line('cleanup', stored ? `forgot ${stored.credentialId} in this browser` : 'nothing stored in this browser');
}

async function signal() {
  const stored = loadStored();
  if (!stored) return line('cleanup', 'nothing stored in this browser to signal');
  if (refuses('cleanup', stored)) return;
  const PKC = window.PublicKeyCredential as unknown as { signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void> } | undefined;
  if (typeof PKC?.signalUnknownCredential !== 'function') line('cleanup', 'signalUnknownCredential not available: delete it by hand');
  else {
    const outcome = await attempt(() => PKC.signalUnknownCredential!({ rpId, credentialId: stored.credentialId }));
    line('cleanup', `signalUnknownCredential ${stored.credentialId}: ${outcome.kind === 'ok' ? 'resolved' : describeFailure(outcome)}`);
  }
  forget();
}

// ---------- find the largest ----------

const MAX_WRITES = maxSearchWrites();
type Search = { kind: 'idle' } | { kind: 'running'; bounds: Bounds; prompts: number } | { kind: 'paused'; bounds: Bounds; prompts: number; size: number };
let search: Search = { kind: 'idle' };
let stopRequested = false;

function showSearch(message: string) {
  part('search').textContent = message;
  const paused = search.kind === 'paused';
  control('search-continue').hidden = !paused;
  control('search-refused').hidden = !paused;
  control('search-stop').hidden = search.kind === 'idle';
  control('search-stop').disabled = false;
}

async function finishSearch(bounds: Bounds, prompts: number, stopped: boolean) {
  search = { kind: 'running', bounds, prompts: prompts + 1 };
  showSearch(`Prompt ${prompts + 1}: reading back`);
  const blob = await read('write', 'stored');
  const readBack = blob ? describeVerdict(verifyPayload(blob)) : 'nothing read';
  search = { kind: 'idle' };
  const summary = `${stopped ? 'stopped' : 'done'}: largest written ${bounds.written ?? 'none'}, smallest refused ${bounds.refused ?? `none up to ${SEARCH_CAP}`}, resolution ${resolutionAt(bounds.written ?? 0)} bytes, read back ${readBack}, ${prompts + 1} prompts`;
  line('write', `find the largest ${summary}`);
  showSearch(`Find the largest ${summary}.`);
}

/** `fromClick`: the first prompt follows a click, so it goes at once while the click's activation lasts. */
async function runSearch(bounds: Bounds, prompts: number, fromClick = false) {
  for (let size = nextSize(bounds); size !== null; size = nextSize(bounds)) {
    if (fromClick) fromClick = false;
    else if (prompts > 0) await sleep(PAUSE_MS);
    if (stopRequested) return finishSearch(bounds, prompts, true);
    prompts++;
    search = { kind: 'running', bounds, prompts };
    showSearch(`Prompt ${prompts} of up to ${MAX_WRITES + 1}: writing ${size} bytes`);
    const { result } = await write('write', size);
    if (result.kind === 'no-credential') {
      search = { kind: 'idle' };
      return showSearch('Find the largest needs a passkey this probe created.');
    }
    if (result.kind === 'failed') {
      search = { kind: 'paused', bounds, prompts, size };
      return showSearch(`Paused after prompt ${prompts}: writing ${size} bytes threw ${result.name}. Try again, count it as refused, or stop.`);
    }
    bounds = recordWrite(bounds, size, result.written);
  }
  return finishSearch(bounds, prompts, false);
}

// ---------- wiring ----------

const SEARCH_CONTROLS = new Set(['search-continue', 'search-refused', 'search-stop']);

function setBusy(busy: boolean) {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-run]')) {
    if (!SEARCH_CONTROLS.has(button.dataset['run']!) && !['copy', 'clear'].includes(button.dataset['run']!)) button.disabled = busy;
  }
  root.setAttribute('aria-busy', String(busy));
}

async function exclusive(step: Step, task: () => Promise<unknown>) {
  setBusy(true);
  try {
    await task();
  } catch (error) {
    line(step, `page error: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  } finally {
    setBusy(search.kind === 'running');
  }
}

async function copyReport() {
  const area = part<HTMLTextAreaElement>('report');
  refreshReport();
  const copied = await attempt(() => navigator.clipboard.writeText(area.value));
  area.focus();
  area.select();
  control('copy').textContent = copied.kind === 'ok' ? 'Copied' : 'Selected: copy it';
  setTimeout(() => (control('copy').textContent = 'Copy report'), 2000);
}

function clear() {
  entries.length = 0;
  writeJson(LOG_KEY, entries);
  for (const list of root.querySelectorAll<HTMLUListElement>('[data-results]')) list.replaceChildren();
  refreshReport();
}

const actions: Record<string, (button: HTMLButtonElement) => Promise<unknown> | void> = {
  capabilities: () => exclusive('capabilities', capabilities),
  create: () => exclusive('create', create),
  write: (button) => exclusive('write', () => write('write', Number(button.dataset['size']))),
  search: () => {
    stopRequested = false;
    line('write', `find the largest: up to ${MAX_WRITES} writes and 1 read`);
    return exclusive('write', () => runSearch({ written: null, refused: null }, 0));
  },
  'search-continue': () => {
    if (search.kind !== 'paused') return;
    const { bounds, prompts } = search;
    search = { kind: 'running', bounds, prompts };
    stopRequested = false;
    return exclusive('write', () => runSearch(bounds, prompts, true));
  },
  'search-refused': () => {
    if (search.kind !== 'paused') return;
    const { bounds, prompts, size } = search;
    line('write', `${size} bytes counted as refused`);
    search = { kind: 'running', bounds, prompts };
    stopRequested = false;
    return exclusive('write', () => runSearch(recordWrite(bounds, size, false), prompts, true));
  },
  'search-stop': (button) => {
    if (search.kind === 'paused') {
      const { bounds, prompts } = search;
      return exclusive('write', () => finishSearch(bounds, prompts, true));
    }
    stopRequested = true;
    button.disabled = true;
    return undefined;
  },
  'read-stored': () => exclusive('read', () => read('read', 'stored')),
  'read-any': () => exclusive('read', () => read('read', 'any')),
  adopt: () => adopt(),
  'sign-write': () => exclusive('sign-write', signAndWrite),
  'conflict-write': () => exclusive('conflict', conflictWrite),
  'conflict-read': () => exclusive('conflict', () => read('conflict', loadStored() ? 'stored' : 'any')),
  prf: () => exclusive('prf', prf),
  forget: () => forget(),
  signal: () => exclusive('cleanup', signal),
  copy: () => copyReport(),
  clear: () => clear(),
};

root.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-run]');
  if (button && !button.disabled) void actions[button.dataset['run']!]?.(button);
});

part('context').textContent = `${location.origin} · RP ID ${rpId} · Test build`;
showStored();
refreshReport();
root.dataset['ready'] = 'true';
