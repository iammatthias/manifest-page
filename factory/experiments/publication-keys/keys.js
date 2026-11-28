// Throwaway experiment for DESIGN.md section 24: one identity passkey and one passkey per
// publication under one site. Every WebAuthn call is one function that returns a plain result
// object, so the same code runs from a button (the owner's iPhone) and from CDP (run.ts).
// Nothing leaves the browser. Credential ids are kept in localStorage under STORE.
'use strict';

const STORE = 'publication-keys-experiment';
const rpId = location.hostname;
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{"keys":[]}');
  } catch {
    return { keys: [] };
  }
}
function save(state) {
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch {}
}

/** The user handle: one kind byte ('I' identity, 'P' publication), then 16 random bytes. */
function handle(kind) {
  const out = new Uint8Array(17);
  out[0] = kind.charCodeAt(0);
  out.set(random(16), 1);
  return out;
}

const failure = (error) => ({ ok: false, error: error && error.name ? error.name : 'Error', message: error && error.message ? error.message : String(error) });

/**
 * Creates a discoverable credential. `kind` is 'I' or 'P'. `userId` (base64url) reuses a handle,
 * to test replacement. `exclude` lists credential ids for excludeCredentials.
 */
async function create({ kind, name, displayName, userId = null, exclude = [] }) {
  const id = userId ? unb64(userId) : handle(kind);
  try {
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId, name: 'manifest.page experiment' },
        user: { id, name, displayName },
        challenge: random(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        excludeCredentials: exclude.map((x) => ({ type: 'public-key', id: unb64(x) })),
        extensions: { largeBlob: { support: 'required' }, credProps: true },
        timeout: 120000,
      },
    });
    const ext = credential.getClientExtensionResults();
    const key = { id: credential.id, idBytes: credential.rawId.byteLength, userId: b64(id), kind, name, displayName };
    const state = load();
    // A create with a reused handle replaces that credential on the device, so the page forgets the old one too.
    state.keys = state.keys.filter((k) => k.id !== key.id && k.userId !== key.userId).concat([key]);
    save(state);
    return { ok: true, ...key, largeBlob: ext.largeBlob ? ext.largeBlob.supported : 'absent', rk: ext.credProps ? ext.credProps.rk : 'absent' };
  } catch (error) {
    return failure(error);
  }
}

/** One assertion. `allow` is a list of credential ids (empty: the device chooses or shows its picker). */
async function get({ allow = [], write = null, read = false }) {
  const extensions = {};
  if (write !== null || read) extensions.largeBlob = {};
  if (write !== null) extensions.largeBlob.write = enc.encode(write);
  if (read) extensions.largeBlob.read = true;
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        rpId,
        challenge: random(32),
        allowCredentials: allow.map((x) => ({ type: 'public-key', id: unb64(x) })),
        userVerification: 'required',
        timeout: 120000,
        extensions,
      },
    });
    const ext = credential.getClientExtensionResults();
    const userHandle = credential.response.userHandle ? new Uint8Array(credential.response.userHandle) : null;
    const blob = ext.largeBlob && ext.largeBlob.blob ? dec.decode(ext.largeBlob.blob) : null;
    return {
      ok: true,
      id: credential.id,
      kind: userHandle ? String.fromCharCode(userHandle[0]) : null,
      userHandle: userHandle ? b64(userHandle) : null,
      signature: credential.response.signature.byteLength > 0,
      written: ext.largeBlob ? ext.largeBlob.written : undefined,
      blob,
    };
  } catch (error) {
    return failure(error);
  }
}

