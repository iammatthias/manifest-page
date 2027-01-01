// Backup, restore and passkey changes through Studio's screens, in headless Chromium against a built
// Worker, as a person clicks through them.
//
//   Browser A: create a publisher at the gate, publish, keep a draft with no publication, back up
//     from home's account menu. A damaged file is refused from home. Remove from this browser (backing up first
//     from the dialog), restore from the gate, unlock, publish.
//   Browser B: holds the same passkey (as a synced passkey would). Restore from the gate, unlock,
//     publish the next edition. Add a second passkey on a security key, cancelling at each of the
//     first three of its four prompts first; the fourth writes the whole value to the new
//     passkey. Lock, and unlock with the second. Remove the first (cancelling once), take it off the
//     device, publish again, back up.
//   Browser C: holds only the second passkey and its value. "Sign in" lists
//     the publication and every entry at once, and C publishes.
//   Browser D: a backup made while both passkeys were active, on a device that holds only the second.
//     It unlocks with the one it holds and publishes (the gate never locks it out).
//   Browser E: another publisher. Home refuses the first publisher's backup.
//
// One identity passkey signs every head (DESIGN 27): after the first passkey is removed, the second
// signs, and links made before the removal still verify under the key history they carry. Values
// are the SYNTHETIC large blob of large-blob.ts (the virtual device holds about 1 KB): synthetic evidence.
//
// Every link is verified on the reader host and with `manifest verify`, and each edition must
// follow the one before it. Fails on any console error, uncaught exception or CSP violation.
//
// CDP virtual authenticators stand in for the passkeys. A script added to each page holds every
// passkey prompt until the journey has let only the right device answer, as a person picks up the
// device that holds the passkey. This is test-only evidence and does not qualify a real passkey
// provider or device.
//
//   BASE_PORT=8805 CDP_PORT_OFFSET=805 CHROME_PATH=... bun tests/e2e/custody.ts
import { inspectLink } from '../../packages/protocol/src/v2/index';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { syntheticPrf } from './synthetic-prf';
import { CHECK, PORT, READER, STUDIO, byText, check, closePublish, enter, gateShown, goHome, homeDrafts, homeEditions, lockStudio, newDraft, openGate, pointerClick, publish, q, textOf, writeDraft } from './studio';

const PROFILE = { origin: STUDIO, rpId: new URL(STUDIO).hostname };
const ROOT = join(import.meta.dir, '../..');
const GATE = '[data-part="gate"]';
const PASSKEYS = 'dialog[data-part="passkeys"]';
const RESTORE = 'dialog[aria-labelledby="mp-restore-title"]';
const REMOVE = 'dialog[aria-labelledby="mp-remove-title"]';
const FILES = mkdtempSync(join(tmpdir(), 'manifest-custody-'));
/** With SHOTS set, each screen this journey reaches is saved there. */
const SHOTS = process.env['SHOTS'];
const shot = async (tab: Tab, name: string) => {
  if (!SHOTS) return;
  await Bun.sleep(250);
  const { data } = await tab.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
  await Bun.write(join(SHOTS, `${name}.jpg`), Buffer.from(data, 'base64'));
};

/**
 * Holds each passkey prompt until the journey releases it. `__cancelNext` turns the next prompt into
 * a cancel, and `__cancelAt = n` the nth since `__count` was last set to 0.
 */
const HOLD = `(() => {
  if (!navigator.credentials) return;
  const create = navigator.credentials.create.bind(navigator.credentials), get = navigator.credentials.get.bind(navigator.credentials);
  const b64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer instanceof ArrayBuffer ? buffer : buffer.buffer))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  window.__ceremony = null; window.__cancelNext = false; window.__ceremonies = []; window.__count = 0; window.__cancelAt = 0;
  window.__allowed = [];
  const hold = (kind, options, run) => new Promise((go) => { const ids = (options.publicKey.allowCredentials ?? []).map((c) => b64(c.id)); window.__allowed.push(ids); window.__ceremony = { kind, ids, go }; }).then(() => {
    window.__ceremony = null;
    window.__ceremonies.push(kind);
    const n = ++window.__count;
    if (window.__cancelNext || n === window.__cancelAt) { window.__cancelNext = false; return Promise.reject(new DOMException('cancelled', 'NotAllowedError')); }
    return run(options);
  });
  navigator.credentials.create = (options) => hold('create', options, create);
  navigator.credentials.get = (options) => hold('assert', options, get);
})();`;

