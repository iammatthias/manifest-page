// Studio's home with two browsers sharing one identity passkey (owner report 2026-11-22: "a post with
// an image didn't come over to my phone via the passkey"; "we also need some sort of 'revalidate'";
// "clicking 'open link' doesnt always work"), through the screens, on a Worker (BASE_PORT). One
// passkey holds every publication and entry (DESIGN 27):
//
//   1. Browser A makes the passkey and publishes No. 1 and No. 2 to one publication. Browser B signs
//      in with it and lists both at once. A publishes No. 3 with a photo. B, reloaded in the same
//      session, still lists two (nothing re-reads the passkey within a session); Check passkey
//      reads it and lists No. 3 with its text and image. That head was signed by A's last
//      ceremony, so its proof is not in the value (27.4): B's Copy link signs it with one prompt, then
//      B's link opens with the photo.
//   2. A's account menu: the publisher's name heads Passkeys (which holds Check passkey), Back up, Restore,
//      Remove from this browser and Delete account; then Switch account and Lock; then Open a link, Docs and
//      the test build chip. No "Only one passkey" and no dot on the button. The menu's name is the device's.
//   3. Open in an edition's menu is a link to exactly the address Copy link copies.
//   4. A passkey that holds 1 KB: D's write with the photo is refused, so home shows "Save"; after
//      Save, browser C signs in and lists No. 2 by its title.
//
// Evidence class: Chromium's virtual authenticator in headless Chromium, with the synthetic large
// blob of large-blob.ts standing in for a synced provider (its sync is this script copying
// credentials with WebAuthn.addCredential and values between browsers). It proves Studio's code
// path, not what Safari, iCloud Keychain or an iPhone do.
//
//   BASE_PORT=8901 CDP_PORT_OFFSET=911 CHROME_PATH=... bun tests/e2e/home.ts
//
// Environment: BASE_PORT (8787), CDP_PORT_OFFSET, SHOTS (home-shots in the temporary folder).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';

process.env['CDP_PORT_OFFSET'] ??= '911';
const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'home-shots');
mkdirSync(SHOTS, { recursive: true });
const { openLink } = await import('./reader');
const { CHECK, FIRST_PUBLISHER, check, closePublish, editionAction, enter, newDraft, openGate, publish, q, textOf, writeDraft, openStudio, pointerClick, editionLinkOnHome, byText } = await import('./studio');
const { chooseImages, describeImage, imagesSettled, makePicture } = await import('./pictures');
const { syntheticLargeBlob, syntheticValues, putSyntheticValues } = await import('./large-blob');
const { syntheticPrf } = await import('./synthetic-prf');
const { assertTapped, clearPrompts, countPrompts, prompts } = await import('./prompts');

const log = (line: string) => console.log(`     ${line}`);
const options = { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasLargeBlob: true };
type Browser = { name: string; tab: Tab; authenticatorId: string };

async function browser(name: string, port: number, cap?: number): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await tab.send('WebAuthn.addVirtualAuthenticator', { options });
  // Credentials are copied between these browsers and carry no PRF secret: every browser uses the SYNTHETIC PRF (synthetic-prf.ts, test-only).
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab, cap);
  await countPrompts(tab);
  return { name, tab, authenticatorId };
}

type Credential = { credentialId: string; userHandle: string; userName?: string };
const credentialsOf = async (b: Browser) => (await b.tab.send('WebAuthn.getCredentials', { authenticatorId: b.authenticatorId })).credentials as Credential[];
/** The identity passkey's user handle is 32 bytes. */
const isIdentity = (c: Credential) => Buffer.from(c.userHandle, 'base64').length === 32;

/** The provider's sync of passkeys: `credentials` appear on `to`'s device. */
async function addPasskeys(to: Browser, credentials: Credential[]) {
  for (const credential of credentials) await to.tab.send('WebAuthn.addCredential', { authenticatorId: to.authenticatorId, credential });
}
/** The provider's sync of values: `from`'s synthetic values replace what `to`'s Studio origin holds. Needs a Studio page open in `to`. */
async function syncValues(from: Browser, to: Browser) {
  if (!(await to.tab.evaluate<boolean>(`location.hostname.startsWith('studio.')`))) await openGate(to.tab, '/');
  await putSyntheticValues(to.tab, await syntheticValues(from.tab));
}

const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const rows = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="edition"] .mp-list-title')].map((e) => e.textContent.trim())`);
const menuParts = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('#mp-account-menu [data-part]')].map((e) => e.dataset.part)`);

/** Opens the account menu and picks the item `part`. */
async function account(tab: Tab, part: string) {
  await pointerClick(tab, q('[data-part="account"]'));
  await tab.until(`${q('#mp-account-menu')}?.matches(':popover-open')`, 'the account menu');
  await pointerClick(tab, q(`#mp-account-menu [data-part="${part}"]`));
}

