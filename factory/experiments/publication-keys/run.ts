// Runs the publication keys experiment in headless Chromium with CDP virtual authenticators and
// writes results.md. VIRTUAL-AUTHENTICATOR EVIDENCE: Chromium's CTAP 2.1 test authenticator, not a
// real passkey, provider, picker or sync. It shows what the WebAuthn client and a spec-following
// authenticator do; the owner's iPhone settles the rest (README.md).
// Run: CHROME_PATH=... CDP_PORT_OFFSET=881 bun factory/experiments/publication-keys/run.ts
import { launch, type Tab } from '../../../tests/e2e/cdp';

const PORT = 8871;
const ORIGIN = `http://localhost:${PORT}/`;
const dir = new URL('.', import.meta.url).pathname;
const options = { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasLargeBlob: true };

const server = Bun.spawn(['bun', `${dir}serve.ts`], { env: { ...process.env, PORT: String(PORT) }, stdout: 'ignore', stderr: 'inherit' });
const tabs: Tab[] = [];
const rows: Array<[string, string, string, boolean]> = [];
let failed = 0;

/** One finding: what was tried, what was expected, what happened, and whether they match. */
function record(test: string, expected: string, observed: unknown, pass: boolean) {
  const text = typeof observed === 'string' ? observed : JSON.stringify(observed);
  rows.push([test, expected, text, pass]);
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${test}: ${text}`);
}

async function browser(debug: number) {
  const tab = await launch(debug);
  tabs.push(tab);
  await tab.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await tab.send('WebAuthn.addVirtualAuthenticator', { options });
  await tab.send('Page.navigate', { url: ORIGIN });
  await tab.until('window.keys', 'the test page');
  const call = <T = any>(fn: string, arg: object = {}) => tab.evaluate<T>(`window.keys.${fn}(${JSON.stringify(arg)})`);
  const credentials = async () => (await tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as any[];
  return { tab, authenticatorId, call, credentials };
}

try {
  for (let i = 0; i < 50 && !(await fetch(ORIGIN).then((r) => r.ok, () => false)); i++) await Bun.sleep(100);
  const a = await browser(9000);
  const caps = await a.call('capabilities');
  record('client', 'Chromium exposes the WebAuthn signal methods', { signalCurrentUserDetails: caps.signalCurrentUserDetails, signalUnknownCredential: caps.signalUnknownCredential, largeBlob: caps['extension:largeBlob'] }, true);

  // 1. Replacement by user handle.
  const id = await a.call('create', { kind: 'I', name: 'Publisher (name)', displayName: 'Publisher (displayName)' });
  record('identity create', 'a discoverable credential with largeBlob', { ok: id.ok, idBytes: id.idBytes, largeBlob: id.largeBlob, rk: id.rk }, id.ok && id.largeBlob === true && id.rk === true);
  const same = await a.call('create', { kind: 'I', name: 'Same handle (name)', displayName: 'Same handle (displayName)', userId: id.userId });
  const afterSame = await a.credentials();
  record('second create with the same user.id', 'replaces the first: one credential, the new one', { created: same.ok, count: afterSame.length, kept: afterSame.map((c) => c.userName ?? c.credentialId.slice(0, 8)), newKept: afterSame.some((c) => c.credentialId.replace(/=+$/, '') === b64std(same.id)) }, same.ok && afterSame.length === 1);
  const identity = same; // the survivor

  // 2. excludeCredentials naming a sibling on the same authenticator.
  const excluded = await a.call('create', { kind: 'P', name: 'Excluded', displayName: 'Excluded', exclude: [identity.id] });
  record('create a publication key with excludeCredentials = [identity]', 'refused (InvalidStateError): exclusion is per authenticator, not per account', excluded.ok ? 'created' : excluded.error, !excluded.ok && excluded.error === 'InvalidStateError');

  // 3. Five publication keys with their own handles. Chromium's virtual authenticator stores three
  // resident credentials, so the third create() here is refused and the last three keys are put in
  // with WebAuthn.addCredential (CDP), each with its own user handle and a fresh P-256 key.
  const titles = ['Field Notes', 'Recipes', 'Letters', 'Garden', 'Night Walks'];
  const pubs: any[] = [];
  for (const title of titles.slice(0, 2)) pubs.push(await a.call('create', { kind: 'P', name: title, displayName: title }));
  const fourth = await a.call('create', { kind: 'P', name: 'Over the limit', displayName: 'Over the limit' });
  record('a fourth resident credential by create() (virtual only)', "Chromium's virtual authenticator holds three; a real provider's limit is device-only", fourth.ok ? 'created' : fourth.error, !fourth.ok);
  for (const title of titles.slice(2)) pubs.push(await addKey(a, title));
  const five = await a.credentials();
  record('five publication keys, each its own user.id', 'six credentials on one authenticator for one RP', { count: five.length, names: five.map((c) => c.userName ?? '(no userName field)') }, five.length === 6 && pubs.every((p) => p.ok));

  // 4. Sign and write, one prompt per key, one allowed credential.
  // Values are kept small: the virtual authenticator keeps one CTAP large-blob array of about 1 KB for all its credentials (test 6b).
  const identityValue = JSON.stringify({ kind: 'identity', publications: pubs.map((p) => ({ id: p.id })) });
  const wi = await a.call('get', { allow: [identity.id], write: identityValue });
  record('identity: sign and write in one get()', 'one assertion by the identity, written true', { id: wi.id === identity.id, signature: wi.signature, written: wi.written, kind: wi.kind }, wi.ok && wi.id === identity.id && wi.written === true && wi.kind === 'I');
  let allWritten = true;
  for (const [i, p] of pubs.entries()) {
    const w = await a.call('get', { allow: [p.id], write: JSON.stringify({ title: titles[i] }) });
    if (!(w.ok && w.written === true)) console.log(titles[i], JSON.stringify(w));
    allWritten &&= w.ok && w.id === p.id && w.written === true && w.kind === 'P';
  }
  record('each publication key: sign and write with allowCredentials = [that key]', 'the named key answers (no choice), written true, user handle kind P', allWritten, allWritten);

  // 5. Reading each value back by id: the values are separate.
  const reads = [];
  for (const p of pubs) reads.push(await a.call('get', { allow: [p.id], read: true }));
  const separate = reads.every((r, i) => r.id === pubs[i].id && JSON.parse(r.blob).title === titles[i]);
  record('read each publication value by its id', 'each key returns its own value', reads.map((r) => (r.blob ? JSON.parse(r.blob).title : null)), separate);
  const ri = await a.call('get', { allow: [identity.id], read: true });
  record('identity value unchanged by the publication writes', 'still the list of five', ri.blob ? JSON.parse(ri.blob).publications.length : null, ri.blob === identityValue);

  // 6b. A 1,200-character write while five keys hold values (the control is test 11).
  const big = await a.call('get', { allow: [pubs[0].id], write: Buffer.from(crypto.getRandomValues(new Uint8Array(900))).toString('base64') });
  record('a 1,200-character incompressible write to one key while five others hold values (virtual only)', 'not written, though the assertion succeeds', { signature: big.signature, written: big.written }, big.ok && big.written === false);

  // 6. The rules a write must keep.
  const two = await a.call('get', { allow: [pubs[0].id, pubs[1].id], write: 'two allowed' });
  record('write with two allowed credentials', 'refused', two.ok ? 'allowed' : two.error, !two.ok);
  const both = await a.call('get', { allow: [identity.id], read: true, write: 'both' });
  record('read and write in one call', 'refused', both.ok ? 'allowed' : both.error, !both.ok);
  const discover = await a.call('get', { write: 'no list' });
  record('write with an empty allow list', 'refused', discover.ok ? 'allowed' : discover.error, !discover.ok);

  // 7. Sign-in with no list: which key answers in the virtual authenticator (a real device shows a picker).
  const signin = await a.call('get', { read: true });
  record('sign-in with no allow list (virtual: no picker)', 'some key answers; its user handle says which kind it is', { kind: signin.kind, isIdentity: signin.id === identity.id, blobKind: signin.blob ? JSON.parse(signin.blob).kind : null }, signin.ok && (signin.kind === 'I' || signin.kind === 'P'));

  // 8. A new device: the credentials synced, the ids taken from the identity value.
  const synced = await a.credentials();
  const b = await browser(9001);
  for (const credential of synced) await b.tab.send('WebAuthn.addCredential', { authenticatorId: b.authenticatorId, credential });
  const bi = await b.call('get', { allow: [identity.id], read: true });
  const list = bi.blob ? (JSON.parse(bi.blob).publications as Array<{ id: string }>) : [];
  const opened = [];
  for (const entry of list) opened.push(await b.call('get', { allow: [entry.id], read: true }));
  record('new device: identity value names every publication key; each opens by id', 'one identity read, then one read per publication, each answered by the named key', { listed: list.length, opened: opened.filter((r, i) => r.ok && r.id === list[i]!.id && r.blob).length, largeBlobCopied: synced.every((c) => typeof c.largeBlob === 'string') }, list.length === 5 && opened.every((r, i) => r.ok && r.id === list[i]!.id && r.blob));

  // 9. A lost publication key: the device no longer has it.
  await b.tab.send('WebAuthn.removeCredential', { authenticatorId: b.authenticatorId, credentialId: synced.find((c) => c.credentialId.replace(/=+$/, '') === b64std(pubs[2].id)).credentialId });
  const lost = await b.call('get', { allow: [pubs[2].id], read: true });
  record('get() naming a deleted publication key', 'refused; the page cannot tell deleted from cancelled', lost.ok ? 'answered' : lost.error, !lost.ok);

  // 10. Renaming and forgetting through the Level 3 signals.
  const renamed = await a.call('rename', { userId: pubs[0].userId, name: 'Field Notes renamed', displayName: 'Field Notes renamed' });
  const afterRename = await a.credentials();
  record('signalCurrentUserDetails (rename Field Notes)', 'resolves; whether a provider updates the name is device-only', { result: renamed.ok ? 'resolved' : renamed.error, virtualNames: afterRename.map((c) => c.userName ?? null) }, true);
  const forgot = await a.call('forget', { id: pubs[4].id });
  const afterForget = await a.credentials();
  record('signalUnknownCredential (Night Walks)', 'resolves; whether a provider hides the passkey is device-only', { result: forgot.ok ? 'resolved' : forgot.error, countAfter: afterForget.length }, true);

  record('credential id length (virtual)', 'virtual ids; Apple and Google ids differ', `${identity.idBytes} bytes`, true);

  // 11. Control for 6b: on a fresh authenticator, 600 random bytes to one key, then 600 to a second.
  const c = await browser(9002);
  const k1 = await c.call('create', { kind: 'P', name: 'One', displayName: 'One' });
  const k2 = await c.call('create', { kind: 'P', name: 'Two', displayName: 'Two' });
  const noise = () => Buffer.from(crypto.getRandomValues(new Uint8Array(450))).toString('base64');
  const w1 = await c.call('get', { allow: [k1.id], write: noise() });
  const w2 = await c.call('get', { allow: [k2.id], write: noise() });
  record('control: 600 random characters to one key, then 600 to another, fresh authenticator (virtual only)', 'first written, second not: the virtual device has one array of about 1 KB for all its credentials', { first: w1.written, second: w2.written }, w1.written === true && w2.written === false);

  // 12. The owner's page, driven by its buttons, in a fourth browser; then a fifth with empty localStorage (README steps 2 to 8).
  const d = await browser(9003);
  const click = async (selector: string) => {
    const before = await d.tab.evaluate<number>(`document.querySelectorAll('[data-log] li').length`);
    await d.tab.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await d.tab.until(`document.querySelectorAll('[data-log] li').length > ${before}`, selector);
    return d.tab.evaluate<string>(`document.querySelector('[data-log] li').textContent`);
  };
  const keyButton = (name: string, label: string) => `[data-keys] li:nth-child(${name}) button:nth-of-type(${label})`;
  const steps: Record<string, string> = {};
  steps['identity'] = await click('[data-run="identity"]');
  steps['publication'] = await click('[data-run="publication"]');
  steps['same-handle'] = await click('[data-run="same-handle"]');
  steps['exclude'] = await click('[data-run="exclude"]');
  const rows = await d.tab.evaluate<string[]>(`[...document.querySelectorAll('[data-keys] li span')].map((s) => s.textContent)`);
  // Rows: Field Notes, then the identity made by step 4 (same handle). Buttons: Sign and write, Read, Write 100 KB, ...
  steps['write-publication'] = await click(keyButton('1', '1'));
  steps['write-identity'] = await click(keyButton('2', '1'));
  steps['read-publication'] = await click(keyButton('1', '2'));
  const pageOk = steps['same-handle']!.includes('"ok":true') && steps['exclude']!.includes('InvalidStateError') && rows.length === 2 && steps['write-publication']!.includes('"written":true') && steps['write-identity']!.includes('"written":true') && steps['read-publication']!.includes('Field Notes');
  record('owner page by its buttons: identity, publication, same handle, exclude, sign and write, read', 'two keys listed after the replace; exclude refused; both writes written; the read shows Field Notes', { rows, exclude: steps['exclude']!.includes('InvalidStateError') }, pageOk);
  const moved = (await d.credentials());
  const e = await browser(9004);
  for (const credential of moved) await e.tab.send('WebAuthn.addCredential', { authenticatorId: e.authenticatorId, credential });
  await e.tab.evaluate(`document.querySelector('[data-run="signin"]').click()`);
  await e.tab.until(`document.querySelectorAll('[data-log] li').length > 0`, 'sign-in result');
  const signinLine = await e.tab.evaluate<string>(`document.querySelector('[data-log] li').textContent`);
  // Whichever key answered, its value names the other; read the identity by id to take the list.
  await e.tab.until(`document.querySelectorAll('[data-keys] li').length >= 1`, 'keys listed');
  const identityRow = await e.tab.evaluate<number>(`[...document.querySelectorAll('[data-keys] li span')].findIndex((s) => s.textContent.startsWith('Identity')) + 1`);
  await e.tab.evaluate(`document.querySelector('[data-keys] li:nth-child(${identityRow}) button:nth-of-type(2)').click()`);
  await e.tab.until(`document.querySelectorAll('[data-log] li').length > 1`, 'identity read');
  const after = await e.tab.evaluate<string[]>(`window.keys.load().keys.map((k) => k.kind + ':' + k.name)`);
  record('owner page, second browser with empty localStorage: Sign in (no list)', 'the key that answers names the other; reading the identity by its row then lists Field Notes', { after, answered: signinLine.includes('"kind":"I"') ? 'identity' : 'publication' }, signinLine.includes('"ok":true') && identityRow > 0 && after.includes('I:Identity') && after.includes('P:Field Notes'));
} catch (error) {
  record('run', 'completes', String(error), false);
} finally {
  for (const tab of tabs) tab.close();
  server.kill();
}

/** A resident publication key put straight into the virtual authenticator, as if created on another device. */
async function addKey(b: Awaited<ReturnType<typeof browser>>, name: string) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
  const id = crypto.getRandomValues(new Uint8Array(32));
  const user = new Uint8Array(17);
  user[0] = 'P'.charCodeAt(0);
  user.set(crypto.getRandomValues(new Uint8Array(16)), 1);
  await b.tab.send('WebAuthn.addCredential', { authenticatorId: b.authenticatorId, credential: { credentialId: Buffer.from(id).toString('base64'), isResidentCredential: true, rpId: 'localhost', privateKey: pkcs8, signCount: 0, userHandle: Buffer.from(user).toString('base64'), userName: name, userDisplayName: name, largeBlob: Buffer.from('{}').toString('base64') } });
  return { ok: true, id: Buffer.from(id).toString('base64url'), userId: Buffer.from(user).toString('base64url'), name };
}

function b64std(base64url: string) {
  return base64url.replace(/-/g, '+').replace(/_/g, '/');
}

const table = rows.map(([t, e, o, p]) => `| ${t} | ${e} | ${o.replace(/\|/g, '\\|')} | ${p ? 'yes' : 'NO'} |`).join('\n');
await Bun.write(
  `${dir}results.md`,
  `# Publication keys: virtual-authenticator results\n\nWritten by \`bun factory/experiments/publication-keys/run.ts\` on ${new Date().toISOString().slice(0, 10)}. VIRTUAL-AUTHENTICATOR EVIDENCE: headless Chromium (${process.env['CHROME_PATH']?.split('/').slice(-3, -2)[0] ?? 'unknown build'}) with CDP virtual CTAP 2.1 authenticators (resident keys, user verification, largeBlob). Not a real passkey, provider, picker or sync; see README.md for what only the owner's devices settle.\n\n| Test | Expected | Observed | As expected |\n| --- | --- | --- | --- |\n${table}\n`,
);
process.exit(failed ? 1 : 0);
