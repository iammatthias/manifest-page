// Throwaway test: does a non-extractable ECDSA P-256 key kept in IndexedDB survive, and for how long?
// Nothing here touches a passkey. Every check signs with the stored key and logs to IndexedDB and localStorage.
'use strict';

const DB = 'session-key-test';
const LS_LOG = 'session-key-log';
const LS_MADE = 'session-key-made';
const LS_STATE = 'session-key-state';
const SS_TAB = 'session-key-tab-seen';
const isSecondTab = new URLSearchParams(location.search).has('tab');

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fail = (e) => `${e && e.name ? e.name : 'Error'}: ${e && e.message ? e.message : e}`;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('keys');
      req.result.createObjectStore('log', { autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
  });
}
async function tx(store, mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const result = fn(t.objectStore(store));
      t.oncomplete = () => resolve(result.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('aborted'));
    });
  } finally {
    db.close();
  }
}
const idbGet = (store, key) => tx(store, 'readonly', (s) => s.get(key));
const idbAll = (store) => tx(store, 'readonly', (s) => s.getAll());
const idbPut = (store, value, key) => tx(store, 'readwrite', (s) => s.put(value, key));
const idbAdd = (store, value) => tx(store, 'readwrite', (s) => s.add(value));
const idbDelete = (store, key) => tx(store, 'readwrite', (s) => s.delete(key));

