// The measured prompt table (DESIGN 32.19 part 5, 32.21): every row is a real journey through Studio's screens with the prompt
// recorder of prompts.ts, not a computed number. For each row the table lists the prompts in order (`create`, `get+read`, `get+write`,
// `get`, and whether PRF rode the call) and their count, and goes to tests/e2e/out/prompt-table.md.
//
// A "tap" here is one press of one button. The Taps column counts the prompts that followed a tap (prompts.ts `sinceTap`); a prompt chained
// from the tap of the read before it has none. After a page load Publish is two taps, "Check passkey" and then "Sign and publish"
// (MP-PUB-007); Home's "Sign" and "Save", an entry's delete and settings' save are one tap, two prompts (DESIGN 32.18). Rows that need a second
// browser use the SYNTHETIC PRF and the SYNTHETIC large blob (a copied credential carries no PRF secret on the virtual authenticator).
// The first-visit rows run on the device's OWN PRF. The read that lapses without a reload is made by skewing the page's `Date.now`
// by nine hours (a test script installed before the page's own, not a product hook): the session is `READ_CAP_MS` (eight hours) old.
//
// Evidence class: Chromium's virtual authenticator in headless Chromium, the synthetic large blob, the synthetic PRF. A count is the
// calls the page makes, not what a real passkey sheet shows. Nothing here is evidence about Safari, iCloud Keychain or a real provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/prompt-table.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ROWS } from './accounts-support';
import { dirname, join } from 'node:path';
import type { Tab } from './cdp';
import { assertTapped, type Prompt } from './prompts';
import { openLink } from './reader';
import { browser, closeAll, counted, listing, signInAt, syncPasskeys, syncValue, homeReady, type Browser } from './key-support';
import * as S from './studio';

const { check, q, byText, pointerClick, textOf } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const PASSKEYS = 'dialog[data-part="passkeys"]';
const REMOVE = 'dialog[aria-labelledby="mp-remove-title"]';
const OUT = join(dirname(import.meta.path), 'out', 'prompt-table.md');

/** `Date.now` plus `window.__skew`, from before any page script: the session reads its clock from the function it finds at first use. */
const SKEW = `(() => { const real = Date.now.bind(Date); Date.now = () => real() + (globalThis.__skew || 0); })();`;

type Row = { name: string; prompts: Prompt[]; note: string };
/** The prompts a tap started; a chained prompt has no tap of its own. */
const taps = (list: readonly Prompt[]) => list.filter((p) => p.sinceTap !== null).length;
const rows: Row[] = [];
const word = (p: Prompt) => (p.kind === 'create' ? 'create' : `get${p.read ? '+read' : ''}${p.write ? '+write' : ''}`) + (p.prf ? ' (PRF)' : '');
const order = (list: readonly Prompt[]) => (list.length === 0 ? 'none' : list.map(word).join(', '));
/** Records a row from the prompts `b` made since its last count. */
async function record(b: Browser, name: string, note = '', expect?: (list: Prompt[]) => boolean) {
  const list = await counted(b);
  rows.push({ name, prompts: list, note });
  console.log(`     ${list.length} prompts, ${taps(list)} taps | ${name}: ${order(list)}${note ? ` (${note})` : ''}`);
  if (expect) check(expect(list), `${name}: ${order(list)}`);
  return list;
}
const isWrite = (l: Prompt[]) => l.length === 1 && l[0]!.kind === 'get' && l[0]!.write && !l[0]!.read && !l[0]!.prf && l[0]!.allowed === 1;
const isRead = (l: Prompt[]) => l.length === 1 && l[0]!.kind === 'get' && l[0]!.read && !l[0]!.write && l[0]!.prf;
const readThenWrite = (l: Prompt[]) => l.length === 2 && l[0]!.kind === 'get' && l[0]!.read && l[0]!.prf && !l[0]!.write && isWrite([l[1]!]);
/** Publish after a page load: "Check passkey" reads, then "Sign and publish" writes. */
const twoTaps = (l: Prompt[]) => readThenWrite(l) && taps(l) === 2;
/** One tap, two prompts: the read, then the write chained from it. */
const oneTap = (l: Prompt[]) => readThenWrite(l) && taps(l) === 1;

