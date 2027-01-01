// The screens DESIGN 27.16 touched, at 320, 390, 768 and 1280 px, and two tabs of one browser.
// Screenshots go to OUT (a directory); look at them. Checks: no sideways overflow at any width, the
// second tab's home lists a change the first tab made without a reload, and no console error.
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts.
// "Sign again" is shown here by writing the session note a read leaves (the path that really leaves
// it is in one-value.ts part 5). Not evidence about Safari or a real passkey.
//
//   OUT=/tmp/shots CDP_PORT_OFFSET=951 CHROME_PATH=... bun tests/e2e/settings-screens.ts
import { debugPort, launch, type Tab } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import * as S from './studio';

const { q, check, pointerClick, byText } = S;
const OUT = process.env['OUT'] ?? 'tests/e2e/out/settings-screens';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const WIDTHS = [320, 390, 768, 1280];
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);

/** `reveal`: an expression run after each resize, to scroll something into view. */
async function shots(tab: Tab, name: string, reveal?: string) {
  for (const width of WIDTHS) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 700 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 700 });
    await Bun.sleep(250);
    if (reveal) await tab.evaluate(reveal);
    const [scroll, client] = await tab.evaluate<[number, number]>(`[document.documentElement.scrollWidth, document.documentElement.clientWidth]`);
    const dialog = await tab.evaluate<[number, number] | null>(`(() => { const d = document.querySelector('dialog[open]'); if (!d) return null; const r = d.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })()`);
    check(scroll <= client && (!dialog || (dialog[0] >= 0 && dialog[1] <= width)), `${name} at ${width}px: no sideways overflow (${scroll} ≤ ${client}${dialog ? `, dialog ${dialog[0]} to ${dialog[1]}` : ''})`);
    await tab.screenshot(`${OUT}/${name}-${width}.png`);
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
}

