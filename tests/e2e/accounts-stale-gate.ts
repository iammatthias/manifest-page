// DESIGN 33, journey accounts-stale-gate (33.4, H1; build review 33b F2): a gate that loaded while the
// browser held nothing learns when another tab adds an account. A backup waiting there goes, with its
// line, and Restore goes with it. A tab that missed the other tab's message finds the account at its
// own login, and the file goes then: it never merges into an account the browser held before that
// login. Browser W makes A and backs it up with a draft A's passkey does not carry. In browser P, two
// tabs on the empty gate choose that file; a third tab adds A from its passkey's value. Browser D
// restores a backup with drafts only, which waits for nothing. VIRTUAL
// AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts). The tab that
// misses the message is a test script installed before the page's own, which drops what the store's
// channel delivers there; it is not a product hook.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-stale-gate.ts
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeBase64Url } from '../../packages/protocol/src';
import { backup } from '../../packages/core/test/custody-world';
import { world } from '../../packages/core/test/harness';
import type { Tab } from './cdp';
import { closeAll, homeReady } from './key-support';
import { GATE, answeredBy, bridgeCall, carry, check, createAccount, deviceOf, home, loggedInto, person, q, secondTab, signInOn, textOf, type Person } from './accounts-support';
import * as S from './studio';

const RESTORE = 'dialog[aria-labelledby="mp-restore-title"]';
const NOT_RESTORED = 'The backup was not restored. Choose it again.';
/** The store's channel delivers nothing in this tab, as in a tab that missed another tab's message. */
const DEAF = `(() => {
  const Real = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = class extends Real {
    constructor(name) {
      super(name);
      if (name === 'manifest-studio-changes') Object.defineProperty(this, 'onmessage', { get: () => null, set: () => {} });
    }
  };
})();`;

async function chooseFile(tab: Tab, path: string, waits = true) {
  await S.pointerClick(tab, q(`${GATE} [data-part="gate-restore"]`));
  const { root } = await tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
  await tab.send('DOM.setFileInputFiles', { nodeId, files: [path] });
  await tab.until(`${q(RESTORE)}?.open`, 'the restore dialog');
  await S.pointerClick(tab, q(`${RESTORE} [data-part="restore"]`));
  if (waits) await tab.until(q('[data-part="backup-waiting"]'), 'the chosen backup to wait', 20_000);
}

/** A backup with drafts only, as the command-line client or an older build makes one: no publisher. */
async function draftsOnly(): Promise<string> {
  const w = await world({ format: 2 });
  const made = await w.store.createProject('');
  if (made.kind !== 'ok') throw new Error('the project was not made');
  const projectId = made.value.id;
  await w.data('draft.create', { projectId, publicationId: null, expectedRevision: made.value.revision, title: 'Only drafts', markdown: 'A draft with no publisher.' });
  const path = join(mkdtempSync(join(tmpdir(), 'manifest-drafts-only-')), 'drafts.manifest-project');
  writeFileSync(path, decodeBase64Url((await backup(w, projectId)).bytes));
  return path;
}

const gateOf = (tab: Tab) =>
  tab.evaluate<{ kind: string | null; waiting: boolean; restore: boolean; removeAll: boolean; status: string }>(
    `({ kind: ${q(GATE)}?.dataset.gate ?? null, waiting: !!${q('[data-part="backup-waiting"]')}, restore: !!${q(`${GATE} [data-part="gate-restore"]`)}, removeAll: !!${q(`${GATE} [data-part="remove-from-gate"]`)}, status: ${q('[data-part="gate-status"]')}?.textContent.trim() ?? '' })`,
  );

