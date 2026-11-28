// Three paths of "One tap, two prompts" (DESIGN 32.18; 32.20 C9) that no other journey reaches, through Studio's screens:
//
//   1. Publish's chain after the read lapsed with the review still open. The page's clock is skewed by nine hours after the review
//      is shown (a test script installed before the page's own, as in prompt-table.ts): the read is older than READ_CAP_MS. The
//      review on the screen is what the new preparation signs, so one tap on "Sign and publish" reads and then writes (MP-PUB-007).
//      The tap's own pointerdown notices the lapse and ends the session; the tap must still run.
//   2. The retry after a commit refused once the write was asked. A test script makes the IndexedDB put of the publish's receipt
//      throw a quota error once, so core answers `signed-uncommitted` after the passkey was written. The dialog says so and offers
//      "Try again"; the write ended the session (DESIGN 32.8, 32.16), so the retry is "Check passkey" (the read), which brings this
//      browser's own entry back from the passkey: the card says "Published", and since its signature was not kept here, home's
//      "Copy link" signs it (one prompt) and copies its link.
//   2b. The same refusal when the passkey answered that it wrote nothing (a test script leaves the write out and answers
//      `written: false`): "Signed, but not saved in this browser. Try again.", the passkey keeps what it held, and the retry is
//      "Check passkey", then "Sign and publish".
//   3. "Continue" in a publication's settings: after "Save" (the read) the read lapses, "Sign" reads again and its chained write is
//      refused twice before any sheet (a test script rejects the next two writes at once, as an engine that refuses a second prompt
//      with no tap does). Settings shows "Continue", whose tap is the write.
//   4. A rename while home shows "Save" (a publication was deleted): the read of settings' "Save" makes home list again, and
//      home's "Save" can sign the waiting rename in the slot the dialog's "Sign" holds. A second later "Sign" is still enabled,
//      and its tap signs the rename (defect 1: home took the dialog's prompt away, "A script on this page changed this.").
//
// Evidence class: Chromium's virtual authenticator, the SYNTHETIC large blob and the SYNTHETIC PRF; the lapse, the refused commit and
// the refused second prompts are test scripts in the page, not a real clock, a full disk or Safari's prompt rule.
//
//   BASE_PORT=... CDP_PORT_OFFSET=... CHROME_PATH=... bun tests/e2e/chain-paths.ts
import { browser, closeAll, counted, homeReady, passkeyHolds, type Browser } from './key-support';
import type { Prompt } from './prompts';
import * as S from './studio';

const { check, q, byText, pointerClick, textOf } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
/** `Date.now` plus `window.__skew`, from before any page script. */
const SKEW = `(() => { const real = Date.now.bind(Date); Date.now = () => real() + (globalThis.__skew || 0); })();`;
/** Once `__failCommit` is set, the next put into the publish receipts' store throws a quota error. */
const FAIL_COMMIT = `(() => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { if (globalThis.__failCommit && this.name === 'headReceipts') { globalThis.__failCommit = false; throw new DOMException('quota', 'QuotaExceededError'); } return put.apply(this, a); }; })();`;
/** While `__unwritten` is set, a get() that writes is made without its write and answers `written: false`, as a passkey that refused it. */
const UNWRITTEN = `(() => { const get = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = async (options) => { const blob = options?.publicKey?.extensions?.largeBlob; if (!globalThis.__unwritten || !blob || !('write' in blob)) return get(options); globalThis.__unwritten = false; const { largeBlob: _, ...extensions } = options.publicKey.extensions; const got = await get({ ...options, publicKey: { ...options.publicKey, extensions } }); const results = got.getClientExtensionResults(); got.getClientExtensionResults = () => ({ ...results, largeBlob: { written: false } }); return got; }; })();`;
/** While `__refuseWrites` is above 0, a get() that writes is rejected at once, before the prompt recorder sees it. */
const REFUSE_WRITES = `(() => { const get = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = (options) => { if (globalThis.__refuseWrites > 0 && options?.publicKey?.extensions?.largeBlob && 'write' in options.publicKey.extensions.largeBlob) { globalThis.__refuseWrites--; return Promise.reject(new DOMException('refused', 'NotAllowedError')); } return get(options); }; })();`;

