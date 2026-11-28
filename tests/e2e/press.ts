// A press under a finger (packages/brand/src/press.ts), in headless Chromium with touch emulation
// against the owner's preview (BASE_PORT, default 8787). No passkey is made.
//
//   1. Studio's gate: a touch on the primary sets data-pressed; 40 ms later its paper is on its way to pressed
//      (language 4: the shadow loses its fall and shows a dent); held, it is pressed; the browser taking the
//      touch away (touchcancel) clears it and the primary is back at rest.
//   2. A touch that turns into a scroll clears it, and the page scrolls.
//   3. The keyboard never sets data-pressed: Space held shows the same press through :active.
//   4. The listeners are passive on Studio and on /read, and a document carries no script and no listener.
//   5. Every page either carries no script, and then keeps the browser's tap highlight on its buttons
//      (the one press iOS Safari paints without a script), or runs the helper (data-press on the root,
//      the three passive listeners) and draws no tap highlight.
//
// Evidence class: Chromium's touch emulation and computed styles. It says nothing about iOS Safari, where
// the helper exists because :active is not applied to a tap on a page with no touch listener, and where
// the tap highlight has not been seen on a device.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=1571 bun tests/e2e/press.ts
//   SHOTS=dir also saves the primary at rest, 40 ms into a press and held, in both schemes.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { READER, STUDIO, check, openGate, q } from './studio';

