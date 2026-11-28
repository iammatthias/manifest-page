// DESIGN 33, journey accounts-fork (33.3 step 4; build review 33b F3): a passkey whose value names a held
// publisher with a longer key history that forked from the one held here is refused before the read
// keeps anything. Browser W holds A and adds Y there (A: epoch 0, then Y). Browser W2 takes A from its
// value and adds X, then X2 (A: epoch 0, X, X2), and X2 holds that history. X2 reaches W, and a second
// tab there signs in with it while tab 1 works in A. The login is refused at one prompt, and W's storage
// is as it was: no pin, verdict, capacity or large-blob record for X2, and tab 1's session of A stays.
// VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-fork.ts
import type { Tab } from './cdp';
import { closeAll } from './key-support';
import { GATE, answeredBy, bridgeCall, carry, check, createAccount, deviceOf, home, loggedInto, person, promptsOf, q, secondTab, sessionRecords, signInOn, textOf, words, type Person } from './accounts-support';
import * as S from './studio';

const PASSKEYS = 'dialog[data-part="passkeys"]';

/** Adds passkey `x` to the account open in `p` through the Passkeys dialog, approved by passkey `a`. */
async function addPasskey(p: Person, a: string, x: string) {
  await home(p.tab);
  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
  const add = q(`${PASSKEYS} [data-part="add-passkey"]`);
  await p.tab.until(`${add} && !${add}.disabled`, 'Add a passkey');
  await S.pointerClick(p.tab, add);
  const naming = q(`${PASSKEYS} [data-part="publisher-naming"] [data-part="publisher-name"]`);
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
  check((await textOf(p.tab, `${PASSKEYS} [data-tone="success"]`)).startsWith('Passkey added'), `${p.name}: a passkey is added to A`);
  await S.pointerClick(p.tab, q(`${PASSKEYS} .mp-dialog-close`));
}

/** Every key and value of a storage, but the test's own (`__`): what Studio keeps there, unfiltered. */
const everything = (tab: Tab, storage: 'localStorage' | 'sessionStorage') =>
  tab.evaluate<string>(`JSON.stringify(Object.keys(${storage}).filter((k) => !k.startsWith('__')).sort().map((k) => [k, ${storage}.getItem(k)]))`);

const opened: Person[] = [];
try {
  const W = await person('W', 9590);
  const W2 = await person('W2', 9591);
  opened.push(W, W2);
  await S.openGate(W.tab, '/');
  const a = await createAccount(W, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(W.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(W.tab);
  await S.closePublish(W.tab);
  const projectA = (await loggedInto(W.tab))!;

  // W2: A from its value, then X and X2 added there; X2's value holds epoch 0, X and X2.
  await S.openGate(W2.tab, '/');
  const a2 = await deviceOf(W2, 'A');
  await carry(W.tab, a.device, W2.tab, a2, { value: true });
  await signInOn(W2.tab, W2.devices.values(), a2);
  await addPasskey(W2, a2, await deviceOf(W2, 'X'));
  const x2 = await deviceOf(W2, 'X2');
  await addPasskey(W2, a2, x2);

  // W: Y added here, so A in W (epoch 0, Y) and A in X2's value (epoch 0, X, X2) forked after epoch 0.
  await addPasskey(W, a.device, await deviceOf(W, 'Y'));
  await home(W.tab);
  check((await bridgeCall(W.tab, 'publisher.read', { projectId: projectA })).data.selectedAuthorityChain.length === 2, "W: A's history here is epoch 0, then Y");
  await carry(W2.tab, x2, W.tab, await deviceOf(W, 'X2'), { value: true });

  // A second tab in W signs in with X2, while tab 1 works in A.
  const t = await secondTab(W);
  await S.openGate(t.tab, '/');
  const sessions = await sessionRecords(W.tab);
  const [local, tabSession] = [await everything(W.tab, 'localStorage'), await everything(t.tab, 'sessionStorage')];
  check(Object.keys(sessions).includes(projectA), "tab 1's session of A is stored");
  await promptsOf(t.tab);
  const refused = await signInOn(t.tab, t.devices.values(), t.devices.get('X2')!);
  const prompts = await promptsOf(t.tab);
  check(refused.page === 'gate' && refused.alert === 'This passkey cannot sign in here. Use another of your passkeys.' && prompts.length === 1 && (await loggedInto(t.tab)) === null, `X2 is refused at one prompt (${words(prompts)}): "${refused.alert}"`);
  await Bun.sleep(1000);
  check(JSON.stringify(await sessionRecords(W.tab)) === JSON.stringify(sessions), "the refused login leaves tab 1's session of A");
  check((await everything(W.tab, 'localStorage')) === local, 'and writes nothing to localStorage: no pin, capacity or large-blob record for X2');
  check((await everything(t.tab, 'sessionStorage')) === tabSession, "and nothing to the login tab's sessionStorage: no verdict for X2");
  t.tab.close();
  check(!(await W.tab.evaluate<boolean>(`!!${q(GATE)}`)), 'tab 1 stays in A');
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
