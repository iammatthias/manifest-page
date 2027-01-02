// The first-publication journey in headless Chromium against a built Worker: the passkey gate (a
// fresh browser sees only the gate and the bridge is locked; a cancel keeps it shut; a new session is
// locked; unlock, Lock, and a passkey that is not this publisher's), the screen that names the first
// publication, then write, start another publication (cancelling at each step first), publish, read the link on the reader host, publish again, recover
// from a cancelled passkey, reload in the middle of a publish, see a raw HTML blocker that leads back
// to the text, and remove Studio from this browser (also while another tab is open). Fails on any console error, uncaught exception or CSP violation
// on either host.
//
// A CDP virtual authenticator stands in for the passkey, with the SYNTHETIC large blob of
// large-blob.ts holding its values. It is test-only evidence and does not qualify a real passkey
// provider.
//
//   BASE_PORT=8796 CDP_PORT_OFFSET=796 CHROME_PATH=... bun tests/e2e/journey.ts
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call, projectOf } from './bridge';
import { debugPort, launch } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import { syntheticPrf } from './synthetic-prf';
import { watchTargets } from './targets';
import {
  READER,
  STUDIO,
  appendText,
  byText,
  closeOf,
  check,
  chooseMode,
  click,
  back,
  CHECK,
  closePublish,
  editionAction,
  goHome,
  homeDrafts,
  homeEditions,
  enter,
  gateShown,
  createPasskey,
  lockStudio,
  openGate,
  newDraft,
  openDraftFromHome,
  readEdition,
  openStudio,
  pointerClick,
  pressPublish,
  publish,
  publishStatus,
  q,
  saveWord,
  nameFirst,
  setLook,
  startOpen,
  studioPage,
  newPublication,
  textOf,
  typeTitle,
  waitSaved,
  withPasskey,
  writeDraft,
  verifyAgain,
} from './studio';

const downloads = mkdtempSync(join(tmpdir(), 'manifest-downloads-'));
const tab = await launch(9361);
// Opened only for the lock checks: it releases Workers that the stuck-compile checks hold.
let targets: Awaited<ReturnType<typeof watchTargets>> | null = null;
const js = <T>(expression: string) => tab.evaluate<T>(expression);
const START = 'dialog[aria-labelledby="mp-start-title"]';
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const PREVIEW = 'dialog[aria-label="Preview"]';

/** Leaves starting another publication with "Cancel" and checks nothing was made. */
async function cancelStart(step: string) {
  await pointerClick(tab, byText(START, 'Cancel'));
  await tab.until(`!${q(START)}?.open`, 'starting a publication to close');
  check((await js<number>(`document.querySelectorAll('[data-part="publication"]').length`)) === 1, `"Cancel" at the ${step} step makes no publication`);
}

async function backToWriting() {
  await pointerClick(tab, byText(PREVIEW, 'Back to writing'));
  await tab.until(`!${q(PREVIEW)}`, 'back to writing');
}

