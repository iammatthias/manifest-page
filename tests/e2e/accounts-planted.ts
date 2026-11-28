// DESIGN 33, journey accounts-planted: review 33's H1 sequence with a real file. Browser W holds A. On
// browser W2, A adds a passkey X, which W does not know yet, and X takes A's value. A file is planted:
// a backup founded on X's public key, which every link of A carries, as anyone could make one. On A's
// locked gate in W there is no Restore. On a gate that holds nothing (browser W3, where only X is), the
// file waits; signing in with X adds nothing while X holds nothing, and adds A from its value once X
// holds A's; the file is dropped. Nothing is signalled. VIRTUAL AUTHENTICATOR EVIDENCE with the
// synthetic PRF and large blob (accounts-support.ts); the file is built here with core's own export,
// over an in-memory store (fake-indexeddb), from X's public key alone.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-planted.ts
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeBase64Url, encodeBase64Url, encodeUserHandle, foundPublisher, type PublicKey } from '../../packages/protocol/src';
import { backup } from '../../packages/core/test/custody-world';
import { world } from '../../packages/core/test/harness';
import type { Tab } from './cdp';
import { closeAll, counted } from './key-support';
import { GATE, answeredBy, carry, check, row, createAccount, credentialsOn, deviceOf, home, lock, loggedInto, person, publications, q, signInOn, textOf, words, type Person } from './accounts-support';
import * as S from './studio';

const RESTORE = 'dialog[aria-labelledby="mp-restore-title"]';
const PASSKEYS = 'dialog[data-part="passkeys"]';
const SIGNALS = `(() => {
  const C = globalThis.PublicKeyCredential;
  if (!C) return;
  for (const name of ['signalUnknownCredential', 'signalAllAcceptedCredentials', 'signalCurrentUserDetails']) {
    if (typeof C[name] !== 'function') continue;
    const real = C[name].bind(C);
    C[name] = async (options) => {
      const list = JSON.parse(sessionStorage.getItem('__signals') || '[]');
      list.push(name);
      sessionStorage.setItem('__signals', JSON.stringify(list));
      return real(options);
    };
  }
})();`;