/** Publishes a draft with one photo the size a phone takes. */
async function publishPhoto(tab: Tab) {
  await newDraft(tab);
  await writeDraft(tab, { title: 'An image', body: 'Below is a picture of the hills.' });
  const photo = await makePicture(tab, { name: 'hills.jpg', width: 4000, height: 3000, grain: 18 });
  await chooseImages(tab, [photo]);
  await imagesSettled(tab, 1);
  await describeImage(tab, 0, 'Green hills');
  const link = await publish(tab);
  await closePublish(tab);
  return link;
}

/** Home at each width, failing on sideways overflow. */
async function shootHome(tab: Tab, name: string) {
  for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1280, 900]] as const) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width < 768 ? 2 : 1, mobile: width < 768 });
    await Bun.sleep(300);
    check(!(await tab.evaluate<boolean>('document.documentElement.scrollWidth > innerWidth')), `${name} at ${width}: no sideways overflow`);
    await tab.screenshot(join(SHOTS, `${name}-${width}.png`));
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
}

const opened: Browser[] = [];
try {
  console.log('== 1. An entry with an image reaches a browser signed in earlier, by Refresh');
  const a = await browser('A', 9890);
  opened.push(a);
  check((await openGate(a.tab, '/')) === 'gate' && (await enter(a.tab, { publication: 'Shore Notes' })) === 'writing', 'A makes a passkey and names the first publication');
  await writeDraft(a.tab, { title: 'One', body: 'The first entry is only words.' });
  await publish(a.tab);
  await closePublish(a.tab);
  await newDraft(a.tab);
  await writeDraft(a.tab, { title: 'Two', body: 'The second entry is only words too.' });
  await publish(a.tab);
  await closePublish(a.tab);

  const made = await credentialsOf(a);
  check(made.length === 1 && made.filter(isIdentity).length === 1, 'A holds one passkey, the identity');

  const b = await browser('B', 9891);
  opened.push(b);
  // B's device carries the passkey (the provider's sync), and its value.
  await addPasskeys(b, made);
  await openGate(b.tab, '/');
  await syncValues(a, b);
  check((await enter(b.tab, { signIn: true })) === 'home', 'B signs in with the passkey');
  check(JSON.stringify(await rows(b.tab)) === JSON.stringify(['No. 2 · Two', 'No. 1 · One']), 'B lists No. 2 and No. 1 at once');

  const third = await publishPhoto(a.tab);
  log(`No. 3's link: ${third.length} characters`);
  check(!(await a.tab.evaluate<boolean>(`!!${q('[data-part="passkey-action"]')} || !!${q('[data-part="save"]')}`)), 'the passkey took the value with the photo: no "Sign" or "Save" waits on A');
  await syncValues(a, b);
  await openStudio(b.tab, '/');
  check(!(await rows(b.tab)).includes('No. 3 · An image'), 'B, reloaded in the same session, does not have No. 3 yet');
  await pointerClick(b.tab, q(CHECK));
  await b.tab.until(`[...document.querySelectorAll('[data-part="edition"] .mp-list-title')].some((e) => e.textContent.includes('No. 3'))`, 'No. 3 after Refresh', 30_000);
  check(JSON.stringify(await rows(b.tab)) === JSON.stringify(['No. 3 · An image', 'No. 2 · Two', 'No. 1 · One']), 'after the account menu\'s Refresh B lists No. 3 above the two');
  await b.tab.until(homeReady, 'home');
  // The head A signed last has no proof in the value: the menu's Open signs it first (one prompt that writes).
  const signFirst = q('[data-part="edition"] [data-part="copy-link"][data-sign]');
  await b.tab.until(`${signFirst} && !${signFirst}.disabled`, 'the share buttons ready to sign', 20_000);
  check(!(await b.tab.evaluate<boolean>(`!!${q('[data-part="passkey-action"]')}`)), 'B shows no waiting "Sign"');
  // Removal says what is deleted here and nothing of what the passkey holds (release review S1).
  const REMOVE_B = 'dialog[aria-labelledby="mp-remove-title"]';
  await pointerClick(b.tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await b.tab.until(`${q(REMOVE_B)}?.open`, 'the removal dialog');
  check((await textOf(b.tab, `${REMOVE_B} [data-part="remove-line"]`)) === 'Drafts and publications in this browser are deleted.', 'B, signed in with a head still to sign: removal says what is deleted here');
  await pointerClick(b.tab, byText(REMOVE_B, 'Cancel'));
  await b.tab.until(`!${q(REMOVE_B)}.open`, 'the removal dialog to close');
  await clearPrompts(b.tab);
  await editionAction(b.tab, 'Open');
  await b.tab.until(`!${q('[data-part="copy-link"][data-sign]')} && ${homeReady}`, 'the head signed', 30_000);
  const opened1 = await prompts(b.tab);
  check(opened1.length === 1 && opened1[0]!.write && !opened1[0]!.read && opened1[0]!.allowed === 1, `the first tap on Open is one prompt that writes (${JSON.stringify(opened1)})`);
  assertTapped(opened1);
  check((await textOf(b.tab, '[data-part="publication-line"]')) === 'Signed', 'after the first tap signs the head, the publication says "Signed"');
  const fromB = await editionLinkOnHome(b.tab);
  await openLink(b.tab, fromB);
  const photos = await b.tab.evaluate<number>(`document.querySelectorAll('.mr-body [role="img"][aria-label="Green hills"]').length`);
  check(photos === 1, `B's link for No. 3 opens on the reader with its described photo (${photos})`);
  await openStudio(b.tab, '/');

  console.log('== 2. The account menu');
  await a.tab.until(homeReady, 'A home');
  const parts = await menuParts(a.tab);
  log(`A's account menu: ${parts.join(', ')}`);
  for (const part of ['publisher', 'passkeys', 'back-up', 'restore', 'remove-from-browser', 'delete-account', 'switch-account', 'lock', 'open-link-menu', 'docs', 'build-note']) check(parts.includes(part), `the account menu holds ${part}`);
  check(!parts.includes('refresh'), 'the menu has no "Check passkey": it is in Passkeys');
  check(!parts.includes('details') && !parts.includes('fingerprint') && !parts.includes('add-second'), 'the account menu has no fingerprint line and no "Only one passkey" item');
  // Less the notices, which come and go with this browser's storage.
  const owned = await a.tab.evaluate<string[]>(`[...document.querySelectorAll('#mp-account-menu [data-part="publisher-group"] > [data-part]')].map((e) => e.dataset.part).filter((part) => !['storage-note', 'passkey-unsupported', 'replace-unrelated'].includes(part))`);
  check(JSON.stringify(owned) === JSON.stringify(['publisher', 'publisher-id', 'passkeys', 'back-up', 'restore']), `the publisher's name heads what is the publisher's: ${owned.join(', ')}`);
  const at = (part: string) => parts.indexOf(part);
  check(at('publisher') < at('switch-account') && at('switch-account') < at('lock') && at('lock') < at('open-link-menu') && at('open-link-menu') < at('docs') && at('docs') < at('remove-from-browser') && at('remove-from-browser') < at('delete-account'), 'then Switch account and Lock, then Open a link and Docs, and last what deletes');
  check(!parts.includes('publication-passkey'), 'the account menu has no Publications group');
  check(!(await a.tab.evaluate<boolean>(`!!${q('[data-part="account-dot"]')}`)), 'the account button shows no dot while nothing has failed');
  check(!(await a.tab.evaluate<boolean>(`!!${q('[data-part="home-footer"]')}`)), 'home has no footer');
  const identityName = (await credentialsOf(a)).find(isIdentity)!.userName ?? '';
  check(identityName === FIRST_PUBLISHER, `the passkey is named for its publisher, as typed on the gate (DESIGN 33.5): "${identityName}"`);
  check((await textOf(a.tab, '[data-part="publisher-name"]')) === identityName, 'the account menu is headed by the publisher\'s name, as the device names the passkey');
  await a.tab.press('Escape');

  console.log('== 3. Open and Copy link give the same address');
  await editionLinkOnHome(a.tab);
  await a.tab.evaluate(`(() => { window.__copied = null; navigator.clipboard.writeText = (text) => ((window.__copied = text), Promise.resolve()); })()`);
  await pointerClick(a.tab, q('[data-part="edition"] [data-part="copy-link"]'));
  await a.tab.until('window.__copied', 'the copied link');
  const copied = await a.tab.evaluate<string>('window.__copied');
  const button = q('[data-part="edition"] [data-part="edition-more"]');
  await pointerClick(a.tab, button);
  await a.tab.until(`document.getElementById(${button}.getAttribute('aria-controls'))?.matches(':popover-open')`, 'the edition menu');
  const open = await a.tab.evaluate<{ tag: string; href: string | null; target: string | null }>(`(() => { const o = document.querySelector('[data-part="edition"] [data-part="open"]'); return { tag: o?.localName ?? '', href: o?.getAttribute('href') ?? null, target: o?.getAttribute('target') ?? null }; })()`);
  check(open.tag === 'a' && open.target === '_blank', 'Open is a link that opens a new tab');
  check(open.href === copied && copied === third, `Open goes to exactly the address Copy link copies (${copied.length} characters), the published one`);
  await a.tab.press('Escape');
  for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1280, 900]] as const) {
    await a.tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width < 768 ? 2 : 1, mobile: width < 768 });
    await Bun.sleep(300);
    check(!(await a.tab.evaluate<boolean>('document.documentElement.scrollWidth > innerWidth')), `home at ${width}: no sideways overflow`);
    await a.tab.screenshot(join(SHOTS, `home-${width}.png`));
    await pointerClick(a.tab, q('[data-part="account"]'));
    await a.tab.until(`${q('#mp-account-menu')}?.matches(':popover-open')`, 'the account menu');
    await a.tab.screenshot(join(SHOTS, `home-menu-${width}.png`));
    await a.tab.press('Escape');
  }
  log(`screenshots in ${SHOTS}`);
  // The page as drawn, without its scripts, for webkit-home.ts: the same markup and styles in WebKit, with Open's address.
  await editionLinkOnHome(a.tab);
  const snapshot = await a.tab.evaluate<string>(`(() => {
    const page = document.documentElement.cloneNode(true);
    page.querySelectorAll('script, link[rel="modulepreload"]').forEach((e) => e.remove());
    page.querySelectorAll('[href], [src]').forEach((e) => { for (const name of ['href', 'src']) if (e.hasAttribute(name)) e.setAttribute(name, new URL(e.getAttribute(name), location.href).href); });
    return '<!doctype html>' + page.outerHTML;
  })()`);
  await Bun.write(join(SHOTS, 'home-snapshot.html'), snapshot);
  await Bun.write(join(SHOTS, 'home-copied.txt'), copied);

  console.log('== 4. A passkey that holds 1 KB');
  const d = await browser('D', 9892, 1024);
  opened.push(d);
  check((await openGate(d.tab, '/')) === 'gate' && (await enter(d.tab, { publication: 'Hill Notes' })) === 'writing', 'D makes a passkey and names the first publication');
  await writeDraft(d.tab, { title: 'One', body: 'The first entry is only words.' });
  await publish(d.tab);
  await closePublish(d.tab);
  await publishPhoto(d.tab);
  // The write with the photo is refused by the 1 KB passkey: the copy is stale, and home offers "Save".
  const save = q('[data-part="save"]');
  await d.tab.until(`${save} && !${save}.disabled`, '"Save" ready', 20_000);
  check(!(await d.tab.evaluate<boolean>(`!!${q('[data-part="passkey-action"]')}`)) && (await textOf(d.tab, '[data-part="save"]')) === 'Save', 'the write with the photo was refused: home shows "Save" and no "Sign"');
  await shootHome(d.tab, 'home-save');
  // While Save waits, removing Studio says the same line, and offers a backup first.
  const REMOVE = 'dialog[aria-labelledby="mp-remove-title"]';
  await pointerClick(d.tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await d.tab.until(`${q(REMOVE)}?.open`, 'the removal dialog');
  check((await textOf(d.tab, `${REMOVE} [data-part="remove-line"]`)) === 'Drafts and publications in this browser are deleted.' && (await d.tab.evaluate<boolean>(`!!${q(`${REMOVE} [data-part="back-up-first"]`)}`)), 'with Save waiting, the removal dialog says what is deleted here and offers Back up');
  await pointerClick(d.tab, byText(REMOVE, 'Cancel'));
  await d.tab.until(`!${q(REMOVE)}.open`, 'the removal dialog to close');
  await pointerClick(d.tab, save);
  await d.tab.until(`!${save} && ${homeReady}`, 'Save to finish', 30_000);
  check((await textOf(d.tab, '[data-part="home-note"]')) === 'Saved', 'after Save succeeds, home says "Saved"');
  const c = await browser('C', 9893, 1024);
  opened.push(c);
  await addPasskeys(c, await credentialsOf(d));
  await openGate(c.tab, '/');
  await syncValues(d, c);
  check((await enter(c.tab, { signIn: true })) === 'home', 'C signs in with the passkey after it');
  const onC = await rows(c.tab);
  log(`C home: ${JSON.stringify(onC)}`);
  check(onC[0] === 'No. 2 · An image', 'C lists the entry with the photo by its title: the photo did not fit, the entry still travels');

  for (const x of opened) if (x.tab.problems.length > 0) throw new Error(`FAIL console errors on ${x.name}:\n${x.tab.problems.join('\n')}`);
  console.log('PASS home: Refresh brings an entry with an image published elsewhere, its first share signs it, the account menu holds every account action, Open is the copied address, and an image that does not fit leaves its entry');
} finally {
  for (const x of opened) x.tab.close();
}
