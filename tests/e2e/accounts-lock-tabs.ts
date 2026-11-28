// DESIGN 33, journey accounts-lock-tabs (R1, N2): Lock locks the account in every tab of this browser
// that shows it, and only that account. A tab whose passkey prompt is open when the Lock reaches it lets
// the ceremony end, shows its outcome, then reloads into the gate, and so does a script's ceremony, whose
// commit core answers. A tab on another account stays.
// VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts): the open
// prompt is a get() whose answer a test script holds back for a few seconds, as a person who takes
// their time in the sheet does (a virtual device that stops answering never answers a prompt already sent).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-lock-tabs.ts
import { closeAll } from './key-support';
import { GATE, bridgeCall, check, createAccount, promptsOf, publishNew, row, words, home, lock, loggedInto, person, q, secondTab, signInOn, byText, type Person } from './accounts-support';
import { REVIEW } from './bridge';
import * as S from './studio';

const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
/** Holds back the answer of the next get() by `window.__holdNextGet` milliseconds: test-only, installed before the page's scripts. */
const HOLD = `(() => {
  const get = navigator.credentials.get.bind(navigator.credentials);
  navigator.credentials.get = async (options) => {
    const answer = await get(options);
    const hold = globalThis.__holdNextGet || 0;
    globalThis.__holdNextGet = 0;
    if (hold) await new Promise((resolve) => setTimeout(resolve, hold));
    return answer;
  };
})();`;

