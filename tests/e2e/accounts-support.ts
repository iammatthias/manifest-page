// Shared steps for the journeys of DESIGN 33, several accounts in one browser. Each account's passkey is
// on a virtual passkey device of its own in the browser, and a step says which device answers: one
// virtual authenticator holding two resident credentials answers a read with no allow list with its
// first one, always (measured for this change on Chromium headless shell 1243), so a person's choice in
// the passkey sheet is a device that answers. VIRTUAL AUTHENTICATOR EVIDENCE with the SYNTHETIC PRF and
// large blob (key-support.ts): not a passkey sheet, not Safari, not a real provider.
import { openTab, type Tab } from './cdp';
import { browser as keyBrowser, counted, homeReady, type Browser } from './key-support';
import { syntheticLargeBlob } from './large-blob';
import { countPrompts, prompts, clearPrompts, type Prompt } from './prompts';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

export const GATE = '[data-part="gate"]';
export const { q, check, byText, pointerClick, textOf } = S;

/** A browser with one tab and, by name, each passkey device in it. */
export type Person = Browser & { port: number; devices: Map<string, string> };

export async function person(name: string, port: number, width = 1280): Promise<Person> {
  const b = await keyBrowser(name, port, { width });
  return { ...b, port, devices: new Map([['first', b.authenticatorId]]) };
}

/**
 * Adds a passkey device to `tab` (another account's passkey lives on it); returns its id. Chromium takes
 * one internal authenticator per tab, so each further one is a phone reached over hybrid (`cable`), as a
 * passkey from another device is: not a security key, so no roaming-key rule applies to it (verdicts.ts).
 */
export async function addDevice(tab: Tab): Promise<string> {
  return (await tab.send('WebAuthn.addVirtualAuthenticator', { options: { ...S.authenticatorOptions(), transport: 'cable' } })).authenticatorId as string;
}

/** Only device `id` answers the next prompts in `tab`, as the passkey a person picks in the sheet. */
export async function answeredBy(tab: Tab, devices: Iterable<string>, id: string) {
  for (const each of devices) await tab.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: each, enabled: each === id });
}

/** `p`'s device named `name`, made on first use. */
export async function deviceOf(p: Person, name: string): Promise<string> {
  if (!p.devices.has(name)) p.devices.set(name, await addDevice(p.tab));
  return p.devices.get(name)!;
}