const tab = await launch(9760);
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await syntheticLargeBlob(tab);
  await S.withPasskey(tab);
  check((await S.openStudio(tab, '/', { publication: 'A fairly long publication name' })) === 'writing', 'a passkey at the gate');
  await S.writeDraft(tab, { title: 'One', body: 'An entry.' });
  await S.publish(tab);
  await S.closePublish(tab);
  if ((await S.studioPage(tab)) === 'writing') await S.goHome(tab);
  await tab.until(homeReady, 'home', 20_000);

  // Settings of a published publication: "Save" with its passkey icon.
  await pointerClick(tab, q('[data-part="publication"] [data-part="settings"]'));
  await tab.until(`${q(SETTINGS)}.open && ${saveStep} && !${saveStep}.disabled`, 'settings with its read prepared', 20_000);
  await shots(tab, 'settings-save');
  // The title, the views and the actions stay in sight in every view, and the sheet keeps its height.
  const at = () => tab.evaluate<number[]>(`[${q(SETTINGS)}.getBoundingClientRect().height, ${q('#mp-settings-title')}.getBoundingClientRect().top, ${saveStep}.getBoundingClientRect().bottom, innerHeight].map(Math.round)`);
  const details = await at();
  await pointerClick(tab, q(`${SETTINGS} .mp-dialog-views input[value="look"]`));
  await tab.evaluate(`${q(`${SETTINGS} .mp-look-fields`)}.scrollIntoView({ block: 'end' })`);
  const look = await at();
  check(look.join() === details.join() && details[1]! > 0 && details[2]! <= details[3]!, `choosing Look and scrolling it moves neither the title nor Save (${details.join()} and ${look.join()})`);
  await tab.evaluate(`${q(`${SETTINGS} .mp-dialog-body`)}.scrollTo(0, 0)`);
  await shots(tab, 'settings-look');
  await shots(tab, 'settings-look-fields', `${q(`${SETTINGS} .mp-look-fields`)}.scrollIntoView({ block: 'end' })`);
  // A name that is refused is shown where it can be mended.
  await tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await pointerClick(tab, saveStep);
  await tab.until(`document.activeElement === ${q(`${SETTINGS} [data-part="name"]`)}`, 'an empty name to bring its field back from Look');
  await shots(tab, 'settings-name-problem');
  await tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.value = 'A fairly long publication name'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  // The delete confirm, its button prepared.
  await pointerClick(tab, q('[data-part="delete-publication"]'));
  const confirmDelete = q('[data-part="delete-publication-confirm"]');
  await tab.until(`${confirmDelete} && !${confirmDelete}.disabled`, 'the delete prompt prepared', 20_000);
  await shots(tab, 'delete-confirm');
  await pointerClick(tab, byText(SETTINGS, 'Cancel'));
  // A rename, read: the dialog's "Sign".
  await tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await tab.type('Renamed here');
  await pointerClick(tab, saveStep);
  await tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the read', 20_000);
  await shots(tab, 'settings-sign');
  await pointerClick(tab, byText(SETTINGS, 'Cancel'));
  const sign = q('[data-part="passkey-action"]');
  await tab.until(`!${q(SETTINGS)}.open && ${sign} && !${sign}.disabled`, 'home\'s "Sign"', 20_000);
  await shots(tab, 'home-sign');
  // "Sign again": the note a read leaves for this session, written here and home opened again.
  const publicationId = await tab.evaluate<string>(`${q('[data-part="publication"]')}.getAttribute('aria-labelledby').slice('mp-pub-'.length)`);
  // The note names the account it came with (DESIGN 33.1): the one this tab is logged into.
  await tab.evaluate(`sessionStorage.setItem('manifest.studio.passkey-value', JSON.stringify({ via: 'unlock', kind: 'identity', changed: true, needs: [], forks: [], resign: [${JSON.stringify(publicationId)}], projectId: JSON.parse(sessionStorage.getItem('manifest.studio.login')).projectId }))`);
  await tab.send('Page.reload');
  await tab.until(`${homeReady} && ${sign} && !${sign}.disabled`, 'home again', 20_000);
  check((await S.textOf(tab, '[data-part="passkey-action"]')) === 'Sign again', 'home shows "Sign again" for a publication a read kept the settings of');
  await shots(tab, 'home-sign-again');
  // Once those settings are signed the note is gone: a later rename left unsigned reads "Sign".
  await pointerClick(tab, sign);
  await tab.until(`!${sign} && ${homeReady}`, 'signed again', 20_000);
  await pointerClick(tab, q('[data-part="publication"] [data-part="settings"]'));
  await tab.until(`${q(SETTINGS)}.open && ${saveStep} && !${saveStep}.disabled`, 'settings again', 20_000);
  await tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await tab.type('Renamed twice');
  await pointerClick(tab, saveStep);
  await tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the second read', 20_000);
  await pointerClick(tab, byText(SETTINGS, 'Cancel'));
  await tab.until(`!${q(SETTINGS)}.open && ${sign} && !${sign}.disabled`, 'home\'s "Sign" for the second rename', 20_000);
  check((await S.textOf(tab, '[data-part="passkey-action"]')) === 'Sign', 'after the kept settings are signed, a later rename reads "Sign", not "Sign again"');

  // Two tabs of one browser: a second tab in the same profile, unlocked as the first is.
  const unlocked = await tab.evaluate<string>(`sessionStorage.getItem('manifest.studio.unlocked')`);
  const created = (await (await fetch(`http://127.0.0.1:${debugPort(9760)}/json/new?${encodeURIComponent(`${S.STUDIO}/`)}`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const waiting = new Map<number, (value: any) => void>();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) waiting.get(message.id)?.(message.result);
  });
  const second = <T>(expression: string) =>
    new Promise<T>((resolve) => {
      waiting.set(++id, (result) => resolve(result?.result?.value as T));
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    });
  const secondUntil = async (condition: string, what: string, timeout = 20_000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await second<boolean>(`!!(${condition})`)) return;
      await Bun.sleep(100);
    }
    throw new Error(`timed out waiting for ${what} in the second tab`);
  };
  await secondUntil(`document.readyState === 'complete'`, 'the page');
  await second(`(sessionStorage.setItem('manifest.studio.unlocked', ${JSON.stringify(unlocked)}), location.replace('/'))`);
  const names = `[...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].map((e) => e.textContent.trim()).join('|')`;
  await secondUntil(`${homeReady} && ${names} === 'Renamed twice'`, 'home listing the publication');
  const drafts = `document.querySelectorAll('[data-part="drafts"] .mp-list-item').length`;
  const before = await second<number>(drafts);
  // The first tab writes a draft: a commit with no prompt, announced on the store's channel.
  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'Written in the first tab', body: 'Text.' });
  await secondUntil(`${homeReady} && ${drafts} === ${before + 1}`, 'the draft the first tab wrote, with no reload');
  check(true, `the second tab's home lists a draft the first tab wrote, with no reload (${before} to ${before + 1} drafts)`);
  socket.close();

  check(tab.problems.length === 0, `no console errors, exceptions or CSP violations${tab.problems.length ? `: ${tab.problems.join(' | ')}` : ''}`);
  console.log(`settings screens passed; screenshots in ${OUT}`);
} finally {
  tab.close();
}
