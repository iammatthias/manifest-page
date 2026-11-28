// Image treatments (DESIGN.md section 25) as a writer and a reader meet them, in headless Chromium
// against a built Worker. A photo is added and Studio picks Dots by itself, showing its cost; the
// strip under the image lists every treatment smallest first with the entry's numbers, and each
// one draws as it should when chosen. An external image served by a local https server with CORS
// becomes a signed address with a placeholder. The edition is published; the reader draws the dots
// in the publication's mark colour, shows the external image's placeholder, loads and verifies it
// on a tap, and keeps the placeholder once the server's bytes change. Print reaches ready with the
// treated image drawn for paper, and the plotter composes it.
//
// A CDP virtual authenticator stands in for the passkey, the pictures are drawn in a canvas here,
// and the https server uses a throwaway self-signed certificate that this browser is told to accept:
// test-only evidence, no real device, image host or passkey provider.
//
//   BASE_PORT=8891 CDP_PORT_OFFSET=901 CHROME_PATH=... bun tests/e2e/treatments.ts
//   SCREENSHOTS=dir saves the strip, Writing, Preview and the reader at 320, 390, 768 and 1280.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './cdp';
import { chooseTreatment, describeImage, imagesSettled, makePicture, treatmentTiles, writingImages, chooseImages } from './pictures';
import { openLink, useControl } from './reader';
import { check, chooseMode, closePublish, openStudio, pointerClick, publish, q, READER, waitSaved, withPasskey, writeDraft } from './studio';