async function waitPublished(tab: Tab) {
  await tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  const failure = await textOf(tab, `${PUBLISH} [data-part="failure"]`);
  if (failure) throw new Error(`FAIL publishing: ${failure}`);
}
/** A new draft published to the publication named `to`, back on home. Prompts: whatever "Sign and publish" makes. */
async function publishTo(b: Browser, to: string, title: string) {
  await S.newDraft(b.tab);
  await S.writeDraft(b.tab, { title, body: `${title}, written in browser ${b.name}.` });
  await S.pressPublish(b.tab);
  await b.tab.until(`${byText(PUBLISH, 'Sign and publish')} || ${byText(PUBLISH, 'Check passkey')}`, 'the publish dialog', 20_000);
  await S.publishToNamed(b.tab, to);
  await Bun.sleep(300);
  await counted(b);
  const first = await b.tab.evaluate<string>(`${q(`${PUBLISH} [data-part="sign"]`)}.textContent.trim()`);
  // After a page load, or once the read no longer counts, no review can be prepared: "Check passkey" is the read, then the review shows.
  if (first === 'Check passkey') await S.pressStage(b.tab, 'Check passkey');
  await S.pressStage(b.tab, 'Sign and publish');
  await waitPublished(b.tab);
  await S.closePublish(b.tab);
  return first;
}
const section = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === ${JSON.stringify(name)})`;
const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(${JSON.stringify(` · ${title}`)}))`;
const stubClipboard = (tab: Tab) => tab.evaluate(`(() => { window.__copied = []; navigator.clipboard.writeText = (text) => (window.__copied.push(text), Promise.resolve()); })()`);


/**
 * Adds a second passkey from `b`'s Passkeys dialog on a second virtual device, each step answered by the device that holds the passkey it
 * names (Chromium's virtual devices answer one at a time). The "Save to new passkey" step is given up once: the dialog is closed and opened
 * again, as a person who left it, and the add ends with the "Save" beside the new passkey. Returns every prompt of the add, those of that last tap alone, and the device switch.
 */