const opened: Person[] = [];
try {
  const p = await person('P', 9560);
  opened.push(p);
  await S.openGate(p.tab, '/');
  await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await S.writeDraft(p.tab, { title: 'B0', body: 'Before.' });
  await home(p.tab);
  await lock(p.tab);
  const a = await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(p.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  const projectA = await loggedInto(p.tab);

  // Tab 2 and tab 3 on A, tab 4 on B.
  const two = await secondTab(p);
  await S.openGate(two.tab, '/');
  await signInOn(two.tab, two.devices.values(), two.devices.get('A')!);
  const three = await secondTab(p);
  await three.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD });
  await S.openGate(three.tab, '/');
  await signInOn(three.tab, three.devices.values(), three.devices.get('A')!);
  const four = await secondTab(p);
  await S.openGate(four.tab, '/');
  await signInOn(four.tab, four.devices.values(), four.devices.get('B')!);
  check((await loggedInto(two.tab)) === projectA && (await loggedInto(three.tab)) === projectA && (await loggedInto(four.tab)) !== projectA, 'tabs 2 and 3 are on A, tab 4 on B');

  // Tab 3 opens a publish and taps "Sign and publish" with its device not answering: the prompt stays open.
  await home(three.tab);
  await S.newDraft(three.tab);
  await S.writeDraft(three.tab, { title: 'A2 in flight', body: 'Signed while the account locks.' });
  await S.pressPublish(three.tab);
  const sign = byText(PUBLISH, 'Sign and publish');
  await three.tab.until(`${sign} && !${sign}.disabled`, '"Sign and publish" in tab 3', 20_000);
  await three.tab.evaluate('globalThis.__holdNextGet = 6000');
  await S.pointerClick(three.tab, sign);
  await Bun.sleep(300);

  // Lock A in tab 1.
  await lock(p.tab);
  await two.tab.until(`${q(GATE)}`, 'tab 2 to leave for the gate', 20_000);
  check((await loggedInto(two.tab)) === null, 'Lock of A in tab 1 sends tab 2, on A, to the gate');

  await Bun.sleep(2000);
  check(!(await three.tab.evaluate<boolean>(`!!${q(GATE)}`)) && (await three.tab.evaluate<boolean>(`!!${q(PUBLISH)}?.open`)), 'tab 3, whose prompt is open, does not reload while its ceremony runs (N2)');
  check((await loggedInto(four.tab)) !== null && !(await four.tab.evaluate<boolean>(`!!${q(GATE)}`)), 'tab 4, on B, stays');

  // The sheet answers: the ceremony ends, its commit is refused (the Lock ended the session), the outcome shows, then the gate.
  const outcome = q(`${PUBLISH} [data-part="failure"]`);
  const seen: string[] = [];
  for (let i = 0; i < 400 && !(await three.tab.evaluate<boolean>(`!!${q(GATE)}`).catch(() => false)); i++) {
    const text = await three.tab.evaluate<string>(`${q(PUBLISH)}?.innerText.replace(/\s+/g, ' ').trim() ?? ''`).catch(() => '');
    if (text && seen.at(-1) !== text) seen.push(text);
    if (await three.tab.evaluate<boolean>(`!!${outcome}?.textContent.trim()`).catch(() => false)) break;
    await Bun.sleep(50);
  }
  console.log(`     tab 3's publish dialog said, in turn: ${seen.map((t) => JSON.stringify(t.slice(-160))).join(' | ')}`);
  const said = await S.textOf(three.tab, `${PUBLISH} [data-part="failure"]`);
  check(said !== '' && !(await three.tab.evaluate<boolean>(`!!${q(GATE)}`)), `tab 3 shows its ceremony's outcome first: "${said}"`);
  await three.tab.until(`${q(GATE)}`, 'tab 3 to reload into the gate after the outcome', 20_000);
  check((await loggedInto(three.tab)) === null, 'then tab 3 reloads into the gate');
  const published = await (async () => {
    await signInOn(p.tab, p.devices.values(), a.device);
    await home(p.tab);
    return S.homeEditions(p.tab);
  })();
  // The prompt wrote the passkey before its commit was refused (32.8): the next read of A takes what the passkey holds.
  check(published.some((t) => t.includes('A2 in flight')), `the next login to A takes the entry the passkey was written with: ${JSON.stringify(published)}`);
  // Tab 2, sent to the gate by the Lock, comes back to A: one read to look, then one write to publish.
  await lock(p.tab);
  await two.tab.until(`${q(GATE)}`, 'tab 2 on the gate', 20_000);
  await promptsOf(two.tab);
  await signInOn(two.tab, two.devices.values(), two.devices.get('A')!);
  const look = await promptsOf(two.tab);
  await row('A second tab on the account a Lock or a switch left, to look', look, '1');
  const publishing = await publishNew(two, 'A from tab 2');
  await row('A second tab on the account a Lock or a switch left, to publish', [...look, ...publishing], '2, in two taps');
  check(look.length === 1 && look[0]!.read && publishing.length === 1 && publishing[0]!.write, `tab 2 back on A: one read to look, one write to publish (${words(look)}; ${words(publishing)})`);

  // A script's ceremony caught by a Lock (build review 33b F4): tab 5's review is tapped and its prompt is open when tab 2 locks A.
  // The ceremony ends as Studio's own does: its commit goes to core, whose answer the script gets, then the gate.
  const five = await secondTab(p);
  await five.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD });
  await S.openGate(five.tab, '/');
  await signInOn(five.tab, five.devices.values(), five.devices.get('A')!);
  await home(five.tab);
  const publicationA = (await bridgeCall(five.tab, 'publication.list', { projectId: projectA, cursor: null, limit: 10 })).data.items[0].publicationId as string;
  const revision = (await bridgeCall(five.tab, 'publisher.read', { projectId: projectA })).data.projectRevision as number;
  const { draft } = (await bridgeCall(five.tab, 'draft.create', { projectId: projectA, publicationId: publicationA, expectedRevision: revision, title: 'A3 by a script', markdown: 'Signed while the account locks.' })).data;
  const ready = (await bridgeCall(five.tab, 'edition.prepare', { projectId: projectA, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' })).data;
  check(!!ready.ceremony, 'tab 5: a script is handed a ceremony');
  await five.tab.evaluate(`void (window.__commit = null, window.manifest.call({ apiVersion: 1, operation: 'edition.publish', requestId: crypto.randomUUID(), params: ${JSON.stringify({ projectId: projectA, preparationId: ready.preparationId, ceremonyId: ready.ceremony.ceremonyId })} }).then((r) => (window.__commit = r)))`);
  const approve = q(`${REVIEW} [data-part="review-sign"]`);
  await five.tab.until(`${q(REVIEW)}?.open && !${approve}.disabled`, "tab 5: the script's review", 20_000);
  await five.tab.evaluate('globalThis.__holdNextGet = 6000');
  await promptsOf(five.tab);
  await S.pointerClick(five.tab, approve);
  await Bun.sleep(300);
  await lock(two.tab);
  await five.tab.until('window.__commit', "the script's commit to answer", 30_000);
  const answered = await five.tab.evaluate<{ ok: boolean; error?: { code: string; message: string; diagnosticCode?: string } }>('window.__commit');
  // Core refuses it as Studio's own: the Lock ended the session the write was sealed under.
  check(!(await five.tab.evaluate<boolean>(`!!${q(GATE)}`)) && answered.error?.diagnosticCode === 'session-changed', `tab 5: the ceremony whose prompt was open ends at core, not at the locked gate: ${answered.error?.code} ${answered.error?.diagnosticCode}`);
  check((await promptsOf(five.tab)).length === 1, 'tab 5: one prompt, the one tapped before the Lock');
  await five.tab.until(`${q(GATE)}`, 'tab 5 to reload into the gate after the outcome', 20_000);
  check((await loggedInto(five.tab)) === null, 'then tab 5 reloads into the gate');
  for (const t of [two, three, four, five]) t.tab.close();
  check(p.tab.problems.length === 0, `no console errors, exceptions or CSP violations${p.tab.problems.length ? `: ${p.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