/** A backup founded on the passkey `credential` (CDP's form), with one draft: made from its public key alone. */
async function plantedOn(credential: { credentialId: string; privateKey: string }): Promise<string> {
  const pair = await crypto.subtle.importKey('pkcs8', Buffer.from(credential.privateKey, 'base64'), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', pair);
  // Only the public half goes into the file, as a link of A's gives it to anyone.
  const publicKey: PublicKey = { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! } as PublicKey;
  const { publisher, authority } = await foundPublisher(publicKey, decodeBase64Url(encodeBase64Url(Buffer.from(credential.credentialId, 'base64'))), new Date().toISOString());
  const w = await world({ format: 2 });
  const committed = await w.store.commitFoundedPublisher(
    { publisher, certificate: { body: authority, approvals: [] }, userHandle: encodeBase64Url(encodeUserHandle(Date.now(), crypto.getRandomValues(new Uint8Array(24)))), displayLabel: '', credential: { label: 'Planted name', transports: [] } },
    { project: 'new', label: '' },
  );
  if (committed.kind !== 'ok') throw new Error(`the planted publisher was not stored: ${JSON.stringify(committed)}`);
  const { projectId } = committed.value;
  const { projectRevision } = await w.data('publisher.read', { projectId });
  await w.data('draft.create', { projectId, publicationId: null, expectedRevision: projectRevision, title: 'Planted draft', markdown: 'Planted text.' });
  const file = await backup(w, projectId);
  const path = join(mkdtempSync(join(tmpdir(), 'manifest-planted-')), 'planted.manifest-project');
  writeFileSync(path, decodeBase64Url(file.bytes));
  return path;
}

async function chooseFile(tab: Tab, path: string) {
  await S.pointerClick(tab, q(`${GATE} [data-part="gate-restore"]`));
  const { root } = await tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
  await tab.send('DOM.setFileInputFiles', { nodeId, files: [path] });
  await tab.until(`${q(RESTORE)}?.open`, 'the restore dialog');
  await S.pointerClick(tab, q(`${RESTORE} [data-part="restore"]`));
  await tab.until(q('[data-part="backup-waiting"]'), 'the chosen backup to wait', 20_000);
}

/** Adds passkey X to the account open in `p`, through the Passkeys dialog: X makes and confirms itself, A approves, X takes the value. */
async function addPasskey(p: Person, a: string, x: string) {
  await home(p.tab);
  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
  const add = q(`${PASSKEYS} [data-part="add-passkey"]`);
  await p.tab.until(`${add} && !${add}.disabled`, 'Add a passkey');
  await S.pointerClick(p.tab, add);
  const naming = q(`${PASSKEYS} [data-part="publisher-naming"] [data-part="publisher-name"]`);
  // W2 came in by a passkey made on W, so it knows no name for the publisher yet: it asks (33.5).
  await p.tab.until(`${naming} || ${q(`${PASSKEYS} [data-part="passkey-prompt"]`)}`, 'the add to start');
  if (await p.tab.evaluate<boolean>(`!!${naming}`)) {
    await p.tab.evaluate(`${naming}.focus()`);
    await p.tab.type('Ana Field');
    await S.pointerClick(p.tab, q(`${PASSKEYS} [data-part="publisher-continue"]`));
  }
  const PROMPT = q(`${PASSKEYS} [data-part="passkey-prompt"]`);
  for (let i = 0; i < 6; i++) {
    await p.tab.until(`${PROMPT} || ${q(`${PASSKEYS} [data-tone="success"]`)} || ${q(`${PASSKEYS} [role="alert"]`)}`, 'the next step of the add', 20_000);
    if (!(await p.tab.evaluate<boolean>(`!!${PROMPT}`))) break;
    const label = await textOf(p.tab, `${PASSKEYS} [data-part="passkey-prompt"]`);
    await p.tab.until(`!${PROMPT}.disabled`, `"${label}" enabled`, 20_000);
    await answeredBy(p.tab, p.devices.values(), label === 'Approve' ? a : x);
    await S.pointerClick(p.tab, PROMPT);
    await p.tab.until(`!${q(PROMPT)}?.disabled || ${q(`${PASSKEYS} [data-tone="success"]`)}`, 'the step to finish', 20_000).catch(() => {});
    await Bun.sleep(800);
  }
  check((await textOf(p.tab, `${PASSKEYS} [data-tone="success"]`)).startsWith('Passkey added'), `W2: X is added to A: "${await textOf(p.tab, PASSKEYS)}"`);
  await S.pointerClick(p.tab, q(`${PASSKEYS} .mp-dialog-close`));
}

const opened: Person[] = [];
try {
  const W = await person('W', 9553);
  const W2 = await person('W2', 9554);
  const W3 = await person('W3', 9555);
  opened.push(W, W2, W3);
  await W3.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SIGNALS });

  // W holds A, which publishes.
  await S.openGate(W.tab, '/');
  const a = await createAccount(W, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(W.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(W.tab);
  await S.closePublish(W.tab);
  await lock(W.tab);

  // W2: A by its passkey and value, then a passkey X added there. W does not know X.
  await S.openGate(W2.tab, '/');
  const a2 = await deviceOf(W2, 'A');
  await carry(W.tab, a.device, W2.tab, a2, { value: true });
  await signInOn(W2.tab, W2.devices.values(), a2);
  const x2 = await deviceOf(W2, 'X');
  await addPasskey(W2, a2, x2);
  const [x] = await credentialsOn(W2.tab, x2);
  check(!!x, 'X is on its device in W2');

  const planted = await plantedOn(x!);

  // (a) A's locked gate in W offers no Restore (33.4).
  check(!(await W.tab.evaluate<boolean>(`!!${q(`${GATE} [data-part="gate-restore"]`)}`)), "A's locked gate offers no Restore");

  // A passkey another device added to A, which W does not know yet (33.3's table, step 4): holding nothing it is refused at one
  // prompt and writes nothing; holding A's value, whose history names it, it joins A at one prompt.
  const xW = await deviceOf(W, 'X');
  await carry(W2.tab, x2, W.tab, xW, { value: false });
  await counted(W);
  const wState = () => W.tab.evaluate<string>(`JSON.stringify([localStorage, sessionStorage].map((s) => Object.keys(s).filter((k) => k.startsWith('manifest.studio.')).sort().map((k) => [k, s.getItem(k)])))`);
  const wBefore = await wState();
  const xEmpty = await signInOn(W.tab, W.devices.values(), xW);
  const xEmptyPrompts = await counted(W);
  await row("A passkey another device added to a held account, holding nothing", xEmptyPrompts, '1, by a passkey this browser knows; the new one is refused');
  check(xEmpty.page === 'gate' && xEmpty.alert !== '' && xEmptyPrompts.length === 1 && (await wState()) === wBefore, `W: X holding nothing is refused at one prompt, and writes nothing: "${xEmpty.alert}"`);
  await carry(W2.tab, x2, W.tab, xW, { value: true, again: true });
  const xValued = await signInOn(W.tab, W.devices.values(), xW);
  await home(W.tab);
  const xValuedPrompts = await counted(W);
  await row('A passkey another device added to a held account, holding the value', xValuedPrompts, '1 by either');
  check(xValued.page !== 'gate' && xValuedPrompts.length === 1 && JSON.stringify(await publications(W.tab)) === JSON.stringify(['Field Notes']), `W: X holding A's value, whose history names X, joins A at one prompt (${words(xValuedPrompts)})`);
  await lock(W.tab);

  // (b) A gate that holds nothing, where only X is: the file waits.
  await S.openGate(W3.tab, '/');
  const x3 = await deviceOf(W3, 'X');
  await carry(W2.tab, x2, W3.tab, x3, { value: false });
  await chooseFile(W3.tab, planted);
  check((await W3.tab.evaluate<string>(`${q(GATE)}.dataset.gate`)) === 'new', 'W3: the planted file waits, and the gate still holds nothing');
  await counted(W3);
  const studioState = () => W3.tab.evaluate<string>(`JSON.stringify([localStorage, sessionStorage].map((s) => Object.keys(s).filter((k) => k.startsWith('manifest.studio.')).sort().map((k) => [k, s.getItem(k)])))`);
  const before = await studioState();
  const empty = await signInOn(W3.tab, W3.devices.values(), x3);
  const emptyPrompts = await counted(W3);
  // L6: the rule ran before the read wrote anything, so a refused login leaves Studio's storage as it was.
  check((await studioState()) === before, 'W3: the refused login wrote nothing: no pin, verdict, session or record (L6)');
  check(empty.page === 'gate' && empty.alert !== '' && emptyPrompts.length === 1, `W3: X holding nothing opens nothing, at one prompt (${words(emptyPrompts)}): "${empty.alert}"`);
  check((await W3.tab.evaluate<string>(`${q(GATE)}.dataset.gate`)) === 'new' && (await loggedInto(W3.tab)) === null && (await W3.tab.evaluate<boolean>(`!!${q('[data-part="backup-waiting"]')}`)), 'W3: nothing is added, and the file still waits (a refused login leaves it)');

  // X now holds A's value (the provider synced it): signing in adds A from its value, and the file goes.
  await carry(W2.tab, x2, W3.tab, x3, { value: true, again: true });
  const valued = await signInOn(W3.tab, W3.devices.values(), x3);
  await home(W3.tab);
  check(valued.page !== 'gate' && JSON.stringify(await publications(W3.tab)) === JSON.stringify(['Field Notes']), `W3: X holding A's value adds A, from the value: ${JSON.stringify(await publications(W3.tab))}`);
  check(!(await S.homeDrafts(W3.tab)).includes('Planted draft') && (await textOf(W3.tab, '[data-part="home-note"]')) === 'This backup is for another publisher.', `W3: the planted file is dropped, and home says so: "${await textOf(W3.tab, '[data-part="home-note"]')}"`);
  const signals = await W3.tab.evaluate<string[]>(`JSON.parse(sessionStorage.getItem('__signals') || '[]')`);
  check(signals.length === 0, `nothing is signalled: ${JSON.stringify(signals)}`);
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