const AUTHENTICATOR = { protocol: 'ctap2', ctap2Version: 'ctap2_1', hasLargeBlob: true, hasPrf: true, hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: false };
type Device = { tab: Tab; id: string; name: string };
const normal = (id: string) => id.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
type Passkey = { credentialId: string; userHandle: string };
const credentialsOf = async (d: Device) => (await d.tab.send('WebAuthn.getCredentials', { authenticatorId: d.id })).credentials as Passkey[];
/** The identity passkey among a device's passkeys: its user handle is 32 bytes; a publication's is 17. */
const identityOf = (list: Passkey[]) => list.find((c) => Buffer.from(c.userHandle, 'base64').length === 32);

/**
 * A browser with its passkey devices. Before each held prompt it lets one device respond: `createOn`
 * for a new passkey, else the first device (in `prefer` order) that holds an allowed credential.
 */
async function browser(port: number) {
  const tab = await launch(port);
  const phone = port !== 9604;
  await tab.send('Emulation.setDeviceMetricsOverride', { width: phone ? 390 : 1280, height: phone ? 844 : 900, deviceScaleFactor: 1, mobile: phone });
  // Credentials move between these browsers and carry no PRF secret, so every browser uses the SYNTHETIC PRF (synthetic-prf.ts, test-only).
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD });
  await tab.send('WebAuthn.enable');
  const devices: Device[] = [];
  const state = { createOn: null as Device | null, prefer: [] as Device[], running: true, paused: false };
  const answer = async () => {
    while (state.running) {
      const held = await tab.evaluate<{ kind: 'create' | 'assert'; ids: string[] } | null>('window.__ceremony && { kind: window.__ceremony.kind, ids: window.__ceremony.ids }').catch(() => null);
      if (held && !state.paused) {
        let answering: Device | null = held.kind === 'create' ? (state.createOn ?? devices[0]!) : null;
        if (held.kind === 'assert') {
          for (const d of [...state.prefer, ...devices]) {
            const ids = (await credentialsOf(d)).map((c) => normal(c.credentialId));
            if (!answering && (held.ids.length === 0 ? ids.length > 0 : held.ids.some((id) => ids.includes(id)))) answering = d;
          }
        }
        for (const d of devices) await tab.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: d.id, enabled: d === answering });
        await tab.evaluate('window.__ceremony?.go()');
      }
      await Bun.sleep(25);
    }
  };
  const loop = answer();
  return {
    tab,
    state,
    async device(name: string, transport: 'internal' | 'usb', credentials: object[] = []): Promise<Device> {
      const { authenticatorId } = await tab.send('WebAuthn.addVirtualAuthenticator', { options: { ...AUTHENTICATOR, transport } });
      const d = { tab, id: authenticatorId, name };
      for (const credential of credentials) await tab.send('WebAuthn.addCredential', { authenticatorId, credential });
      devices.push(d);
      return d;
    },
    async close() {
      state.running = false;
      await loop;
      tab.close();
    },
  };
}

/** Opens the link on the reader host and returns the verification line. */
async function readerSays(tab: Tab, link: string) {
  check(new URL(link).origin === READER, `the link opens on the reader host: ${link.slice(0, 48)}...`);
  await tab.send('Page.navigate', { url: link });
  await tab.until(`/(Signature valid|Nothing is shown|That edition)/.test(document.querySelector('.mr-status')?.textContent.trim() ?? '')`, 'the reader', 15_000).catch(() => {});
  return tab.evaluate<string>(`document.querySelector('.mr-status')?.textContent.trim() ?? ''`);
}

/** The edition the link selects, its predecessor, and who signed, as a fresh reader verifies it. */
async function inspected(link: string) {
  // The reader page has already checked the content; this reads the signatures and the records.
  const inspection = await inspectLink({ form: 'url', url: link }, { profile: PROFILE, readerOrigin: READER, now: Date.now() });
  if (inspection.status !== 'verified-unchecked-content') throw new Error(`FAIL ${link} does not verify: ${inspection.status}`);
  const { verified } = inspection;
  return {
    previous: verified.entry?.edition.previous ?? null,
    editionId: verified.entry?.hash ?? null,
    // The head is signed by one of the publisher's passkeys, active in the link's last epoch.
    signedBy: verified.link.authorization.keyId,
    chain: verified.link.authorityChain.length,
    publisherId: verified.head.publisherId,
    publicationId: verified.head.publicationId,
  };
}

async function manifestVerify(link: string) {
  const cli = Bun.spawn(['bun', join(ROOT, 'packages/cli/src/main.ts'), 'verify', link, '--profile', `local:${PORT}`], { stdout: 'pipe', stderr: 'pipe' });
  const [code, out] = await Promise.all([cli.exited, new Response(cli.stdout).text()]);
  check(code === 0, `manifest verify accepts it: ${out.trim().split('\n')[0]}`);
}

