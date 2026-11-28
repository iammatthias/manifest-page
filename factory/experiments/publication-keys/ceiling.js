// Throwaway test for one question: how many bytes will one passkey's stored value hold, past the
// 131,072 already measured? It makes one passkey, writes growing sizes to it, and reads each back.
// It only ever touches the passkey it created: every call names that one credential id.
'use strict';

const STORE = 'passkey-ceiling-test';
const rpId = location.hostname;

const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

// A second device opens the link the first one made. It may only read: the passkey is the one this
// page created, named by its id in the fragment, and nothing is written or removed from here.
const shared = new URLSearchParams(location.hash.slice(1));
const adopted = shared.get('id') ? { id: shared.get('id'), wrote: Number(shared.get('size') || 0), name: 'from another device' } : null;

function load() {
  if (adopted) return { ...adopted, whole: adopted.whole || [], refused: [] };
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{}');
  } catch {
    return {};
  }
}
function save(state) {
  if (adopted) {
    adopted.whole = state.whole;
    return;
  }
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch {}
}

/** Deterministic bytes that do not compress, so a read can be checked without keeping them. */
function payload(size) {
  const bytes = new Uint8Array(size);
  let state = (size * 2654435761 + 40503) >>> 0;
  for (let i = 0; i < size; i++) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    bytes[i] = state & 0xff;
  }
  return bytes;
}

function judge(size, blob) {
  if (!blob) return 'empty';
  const got = new Uint8Array(blob);
  if (got.length !== size) return `wrong length ${got.length}`;
  const want = payload(size);
  for (let i = 0; i < size; i++) if (got[i] !== want[i]) return `changed at byte ${i}`;
  return 'whole';
}

const failure = (error) => ({ ok: false, error: error && error.name ? error.name : 'Error', message: error && error.message ? error.message : String(error) });

async function create() {
  if (adopted) return { ok: false, message: 'this device only reads' };
  const now = new Date();
  const name = `Ceiling test · ${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
  const id = random(17);
  id[0] = 'T'.charCodeAt(0);
  try {
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId, name: 'manifest.page ceiling test' },
        user: { id, name, displayName: name },
        challenge: random(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        extensions: { largeBlob: { support: 'required' } },
        timeout: 120000,
      },
    });
    save({ id: credential.id, name, wrote: 0, whole: [], refused: [] });
    return { ok: true, name };
  } catch (error) {
    return failure(error);
  }
}

async function get(extension) {
  const key = load();
  if (!key.id) return { ok: false, message: 'create the passkey first' };
  const started = performance.now();
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        rpId,
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id: unb64(key.id) }],
        userVerification: 'required',
        timeout: 120000,
        extensions: { largeBlob: extension },
      },
    });
    if (credential.id !== key.id) return { ok: false, message: 'a different passkey answered' };
    return { ok: true, ms: Math.round(performance.now() - started), largeBlob: credential.getClientExtensionResults().largeBlob || null };
  } catch (error) {
    return { ...failure(error), ms: Math.round(performance.now() - started) };
  }
}

async function write(size) {
  if (adopted) return { ok: false, message: 'this device only reads' };
  const result = await get({ write: payload(size) });
  const written = result.ok && result.largeBlob ? result.largeBlob.written : undefined;
  const state = load();
  if (!state.id) return result;
  if (written === true) state.wrote = size;
  else state.refused = [...new Set([...(state.refused || []), size])];
  save(state);
  return result.ok ? { ok: true, bytes: size, written, ms: result.ms } : { ...result, bytes: size };
}

async function read() {
  const state = load();
  const result = await get({ read: true });
  if (!result.ok) return result;
  const blob = result.largeBlob ? result.largeBlob.blob : null;
  const verdict = state.wrote ? judge(state.wrote, blob) : blob ? `holds ${blob.byteLength} bytes` : 'empty';
  if (verdict === 'whole') {
    const next = load();
    next.whole = [...new Set([...(next.whole || []), state.wrote])];
    save(next);
  }
  return { ok: true, expected: state.wrote, bytes: blob ? blob.byteLength : 0, holds: verdict, ms: result.ms };
}

async function clean() {
  if (adopted) return { ok: false, message: 'remove it on the device that created it' };
  const key = load();
  if (!key.id) return { ok: false, message: 'nothing to remove' };
  if (typeof PublicKeyCredential.signalUnknownCredential !== 'function') return { ok: false, message: 'Delete it in Passwords.' };
  try {
    await PublicKeyCredential.signalUnknownCredential({ rpId, credentialId: key.id });
    save({ whole: key.whole, refused: key.refused });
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
  const whole = (state.whole || []).slice().sort((a, b) => a - b);
  const refused = (state.refused || []).slice().sort((a, b) => a - b);
  if (!whole.length && !refused.length) return 'Not known yet.';
  const parts = [];
  if (whole.length) parts.push(`Largest read back whole: ${whole.at(-1)} bytes.`);
  if (refused.length) parts.push(`Smallest not written: ${refused[0]} bytes.`);
  return parts.join(' ');
}

function show(step, result) {
  const line = `${step}: ${JSON.stringify(result)}`;
  lines.unshift(line);
  const item = document.createElement('li');
  item.textContent = line;
  log.prepend(item);
  answer.textContent = conclude();
}

const steps = { create, read, clean };
for (const [name, run] of Object.entries(steps)) document.querySelector(`[data-step="${name}"]`).addEventListener('click', () => run().then((r) => show(name, r)));
for (const button of document.querySelectorAll('[data-size]')) {
  const size = Number(button.dataset.size);
  button.addEventListener('click', () => write(size).then((r) => show(`write ${size}`, r)));
}
document.querySelector('[data-step="copy"]').addEventListener('click', async () => {
  const report = ['passkey ceiling test', `rp id: ${rpId}`, `user agent: ${navigator.userAgent}`, `answer: ${conclude()}`, '---', ...lines].join('\n');
  try {
    await navigator.clipboard.writeText(report);
    show('copy', { ok: true });
  } catch (error) {
    show('copy', failure(error));
  }
});
document.querySelector('[data-step="link"]').addEventListener('click', async () => {
  const state = load();
  if (!state.id) return show('link', { ok: false, message: 'create the passkey first' });
  const link = `${location.origin}${location.pathname}#id=${state.id}&size=${state.wrote || 0}`;
  try {
    await navigator.clipboard.writeText(link);
    show('link', { ok: true, size: state.wrote || 0 });
  } catch (error) {
    show('link', failure(error));
  }
});
if (adopted) for (const el of document.querySelectorAll('[data-first]')) el.hidden = true;
else for (const el of document.querySelectorAll('[data-second]')) el.hidden = true;
if (adopted) lines.unshift(`second device: expects ${adopted.wrote} bytes written elsewhere`);
answer.textContent = conclude();
