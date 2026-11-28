// Throwaway device test: what does a passkey prompt cost, and what can one prompt do?
// It measures the passkey behaviours DESIGN.md section 32 assumes. Nothing here is product code.
// It only ever touches a passkey it created: every get() names that one credential id, there is no
// picker, and a passkey reached through a link is written only after it shows this page's user handle.
'use strict';

const rpId = location.hostname;
const NAME = 'manifest.page test, safe to delete';
const HANDLE_PREFIX = [0x4d, 0x50, 0x54, 0x31]; // "MPT1": marks a user handle this page made
const SALT = new TextEncoder().encode('manifest.page prompt test, PRF salt 1');
const FAST_MS = 1500; // a chained call refused faster than this never showed a prompt a person could answer
const TIMEOUT_MS = 120000;

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const sha12 = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 12);
const stamp = (t) => new Date(t).toLocaleTimeString();
const hasWebAuthn = typeof PublicKeyCredential === 'function' && Boolean(navigator.credentials);

// One id per page load, and a count of calls started without a tap of their own since the load.
// A browser may allow a limited number of those per load, so every chained call records its position.
const loadId = hex(random(3));
let chainCount = 0;

// A second device opens the link the first one made. The fragment names the passkey this page
// created there, the fingerprint seen there, and the digest of the value last written there.
const link = new URLSearchParams(location.hash.slice(1));
const linkedId = /^[A-Za-z0-9_-]{16,}$/.test(link.get('id') || '') ? link.get('id') : null;
const second = Boolean(linkedId);
const STORE = second ? `prompts-test:2:${linkedId.slice(0, 24)}` : 'prompts-test:1';
const LOG = STORE + ':log';

function fresh() {
  return { cred: second ? { id: linkedId, name: 'from the link' } : null, created: [], lastWritten: null, handleOk: null, results: {}, history: {}, pending: null, removed: null };
}
function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (saved && saved.results) return saved;
  } catch {}
  return fresh();
}
let state = loadState();
function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch {}
}

let lines = [];
try {
  lines = JSON.parse(localStorage.getItem(LOG) || '[]');
} catch {}
function log(text) {
  lines.unshift(`${stamp(Date.now())} ${text}`);
  lines = lines.slice(0, 400);
  try {
    localStorage.setItem(LOG, JSON.stringify(lines));
  } catch {}
  renderLog();
}

// ---- The two WebAuthn calls. Each returns one outcome record and never throws. ----

let abort = null;
let lastBlob = null; // the bytes of the last read, in memory only
const activation = () => (navigator.userActivation ? { active: navigator.userActivation.isActive, been: navigator.userActivation.hasBeenActive } : null);
const failure = (e) => ({ ok: false, error: e && e.name ? e.name : 'Error', message: e && e.message ? e.message : String(e) });

function flags(data) {
  if (!data || data.byteLength < 33) return {};
  const f = new Uint8Array(data)[32];
  return { up: Boolean(f & 1), uv: Boolean(f & 4), backupEligible: Boolean(f & 8), backedUp: Boolean(f & 16) };
}

async function prfOutput(prf) {
  if (!prf) return null;
  const out = {};
  if ('enabled' in prf) out.enabled = prf.enabled;
  // Only a 12-character digest of the output is kept. The output itself never leaves this function.
  if (prf.results && prf.results.first) out.fp = await sha12(prf.results.first);
  return out;
}

function begin(spec, chained) {
  return { label: spec.label, load: loadId, chain: chained ? ++chainCount : null, startAt: Date.now(), activation: activation(), focused: document.hasFocus() };
}