/** Verifies on the reader and with the CLI, then returns to Studio's home (unlocked for this session). */
async function verifiedEverywhere(tab: Tab, link: string, label: string) {
  const line = await readerSays(tab, link);
  check(line.startsWith('Signature valid'), `${label}: the reader verifies it (${line})`);
  await manifestVerify(link);
  const result = await inspected(link);
  check((await openGate(tab, '/')) === 'home', 'back in Studio, home opens with no prompt in this session');
  return result;
}

/**
 * Writes a new draft and publishes it to the existing publication; returns the link, back on home.
 * `asked`: no signature in this browser covers the publication, so Publish asks which one first
 * (DESIGN 29.3 item 10), and the writer picks it by name.
 */
async function publishNew(tab: Tab, title: string, asked?: string) {
  await newDraft(tab);
  await writeDraft(tab, { title, body: `${title} by the river.` });
  const link = await publish(tab, asked === undefined ? {} : { asked, seen: (stage) => shot(tab, `custody-${title.toLowerCase()}-publish-${stage}-390`) });
  check(link.startsWith(`${READER}/read#`), `"${title}" is published`);
  await closePublish(tab);
  return link;
}

/** "Back up" in home's account menu: returns the file the browser saved. */
async function backUp(tab: Tab, from = '#mp-account-menu [data-part="back-up"]', status = '[data-part="home-note"]') {
  const directory = mkdtempSync(join(FILES, 'download-'));
  await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  await pointerClick(tab, q(from));
  await tab.until(`/^Saved .+\\.manifest-project\\.$/.test(${q(status)}?.textContent.trim() ?? '')`, 'the saved line', 20_000);
  const line = await textOf(tab, status);
  const filename = line.slice('Saved '.length, -1);
  const path = join(directory, filename);
  // The browser names the file before it has written it.
  for (let attempt = 0; attempt < 100 && !(existsSync(path) && statSync(path).size > 0); attempt++) await Bun.sleep(50);
  const bytes = readFileSync(path);
  check(bytes[0] === 0x1f && bytes[1] === 0x8b, `"Back up" says "${line}" and the browser wrote it, ${bytes.length} bytes`);
  return path;
}

/** Puts `path` into the restore file chooser, as choosing it in the system dialog does. */
async function chooseFile(tab: Tab, path: string) {
  const { root } = await tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
  await tab.send('DOM.setFileInputFiles', { nodeId, files: [path] });
}

/** Chooses `path` on the gate that holds nothing: Restore a backup, the counts, Restore; then the file waits for a login (DESIGN 33.4). */
async function restoreAtGate(tab: Tab, path: string) {
  await pointerClick(tab, q(`${GATE} [data-part="gate-restore"]`));
  await chooseFile(tab, path);
  await tab.until(`${q(RESTORE)}?.open`, 'the restore dialog');
  const contents = await tab.evaluate<string>(`[...document.querySelectorAll('${RESTORE} [data-part="restore-contents"] li')].map((li) => li.textContent.trim()).join(', ')`);
  await pointerClick(tab, q(`${RESTORE} [data-part="restore"]`));
  await tab.until(`${q('[data-part="backup-waiting"]')}`, 'the chosen backup to wait', 20_000);
  await shot(tab, 'custody-gate-restored');
  const line = await textOf(tab, '[data-part="backup-waiting"]');
  check(line === 'Sign in to restore this backup.Cancel' || line === 'Sign in to restore this backup. Cancel', `the file waits for the login that decides it ("${line}"), and nothing is restored yet: the file held ${contents}`);
  check((await tab.evaluate<string>(`${q(GATE)}.dataset.gate`)) === 'new', 'the gate still holds no account');
  return contents;
}

/** Unlock with a passkey; `on` is the device that answers. */
async function unlockWith(b: Awaited<ReturnType<typeof browser>>, on: Device) {
  b.state.prefer = [on];
  check((await enter(b.tab, { signIn: true })) === 'home', `signing in with the passkey on ${on.name} opens home`);
  b.state.prefer = [];
}

/** Records the passkey dialog's step lines as they appear. */
const recordSteps = (tab: Tab) =>
  tab.evaluate(`(() => {
    window.__steps = [];
    const dialog = ${q(PASSKEYS)};
    new MutationObserver(() => { const t = dialog.querySelector('[data-part="passkey-step"]')?.textContent.replace(/\\s+/g, ' ').trim(); if (t && window.__steps.at(-1) !== t) window.__steps.push(t); }).observe(dialog, { childList: true, subtree: true, characterData: true });
  })()`);

const settledDialog = (tab: Tab) =>
  tab.until(`(${q(`${PASSKEYS} [role="alert"]`)} || ${q(`${PASSKEYS} [data-tone="success"]`)}) && !${q(`${PASSKEYS} [data-part="add-passkey"]`)}.disabled`, 'the passkey change to settle', 20_000);