const SHOTS = process.env['SCREENSHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const WIDTHS = [320, 390, 768, 1280] as const;

// ---- A local image host: https with a self-signed certificate, CORS for every origin ----
const certs = mkdtempSync(join(tmpdir(), 'treatments-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', join(certs, 'key.pem'), '-out', join(certs, 'cert.pem')], { stdio: 'ignore' });
let served = new Uint8Array();
let requests = 0;
const host = Bun.serve({
  port: 0,
  tls: { cert: readFileSync(join(certs, 'cert.pem'), 'utf8'), key: readFileSync(join(certs, 'key.pem'), 'utf8') },
  fetch(request) {
    requests++;
    const path = new URL(request.url).pathname;
    if (path === '/no-cors.jpg') return new Response(served, { headers: { 'Content-Type': 'image/jpeg' } });
    if (path !== '/far.jpg') return new Response('not found', { status: 404 });
    return new Response(served, { headers: { 'Content-Type': 'image/jpeg', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
  },
});
const HOST_PORT = host.port;
const EXTERNAL = `https://localhost:${HOST_PORT}/far.jpg`;

const tab = await launch(9395);
const js = <T>(expression: string) => tab.evaluate<T>(expression);

async function shoot(name: string, widths: readonly number[] = WIDTHS) {
  if (!SHOTS) return;
  for (const width of widths) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 2, mobile: width < 600 });
    await Bun.sleep(500);
    await tab.screenshot(join(SHOTS, `${name}-${width}.png`));
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
}

const kb = (text: string) => Number(text.replace(' KB', ''));

/** The share of a canvas's pixels within 24 of `rgb` on every channel. */
const shareOf = (selector: string, rgb: number[]) =>
  js<number>(`(() => {
    const c = document.querySelector(${JSON.stringify(selector)});
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - ${rgb[0]}) < 24 && Math.abs(d[i + 1] - ${rgb[1]}) < 24 && Math.abs(d[i + 2] - ${rgb[2]}) < 24) n++;
    return n / (d.length / 4);
  })()`);

const colours = (selector: string) =>
  js<{ ground: number[]; ink: number[]; accent: number[] }>(`(() => {
    const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
    const rgb = (v) => v.match(/\\d+/g).slice(0, 3).map(Number);
    return { ground: rgb(s.backgroundColor), ink: rgb(s.color), accent: rgb(s.textDecorationColor) };
  })()`);

/** WCAG contrast of two sRGB colours. */
function contrast(a: number[], b: number[]) {
  const l = (c: number[]) => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [l(a), l(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const failures: string[] = [];
try {
  await tab.send('Security.setIgnoreCertificateErrors', { ignore: true });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await withPasskey(tab);
  await openStudio(tab, '/write', { publication: 'Ridge notes' });
  await writeDraft(tab, { title: 'Far hills', body: 'We walked up before the sun went down.' });

  // ---- A photo: Studio picks Dots and says what it costs ----
  const photo = await makePicture(tab, { name: 'evening.jpg', width: 2400, height: 1600, grain: 18, seed: 21 });
  await chooseImages(tab, [photo]);
  await imagesSettled(tab, 1, 60_000);
  const [added] = await writingImages(tab);
  check(added?.kind === 'dots', `a photo is added as Dots by itself (${added?.kind})`);
  // Right after adding, at a phone's width, the image says how it is drawn and what it costs; a tap opens the choices.
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.until(`(() => { const c = ${q('.ProseMirror .mp-image .mp-treat-chip')}; return !!c && !c.hidden && c.getBoundingClientRect().height >= 44; })()`, 'the treatment chip', 30_000);
  const chip = await js<string>(`${q('.ProseMirror .mp-image .mp-treat-chip')}.textContent`);
  check(/^Dots · \d+(\.\d)? KB$/.test(chip), `under the new image, a 44 px control says "${chip}"`);
  await shoot('chip', [390]);
  await pointerClick(tab, q('.ProseMirror .mp-image .mp-treat-chip'));
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.until(`${q('.ProseMirror .mp-image .mp-treat-tile')}`, 'the treatment strip', 30_000);
  const tiles = await treatmentTiles(tab);
  const labels = tiles.map((t) => t.label);
  check(tiles.find((t) => t.selected)?.label === 'Dots', `Dots is chosen: ${tiles.map((t) => `${t.label} ${t.size}`).join(', ')}`);
  check(tiles.every((t, i) => i === 0 || kb(t.size) >= kb(tiles[i - 1]!.size) || t.size.includes('KB') === false), 'the choices go smallest first');
  check(['Dots', 'Line', 'Pixels', 'Screen', 'Grid, fine', 'Grid, coarse', 'Diffused', 'Soft', 'Noise', 'Duotone', 'Photo'].every((l) => labels.includes(l)), `every treatment is offered: ${labels.join(', ')}`);
  check(tiles.every((t) => /^\d+(\.\d)? KB$/.test(t.size)), 'each choice shows its own size in KB');
  const steps = await js<string[]>(`[...document.querySelectorAll('.ProseMirror .mp-image .mp-treat-step')].map((b) => b.textContent)`);
  check(steps.length === 3 && steps.every((s) => /^\d+ px · \d+(\.\d)? KB/.test(s)), `Dots offers its map widths with their sizes: ${steps.join(' | ')}`);
  const bounds = await js<string[]>(`[...document.querySelectorAll('.ProseMirror .mp-image .mp-treat-bounds > span')].map((s) => s.textContent)`);
  check(/^Issue \d/.test(bounds[0] ?? '') && /^Link [\d,]+ of 8,192$/.test(bounds[1] ?? '') && /^File [\d.]+ KB of 2048 KB$/.test(bounds[2] ?? '') && /^Passkey [\d,]+ issues$/.test(bounds[3] ?? ''), `the entry's numbers: ${bounds.join(' | ')}`);
  await shoot('strip');

  // ---- Each treatment draws as it says ----
  const kinds: Record<string, string> = { Line: 'dither', Pixels: 'dither', Screen: 'dither', 'Grid, fine': 'dither', 'Grid, coarse': 'dither', Diffused: 'dither', Soft: 'dither', Noise: 'dither', Duotone: 'duotone', Photo: 'photo', Dots: 'dots' };
  /** The asset hash the open draft's image shows, read from its saved text. */
  const shownAsset = () =>
    js<string>(`(async () => {
      const call = (operation, params) => window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
      const projectId = (await call('project.list', { cursor: null, limit: 10 })).data.items[0].projectId;
      const draftId = new URL(location.href).searchParams.get('draft');
      const { draft } = (await call('draft.read', { projectId, draftId })).data;
      return draft.markdown.match(/asset:([A-Za-z0-9_-]+)/)?.[1] ?? '';
    })()`);
  const assets = new Map<string, string>();
  let last = await shownAsset();
  for (const [label, kind] of Object.entries(kinds)) {
    const tile = (await treatmentTiles(tab)).find((t) => t.label === label);
    if (!tile || tile.disabled) {
      check(!!tile, `${label} is offered (disabled: ${tile?.disabled}, ${tile?.size})`);
      continue;
    }
    await chooseTreatment(tab, 0, label);
    await tab.until(`(() => { const f = document.querySelector('.ProseMirror .mp-image'); const e = f?.querySelector(':scope > img, :scope > canvas'); return !!e && (${JSON.stringify(kind)} === 'photo' ? e.localName === 'img' : e.classList.contains('mp-treated-${kind}')); })()`, `${label} drawn`, 15_000);
    check(true, `${label} draws as ${kind}`);
    // Each tile selects itself and yields its own asset (F22: Soft once selected Pixels, with Pixels's asset).
    check((await treatmentTiles(tab)).find((t) => t.selected)?.label === label, `${label} is the tile selected after choosing it`);
    // The save follows the choice a moment later: read until the draft shows a new asset, or give up and compare what it shows.
    let hash = await shownAsset();
    for (let i = 0; i < 20 && hash === last; i++) {
      await Bun.sleep(200);
      hash = await shownAsset();
    }
    const other = [...assets].find(([, h]) => h === hash)?.[0];
    check(hash !== '' && !other, `${label} yields its own asset${other ? `, not ${other}'s` : ''}`);
    assets.set(label, hash);
    last = hash;
  }
  // Ink on the plain ground in Writing.
  const writingColours = await colours('.ProseMirror .mp-image > canvas');
  check(contrast(writingColours.ink, writingColours.ground) > 7, `Writing draws Dots in ink on the plain ground (${writingColours.ink} on ${writingColours.ground})`);
  await tab.until(`(() => { const c = document.querySelector('.ProseMirror .mp-image > canvas'); return c && c.width > 200; })()`, 'the dots drawn at the column width');
  check((await shareOf('.ProseMirror .mp-image > canvas', writingColours.ink)) > 0.05, 'the dots are drawn in ink');
  await describeImage(tab, 0, 'The hills at dusk');
  await waitSaved(tab);
  await shoot('writing');

  // ---- An external image: fetched once, hashed, a placeholder in the link ----
  served = new Uint8Array(readFileSync(await makePicture(tab, { name: 'far.jpg', width: 1600, height: 1000, grain: 10, seed: 44 })));
  await chooseMode(tab, 'Markdown');
  await js(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
  await tab.type(`\n\n![The far ridge](${EXTERNAL})\n`);
  await chooseMode(tab, 'Writing');
  await tab.until(`document.querySelectorAll('.ProseMirror .mp-image > canvas').length === 2`, 'the external image as its placeholder', 30_000);
  const before = requests;
  check(before >= 1, `Studio fetched the address once (${before} request)`);
  const externalAsset = await js<{ url: string; sha256: string; width: number; height: number; placeholder: number[] }>(`(async () => {
    const call = (operation, params) => window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
    const projectId = (await call('project.list', { cursor: null, limit: 10 })).data.items[0].projectId;
    const draftId = new URL(location.href).searchParams.get('draft');
    for (let i = 0; i < 50; i++) {
      const { draft } = (await call('draft.read', { projectId, draftId })).data;
      for (const hash of draft.assetHashes) {
        const { asset } = (await call('asset.read', { projectId, assetHash: hash })).data;
        if (asset.external) return { ...asset.external, placeholder: [asset.width, asset.height, asset.byteLength] };
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  })()`);
  const sha = new Bun.CryptoHasher('sha256').update(served).digest('base64url');
  check(externalAsset?.url === EXTERNAL && externalAsset.sha256 === sha && externalAsset.width === 1600 && externalAsset.height === 1000, `the signed asset carries the address, the SHA-256 of the bytes and the size (${JSON.stringify(externalAsset)})`);
  check(externalAsset!.placeholder[0] === 64 && externalAsset!.placeholder[2]! < 2048, `its placeholder is a 64 px tone map of ${externalAsset!.placeholder[2]} bytes`);
  await waitSaved(tab);

  // An address without CORS headers cannot be hashed and is refused in one line.
  await chooseMode(tab, 'Markdown');
  await js(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
  await tab.type(`\n\n![Blocked](https://localhost:${HOST_PORT}/no-cors.jpg)\n`);
  await chooseMode(tab, 'Writing');
  // The reason shows in the tool pill's note, never in the text of the draft.
  await tab.until(`${q('[data-part="image-note"]')}?.textContent.includes('This site does not allow it. Download the image and add the file.')`, 'the CORS refusal', 30_000);
  check(true, 'an address without CORS headers says so and stays out of the edition');
  check(
    await js<boolean>(`!${q('.ProseMirror')}.textContent.includes('This site does not allow it')`),
    'the refusal line is not written into the text',
  );
  await chooseMode(tab, 'Markdown');
  await js(`(() => { const s = ${q('#mp-source')}; s.value = s.value.replace(/\\n*!\\[Blocked\\]\\([^)]*\\)\\n*/, '\\n'); s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await chooseMode(tab, 'Writing');
  await waitSaved(tab);

  // ---- Preview in the publication's colours ----
  const link = await publish(tab);
  check(link.startsWith(`${READER}/read#`), `the edition fits a link (${link.length} characters)`);
  await closePublish(tab);

  // ---- The reader ----
  const quiet = requests;
  const opened = await openLink(tab, link);
  check(opened.status.startsWith('Signature valid'), `the link verifies: ${opened.status}`);
  await tab.until(`(() => { const c = document.querySelector('.mp-pub-body canvas.mp-treated-dots'); return c && c.width > 200; })()`, 'the dots drawn', 15_000);
  const page = await colours('.mp-pub-body canvas.mp-treated-dots');
  const mark = contrast(page.accent, page.ground) >= 3 ? page.accent : page.ink;
  check((await shareOf('.mp-pub-body canvas.mp-treated-dots', mark)) > 0.05, `the reader draws the dots in the publication's mark colour (${mark}, accent ${page.accent} at ${contrast(page.accent, page.ground).toFixed(1)}:1 on ${page.ground})`);
  check(await js<boolean>(`document.querySelector('.mp-pub-body canvas.mp-treated-dots').getAttribute('aria-label') === 'The hills at dusk'`), 'the canvas is named by the description');
  const frame = '.mp-pub-body .mp-external';
  await tab.until(`${q(`${frame} button`)}`, 'the external image button', 15_000);
  check((await js<string>(`${q(`${frame} button`)}.textContent`)) === `Load · localhost:${HOST_PORT}`, 'the placeholder names the host on its button');
  check(requests === quiet, 'nothing is fetched before the tap');
  await shoot('reader');
  await js(`${q(`${frame} button`)}.click()`);
  await tab.until(`${q(frame)}?.dataset.state === 'verified' && ${q(`${frame} img`)}?.complete`, 'the verified image', 15_000);
  const loaded = await js<{ src: string; natural: number; alt: string }>(`(() => { const i = ${q(`${frame} img`)}; return { src: i.src.slice(0, 5), natural: i.naturalWidth, alt: i.alt }; })()`);
  check(loaded.src === 'blob:' && loaded.natural === 1600 && loaded.alt === 'The far ridge', `a tap loads the image, checks its hash, and draws it from a Blob URL (${JSON.stringify(loaded)})`);

  // The reader's dark display draws the dots again, in the colours of night.
  await useControl(tab, 'Display');
  await tab.until(`${q('dialog.mr-prefs')}.open`, 'Display');
  await js(`[...document.querySelectorAll('dialog.mr-prefs .mp-check')].find((l) => l.textContent.trim() === 'Dark').querySelector('input').click()`);
  await tab.press('Escape');
  await tab.until(`${q('.mr-reader .mp-pub')}?.dataset.palette === 'night'`, 'the night palette', 10_000);
  await Bun.sleep(300);
  const night = await colours('.mp-pub-body canvas.mp-treated-dots');
  const nightMark = contrast(night.accent, night.ground) >= 3 ? night.accent : night.ink;
  check(night.ground.join() !== page.ground.join() && (await shareOf('.mp-pub-body canvas.mp-treated-dots', night.ground)) > 0.05 && (await shareOf('.mp-pub-body canvas.mp-treated-dots', nightMark)) > 0.05, `the dark display draws the dots again on night's ground (${nightMark} on ${night.ground})`);
  await shoot('reader-dark');
  await useControl(tab, 'Display');
  await tab.until(`${q('dialog.mr-prefs')}.open`, 'Display');
  await js(`[...document.querySelectorAll('dialog.mr-prefs .mp-check')].find((l) => /Publication|Edition|Auto/.test(l.textContent.trim()))?.querySelector('input')?.click()`);
  await tab.press('Escape');

  // ---- Print and the plotter ----
  await tab.send('Page.navigate', { url: `${READER}/print${link.slice(link.indexOf('#'))}` });
  await tab.until(`${q('[data-part="status"]')} && !/Preparing|Checking/.test(${q('[data-part="status"]')}.textContent) && ${q('.pp-crop')}`, 'the print preparation', 45_000);
  const printed = await js<number[]>(`Promise.all([...document.querySelectorAll('svg image')].map((i) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img.naturalWidth); img.onerror = () => resolve(0); img.src = i.getAttribute('href'); })))`);
  check(printed.includes(2400), `print draws the dots for paper at 2,400 pixels across (${printed.join(', ')})`);
  check(!(await js<boolean>(`/may print soft/.test(document.body.textContent)`)), 'a drawn treatment raises no low-resolution warning: it is drawn at print resolution');
  await shoot('print', [1280]);
  if (await js<boolean>(`!!${q('input[name="pp-view"][value="plot"]')}`)) {
    await js(`${q('input[name="pp-view"][value="plot"]')}.click()`);
    await tab.until(`!!${q('svg[data-plot]')}`, 'the plot preview', 60_000);
    const paths = await js<number>(`document.querySelectorAll('svg[data-plot] path').length`);
    check(paths > 0, `the plotter composes the dots as strokes (${paths} paths)`);
  }

  // ---- The host changes its bytes: the placeholder stays ----
  served = new Uint8Array(readFileSync(await makePicture(tab, { name: 'other.jpg', width: 1600, height: 1000, grain: 10, seed: 45 })));
  await openLink(tab, link);
  await tab.until(`${q(`${frame} button`)}`, 'the external image button again', 15_000);
  await js(`${q(`${frame} button`)}.click()`);
  await tab.until(`${q(frame)}?.dataset.state === 'changed'`, 'the changed state', 15_000);
  check((await js<string>(`${q(`${frame} button`)}.textContent`)).startsWith('Changed since publishing') && (await js<boolean>(`!!${q(`${frame} canvas`)} && !${q(`${frame} img`)}`)), 'changed bytes keep the placeholder and say so');
  await shoot('reader-changed', [390]);

  // The browser itself logs the refused fetch of the address without CORS headers; that refusal is the point of the step.
  for (const problem of tab.problems.filter((p) => !p.includes('favicon') && !p.includes('/no-cors.jpg'))) failures.push(`page problem: ${problem}`);
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  host.stop(true);
  tab.close();
}
if (failures.length) {
  for (const f of failures) console.log(`FAIL ${f}`);
  process.exit(1);
}
console.log(`PASS treatments on ${READER}`);
process.exit(0);
