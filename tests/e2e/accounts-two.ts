// DESIGN 33, journey accounts-two: two accounts in one browser, each made on the gate. A is created,
// named on its first screen, and publishes; Lock; "Create a passkey" makes B, named the same way, and B
// publishes. Each passkey's value holds its own publisher, the gate shows no account, each act is one
// prompt, and each passkey carries the name typed (CDP's credential list has the user name).
// VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-two.ts
import { closeAll, counted } from './key-support';
import { check, createAccount, row, q, credentialsOn, gateFace, home, isCreate, isRead, isWrite, lock, person, publications, publishNew, signInOn, words, type Person } from './accounts-support';
import * as S from './studio';

const opened: Person[] = [];
try {
  const p = await person('P', 9540);
  opened.push(p);
  await S.openGate(p.tab, '/');
  const a = await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await row('Create an account, nothing held', a.prompts, '1');
  check(a.landed === 'writing' && isCreate(a.prompts), `A: "Create a passkey" asks the publisher's name, then makes the passkey with one prompt, and the first publication is named after (${words(a.prompts)})`);
  await S.writeDraft(p.tab, { title: 'A1', body: 'The first entry of A.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  await lock(p.tab);
  const face = await gateFace(p.tab);
  check(face.kind === 'locked' && face.marks === 0 && !face.text.includes('Ana') && !face.text.includes('Field Notes') && face.text.includes('Sign in') && face.text.includes('Create a passkey') && !face.text.includes('Restore'), `the gate that holds A names no account and draws no mark: "${face.text}"`);

  const b = await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await row('A new account in a browser that holds one', b.prompts, '1');
  check(b.landed === 'writing' && isCreate(b.prompts), `B: a new account beside A, from the gate that holds A, one prompt (${words(b.prompts)})`);
  await S.writeDraft(p.tab, { title: 'B1', body: 'The first entry of B.' });
  const publishB = await (async () => {
    await S.publish(p.tab);
    return S.closePublish(p.tab);
  })();
  check(publishB === 'home' && JSON.stringify(await publications(p.tab)) === JSON.stringify(['Harbour Log']), `B's home lists B's publication only: ${JSON.stringify(await publications(p.tab))}`);
  const b2 = await publishNew(p, 'B2');
  check(isWrite(b2), `B: the next entry is one prompt (${words(b2)})`);

  // The names the person typed, on the passkeys the provider stores (33.5).
  const [onA] = await credentialsOn(p.tab, a.device);
  const [onB] = await credentialsOn(p.tab, b.device);
  check(onA?.userName === 'Ana Field' && onB?.userName === 'Bo Reyes', `each passkey carries its publisher's name, as typed: "${onA?.userName}", "${onB?.userName}"`);

  // Rename (33.5), where the browser can tell the provider: B's publisher is renamed here, and the provider is told for B's passkey, by its user handle.
  await home(p.tab);
  await p.tab.evaluate(`(() => { const C = PublicKeyCredential; window.__renamed = []; C.signalCurrentUserDetails = async (o) => void window.__renamed.push(o); })()`);
  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
  const field = q('dialog[data-part="passkeys"] [data-part="publisher-rename"] [data-part="publisher-name"]');
  await p.tab.until(`${field}?.value === 'Bo Reyes'`, 'the publisher name in Passkeys');
  await p.tab.evaluate(`(() => { const f = ${field}; f.focus(); f.select(); })()`);
  await p.tab.type('Bo Reyes Press');
  await S.pointerClick(p.tab, q('dialog[data-part="passkeys"] [data-part="publisher-rename-save"]'));
  const renamed = await p.tab.evaluate<{ rpId: string; userId: string; name: string; displayName: string }[]>('window.__renamed');
  check(renamed.length === 1 && renamed[0]!.name === 'Bo Reyes Press' && renamed[0]!.displayName === 'Bo Reyes Press' && renamed[0]!.userId === Buffer.from(onB!.userHandle, 'base64').toString('base64url'), `Rename tells the provider once, for B's passkey by its user handle: ${JSON.stringify(renamed.map((r) => r.name))}`);
  await S.pointerClick(p.tab, q('dialog[data-part="passkeys"] .mp-dialog-close'));

  // Each passkey opens its own account, by the one "Sign in".
  await lock(p.tab);
  await counted(p);
  const inA = await signInOn(p.tab, p.devices.values(), a.device);
  await home(p.tab);
  const readA = await counted(p);
  await row('Log in to a held account', readA, '1, "Sign in"');
  check(inA.page === 'home' && JSON.stringify(await publications(p.tab)) === JSON.stringify(['Field Notes']) && isRead(readA), `A's passkey opens A, with one read (${words(readA)}): ${JSON.stringify(await publications(p.tab))}`);
  const a2 = await publishNew(p, 'A2');
  await row('Publish while the read counts', a2, '1');
  check(isWrite(a2), `A: the first entry after the login is one prompt (${words(a2)})`);
  await lock(p.tab);
  const inB = await signInOn(p.tab, p.devices.values(), b.device);
  await home(p.tab);
  check(inB.page === 'home' && JSON.stringify(await publications(p.tab)) === JSON.stringify(['Harbour Log']), `B's passkey opens B: ${JSON.stringify(await publications(p.tab))}`);
  // The values: each passkey's synthetic blob is its own publisher's (the reads above opened them as such); and two of them.
  const blobs = await p.tab.evaluate<string[]>(`Object.keys(localStorage).filter((k) => k.startsWith('__synthetic_blob:'))`);
  check(blobs.length === 2, `each passkey holds a value of its own: ${blobs.length} values`);
  check(p.tab.problems.length === 0, `no console errors, exceptions or CSP violations${p.tab.problems.length ? `: ${p.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