async function callCreate(spec, chained) {
  const out = begin(spec, chained);
  if (state.cred) return { ...out, ok: false, error: 'PageRefused', message: 'A test passkey already exists. Remove it before making another.', ms: 0 };
  const started = performance.now();
  const now = new Date();
  const name = `${NAME} (${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')})`;
  const handle = new Uint8Array(16);
  handle.set(HANDLE_PREFIX);
  handle.set(random(12), 4);
  abort = new AbortController();
  try {
    const credential = await navigator.credentials.create({
      signal: abort.signal,
      publicKey: {
        rp: { id: rpId, name: 'manifest.page prompt test' },
        user: { id: handle, name, displayName: name },
        challenge: random(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        extensions: { largeBlob: { support: 'preferred' }, prf: { eval: { first: SALT } } },
        timeout: TIMEOUT_MS,
      },
    });
    out.ms = Math.round(performance.now() - started);
    // Kept at once, before anything else can fail, so the passkey can always be addressed and removed.
    state.cred = { id: credential.id, name, at: Date.now() };
    state.created.push({ id: credential.id, name });
    state.removed = null;
    save();
    const ext = credential.getClientExtensionResults();
    const response = credential.response;
    Object.assign(out, { ok: true, asked: 'create, largeBlob support preferred, prf eval', attachment: credential.authenticatorAttachment || null });
    Object.assign(out, flags(response.getAuthenticatorData ? response.getAuthenticatorData() : null));
    out.transports = response.getTransports ? response.getTransports() : null;
    out.largeBlob = ext.largeBlob ? { supported: ext.largeBlob.supported } : null;
    out.prf = await prfOutput(ext.prf);
  } catch (e) {
    Object.assign(out, failure(e), { ms: Math.round(performance.now() - started) });
  }
  abort = null;
  return out;
}

async function callGet(spec, chained, stepId) {
  const out = begin(spec, chained);
  const uv = spec.uv || 'required';
  out.asked = [spec.read && 'largeBlob read', spec.write && 'largeBlob write', spec.prf && 'prf eval', `userVerification ${uv}`, spec.mediation && `mediation ${spec.mediation}`].filter(Boolean).join(', ');
  if (!state.cred) return { ...out, ok: false, error: 'PageRefused', message: 'There is no test passkey.', ms: 0 };
  // A linked passkey is written only once a read has shown the user handle this page gives its passkeys.
  if (second && spec.write && state.handleOk !== true) return { ...out, ok: false, error: 'PageRefused', message: 'Not confirmed as this page’s passkey, so not written.', ms: 0 };
  const extensions = {};
  let written = null;
  if (spec.read || spec.write) extensions.largeBlob = {};
  if (spec.read) extensions.largeBlob.read = true;
  if (spec.write) {
    const bytes = second && lastBlob ? lastBlob : new TextEncoder().encode(`manifest.page prompt test|${stepId}|${Date.now()}|${hex(random(8))}`);
    written = { sha: await sha12(bytes), bytes: bytes.length, fixedAt: performance.now() };
    extensions.largeBlob.write = bytes;
  }
  if (spec.prf) extensions.prf = { eval: { first: SALT } };
  const options = { publicKey: { rpId, challenge: random(32), allowCredentials: [{ type: 'public-key', id: unb64(state.cred.id) }], userVerification: uv, timeout: TIMEOUT_MS, extensions } };
  if (spec.mediation) options.mediation = spec.mediation;
  abort = new AbortController();
  options.signal = abort.signal;
  const started = performance.now();
  try {
    const credential = await navigator.credentials.get(options);
    const ended = performance.now();
    out.ms = Math.round(ended - started);
    if (!credential) Object.assign(out, { ok: true, none: true });
    else if (credential.id !== state.cred.id) Object.assign(out, { ok: false, error: 'PageRefused', message: 'A different passkey answered. Its result was discarded.' });
    else {
      const ext = credential.getClientExtensionResults();
      const response = credential.response;
      out.ok = true;
      Object.assign(out, flags(response.authenticatorData));
      const handle = response.userHandle ? new Uint8Array(response.userHandle) : null;
      out.handleOk = Boolean(handle && HANDLE_PREFIX.every((b, i) => handle[i] === b));
      if (second) state.handleOk = out.handleOk;
      out.attachment = credential.authenticatorAttachment || null;
      out.signature = await sha12(response.signature);
      if (ext.largeBlob) {
        out.largeBlob = {};
        if ('written' in ext.largeBlob) out.largeBlob.written = ext.largeBlob.written;
        if (ext.largeBlob.blob) {
          const sha = await sha12(ext.largeBlob.blob);
          lastBlob = new Uint8Array(ext.largeBlob.blob.slice(0));
          const last = state.lastWritten;
          out.largeBlob.blob = { bytes: ext.largeBlob.blob.byteLength, sha, matches: last ? sha === last.sha : null, writeFixedMs: last && sha === last.sha ? last.fixedMs : null };
          if (second && link.get('v')) out.largeBlob.blob.fromFirstDevice = sha === link.get('v');
        }
      } else out.largeBlob = null;
      out.prf = await prfOutput(ext.prf);
      if (written) {
        out.wrote = { sha: written.sha, bytes: written.bytes, fixedMs: Math.round(ended - written.fixedAt) };
        if (ext.largeBlob && ext.largeBlob.written === true) state.lastWritten = { ...out.wrote, signature: out.signature, step: stepId };
      }
    }
  } catch (e) {
    Object.assign(out, failure(e), { ms: Math.round(performance.now() - started) });
  }
  abort = null;
  save();
  return out;
}

// ---- Steps. `plan(prior, state)` gives the next call of the step, or null when the step is over. ----

const READ = { label: 'read', read: true };
const WRITE = { label: 'write', write: true };
/** Calls in order; the step stops at the first one that fails. */
const seq = (...specs) => (prior) => ((prior.length && !prior.at(-1).ok) || prior.length >= specs.length ? null : specs[prior.length]);

const times = (n) => (n === null || n === undefined ? 'not answered' : n === 0 ? '0 times' : n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const asked = (r) => `asked to confirm ${times(r.sheets)}`;
const uvWord = (c) => (c.uv === true ? 'verified (UV set)' : c.uv === false ? 'NOT verified (UV not set)' : 'UV unknown');

/** What an error means, as far as the page and the person's answer can tell. NotAllowedError alone says little. */
function refusal(c, sheets) {
  const text = `${c.error}: ${c.message}`;
  if (c.error !== 'NotAllowedError') return text;
  if (sheets === 0 && c.ms < 3000) return `refused by the browser without asking (${text})`;
  if (sheets > 0) return `cancelled or refused after a prompt (${text})`;
  return `refused, cancelled or timed out (${text})`;
}

/** The browser turned the request down itself: the specification's error, or WebKit's, with no prompt shown. */
const refusedUnasked = (c, r) => c.error === 'NotSupportedError' || (c.error === 'NotAllowedError' && r.sheets === 0);

function say(c, sheets) {
  if (!c.ok) return `${c.label}: ${refusal(c, sheets)}, ${c.ms} ms`;
  if (c.none) return `${c.label}: answered with no passkey (null), ${c.ms} ms`;
  const parts = [];
  if (c.asked.startsWith('create')) {
    parts.push('created');
    parts.push(c.largeBlob ? `stored value ${c.largeBlob.supported ? 'supported' : 'not supported'}` : 'no stored-value answer');
    parts.push(c.prf ? `PRF ${c.prf.enabled ? 'enabled' : 'not enabled'}${c.prf.fp ? ', result ' + c.prf.fp : ', no result yet'}` : 'no PRF answer');
  } else {
    if (c.asked.includes('largeBlob read')) {
      const b = c.largeBlob && c.largeBlob.blob;
      parts.push(b ? `read ${b.bytes} bytes${b.matches === true ? ', the value last written here' : b.matches === false ? ', not the value last written here' : ''}${b.fromFirstDevice === true ? ', the value from the first device' : b.fromFirstDevice === false ? ', not the value the link expects' : ''}` : 'read nothing');
    }
    if (c.asked.includes('largeBlob write')) parts.push(c.largeBlob && 'written' in c.largeBlob ? `written: ${c.largeBlob.written}` : 'no answer about the write');
    if (c.asked.includes('prf')) parts.push(c.prf && c.prf.fp ? `PRF ${c.prf.fp}` : 'no PRF result');
  }
  parts.push(uvWord(c), `${c.ms} ms`);
  return `${c.label}: ${parts.join(', ')}`;
}

function tapNote(r) {
  if (!r.attempts.length) return 'no new tap needed';
  const labels = [...new Set(r.attempts.map((a) => a.label))].join(' and the ');
  const why = `${r.attempts[0].error}: ${r.attempts[0].message}`;
  return r.usedTap ? `the ${labels} did not start without a new tap (${why})` : `the ${labels} was refused at once and started by itself after a wait of ${r.attempts[0].waitedMs} ms (${why})`;
}
const allOk = (r, n) => r.calls.length === n && r.calls.every((c) => c.ok);
const stored = (c) => Boolean(c && c.ok && c.largeBlob && c.largeBlob.written === true);
const storedWord = (c) => (stored(c) ? 'the write was stored' : 'the write was NOT stored');
const stopped = (r) => {
  const c = r.calls.at(-1);
  return c && !c.ok ? `stopped at the ${c.label}: ${refusal(c, r.sheets)}` : 'did not finish';
};

/** A single call with one option changed: was there a prompt, and did the passkey verify anyway? */
function single(title, c, r) {
  if (!c) return [];
  if (!c.ok) return [{ text: `${title}: ${refusal(c, r.sheets)}.`, tone: 'bad' }];
  const wrote = c.asked.includes('largeBlob write') ? (c.largeBlob && c.largeBlob.written === true ? ', the write was stored' : ', the write was NOT stored') : '';
  return [{ text: `${title}: ${asked(r)}, ${uvWord(c)}${wrote}.`, tone: wrote.includes('NOT') ? 'bad' : 'ok' }];
}

function prfLine(title, c, r, base) {
  if (!c) return [];
  if (!c.ok) return [{ text: `${title}: ${refusal(c, r.sheets)}.`, tone: 'bad' }];
  if (!c.prf || !c.prf.fp) return [{ text: `${title}: the prompt worked but gave no PRF result.`, tone: 'bad' }];
  const same = base && base !== c.prf.fp ? `DIFFERENT from PRF alone (${base})` : base ? 'same fingerprint as PRF alone' : `fingerprint ${c.prf.fp}`;
  return [{ text: `${title}: works, ${same}, ${asked(r)}.`, tone: base && base !== c.prf.fp ? 'bad' : 'ok' }];
}

const fpOf = (id) => {
  const r = state.results[id];
  const c = r && r.calls && r.calls.find((x) => x.ok && x.prf && x.prf.fp && x.uv === true);
  return c ? c.prf.fp : null;
};
/** The fingerprint this device shows and compares: from a prompt that verified the person. */
const myFp = () => fpOf('prf') || fpOf('d2-prf') || fpOf('prf-read') || fpOf('prf-write');
/** 'platform' when this device's own passkey answered; 'cross-platform' when a phone or key answered for it. */
const attachmentOf = (id) => {
  const r = state.results[id];
  const c = r && r.calls && r.calls.find((x) => x.ok && x.prf && x.prf.fp);
  return c ? c.attachment : null;
};
const here = (a) => (a === 'platform' ? 'by this device’s own copy' : a === 'cross-platform' ? 'THROUGH ANOTHER DEVICE (a phone or key answered, not this device’s copy)' : 'by an authenticator the browser did not name');

const STEPS_FIRST = [
  {
    id: 'first',
    title: 'Make the test passkey, then read it, then write it',
    what: 'One tap starts three passkey calls in a row, the way a first visit would. Confirm each prompt that appears. Count them.',
    go: 'Make the test passkey',
    ask: [0, 1, 2, 3],
    create: true,
    plan: seq({ label: 'create', create: true }, READ, WRITE),
    verdicts(r) {
      const [create] = r.calls;
      if (!create || !create.ok) return [{ text: `Making the test passkey failed: ${create ? refusal(create, r.sheets) : 'not run'}.`, tone: 'bad' }];
      const out = [];
      out.push(allOk(r, 3) ? { text: `New passkey, then read, then write, from one tap: all three ran, ${storedWord(r.calls[2])}, ${tapNote(r)}, ${asked(r)}.`, tone: stored(r.calls[2]) ? 'ok' : 'bad' } : { text: `New passkey, then read, then write, from one tap: ${stopped(r)}; ${tapNote(r)}; ${asked(r)}.`, tone: 'bad' });
      if (create.recovered) return [...out, { text: 'PRF when the passkey is made: not recorded, because the page closed during step 1.', tone: '' }];
      const p = create.prf;
      out.push(!p || p.enabled === undefined ? { text: 'PRF when the passkey is made: the browser gave no answer.', tone: 'bad' } : p.enabled ? { text: `PRF when the passkey is made: enabled, ${p.fp ? 'and a result came back at once' : 'but no result until a later prompt'}.`, tone: 'ok' } : { text: 'PRF when the passkey is made: not enabled.', tone: 'bad' });
      out.push(create.largeBlob && create.largeBlob.supported ? { text: 'Stored value (large blob): supported by this passkey.', tone: 'ok' } : { text: 'Stored value (large blob): not reported as supported by this passkey.', tone: 'bad' });
      return out;
    },
  },
  {
    id: 'read',
    title: 'Read once',
    what: 'One read on its own, to compare the others against.',
    go: 'Read',
    ask: [0, 1, 2],
    plan: seq(READ),
    verdicts(r) {
      const [c] = r.calls;
      const out = single('One read', c, r);
      const b = c && c.ok && c.largeBlob && c.largeBlob.blob;
      if (b && b.matches) out.push({ text: `A write cannot contain its own signature: confirmed. The bytes were fixed ${b.writeFixedMs} ms before that write’s signature existed, and they read back unchanged.`, tone: 'ok' });
      else if (c && c.ok) out.push({ text: 'A write cannot contain its own signature: not checked, because this read did not return the value written before it.', tone: 'bad' });
      return out;
    },
  },
  {
    id: 'both',
    title: 'Read and write in one prompt',
    what: 'Asks for a read and a write in the same call. Most browsers are expected to refuse without showing anything.',
    go: 'Try it',
    ask: [0, 1, 2],
    plan: (prior) => (prior.length === 0 ? { label: 'read and write together', read: true, write: true } : prior.length === 1 && prior[0].ok ? { label: 'read to see what is stored', read: true } : null),
    failed: (r) => r.calls[0] && !r.calls[0].ok && !refusedUnasked(r.calls[0], r),
    verdicts(r) {
      const [c, check] = r.calls;
      if (!c) return [];
      if (!c.ok) return [{ text: `Read and write in one prompt: not allowed here (${refusal(c, r.sheets)}), ${asked(r)}.`, tone: refusedUnasked(c, r) ? 'ok' : 'bad' }];
      const b = check && check.ok && check.largeBlob && check.largeBlob.blob;
      const stored = !check ? 'the check read did not run' : b ? (b.sha === (c.wrote && c.wrote.sha) ? 'the new value is stored' : 'the new value is NOT what is stored') : 'the check read returned nothing';
      return [{ text: `Read and write in one prompt: ALLOWED here. It returned ${c.largeBlob && c.largeBlob.blob ? 'the old value' : 'no value'} and written: ${c.largeBlob ? c.largeBlob.written : 'no answer'}; ${stored}; ${asked(r)}.`, tone: 'ok' }];
    },
  },
  {
    id: 'chain',
    title: 'Read, then write, from one tap',
    what: 'One tap starts a read, and the write starts the moment the read answers. Count the prompts.',
    go: 'Read, then write',
    ask: [0, 1, 2],
    plan: seq(READ, WRITE),
    verdicts: (r) => [allOk(r, 2) ? { text: `Two prompts from one tap: ${r.usedTap ? 'no, ' + tapNote(r) : r.attempts.length ? 'yes, but ' + tapNote(r) : 'yes'}, ${storedWord(r.calls[1])}, ${asked(r)}.`, tone: stored(r.calls[1]) ? 'ok' : 'bad' } : { text: `Two prompts from one tap: ${stopped(r)}; ${tapNote(r)}; ${asked(r)}.`, tone: 'bad' }],
  },
  {
    id: 'preferred',
    title: 'Read, verification “preferred”',
    what: 'The same read, telling the passkey that confirming who you are is optional.',
    go: 'Read',
    ask: [0, 1, 2],
    plan: seq({ ...READ, uv: 'preferred' }),
    verdicts: (r) => single('Read with verification “preferred”', r.calls[0], r),
  },
  {
    id: 'disc-read',
    title: 'Read, verification “discouraged”',
    what: 'The same read, asking the passkey not to confirm who you are. Did a prompt still appear?',
    go: 'Read',
    ask: [0, 1, 2],
    plan: seq({ ...READ, uv: 'discouraged' }),
    verdicts: (r) => single('Read with verification “discouraged”', r.calls[0], r),
  },
  {
    id: 'disc-write',
    title: 'Write, verification “discouraged”',
    what: 'A write, asking the passkey not to confirm who you are.',
    go: 'Write',
    ask: [0, 1, 2],
    plan: seq({ ...WRITE, uv: 'discouraged' }),
    verdicts: (r) => single('Write with verification “discouraged”', r.calls[0], r),
  },
  {
    id: 'chain-quiet',
    title: 'Read, then a “discouraged” write, from one tap',
    what: 'The read confirms who you are. The write that follows asks not to. Is the second prompt gone, or quieter?',
    go: 'Read, then write',
    ask: [0, 1, 2],
    plan: seq(READ, { ...WRITE, uv: 'discouraged' }),
    verdicts: (r) => [allOk(r, 2) ? { text: `Read, then a “discouraged” write, from one tap: ${asked(r)}, ${tapNote(r)}; the write was ${uvWord(r.calls[1])} and ${r.calls[1].largeBlob && r.calls[1].largeBlob.written === true ? 'stored' : 'NOT stored'}.`, tone: 'ok' } : { text: `Read, then a “discouraged” write: ${stopped(r)}; ${tapNote(r)}; ${asked(r)}.`, tone: 'bad' }],
  },
  {
    id: 'prf',
    title: 'PRF on its own',
    what: 'Asks the passkey for its secret value for a fixed input. The page shows only a short fingerprint of it.',
    go: 'Ask for the fingerprint',
    ask: [0, 1, 2],
    plan: seq({ label: 'PRF', prf: true }),
    verdicts(r) {
      const [c] = r.calls;
      const made = state.results.first && state.results.first.calls[0] && state.results.first.calls[0].prf;
      const out = prfLine('PRF', c, r, null);
      if (c && c.ok && c.prf && c.prf.fp && made && made.fp) out.push(made.fp === c.prf.fp ? { text: 'PRF result when the passkey was made: same as now.', tone: 'ok' } : { text: `PRF result when the passkey was made (${made.fp}): DIFFERENT from now.`, tone: 'bad' });
      return out;
    },
  },
  {
    id: 'prf-read',
    title: 'PRF with a read, in one prompt',
    what: 'The fingerprint and the stored value from the same prompt.',
    go: 'PRF and read',
    ask: [0, 1, 2],
    plan: seq({ label: 'PRF and read', prf: true, read: true }),
    verdicts(r) {
      const [c] = r.calls;
      const out = prfLine('PRF with a read in one prompt', c, r, fpOf('prf'));
      if (c && c.ok && !(c.largeBlob && c.largeBlob.blob)) out.push({ text: 'PRF with a read in one prompt: the read returned nothing.', tone: 'bad' });
      return out;
    },
  },
  {
    id: 'prf-write',
    title: 'PRF with a write, in one prompt',
    what: 'The fingerprint, and a write, from the same prompt.',
    go: 'PRF and write',
    ask: [0, 1, 2],
    plan: seq({ label: 'PRF and write', prf: true, write: true }),
    verdicts(r) {
      const [c] = r.calls;
      const out = prfLine('PRF with a write in one prompt', c, r, fpOf('prf'));
      if (c && c.ok && !(c.largeBlob && c.largeBlob.written === true)) out.push({ text: 'PRF with a write in one prompt: the write was not confirmed.', tone: 'bad' });
      return out;
    },
  },
  {
    id: 'silent',
    title: 'Read, asking for no prompt at all',
    what: 'The same read with mediation “silent”, which asks the browser to answer without involving you, or not at all. No documentation says what a passkey does with it.',
    go: 'Read silently',
    ask: [0, 1, 2],
    plan: seq({ ...READ, label: 'silent read', mediation: 'silent' }),
    failed: () => false,
    verdicts(r) {
      const [c] = r.calls;
      if (!c) return [];
      if (!c.ok) return [{ text: `A read with no prompt (mediation “silent”): not available (${refusal(c, r.sheets)}), ${asked(r)}.`, tone: '' }];
      if (c.none) return [{ text: `A read with no prompt (mediation “silent”): the browser answered with nothing, ${asked(r)}.`, tone: '' }];
      const b = c.largeBlob && c.largeBlob.blob;
      return [{ text: `A read with mediation “silent”: ${b ? 'returned the value' : 'answered without a value'}, ${asked(r)}, ${uvWord(c)}.`, tone: 'ok' }];
    },
  },
  {
    id: 'link',
    title: 'Open this test on your other device',
    what: 'Copies a link that names this test passkey. Open it in Safari on the Mac, then in Chrome on the Mac, once the passkey has synced.',
    manual: 'link',
    verdicts: () => [],
  },
];

const STEPS_SECOND = [
  {
    id: 'd2-prf',
    title: 'PRF with a read, on this device',
    what: 'Uses the passkey made on the first device. If this device says it has no passkey, wait a minute for it to sync and try again.',
    go: 'PRF and read',
    ask: [0, 1, 2],
    plan: seq({ label: 'PRF and read', prf: true, read: true }),
    failed: (r) => !r.calls[0] || !r.calls[0].ok || !(r.calls[0].largeBlob && r.calls[0].largeBlob.blob),
    verdicts(r) {
      const [c] = r.calls;
      if (!c) return [];
      if (!c.ok) return [{ text: `The synced passkey on this device: ${refusal(c, r.sheets)}.`, tone: 'bad' }];
      const out = [{ text: `The passkey answered ${here(c.attachment)}, ${asked(r)}, ${uvWord(c)}.`, tone: c.attachment === 'cross-platform' ? 'bad' : 'ok' }];
      const b = c.largeBlob && c.largeBlob.blob;
      out.push(!b ? { text: 'The stored value has not arrived on this device: the read returned nothing. Wait a minute and run step 1 again.', tone: 'bad' } : b.fromFirstDevice === false ? { text: `A stored value arrived on this device (${b.bytes} bytes), but not the one the link names: something wrote to the passkey after the link was made.`, tone: '' } : { text: `The stored value arrived on this device (${b.bytes} bytes).`, tone: 'ok' });
      if (!c.handleOk) out.push({ text: 'This passkey did not show this page’s user handle, so the write steps will not run.', tone: 'bad' });
      return out;
    },
  },
  {
    id: 'd2-compare',
    title: 'Compare the fingerprint with the first device',
    what: 'Type or paste the 12-character fingerprint the first device shows. The link fills it in when it can.',
    manual: 'compare',
    cannot: () => (myFp() ? null : 'this device has no fingerprint from a verified prompt yet. Run step 1 again first.'),
    verdicts(r) {
      if (!r.other) return [];
      const how = r.attachment === 'platform' ? '' : ` This device was answered ${here(r.attachment)}, so this is not a finding about the synced copy.`;
      return [r.same ? { text: `PRF across devices: Same (${r.mine}).${how}`, tone: 'ok' } : { text: `PRF across devices: Different (this device ${r.mine}, first device ${r.other}).${how}`, tone: 'bad' }];
    },
  },
  { ...STEPS_FIRST.find((s) => s.id === 'both'), id: 'd2-both', writes: true },
  { ...STEPS_FIRST.find((s) => s.id === 'chain'), id: 'd2-chain', writes: true },
  { ...STEPS_FIRST.find((s) => s.id === 'disc-read'), id: 'd2-disc-read' },
];

const STEPS = second ? STEPS_SECOND : STEPS_FIRST;
const stepOf = (id) => STEPS.find((s) => s.id === id);

/** Why a step cannot run here, or null. Checked every render, so a step comes back when its reason goes. */
function cannot(step) {
  if (!hasWebAuthn && !step.manual) return 'this browser has no passkey support.';
  if (second && step.writes && state.handleOk !== true) return 'this page has not confirmed that it made the passkey in this link (step 1 has to succeed first).';
  return step.cannot ? step.cannot() : null;
}

// ---- Running a step ----

let busy = null;
let stepClock = 0;
let askingRemove = false;
let removeNote = '';
let copiedLink = '';

for (const [event, name] of [['blur', 'blur'], ['focus', 'focus']]) window.addEventListener(event, () => note(name));
document.addEventListener('visibilitychange', () => note(document.visibilityState));
/** Focus and visibility changes while a step runs: the only page-side trace of when a system sheet was up. */
function note(what) {
  if (busy && state.pending) state.pending.events.push({ ms: Math.round(performance.now() - stepClock), what });
}

async function runStep(step) {
  if (busy) return;
  busy = step.id;
  let p = state.pending && state.pending.step === step.id ? state.pending : null;
  if (!p) p = state.pending = { step: step.id, startAt: Date.now(), calls: [], attempts: [], events: [] };
  p.needTap = false;
  p.interrupted = false;
  stepClock = performance.now() - (Date.now() - p.startAt);
  save();
  render();
  let tapped = true; // the first call of this run has the tap; the ones after it do not
  for (;;) {
    const spec = step.plan(p.calls, state);
    if (!spec) break;
    const out = spec.create ? await callCreate(spec, !tapped) : await callGet(spec, !tapped, step.id);
    log(`${step.id} ${say(out, null)}${out.chain ? ` [chained call ${out.chain} since load ${out.load}]` : ''}`);
    if (!tapped && !out.ok && out.ms < FAST_MS && out.error !== 'PageRefused') {
      // Refused too fast for a person to have answered. WebKit refuses a call while the document is
      // not focused, which it may not be just after a sheet closes, so the page first waits for
      // focus and tries once more by itself. If that is refused too, the call needs a tap of its own.
      const again = p.attempts.some((a) => a.label === out.label && a.at === p.calls.length);
      p.attempts.push({ ...out, at: p.calls.length, try: again ? 'after waiting for focus' : 'at once' });
      save();
      if (!again) {
        const from = performance.now();
        while (!document.hasFocus() && performance.now() - from < 3000) await new Promise((r) => setTimeout(r, 50));
        await new Promise((r) => setTimeout(r, 400));
        p.attempts.at(-1).waitedMs = Math.round(performance.now() - from);
        save();
        continue;
      }
      p.needTap = true;
      p.usedTap = true;
      save();
      busy = null;
      render();
      return;
    }
    tapped = false;
    p.calls.push(out);
    save();
  }
  finish(step, { at: Date.now(), load: loadId, calls: p.calls, attempts: p.attempts, usedTap: Boolean(p.usedTap), events: p.events, sheets: null });
}

function finish(step, result) {
  if (state.results[step.id]) (state.history[step.id] = state.history[step.id] || []).push(state.results[step.id]);
  state.results[step.id] = result;
  state.pending = null;
  busy = null;
  save();
  render(true);
}

function answer(step, n) {
  state.results[step.id].sheets = n;
  save();
  log(`${step.id} asked to confirm: ${n}`);
  render(true);
}

function skip(step) {
  log(`${step.id} skipped by the person`);
  finish(step, { at: Date.now(), calls: [], attempts: [], events: [], skipped: 'you skipped it' });
}

function rerun(step) {
  if (busy) return;
  if (state.results[step.id]) (state.history[step.id] = state.history[step.id] || []).push(state.results[step.id]);
  delete state.results[step.id];
  if (state.pending && state.pending.step === step.id) state.pending = null;
  save();
  if (step.plan) runStep(step);
  else render(true);
}

function linkText() {
  const params = [`id=${state.cred.id}`];
  if (myFp()) params.push(`fp=${myFp()}`);
  if (state.lastWritten) params.push(`v=${state.lastWritten.sha}`);
  return `${location.origin}${location.pathname}#${params.join('&')}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    log(`copy: ${failure(e).error}`);
    return false;
  }
}

async function copyLink(step) {
  const text = linkText();
  copiedLink = (await copyText(text)) ? 'Copied' : 'Could not copy. Select the link below and copy it.';
  log(`link made${myFp() ? ' with fingerprint ' + myFp() : ''}`);
  if (!state.results[step.id]) finish(step, { at: Date.now(), calls: [], attempts: [], events: [], linked: true });
  else render();
}

function compare(step, text) {
  const other = text.trim().toLowerCase();
  const mine = myFp();
  if (!/^[0-9a-f]{12}$/.test(other)) {
    log('compare: not a 12-character fingerprint');
    document.querySelector('[data-compare-note]').textContent = 'That is not a fingerprint. It is 12 characters, digits and the letters a to f.';
    return;
  }
  log(`compare: mine ${mine}, other ${other}`);
  finish(step, { at: Date.now(), calls: [], attempts: [], events: [], mine, other, same: mine === other, attachment: attachmentOf('d2-prf') });
}

// ---- What is known ----

function statusOf(step, active) {
  const r = state.results[step.id];
  const why = cannot(step);
  if (!r && why && second && step.id !== 'd2-prf' && !state.results['d2-prf']) return { status: 'todo', text: 'After step 1.' };
  if (!r && why) return { status: 'skipped', text: `Cannot run here: ${why}` };
  if (!r) return { status: step === active ? 'active' : 'todo', text: '' };
  if (r.skipped) return { status: 'skipped', text: `Skipped: ${r.skipped}.` };
  if (step.ask && r.sheets === null) return { status: 'active', text: r.calls.map((c) => say(c, null)).join('. Then ') + '.' };
  if (r.linked) return { status: 'done', text: 'Link made.' };
  if (step.manual === 'compare') return { status: r.same ? 'done' : 'failed', text: r.same ? `Same: ${r.mine}.` : `Different: this device ${r.mine}, first device ${r.other}.` };
  const failed = step.failed ? step.failed(r) : r.calls.some((c) => !c.ok) || r.calls.length === 0;
  const seen = [r.calls.map((c) => say(c, r.sheets)).join('. Then '), r.attempts.length ? `Not at once: ${tapNote(r)}` : '', step.ask ? `You were asked to confirm ${times(r.sheets)}` : ''].filter(Boolean).join('. ');
  return { status: failed ? 'failed' : 'done', text: seen + '.' };
}

function derive() {
  // With no passkey on the first device, everything waits on step 1.
  const needsFirst = !second && !state.cred && hasWebAuthn && !state.removed;
  let active = null;
  for (const step of STEPS) {
    const r = state.results[step.id];
    if (needsFirst && step.id !== 'first' && step.id !== 'link' && !r) continue;
    if (!state.cred && step.id === 'link') continue;
    if ((!r && !cannot(step)) || (r && step.ask && r.sheets === null)) {
      active = step;
      break;
    }
  }
  if (state.removed && !second) active = null;
  return { active, needsFirst };
}

function chainSummary() {
  const all = [];
  for (const id of Object.keys(state.results)) {
    const runs = [...(state.history[id] || []), state.results[id]];
    for (const r of runs) {
      for (const c of r.calls || []) if (c.chain) all.push({ ...c, started: true });
      for (const c of r.attempts || []) if (c.chain) all.push({ ...c, started: false });
    }
  }
  if (!all.length) return null;
  const started = all.filter((c) => c.started);
  const where = (list) => list.map((c) => `${c.chain}`).join(', ');
  const refused = all.filter((c) => !c.started);
  return { text: `Calls started without a tap of their own: ${started.length} of ${all.length}${refused.length ? ` (position since the page loaded: started at ${where(started) || 'none'}; refused at ${where(refused)})` : ''}.`, tone: refused.length ? 'bad' : 'ok' };
}

function verdicts() {
  if (!hasWebAuthn) return [{ text: 'This browser has no passkey support, so nothing can be measured here.', tone: 'bad' }];
  const out = [];
  for (const step of STEPS) {
    const r = state.results[step.id];
    if (!r || r.skipped || (step.ask && r.sheets === null)) continue;
    out.push(...step.verdicts(r));
  }
  const chain = chainSummary();
  if (chain) out.push(chain);
  if (state.removed) out.push({ text: state.removed, tone: '' });
  return out;
}

// ---- Drawing ----

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
function button(label, cls, onClick, data) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (data) b.setAttribute(data[0], data[1]);
  b.addEventListener('click', onClick);
  return b;
}
const LABEL = { todo: 'To do', active: 'Do this now', done: 'Done', failed: 'Failed', skipped: 'Not run' };

function renderLog() {
  const list = $('[data-log]');
  list.textContent = '';
  for (const text of lines) list.append(el('li', '', text));
}

function action(step, r) {
  const act = el('div', 'sk-action');
  const p = state.pending && state.pending.step === step.id ? state.pending : null;
  if (busy === step.id) {
    act.append(el('p', '', 'Waiting for the passkey prompt. Confirm it when it appears.'));
    act.append(button('Stop waiting', 'sk-btn sk-btn-quiet', () => abort && abort.abort(), ['data-stop', step.id]));
  } else if (r && step.ask && r.sheets === null) {
    act.append(el('p', 'pr-ask', 'How many times were you asked to confirm?'));
    for (const n of step.ask) act.append(button(String(n), 'sk-btn pr-count', () => answer(step, n), ['data-answer', String(n)]));
  } else if (p && (p.needTap || p.calls.length || p.attempts.length)) {
    act.append(el('p', '', p.needTap ? `The next prompt (${p.attempts.at(-1).label}) did not start by itself: ${p.attempts.at(-1).error}. That is a finding, and it is recorded. Tap Continue.` : 'This step was interrupted. Tap Continue to finish it.'));
    act.append(button('Continue', 'sk-btn', () => runStep(step), ['data-continue', step.id]));
  } else if (step.manual === 'link') {
    const fp = myFp();
    if (fp) act.append(el('p', '', 'This device’s fingerprint:'), el('p', 'pr-fp', fp));
    act.append(button('Copy the link', 'sk-btn', () => copyLink(step), ['data-run', step.id]));
    act.append(el('span', 'sk-copied', copiedLink));
  } else if (step.manual === 'compare') {
    act.append(el('p', '', 'This device’s fingerprint:'), el('p', 'pr-fp', myFp()));
    const input = el('input', 'pr-input');
    Object.assign(input, { type: 'text', maxLength: 12, autocomplete: 'off', spellcheck: false, value: /^[0-9a-f]{12}$/.test(link.get('fp') || '') ? link.get('fp') : '' });
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('aria-label', 'Fingerprint from the first device');
    input.setAttribute('data-other', '');
    act.append(el('p', '', 'The first device’s fingerprint:'), input);
    act.append(button('Compare', 'sk-btn', () => compare(step, input.value), ['data-run', step.id]));
    act.append(el('p', 'sk-hint', ''));
    act.lastChild.setAttribute('data-compare-note', '');
  } else {
    act.append(button(step.go, 'sk-btn', () => runStep(step), ['data-run', step.id]));
  }
  if (!busy && !r && !step.create) act.append(button('Skip', 'sk-btn sk-btn-quiet', () => skip(step), ['data-skip', step.id]));
  return act;
}

function render(scroll) {
  const { active, needsFirst } = derive();
  const found = verdicts();
  const list = $('[data-verdicts]');
  list.textContent = '';
  if (!found.length) list.append(el('li', 'pr-none', 'Nothing yet. Start with step 1.'));
  for (const v of found) list.append(el('li', v.tone ? 'pr-' + v.tone : '', v.text));
  const fp = myFp();
  if (fp) list.append(el('li', 'pr-fpline', `PRF fingerprint on this device: ${fp}`));

  const steps = $('[data-steps]');
  steps.textContent = '';
  let activeNode = null;
  STEPS.forEach((step, i) => {
    const r = state.results[step.id];
    const st = statusOf(step, active);
    if (step !== active && st.status === 'active') st.status = 'todo';
    if (needsFirst && step.id !== 'first' && !r) st.text = 'Needs the test passkey from step 1.';
    const li = el('li', `sk-step sk-${st.status === 'skipped' ? 'todo' : st.status}`);
    li.setAttribute('data-step', step.id);
    li.setAttribute('data-status', st.status);
    const head = el('div', 'sk-step-head');
    head.append(el('span', 'sk-num', `${i + 1}.`), el('span', 'sk-title', step.title));
    li.append(head);
    li.append(el('p', 'sk-state', `${LABEL[st.status]}${st.text ? ': ' + st.text : ''}`));
    const done = st.status === 'done' || st.status === 'failed' || (st.status === 'skipped' && r);
    if (step === active) {
      li.setAttribute('aria-current', 'step');
      if (!r) li.append(el('p', 'pr-what', step.what));
      li.append(action(step, r));
      activeNode = li;
    } else if (done && !busy && !(step.create && state.cred) && !(state.removed && !second)) {
      const again = el('div', 'sk-action');
      const label = step.manual === 'link' ? 'Copy the link again' : st.status === 'done' ? 'Run again' : 'Try again';
      again.append(button(label, 'sk-btn sk-btn-quiet pr-again', () => (step.manual === 'link' ? copyLink(step) : rerun(step)), ['data-again', step.id]));
      if (step.manual === 'link') again.append(el('span', 'sk-copied', copiedLink), el('p', 'pr-link', linkText()));
      li.append(again);
    }
    steps.append(li);
  });

  const over = !hasWebAuthn
    ? 'Nothing can run in this browser. You can still copy the report to send its details.'
    : state.removed && !second
      ? 'The test passkey is removed. Copy the report, or start over below.'
      : needsFirst
        ? 'Step 1 did not make a passkey. Try it again: the other steps need it.'
        : 'All steps are answered. Copy the report and send it back.';
  $('[data-note]').textContent = !active && !busy ? over : '';
  $('[data-steps-title]').textContent = second ? 'Steps on this device' : 'Steps';
  if (second) $('[data-intro]').textContent = 'Second device: tests the passkey made on your first device, here. About two minutes. It only uses that test passkey.';
  $('[data-full]').hidden = !second;
  renderRemove();
  if (scroll && activeNode) activeNode.scrollIntoView({ block: 'nearest' });
}

// ---- Removing the test passkey ----

const canSignal = hasWebAuthn && typeof PublicKeyCredential.signalUnknownCredential === 'function';

function renderRemove() {
  const removeButton = $('[data-remove]');
  const startOver = !second && !state.cred;
  removeButton.textContent = second ? 'Forget this link’s answers' : startOver ? 'Clear the answers and start over' : 'Remove the test passkey';
  removeButton.hidden = askingRemove || Boolean(busy) || (startOver && !Object.keys(state.results).length);
  $('[data-confirm]').hidden = !askingRemove;
  $('[data-remove-yes]').textContent = second || startOver ? 'Yes, clear them' : 'Yes, remove it';
  $('[data-remove-no]').textContent = second || startOver ? 'Keep them' : 'Keep it';
  $('[data-confirm-text]').textContent = second
    ? 'This clears the answers on this device. It does not remove the passkey: do that on the device that made it, or delete “' + NAME + '” in Passwords.'
    : startOver
      ? 'This clears every answer on this page. Copy the report first.'
      : canSignal
        ? 'This tells your passkey provider to remove “' + NAME + '”. The answers stay on this page so you can still copy the report.'
        : 'This browser cannot remove a passkey for you. Open Passwords, search for “manifest.page test”, and delete it there. Then confirm here.';
  $('[data-remove-note]').textContent = removeNote || (second ? 'The passkey is removed from the device that made it.' : '');
}

async function removeNow() {
  askingRemove = false;
  if (second || !state.cred) {
    try {
      localStorage.removeItem(STORE);
      localStorage.removeItem(LOG);
    } catch {}
    state = fresh();
    lines = [];
    renderLog();
    removeNote = 'Answers cleared.';
    return render();
  }
  // Only ids this page created on this device are ever signalled.
  const mine = state.created;
  if (canSignal) {
    try {
      for (const c of mine) await PublicKeyCredential.signalUnknownCredential({ rpId, credentialId: c.id });
      state.removed = 'The test passkey was signalled for removal. If “' + NAME + '” still shows in Passwords, delete it there.';
      log('remove: signalUnknownCredential resolved');
    } catch (e) {
      const f = failure(e);
      removeNote = `The browser refused (${f.error}: ${f.message}). Delete “${NAME}” in Passwords.`;
      log(`remove: ${f.error}: ${f.message}`);
      return render();
    }
  } else {
    state.removed = 'You said you deleted the test passkey in Passwords.';
    log('remove: no signalUnknownCredential; the person deleted it by hand');
  }
  state.cred = null;
  state.pending = null;
  save();
  removeNote = '';
  render();
}

// ---- Report ----

let env = { userAgent: navigator.userAgent, origin: location.origin, rpId, device: second ? 'second (from a link)' : 'first' };

async function environment() {
  if (!hasWebAuthn) return (env.webauthn = 'PublicKeyCredential is missing');
  const probe = async (name, fn) => {
    try {
      env[name] = fn ? await fn() : 'not available';
    } catch (e) {
      env[name] = `${failure(e).error}: ${failure(e).message}`;
    }
  };
  await probe('getClientCapabilities', PublicKeyCredential.getClientCapabilities && (() => PublicKeyCredential.getClientCapabilities()));
  await probe('isUserVerifyingPlatformAuthenticatorAvailable', PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable && (() => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()));
  await probe('isConditionalMediationAvailable', PublicKeyCredential.isConditionalMediationAvailable && (() => PublicKeyCredential.isConditionalMediationAvailable()));
  env.signalUnknownCredential = canSignal;
  env.userActivationApi = Boolean(navigator.userActivation);
}

function renderEnv() {
  const list = $('[data-env]');
  list.textContent = '';
  for (const [k, v] of Object.entries(env)) list.append(el('li', '', `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`));
}

function buildReport() {
  const { active } = derive();
  const raw = [];
  STEPS.forEach((step, i) => {
    const r = state.results[step.id];
    const st = statusOf(step, active);
    raw.push(`${i + 1}. ${step.title} [${step.id}]: ${LABEL[st.status]}${st.text ? ' - ' + st.text : ''}`);
    const runs = [...(state.history[step.id] || []).map((x, n) => [`earlier run ${n + 1}`, x]), ...(r ? [['latest run', r]] : [])];
    for (const [name, run] of runs) raw.push(`   ${name}: ${JSON.stringify(run)}`);
  });
  if (state.pending) raw.push(`unfinished: ${JSON.stringify(state.pending)}`);
  return [
    'passkey prompt test',
    `device: ${env.device}; report time: ${new Date().toLocaleString()}`,
    '--- found',
    ...verdicts().map((v) => `- ${v.text}`),
    myFp() ? `- PRF fingerprint on this device: ${myFp()}` : '- PRF fingerprint on this device: none',
    '--- steps (exact outcomes)',
    ...raw,
    '--- environment',
    ...Object.entries(env).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`),
    `test passkey: ${state.cred ? state.cred.name + ', id starts ' + state.cred.id.slice(0, 8) : 'none'}; page load ${loadId}`,
    '--- log (newest first)',
    ...lines,
  ].join('\n');
}