try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  let { authenticatorId } = await withPasskey(tab);
  // The passkey's value is held by the SYNTHETIC large blob (large-blob.ts), standing in for a synced
  // provider; Chromium's own virtual large blob holds about 1 KB for every credential together.
  // The journey puts the device's credentials back with WebAuthn.addCredential (another publisher's passkey, below), and a
  // copied credential carries no PRF secret on the virtual authenticator: the SYNTHETIC PRF of synthetic-prf.ts stands in.
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  // Counts passkey prompts on each page, and can make the next get() a cancel (`window.__cancelNextGet`), or refuse the get()
  // calls numbered in `window.__refuse` at once, as an engine refuses before any sheet (counted by `window.__gets`). A cancel made with
  // WebAuthn.setUserVerified needs the device replaced afterwards (verifyAgain), and a copied credential has no PRF secret on
  // Chromium's virtual authenticator, so once the passkey exists its cancels are made here instead (DESIGN 32.19; test-only).
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { if (!navigator.credentials) return; window.__prompts = 0; window.__cancelNextGet = false; window.__gets = 0; window.__refuse = [];
      const c = navigator.credentials.create.bind(navigator.credentials), g = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.create = (o) => (window.__prompts++, c(o));
      navigator.credentials.get = (o) => (window.__prompts++, window.__gets++, window.__refuse.includes(window.__gets) ? Promise.reject(new DOMException('refused', 'NotAllowedError')) : window.__cancelNextGet ? ((window.__cancelNextGet = false), new Promise((_, reject) => setTimeout(() => reject(new DOMException('cancelled', 'NotAllowedError')), 600))) : g(o)); })();`,
  });

  /** Home's "Check passkey": one read of the passkey, the person's own choice; waits until home has listed what it brought. */
  const checkPasskey = async () => {
    await pointerClick(tab, q(CHECK));
    await tab.until(`${q('[data-part="home-note"]')}?.textContent === 'Nothing new.' && ${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'the read', 20_000);
  };

  // A fresh browser sees only the gate: no writing page, nothing of a writer's, and a locked bridge.
  check((await openGate(tab, '/')) === 'gate' && (await gateShown(tab)) === 'new', 'a fresh browser opens on the passkey gate');
  check(!(await js<boolean>(`!!document.querySelector('.ProseMirror, .mp-title-field, [data-part="home"], .mp-corner-start')`)), 'nothing but the gate is on the page');
  const gateText = await textOf(tab, '[data-part="gate"]');
  check(gateText.includes('Create a passkey') && gateText.includes('Sign in') && gateText.includes('Restore a backup') && !gateText.includes('asks twice'), `the gate offers its three actions and no line about asking twice: ${gateText}`);
  const lockedCall = await js<{ ok: boolean; error?: { code: string } }>(`window.manifest.call({ apiVersion: 1, operation: 'draft.list', requestId: 'r1', params: { projectId: 'x', publicationId: null, cursor: null, limit: 5 } })`);
  check(!lockedCall.ok && lockedCall.error?.code === 'INTERACTION_REQUIRED', `the operations bridge refuses draft.list while locked: ${lockedCall.error?.code}`);
  check((await js<number>('indexedDB.databases().then((d) => d.length)')) <= 1 && !(await js<boolean>(`Object.keys(localStorage).some((k) => k.startsWith('manifest.studio'))`)), 'the gate wrote nothing of its own before a passkey');
  // A cancelled creation keeps the gate shut and offers the same action.
  await tab.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await createPasskey(tab);
  await tab.until(`${q('[data-part="gate"] [role="alert"]')}`, 'the cancelled passkey', 20_000);
  check((await textOf(tab, '[data-part="gate"] [role="alert"]')).includes('Nothing was saved') && (await gateShown(tab)) === 'new', 'a cancelled passkey says nothing was saved, and the gate stays');
  authenticatorId = await verifyAgain(tab, authenticatorId);
  await js('window.__prompts = 0');
  check((await enter(tab, { publication: null })) === 'naming', 'creating a passkey opens the screen that names the first publication');
  check((await js<number>('window.__prompts')) === 1, 'creating the passkey asked the device once');
  const NAMING = '[data-part="name-publication"]';
  const naming = await js<{ title: string; placeholder: string; buttons: string[]; text: string }>(`(() => { const m = ${q(NAMING)}; return { title: m.querySelector('h1').textContent.trim(), placeholder: m.querySelector('input').placeholder, buttons: [...m.querySelectorAll('button')].map((b) => b.textContent.trim()), text: [...m.querySelectorAll('h1, label, p, button')].filter((e) => !e.closest('.mp-page-lockup')).map((e) => e.textContent.trim()).join(' | ') }; })()`);
  check(naming.title === 'Name your publication' && naming.placeholder === 'Field Notes' && naming.buttons.join() === 'Continue' && !/step|look/i.test(naming.text), `the naming screen has a title, one field with an example, and Continue: ${naming.text}`);
  // A return before the name is given shows the same screen, and makes no draft.
  await tab.send('Page.reload');
  await tab.until(q(NAMING), 'the naming screen after a reload');
  check((await studioPage(tab)) === 'naming', 'a reload before the name is given shows the naming screen again');
  const beforeName = await call(tab, 'draft.list', { projectId: await projectOf(tab), publicationId: null, cursor: null, limit: 5 });
  check(beforeName.items.length === 0, 'no draft exists before the name is given');
  await pointerClick(tab, byText(NAMING, 'Continue'));
  await tab.until(q(`${NAMING} [role="alert"]`), 'the empty name refused');
  check((await textOf(tab, `${NAMING} [role="alert"]`)) === 'Enter a name.', 'an empty name is refused at the field');
  await js('window.__prompts = 0');
  await nameFirst(tab, 'Valley Almanac');
  check((await js<number>('window.__prompts')) === 0, 'naming the first publication asks for no passkey');
  check((await openStudio(tab, '/')) === 'writing', 'a return to / with nothing written goes back to the first draft, not to a home that lists "Untitled"');
  await tab.until(`document.activeElement === ${q('.mp-title-field')}`, 'the caret in the title', 5000).catch(() => {});
  check(await js<boolean>(`document.activeElement === ${q('.mp-title-field')}`), 'the writing page opens with the caret in the title');
  check(!(await js<boolean>(`!!document.querySelector('.mp-bar, body > header')`)), 'the writing page has no site header');

  // An empty draft stops at Publish before any publication step, and points at what is missing.
  await pressPublish(tab);
  check((await textOf(tab, '[data-part="blockers"]')).includes('Add a title.') && !(await startOpen(tab)), 'Publish on an empty draft asks for a title, before any publication step');
  await pointerClick(tab, byText(PUBLISH, 'Go to the title'));
  await tab.until(`document.activeElement === ${q('.mp-title-field')}`, 'focus in the title', 3000).catch(() => {});
  check(await js<boolean>(`document.activeElement === ${q('.mp-title-field')}`), 'Go to the title puts the caret in the title');
  await tab.type('Field notes');
  await waitSaved(tab);
  await pressPublish(tab);
  check((await textOf(tab, '[data-part="blockers"]')).includes('Add some text.'), 'a draft with a title and no text has nothing to publish yet');
  await pointerClick(tab, byText(PUBLISH, 'Go to the text'));
  await tab.until(`document.activeElement === ${q('.ProseMirror')}`, 'focus in the text', 3000).catch(() => {});
  check(await js<boolean>(`document.activeElement === ${q('.ProseMirror')}`), 'Go to the text puts the caret in the text');
  check((await js<number>('window.__prompts')) === 0, 'no passkey prompt for an empty draft');
  await typeTitle(tab, '');

  // Writing. Enter in the title moves to the text.
  await tab.type('Field notes');
  await tab.press('Enter');
  check(await js<boolean>(`document.activeElement === ${q('.ProseMirror')}`), 'Enter in the title moves the caret to the text');
  await tab.type('We walked to the river and back.');
  await waitSaved(tab);
  check((await js<number>('window.__prompts')) === 0, 'writing and saving a draft asks for no passkey once Studio is open');
  check(
    (await js<string>(`${q('.mp-corner-start .mp-corner-button')}.dataset.tip`)) === 'Home' && !/\bSav(ed|ing)\b/.test(await js<string>('document.body.innerText')),
    'saving is silent: the Home button says only Home and no "Saved" or "Saving" is on screen',
  );

  // Markdown pasted as plain text arrives formatted: a heading, a list and a quote.
  await js(`(() => {
    const editor = ${q('.ProseMirror')};
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const data = new DataTransfer();
    data.setData('text/plain', '## What we took\\n\\n- A flask of tea\\n- The small camera\\n\\n> The chair was still there.\\n');
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await waitSaved(tab);
  check(
    await js<boolean>(`(() => { const e = ${q('.ProseMirror')}; return e.querySelector('h2')?.textContent === 'What we took' && e.querySelectorAll('ul > li').length === 2 && e.querySelector('blockquote')?.textContent.includes('The chair was still there.') && !e.textContent.includes('## '); })()`),
    'pasted Markdown renders as a heading, a list and a quote, with no symbols left',
  );
  // Typed key by key, as a keyboard sends it: the shortcut converts on the space.
  await appendText(tab, '');
  for (const ch of '### Typed heading') await tab.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
  await waitSaved(tab);
  check(await js<boolean>(`${q('.ProseMirror h3')}?.textContent === 'Typed heading'`), 'typing ### and a space makes a heading');

  await tab.send('Page.reload');
  await tab.until(`${q('.ProseMirror')}?.textContent.includes('We walked to the river')`, 'the draft after reload');
  check((await js<string>(`${q('.mp-title-field')}.value`)) === 'Field notes', 'a reload reopens the same draft with its title and text');
  check(new URL(await js<string>('location.href')).searchParams.has('draft'), 'the address names the open draft');

  // Preview before any publication uses a neutral look and says so.
  await chooseMode(tab, 'Preview');
  await tab.until(`${q(`${PREVIEW} .mp-pub-body`)}?.textContent.includes('We walked to the river')`, 'Preview to draw the text');
  check((await textOf(tab, `${PREVIEW} .mp-pub-name`)) === 'Valley Almanac' && !(await textOf(tab, PREVIEW)).includes('Default look'), 'Preview of the first draft wears its publication, not a default look');
  await backToWriting();

  // The first draft is already in its publication. Starting another one ("New publication" on home):
  // a name another publication has is refused at the field, and Cancel at each step makes nothing.
  await newPublication(tab, { name: 'valley almanac', until: 'name' });
  check((await textOf(tab, START)).includes('Name your publication') && !/Step \d/.test(await textOf(tab, START)), 'New publication opens on its name, with no step count');
  await pointerClick(tab, byText(START, 'Continue'));
  await tab.until(q(`${START} [role="alert"]`), 'the repeated name refused');
  check((await textOf(tab, `${START} [role="alert"]`)) === 'You already have a publication with this name.' && !(await js<boolean>(`!!${q(`${START} .mp-choices`)}`)), 'a name another publication has is refused at the field, whatever its case');
  await cancelStart('name');
  await newPublication(tab, { name: 'Second Paper', until: 'look' });
  check(await js<boolean>(`${q(`${START} input[value="paper"]`)}.checked`) && !/Step \d/.test(await textOf(tab, START)), 'the look step has a default chosen, with no step count');
  check((await js<number>(`document.querySelectorAll(${JSON.stringify(`${START} .mp-look-swatch`)}).length`)) === 11 && (await js<number>(`document.querySelectorAll(${JSON.stringify(`${START} .mp-look-preview .mp-pub-title`)}).length`)) === 1, 'eleven presets as swatches, and the draft as one live page');
  await cancelStart('look');
  // A reload at the look step keeps the name and look, and made no publication.
  await newPublication(tab, { name: 'Second Paper', until: 'look' });
  await tab.send('Page.reload');
  await tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'home after the reload');
  await pointerClick(tab, q('[data-part="new-publication"]'));
  await tab.until(`${q(START)}?.open`, 'New publication');
  check(await js<boolean>(`!!${q(`${START} .mp-choices`)}`), 'after a reload, New publication resumes at the look step, so no publication was made');
  await pointerClick(tab, byText(START, 'Back'));
  await tab.until(`${q('#mp-publication-name')}`, 'the name step');
  check((await js<string>(`${q('#mp-publication-name')}.value`)) === 'Second Paper', 'the name typed before the reload is kept');
  await cancelStart('name, after a reload,');
  // DESIGN 32.19 part 5 (D6): the key is in memory only, so after that reload no write can be prepared until the passkey is
  // read. "Check passkey" on home is that read, the person's own choice; Publish below then prepares before its tap. The one
  // tap that reads and then publishes is the cancelled publish's, further on.
  await checkPasskey();
  await back(tab);
  check(await js<boolean>(`!!${q('.ProseMirror')}`) && (await saveWord(tab)) === 'Saved', 'Cancel returns to the draft with nothing lost');

  await js('window.__prompts = 0');
  await setLook(tab, 'night');
  await pressPublish(tab);
  check((await js<number>('window.__prompts')) === 0, 'naming and styling a publication ask for no passkey');
  check((await publishStatus(tab)) === 'Ready to publish', 'Publish goes straight to the publish dialog, with no naming step for a first entry');
  const card = await textOf(tab, `${PUBLISH} .mp-pub`);
  check(card.includes('Valley Almanac') && card.includes('Field notes') && card.includes('No. 1'), `the publish card shows the publication, number and title: ${card.slice(0, 80)}`);
  check(await js<boolean>(`${q(`${PUBLISH} .mp-pub`)}.dataset.palette === 'night'`), 'the card wears the chosen look');
  check((await textOf(tab, PUBLISH)).includes('It cannot be changed after it is signed.'), 'the dialog says in one line that signing is final');
  check(!(await js<boolean>(`${q(`${PUBLISH} details`)}.open`)), 'Details are closed by default');
  check(await js<boolean>(`!!document.activeElement?.closest(${JSON.stringify(PUBLISH)})`), 'focus moves into the publish dialog');
  await tab.press('Escape');
  await tab.until(`!${q(PUBLISH)}.open`, 'the dialog to close');
  await tab.until(`document.activeElement === ${q('.mp-corner-end .mp-corner-primary')}`, 'focus back on Publish', 3000).catch(() => {});
  check(await js<boolean>(`document.activeElement === ${q('.mp-corner-end .mp-corner-primary')}`), 'Escape closes the publish dialog and returns focus to Publish');
  check((await pressPublish(tab)) === 'publish', 'Publish opens the publish dialog again, straight to the publication');
  const details = await textOf(tab, '[data-part="details"]');
  check(/[\d,]+ of [\d,]+ characters/.test(details) && details.includes('First issue') && !details.includes('Draft revision'), 'Details hold the review facts');
  check(/Fingerprint [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}/.test(details), 'Details show the publisher fingerprint');
  const publisherId = await textOf(tab, '[data-part="publisher-id"] .mp-id-value');

  await js('window.__prompts = 0');
  const firstLink = await publish(tab);
  const statuses = await js<string[]>('window.__statuses');
  const order = ['Awaiting passkey: Waiting for your passkey', 'Verifying signature: Checking', 'Committing: Saving', 'Published: Published'].map((s) => statuses.findIndex((t) => t.startsWith(s)));
  check(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!)), `the status shows each publish state in order, in plain words: ${statuses.join(' > ')}`);
  check((await js<number>('window.__prompts')) === 1, 'the first publish asked the device once: "Sign and publish"');
  check(firstLink.startsWith(`${READER}/read#`), `the link points at this build's reader host (${firstLink.slice(0, 48)}…)`);
  check((await textOf(tab, '#mp-publish-title')) === 'Published', 'the dialog becomes the published card');
  check((await js<string>(`${byText(PUBLISH, 'Open')}.href`)) === firstLink, 'Open opens the same link');
  await pointerClick(tab, byText(PUBLISH, 'Download file'));
  for (let i = 0; i < 50 && !readdirSync(downloads).some((n) => n.endsWith('.manifest')); i++) await Bun.sleep(100);
  const file = readdirSync(downloads).find((n) => n.endsWith('.manifest'));
  check(!!file && statSync(join(downloads, file)).size > 0, `Download file saves ${file}`);
  await pointerClick(tab, byText(PUBLISH, 'Copy link'));
  // "Download file" already left "Downloaded" in the status line, so wait for the copy's own line.
  await tab.until(`${q('[data-part="copy-status"]')}.textContent.includes('Copy')`, 'the copy result');
  check(
    (await textOf(tab, '[data-part="copy-status"]')).includes('Copy the selected link') && (await js<string>(`${q('[data-part="link"]')}?.value`)) === firstLink,
    'when copying is refused, the link is shown selected for copying by hand',
  );
  check((await closePublish(tab)) === 'home', 'Done on the published card goes home, not back to the draft');
  check(
    (await homeEditions(tab))[0] === 'No. 1 · Field notes' && (await textOf(tab, '[data-part="edition"] [data-part="just-published"]')) === 'Just published',
    'home lists the new edition first in its publication, marked as just published',
  );
  check(!(await homeDrafts(tab)).includes('Field notes'), 'a published draft is not listed under Drafts as well');
  await editionAction(tab, 'Write a new issue from this');
  await tab.until(`${q('.mp-title-field')}?.value === 'Field notes'`, 'the published draft');
  check(true, '"Write a new issue from this" opens the published draft');
  check((await back(tab)) === 'home', 'Back from a draft returns home');
  check((await openStudio(tab, '/')) === 'home', 'a returning visit to Studio lands on home');
  await editionAction(tab, 'Write a new issue from this');
  await tab.until(`${q('.mp-title-field')}?.value === 'Field notes'`, 'the published draft');

  // Reload after signing: the edition is stored, so Publish shows it again instead of signing twice.
  await tab.send('Page.reload');
  await tab.until(`${q('.ProseMirror')}`, 'the writing page');
  await js('window.__prompts = 0');
  check((await pressPublish(tab)) === 'publish', 'after a reload, Publish goes to the publish dialog');
  await tab.until(`${q('#mp-publish-title')}?.textContent === 'Published'`, 'the already published edition', 15_000).catch(() => {});
  check((await textOf(tab, '#mp-publish-title')) === 'Published' && (await js<number>('window.__prompts')) === 0, 'an unchanged draft that is already published shows its edition instead of signing again');
  await closePublish(tab);
  await back(tab);

  // The draft keeps saving after it is assigned to a publication and published.
  await appendText(tab, 'Then it rained.');
  await waitSaved(tab);
  check(!(await js<boolean>(`!!${q('.mp-corner-note[data-tone="error"]')}`)), 'the draft keeps saving after a publish, with no conflict');
  await goHome(tab);
  check((await homeDrafts(tab)).includes('Field notes') && !(await js<boolean>(`!!${q('[data-part="edition-more"]')} && !!document.getElementById(${q('[data-part="edition-more"]')}.getAttribute('aria-controls')).querySelector('[data-part="write-from"]')`)), 'editing a published draft brings it back to Drafts as work in progress');
  await back(tab);

  const first = await readEdition(tab, firstLink);
  check(first.status.startsWith('Signature valid'), `the reader verifies the published link: ${first.status.slice(0, 80)}`);
  check(new URL(await js<string>('location.href')).origin === READER, 'the link opens on the reader host');
  check(first.title === 'Field notes' && first.text.includes('We walked to the river and back.'), 'the edition page shows the written title and text');

  // A second edition follows the first. Opening the reader in this tab left Studio's page, so the key went with it (32.19 D6):
  // home's "Check passkey" reads it again, and the draft opens in the same page so Publish prepares before its tap.
  await openStudio(tab, '/');
  await checkPasskey();
  await openDraftFromHome(tab, 'Field notes');
  await typeTitle(tab, 'Field notes, part two');
  await appendText(tab, 'A heron stood in the shallows.');
  await waitSaved(tab);
  await pressPublish(tab);
  check((await textOf(tab, `${PUBLISH} .mp-pub`)).includes('No. 2'), 'the second edition is No. 2');
  check((await textOf(tab, '[data-part="details"]')).includes('Follows No. 1, Field notes'), 'Details say which edition it follows');
  const secondLink = await publish(tab);
  await tab.send('Browser.grantPermissions', { origin: STUDIO, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await pointerClick(tab, byText(PUBLISH, 'Copy link'));
  await tab.until(`${q('[data-part="copy-status"]')}.textContent !== ''`, 'the copy result');
  check((await textOf(tab, '[data-part="copy-status"]')) === 'Link copied.', 'Copy link copies when the browser allows it');
  await closePublish(tab);
  const editions = await homeEditions(tab);
  check(editions.join('|').startsWith('No. 2 · Field notes, part two|No. 1 · Field notes'), `home lists both editions, newest first: ${editions.join(' | ')}`);
  const second = await readEdition(tab, secondLink);
  check(second.status.startsWith('Signature valid') && second.text.includes('A heron stood in the shallows.'), 'the reader verifies the second edition with the later text');

  // After a page load the tab holds no key (32.19 D6), so no review can be prepared before a read. Nothing is signed that was
  // not on the screen (MP-PUB-007, DESIGN 32.18): Publish's button is "Check passkey", its tap is the read alone, and the
  // review then shows with "Sign and publish", one prompt. Two taps, two prompts. Here the read is cancelled first.
  await openStudio(tab, '/write');
  await appendText(tab, 'The light went at five.');
  await waitSaved(tab);
  await pressPublish(tab);
  await tab.until(`${q('[data-part="publish-status"]')}?.dataset.phase === 'Ready'`, 'Publish ready', 20_000);
  const checkStep = byText(PUBLISH, 'Check passkey');
  check(
    !(await js<boolean>(`!!${q(`${PUBLISH} details`)}`)) && (await textOf(tab, `${PUBLISH} .mp-pub`)).includes('No. 3') && (await js<boolean>(`!!${checkStep}`)) && !(await js<boolean>(`!!${byText(PUBLISH, 'Sign and publish')}`)) && (await textOf(tab, `${PUBLISH} [data-part="read-first"]`)) === 'Studio reads your passkey before it saves to it.',
    'after a page load Publish shows no review and no "Sign and publish": the card shows No. 3, the button is "Check passkey" under "Studio reads your passkey before it saves to it."',
  );
  await js('window.__cancelNextGet = true');
  await pointerClick(tab, checkStep);
  await tab.until(`${q('[data-part="failure"]')}`, 'the cancelled passkey', 20_000);
  check((await textOf(tab, '[data-part="failure"]')) === 'Cancelled. Nothing was published.', 'a cancelled read says nothing was published');
  check(await js<boolean>(`!!${checkStep}`), 'the same button stays');
  await tab.until(`document.activeElement === ${checkStep}`, 'focus back on "Check passkey"', 3000).catch(() => {});
  check(await js<boolean>(`document.activeElement === ${checkStep}`), 'after a cancelled prompt focus returns to "Check passkey"');
  check((await saveWord(tab)) === 'Saved', 'the draft is intact after the cancel');
  await js('window.__prompts = 0');
  await pointerClick(tab, checkStep);
  const signNow = byText(PUBLISH, 'Sign and publish');
  await tab.until(`${signNow} && !${signNow}.disabled && !!${q(`${PUBLISH} details`)}`, 'the review after the read', 20_000);
  check((await js<number>('window.__prompts')) === 1 && (await textOf(tab, '[data-part="details"]')).includes('Follows No. 2'), 'the tap on "Check passkey" made one prompt, the read, and stopped on the review: Details show what "Sign and publish" signs');
  await publish(tab);
  check((await js<number>('window.__prompts')) === 2, '"Sign and publish" is one prompt more: two taps, two prompts in all');
  const chain = await js<string[]>('window.__statuses');
  check(!chain.some((t) => t.startsWith('Reading')) && chain.some((t) => t.startsWith('Published')), `the second tap signs with no read: ${chain.join(' > ')}`);

  // "Continue" stays while it waits (32.18, "When the second prompt does not start"). A changed description waits for home's
  // "Sign", and a page load drops the key, so its tap reads the passkey and then signs. Here the page has no focus, so the
  // engine refuses the sign's get() before any sheet, twice: "Continue" appears, and the refresh the read's session change
  // queued must not take it away. Its tap makes the prompt.
  if ((await closePublish(tab)) === 'writing') await goHome(tab);
  // An issue's row opens the issue, as a draft's row opens the draft.
  const issueRow = q('[data-part="publication"] a[data-part="edition-open"][href]');
  await tab.until(issueRow, 'an issue\'s row with its link', 20_000);
  const issueLink = await js<string>(`${issueRow}.href`);
  await pointerClick(tab, issueRow);
  const openTabs = async () => (await (await fetch(`http://127.0.0.1:${debugPort(9361)}/json/list`)).json()) as { url: string }[];
  for (let i = 0; i < 100 && !(await openTabs()).some((t) => t.url === issueLink); i++) await Bun.sleep(100);
  check((await openTabs()).some((t) => t.url === issueLink), 'a click on an issue\'s row opens it in a new tab');
  await tab.send('Page.bringToFront');
  await pointerClick(tab, q('[data-part="publication"] [data-part="settings"]'));
  await tab.until(q('[data-part="settings-page"]'), 'the settings');
  await tab.send('Page.reload');
  await tab.until(`document.readyState === 'complete' && performance.getEntriesByType('navigation')[0].type === 'reload' && ${q('[data-part="settings-page"]')}`, 'a reload to open the same settings', 20_000);
  await js(`(() => { const t = ${q('[data-part="description"]')}; t.focus(); t.select(); })()`);
  await tab.type('Walks and weather.');
  const describe = q('[data-part="settings-page"] [data-part="settings-save"]');
  await tab.until(`!${describe}.disabled`, 'the settings read prepared', 20_000);
  await pointerClick(tab, describe);
  await tab.until(`${q('[data-part="settings-page"] [data-part="settings-sign"]')}`, '"Sign" after the read', 20_000);
  const homeSign = q('[data-part="publication"] [data-part="passkey-action"]');
  await js('history.back()');
  await tab.until(`!${q('[data-part="settings-page"]')} && ${homeSign} && !${homeSign}.disabled`, 'the browser\'s Back to leave the signature with home', 20_000);
  await openStudio(tab, '/settings?publication=none-of-mine');
  await tab.until(`location.pathname === '/' && ${q('[data-part="home"]')}`, 'the settings of a publication this account does not hold to go home', 20_000);
  await openStudio(tab, '/');
  await tab.until(`${homeSign} && !${homeSign}.disabled`, 'home\'s "Sign" for the waiting description', 20_000);
  await js(`(window.__gets = 0, window.__refuse = [2, 3], window.__prompts = 0, document.hasFocus = () => false)`);
  await pointerClick(tab, homeSign);
  const continueButton = q('[data-part="publication"] [data-part="continue"]');
  await tab.until(`!!${continueButton}`, '"Continue" after two refusals', 20_000);
  await Bun.sleep(1500);
  check((await js<boolean>(`!!${continueButton}`)) && (await js<number>('window.__gets')) === 3 && (await js<boolean>(`${homeSign}.disabled`)), 'the sign was refused twice before any sheet: "Continue" is still there a moment later, and home stays busy under it');
  await js('delete document.hasFocus');
  await pointerClick(tab, continueButton);
  await tab.until(`${q('[data-part="publication-line"]')}?.textContent === 'Signed'`, 'the sign after "Continue"', 20_000);
  check((await js<number>('window.__prompts')) === 4, '"Continue" made the prompt: the read, two refusals, then the sign');
  await openStudio(tab, '/write');

  // Raw HTML blocks publishing; the problem leads back to its place in the text.
  await chooseMode(tab, 'Markdown');
  await appendText(tab, '<div>raw markup</div>');
  await waitSaved(tab);
  await pressPublish(tab);
  check((await publishStatus(tab)) === 'Cannot publish', 'a draft with raw HTML cannot be published');
  check(!(await js<boolean>(`!!${byText(PUBLISH, 'Sign and publish')}`)), 'the problem replaces the button');
  const blockers = await textOf(tab, '[data-part="blockers"]');
  check(/HTML/i.test(blockers), `the problem says what to fix: ${blockers.slice(0, 100)}`);
  check(/Line \d+/.test(blockers), `the problem names its line: ${blockers.slice(0, 100)}`);
  await pointerClick(tab, byText(PUBLISH, 'Go to the text'));
  await tab.until(`!${q(PUBLISH)}.open`, 'the dialog to close');
  await tab.until(`document.activeElement === ${q('#mp-source')}`, 'focus in the text', 3000).catch(() => {});
  const selected = await js<string>(`(() => { const s = ${q('#mp-source')}; return document.activeElement === s ? s.value.slice(s.selectionStart, s.selectionEnd) : ''; })()`);
  check(selected.includes('<div>'), `Go to the text selects the problem in the text: ${selected}`);
  await tab.type('plain words');
  await waitSaved(tab);

  // Settings rename the publication; Preview wears the new name.
  await goHome(tab);
  check(!(await js<boolean>(`[...document.querySelectorAll('[data-part="home"] h2')].some((h) => h.textContent.trim() === 'Publication')`)), 'each publication is headed by its own name, with no repeated "Publication" label');
  await pointerClick(tab, q('[data-part="publication"] [data-part="settings"]'));
  await tab.until(`${q('[data-part="settings-page"]')}`, 'the settings dialog');
  await js(`(() => { const t = ${q('[data-part="name"]')}; t.focus(); t.select(); })()`);
  await tab.type('The Valley Almanac');
  // A published publication: "Save" reads the passkey, then "Sign" signs the new name (DESIGN 27.16).
  const saveStep = q('[data-part="settings-page"] [data-part="settings-save"]');
  const signStep = q('[data-part="settings-page"] [data-part="settings-sign"]');
  await tab.until(`!${saveStep}.disabled`, 'the settings read prepared', 20_000);
  await pointerClick(tab, saveStep);
  await tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the read', 20_000);
  await pointerClick(tab, signStep);
  await tab.until(`!${q('[data-part="settings-page"]')}`, 'settings to save');
  await back(tab);
  await chooseMode(tab, 'Preview');
  await tab.until(`${q(`${PREVIEW} .mp-pub-name`)}?.textContent === 'The Valley Almanac'`, 'Preview to wear the new name');
  check(true, 'saved settings rename the publication in Preview');
  await backToWriting();

  // New draft from home, kept across a reload.
  await newDraft(tab);
  check((await textOf(tab, '.ProseMirror')) === '', 'a new draft opens with empty text, not the last draft');
  await writeDraft(tab, { title: 'A second draft', body: 'A quiet morning by the weir.' });
  check((await textOf(tab, '.ProseMirror')) === 'A quiet morning by the weir.', 'the new draft holds only what was typed in it');
  await tab.send('Page.reload');
  await tab.until(`${q('.mp-title-field')}?.value === 'A second draft'`, 'the new draft after reload');
  await goHome(tab);
  const drafts = await homeDrafts(tab);
  check(drafts.slice(0, 2).join('|') === 'A second draft|Field notes, part two', `home lists drafts, most recent first: ${drafts.join(' | ')}`);
  await back(tab);

  // Hostile Markdown saves at once: saving never compiles on the page's thread.
  await chooseMode(tab, 'Markdown');
  const typedAt = Date.now();
  await appendText(tab, `${'*a '.repeat(20_000)}b${' a*'.repeat(20_000)}`);
  await waitSaved(tab, 5000);
  const savedIn = Date.now() - typedAt;
  check(savedIn < 5_000, `120 KB of nested emphasis saves in ${savedIn} ms`);
  await chooseMode(tab, 'Preview');
  await tab.until(`${q(`${PREVIEW} .mp-pub-notes`)}?.textContent.includes('nested more than 32')`, 'the depth problem', 15_000);
  check(true, 'Preview lists the nesting depth problem at the top');
  await backToWriting();

  // CDP holds every new Worker at its first statement, so each compile is stuck.
  await tab.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await js(`(() => { const s = ${q('#mp-source')}; s.focus(); s.select(); })()`);
  await tab.type('A heron waited.');
  await waitSaved(tab, 5000);
  check(true, 'typing saves while every compile Worker is stuck');
  await chooseMode(tab, 'Preview');
  await tab.until(`${q(`${PREVIEW} .mp-pub-notes`)}?.textContent.includes('took too long')`, 'the preview deadline', 15_000);
  check(true, 'a stuck Preview compile stops at the deadline and says what to change');
  await backToWriting();
  // Publish opens at once while the preparation's compile is held, the draft still saves, and the
  // stuck preparation fails at the deadline with the draft unchanged.
  const pressed = Date.now();
  await click(tab, '.mp-corner-end .mp-corner-primary');
  await tab.until(`${q(PUBLISH)}?.open && ${q('[data-part="publish-status"]')}?.dataset.phase === 'Preparing'`, 'the preparation to start', 5000);
  check(Date.now() - pressed < 3000, `Publish opens at once while the compile is held (${Date.now() - pressed} ms)`);
  // Synthetic edit: the modal dialog blocks real typing, so the script edits the text directly.
  await js(`(() => { const s = ${q('#mp-source')}; s.value += 'Edited while preparing.\\n'; s.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); })()`);
  await waitSaved(tab, 8000);
  check((await js<string>(`${q('[data-part="publish-status"]')}.dataset.phase`)) === 'Preparing', 'an edit saves while the preparation compile is still running');
  await tab.until(`${q('[data-part="failure"]')}`, 'the stuck preparation to fail', 20_000);
  const stopped = await textOf(tab, '[data-part="failure"]');
  check(/took too long/.test(stopped), `a stuck preparation fails at the deadline and says what to change: ${stopped.slice(0, 120)}`);
  await pointerClick(tab, closeOf(PUBLISH));
  await tab.until(`!${q(PUBLISH)}.open`, 'the dialog to close');
  await tab.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true });

  check(!(await startOpen(tab)), 'no step is left open');

  // The lock. A new browser session (a new tab) opens on the gate, which names no account (DESIGN 33.3);
  // a passkey that is not this publisher's opens nothing; a cancel keeps it locked; Lock in home's
  // account menu locks this tab.
  await goHome(tab);
  targets = await watchTargets(9361);
  const other = await targets.openPage(`${STUDIO}/`);
  for (let i = 0; i < 100 && !(await other.evaluate<string | null>(`document.querySelector('[data-part="gate"]')?.dataset.gate ?? null`)); i++) await Bun.sleep(100);
  const otherGate = await other.evaluate<{ gate: string | null; text: string; leaked: boolean }>(`({ gate: document.querySelector('[data-part="gate"]')?.dataset.gate ?? null, text: document.body.innerText, leaked: !!document.querySelector('.ProseMirror, [data-part="home"]') || document.body.innerText.includes('Field notes') || document.body.innerText.includes('Valley Almanac') })`);
  check(otherGate.gate === 'locked' && !otherGate.leaked, 'a new browser session opens locked, with no draft or publication on the page');
  check(otherGate.text.includes('Sign in') && otherGate.text.includes('Remove everything from this browser') && !otherGate.text.includes('Unlock') && !otherGate.text.includes('Publisher') && !otherGate.text.includes('Restore') && !/[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}/.test(otherGate.text), `the gate that holds an account shows "Sign in", "Create a passkey" and a way to remove everything, and no account, fingerprint or Restore: ${otherGate.text.replace(/\s+/g, ' ').slice(0, 160)}`);
  check(!(await other.evaluate<boolean>(`!!document.querySelector('main .mp-mark')`)), 'the gate draws no mark of any account (R2)');
  const otherCall = await other.evaluate<{ ok: boolean; error?: { code: string } }>(`window.manifest.call({ apiVersion: 1, operation: 'publication.list', requestId: 'r2', params: { projectId: 'x', cursor: null, limit: 5 } })`);
  check(!otherCall.ok && otherCall.error?.code === 'INTERACTION_REQUIRED', 'the locked tab refuses operations over the bridge');
  await other.close();

  await lockStudio(tab);
  check((await gateShown(tab)) === 'locked' && !(await js<boolean>(`!!document.querySelector('.ProseMirror, [data-part="home"]')`)), 'Lock returns this tab to the locked gate');
  // "Remove everything from this browser" is the gate's one removal (DESIGN 33.7); Cancel keeps it all.
  check(!(await js<boolean>(`!!${byText('[data-part="gate"]', 'Use a different passkey')}`)), 'the locked gate has no "Use a different passkey"');
  await pointerClick(tab, byText('[data-part="gate"]', 'Remove everything from this browser'));
  await tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open`, 'the removal dialog from the gate');
  const fromGate = await textOf(tab, 'dialog[aria-labelledby="mp-remove-title"]');
  check(fromGate.startsWith('Remove Studio from this browser?') && fromGate.includes('Drafts and publications in this browser are deleted.'), `from the locked gate, one line says what removal does: ${fromGate}`);
  check(await js<boolean>(`!${byText('dialog[aria-labelledby="mp-remove-title"]', 'Back up')}`), 'the locked gate offers no backup');
  await pointerClick(tab, byText('dialog[aria-labelledby="mp-remove-title"]', 'Cancel'));
  await tab.until(`!${q('dialog[aria-labelledby="mp-remove-title"]')}.open`, 'the removal dialog to close');
  await tab.until(`document.activeElement === ${byText('[data-part="gate"]', 'Remove everything from this browser')}`, 'focus back on the button that asked', 3000).catch(() => {});
  check(await js<boolean>(`document.activeElement === ${byText('[data-part="gate"]', 'Remove everything from this browser')}`), 'Cancel returns focus to "Remove everything from this browser"');
  await js('window.__cancelNextGet = true');
  await click(tab, '[data-part="gate"] [data-part="use-existing"]');
  await tab.until(`${q('[data-part="gate"] [role="alert"]')}`, 'the cancelled sign-in', 20_000);
  check((await textOf(tab, '[data-part="gate"] [role="alert"]')) === 'Cancelled. Nothing was saved.' && (await gateShown(tab)) === 'locked', 'a cancelled sign-in says so, and leaves Studio locked with the same button');
  // Another publisher's passkey: the device holds a different credential and not this publisher's.
  const { credentials: held } = await tab.send('WebAuthn.getCredentials', { authenticatorId });
  // The identity passkey (the time-coded 32-byte handle).
  const identity = held.find((c: { userHandle: string }) => Buffer.from(c.userHandle, 'base64').length === 32);
  await tab.send('WebAuthn.clearCredentials', { authenticatorId });
  await tab.send('WebAuthn.addCredential', { authenticatorId, credential: { ...identity, credentialId: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64') } });
  // A founding handle on a passkey no account here names, and nothing of ours on it: 33.3's step 6, the recovery's own two prompts. Cancelled at the first.
  const confirm = q('[data-part="gate"] [data-part="confirm"]');
  await click(tab, '[data-part="gate"] [data-part="use-existing"]');
  await tab.until(`${confirm} || ${q('[data-part="gate"] [role="alert"]')}`, 'the refused sign-in', 20_000);
  if (await js<boolean>(`!!${confirm}`)) await click(tab, '[data-part="gate"] [data-part="cancel-recovery"]');
  check((await gateShown(tab)) === 'locked' && !(await js<boolean>(`!!document.querySelector('.ProseMirror, [data-part="home"]')`)), "a passkey that is not this publisher's does not open it");
  // The same credential id held with another key: the device answers the prompt, and the signature
  // check against this publisher's key does not count it (33.3, step 0). Its founding handle asks for recovery, cancelled here.
  const foreign = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const foreignKey = Buffer.from(await crypto.subtle.exportKey('pkcs8', foreign.privateKey)).toString('base64');
  await tab.send('WebAuthn.clearCredentials', { authenticatorId });
  await tab.send('WebAuthn.addCredential', { authenticatorId, credential: { ...identity, privateKey: foreignKey, signCount: 0 } });
  await js('window.__prompts = 0');
  await click(tab, '[data-part="gate"] [data-part="use-existing"]');
  await tab.until(`${confirm} || ${q('[data-part="gate"] [role="alert"]')}`, 'the refused signature', 20_000);
  const counted = await js<number>('window.__prompts');
  if (await js<boolean>(`!!${confirm}`)) await click(tab, '[data-part="gate"] [data-part="cancel-recovery"]');
  check(
    counted === 1 && (await gateShown(tab)) === 'locked' && !(await js<boolean>(`!!document.querySelector('.ProseMirror, [data-part="home"]')`)),
    `an assertion from another key under this publisher's credential id is answered once and does not open it: ${await textOf(tab, '[data-part="gate"]')}`,
  );
  await tab.send('WebAuthn.clearCredentials', { authenticatorId });
  for (const credential of held) await tab.send('WebAuthn.addCredential', { authenticatorId, credential });
  await js('window.__prompts = 0');
  check((await enter(tab)) === 'home', "this publisher's passkey unlocks, onto home");
  check((await js<number>('window.__prompts')) === 1, 'unlocking asked the passkey once');
  const openCall = await js<{ ok: boolean; error?: { code: string } }>(`window.manifest.call({ apiVersion: 1, operation: 'publication.list', requestId: 'r4', params: { projectId: 'x', cursor: null, limit: 5 } })`);
  check(openCall.error?.code !== 'INTERACTION_REQUIRED', `once unlocked, the bridge runs operations again (an unknown project now answers ${openCall.error?.code ?? 'ok'})`);

  // Remove Studio from this browser: Cancel keeps it all (also while another tab is open); Remove
  // leaves the gate saying so, with "Sign in" first, and the reader host's own data is untouched. The
  // same passkey then signs in and publishes again.
  const REMOVE = 'dialog[aria-labelledby="mp-remove-title"]';
  await readEdition(tab, secondLink);
  await js(`localStorage.setItem('manifest.display', '{"scale":1.1}')`);
  await openStudio(tab, '/');
  const menuText = await js<string>(`${q('#mp-account-menu')}.textContent.replace(/\\s+/g, ' ')`);
  check(menuText.includes('Publisher ID') && !/Publisher(?! ID)/.test(menuText) && !menuText.includes('Identity') && !menuText.includes('Only one passkey') && menuText.includes('Passkeys') && !menuText.includes('Check passkey') && menuText.includes('Open a link') && menuText.includes('Remove from this browser'), `the account menu has the Publisher ID and no other Publisher line, no Identity label and no one-passkey warning: ${menuText}`);
  check(!(await js<boolean>(`!!${q('[data-part="account-dot"]')}`)) && (await js<string>(`${q('[data-part="account"]')}.getAttribute('aria-label')`)) === 'Menu', 'with nothing to act on, the account button says Menu and shows no dot');
  const editionsBefore = await homeEditions(tab);
  await pointerClick(tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await tab.until(`${q(REMOVE)}?.open && ${q(`${REMOVE} [data-part="remove-line"]`)}?.dataset.known !== 'unknown'`, 'the removal dialog');
  const dialog = await textOf(tab, REMOVE);
  check(dialog.startsWith('Remove Studio from this browser?') && dialog.includes('Drafts and publications in this browser are deleted.') && !dialog.includes('Deleted') && !dialog.includes('Kept'), `the dialog has one line: ${dialog}`);
  const buttons = await js<string[]>(`[...document.querySelectorAll(${JSON.stringify(`${REMOVE} button`)})].map((b) => b.textContent.trim())`);
  // DESIGN 32.18 "The folds": this tab was opened afresh since its last read, so the read no longer counts here and the
  // dialog offers "Check your passkey" (one read) beside Back up and Remove. It forces none.
  const offered = (await js<string>(`${q(`${REMOVE} [data-part="remove-line"]`)}.dataset.known`)) === 'offer-read';
  check(buttons.join() === (offered ? 'Back up,Check your passkey,Cancel,Remove' : 'Back up,Cancel,Remove'), `the buttons are Back up,${offered ? ' Check your passkey,' : ''} Cancel and Remove: ${buttons.join()}`);
  await pointerClick(tab, byText(REMOVE, 'Cancel'));
  await tab.until(`!${q(REMOVE)}.open`, 'the removal dialog to close');
  check((await homeEditions(tab)).join('|') === editionsBefore.join('|'), 'Cancel removes nothing');
  // Another Studio tab holds the data open: Remove says to close it, issues nothing, and Cancel still works.
  const sibling = await targets!.openPage(`${STUDIO}/`);
  for (let i = 0; i < 100 && !(await sibling.evaluate<string | null>(`document.querySelector('[data-part="gate"]')?.dataset.gate ?? null`)); i++) await Bun.sleep(100);
  await pointerClick(tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await tab.until(`${q(REMOVE)}?.open`, 'the removal dialog');
  await pointerClick(tab, q(`${REMOVE} [data-part="remove"]`));
  await tab.until(`${q(`${REMOVE} [role="alert"]`)}`, 'the line about the other tab', 10_000);
  check((await textOf(tab, `${REMOVE} [role="alert"]`)) === 'Close Studio in other tabs to continue.', 'with Studio open in another tab, Remove says to close it');
  check(await js<boolean>(`!${byText(REMOVE, 'Cancel')}.disabled`), 'Cancel works while another tab blocks the removal');
  await pointerClick(tab, byText(REMOVE, 'Cancel'));
  await tab.until(`!${q(REMOVE)}.open`, 'the removal dialog to close');
  await sibling.close();
  await Bun.sleep(500);
  check((await homeEditions(tab)).join('|') === editionsBefore.join('|') && (await js<number>(`document.querySelectorAll('[data-part="edition"]').length`)) > 0, 'a cancelled removal left everything in place');
  await pointerClick(tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await tab.until(`${q(REMOVE)}?.open`, 'the removal dialog');
  await pointerClick(tab, q(`${REMOVE} [data-part="remove"]`));
  await tab.until(`${q('[data-part="gate"]')}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  const afterRemoval = await js<{ status: string; order: string[]; primary: string }>(`({ status: ${q('[data-part="gate-status"]')}.textContent.trim(), order: [...document.querySelectorAll('[data-part="gate"] .mp-gate-actions button')].map((b) => b.textContent.trim()), primary: document.querySelector('[data-part="gate"] .mp-button-primary')?.textContent.trim() ?? '' })`);
  check(afterRemoval.status === 'Removed.' && afterRemoval.order.join() === 'Sign in,Create a passkey' && afterRemoval.primary === 'Sign in', `after removal the gate says so and offers Sign in first: ${JSON.stringify(afterRemoval)}`);
  check(await js<boolean>(`Object.keys(localStorage).every((key) => !key.startsWith('manifest.studio') && key !== 'manifest.persistence-answer') && Object.keys(sessionStorage).every((key) => !key.startsWith('manifest.studio'))`), `no Studio key is left in localStorage or sessionStorage: ${await js<string>('Object.keys(localStorage).concat(Object.keys(sessionStorage)).join(", ")')}`);
  await readEdition(tab, secondLink);
  check((await js<string | null>(`localStorage.getItem('manifest.display')`)) === '{"scale":1.1}', "the reader host's data is untouched");

  // Sign in again with the same virtual passkey, from the gate, then publish. The passkey's value
  // carries the publication, so home lists it and the next edition continues it.
  check((await openGate(tab, '/')) === 'gate' && (await textOf(tab, '[data-part="gate-status"]')) === '', 'a reload shows the usual gate, without the line about the removal');
  const { credentials: all } = await tab.send('WebAuthn.getCredentials', { authenticatorId });
  check(all.length === 1, 'the device holds one passkey');
  check((await enter(tab, { signIn: true })) === 'home', '"Sign in" brings the publisher back, onto home');
  const names = await js<string[]>(`[...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].map((e) => e.textContent.trim())`);
  // The rename was signed in the settings dialog, so the passkey's value carries the new name.
  check(names.join('|') === 'The Valley Almanac', `home lists the publication the passkey carries, under its signed name: ${names.join(', ')}`);
  await newDraft(tab);
  await writeDraft(tab, { title: 'After the clear-out', body: 'Signed with the same passkey.' });
  check((await pressPublish(tab)) === 'publish', 'Publish goes straight to the publication the passkey brought back');
  check((await textOf(tab, '[data-part="publisher-id"] .mp-id-value')) === publisherId, 'the publisher is the same one as before the removal');
  const againLink = await publish(tab);
  await closePublish(tab);
  const again = await readEdition(tab, againLink);
  check(again.status.startsWith('Signature valid') && again.text.includes('Signed with the same passkey.'), 'an edition published after removing everything verifies');
  if (tab.problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${tab.problems.join('\n')}`);
  check(true, 'no console errors, uncaught exceptions or CSP violations on Studio or the reader');
} finally {
  targets?.close();
  tab.close();
}
