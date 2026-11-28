// Throwaway test for one question: does each passkey on a site get its own stored-value allowance,
// or do all of a site's passkeys share one? It makes two passkeys, writes 100 KB of different bytes
// to each, and reads both back. It only ever touches the two passkeys it created: every call names
// one credential id, and nothing here uses a picker.
'use strict';

const STORE = 'passkey-capacity-test';
const SIZE = 100000;
const rpId = location.hostname;

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{}');
  } catch {
    return {};
  }
}
function save(state) {
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch {}
}

/** Deterministic bytes for one passkey, so a read can be checked without keeping the 100 KB. */
function payload(label, counter) {
  const bytes = new Uint8Array(SIZE);
  let state = (label.charCodeAt(0) * 2654435761 + counter * 40503) >>> 0;
  for (let i = 0; i < SIZE; i++) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    bytes[i] = state & 0xff;
  }
  bytes[0] = label.charCodeAt(0);
  return bytes;
}

/** What a read holds: whole, another passkey's bytes, cut short, or changed. */
function judge(label, counter, blob) {
  if (!blob) return 'empty';
  const got = new Uint8Array(blob);
  const want = payload(label, counter);
  if (got.length !== want.length) return `wrong length ${got.length}`;
  for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) return got[0] !== want[0] ? `holds ${String.fromCharCode(got[0])}'s bytes` : `changed at byte ${i}`;
  return 'whole';
}

const failure = (error) => ({ ok: false, error: error && error.name ? error.name : 'Error', message: error && error.message ? error.message : String(error) });

async function create(label) {
  const now = new Date();
  const stamp = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
  const name = `Capacity test ${label} · ${stamp}`;
  const id = random(17);
  id[0] = 'T'.charCodeAt(0);
  try {
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId, name: 'manifest.page capacity test' },
        user: { id, name, displayName: name },
        challenge: random(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        extensions: { largeBlob: { support: 'required' } },
        timeout: 120000,
      },
    });
    const ext = credential.getClientExtensionResults();
    const state = load();
    state[label] = { id: credential.id, name, counter: 0 };
    save(state);
    return { ok: true, name, id: credential.id, largeBlob: ext.largeBlob ? ext.largeBlob.supported : 'absent' };
  } catch (error) {
    return failure(error);
  }
}

async function get(label, extension) {
  const key = load()[label];
  if (!key) return { ok: false, message: `create passkey ${label} first` };
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        rpId,
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id: unb64(key.id) }],
        userVerification: 'required',
        timeout: 120000,
        extensions: { largeBlob: extension(key) },
      },
    });
    if (credential.id !== key.id) return { ok: false, message: `a different passkey answered: ${credential.id}` };
    return { ok: true, largeBlob: credential.getClientExtensionResults().largeBlob || null };
  } catch (error) {
    return failure(error);
  }
}

async function write(label) {
  const state = load();
  if (!state[label]) return { ok: false, message: `create passkey ${label} first` };
  const counter = state[label].counter + 1;
  const result = await get(label, () => ({ write: payload(label, counter) }));
  if (!result.ok) return result;
  const written = result.largeBlob ? result.largeBlob.written : undefined;
  if (written === true) {
    const next = load();
    next[label].counter = counter;
    save(next);
  }
  return { ok: true, bytes: SIZE, written };
}

async function read(label) {
  const key = load()[label];
  const result = await get(label, () => ({ read: true }));
  if (!result.ok) return result;
  const blob = result.largeBlob ? result.largeBlob.blob : null;
  const verdict = judge(label, key.counter, blob);
  const state = load();
  state[label].read = verdict;
  save(state);
  return { ok: true, bytes: blob ? blob.byteLength : 0, holds: verdict };
}

async function clean(label) {
  const key = load()[label];
  if (!key) return { ok: false, message: `nothing to remove for ${label}` };
  if (typeof PublicKeyCredential.signalUnknownCredential !== 'function') return { ok: false, message: 'Delete it in Passwords.' };
  try {
    await PublicKeyCredential.signalUnknownCredential({ rpId, credentialId: key.id });
    const state = load();
    delete state[label];
    save(state);
    return { ok: true, removed: key.name };
  } catch (error) {
    return failure(error);
  }
}

const log = document.querySelector('[data-log]');
const answer = document.querySelector('[data-answer]');
const lines = [];

function conclude() {
  const state = load();
  const a = state.A && state.A.read;
  const b = state.B && state.B.read;
  if (!a || !b) return 'Not known yet.';
  if (a === 'whole' && b === 'whole') return 'Each passkey has its own store: both hold their own 100 KB.';
  return `The stores are not separate, or a write was lost: A is ${a}, B is ${b}.`;
}

function show(step, result) {
  const line = `${step}: ${JSON.stringify(result)}`;
  lines.unshift(line);
  const item = document.createElement('li');
  item.textContent = line;
  log.prepend(item);
  answer.textContent = conclude();
}

const steps = {
  'create-a': () => create('A'),
  'create-b': () => create('B'),
  'write-a': () => write('A'),
  'write-b': () => write('B'),
  'read-a': () => read('A'),
  'read-b': () => read('B'),
  'clean-a': () => clean('A'),
  'clean-b': () => clean('B'),
};
for (const [name, run] of Object.entries(steps)) {
  document.querySelector(`[data-step="${name}"]`).addEventListener('click', () => run().then((r) => show(name, r)));
}
document.querySelector('[data-step="copy"]').addEventListener('click', async () => {
  const report = [`passkey capacity test`, `rp id: ${rpId}`, `user agent: ${navigator.userAgent}`, `answer: ${conclude()}`, '---', ...lines].join('\n');
  try {
    await navigator.clipboard.writeText(report);
    show('copy', { ok: true });
  } catch (error) {
    show('copy', failure(error));
  }
});
answer.textContent = conclude();