async function addSecondPasskey(b: Browser, between?: (answeredBy: (who: string) => Promise<void>) => Promise<void>) {
  const second = (await b.tab.send('WebAuthn.addVirtualAuthenticator', { options: { ...S.authenticatorOptions(), transport: 'usb' } })).authenticatorId as string;
  const answeredBy = async (who: string) => {
    for (const id of [b.authenticatorId, second]) await b.tab.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: id, enabled: id === who });
  };
  await pointerClick(b.tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
  const add = q(`${PASSKEYS} [data-part="add-passkey"]`);
  await b.tab.until(`${add} && !${add}.disabled`, 'Add a passkey, once the list is read', 20_000);
  await counted(b);
  await pointerClick(b.tab, add);
  const PROMPT = q(`${PASSKEYS} [data-part="passkey-prompt"]`);
  const steps: string[] = [];
  let all: Prompt[] = [];
  let save: Prompt[] = [];
  for (let i = 0; i < 7; i++) {
    await b.tab.until(`${PROMPT} || ${q(`${PASSKEYS} [data-tone="success"]`)} || ${q(`${PASSKEYS} [role="alert"]`)}`, 'the next prompt or the end', 20_000);
    if (!(await b.tab.evaluate<boolean>(`!!${PROMPT}`))) break;
    const label = await textOf(b.tab, `${PASSKEYS} [data-part="passkey-prompt"]`);
    await b.tab.until(`!${PROMPT}.disabled`, `"${label}" enabled`, 20_000);
    if (label === 'Save to new passkey' && !steps.includes('closed')) {
      steps.push('closed');
      await pointerClick(b.tab, q(`${PASSKEYS} .mp-dialog-close`));
      await b.tab.until(`!${q(PASSKEYS)}.open`, 'the dialog to close');
      all = [...all, ...(await counted(b))];
      // `between` runs while the add waits for its save: what it does is its own row, not the add's.
      if (between) {
        await answeredBy(b.authenticatorId);
        await between(answeredBy);
        await counted(b);
      }
      await pointerClick(b.tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
      // Opened again, the unfinished add is the "Save" beside the new passkey, with "Passkey added. Save to store your publications on it."
      const beside = q(`${PASSKEYS} [data-part="passkey-save"]`);
      await b.tab.until(`${beside} && !${beside}.disabled`, '"Save" beside the new passkey', 20_000).catch(async (e: Error) => {
        throw new Error(`${e.message}: ${await textOf(b.tab, PASSKEYS)}`);
      });
      await answeredBy(second);
      await counted(b);
      await pointerClick(b.tab, beside);
      await b.tab.until(`!${beside}`, 'the save to the new passkey', 20_000);
      await Bun.sleep(800);
      save = await counted(b);
      all = [...all, ...save];
      steps.push('Save');
      break;
    }
    await answeredBy(label === 'Approve' ? b.authenticatorId : second);
    await counted(b);
    await pointerClick(b.tab, PROMPT);
    await b.tab.until(`!${q(PROMPT)}?.disabled || ${q(`${PASSKEYS} [data-tone="success"]`)}`, 'the step to finish', 20_000).catch(() => {});
    await Bun.sleep(800);
    const made = await counted(b);
    if (label === 'Save to new passkey') save = made;
    all = [...all, ...made];
    steps.push(label);
  }
  check(steps.join('|') === 'Create passkey|Confirm|Approve|closed|Save', `${b.name}: the add runs its steps, the last as "Save" beside the new passkey once the dialog is opened again: ${steps.join(' | ')}`);
  await b.tab.until(`${q(`${PASSKEYS} [data-tone="success"]`)}`, 'Passkey added.', 20_000);
  return { all, save, answeredBy, second, PROMPT };
}

/**
 * DESIGN 33.10's rows for several accounts, as the accounts journeys measured them (accounts-support.ts `row`), which run
 * before this file in `test:e2e`. Each is the same recorder's count on a browser that holds two or three accounts.
 */
function accountRows(): string[] {
  if (!existsSync(ROWS)) return ['Several accounts (DESIGN 33.10): no accounts journey has run.', ''];
  const measured = JSON.parse(readFileSync(ROWS, 'utf8')) as { path: string; prompts: Prompt[]; designed: string; note: string }[];
  return [
    '## Several accounts in one browser (DESIGN 33.10)',
    '',
    'Measured by the accounts journeys (`tests/e2e/accounts-*.ts`), each passkey on a virtual device of its own, with the synthetic PRF and large blob. "In two taps" is a login, then the act.',
    '',
    '| Path | Prompts, in order | Count | Taps | DESIGN 33.10 | Note |',
    '| --- | --- | --- | --- | --- | --- |',
    ...measured.map((r) => `| ${r.path} | ${order(r.prompts)} | ${r.prompts.length} | ${taps(r.prompts)} | ${r.designed} | ${r.note} |`),
    '',
  ];
}

const opened: Browser[] = [];
try {
  // ---- First visits, on the device's own PRF (no synthetic PRF in these two browsers) ----
  const X = await browser('X', 9890, { synthetic: false });
  opened.push(X);
  await S.openGate(X.tab, '/');
  await counted(X);
  await S.enter(X.tab, { publication: 'Zine' });
  await S.writeDraft(X.tab, { title: 'X1', body: 'First issue.' });
  await S.publish(X.tab);
  await S.closePublish(X.tab);
  await record(X, 'First visit through the first entry (Chromium PRF at creation)', '', (l) => l.length === 2 && l[0]!.kind === 'create' && l[0]!.prf && isWrite(l.slice(1)));
  await S.openGate(X.tab, '/');
  await S.newDraft(X.tab);
  await S.writeDraft(X.tab, { title: 'X2', body: 'After a reload.' });
  await S.publish(X.tab);
  await S.closePublish(X.tab);
  await record(X, 'Later entry after a page reload (device PRF)', 'two taps: "Check passkey" reads, "Sign and publish" writes', twoTaps);
  X.tab.close();

  const Y = await browser('Y', 9891, { prf: 'read-first', synthetic: false });
  opened.push(Y);
  await S.openGate(Y.tab, '/');
  await counted(Y);
  await S.enter(Y.tab, { publication: 'Zine' });
  await S.writeDraft(Y.tab, { title: 'Y1', body: 'First issue.' });
  await S.publish(Y.tab);
  await S.closePublish(Y.tab);
  await record(Y, 'First visit through the first entry (creation returns no PRF result)', 'no key from the creation, so Publish opens on "Check passkey": the read, then "Sign and publish"', (l) => taps(l) === 3 && l.length === 3 && l[0]!.kind === 'create' && l[0]!.prf && l[1]!.read && l[1]!.prf && isWrite(l.slice(2)));
  Y.tab.close();

  // ---- One publisher across browsers, on the synthetic PRF ----
  const A = await browser('A', 9892);
  opened.push(A);
  await A.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SKEW });
  await S.openGate(A.tab, '/');
  await S.enter(A.tab, { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'First.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  await counted(A);

  await publishTo(A, 'Zine', 'Z2');
  await record(A, 'A later entry, the key in this tab', '', isWrite);
  await S.openGate(A.tab, '/');
  await publishTo(A, 'Zine', 'Z3');
  await record(A, 'A later entry after a page reload', 'two taps: "Check passkey" reads, "Sign and publish" writes', twoTaps);
  await S.workFor(A.tab, 9 * 3600 * 1000);
  const lapsedButton = await publishTo(A, 'Zine', 'Z4');
  await record(A, 'A later entry after the read lapsed, no reload, Publish opened after the lapse', `the page clock skewed by 9 hours: the read is older than 8 hours (READ_CAP_MS); the dialog opened on "${lapsedButton}", so two taps`, (l) => lapsedButton === 'Check passkey' && twoTaps(l));
  await publishTo(A, 'Zine', 'Z5');
  await record(A, 'The entry after that (the lapsed read was read again)', '', isWrite);
  // The review open, then the read lapses: the review is what the new preparation signs, so one tap reads and publishes (MP-PUB-007).
  await S.newDraft(A.tab);
  await S.writeDraft(A.tab, { title: 'Z6', body: 'Z6, written in browser A.' });
  await S.pressPublish(A.tab);
  await A.tab.until(`${byText(PUBLISH, 'Sign and publish')} && !${byText(PUBLISH, 'Sign and publish')}.disabled`, 'the review, ready', 20_000);
  await Bun.sleep(300);
  await counted(A);
  await S.workFor(A.tab, 18 * 3600 * 1000);
  await S.pressStage(A.tab, 'Sign and publish');
  await waitPublished(A.tab);
  await S.closePublish(A.tab);
  await record(A, 'A later entry after the read lapsed with the review open', 'the clock skewed 9 more hours after the review showed: one tap, the read and then the write chained from it', oneTap);

  // A new browser lists every entry, then shares, then publishes.
  const B = await browser('B', 9893);
  opened.push(B);
  await syncPasskeys(A, B);
  await S.openGate(B.tab, '/');
  await syncValue(A, B);
  await counted(B);
  const signed = await signInAt(B);
  check(signed.page === 'home', 'B signs in');
  await record(B, 'A new browser, to list every entry', `lists ${JSON.stringify(await listing(B.tab))}`, (l) => isRead(l) && l[0]!.allowed === 0);
  await stubClipboard(B.tab);
  const copy = (title: string) => `${row(title)}?.querySelector('[data-part="copy-link"]')`;
  for (const title of ['Z1', 'Z2']) {
    await B.tab.until(`${copy(title)} && !${copy(title)}.disabled && !${copy(title)}.hasAttribute('data-sign')`, `${title}: Copy link`, 20_000);
    await pointerClick(B.tab, copy(title));
  }
  await B.tab.until('window.__copied.length === 2', 'two links copied');
  await record(B, 'Share from the new browser: older entries', 'Copy link on two entries whose head carries a proof', (l) => l.length === 0);
  await B.tab.until(`${copy('Z6')}?.hasAttribute('data-sign') && !${copy('Z6')}.disabled`, 'Z6: Copy link prepared to sign', 20_000);
  await pointerClick(B.tab, copy('Z6'));
  await B.tab.until(`${homeReady} && ${copy('Z6')} && !${copy('Z6')}.hasAttribute('data-sign')`, 'Z6 signed', 20_000);
  await record(B, 'Share from the new browser: the entry published last elsewhere, its first tap', 'signs the head and writes under the key the sign-in derived; the next tap copies with none', isWrite);
  await publishTo(B, 'Zine', 'B1');
  await record(B, "A new browser's first publish after its sign-in", '', isWrite);

  // B opened afresh, a returning browser: its session storage is gone (as when the browser was closed), so the gate asks to unlock.
  await B.tab.evaluate('sessionStorage.clear()');
  await S.openGate(B.tab, '/');
  check((await B.tab.evaluate<string | null>(`document.querySelector('[data-part="gate"]')?.dataset.gate ?? null`)) === 'locked', 'B opened afresh: the gate asks to unlock');
  await S.enter(B.tab);
  if ((await S.studioPage(B.tab)) === 'writing') await S.goHome(B.tab);
  await B.tab.until(homeReady, 'B home', 20_000);
  const unlocked = await counted(B);
  await publishTo(B, 'Zine', 'B2');
  const afreshB = [...unlocked, ...(await counted(B))];
  rows.push({ name: 'Browser opened afresh, a returning browser: Sign in, then publish', prompts: afreshB, note: 'the browser\'s session storage cleared and the page loaded again; "Sign in" reads any passkey, so Publish is one prompt' });
  console.log(`     ${afreshB.length} prompts, ${taps(afreshB)} taps | Browser opened afresh, a returning browser: ${order(afreshB)}`);
  check(readThenWrite(afreshB) && taps(afreshB) === 2, `a returning browser opened afresh: Sign in reads, Publish writes (${order(afreshB)})`);

  // A browser opened afresh: the passkey is on its device and the passkey holds no value (the provider's sync brought the credential only).
  const N = await browser('N', 9895);
  opened.push(N);
  await syncPasskeys(A, N);
  await S.openGate(N.tab, '/');
  await counted(N);
  const afresh = await signInAt(N);
  check(afresh.page === 'naming', `N: a passkey that holds no value goes on to name the first publication (${afresh.page})`);
  await S.nameFirst(N.tab, 'Afresh');
  await S.writeDraft(N.tab, { title: 'N0', body: 'First issue in a browser opened afresh.' });
  await S.publish(N.tab);
  await S.closePublish(N.tab);
  await record(N, 'Browser opened afresh, a new browser with the passkey and no value (recovery), through its first entry', `the sign-in (a read, then ${afresh.confirms} confirm step${afresh.confirms === 1 ? '' : 's'}) and the publish`);

  // A second publication, rename, delete.
  await S.newPublication(A.tab, { name: 'Notes' });
  await publishTo(A, 'Notes', 'N1');
  await record(A, "A second publication's first entry", '', isWrite);

  const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
  const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);
  await pointerClick(A.tab, `${section('Notes')}.querySelector('[data-part="settings"]')`);
  await A.tab.until(`${q(SETTINGS)}.open && ${q(`${SETTINGS} [data-part="name"]`)} && ${saveStep} && !${saveStep}.disabled`, 'settings, with its read prepared', 20_000);
  await A.tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await A.tab.type('Notes renamed');
  await counted(A);
  await pointerClick(A.tab, saveStep);
  await A.tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the read', 20_000);
  await pointerClick(A.tab, signStep);
  await A.tab.until(`!${q(SETTINGS)}.open && ${section('Notes renamed')} && ${homeReady}`, 'the rename', 20_000);
  await record(A, 'Rename', 'two taps: "Save" reads, "Sign" signs and writes', (l) => l.length === 2 && isRead([l[0]!]) && isWrite([l[1]!]) && taps(l) === 2);

  await A.tab.evaluate(`${row('Z2')}.scrollIntoView({ block: 'center' })`);
  await counted(A);
  await S.deleteEntry(A.tab, row('Z2'));
  await A.tab.until(`!${row('Z2')} && ${homeReady}`, 'the entry gone', 20_000);
  await record(A, 'Delete an entry, the key in this tab', '', isWrite);
  await S.openGate(A.tab, '/');
  await A.tab.until(homeReady, 'home', 20_000);
  await A.tab.evaluate(`${row('Z3')}.scrollIntoView({ block: 'center' })`);
  await S.askDeleteEntry(A.tab, row('Z3'));
  await counted(A);
  await pointerClick(A.tab, S.deleteConfirm(row('Z3')));
  await A.tab.until(`!${row('Z3')} && ${homeReady}`, 'the entry gone after a reload', 20_000);
  await record(A, 'Delete an entry after a page reload', 'one tap: the read, then the write chained from it', oneTap);

  await pointerClick(A.tab, `${section('Notes renamed')}.querySelector('[data-part="settings"]')`);
  await A.tab.until(`${q(`${SETTINGS} [data-part="delete-publication"]`)}`, 'settings');
  await pointerClick(A.tab, q(`${SETTINGS} [data-part="delete-publication"]`));
  const confirmDelete = q(`${SETTINGS} [data-part="delete-publication-confirm"]`);
  await A.tab.until(`${confirmDelete} && !${confirmDelete}.disabled`, 'the delete prompt prepared', 20_000);
  await counted(A);
  await pointerClick(A.tab, confirmDelete);
  await A.tab.until(`!${section('Notes renamed')} && ${homeReady}`, 'the publication gone', 20_000);
  await record(A, 'Delete a publication', '', isWrite);

  const save = q('[data-part="save"]');
  await A.tab.until(`${save} && !${save}.disabled`, '"Save" after deleting a publication', 20_000);
  await counted(A);
  await pointerClick(A.tab, save);
  await A.tab.until(`!${save} && ${homeReady}`, 'saved', 20_000);
  await record(A, '"Save" on home', 'it shows after a publication is deleted', isWrite);

  await S.lockStudio(A.tab);
  await counted(A);
  await S.enter(A.tab);
  if ((await S.studioPage(A.tab)) === 'writing') await S.goHome(A.tab);
  await A.tab.until(homeReady, 'home', 20_000);
  await record(A, 'Log in to a held account: "Sign in" (DESIGN 33.10)', 'one read with no allow list (R3)', (l) => isRead(l) && l[0]!.allowed === 0);

  // ---- A second passkey, on a second virtual device ----
  const added = await addSecondPasskey(A);
  rows.push({ name: "The Passkeys dialog's \"Save\" beside a new passkey whose add was left before its save (the creation returned the key)", prompts: added.save, note: 'the dialog closed at "Save to new passkey" and opened again; this tab holds the new passkey\'s key from its creation' });
  console.log(`     ${added.save.length} | The Passkeys dialog's "Save": ${order(added.save)}`);
  rows.push({ name: 'Adding a second passkey (the creation returned the key)', prompts: added.all, note: 'four taps, one prompt each: create, confirm, approve, then the "Save" beside the new passkey' });
  console.log(`     ${added.all.length} | Adding a second passkey: ${order(added.all)}`);
  check(added.all.length === 4 && taps(added.all) === 4, `adding a second passkey is 4 prompts (${order(added.all)})`);
  const { answeredBy, PROMPT } = added;

  // Retire the second passkey (the one this browser does not use).
  const keyOf = await A.tab.evaluate<string[]>(`[...document.querySelectorAll('${PASSKEYS} [data-part="passkey"]')].map((r) => r.dataset.keyId + (r.textContent.includes('This browser') ? ':mine' : ''))`);
  const other = keyOf.find((k) => !k.endsWith(':mine'))!;
  await pointerClick(A.tab, `[...document.querySelectorAll('${PASSKEYS} [data-part="passkey"]')].find((r) => r.dataset.keyId === ${JSON.stringify(other)}).querySelector('button')`);
  await A.tab.until(`${q(`${PASSKEYS} [data-part="confirm-remove"]`)}`, 'the confirmation');
  await counted(A);
  await answeredBy(A.authenticatorId);
  await pointerClick(A.tab, q(`${PASSKEYS} [data-part="confirm-remove"]`));
  await A.tab.until(`${PROMPT}`, 'the approval', 20_000).catch(async (e: Error) => { throw new Error(`${e.message}: ${await textOf(A.tab, PASSKEYS)} | prompts ${order(await counted(A))}`); });
  await answeredBy(A.authenticatorId);
  await pointerClick(A.tab, PROMPT);
  await A.tab.until(`${q(`${PASSKEYS} [data-tone="success"]`)}?.textContent.trim() === 'Passkey removed.' || ${q(`${PASSKEYS} [role="alert"]`)}`, 'the removal', 20_000);
  await record(A, 'Retiring a passkey this browser does not use', 'the confirm\'s "Remove", then "Approve" by the passkey that stays; a read of it comes first when this tab holds no key for it', (l) => l.length >= 1 && l.length <= 2 && taps(l) === l.length);
  await pointerClick(A.tab, q(`${PASSKEYS} .mp-dialog-close`));
  await answeredBy(A.authenticatorId);

  // ---- Delete account, in a browser of its own, then "Remove from this browser" in A ----
  await pointerClick(A.tab, q(`${S.ACCOUNT} [data-part="remove-from-browser"]`));
  await A.tab.until(`${q(REMOVE)}?.open`, 'the removal dialog');
  await counted(A);
  await pointerClick(A.tab, q(`${REMOVE} [data-part="remove"]`));
  await A.tab.until(`${q('[data-part="gate"]')}?.dataset.gate === 'new'`, 'the gate after removal', 20_000);
  await record(A, 'Remove from this browser', '', (l) => l.length === 0);

  // The same add where the second passkey's creation returns no key: "Save to new passkey" reads first, from the same tap.
  // The same add left before its save, and an entry published with the passkey this browser signs with before it is finished.
  const V = await browser('V', 9897);
  opened.push(V);
  await S.openGate(V.tab, '/');
  await S.enter(V.tab, { publication: 'Zine' });
  await S.writeDraft(V.tab, { title: 'V1', body: 'First issue.' });
  await S.publish(V.tab);
  await S.closePublish(V.tab);
  const addedV = await addSecondPasskey(V, async () => {
    await publishTo(V, 'Zine', 'V2');
    await record(V, 'A later entry while a second passkey waits for its save', 'published with the passkey this browser signs with; the new passkey\'s copy now lacks it', (l) => l.length >= 1 && l.at(-1)!.write);
  });
  rows.push({ name: "The Passkeys dialog's \"Save\" beside a passkey that went stale after publishing with another (the creation returned the key)", prompts: addedV.save, note: 'the add was left at "Save to new passkey", an entry was published with the passkey this browser signs with, and the dialog opened again' });
  console.log(`     ${addedV.save.length} | The Passkeys dialog's "Save" beside the stale passkey: ${order(addedV.save)}`);
  check(readThenWrite(addedV.save) && taps(addedV.save) === 1, `the Passkeys dialog's "Save" beside the stale passkey is one tap, a read then a write (${order(addedV.save)})`);
  V.tab.close();

  const W = await browser('W', 9896, { prf: 'read-first', atCreation: false });
  opened.push(W);
  await S.openGate(W.tab, '/');
  await S.enter(W.tab, { publication: 'Zine' });
  await S.writeDraft(W.tab, { title: 'W1', body: 'First issue.' });
  await S.publish(W.tab);
  await S.closePublish(W.tab);
  const addedW = await addSecondPasskey(W);
  rows.push({ name: "The Passkeys dialog's \"Save\" beside a new passkey whose add was left before its save (the creation returned no key)", prompts: addedW.save, note: 'the same tap as above; this tab holds no key for the new passkey, so the save reads it first' });
  console.log(`     ${addedW.save.length} | The Passkeys dialog's "Save", no creation key: ${order(addedW.save)}`);
  rows.push({ name: 'Adding a second passkey (the creation returned no key)', prompts: addedW.all, note: 'create, confirm, approve, then the save to the new passkey with its read' });
  console.log(`     ${addedW.all.length} | Adding a second passkey, no creation key: ${order(addedW.all)}`);

  // Retire the passkey W uses: the one that stays approves, and W signs with it from then on.
  const mine = (await W.tab.evaluate<string[]>(`[...document.querySelectorAll('${PASSKEYS} [data-part="passkey"]')].map((r) => r.dataset.keyId + (r.textContent.includes('This browser') ? ':mine' : ''))`)).find((k) => k.endsWith(':mine'))!.slice(0, -':mine'.length);
  await pointerClick(W.tab, `[...document.querySelectorAll('${PASSKEYS} [data-part="passkey"]')].find((r) => r.dataset.keyId === ${JSON.stringify(mine)}).querySelector('button:not([data-part="passkey-save"])')`);
  await W.tab.until(`${q(`${PASSKEYS} [data-part="confirm-remove"]`)}`, 'the confirmation');
  await counted(W);
  await addedW.answeredBy(addedW.second);
  await pointerClick(W.tab, q(`${PASSKEYS} [data-part="confirm-remove"]`));
  for (let i = 0; i < 3; i++) {
    await W.tab.until(`${addedW.PROMPT} || ${q(`${PASSKEYS} [data-tone="success"]`)}?.textContent.trim() === 'Passkey removed.' || ${q(`${PASSKEYS} [role="alert"]`)}`, 'the next step of the removal', 20_000);
    if (!(await W.tab.evaluate<boolean>(`!!${addedW.PROMPT}`))) break;
    await W.tab.until(`!${addedW.PROMPT}.disabled`, 'the step enabled', 20_000);
    await pointerClick(W.tab, addedW.PROMPT);
    await Bun.sleep(800);
  }
  const removedLine = await textOf(W.tab, `${PASSKEYS} [data-tone="success"], ${PASSKEYS} [role="alert"]`);
  check(removedLine.startsWith('Passkey removed.'), `W: the passkey this browser used is removed: "${removedLine}"`);
  await record(W, 'Retiring the passkey this browser uses', 'the confirm, then the approval by the passkey that stays', (l) => l.length >= 1);
  await pointerClick(W.tab, q(`${PASSKEYS} .mp-dialog-close`));
  await publishTo(W, 'Zine', 'W2');
  await record(W, 'The next entry, with the passkey that stayed', 'this browser signs with the passkey that stayed', (l) => l.length >= 1 && l.at(-1)!.write);

  const Z = await browser('Z', 9894);
  opened.push(Z);
  await S.openGate(Z.tab, '/');
  await S.enter(Z.tab, { publication: 'Zine' });
  await S.writeDraft(Z.tab, { title: 'D1', body: 'To be deleted with the account.' });
  await S.publish(Z.tab);
  await S.closePublish(Z.tab);
  await S.goHome(Z.tab).catch(() => {});
  await Z.tab.until(homeReady, 'home', 20_000);
  await pointerClick(Z.tab, q(`${S.ACCOUNT} [data-part="delete-account"]`));
  const CONFIRM = 'dialog[aria-labelledby="mp-delete-account-title"] [data-part="delete-account-confirm"]';
  await Z.tab.until(`${q(CONFIRM)} && !${q(CONFIRM)}.disabled`, 'Delete account prepared', 20_000);
  await counted(Z);
  await pointerClick(Z.tab, q(CONFIRM));
  await Z.tab.until(`${q('[data-part="gate"]')}?.dataset.gate === 'new'`, 'the gate after Delete account', 20_000);
  await record(Z, 'Delete account', 'one call that signs the close and reads the value, with no PRF', (l) => l.length === 1 && l[0]!.kind === 'get' && l[0]!.read && !l[0]!.prf);

  // Every prompt follows a tap within 50 ms, except one that runs chained from the tap of the read before it (sinceTap null), which must follow a read.
  for (const b of opened) {
    assertTapped(b.all.filter((p) => p.sinceTap !== null));
    b.all.forEach((p, i) => check(p.sinceTap !== null || (i > 0 && b.all[i - 1]!.read), `${b.name}: prompt ${i + 1} (${word(p)}) has a tap, or follows a read from the same tap`));
  }
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);

  const table = [
    '# Prompts, measured (DESIGN 32.21)',
    '',
    'Measured in `tests/e2e/prompt-table.ts` with the recorder of `tests/e2e/prompts.ts`, in headless Chromium against a Worker built from the checkout. VIRTUAL AUTHENTICATOR evidence: the synthetic large blob, the synthetic PRF where a credential is copied between browsers, the device\'s own PRF for the two first-visit rows. A count is the `navigator.credentials` calls the page makes, not what a real passkey sheet shows. Nothing here is evidence about Safari, iCloud Keychain or a real provider.',
    '',
    '`create` is a `create()`, `get+read` a `get()` that reads the value, `get+write` a `get()` that writes it, `get` a `get()` that does neither (it signs). `(PRF)` marks a call that asked the PRF.',
    '',
    '`Taps` counts the prompts a tap started (a prompt chained from the read before it, in the same tap, has none); a tap that made no prompt (opening a confirm) is not counted.',
    '',
    '| Journey | Prompts, in order | Count | Taps | Note |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${r.name} | ${order(r.prompts)} | ${r.prompts.length} | ${taps(r.prompts)} | ${r.note} |`),
    '',
    ...accountRows(),
  ].join('\n');
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, table);
  console.log(`prompt-table: ${rows.length} rows written to ${OUT}`);
} finally {
  closeAll(opened);
}