const SHOTS = process.env['SHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PRIMARY = q('[data-part="create"]');
/** Pressed paper (packages/brand/src/depth.css): a dent inside its top, and no fall under its foot (the 0 1px 3px shadow of rest). */
const isPressed = (shadow: string) => /inset/.test(shadow) && !/0px 1px 3px/.test(shadow);
const atRest = (shadow: string) => /0px 1px 3px/.test(shadow);
let heldShadow = '';

const tab = await launch(9396);

const centre = (expression: string) => tab.evaluate<{ x: number; y: number }>(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pressed = (expression: string) => tab.evaluate<boolean>(`${expression}.hasAttribute('data-pressed')`);
const shadow = (expression: string) => tab.evaluate<string>(`getComputedStyle(${expression}).boxShadow`);
const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', at?: { x: number; y: number }) => tab.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });

/** The pointer listeners on the document, as the browser reports them. */
async function pointerListeners(tab: Tab): Promise<Array<{ type: string; passive: boolean }>> {
  const { result } = await tab.send('Runtime.evaluate', { expression: 'document' });
  const { listeners } = await tab.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
  return (listeners as Array<{ type: string; passive: boolean }>).filter((listener) => /^pointer(down|up|cancel)$/.test(listener.type));
}

const hears = (listeners: Array<{ type: string; passive: boolean }>) =>
  ['pointerdown', 'pointerup', 'pointercancel'].every((type) => listeners.some((listener) => listener.type === type)) && listeners.every((listener) => listener.passive);

async function shot(name: string) {
  if (!SHOTS) return;
  const box = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const r = ${PRIMARY}.getBoundingClientRect(); return { x: Math.max(0, r.x - 24), y: r.y - 24, width: r.width + 48, height: r.height + 48 }; })()`);
  const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 3 } });
  await Bun.write(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  check((await openGate(tab)) === 'gate', 'Studio shows the gate');

  for (const scheme of ['light', 'dark']) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await Bun.sleep(300);
    const rest = await shadow(PRIMARY);
    check(!(await pressed(PRIMARY)) && atRest(rest), `${scheme}: the primary rests, its paper casting a shadow`);
    await shot(`press-rest-${scheme}`);
    await touch('touchStart', await centre(PRIMARY));
    check(await pressed(PRIMARY), `${scheme}: a touch sets data-pressed on the primary`);
    await Bun.sleep(40);
    check((await shadow(PRIMARY)) !== rest, `${scheme}: 40 ms into the touch the shadow has moved`);
    await shot(`press-40ms-${scheme}`);
    await Bun.sleep(260);
    heldShadow = await shadow(PRIMARY);
    check(isPressed(heldShadow), `${scheme}: held, the primary is pressed: a dent and no fall (${heldShadow})`);
    await shot(`press-held-${scheme}`);
    await touch('touchCancel');
    check(!(await pressed(PRIMARY)), `${scheme}: a touch the browser takes away clears the press`);
    await Bun.sleep(300);
    check((await shadow(PRIMARY)) === rest, `${scheme}: the primary is back at rest`);
  }

  // A short window, so the gate scrolls: a finger that starts on the button and drags is a scroll.
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 300, deviceScaleFactor: 2, mobile: true });
  await Bun.sleep(200);
  check(await tab.evaluate<boolean>('document.documentElement.scrollHeight > innerHeight'), 'the short gate can scroll');
  const start = await centre(PRIMARY);
  await touch('touchStart', start);
  check(await pressed(PRIMARY), 'a touch that will become a scroll starts as a press');
  for (let step = 1; step <= 8; step++) {
    await touch('touchMove', { x: start.x, y: start.y - step * 15 });
    await Bun.sleep(16);
  }
  await tab.until('scrollY > 0', 'the page to scroll under the finger');
  check(!(await pressed(PRIMARY)), 'the scroll cleared the press while the finger is still down');
  await touch('touchEnd');
  check((await tab.evaluate<number>('document.querySelectorAll("dialog[open]").length')) === 0 && !(await pressed(PRIMARY)), 'lifting after a scroll activates nothing');
  await tab.evaluate('scrollTo(0, 0)');

  // The keyboard: Space held is the browser's own :active, and no attribute.
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.evaluate(`${PRIMARY}.focus()`);
  const space = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 };
  await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...space });
  check((await tab.evaluate<boolean>(`${PRIMARY}.matches(':active')`)) && !(await pressed(PRIMARY)), 'Space held shows :active and sets no data-pressed');
  await Bun.sleep(300);
  check((await shadow(PRIMARY)) === heldShadow, 'Space held presses the primary exactly as a held touch does');
  // Focus moves away before the key lifts, so nothing is activated.
  await tab.evaluate(`${PRIMARY}.blur()`);
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...space });

  const studio = await pointerListeners(tab);
  check(hears(studio), `Studio hears pointerdown, pointerup and pointercancel on the document, each passively: ${studio.map((listener) => listener.type).join(', ')}`);

  await tab.send('Page.navigate', { url: `${READER}/read` });
  await tab.until(`${q('.mp-button')}`, 'the reader page');
  const reader = await pointerListeners(tab);
  check(hears(reader), `/read hears the same three, each passively: ${reader.map((listener) => listener.type).join(', ')}`);
  const button = q('.mp-button');
  await touch('touchStart', await centre(button));
  check(await pressed(button), '/read: a touch sets data-pressed on a button');
  await touch('touchCancel');
  check(!(await pressed(button)), '/read: the cancelled touch clears it');

  await tab.send('Page.navigate', { url: `${READER}/` });
  await tab.until(`document.readyState === 'complete' && ${q('.mp-button')}`, 'the reader home');
  check((await tab.evaluate<number>('document.scripts.length')) === 0 && (await pointerListeners(tab)).length === 0, 'a document carries no script and no listener');

  const highlight = `getComputedStyle(${q('.mp-button')}).webkitTapHighlightColor`;
  const pages = [
    ...['/', '/docs', '/docs/publish', '/about', '/privacy', '/contact', '/not-a-page', '/read', '/print'].map((path) => READER + path),
    `${STUDIO}/`,
  ];
  for (const url of pages) {
    await tab.send('Page.navigate', { url });
    await tab.until(`document.readyState === 'complete'`, url);
    await Bun.sleep(300);
    // A page with no button of its own is measured on one added from here, as its stylesheet would draw it.
    await tab.evaluate(`${q('.mp-button')} || document.body.append(Object.assign(document.createElement('a'), { className: 'mp-button', textContent: 'Probe' }))`);
    const scripts = await tab.evaluate<number>('document.scripts.length');
    const marked = await tab.evaluate<boolean>(`document.documentElement.hasAttribute('data-press')`);
    const tint = await tab.evaluate<string>(highlight);
    const clear = /rgba\(0, 0, 0, 0\)|transparent/.test(tint);
    if (scripts === 0) check(!marked && !clear, `${url}: no script, so its buttons keep the tap highlight (${tint})`);
    else check(marked && clear && hears(await pointerListeners(tab)), `${url}: its script runs the press helper and its buttons draw no tap highlight`);
  }

  // The missing page answers 404 on purpose; that is the one problem expected.
  const problems = tab.problems.filter((problem) => !problem.includes('/not-a-page'));
  check(problems.length === 0, `no console error or CSP violation: ${problems.join(' | ')}`);
  console.log('PASS press');
} finally {
  tab.close();
}