/** WebAuthn Level 3 signals: rename a passkey, or tell the provider one is no longer accepted. */
async function rename({ userId, name, displayName }) {
  if (typeof PublicKeyCredential.signalCurrentUserDetails !== 'function') return { ok: false, error: 'missing', message: 'signalCurrentUserDetails is not available' };
  try {
    await PublicKeyCredential.signalCurrentUserDetails({ rpId, userId, name, displayName });
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
async function forget({ id }) {
  if (typeof PublicKeyCredential.signalUnknownCredential !== 'function') return { ok: false, error: 'missing', message: 'signalUnknownCredential is not available' };
  try {
    await PublicKeyCredential.signalUnknownCredential({ rpId, credentialId: id });
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

async function capabilities() {
  const out = { rpId, userAgent: navigator.userAgent, signalCurrentUserDetails: typeof PublicKeyCredential.signalCurrentUserDetails === 'function', signalUnknownCredential: typeof PublicKeyCredential.signalUnknownCredential === 'function' };
  if (typeof PublicKeyCredential.getClientCapabilities === 'function') {
    try {
      Object.assign(out, await PublicKeyCredential.getClientCapabilities());
    } catch (error) {
      out.getClientCapabilities = failure(error);
    }
  }
  return out;
}

window.keys = { create, get, rename, forget, capabilities, load, save, rpId };

// ---------- the owner's page: one button per checklist step ----------

const log = document.querySelector('[data-log]');
const list = document.querySelector('[data-keys]');
const titleInput = document.querySelector('[data-title]');

function show(step, result) {
  const item = document.createElement('li');
  item.textContent = `${step}: ${JSON.stringify(result)}`;
  log.prepend(item);
  render();
}

const identity = () => load().keys.filter((k) => k.kind === 'I').at(-1);
const publications = () => load().keys.filter((k) => k.kind === 'P');

/** The identity's value: the list of publications by credential id, so a new device needs no discovery. */
const identityValue = () => JSON.stringify({ kind: 'identity', publications: publications().map((k) => ({ title: k.name, id: k.id })) });
const publicationValue = (key) => JSON.stringify({ kind: 'publication', title: key.name, identity: identity() ? identity().id : null, entries: [`Entry written ${new Date().toISOString()}`] });

function render() {
  list.replaceChildren();
  for (const key of load().keys) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${key.kind === 'I' ? 'Identity' : key.name} (${key.id.slice(0, 8)}, ${key.idBytes} B id) `;
    item.append(label);
    const button = (text, run) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.addEventListener('click', () => run().then((r) => show(`${text} ${key.name}`, r)));
      item.append(b);
    };
    button('Sign and write', () => get({ allow: [key.id], write: key.kind === 'I' ? identityValue() : publicationValue(key) }));
    button('Read', () => get({ allow: [key.id], read: true }).then(summarise));
    button('Write 100 KB', () => get({ allow: [key.id], write: filler(key.name, 100000) }));
    if (key.kind === 'P' && key.userId) button('Rename', () => rename({ userId: key.userId, name: `${key.name} renamed`, displayName: `${key.name} renamed (display)` }));
    button('Forget', () => forget({ id: key.id }));
    list.append(item);
  }
}

/** Incompressible text of `n` characters, starting with the key's name so a read shows whose it is. */
function filler(name, n) {
  const bytes = random(Math.ceil((n * 3) / 4));
  return `${name}:${b64(bytes)}`.slice(0, n);
}

/** Keeps a long value out of the log, and takes the identity's list into this page's keys. */
function summarise(result) {
  if (!result.ok || result.blob === null) return result;
  const blob = result.blob;
  let value = null;
  try {
    value = JSON.parse(blob);
  } catch {}
  if (value && value.kind === 'identity') {
    const state = load();
    for (const entry of value.publications) if (!state.keys.some((k) => k.id === entry.id)) state.keys.push({ id: entry.id, idBytes: unb64(entry.id).length, kind: 'P', name: entry.title, userId: null });
    if (!state.keys.some((k) => k.id === result.id)) state.keys.unshift({ id: result.id, idBytes: unb64(result.id).length, kind: 'I', name: 'Identity', userId: result.userHandle });
    save(state);
  }
  if (value && value.kind === 'publication') {
    const state = load();
    if (!state.keys.some((k) => k.id === result.id)) state.keys.push({ id: result.id, idBytes: unb64(result.id).length, kind: 'P', name: value.title, userId: result.userHandle });
    if (value.identity && !state.keys.some((k) => k.id === value.identity)) state.keys.unshift({ id: value.identity, idBytes: unb64(value.identity).length, kind: 'I', name: 'Identity', userId: null });
    save(state);
  }
  return { ...result, blob: blob.length > 200 ? `${blob.slice(0, 40)}... (${blob.length} characters)` : blob };
}

const on = (name, run) => document.querySelector(`[data-run="${name}"]`).addEventListener('click', () => run().then((r) => show(name, r)));
on('capabilities', capabilities);
on('identity', () => create({ kind: 'I', name: 'Publisher (name)', displayName: 'Publisher (displayName)' }));
on('publication', () => {
  const title = titleInput.value.trim() || 'Field Notes';
  return create({ kind: 'P', name: title, displayName: `${title} (displayName)` });
});
on('same-handle', () => {
  const id = identity();
  if (!id) return Promise.resolve({ ok: false, message: 'create the identity first' });
  return create({ kind: 'I', name: 'Same handle (name)', displayName: 'Same handle (displayName)', userId: id.userId });
});
on('exclude', () => create({ kind: 'P', name: 'Excluded test', displayName: 'Excluded test', exclude: identity() ? [identity().id] : [] }));
on('signin', () => get({ read: true }).then(summarise));
// Both write, so both name this page's own keys. With an empty list the device would offer every
// passkey on the site, Studio's included, and a browser that accepted the write would damage it.
on('two-allowed', () => {
  const ids = load().keys.slice(0, 2).map((k) => k.id);
  if (ids.length < 2) return Promise.resolve({ ok: false, message: 'create two passkeys here first' });
  return get({ allow: ids, write: 'two allowed' });
});
on('read-and-write', () => {
  const id = identity();
  if (!id) return Promise.resolve({ ok: false, message: 'create the identity first' });
  return get({ allow: [id.id], read: true, write: 'both' });
});
// One per click: Safari wants a fresh tap for each create().
on('many', () => {
  const n = publications().filter((k) => k.name.startsWith('Extra ')).length + 1;
  return create({ kind: 'P', name: `Extra ${n}`, displayName: `Extra ${n}` });
});
on('clear', async () => {
  save({ keys: [] });
  return { ok: true, message: 'This page forgot its keys. Delete the passkeys in Passwords.' };
});
render();