/** The credentials on one device. */
export const credentialsOn = async (tab: Tab, authenticatorId: string) => (await tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as Array<{ credentialId: string; userHandle: string; userName?: string; privateKey: string; largeBlob?: string }>;

/** The provider's sync: device `fromId`'s credentials appear on device `toId` (another tab or browser). */
export async function sync(from: Tab, fromId: string, to: Tab, toId: string) {
  for (const credential of await credentialsOn(from, fromId)) await to.send('WebAuthn.addCredential', { authenticatorId: toId, credential });
}

/** Another tab in `p`'s browser, with the synthetic PRF, the synthetic large blob, the prompt counter, and a copy of each of `p`'s devices. */
export async function secondTab(p: Person): Promise<{ tab: Tab; devices: Map<string, string> }> {
  const tab = await openTab(p.port);
  await tab.send('Runtime.enable');
  await tab.send('Page.enable');
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send('WebAuthn.enable', { enableUI: false });
  const devices = new Map<string, string>();
  for (const [name, id] of p.devices) {
    const copy = name === 'first' ? ((await tab.send('WebAuthn.addVirtualAuthenticator', { options: S.authenticatorOptions() })).authenticatorId as string) : await addDevice(tab);
    await sync(p.tab, id, tab, copy);
    devices.set(name, copy);
  }
  return { tab, devices };
}

/** The prompts `tab` made since the last call, then cleared. */
export async function promptsOf(tab: Tab): Promise<Prompt[]> {
  const list = await prompts(tab);
  await clearPrompts(tab);
  return list;
}

/** A new account on the gate: the publisher's name, the passkey on device `name`, then its first publication's name. One prompt. */
export async function createAccount(p: Person, name: string, publisher: string, publication: string) {
  const id = await deviceOf(p, name);
  await answeredBy(p.tab, p.devices.values(), id);
  await counted(p);
  const landed = await S.enter(p.tab, { create: true, publisher, publication });
  return { landed, prompts: await counted(p), device: id };
}

/** "Sign in" on the gate, the sheet answered by device `id`, through recovery's confirm steps if they come. Returns where Studio lands and the prompts. */
export async function signInOn(tab: Tab, devices: Iterable<string>, id: string): Promise<{ page: string; alert: string; confirms: number }> {
  await answeredBy(tab, devices, id);
  await pointerClick(tab, q(`${GATE} [data-part="use-existing"]`));
  const confirm = q(`${GATE} [data-part="confirm"]`);
  const settled = `${homeReady} || ${q('[data-part="name-publication"]')} || ${q('.ProseMirror')} || ${q(`${GATE} [role="alert"]`)}`;
  let confirms = 0;
  for (const label of ['Confirm', 'Confirm again']) {
    await tab.until(`(${confirm}?.textContent.trim() === ${JSON.stringify(label)} && !${confirm}.disabled) || ${settled}`, `"${label}" or Studio`, 30_000);
    if (!(await tab.evaluate<boolean>(`${confirm}?.textContent.trim() === ${JSON.stringify(label)}`))) break;
    await pointerClick(tab, confirm);
    confirms++;
  }
  await tab.until(settled, 'the sign-in to settle', 30_000);
  return { page: await S.studioPage(tab), alert: await textOf(tab, `${GATE} [role="alert"]`), confirms };
}

/** Back to home from wherever Studio is, ready. */
export async function home(tab: Tab) {
  if ((await S.studioPage(tab)) === 'writing') await S.goHome(tab);
  await tab.until(homeReady, 'home', 20_000);
}

/** Lock from the account menu: the gate, which holds accounts and names none. */
export async function lock(tab: Tab) {
  await home(tab);
  await S.lockStudio(tab);
}

/** What the gate shows, as text, and whether it draws any mark in its main part. */
export const gateFace = (tab: Tab) => tab.evaluate<{ text: string; marks: number; kind: string | null }>(`({ text: document.querySelector('main')?.innerText.replace(/\\s+/g, ' ').trim() ?? '', marks: document.querySelectorAll('main .mp-mark').length, kind: document.querySelector(${JSON.stringify(GATE)})?.dataset.gate ?? null })`);

/** The names of the publications home lists. */
export const publications = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].map((e) => e.textContent.trim())`);

/** Every Studio localStorage key and value whose key names `ids` (project or credential ids). */
export const keysNaming = (tab: Tab, ids: readonly string[]) =>
  tab.evaluate<Record<string, string>>(`Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('manifest.studio.') && ${JSON.stringify(ids)}.some((id) => k.endsWith(id))).sort().map((k) => [k, localStorage.getItem(k)]))`);

/** The session records this browser keeps (DESIGN 33.2), by project id, without their key (they hold none). */
export const sessionRecords = (tab: Tab) =>
  tab.evaluate<Record<string, { id: string; credentialId: string }>>(`new Promise((resolve) => { const open = indexedDB.open('manifest-studio-session'); open.onsuccess = () => { const db = open.result; if (!db.objectStoreNames.contains('session')) { db.close(); return resolve({}); } const all = db.transaction('session').objectStore('session').getAll(); all.onsuccess = () => { db.close(); resolve(Object.fromEntries(all.result.map((s) => [s.projectId, { id: s.id, credentialId: s.credentialId }]))); }; }; open.onerror = () => resolve({}); })`);

/** The project id this tab is logged into (sessionStorage `manifest.studio.login`), or null. */
export const loggedInto = (tab: Tab) => tab.evaluate<string | null>(`JSON.parse(sessionStorage.getItem('manifest.studio.login') || 'null')?.projectId ?? null`);

export const isRead = (l: Prompt[]) => l.length === 1 && l[0]!.kind === 'get' && l[0]!.read && !l[0]!.write;
export const isWrite = (l: Prompt[]) => l.length === 1 && l[0]!.kind === 'get' && l[0]!.write && !l[0]!.read;
export const isCreate = (l: Prompt[]) => l.length === 1 && l[0]!.kind === 'create';
export const words = (l: readonly Prompt[]) => l.map((p) => (p.kind === 'create' ? 'create' : `get${p.read ? '+read' : ''}${p.write ? '+write' : ''}`)).join(', ') || 'none';

/** Publishes a new draft, from home, to the account's one publication; returns the prompts of the publish alone. */
export async function publishNew(p: Person | { tab: Tab }, title: string): Promise<Prompt[]> {
  const tab = p.tab;
  await home(tab);
  await S.newDraft(tab);
  await S.writeDraft(tab, { title, body: `${title}, written for this journey.` });
  await promptsOf(tab);
  await S.publish(tab);
  const list = await promptsOf(tab);
  await S.closePublish(tab);
  return list;
}

/** CDP names a credential in base64; Studio's keys and the synthetic stores name it in base64url. */
export const urlId = (cdpId: string) => cdpId.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * The provider's sync of one device's passkeys to another browser: the credentials, the mark that
 * they were made with a large blob, and with `value` what each holds (the synthetic large blob).
 * Both tabs must be on a Studio page.
 */
export async function carry(from: Tab, fromId: string, to: Tab, toId: string, { value, again = false }: { value: boolean; again?: boolean }) {
  const credentials = await credentialsOn(from, fromId);
  // `again`: the credentials are there already, and only what they hold comes now.
  if (!again) await sync(from, fromId, to, toId);
  const ids = credentials.map((c) => urlId(c.credentialId));
  const entries = await from.evaluate<Record<string, string>>(`Object.fromEntries(Object.keys(localStorage).filter((k) => (k.startsWith('__synthetic_blob_supported:') || (${value} && k.startsWith('__synthetic_blob:'))) && ${JSON.stringify(ids)}.some((id) => k.endsWith(id))).map((k) => [k, localStorage.getItem(k)]))`);
  await to.evaluate(`(() => { const v = ${JSON.stringify(entries)}; for (const k in v) localStorage.setItem(k, v[k]); })()`);
  return ids;
}

/** A bridge call's whole answer, ok or not. */
export const bridgeCall = (tab: Tab, operation: string, params: object) =>
  tab.evaluate<{ ok: boolean; data?: any; error?: { code: string; message: string; diagnosticCode?: string | null } }>(`window.manifest.call({ apiVersion: 1, operation: ${JSON.stringify(operation)}, requestId: crypto.randomUUID(), params: ${JSON.stringify(params)} })`);

/** tests/e2e/out/accounts-rows.json: the rows of DESIGN 33.10 the accounts journeys measure, for prompt-table.ts to print with its own. */
export const ROWS = new URL('./out/accounts-rows.json', import.meta.url).pathname;

/** Records one measured row of 33.10 (its path as the table names it, the prompts, the design's count) and checks the count. */
export async function row(path: string, list: readonly Prompt[], designed: string, note = '') {
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  mkdirSync(dirname(ROWS), { recursive: true });
  const rows = (existsSync(ROWS) ? JSON.parse(readFileSync(ROWS, 'utf8')) : []) as { path: string }[];
  const entry = { path, prompts: list.map((p) => ({ kind: p.kind, read: p.read, write: p.write, prf: p.prf, allowed: p.allowed, sinceTap: p.sinceTap })), designed, note };
  writeFileSync(ROWS, JSON.stringify([...rows.filter((r) => r.path !== path), entry], null, 2));
  console.log(`     row | ${path}: ${words(list)} (${list.length}; 33.10 says ${designed})`);
}

/** "Switch account" from home's menu, answered by device `id`; returns the prompts of the switch. */
export async function switchTo(p: Person, id: string) {
  await home(p.tab);
  await answeredBy(p.tab, p.devices.values(), id);
  await promptsOf(p.tab);
  const before = await loggedInto(p.tab);
  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="switch-account"]`));
  const login = `JSON.parse(sessionStorage.getItem('manifest.studio.login') || 'null')?.projectId`;
  await p.tab.until(`(${login} && ${login} !== ${JSON.stringify(before)} && (${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' || ${q('.ProseMirror')})) || ${q(`${GATE} [role="alert"]`)}`, 'the switch to land', 30_000);
  if ((await S.studioPage(p.tab)) === 'writing') await S.goHome(p.tab);
  return promptsOf(p.tab);
}
