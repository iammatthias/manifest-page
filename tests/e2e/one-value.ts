// One identity passkey signs every publication and its one stored value holds them all (DESIGN 27),
// through Studio's screens on a Worker (BASE_PORT). Every prompt is counted (prompts.ts) and must
// follow its tap within 50 ms (assertTapped):
//
//   1. First visit through the first published entry: 2 prompts (create, then a get that writes and
//      allows 1 credential). A later entry: 1. A second publication through its first entry: 1. A
//      third publication through its first entry: 1.
//   2. A new browser (the script copies the value as the provider's sync), three publications with
//      entries: 1 prompt (a get that reads and allows any passkey) to home listing every entry, with
//      no waiting "Sign". Copying the link of every entry whose publication has its proof takes no
//      prompt, and each link opens verified in the reader. Counted apart: the publication published
//      last elsewhere (27.4) has no proof in the value, so its first share-button tap is 1 prompt
//      (a get that writes, 1 credential) and the copy that follows is none.
//   3. 27.7's two-browser journey, steps 1 to 6: two browsers write to different publications without
//      reading each other, then read; neither loses an entry; home shows "Save" where 27.7 says so;
//      then both publish to one publication and both entries survive the fork.
//   4. Deleting an entry (1 prompt, after the confirm, that signs the deletion and writes; a
//      cancelled prompt leaves the entry; nothing waits for "Save"), a publication (1 prompt that signs its closing and
//      writes, 27.16; a stale value from the other browser does not bring it back) and a draft. A
//      rename: 2 prompts, each behind its own tap ("Save" reads the passkey, "Sign" signs and writes).
//   5. Two browsers rename one publication without reading each other: the browser whose rename lost
//      keeps its name and shows "Sign again" (1 prompt), and the other then takes that name.
//
// Across every browser: no get() allows more than one credential with a write, and none reads and writes.
//
// Evidence class: Chromium's virtual authenticator (CDP WebAuthn) with the SYNTHETIC large blob of
// large-blob.ts standing in for a synced provider; the script is the sync (it copies credentials and
// values between browsers). Prompt counts are the calls the page makes, not what a real passkey sheet
// shows. Nothing here is evidence about Safari, iCloud Keychain or a real passkey.
//
//   BASE_PORT=8951 CDP_PORT_OFFSET=951 CHROME_PATH=... bun tests/e2e/one-value.ts
import { launch, type Tab } from './cdp';
import { assertTapped, clearPrompts, countPrompts, prompts, type Prompt } from './prompts';
import { putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { syntheticPrf } from './synthetic-prf';
import { openLink } from './reader';
import * as S from './studio';

const { q, check, pointerClick, byText, textOf } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = '[data-part="settings-page"]';
const CONFIRM_DELETE = 'dialog[aria-labelledby="mp-delete-publication-title"]';
const GATE = '[data-part="gate"]';
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;

type Browser = { name: string; tab: Tab; authenticatorId: string; all: Prompt[] };
type Credential = { credentialId: string; userHandle: string };

async function browser(name: string, port: number): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  // A copied credential carries no PRF secret on the virtual authenticator, so every browser here uses the SYNTHETIC PRF (synthetic-prf.ts).
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  const { authenticatorId } = await S.withPasskey(tab);
  return { name, tab, authenticatorId, all: [] };
}