async function copyReport() {
  const report = buildReport();
  const out = $('[data-copied]');
  const fallback = $('[data-fallback]');
  if (await copyText(report)) {
    out.textContent = 'Copied';
    fallback.hidden = true;
    setTimeout(() => (out.textContent = ''), 4000);
  } else {
    out.textContent = 'Could not copy. Select the text below and copy it.';
    fallback.value = report;
    fallback.hidden = false;
    fallback.select();
  }
}

$('[data-copy]').addEventListener('click', copyReport);
$('[data-remove]').addEventListener('click', () => {
  askingRemove = true;
  removeNote = '';
  render();
});
$('[data-remove-no]').addEventListener('click', () => {
  askingRemove = false;
  render();
});
$('[data-remove-yes]').addEventListener('click', removeNow);
window.addEventListener('hashchange', () => location.reload());

(async () => {
  if (state.pending) state.pending.interrupted = true;
  // The passkey is saved the moment it exists. If the page closed before step 1 recorded it, the
  // step resumes after the create, so a second passkey is never made.
  if (!second && state.cred && !state.results.first) {
    if (!state.pending || state.pending.step !== 'first') state.pending = { step: 'first', startAt: Date.now(), calls: [], attempts: [], events: [], interrupted: true };
    if (!state.pending.calls.length) state.pending.calls.push({ label: 'create', ok: true, recovered: true, asked: 'create (the outcome was lost when the page closed)', ms: 0, load: 'lost', chain: null });
    save();
  }
  log(`page loaded (${env.device} device, load ${loadId})`);
  render();
  await environment();
  renderEnv();
})();
