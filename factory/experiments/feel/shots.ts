/**
 * Screenshots of the feel study at 320, 390, 768 and 1280 in both schemes, with checks: no sideways
 * scroll, no console error or CSP violation, a touch press marks the button, and the dark face's colour.
 * Run: CHROME_PATH=... CDP_PORT_OFFSET=... bun factory/experiments/feel/shots.ts   (FEEL_URL, default the local study server)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { launch } from '../../../tests/e2e/cdp';

const URL = process.env['FEEL_URL'] ?? 'http://127.0.0.1:8871/feel';
const out = join(import.meta.dir, 'shots');
mkdirSync(out, { recursive: true });
type Rgb = [number, number, number];

/** An 8-bit RGB or RGBA PNG without interlacing (a screenshot); the same decoder as packages/brand/scripts/depth-measure.ts. */
function decode(png: Buffer): { width: number; height: number; at: (x: number, y: number) => Rgb } {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = png[25] === 6 ? 4 : 3;
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    if (png.toString('latin1', offset + 4, offset + 8) === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i]!;
      const a = i >= channels ? px[y * stride + i - channels]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + i]! : 0;
      const c = i >= channels && y > 0 ? px[(y - 1) * stride + i - channels]! : 0;
      const paeth = () => { const p = a + b - c; const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]; return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
      px[y * stride + i] = (value + [0, a, b, (a + b) >> 1, paeth()][filter]!) & 255;
    }
  }
  return { width, height, at: (x, y) => [px[y * stride + x * channels]!, px[y * stride + x * channels + 1]!, px[y * stride + x * channels + 2]!] };
}
const hex = (rgb: Rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');

const tab = await launch(9771);
const failures: string[] = [];
try {
  for (const scheme of ['light', 'dark'] as const) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of [320, 390, 768, 1280]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: width < 768 });
      await tab.send('Page.navigate', { url: URL });
      await tab.until(`document.fonts.status === 'loaded' && document.querySelector('.dirs .screen')`, 'the study', 15_000);
      await Bun.sleep(300);
      const wide = await tab.evaluate<string>(`(() => { const over = document.documentElement.scrollWidth - innerWidth; const inside = [...document.querySelectorAll('.screen, .card')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => (el.closest('[data-look]')?.dataset.look ?? el.dataset.v) + ' ' + el.className); return over > 0 ? 'page ' + over + 'px' : inside.join('; '); })()`);
      if (wide) failures.push(`${scheme} ${width}: wider than its box: ${wide}`);
      const height = await tab.evaluate<number>('document.documentElement.scrollHeight');
      const { data } = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
      await Bun.write(join(out, `feel-${scheme}-${width}.png`), Buffer.from(data, 'base64'));
    }
  }

  // A touch press marks the button under the finger (press.ts), and lifting clears it.
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await tab.send('Page.navigate', { url: URL });
  await tab.until(`document.querySelector('[data-v="A"] .live .mp-button')`, 'the study', 15_000);
  const box = await tab.evaluate<{ x: number; y: number }>(`(() => { const b = document.querySelector('[data-v="A"] .live .mp-button'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await tab.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y }] });
  await Bun.sleep(200);
  const marked = await tab.evaluate<boolean>(`document.querySelector('[data-v="A"] .live .mp-button').hasAttribute('data-pressed')`);
  const depth = await tab.evaluate<string>(`getComputedStyle(document.querySelector('[data-v="A"] .live .mp-button')).getPropertyValue('--mp-depth')`);
  await tab.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await Bun.sleep(50);
  const cleared = !(await tab.evaluate<boolean>(`document.querySelector('[data-v="A"] .live .mp-button').hasAttribute('data-pressed')`));
  console.log(`touch press: marked ${marked}, depth while held ${depth.trim()}, cleared on lift ${cleared}`);
  if (!marked || !cleared) failures.push('touch press did not mark and clear the button');

  // The dark face: centre of the Now card's primary at rest against the card's ground, at 1x and 2x.
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  for (const scale of [1, 2]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: scale, mobile: false });
    await tab.send('Page.navigate', { url: URL });
    await tab.until(`document.querySelector('[data-v="Now"] .live .mp-button')`, 'the study', 15_000);
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    const r = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('[data-v="Now"] .live .mp-button'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await Bun.sleep(300);
    const pad = 14;
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad, scale: 1 } });
    const image = decode(Buffer.from(data, 'base64'));
    const s = scale;
    const mid = Math.round(image.height / 2);
    const face = image.at(Math.round(image.width / 2) - 0, Math.round(4 * s + pad * s));
    const centre = image.at(Math.round(image.width / 2), mid);
    const ground = image.at(1, 1);
    const left = image.at(Math.round(pad * s - 2 * s), mid);
    const right = image.at(Math.round(image.width - pad * s + 2 * s), mid);
    console.log(`dark ${scale}x: ground ${hex(ground)}, face near top ${hex(face)}, face centre ${hex(centre)} (label may cover), outside left ${hex(left)}, outside right ${hex(right)}`);
    await Bun.write(join(out, `face-dark-${scale}x.png`), Buffer.from(data, 'base64'));
  }
  // A mouse on the Mac: hover and press on each card's live primary.
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.navigate', { url: URL });
  await tab.until(`document.querySelector('[data-v="C"] .live .mp-button')`, 'the study', 15_000);
  const expected: Record<string, number> = { Now: 1.4, A: 1, B: 0.4, C: 1 };
  for (const [v, hover] of Object.entries(expected)) {
    const sel = `[data-v="${v}"] .live .mp-button-primary`;
    const c = await tab.evaluate<{ x: number; y: number }>(`(() => { const b = document.querySelector('${sel}'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
    await Bun.sleep(400);
    const atHover = Number(await tab.evaluate<string>(`getComputedStyle(document.querySelector('${sel}')).getPropertyValue('--mp-depth')`));
    await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await Bun.sleep(400);
    const atPress = Number(await tab.evaluate<string>(`getComputedStyle(document.querySelector('${sel}')).getPropertyValue('--mp-depth')`));
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    console.log(`mouse ${v}: hover ${atHover}, pressed ${atPress}`);
    if (Math.abs(atHover - hover) > 0.01 || Math.abs(atPress + 1) > 0.01) failures.push(`mouse ${v}: hover ${atHover} (want ${hover}), pressed ${atPress} (want -1)`);
  }

  // The scheme switch: Dark over a light device, kept on reload, Device gives it back.
  const ground = () => tab.evaluate<string>(`getComputedStyle(document.body).backgroundColor`);
  const before = await ground();
  await tab.evaluate(`document.querySelector('input[name=scheme][value=dark]').click()`);
  const dark = await ground();
  await tab.send('Page.reload');
  await tab.until(`document.querySelector('.dirs .screen')`, 'the study', 15_000);
  const kept = await ground();
  await tab.evaluate(`document.querySelector('input[name=scheme][value=device]').click()`);
  const back = await ground();
  console.log(`scheme switch: light ${before}, dark ${dark}, after reload ${kept}, device ${back}`);
  if (dark === before || kept !== dark || back !== before) failures.push('the scheme switch did not change, keep or give back the scheme');

  // The lockup and the nav never overlap in directions 1 and 3 at a phone's width.
  for (const width of [320, 360, 375, 390]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: true });
    await Bun.sleep(150);
    const gap = await tab.evaluate<string>(`[...document.querySelectorAll('.dir .s-home')].map((s) => { const l = s.querySelector('.mp-lockup').getBoundingClientRect(); const n = s.querySelector('.mp-shell-nav').getBoundingClientRect(); return s.closest('.dir').dataset.look + ' ' + Math.round(n.left - l.right); }).join(', ')`);
    console.log(`room between lockup and nav at ${width}: ${gap}`);
    if (/ -\d/.test(gap)) failures.push(`lockup and nav overlap at ${width}: ${gap}`);
  }

  if (tab.problems.length) failures.push(...tab.problems);
} finally {
  tab.close();
}
console.log(failures.length ? 'FAIL\n' + failures.join('\n') : 'all checks passed');
process.exit(failures.length ? 1 : 0);