const isRead = (p: Prompt | undefined) => !!p && p.kind === 'get' && p.read && p.prf && !p.write;
const isWrite = (p: Prompt | undefined) => !!p && p.kind === 'get' && p.write && !p.read && !p.prf;
const taps = (l: readonly Prompt[]) => l.filter((p) => p.sinceTap !== null).length;
const describe = (l: readonly Prompt[]) => l.map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}${p.sinceTap === null ? ' (chained)' : ''}`).join(', ') || 'none';

async function firstEntry(b: Browser) {
  await S.openGate(b.tab, '/');
  await S.enter(b.tab, { publication: 'Zine' });
  await S.writeDraft(b.tab, { title: 'Z1', body: 'First.' });
  await S.publish(b.tab);
  await S.closePublish(b.tab);
  await counted(b);
}
/** A new draft, Publish open with its review and "Sign and publish" enabled. */
async function reviewOpen(b: Browser, title: string) {
  await S.newDraft(b.tab);
  await S.writeDraft(b.tab, { title, body: `${title}, written here.` });
  await S.pressPublish(b.tab);
  const sign = byText(PUBLISH, 'Sign and publish');
  await b.tab.until(`${sign} && !${sign}.disabled`, `${title}: "Sign and publish"`, 20_000);
  await Bun.sleep(300);
  return sign;
}
const published = (b: Browser) => b.tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'the published card', 30_000);

const opened: Browser[] = [];
try {
  console.log('== 1. Publish after the read lapsed, the review open');
  const A = await browser('A', 9840);
  opened.push(A);
  await A.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SKEW });
  await firstEntry(A);
  const sign = await reviewOpen(A, 'Z2');
  await S.workFor(A.tab, 9 * 3600 * 1000);
  await pointerClick(A.tab, sign);
  await published(A);
  check((await textOf(A.tab, `${PUBLISH} .mp-dialog-title`)) === 'Published', `A: one tap published Z2: ${await textOf(A.tab, `${PUBLISH} .mp-dialog-title`)}`);
  const lapsed = await counted(A);
  check(lapsed.length === 2 && isRead(lapsed[0]) && isWrite(lapsed[1]) && taps(lapsed) === 1, `A: one tap, two prompts: the read, then the write chained from it (${describe(lapsed)})`);
  await S.closePublish(A.tab);

  console.log('== 2. A commit refused after the write was asked, then Try again');
  const B = await browser('B', 9841);
  opened.push(B);
  await B.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: FAIL_COMMIT });
  await firstEntry(B);
  const signB = await reviewOpen(B, 'Z2');
  await B.tab.evaluate(`globalThis.__failCommit = true`);
  await pointerClick(B.tab, signB);
  const retry = byText(PUBLISH, 'Try again');
  await B.tab.until(`${retry}`, '"Try again"', 20_000);
  const line = await textOf(B.tab, `${PUBLISH} .mp-dialog-body`);
  check(line.includes('Not published, but the passkey was written. Try again.'), `B: the refusal says the passkey was written: "${line}"`);
  const refused = await counted(B);
  check(refused.length === 1 && isWrite(refused[0]), `B: the tap made its one prompt, the write (${describe(refused)})`);
  await pointerClick(B.tab, retry);
  const check2 = byText(PUBLISH, 'Check passkey');
  await B.tab.until(`${check2} && !${check2}.disabled`, '"Check passkey": the refused commit ended the session', 20_000);
  check((await counted(B)).length === 0, 'B: "Try again" makes no prompt');
  await pointerClick(B.tab, check2);
  await published(B);
  const read = await counted(B);
  check(read.length === 1 && isRead(read[0]), `B: "Check passkey" is the read alone (${describe(read)})`);
  const card = await textOf(B.tab, `${PUBLISH} .mp-dialog-body`);
  check((await textOf(B.tab, `${PUBLISH} .mp-dialog-title`)) === 'Published' && card.includes('No. 2') && card.includes('Not signed here. Copy link on home signs it first.') && !card.includes('too long'), `B: the read brought this browser's entry back, and the card says its link needs home's Copy link: "${card}"`);
  await S.closePublish(B.tab);
  await B.tab.evaluate(`(() => { window.__copied = []; navigator.clipboard.writeText = (text) => (window.__copied.push(text), Promise.resolve()); })()`);
  const copy = `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(' · Z2'))?.querySelector('[data-part="copy-link"]')`;
  await B.tab.until(`${copy} && ${copy}.hasAttribute('data-sign') && !${copy}.disabled`, 'Z2: Copy link prepared to sign', 20_000);
  await pointerClick(B.tab, copy);
  await B.tab.until(`${homeReady} && ${copy} && !${copy}.hasAttribute('data-sign')`, 'Z2 signed', 20_000);
  const signedB = await counted(B);
  check(signedB.length === 1 && isWrite(signedB[0]) && taps(signedB) === 1, `B: home's Copy link signs it with one prompt (${describe(signedB)})`);
  await pointerClick(B.tab, copy);
  await B.tab.until('window.__copied.length === 1', 'the link copied');
  check((await counted(B)).length === 0 && (await B.tab.evaluate<string>('window.__copied[0]')).includes('#'), 'B: the next tap copies the link with no prompt');

  console.log('== 2b. The same refusal, the passkey answering that it wrote nothing');
  const D = await browser('D', 9843);
  opened.push(D);
  await D.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: FAIL_COMMIT });
  await D.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: UNWRITTEN });
  await firstEntry(D);
  const signD = await reviewOpen(D, 'Z2');
  const heldD = await passkeyHolds(D);
  await D.tab.evaluate(`globalThis.__failCommit = true; globalThis.__unwritten = true`);
  await pointerClick(D.tab, signD);
  await D.tab.until(`${retry}`, '"Try again"', 20_000);
  const lineD = await textOf(D.tab, `${PUBLISH} .mp-dialog-body`);
  check(lineD.includes('Signed, but not saved in this browser. Try again.') && (await passkeyHolds(D)) === heldD, `D: the refusal says it was signed and not saved, and the passkey kept what it held: "${lineD}"`);
  await counted(D);
  await pointerClick(D.tab, retry);
  await D.tab.until(`${check2} && !${check2}.disabled`, '"Check passkey" after the retry', 20_000);
  await pointerClick(D.tab, check2);
  const signAgain = byText(PUBLISH, 'Sign and publish');
  await D.tab.until(`${signAgain} && !${signAgain}.disabled`, '"Sign and publish" after the read', 20_000);
  await pointerClick(D.tab, signAgain);
  await published(D);
  const retried = await counted(D);
  check((await textOf(D.tab, `${PUBLISH} .mp-dialog-body`)).includes('No. 2') && retried.length === 2 && isRead(retried[0]) && isWrite(retried[1]) && taps(retried) === 2, `D: the retry reads, then signs and writes No. 2 (${describe(retried)})`);
  await S.closePublish(D.tab);

  console.log('== 3. "Continue" in settings: the chained write refused twice before any sheet');
  const C = await browser('C', 9842);
  opened.push(C);
  await C.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SKEW });
  await C.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: REFUSE_WRITES });
  await firstEntry(C);
  await pointerClick(C.tab, `[...document.querySelectorAll('[data-part="publication"]')][0].querySelector('[data-part="settings"]')`);
  const save = q(`${SETTINGS} [data-part="settings-save"]`);
  const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);
  await C.tab.until(`${q(SETTINGS)}.open && ${save} && !${save}.disabled`, 'settings, with its read prepared', 20_000);
  await C.tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await C.tab.type('Zine renamed');
  await pointerClick(C.tab, save);
  await C.tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the read', 20_000);
  await counted(C);
  await S.workFor(C.tab, 9 * 3600 * 1000);
  await C.tab.evaluate(`globalThis.__refuseWrites = 2`);
  await pointerClick(C.tab, signStep);
  const go = q(`${SETTINGS} [data-part="continue"]`);
  await C.tab.until(`${go}`, '"Continue"', 20_000);
  const before = await counted(C);
  check(before.length === 1 && isRead(before[0]) && (await C.tab.evaluate<number>('globalThis.__refuseWrites')) === 0, `C: "Sign" read the passkey; its write was refused twice before any sheet, and settings shows "Continue" (${describe(before)})`);
  await pointerClick(C.tab, go);
  await C.tab.until(`!${q(SETTINGS)}.open && [...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].some((e) => e.textContent.trim() === 'Zine renamed') && ${homeReady}`, 'the rename signed', 20_000);
  const after = await counted(C);
  check(after.length === 1 && isWrite(after[0]) && taps(after) === 1, `C: "Continue" is one tap, the write (${describe(after)})`);

  console.log('== 4. A rename while home shows "Save"');
  const R = await browser('R', 9844);
  opened.push(R);
  await firstEntry(R);
  const section = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === ${JSON.stringify(name)})`;
  await S.newPublication(R.tab, { name: 'Notes' });
  await S.newDraft(R.tab);
  await S.writeDraft(R.tab, { title: 'N1', body: 'N1.' });
  await S.pressPublish(R.tab);
  await R.tab.until(`${byText(PUBLISH, 'Sign and publish')}`, 'the publish dialog', 20_000);
  await S.publishToNamed(R.tab, 'Notes');
  await Bun.sleep(300);
  await S.publish(R.tab);
  await S.closePublish(R.tab);
  await pointerClick(R.tab, `${section('Notes')}.querySelector('[data-part="settings"]')`);
  await R.tab.until(`${q(`${SETTINGS} [data-part="delete-publication"]`)}`, 'the settings');
  await pointerClick(R.tab, q(`${SETTINGS} [data-part="delete-publication"]`));
  const closeNotes = q(`${SETTINGS} [data-part="delete-publication-confirm"]`);
  await R.tab.until(`${closeNotes} && !${closeNotes}.disabled`, 'the delete prepared', 20_000);
  await pointerClick(R.tab, closeNotes);
  const homeSave = q('[data-part="save"]');
  await R.tab.until(`!${section('Notes')} && ${homeReady} && ${homeSave} && !${homeSave}.disabled`, 'home with "Save"', 20_000);
  await pointerClick(R.tab, `${section('Zine')}.querySelector('[data-part="settings"]')`);
  const saveR = q(`${SETTINGS} [data-part="settings-save"]`);
  const signR = q(`${SETTINGS} [data-part="settings-sign"]`);
  await R.tab.until(`${q(SETTINGS)}.open && ${saveR} && !${saveR}.disabled`, 'settings, with its read prepared', 20_000);
  await R.tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await R.tab.type('Hill Notes');
  await counted(R);
  await pointerClick(R.tab, saveR);
  await R.tab.until(`${signR} && !${signR}.disabled`, '"Sign" after the read', 20_000);
  await Bun.sleep(1500);
  const after1s = await textOf(R.tab, SETTINGS);
  check(!(await R.tab.evaluate<boolean>(`${signR}.disabled`)) && !after1s.includes('A script on this page'), `R: a second and a half after "Save", "Sign" is still enabled: "${after1s}"`);
  await pointerClick(R.tab, signR);
  await R.tab.until(`!${q(SETTINGS)}.open && ${section('Hill Notes')} && ${homeReady}`, 'the rename signed', 20_000);
  const renamed = await counted(R);
  check(renamed.length === 2 && isRead(renamed[0]) && isWrite(renamed[1]) && taps(renamed) === 2, `R: "Save" read, "Sign" signed and wrote (${describe(renamed)})`);

  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
  console.log('chain-paths: passed (virtual authenticator, synthetic large blob and PRF, test scripts for the clock, the commit and the refusals)');
} finally {
  closeAll(opened);
}