const dialogProblem = (tab: Tab) => textOf(tab, `${PASSKEYS} [role="alert"]`);
const passkeyRows = (tab: Tab) => tab.evaluate<{ keyId: string; text: string }[]>(`[...document.querySelectorAll('${PASSKEYS} [data-part="passkey"]')].map((row) => ({ keyId: row.dataset.keyId, text: row.textContent.replace(/\\s+/g, ' ').trim() }))`);

const open: { close(): Promise<void>; tab: Tab }[] = [];
try {
  // ---- Browser A ----
  const a = await browser(9601);
  open.push(a);
  const deviceA = await a.device('device A', 'internal');
  check((await openGate(a.tab, '/')) === 'gate' && (await gateShown(a.tab)) === 'new', 'a fresh browser shows the first-visit gate, with Restore a backup');
  check((await enter(a.tab, { publication: 'Field Notes' })) === 'writing', 'Create a passkey asks for a publication name, then opens a first draft');
  await writeDraft(a.tab, { title: 'River', body: 'River by the river.' });
  const first = await publish(a.tab);
  await closePublish(a.tab);
  await newDraft(a.tab);
  await writeDraft(a.tab, { title: 'Loose', body: 'No publication yet.' });
  await openGate(a.tab, '/');
  const homeA = { drafts: await homeDrafts(a.tab), editions: await homeEditions(a.tab) };
  check(homeA.drafts.includes('Loose') && homeA.editions.length === 1, `home lists the loose draft and the edition: ${homeA.drafts.join(', ')} | ${homeA.editions.join(', ')}`);
  check(!(await a.tab.evaluate<boolean>(`!!${q('[data-part="add-second"]')} || !!${q('[data-part="account-dot"]')}`)), 'with one passkey, home shows no warning and no dot');
  await pointerClick(a.tab, q('#mp-account-menu [data-part="passkeys"]'));
  await a.tab.until(`${q(`${PASSKEYS} [data-part="passkey-suggestion"]`)}`, 'the hint under one passkey', 10_000);
  check((await textOf(a.tab, `${PASSKEYS} [data-part="passkey-suggestion"]`)) === 'Add a second passkey as a spare.', 'the Passkeys dialog says so, quietly, under a list of one');
  await pointerClick(a.tab, q(`${PASSKEYS} .mp-dialog-close`));
  const fileA = await backUp(a.tab, '#mp-account-menu [data-part="back-up"]');
  // The passkey, as a synced passkey provider would carry it to another device.
  const passkeys = await credentialsOf(deviceA);
  const firstCheck = await verifiedEverywhere(a.tab, first, 'edition 1 from browser A');

  // A damaged file is refused from home, in one line, and nothing changes.
  const damaged = join(FILES, 'damaged.manifest-project');
  writeFileSync(damaged, readFileSync(fileA).subarray(0, 300));
  await pointerClick(a.tab, q('#mp-account-menu [data-part="restore"]'));
  await chooseFile(a.tab, damaged);
  await a.tab.until(`${q('[data-part="home-problem"]')}`, 'the refusal');
  check(
    (await textOf(a.tab, '[data-part="home-problem"]')) === 'This file is not a Studio backup, or it is damaged. Nothing was changed.' && !(await a.tab.evaluate<boolean>(`${q(RESTORE)}.open`)),
    'a damaged file is refused with one line and no dialog',
  );
  // Restoring the same backup from home adds what is missing and keeps what is here.
  await chooseFile(a.tab, fileA);
  await a.tab.until(`${q(RESTORE)}?.open`, 'the restore dialog');
  check((await textOf(a.tab, `${RESTORE} .mp-dialog-body`)).includes('Adds what is missing here and keeps the rest.'), 'restoring this publisher\'s own backup on home merges into it');
  await pointerClick(a.tab, q(`${RESTORE} [data-part="restore"]`));
  await a.tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Restored.'`, 'the restore');
  check((await homeEditions(a.tab)).join('|') === homeA.editions.join('|'), 'home after a merge shows the same editions');

  // Remove Studio from this browser, backing up first from the dialog; then restore from the gate and unlock.
  await pointerClick(a.tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await a.tab.until(`${q(REMOVE)}?.open`, 'the removal dialog');
  await backUp(a.tab, `${REMOVE} [data-part="back-up-first"]`, `${REMOVE} [role="status"]`);
  await shot(a.tab, 'custody-remove-backed-up-390');
  await pointerClick(a.tab, q(`${REMOVE} [data-part="remove"]`));
  await a.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  await restoreAtGate(a.tab, fileA);
  await unlockWith(a, deviceA);
  check((await homeEditions(a.tab)).join('|') === homeA.editions.join('|') && (await homeDrafts(a.tab)).includes('Loose'), 'after removing everything, the backup restored from the gate brings back the drafts and editions');
  const afterRestore = await publishNew(a.tab, 'Weir');
  const weir = await verifiedEverywhere(a.tab, afterRestore, 'an edition after restoring in browser A');
  check(weir.previous === firstCheck.editionId && weir.publisherId === firstCheck.publisherId, 'it follows edition 1 under the same publisher');

  // ---- Browser B: the same passkey, restored from the file ----
  const b = await browser(9602);
  open.push(b);
  const deviceB = await b.device('device B', 'internal', passkeys);
  check((await openGate(b.tab, '/')) === 'gate', 'browser B opens on the first-visit gate');
  // The synced passkeys hold a value wherever they go: the synthetic large blob learns that the
  // passkey B was given was made with one (on A), so B's publishes write the value.
  await putSyntheticValues(b.tab, Object.fromEntries(passkeys.map((c) => [`__synthetic_blob_supported:${normal(c.credentialId)}`, '1'])));
  check((await restoreAtGate(b.tab, fileA)) === '2 drafts, 1 publication', 'the dialog lists what the file holds as counts');
  await unlockWith(b, deviceB);
  check((await homeEditions(b.tab)).join('|') === homeA.editions.join('|') && (await homeDrafts(b.tab)).includes('Loose'), 'browser B has the same drafts and editions as A');
  const second = await publishNew(b.tab, 'Heron');
  const secondCheck = await verifiedEverywhere(b.tab, second, 'edition 2 from browser B');
  check(secondCheck.previous === firstCheck.editionId && secondCheck.publisherId === firstCheck.publisherId, 'edition 2 follows edition 1 under the same publisher');

  // Add a second identity passkey on a security key. Each of its four prompts waits for its own
  // button; each of the first three is cancelled once first, which leaves the same button with one line.
  const securityKey = await b.device('the security key', 'usb');
  b.state.createOn = securityKey;
  const PROMPT = `${PASSKEYS} [data-part="passkey-prompt"]`;
  const promptWords = (tab: Tab) => textOf(tab, PROMPT);
  const waitFor = (label: string) =>
    b.tab.until(`${q(PROMPT)}?.textContent.trim() === ${JSON.stringify(label)}`, `the "${label}" button`, 20_000).catch(async (error: Error) => {
      throw new Error(`${error.message}: the dialog says ${await textOf(b.tab, PASSKEYS)}`);
    });
  const cancelled = (tab: Tab) => tab.until(`${q(`${PASSKEYS} [role="alert"]`)}?.textContent.trim() === 'Cancelled.' && ${q(PROMPT)}`, 'the cancelled prompt to say so', 20_000);
  /** Taps the prompt button; with `cancel` the device answers by cancelling. */
  const tapPrompt = async (cancel: boolean) => {
    await b.tab.evaluate(`window.__cancelNext = ${cancel}`);
    await pointerClick(b.tab, q(PROMPT));
  };
  await pointerClick(b.tab, q('#mp-account-menu [data-part="passkeys"]'));
  const addButton = q(`${PASSKEYS} [data-part="add-passkey"]`);
  await b.tab.until(`${addButton} && !${addButton}.disabled`, 'Add a passkey, once the list is read');
  await pointerClick(b.tab, addButton);
  // B came in by its backup: this browser knows no name for the publisher, so the add asks it first (DESIGN 33.5).
  const nameField = q(`${PASSKEYS} [data-part="publisher-naming"] [data-part="publisher-name"]`);
  await b.tab.until(nameField, 'the publisher name an add asks for here');
  await b.tab.evaluate(`${nameField}.focus()`);
  await b.tab.type('Field Notes Press');
  await pointerClick(b.tab, q(`${PASSKEYS} [data-part="publisher-continue"]`));
  await waitFor('Create passkey');
  await recordSteps(b.tab);
  await shot(b.tab, 'custody-passkey-step-1-390');
  check((await promptWords(b.tab)) === 'Create passkey' && !(await b.tab.evaluate<boolean>(`!!${q(`${PASSKEYS} [data-part="passkey-step"]`)}`)), 'the dialog starts adding with one button that names the step, and no count');
  const [foundingRow] = await passkeyRows(b.tab);
  await tapPrompt(true);
  await cancelled(b.tab);
  check((await promptWords(b.tab)) === 'Create passkey' && (await credentialsOf(securityKey)).length === 0, 'a cancel at the first prompt makes nothing and keeps the same button');
  await tapPrompt(false);
  await waitFor('Confirm');
  check((await credentialsOf(securityKey)).length === 1, 'the new passkey exists once the first prompt is answered');
  await tapPrompt(true);
  await cancelled(b.tab);
  await shot(b.tab, 'custody-passkey-try-again-390');
  check((await promptWords(b.tab)) === 'Confirm' && (await credentialsOf(securityKey)).length === 1, 'a cancel at the second prompt keeps the new passkey and the same button');
  await b.tab.evaluate('window.__ceremonies = []');
  await tapPrompt(false);
  await waitFor('Approve');
  check((await b.tab.evaluate<string[]>('window.__ceremonies')).every((kind) => kind === 'assert') && (await credentialsOf(securityKey)).length === 1, 'confirming made no further passkey');
  await tapPrompt(true);
  await cancelled(b.tab);
  check((await promptWords(b.tab)) === 'Approve', 'a cancel at the approval keeps the same button');
  await b.tab.evaluate('window.__ceremonies = []');
  await tapPrompt(false);
  // The fourth prompt, on the new passkey alone, writes the whole value to it.
  await waitFor('Save to new passkey');
  // Closing the dialog here leaves the save unfinished: reopening lists the new passkey with "Save" beside it.
  await pointerClick(b.tab, q(`${PASSKEYS} .mp-dialog-close`));
  await b.tab.until(`!${q(PASSKEYS)}.open`, 'the dialog to close');
  await pointerClick(b.tab, q('#mp-account-menu [data-part="passkeys"]'));
  const saveBeside = q(`${PASSKEYS} [data-part="passkey-save"]`);
  await b.tab.until(`${saveBeside} && !${saveBeside}.disabled`, '"Save" beside the new passkey', 20_000).catch(async (error: Error) => {
    throw new Error(`${error.message}: the dialog says ${await textOf(b.tab, PASSKEYS)}`);
  });
  check((await passkeyRows(b.tab)).length === 2, `a passkey whose save was given up stays listed, with "Save" beside it: ${await textOf(b.tab, PASSKEYS)}`);
  await b.tab.evaluate('window.__cancelNext = false');
  await pointerClick(b.tab, saveBeside);
  await b.tab.until(`!${saveBeside} && (${q(`${PASSKEYS} [data-tone="success"]`)} || ${q(`${PASSKEYS} [role="alert"]`)})`, 'the added passkey', 20_000);
  const saving = await b.tab.evaluate<string[]>('window.__allowed.at(-1) ?? []');
  check((await textOf(b.tab, `${PASSKEYS} [data-tone="success"]`)) === 'Saved', `the new passkey is saved: ${await dialogProblem(b.tab)} | ${await textOf(b.tab, PASSKEYS)}`);
  const steps = await b.tab.evaluate<string[]>('window.__steps');
  check(steps.includes('Waiting for your passkey') && steps.every((line) => line === 'Waiting for your passkey'), `after a tap the dialog says it waits for the passkey: ${steps.join(' | ')}`);
  check((await credentialsOf(securityKey)).length === 1, 'one new passkey on the security key, after three cancels');
  const securityKeyId = normal((await credentialsOf(securityKey))[0]!.credentialId);
  check(saving.length === 1 && normal(saving[0]!) === securityKeyId, `the fourth prompt allows only the new passkey (${saving.length} allowed)`);
  const rows = await passkeyRows(b.tab);
  const secondKeyId = rows.find((row) => row.keyId !== foundingRow!.keyId)!.keyId;
  check(rows.length === 2 && rows.filter((row) => row.text.includes('This browser')).length === 1, `the list shows both identity passkeys and which one this browser uses: ${rows.map((r) => r.text).join(' | ')}`);
  check(!(await b.tab.evaluate<boolean>(`!!${q(`${PASSKEYS} [data-part="publication-passkey-list"]`)}`)), 'Passkeys lists no publication passkeys');
  check(!(await b.tab.evaluate<boolean>(`!!${q(`${PASSKEYS} [data-part="passkey-suggestion"]`)}`)), 'with two passkeys the hint to add another is gone');
  await pointerClick(b.tab, q(`${PASSKEYS} .mp-dialog-close`));
  const fileMid = await backUp(b.tab);

  // Lock, then unlock with the second passkey: it becomes the one this browser uses.
  await lockStudio(b.tab);
  await unlockWith(b, securityKey);
  await pointerClick(b.tab, q('#mp-account-menu [data-part="passkeys"]'));
  await b.tab.until(`${q(`${PASSKEYS} [data-part="passkey"]`)}`, 'the passkey list');
  check((await passkeyRows(b.tab)).find((row) => row.text.includes('This browser'))?.keyId === secondKeyId, 'after unlocking with the second passkey, this browser uses it');

  // Remove the first: one confirmation; a cancel first removes nothing.
  const removeFirst = `[...document.querySelectorAll('${PASSKEYS} [data-part="passkey"]')].find((row) => row.dataset.keyId === ${JSON.stringify(foundingRow!.keyId)}).querySelector('button')`;
  await pointerClick(b.tab, removeFirst);
  await b.tab.until(`${q(`${PASSKEYS} [data-part="confirm-remove"]`)}`, 'the confirmation');
  await shot(b.tab, 'custody-passkey-remove-390');
  check((await textOf(b.tab, `${PASSKEYS} .mp-dialog-body`)) === 'Studio stops accepting it. Its links, old and new, still open.', 'the confirmation says what removing does, and that its links still open (DESIGN 29.10)');
  await pointerClick(b.tab, q(`${PASSKEYS} [data-part="confirm-remove"]`));
  await waitFor('Approve');
  await tapPrompt(true);
  await cancelled(b.tab);
  check((await promptWords(b.tab)) === 'Approve' && (await credentialsOf(deviceB)).length === passkeys.length, 'a cancelled approval removes nothing and keeps the same button');
  await tapPrompt(false);
  await b.tab.until(`${q(`${PASSKEYS} [data-tone="success"]`)} || ${q(`${PASSKEYS} [role="alert"]`)}`, 'the removal', 20_000);
  check((await textOf(b.tab, `${PASSKEYS} [data-tone="success"]`)) === 'Passkey removed.' && (await passkeyRows(b.tab)).length === 1, `the first passkey is removed: ${await dialogProblem(b.tab)}`);
  // The passkey that stays is offered "Save", so its copy carries the removal (DESIGN 32.20 D5).
  check(!(await b.tab.evaluate<boolean>(`[...document.querySelectorAll(${JSON.stringify(`${PASSKEYS} [data-part="passkey"] button`)})].some((e) => e.textContent.trim() === 'Remove')`)) && (await b.tab.evaluate<boolean>(`!!${q(`${PASSKEYS} [data-part="passkey-save"]`)}`)), `the last passkey has no Remove, and "Save" is offered beside it: ${await textOf(b.tab, PASSKEYS)}`);
  await pointerClick(b.tab, q(`${PASSKEYS} .mp-dialog-close`));

  // The first passkey leaves the device, so the next edition can only be signed by the second.
  // Studio asked the browser to drop the retired passkey (signalUnknownCredential, DESIGN 32.20 D5); Chromium's virtual device then
  // drops it itself. A browser without the signal leaves it, and it is removed here as a person would in their password manager.
  const removedId = identityOf(passkeys)!.credentialId;
  if ((await credentialsOf(deviceB)).some((c) => c.credentialId === removedId)) await b.tab.send('WebAuthn.removeCredential', { authenticatorId: deviceB.id, credentialId: removedId });
  else console.log('     the virtual device dropped the retired passkey on Studio\'s signal (Chromium\'s response, not a real provider\'s)');
  check(!(await credentialsOf(deviceB)).some((c) => c.credentialId === removedId), 'the retired passkey is gone from device B');
  // Every head here was signed by the passkey just removed, and a removed passkey's signatures no longer count (27.11;
  // 29.15 B, flow 7). So no signature here covers "Field Notes" until this publish, and Publish asks which publication.
  await b.tab.until(q('[data-part="publication"] [data-part="not-signed"]'), 'home to mark the publication after the removal', 15_000);
  check((await textOf(b.tab, '[data-part="publication"] [data-part="not-signed"]')) === 'Not signed here', 'after the removal, home marks the publication "Not signed here"');
  await shot(b.tab, 'custody-home-after-removal-390');
  const third = await publishNew(b.tab, 'Kingfisher', 'Field Notes');
  const thirdCheck = await verifiedEverywhere(b.tab, third, 'edition 3 after the removal');
  check(thirdCheck.previous === secondCheck.editionId && thirdCheck.signedBy !== firstCheck.signedBy && thirdCheck.publisherId === firstCheck.publisherId, 'edition 3 follows edition 2, signed by the second passkey for the same publisher');
  check(thirdCheck.chain === firstCheck.chain + 2, `its link carries the whole key history: the add and the removal (${firstCheck.chain} → ${thirdCheck.chain} epochs)`);
  const firstAgain = await verifiedEverywhere(b.tab, first, 'edition 1 after the removal');
  check(firstAgain.signedBy === firstCheck.signedBy && firstAgain.chain === firstCheck.chain, `edition 1 still verifies under the key history it carries (${firstAgain.chain} epoch)`);
  const securityKeyPasskeys = await credentialsOf(securityKey);

  await backUp(b.tab);
  // ---- Browser C: only the second passkey ----
  // The second passkey's value holds the publication and every entry (its last write was Kingfisher's publish).
  const c = await browser(9603);
  open.push(c);
  const deviceC = await c.device('device C', 'usb', securityKeyPasskeys);
  await openGate(c.tab, '/');
  await putSyntheticValues(c.tab, await syntheticValues(b.tab));
  c.state.prefer = [deviceC];
  await pointerClick(c.tab, q(`${GATE} [data-part="use-existing"]`));
  const cHome = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
  await c.tab.until(`${cHome} || ${q(`${GATE} [role="alert"]`)}`, 'C after sign-in', 20_000);
  await shot(c.tab, 'custody-gate-added-passkey-390');
  check(!(await textOf(c.tab, `${GATE} [role="alert"]`)) && (await c.tab.evaluate<boolean>(cHome)), `the added identity passkey alone signs in (${(await textOf(c.tab, `${GATE} [role="alert"]`)) || 'home'})`);
  c.state.prefer = [];
  const onC = await homeEditions(c.tab);
  check(['River', 'Heron', 'Kingfisher'].every((title) => onC.some((t) => t.includes(title))), `C lists every entry from the second passkey's value at once: ${onC.join(' | ')}`);
  check(!(await c.tab.evaluate<boolean>(`!!${q('[data-part="publication-unlock"]')} || !!${q('[data-part="passkey-action"]')}`)), 'C shows no "Unlock" and no waiting "Sign"');
  // The passkey that signed in reopens Studio and reads the list: this browser holds the key history that names it.
  await lockStudio(c.tab);
  await unlockWith(c, deviceC);
  await pointerClick(c.tab, q(CHECK));
  await c.tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Nothing new.'`, 'C: Refresh read', 20_000).catch(async (error: Error) => {
    throw new Error(`${error.message}: home says "${await textOf(c.tab, '[data-part="home"]')}"`);
  });
  check(true, 'C: after Lock, the second passkey unlocks Studio, and Refresh reads its list ("Nothing new.")');
  // C holds what the second passkey's value carried: Kingfisher's head, whose own prompt wrote it and so could not carry its
  // signature (27.1). The value is authenticated by the key the second passkey's PRF gave (DESIGN 32.19), so the head arrives
  // VOUCHED by the passkey C read (DESIGN 32.4): no "Not signed here" mark, and Publish goes straight to the publication
  // without asking. (Before the PRF key it arrived unsigned: the mark, and Publish asked which publication, 29.3 item 10.)
  check(!(await c.tab.evaluate<boolean>(`!!${q('[data-part="publication"] [data-part="not-signed"]')}`)), 'C: home does not mark the publication "Not signed here": its head arrived vouched (DESIGN 32.4)');
  const fourth = await publishNew(c.tab, 'Otter');
  const fourthCheck = await verifiedEverywhere(c.tab, fourth, 'edition 4 from browser C');
  check(fourthCheck.previous === thirdCheck.editionId && fourthCheck.signedBy === thirdCheck.signedBy && fourthCheck.publisherId === firstCheck.publisherId, 'edition 4 follows edition 3, signed by the second passkey for the same publisher');

  // ---- Browser D: both identity passkeys active in the backup, only the second on this device ----
  const d = await browser(9604);
  open.push(d);
  const deviceD = await d.device('device D', 'usb', securityKeyPasskeys);
  await openGate(d.tab, '/');
  await restoreAtGate(d.tab, fileMid);
  await unlockWith(d, deviceD);
  // This edition branches from edition 2, beside browser B's edition 3: two browsers published from the same point.
  const branch = await publishNew(d.tab, 'Wren');
  const branchCheck = await verifiedEverywhere(d.tab, branch, 'an edition from browser D');
  check(branchCheck.signedBy === thirdCheck.signedBy && branchCheck.previous === secondCheck.editionId, "browser D unlocks with the passkey it holds and publishes, after the backup's last edition");

  // ---- Browser E: another publisher refuses this publisher's backup on home ----
  const e = await browser(9605);
  open.push(e);
  await e.device('device E', 'internal');
  await openGate(e.tab, '/');
  check((await enter(e.tab)) === 'writing', 'browser E creates its own publisher');
  await goHome(e.tab);
  await pointerClick(e.tab, q('#mp-account-menu [data-part="restore"]'));
  await chooseFile(e.tab, fileA);
  await e.tab.until(`${q('[data-part="home-problem"]')}`, 'the refusal');
  check(
    (await textOf(e.tab, '[data-part="home-problem"]')) === 'This backup is for another publisher.' && !(await e.tab.evaluate<boolean>(`${q(RESTORE)}.open`)),
    "another publisher's backup is refused on home, so publishers are never mixed",
  );
  await shot(e.tab, 'custody-another-publisher-390');
  if (SHOTS) {
    await e.tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await shot(e.tab, 'custody-another-publisher-1280');
    await e.tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  }

  const problems = open.flatMap(({ tab }) => tab.problems);
  check(problems.length === 0, `no console errors, exceptions or CSP violations${problems.length ? `: ${problems.join('; ')}` : ''}`);
  console.log('custody journey passed (virtual authenticators, test-only evidence)');
} finally {
  for (const b of open) await b.close();
}