function lsRead(name, fallback) {
  try {
    const text = localStorage.getItem(name);
    return text === null ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}
function lsWrite(name, value) {
  try {
    localStorage.setItem(name, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

async function fingerprint(publicKey) {
  const raw = await crypto.subtle.exportKey('raw', publicKey);
  return hex(await crypto.subtle.digest('SHA-256', raw)).slice(0, 12);
}

function age(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${d ? d + 'd ' : ''}${d || h ? h + 'h ' : ''}${m}m ${s % 60}s`;
}

async function make() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const madeAt = Date.now();
  await idbPut('keys', { pair, madeAt }, 'main');
  const fp = await fingerprint(pair.publicKey);
  lsWrite(LS_MADE, { madeAt, fp });
  return { ok: true, fp, extractable: pair.privateKey.extractable };
}

async function check() {
  const out = { at: Date.now(), tab: isSecondTab ? 'second tab' : 'first tab' };
  let record;
  try {
    record = await idbGet('keys', 'main');
  } catch (e) {
    out.found = false;
    out.idbError = fail(e);
  }
  const made = lsRead(LS_MADE, null);
  out.found = Boolean(record);
  if (record) {
    out.fp = await fingerprint(record.pair.publicKey);
    out.madeAt = record.madeAt;
    out.age = age(Date.now() - record.madeAt);
    try {
      const message = crypto.getRandomValues(new Uint8Array(32));
      const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, record.pair.privateKey, message);
      out.sign = true;
      out.verify = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, record.pair.publicKey, sig, message);
    } catch (e) {
      out.sign = false;
      out.signError = fail(e);
    }
    try {
      await crypto.subtle.exportKey('jwk', record.pair.privateKey);
      out.exportRefused = false;
    } catch (e) {
      out.exportRefused = true;
      out.exportError = e && e.name;
    }
  }
  out.lsMade = made ? { fp: made.fp, madeAt: made.madeAt } : null;
  // Cross-check the two stores.
  const notes = [];
  if (!record && made) notes.push(`key GONE from IndexedDB but localStorage remembers it (made ${age(Date.now() - made.madeAt)} ago)`);
  if (record && !made) notes.push('key present but localStorage marker GONE (localStorage was cleared, IndexedDB was not)');
  if (record && made && made.fp !== out.fp) notes.push('localStorage marker is for a different key');
  let idbLog = [];
  try {
    idbLog = await idbAll('log');
  } catch {}
  const lsLog = lsRead(LS_LOG, []);
  if (idbLog.length && !lsLog.length) notes.push(`localStorage log empty but IndexedDB log has ${idbLog.length} entries (localStorage cleared)`);
  if (lsLog.length && !idbLog.length) notes.push(`IndexedDB log empty but localStorage log has ${lsLog.length} entries (IndexedDB cleared)`);
  out.notes = notes;
  const entry = { at: out.at, tab: out.tab, found: out.found, fp: out.fp || null, sign: out.sign ?? null, verify: out.verify ?? null, notes: notes.length };
  try {
    await idbAdd('log', entry);
  } catch {}
  lsLog.push(entry);
  lsWrite(LS_LOG, lsLog);
  out.idbLogCount = idbLog.length + 1;
  out.lsLogCount = lsLog.length;
  return out;
}

async function remove() {
  await idbDelete('keys', 'main');
  try {
    localStorage.removeItem(LS_MADE);
  } catch {}
  return { ok: true };
}

async function environment() {
  const env = { userAgent: navigator.userAgent, origin: location.origin };
  env.standalone = Boolean((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone);
  env.privateWindow = 'unknown';
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      env.quotaMB = est.quota ? Math.round(est.quota / 1048576) : null;
      env.usageKB = est.usage ? Math.round(est.usage / 1024) : 0;
      // Chrome incognito reports a small quota; Safari private windows are not detectable.
      if (/Chrome\//.test(navigator.userAgent) && est.quota && est.quota < 200 * 1048576) env.privateWindow = 'likely (small quota)';
      else if (!/Chrome\//.test(navigator.userAgent)) env.privateWindow = 'not detectable in this browser';
      else env.privateWindow = 'probably not';
    } else env.quotaMB = 'no estimate()';
  } catch (e) {
    env.quotaMB = fail(e);
  }
  try {
    env.persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : 'no persisted()';
  } catch (e) {
    env.persisted = fail(e);
  }
  return env;
}


// ---- Guided test: state, steps, verdict ----
const DAY = 86400000;
const T_TOMORROW = 20 * 3600000;
const T_WEEK = 6.5 * DAY;

const $ = (sel) => document.querySelector(sel);
const logEl = $('[data-log]');
const lines = [];
let lastCheck = null;
let lastEnv = null;
let persistResult = 'not asked';
let makeError = null;
let askingRemove = false;
let state = null;
let loadNote = '';

function line(text) {
  lines.unshift(text);
  const li = document.createElement('li');
  li.textContent = text;
  logEl.prepend(li);
}
const stamp = (t) => new Date(t).toLocaleString();
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function dur(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'less than a minute';
  if (m < 60) return plural(m, 'minute');
  const h = Math.floor(ms / 3600000);
  if (h < 24) return plural(h, 'hour');
  return plural(Math.floor(ms / DAY), 'day');
}
function ago(ms) {
  if (ms < 60000) return 'just now';
  if (ms >= DAY && ms < 2 * DAY) return 'yesterday';
  return dur(ms) + ' ago';
}

const freshState = (fp) => ({ fp, n: 0, reloads: 0, reopenedAt: null, step3N: null, quit: null, lastSeenAt: null, secondTab: null });
const saveState = () => lsWrite(LS_STATE, state);

// Applies this page load to the stored progress. Runs once per load, after the check.
function recordLoad(c) {
  const saved = lsRead(LS_STATE, null);
  if (!c.found) {
    state = saved || freshState(null);
    return;
  }
  if (saved && saved.fp === c.fp) state = saved;
  else {
    state = freshState(c.fp);
    if (saved && saved.fp) loadNote = 'Step history did not match this key, so it started again. Steps 5 and 6 still use the key’s real age.';
    else loadNote = 'Step history was missing (this page’s localStorage was cleared). Steps 5 and 6 still use the key’s real age.';
  }
  state.lastSeenAt = c.at;
  state.n += 1;
  const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  const type = nav ? nav.type : 'navigate';
  let seen = false;
  try {
    seen = sessionStorage.getItem(SS_TAB) === '1';
  } catch {}
  if (type === 'reload') state.reloads += 1;
  else if (!seen && state.reopenedAt === null && type !== 'back_forward') {
    state.reopenedAt = c.at;
    state.step3N = state.n;
  }
  line(`${stamp(c.at)} load #${state.n}: navigation ${type}, tab ${seen ? 'already open' : 'new'}`);
  try {
    sessionStorage.setItem(SS_TAB, '1');
  } catch {}
  saveState();
}

function derive() {
  const c = lastCheck || { found: false };
  const s = state || freshState(null);
  const madeRec = lsRead(LS_MADE, null);
  const madeAt = c.found ? c.madeAt : madeRec ? madeRec.madeAt : null;
  const keyAge = madeAt ? Date.now() - madeAt : 0;
  const gone = !c.found && Boolean(madeRec);
  const mk = Boolean(c.found);
  const quitYes = Boolean(s.quit && s.quit.answer === 'yes');
  const askQuit = mk && s.step3N !== null && !quitYes && s.n > (s.quit ? s.quit.n : s.step3N);
  // Evidence already seen stays done after the key disappears; the age steps use the last time the key was seen.
  const seenAge = mk ? keyAge : s.lastSeenAt && madeAt ? s.lastSeenAt - madeAt : 0;
  const done = [mk || gone, s.reloads > 0, s.reopenedAt !== null, quitYes, seenAge > T_TOMORROW, seenAge > T_WEEK];
  let active = done.indexOf(false);
  if (active === -1) active = 6;
  return { c, s, madeAt, keyAge, seenAge, gone, mk, quitYes, askQuit, done, active, madeRec };
}

function verdictOf(d) {
  const { c, s } = d;
  if (c.found && c.sign === false) return { text: `The key is here, but signing with it fails (${c.signError || 'unknown error'}).`, tone: 'bad' };
  if (c.found && c.exportRefused === false) return { text: 'The key is here, but the browser would let a page read it out. That is not a safe key.', tone: 'bad' };
  if (c.found) {
    let t = `Key made ${ago(d.keyAge)}. Still here`;
    if (s.reloads > 0) t += ` after ${plural(s.reloads, 'reload')}`;
    t += '.';
    if (d.keyAge > T_WEEK) t += ' The week check is done.';
    return { text: t, tone: 'ok' };
  }
  if (d.gone) return { text: `The key is gone: the browser cleared it after ${dur(d.keyAge)}.`, tone: 'bad' };
  if (c.idbError) return { text: `This browser would not open its storage (${c.idbError}).`, tone: 'bad' };
  return { text: 'No key yet.', tone: '' };
}

const TITLES = ['Make a key', 'Reload this page', 'Close this tab and open the page again', 'Quit the browser fully and open the page again', 'Come back tomorrow', 'Come back in a week'];

function stepStates(d) {
  const { c, s } = d;
  const out = [];
  const failedAt = d.gone ? d.done.indexOf(false, 1) : -1;
  const lost = `The key was gone when this was checked ${c.at ? stamp(c.at) : ''}.`;
  const notReached = 'Not reached: the key is gone.';
  for (let i = 0; i < 6; i++) {
    let status = 'todo';
    let text = '';
    if (d.done[i]) status = 'done';
    else if (d.gone && failedAt === i) status = 'failed';
    else if (i === d.active) status = 'active';
    if (i === 0) {
      if (makeError) {
        status = 'failed';
        text = `The browser refused: ${makeError}`;
      } else if (d.mk || d.gone) {
        status = 'done';
        text = `Key ${c.fp || (d.madeRec && d.madeRec.fp)} made ${stamp(d.madeAt)}.`;
      } else text = 'Makes a key the page cannot read back out, and stores it in the browser.';
    } else if (i === 1) {
      if (status === 'done') text = `Reloaded ${plural(s.reloads, 'time')}. The key was still here.`;
      else if (status === 'failed') text = lost;
      else if (d.gone) text = notReached;
      else if (status === 'active') text = 'Reload this page. The page notices by itself on the next load.';
    } else if (i === 2) {
      if (status === 'done') text = `Opened again in a new tab ${stamp(s.reopenedAt)}. The key was still here.`;
      else if (status === 'failed') text = lost;
      else if (d.gone) text = notReached;
      else if (status === 'active') text = 'Close this tab. Then open this page again from the address or your history. The page notices by itself.';
    } else if (i === 3) {
      if (status === 'done') text = `You said you quit the browser fully (${stamp(s.quit.at)}). The key was still here.`;
      else if (status === 'failed') text = lost;
      else if (d.gone) text = notReached;
      else if (status === 'active') {
        if (d.askQuit) text = 'Answer below.';
        else if (s.quit && s.quit.answer === 'no') text = 'You said No last time, so that did not count. Quit the browser fully, then open this page again.';
        else text = 'Quit the browser fully (swipe it away in the app switcher). Then open this page again.';
      }
    } else {
      const need = i === 4 ? T_TOMORROW : T_WEEK;
      const label = i === 4 ? 'tomorrow' : 'in a week';
      if (status === 'done') text = d.mk ? `Key is ${dur(d.seenAge)} old and still here.` : `Key was ${dur(d.seenAge)} old when last seen.`;
      else if (status === 'failed') text = `The key was ${dur(d.keyAge)} old when it was found gone.`;
      else if (d.gone) text = notReached;
      else if (d.mk) text = `Key is ${dur(d.keyAge)} old. Open this page again ${label}, after ${new Date(d.madeAt + need).toLocaleString()}.`;
      else text = 'Needs a key first.';
    }
    out.push({ title: TITLES[i], status, text });
  }
  return out;
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
function button(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
const STATE_LABEL = { todo: 'To do', active: 'Do this now', done: 'Done', failed: 'Failed' };

function render() {
  const d = derive();
  const v = verdictOf(d);
  const vEl = $('[data-verdict]');
  vEl.textContent = v.text;
  vEl.className = 'sk-verdict' + (v.tone ? ' sk-' + v.tone : '');
  const list = $('[data-steps]');
  list.textContent = '';
  const steps = stepStates(d);
  steps.forEach((st, i) => {
    const li = el('li', `sk-step sk-${st.status}`);
    if (st.status === 'active') li.setAttribute('aria-current', 'step');
    const head = el('div', 'sk-step-head');
    head.append(el('span', 'sk-num', `${i + 1}.`), el('span', 'sk-title', st.title));
    li.append(head);
    li.append(el('p', 'sk-state', `${STATE_LABEL[st.status]}${st.text ? ': ' + st.text : ''}`));
    if (st.status === 'active') {
      const act = el('div', 'sk-action');
      if (i === 0) act.append(button('Make a key', 'sk-btn', () => run(doMake)));
      else if (i === 1) act.append(button('Reload now', 'sk-btn', () => location.reload()));
      else if (i === 3 && d.askQuit) {
        act.append(el('p', '', 'Did you quit the browser fully before opening this?'));
        act.append(button('Yes', 'sk-btn', () => answerQuit('yes')), button('No', 'sk-btn sk-btn-quiet', () => answerQuit('no')));
      } else if (i >= 4) act.append(button('Check again now', 'sk-btn sk-btn-quiet', () => run(() => runCheck('check'))));
      if (act.childNodes.length) li.append(act);
    }
    list.append(li);
  });
  $('[data-note]').textContent = loadNote;
  renderEnv();
  $('[data-remove]').hidden = askingRemove;
  $('[data-confirm]').hidden = !askingRemove;
  return { d, v, steps };
}

function renderEnv() {
  const ul = $('[data-env]');
  ul.textContent = '';
  const c = lastCheck;
  const rows = [];
  if (c) {
    rows.push(`Key: ${c.found ? 'found' : 'not found'}${c.fp ? ', fingerprint ' + c.fp : ''} (${c.tab})`);
    if (c.found) rows.push(`Sign ${c.sign ? 'works' : 'FAILS'}, verify ${c.verify ? 'works' : 'FAILS'}, export ${c.exportRefused ? 'refused' : 'NOT REFUSED'}`);
    for (const n of c.notes || []) rows.push('Stores: ' + n);
    rows.push(`Check log: ${c.idbLogCount} in IndexedDB, ${c.lsLogCount} in localStorage`);
  }
  if (lastEnv) {
    const e = lastEnv;
    rows.push(`Home-screen app: ${e.standalone ? 'yes' : 'no'}, private window: ${e.privateWindow}`);
    rows.push(`Storage persisted: ${e.persisted}, ask result: ${persistResult}`);
    rows.push(`Storage: ${e.usageKB} KB used of ${e.quotaMB} MB`);
    rows.push(e.userAgent);
  }
  for (const r of rows) ul.append(el('li', '', r));
}

async function runCheck(reason) {
  try {
    lastCheck = await check();
  } catch (e) {
    lastCheck = { at: Date.now(), found: false, tab: isSecondTab ? 'second tab' : 'first tab', notes: ['check failed: ' + fail(e)], idbLogCount: 0, lsLogCount: 0 };
  }
  lastEnv = await environment();
  const c = lastCheck;
  if (c.found && state && state.fp === c.fp) {
    state.lastSeenAt = c.at;
    saveState();
  }
  line(`${stamp(Date.now())} ${reason} (${c.tab}): ${c.found ? 'found ' + c.fp + ' age ' + c.age : 'not found'}${c.found ? `, sign ${c.sign}, verify ${c.verify}, export refused ${c.exportRefused}` : ''}${c.notes.length ? ' | ' + c.notes.join('; ') : ''}`);
}

async function run(fn) {
  await fn();
  render();
}

async function doMake() {
  makeError = null;
  try {
    const r = await make();
    line(`${stamp(Date.now())} make: ${JSON.stringify(r)}`);
    state = freshState(r.fp);
    state.n = 1;
    saveState();
    try {
      sessionStorage.setItem(SS_TAB, '1');
    } catch {}
  } catch (e) {
    makeError = fail(e);
    line(`${stamp(Date.now())} make: ${makeError}`);
  }
  await runCheck('check after make');
}

function answerQuit(answer) {
  state.quit = { answer, at: Date.now(), n: state.n };
  saveState();
  line(`${stamp(Date.now())} quit question answered: ${answer}`);
  render();
}

async function doRemove() {
  try {
    line(`${stamp(Date.now())} remove: ${JSON.stringify(await remove())}`);
  } catch (e) {
    line(`${stamp(Date.now())} remove: ${fail(e)}`);
  }
  try {
    localStorage.removeItem(LS_STATE);
  } catch {}
  state = freshState(null);
  makeError = null;
  askingRemove = false;
  await runCheck('check after remove');
}

function buildReport() {
  const { d, v, steps } = render();
  const c = d.c;
  const e = lastEnv || {};
  const history = lsRead(LS_LOG, []).map((x) => `${stamp(x.at)} ${x.tab} found=${x.found} fp=${x.fp} sign=${x.sign} verify=${x.verify} notes=${x.notes}`);
  const s = d.s;
  return [
    'session key test',
    `verdict: ${v.text}`,
    '--- steps',
    ...steps.map((st, i) => `${i + 1}. ${st.title}: ${st.status}${st.text ? ' - ' + st.text : ''}`),
    `reloads counted: ${s.reloads}; reopened in new tab: ${s.reopenedAt ? stamp(s.reopenedAt) : 'no'}; quit answer: ${s.quit ? s.quit.answer + ' at ' + stamp(s.quit.at) : 'none'}; last seen present: ${s.lastSeenAt ? stamp(s.lastSeenAt) : '-'}`,
    `second tab check: ${s.secondTab ? (s.secondTab.found ? 'key found' : 'key NOT found') + ' at ' + stamp(s.secondTab.at) : 'not run'}; persist() asked: ${persistResult}`,
    '--- environment',
    `page: ${location.href}`,
    `report time: ${stamp(Date.now())}`,
    `user agent: ${e.userAgent}`,
    `home-screen app: ${e.standalone}`,
    `private window: ${e.privateWindow}`,
    `storage persisted: ${e.persisted}`,
    `storage: ${e.usageKB} KB of ${e.quotaMB} MB`,
    `key found: ${c.found}; fingerprint: ${c.fp || '-'}; made: ${c.madeAt ? stamp(c.madeAt) : '-'}; age: ${c.age || '-'}`,
    `sign: ${c.sign}; verify: ${c.verify}; export refused: ${c.exportRefused}`,
    `store notes: ${(c.notes || []).join('; ') || 'none'}`,
    `log counts: IndexedDB ${c.idbLogCount}, localStorage ${c.lsLogCount}`,
    '--- localStorage log (oldest first)',
    ...history,
    '--- page log (newest first)',
    ...lines,
  ].join('\n');
}

async function copyReport() {
  const report = buildReport();
  const out = $('[data-copied]');
  const fb = $('[data-fallback]');
  try {
    await navigator.clipboard.writeText(report);
    out.textContent = 'Copied';
    fb.hidden = true;
    line(`${stamp(Date.now())} copy: ok`);
    setTimeout(() => (out.textContent = ''), 4000);
  } catch (err) {
    out.textContent = 'Could not copy. Select the text below and copy it.';
    fb.value = report;
    fb.hidden = false;
    fb.select();
    line(`${stamp(Date.now())} copy: ${fail(err)}`);
  }
}

async function extraPersist() {
  try {
    persistResult = navigator.storage && navigator.storage.persist ? String(await navigator.storage.persist()) : 'no persist()';
  } catch (e) {
    persistResult = fail(e);
  }
  line(`${stamp(Date.now())} persist(): ${persistResult}`);
  lastEnv = await environment();
  $('[data-extra-persist]').textContent = persistResult === 'true' ? 'The browser agreed to keep this site’s storage.' : `The browser answered: ${persistResult}. (false means it declined; that is normal on Safari.)`;
  render();
}

function extraTab() {
  const w = window.open('/session-key?tab=2', '_blank');
  line(`${stamp(Date.now())} new tab: ${w ? 'opened' : 'blocked'}`);
  $('[data-extra-tab]').textContent = w ? 'Opened. That tab says whether it found the key. Come back here and reload to see its answer.' : 'The browser blocked the new tab. Allow pop-ups for this page and try again.';
}

$('[data-copy]').addEventListener('click', copyReport);
$('[data-extra="tab"]').addEventListener('click', extraTab);
$('[data-extra="persist"]').addEventListener('click', extraPersist);
$('[data-remove]').addEventListener('click', () => {
  askingRemove = true;
  render();
});
$('[data-remove-no]').addEventListener('click', () => {
  askingRemove = false;
  render();
});
$('[data-remove-yes]').addEventListener('click', () => run(doRemove));

(async () => {
  await runCheck('load');
  if (isSecondTab) {
    // A second tab reports what it saw through localStorage and leaves step progress alone.
    state = lsRead(LS_STATE, null) || freshState(null);
    state.secondTab = { at: lastCheck.at, found: lastCheck.found };
    saveState();
    $('[data-extra-tab]').textContent = lastCheck.found ? 'This second tab found the key.' : 'This second tab did NOT find the key.';
  } else {
    recordLoad(lastCheck);
    if (state && state.secondTab) $('[data-extra-tab]').textContent = `Last second-tab check ${stamp(state.secondTab.at)}: key ${state.secondTab.found ? 'found' : 'NOT found'}.`;
  }
  render();
})();