const describe = (list: readonly Prompt[]) => list.map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}/${p.allowed}`).join(', ') || 'none';
const isWrite = (list: readonly Prompt[]) => list.length === 1 && list[0]!.kind === 'get' && list[0]!.write && !list[0]!.read && list[0]!.allowed === 1;

/** The prompts since the last count, kept for the journey-wide shape check, then cleared. */
async function counted(b: Browser): Promise<Prompt[]> {
  const list = await prompts(b.tab);
  b.all.push(...list);
  await clearPrompts(b.tab);
  return list;
}

async function waitPublished(tab: Tab) {
  await tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  const failure = await textOf(tab, `${PUBLISH} [data-part="failure"]`);
  if (failure) throw new Error(`FAIL publishing: ${failure}`);
}

/** Publishes a new draft to the publication named `to` (Publish lists it by name), and returns to home. */
async function publishTo(b: Browser, to: string, title: string) {
  await S.newDraft(b.tab);
  await S.writeDraft(b.tab, { title, body: `${title}, written in browser ${b.name}.` });
  await S.pressPublish(b.tab);
  await b.tab.until(`${byText(PUBLISH, 'Sign and publish')}`, 'the publish dialog', 20_000);
  await S.publishToNamed(b.tab, to);
  await Bun.sleep(300);
  await S.pressStage(b.tab, 'Sign and publish');
  await waitPublished(b.tab);
  await S.closePublish(b.tab);
}

/** A new publication from home with its first entry. */
async function newPublication(b: Browser, name: string, title: string) {
  await S.newPublication(b.tab, { name });
  await publishTo(b, name, title);
}

/** Every entry home lists, by publication name. */
const listing = (tab: Tab) =>
  tab.evaluate<Record<string, string[]>>(`Object.fromEntries([...document.querySelectorAll('[data-part="publication"]')].map((p) => [p.querySelector('.mp-pub-name').textContent.trim(), [...p.querySelectorAll('[data-part="edition"] .mp-list-title')].map((e) => e.textContent.replace(/^No\\. \\d+ · /, '').trim()).sort()]).sort(([a], [b]) => (a < b ? -1 : 1)))`);
const section = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === ${JSON.stringify(name)})`;
const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(${JSON.stringify(` · ${title}`)}))`;

/** The provider's sync: `from`'s passkeys appear on `to`'s device. */
async function syncPasskeys(from: Browser, to: Browser) {
  const { credentials } = await from.tab.send('WebAuthn.getCredentials', { authenticatorId: from.authenticatorId });
  for (const credential of credentials as Credential[]) await to.tab.send('WebAuthn.addCredential', { authenticatorId: to.authenticatorId, credential });
}

/** The provider's sync of the value: `from`'s synthetic values replace `to`'s. */
async function syncValue(from: Browser, to: Browser) {
  if (!(await to.tab.evaluate<boolean>(`location.hostname.startsWith('studio.')`))) await S.openGate(to.tab, '/');
  await putSyntheticValues(to.tab, await syntheticValues(from.tab));
}

/** What the synthetic passkey holds, as one string: it changes exactly when a prompt writes. */
const passkeyHolds = async (b: Browser) => JSON.stringify(await syntheticValues(b.tab));

/** Lock, then Unlock: one read of the passkey. Returns that prompt. */
async function relock(b: Browser) {
  await S.lockStudio(b.tab);
  await counted(b);
  await S.enter(b.tab);
  if ((await S.studioPage(b.tab)) === 'writing') await S.goHome(b.tab);
  await b.tab.until(homeReady, `${b.name} home`, 20_000);
  const list = await counted(b);
  check(list.length === 1 && list[0]!.kind === 'get' && list[0]!.read && !list[0]!.write, `${b.name}: Unlock is one read (${describe(list)})`);
  assertTapped(list);
}

/** Stubs the clipboard so a copy can be read back. */
const stubClipboard = (tab: Tab) => tab.evaluate(`(() => { window.__copied = []; navigator.clipboard.writeText = (text) => (window.__copied.push(text), Promise.resolve()); })()`);
const copiedLinks = (tab: Tab) => tab.evaluate<string[]>('window.__copied');

const opened: Browser[] = [];
try {
  // ---- 1. First visit, later entries, more publications ----
  const A = await browser('A', 9720);
  opened.push(A);
  check((await S.openGate(A.tab, '/')) === 'gate' && (await S.gateShown(A.tab)) === 'new', 'A: a fresh browser shows the first-visit gate');
  await clearPrompts(A.tab);
  await S.createPasskey(A.tab);
  await S.nameFirst(A.tab, 'Zine');
  await S.writeDraft(A.tab, { title: 'Z1', body: 'The first entry of Zine.' });
  await S.pressPublish(A.tab);
  check(!(await textOf(A.tab, PUBLISH)).includes('Step') && !(await A.tab.evaluate<boolean>(`!!${byText(PUBLISH, 'Create passkey')}`)), 'the publish dialog has no steps and no "Create passkey"');
  await S.pressStage(A.tab, 'Sign and publish');
  await waitPublished(A.tab);
  await S.closePublish(A.tab);
  let list = await counted(A);
  check(list.length === 2 && list[0]!.kind === 'create' && isWrite(list.slice(1)), `first visit through the first published entry: 2 prompts (${describe(list)})`);
  assertTapped(list);
  check((await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials.length === 1, 'the device holds one passkey');

  await publishTo(A, 'Zine', 'Z2');
  list = await counted(A);
  check(isWrite(list), `a later entry: 1 prompt (${describe(list)})`);
  assertTapped(list);

  await newPublication(A, 'Notes', 'N1');
  list = await counted(A);
  check(isWrite(list), `a second publication through its first entry: 1 prompt (${describe(list)})`);
  assertTapped(list);

  await newPublication(A, 'Diary', 'D1');
  list = await counted(A);
  check(isWrite(list), `a third publication through its first entry: 1 prompt (${describe(list)})`);
  assertTapped(list);

  // ---- 2. A new browser ----
  const B = await browser('B', 9721);
  opened.push(B);
  await syncPasskeys(A, B);
  check((await S.openGate(B.tab, '/')) === 'gate', 'B: the first-visit gate');
  await syncValue(A, B);
  await clearPrompts(B.tab);
  await pointerClick(B.tab, q(`${GATE} [data-part="use-existing"]`));
  await B.tab.until(`${homeReady} || ${q(`${GATE} [role="alert"]`)}`, 'B: home after sign-in', 20_000);
  const gateLine = await textOf(B.tab, `${GATE} [role="alert"]`);
  if (gateLine) throw new Error(`FAIL B sign-in: ${gateLine}`);
  list = await counted(B);
  check(list.length === 1 && list[0]!.kind === 'get' && list[0]!.read && !list[0]!.write && list[0]!.allowed === 0, `a new browser, three publications: 1 prompt to home (${describe(list)})`);
  assertTapped(list);
  const onB = await listing(B.tab);
  check(JSON.stringify(onB) === JSON.stringify({ Diary: ['D1'], Notes: ['N1'], Zine: ['Z1', 'Z2'] }), `B lists every entry: ${JSON.stringify(onB)}`);
  check(!(await B.tab.evaluate<boolean>(`!!${q('[data-part="passkey-action"]')} || !!${q('[data-part="save"]')} || !!${q('[data-part="publication-unlock"]')}`)), 'B shows no waiting "Sign", no "Save" and no "Unlock"');
  const signedOf = (name: string) => B.tab.evaluate<string>(`${section(name)}.dataset.signed`);
  check((await signedOf('Zine')) === 'true' && (await signedOf('Notes')) === 'true' && (await signedOf('Diary')) === 'false', 'Zine and Notes have their proofs from the value; Diary, published last on A, does not (27.4)');

  await stubClipboard(B.tab);
  for (const title of ['Z1', 'Z2', 'N1']) {
    const copy = `${row(title)}.querySelector('[data-part="copy-link"]')`;
    await B.tab.until(`${copy} && !${copy}.disabled && !${copy}.hasAttribute('data-sign')`, `${title}: Copy link`, 20_000);
    await pointerClick(B.tab, copy);
  }
  await B.tab.until('window.__copied.length === 3', 'three copied links');
  const links = await copiedLinks(B.tab);
  list = await counted(B);
  check(list.length === 0, `copying the links of Zine's and Notes' entries takes no prompt (${describe(list)})`);

  // DESIGN 32.4 and 32.19 part 4: Diary's head arrived vouched by the passkey that was read, so it is signed state here and a
  // backup carries it (as unsigned input: a file carries no vouch). Before 32.19 it arrived unsigned and Back up refused it.
  const backUp = async () => {
    await pointerClick(B.tab, q('[data-part="account"]'));
    await B.tab.until(`${q('#mp-account-menu')}?.matches(':popover-open')`, 'the account menu');
    await pointerClick(B.tab, q('#mp-account-menu [data-part="back-up"]'));
  };
  await backUp();
  await B.tab.until(`${q('[data-part="home-note"]')}?.textContent.startsWith('Saved ') || ${q('[data-part="home-problem"]')}`, 'the backup', 20_000);
  check(!(await B.tab.evaluate<boolean>(`!!${q('[data-part="home-problem"]')}`)), `Back up saves with Diary's head vouched, before it is signed: "${await textOf(B.tab, '[data-part="home-note"]')}"`);
  check((await counted(B)).length === 0, 'that backup makes no prompt');

  // The last-published publication, counted apart: its first share-button tap signs its head.
  const diaryCopy = `${row('D1')}.querySelector('[data-part="copy-link"]')`;
  await B.tab.until(`${diaryCopy}?.hasAttribute('data-sign') && !${diaryCopy}.disabled`, 'D1: Copy link prepared to sign', 20_000);
  await pointerClick(B.tab, diaryCopy);
  await B.tab.until(`${section('Diary')}.dataset.signed === 'true' && ${homeReady}`, 'Diary signed', 20_000);
  list = await counted(B);
  check(isWrite(list), `the first tap on Diary's Copy link: 1 prompt (${describe(list)})`);
  assertTapped(list);
  check((await B.tab.evaluate<string[]>('window.__copied')).length === 3, 'that tap signed and did not copy');
  await B.tab.until(`${diaryCopy} && !${diaryCopy}.hasAttribute('data-sign') && !${diaryCopy}.disabled`, 'D1: Copy link', 20_000);
  await stubClipboard(B.tab);
  await pointerClick(B.tab, diaryCopy);
  await B.tab.until('window.__copied.length === 1', 'the Diary link copied');
  links.push(...(await copiedLinks(B.tab)));
  list = await counted(B);
  check(list.length === 0, `the second tap copies with no prompt (${describe(list)})`);
  await backUp();
  await B.tab.until(`${q('[data-part="home-note"]')}?.textContent.startsWith('Saved ')`, 'the backup saved', 20_000);
  check(!(await B.tab.evaluate<boolean>(`!!${q('[data-part="home-problem"]')}`)) && (await counted(B)).length === 0, `once Diary is signed, Back up saves: "${await textOf(B.tab, '[data-part="home-note"]')}"`);
  for (const [i, link] of links.entries()) {
    const read = await openLink(B.tab, link);
    check(read.state === 'verified', `${['Z1', 'Z2', 'N1', 'D1'][i]}: the link copied on B opens verified in the reader ("${read.status}")`);
  }
  await S.openGate(B.tab, '/');
  await B.tab.until(homeReady, 'B home again', 20_000);
  check((await counted(B)).length === 0, 'back to Studio in the same session: no prompt');

  // ---- 3. 27.7: two browsers and one value ----
  const P = await browser('P', 9722);
  const Q = await browser('Q', 9723);
  opened.push(P, Q);
  check((await S.openGate(P.tab, '/')) === 'gate' && (await S.enter(P.tab, { publication: 'Zine' })) === 'writing', 'P makes its passkey and names its publication');
  await S.writeDraft(P.tab, { title: 'A1', body: 'A1 from P.' });
  await S.pressPublish(P.tab);
  await S.pressStage(P.tab, 'Sign and publish');
  await waitPublished(P.tab);
  await S.closePublish(P.tab);
  await newPublication(P, 'Notes', 'A2');
  await counted(P);
  // Step 1: Q signs in with one prompt and lists both.
  await syncPasskeys(P, Q);
  await S.openGate(Q.tab, '/');
  await syncValue(P, Q);
  await clearPrompts(Q.tab);
  check((await S.enter(Q.tab, { signIn: true })) === 'home', 'Q signs in');
  list = await counted(Q);
  check(list.length === 1 && list[0]!.read, `27.7 step 1: Q signs in with one prompt (${describe(list)})`);
  check(JSON.stringify(await listing(Q.tab)) === JSON.stringify({ Notes: ['A2'], Zine: ['A1'] }), `27.7 step 1: Q lists both: ${JSON.stringify(await listing(Q.tab))}`);
  // Step 2: P publishes A3 to Zine; nothing is copied to Q.
  await publishTo(P, 'Zine', 'A3');
  check(isWrite(await counted(P)), '27.7 step 2: P publishes A3 with one prompt');
  // Step 3: Q, without reading, publishes B1 to Notes; Q's value replaces P's.
  await publishTo(Q, 'Notes', 'B1');
  check(isWrite(await counted(Q)), '27.7 step 3: Q publishes B1 with one prompt');
  await syncValue(Q, P);
  // Step 4: P unlocks with one read: nothing is lost, and "Save" shows (the passkey lacks A3).
  await relock(P);
  check(JSON.stringify(await listing(P.tab)) === JSON.stringify({ Notes: ['A2', 'B1'], Zine: ['A1', 'A3'] }), `27.7 step 4: P lists A1 and A3 in Zine, A2 and B1 in Notes: ${JSON.stringify(await listing(P.tab))}`);
  await P.tab.until(`${q('[data-part="save"]')} && !${q('[data-part="save"]')}.disabled`, '27.7 step 4: "Save" on P', 20_000);
  check((await textOf(P.tab, '[data-part="save"]')) === 'Save', '27.7 step 4: home shows "Save"');
  await publishTo(P, 'Zine', 'A4');
  check(isWrite(await counted(P)), '27.7 step 4: P publishes A4 with one prompt');
  check(!(await P.tab.evaluate<boolean>(`!!${q('[data-part="save"]')}`)), '27.7 step 4: the publish wrote everything, so "Save" is gone');
  // Step 5: Q reads P's value: all five entries, no fork chip.
  await syncValue(P, Q);
  await relock(Q);
  const five = { Notes: ['A2', 'B1'], Zine: ['A1', 'A3', 'A4'] };
  check(JSON.stringify(await listing(Q.tab)) === JSON.stringify(five), `27.7 step 5: Q lists all five: ${JSON.stringify(await listing(Q.tab))}`);
  check(JSON.stringify(await listing(P.tab)) === JSON.stringify(five), 'and P lists the same five');
  check(!(await Q.tab.evaluate<boolean>(`!!${q('[data-part="fork"]')}`)), '27.7 step 5: no fork chip');
  check(!(await Q.tab.evaluate<boolean>(`!!${q('[data-part="save"]')}`)), '27.7 step 5: Q holds nothing the value lacks: no "Save"');

  // Step 6: both publish to Zine without reading each other.
  await publishTo(P, 'Zine', 'A5');
  await publishTo(Q, 'Zine', 'B2');
  await counted(P);
  await counted(Q);
  await syncValue(Q, P);
  await relock(P);
  const forkChip = async (b: Browser) => b.tab.evaluate<string>(`[...document.querySelectorAll('[data-part="fork"]')].map((c) => c.textContent.trim()).join(' | ')`);
  let chips = { P: await forkChip(P), Q: '' };
  // The browser whose head the fork rule kept writes next; the other republishes when it reads that write.
  if (await P.tab.evaluate<boolean>(`!!${q('[data-part="save"]')}`)) {
    await P.tab.until(`!${q('[data-part="save"]')}.disabled`, 'P: Save ready', 20_000);
    await pointerClick(P.tab, q('[data-part="save"]'));
    await P.tab.until(`!${q('[data-part="save"]')} && ${homeReady}`, 'P: saved', 20_000);
    check(isWrite(await counted(P)), '27.7 step 6: "Save" on P is one prompt that writes');
  }
  await syncValue(P, Q);
  await relock(Q);
  chips = { P: chips.P, Q: await forkChip(Q) };
  if (await Q.tab.evaluate<boolean>(`!!${q('[data-part="save"]')}`)) {
    await Q.tab.until(`!${q('[data-part="save"]')}.disabled`, 'Q: Save ready', 20_000);
    await pointerClick(Q.tab, q('[data-part="save"]'));
    await Q.tab.until(`!${q('[data-part="save"]')} && ${homeReady}`, 'Q: saved', 20_000);
    await counted(Q);
    await syncValue(Q, P);
    await relock(P);
    // Q's head was kept: P republished its entry on top on this read (an unproven head never wins a fork, 29.3 item 2),
    // so P now writes and Q takes it at its next read.
    chips = { P: await forkChip(P), Q: chips.Q };
    if (await P.tab.evaluate<boolean>(`!!${q('[data-part="save"]')}`)) {
      await P.tab.until(`!${q('[data-part="save"]')}.disabled`, 'P: Save ready', 20_000);
      await pointerClick(P.tab, q('[data-part="save"]'));
      await P.tab.until(`!${q('[data-part="save"]')} && ${homeReady}`, 'P: saved', 20_000);
      await counted(P);
    }
    await syncValue(P, Q);
    await relock(Q);
  }
  const seven = { Notes: ['A2', 'B1'], Zine: ['A1', 'A3', 'A4', 'A5', 'B2'] };
  check(JSON.stringify(await listing(P.tab)) === JSON.stringify(seven) && JSON.stringify(await listing(Q.tab)) === JSON.stringify(seven), `27.7 step 6: both entries survive in both browsers: P ${JSON.stringify(await listing(P.tab))}, Q ${JSON.stringify(await listing(Q.tab))}`);
  const shown = [chips.P, chips.Q].filter(Boolean);
  check(shown.length === 1 && /^No\. \d+ is now No\. \d+$/.test(shown[0]!), `27.7 step 6: the republished entry shows its chip on one browser (P: "${chips.P}", Q: "${chips.Q}")`);

  // ---- 4. Deleting ----
  // An entry (DESIGN 29.6, MP2-216): the confirm, then "Delete" is one prompt that signs the deletion and writes the passkey.
  await P.tab.until(`${homeReady} && ${row('A1')}`, 'P home with A1', 20_000);
  await P.tab.evaluate(`${row('A1')}.scrollIntoView({ block: 'center' })`);
  await counted(P);
  await S.askDeleteEntry(P.tab, row('A1'));
  const confirmEntry = S.deleteConfirm(row('A1'));
  const entryAlert = `${row('A1')}.querySelector('dialog [role="alert"]')`;
  check((await counted(P)).length === 0 && (await P.tab.evaluate<boolean>(`!!${confirmEntry}.querySelector('svg')`)), 'opening the entry\'s delete confirm makes no prompt, and its "Delete" carries the passkey icon');
  // A cancelled prompt deletes nothing: the entry stays listed, the passkey holds what it held, and the button is ready again.
  const heldBefore = await passkeyHolds(P);
  await P.tab.send('WebAuthn.setUserVerified', { authenticatorId: P.authenticatorId, isUserVerified: false });
  await pointerClick(P.tab, confirmEntry);
  await P.tab.until(`${entryAlert} && !${confirmEntry}.disabled`, 'the cancelled entry delete', 20_000);
  list = await counted(P);
  check((await P.tab.evaluate<string>(`${entryAlert}.textContent.trim()`)) === 'Cancelled. Nothing was deleted.' && list.length === 1, `a cancelled prompt says so: "${await P.tab.evaluate<string>(`${entryAlert}.textContent.trim()`)}" (${describe(list)})`);
  check((await listing(P.tab))['Zine']?.includes('A1') === true && (await passkeyHolds(P)) === heldBefore, 'a cancelled prompt leaves the entry listed and the passkey as it was');
  P.authenticatorId = await S.verifyAgain(P.tab, P.authenticatorId);
  await pointerClick(P.tab, confirmEntry);
  await P.tab.until(`!${row('A1')} && ${homeReady}`, 'the entry gone', 20_000);
  list = await counted(P);
  check(isWrite(list), `deleting an entry: 1 prompt, after the confirm, that signs the deletion and writes (${describe(list)})`);
  assertTapped(list);
  check(!(await P.tab.evaluate<boolean>(`!!${q('[data-part="save"]')} || !!${q('[data-part="passkey-action"]')}`)) && (await passkeyHolds(P)) !== heldBefore, 'after it nothing waits: no "Save", no "Sign", and the passkey was written');
  // A publication: a confirm whose button signs its closing and writes the passkey, one prompt (27.16).
  await pointerClick(P.tab, `${section('Notes')}.querySelector('[data-part="settings"]')`);
  await P.tab.until(`${q('[data-part="delete-publication"]')}`, 'settings');
  await pointerClick(P.tab, q('[data-part="delete-publication"]'));
  await P.tab.until(`${q('[data-part="delete-publication-confirm"]')}`, 'the delete confirm');
  check((await textOf(P.tab, CONFIRM_DELETE)).startsWith('Delete “Notes”? 2 issues'), `the confirm names the publication and its entries: "${await textOf(P.tab, CONFIRM_DELETE)}"`);
  const confirmDelete = q('[data-part="delete-publication-confirm"]');
  await P.tab.until(`!${confirmDelete}.disabled`, 'the delete prompt prepared', 20_000);
  check((await counted(P)).length === 0, 'opening the delete confirm makes no prompt');
  // A cancelled prompt deletes nothing and keeps the same button.
  await P.tab.send('WebAuthn.setUserVerified', { authenticatorId: P.authenticatorId, isUserVerified: false });
  await pointerClick(P.tab, confirmDelete);
  await P.tab.until(`${q(`${CONFIRM_DELETE} [role="alert"]`)} && !${confirmDelete}.disabled`, 'the cancelled delete', 20_000);
  check((await textOf(P.tab, `${CONFIRM_DELETE} [role="alert"]`)) === 'Cancelled. Nothing was deleted.' && (await counted(P)).length === 1, `a cancelled delete says so and keeps the publication: "${await textOf(P.tab, `${CONFIRM_DELETE} [role="alert"]`)}"`);
  P.authenticatorId = await S.verifyAgain(P.tab, P.authenticatorId);
  await pointerClick(P.tab, confirmDelete);
  await P.tab.until(`!${section('Notes')} && ${homeReady}`, 'Notes gone', 20_000);
  list = await counted(P);
  check(isWrite(list), `deleting a publication: 1 prompt that signs its closing and writes (${describe(list)})`);
  assertTapped(list);
  await P.tab.until(`${q('[data-part="save"]')}`, '"Save" after deleting a publication', 20_000);
  // Q, holding Notes, writes before it reads: its value still lists Notes. P reads it.
  await publishTo(Q, 'Zine', 'B3');
  await counted(Q);
  await syncValue(Q, P);
  await relock(P);
  check(!(await P.tab.evaluate<boolean>(`!!${section('Notes')}`)), 'a stale value from the other browser does not bring the deleted publication back');
  await publishTo(P, 'Zine', 'A6');
  list = await counted(P);
  check(isWrite(list), `the next publish to Zine after the deletion: 1 prompt (${describe(list)})`);
  await syncValue(P, Q);
  await relock(Q);
  // The deletion is signed (DESIGN 29.6). The head P's publish wrote arrives without its proof (27.1) and vouched by the passkey
  // Q read (32.4, 32.19), so the deletion it names is signed state at once: Q drops A1 with the closed publication. Before
  // 32.19 the head arrived unsigned and Q still listed A1 until P's next write carried the proof.
  const window = await listing(Q.tab);
  check(!(await Q.tab.evaluate<boolean>(`!!${section('Notes')}`)) && window['Zine']?.includes('A6') === true && window['Zine']?.includes('A1') !== true, `Q drops the deleted publication and A1, from a head vouched by the passkey it read: ${JSON.stringify(window)}`);
  // P's next write carries that proof: Q drops A1 when it reads it.
  await publishTo(P, 'Zine', 'A7');
  list = await counted(P);
  check(isWrite(list), `P's next publish: 1 prompt (${describe(list)})`);
  await syncValue(P, Q);
  await relock(Q);
  const after = await listing(Q.tab);
  check(after['Zine']?.includes('A7') === true && !after['Zine']?.includes('A1'), `Q drops A1 once it reads the write that carries the deletion's proof: ${JSON.stringify(after)}`);
  // A rename is two prompts, each behind its own tap (27.16): "Save" reads the passkey, then "Sign" signs.
  const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
  const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);
  const isRead = (l: readonly Prompt[]) => l.length === 1 && l[0]!.kind === 'get' && l[0]!.read && !l[0]!.write;
  /** Opens `from`'s settings in `b`, types `to` and taps "Save": the read. Ends on the dialog's "Sign". */
  const renameRead = async (b: Browser, from: string, to: string) => {
    await pointerClick(b.tab, `${section(from)}.querySelector('[data-part="settings"]')`);
    await b.tab.until(`${q(SETTINGS)} && ${q(`${SETTINGS} [data-part="name"]`)} && ${saveStep} && !${saveStep}.disabled`, 'settings, with its read prepared', 20_000);
    await b.tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
    await b.tab.type(to);
    await counted(b);
    await pointerClick(b.tab, saveStep);
    await b.tab.until(`${signStep} && !${signStep}.disabled`, `${b.name}: "Sign" after the read`, 20_000);
    const read = await counted(b);
    check(isRead(read), `${b.name}: "Save" on a rename is one read of the passkey (${describe(read)})`);
    assertTapped(read);
  };
  /** A whole rename: the read, then the signature. */
  const rename = async (b: Browser, from: string, to: string) => {
    await renameRead(b, from, to);
    await pointerClick(b.tab, signStep);
    await b.tab.until(`!${q(SETTINGS)} && ${section(to)} && ${homeReady}`, `${b.name}: the rename to ${to}`, 20_000);
    const signed = await counted(b);
    check(isWrite(signed), `${b.name}: "Sign" on a rename is one prompt that signs and writes (${describe(signed)})`);
    assertTapped(signed);
  };
  const sign = q('[data-part="passkey-action"]');
  await rename(P, 'Zine', 'Zine renamed');
  check(!(await P.tab.evaluate<boolean>(`!!${sign}`)), 'a rename signed in its dialog leaves no "Sign" on home: 2 prompts in all');
  // Closing the dialog after the read leaves the rename on home's "Sign". Deleting an entry then signs both: its one prompt signs the head, which names the rename too.
  await renameRead(P, 'Zine renamed', 'Zine');
  await pointerClick(P.tab, byText(SETTINGS, 'Cancel'));
  await P.tab.until(`!${q(SETTINGS)} && ${section('Zine')} && ${sign} && !${sign}.disabled`, '"Sign" on home after the dialog is closed', 20_000);
  check((await textOf(P.tab, '[data-part="passkey-action"]')) === 'Sign', 'a rename left unsigned shows "Sign" on home');
  await P.tab.evaluate(`${row('A3')}.scrollIntoView({ block: 'center' })`);
  await counted(P);
  await S.deleteEntry(P.tab, row('A3'));
  const saveP = q('[data-part="save"]');
  await P.tab.until(`!${row('A3')} && !${saveP} && !${sign} && ${homeReady}`, 'the entry gone, with no "Save" and no "Sign"', 20_000);
  list = await counted(P);
  check(isWrite(list), `the delete's one prompt signs the deletion and the waiting rename, and writes: 1 prompt (${describe(list)})`);
  assertTapped(list);

  // A draft: as before, no prompt.
  await S.newDraft(P.tab);
  await S.writeDraft(P.tab, { title: 'Loose draft', body: 'Not published.' });
  await S.goHome(P.tab);
  const draftRow = `[...document.querySelectorAll('[data-part="drafts"] .mp-list-item')].find((r) => r.textContent.includes('Loose draft'))`;
  await pointerClick(P.tab, `${draftRow}.querySelector('[data-part="draft-more"]')`);
  await pointerClick(P.tab, `[...document.querySelectorAll('[popover]:popover-open [role="menuitem"]')].find((i) => i.textContent.trim() === 'Delete')`);
  await P.tab.until(`[...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent.trim() === 'Delete')`, 'the draft delete confirm');
  await pointerClick(P.tab, `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Delete')`);
  await P.tab.until(`!${draftRow}`, 'the draft gone', 20_000);
  check((await counted(P)).length === 0 && !(await P.tab.evaluate<boolean>(`!!${q('[data-part="save"]')}`)), 'deleting a draft makes no prompt and leaves nothing to save');

  // ---- 5. Two browsers rename one publication without reading each other (27.16) ----
  // Both hold the same Zine. Each renames it: its own read finds nothing new, since the script has not
  // carried the other's value over. Then each reads the other's value.
  await syncValue(P, Q);
  await relock(Q);
  check(JSON.stringify(Object.keys(await listing(Q.tab))) === JSON.stringify(['Zine']), `Q holds Zine as P does: ${JSON.stringify(await listing(Q.tab))}`);
  await rename(P, 'Zine', 'Zine by P');
  const fromP = await syntheticValues(P.tab);
  await rename(Q, 'Zine', 'Zine by Q');
  const fromQ = await syntheticValues(Q.tab);
  await putSyntheticValues(P.tab, fromQ);
  await putSyntheticValues(Q.tab, fromP);
  await relock(P);
  await relock(Q);
  const homeOf = async (b: Browser) => ({ names: Object.keys(await listing(b.tab)), action: await textOf(b.tab, '[data-part="passkey-action"]') });
  const [atP, atQ] = [await homeOf(P), await homeOf(Q)];
  // One head wins everywhere. The browser whose rename lost keeps its own name and is offered "Sign again"; the other shows nothing.
  const [loser, winner, lost, won] = atP.action === 'Sign again' ? [P, Q, 'Zine by P', 'Zine by Q'] : [Q, P, 'Zine by Q', 'Zine by P'];
  check([atP.action, atQ.action].sort().join('|') === '|Sign again', `exactly one browser shows "Sign again": P ${JSON.stringify(atP)}, Q ${JSON.stringify(atQ)}`);
  check((await homeOf(loser)).names.join() === lost && (await homeOf(winner)).names.join() === won, `the rename that lost is kept in ${loser.name} ("${lost}"), and ${winner.name} keeps "${won}"`);
  await loser.tab.until(`${sign} && !${sign}.disabled`, '"Sign again" prepared', 20_000);
  await counted(loser);
  await pointerClick(loser.tab, sign);
  await loser.tab.until(`!${sign} && ${homeReady}`, 'signed again', 20_000);
  list = await counted(loser);
  check(isWrite(list), `"Sign again": 1 prompt (${describe(list)})`);
  assertTapped(list);
  await syncValue(loser, winner);
  await relock(winner);
  check((await homeOf(winner)).names.join() === lost && (await homeOf(winner)).action === '', `${winner.name} takes "${lost}" once it reads it, with nothing to sign: ${JSON.stringify(await homeOf(winner))}`);

  // ---- Every prompt, every browser ----
  const every = opened.flatMap((b) => b.all);
  check(every.every((p) => !(p.write && p.allowed !== 1)), `no get() allows more than one credential with a write (${every.length} prompts)`);
  check(every.every((p) => !(p.write && p.read)), 'no get() reads and writes together');
  for (const b of opened) assertTapped(b.all);
  check(true, `every prompt followed its tap within 50 ms (max ${Math.max(...every.map((p) => p.sinceTap ?? Infinity))} ms)`);
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
  console.log('one value journey passed');
} finally {
  for (const b of opened) b.tab.close();
}