const opened: Person[] = [];
try {
  const W = await person('W', 9586);
  const P = await person('P', 9585);
  const D = await person('D', 9587);
  opened.push(W, P, D);

  // A backup with drafts only names no publisher, so no login decides it: on the gate that holds nothing it is restored at
  // once, and the account made next takes its drafts (DESIGN 33.16).
  await S.openGate(D.tab, '/');
  await chooseFile(D.tab, await draftsOnly(), false);
  await D.tab.until(`${q(`${GATE} [role="alert"]`)}?.textContent.includes('only drafts')`, 'the line for a backup with drafts only', 20_000);
  check(!(await gateOf(D.tab)).waiting, `D: a backup with drafts only does not wait: "${await textOf(D.tab, `${GATE} [role="alert"]`)}"`);
  await answeredBy(D.tab, D.devices.values(), await deviceOf(D, 'A'));
  await S.createPasskey(D.tab, 'Di Lane');
  const naming = q('[data-part="name-publication"] input');
  await D.tab.until(naming, 'the naming screen', 30_000);
  await D.tab.evaluate(`${naming}.focus()`);
  await D.tab.type('Notes');
  await S.pointerClick(D.tab, S.byText('[data-part="name-publication"]', 'Continue'));
  // It holds drafts already, so Studio opens on home, not on a new draft.
  await D.tab.until(`${homeReady} || ${q('.ProseMirror')}`, 'Studio after the name', 30_000);
  await home(D.tab);
  check((await S.homeDrafts(D.tab)).includes('Only drafts'), 'D: the account made next takes its drafts');

  // W: A publishes, so its passkey holds A's value, then a draft the value does not carry, and A's backup.
  await S.openGate(W.tab, '/');
  const a = await createAccount(W, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(W.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(W.tab);
  await S.closePublish(W.tab);
  await home(W.tab);
  await S.newDraft(W.tab);
  await S.writeDraft(W.tab, { title: 'From the file', body: 'Only the backup carries this draft.' });
  await home(W.tab);
  const projectW = (await loggedInto(W.tab))!;
  const { projectRevision } = (await bridgeCall(W.tab, 'publisher.read', { projectId: projectW })).data;
  const exported = await bridgeCall(W.tab, 'project.export', { projectId: projectW, expectedRevision: projectRevision });
  check(exported.ok, "W: A's backup is exported");
  const path = join(mkdtempSync(join(tmpdir(), 'manifest-stale-gate-')), 'a.manifest-project');
  writeFileSync(path, decodeBase64Url(exported.data.bytes as string));

  // P: tab 1 and tab 3 load the gate while P holds nothing, and each chooses A's backup, which waits.
  await deviceOf(P, 'A');
  const deaf = await secondTab(P);
  await deaf.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: DEAF });
  await S.openGate(P.tab, '/');
  await S.openGate(deaf.tab, '/');
  await chooseFile(P.tab, path);
  await chooseFile(deaf.tab, path);
  check((await gateOf(P.tab)).waiting && (await gateOf(deaf.tab)).waiting, 'P: in tabs 1 and 3, on the gate that holds nothing, the backup waits for a login');

  // Tab 2 adds A from its passkey's value.
  const two = await secondTab(P);
  await S.openGate(two.tab, '/');
  await carry(W.tab, a.device, two.tab, two.devices.get('A')!, { value: true });
  await signInOn(two.tab, two.devices.values(), two.devices.get('A')!);
  await home(two.tab);
  check((await loggedInto(two.tab)) !== null && !(await S.homeDrafts(two.tab)).includes('From the file'), 'P: tab 2 adds A from its passkey, without the draft only the backup carries');

  // Tab 1 hears it: the gate holds an account now. The file goes, with its line, and Restore goes with it.
  await P.tab.until(`${q(GATE)}?.dataset.gate === 'locked'`, 'tab 1 to learn that P holds an account', 20_000);
  const one = await gateOf(P.tab);
  check(!one.waiting && one.status === NOT_RESTORED, `tab 1: the waiting backup goes, with its line: "${one.status}"`);
  check(!one.restore && one.removeAll, 'tab 1: Restore a backup goes too, as on any gate that holds an account');

  // Tab 3 missed the message and still shows the file waiting. Its login with A's passkey finds A held: the file goes, and A opens without it.
  check((await gateOf(deaf.tab)).waiting, 'tab 3, which missed the message, still shows the backup waiting');
  await carry(W.tab, a.device, deaf.tab, deaf.devices.get('A')!, { value: true });
  await signInOn(deaf.tab, deaf.devices.values(), deaf.devices.get('A')!);
  await home(deaf.tab);
  const drafts = await S.homeDrafts(deaf.tab);
  const note = await textOf(deaf.tab, '[data-part="home-note"]');
  check((await loggedInto(deaf.tab)) !== null && !drafts.includes('From the file') && note === NOT_RESTORED, `tab 3: A opens, the backup chosen before A was held does not merge into it, and home says so (drafts ${JSON.stringify(drafts)}; home says "${note}")`);
  for (const t of [two, deaf]) t.tab.close();
  check(P.tab.problems.length === 0, `P: no console errors, exceptions or CSP violations${P.tab.problems.length ? `: ${P.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
