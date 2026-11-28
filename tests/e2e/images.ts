// Images as a writer adds them in Studio, in headless Chromium against a built Worker, through the
// screen only: the pill's image button (the file chooser answered over CDP), a drop on the page and a
// paste. A camera-like JPEG with EXIF "rotate 90°" is optimized on this device and must come out
// upright, without its EXIF. The writer describes it, publishes with a passkey, and the link shows
// it decoded at its own size with its description, before and after a reload; print and the plotter
// compose with it. Then the writer replaces it, adds two more by drop and paste, is refused a
// fourth, is stopped from publishing by a missing description and taken to its field, undoes and
// redoes, switches to Markdown and back, sees the size line agree with the publish card, removes
// two and publishes again. Refusals: an SVG, a HEIC this browser cannot open, and files that are not
// images; nothing is refused for its bytes, pixels or detail (owner, 2026-11-23). /write's first JavaScript stays
// under the release budget and the optimizer's Worker loads only with the first picture. Fails on
// any console error, uncaught exception or CSP violation on either host.
//
// A CDP virtual authenticator stands in for the passkey, and every picture is drawn in a canvas in
// this test: test-only evidence, no real camera file, iPhone or HEIC decoder was used. Chromium's
// virtual large blob holds about 1 KB for every credential together, too little for a publication's
// value with a picture, so the passkeys' values are the SYNTHETIC large blob of large-blob.ts. That
// is synthetic evidence: it shows the code path, and says nothing about a real passkey provider's
// capacity or about Safari.
//
//   BASE_PORT=8807 CDP_PORT_OFFSET=807 CHROME_PATH=... bun tests/e2e/images.ts
//   SCREENSHOTS=dir saves each state at 390 and 1280, light and dark.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { launch } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import {
  chooseImages,
  describeImage,
  dropImages,
  heicBytes,
  imageNote,
  imagesSettled,
  makePicture,
  pasteImage,
  pngHeader,
  replaceImage,
  selectImage,
  writeFile,
  writingImages,
  chooseTreatment,
} from './pictures';
import { openLink } from './reader';
import {
  byText,
  check,
  chooseMode,
  closePublish,
  openStudio,
  pointerClick,
  pressPublish,
  publish,
  q,
  READER,
  STUDIO,
  textOf,
  waitSaved,
  withPasskey,
  writeDraft,
} from './studio';

const SHOTS = process.env['SCREENSHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';

const tab = await launch(9381);
await syntheticLargeBlob(tab);
const js = <T>(expression: string) => tab.evaluate<T>(expression);

async function shoot(name: string) {
  if (!SHOTS) return;
  for (const [width, dark] of [[390, false], [1280, false], [390, true], [1280, true]] as const) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await Bun.sleep(300);
    await tab.screenshot(join(SHOTS, `${name}-${width}${dark ? '-dark' : ''}.png`));
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
}

/** The scripts this page has loaded so far. */
const scripts = () => js<string[]>(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\\.m?js(\\?|$)/.test(n))`);
const draftId = () => js<string>(`new URL(location.href).searchParams.get('draft')`);
const imageCount = () => js<number>(`document.querySelectorAll('.ProseMirror .mp-image > img, .ProseMirror .mp-image > canvas').length`);
const cornerNote = () => textOf(tab, '[data-part="corner-note"]');

/** Picks Undo or Redo from the pill's More menu. */
async function more(label: 'Undo' | 'Redo') {
  await pointerClick(tab, q('.mp-pill [aria-label="More"]'));
  await tab.until(`${q('#mp-more-menu')}?.matches(':popover-open')`, 'the More menu');
  await pointerClick(tab, `[...document.querySelectorAll('#mp-more-menu [role="menuitem"]')].find((item) => item.firstChild && item.textContent.startsWith(${JSON.stringify(label)}))`);
}

/** Adds `path` with the pill's button and returns the line the screen shows for a refusal. */
async function refusalFor(path: string): Promise<string> {
  const before = await imageCount();
  await js(`document.querySelector('[data-part="image-note"]')?.setAttribute('data-seen', '')`);
  await chooseImages(tab, [path]);
  await tab.until(`${q('[data-part="image-note"]:not([data-seen])')}`, `a refusal for ${path.split('/').pop()}`, 30_000);
  const note = await imageNote(tab);
  check((await imageCount()) === before && !(await js<boolean>(`!!document.querySelector('.mp-image-pending')`)), `nothing was added for ${path.split('/').pop()}, and nothing is left pending`);
  return note;
}

/** What the publication's page shows for its images, once each has decoded. */
async function pageImages(count: number, when: string) {
  await tab.until(`(() => { const all = [...document.querySelectorAll('.mp-pub-body img')]; return all.length === ${count} && all.every((i) => i.complete && i.naturalWidth > 0); })()`, `${count} images to decode (${when})`, 15_000);
  return js<Array<{ src: string; alt: string; width: string | null; height: string | null; natural: number[]; box: number[] }>>(`[...document.querySelectorAll('.mp-pub-body img')].map((i) => {
    const r = i.getBoundingClientRect();
    return { src: i.src.slice(0, 5), alt: i.alt, width: i.getAttribute('width'), height: i.getAttribute('height'), natural: [i.naturalWidth, i.naturalHeight], box: [Math.round(r.width), Math.round(r.height)] };
  })`);
}

const failures: string[] = [];
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await withPasskey(tab);
  await openStudio(tab, '/write', { publication: 'Hill walks' });
  await writeDraft(tab, { title: 'Hills', body: 'We walked up before the sun went down.' });
  const draft = await draftId();

  // ---- /write's first JavaScript, before any picture ----
  await tab.send('Page.reload');
  await tab.until(`${q('.ProseMirror')}`, 'the writing page after a reload', 15_000);
  await Bun.sleep(1000);
  const first = await scripts();
  let pageBytes = 0;
  let workerBytes = 0;
  for (const url of first) {
    const host = new URL(url).host;
    const gz = gzipSync(new Uint8Array(await (await fetch(url.replace(host, `localhost:${new URL(url).port}`), { headers: { host } })).arrayBuffer())).length;
    if (/worker/i.test(url)) workerBytes += gz;
    else pageBytes += gz;
  }
  // Amended 2026-11-23 (factory/amendments.md): 375 KiB replaces 350 KiB, releaseBudgets.studioJsGzipBytes in spec/policy.json.
  const budget = 384_000;
  check(pageBytes <= budget, `/write's page JavaScript is ${pageBytes} bytes gzipped, within the ${budget}-byte budget (its Workers add ${workerBytes} more)`);
  check(!first.some((url) => /images-worker/.test(url)), 'the image optimizer is not loaded before the first picture');
  check(await js<boolean>(`!!document.querySelector('.mp-pill [data-part="image-tool"]') && ![...document.querySelectorAll('#mp-more-menu [role="menuitem"]')].some((i) => i.textContent.trim() === 'Image')`), 'the image tool is in the pill, not in More');

  // ---- Add a camera photo with the pill's button ----
  const photo = await makePicture(tab, { name: 'camera.jpg', width: 4000, height: 3000, upright: true, grain: 18 });
  await js(`(() => { window.__pending = false; new MutationObserver(() => { if (document.querySelector('.mp-image-pending')) window.__pending = true; }).observe(document.body, { subtree: true, childList: true }); })()`);
  const started = Date.now();
  await chooseImages(tab, [photo]);
  await imagesSettled(tab, 1);
  const addMs = Date.now() - started;
  check(await js<boolean>('window.__pending'), 'while the picture is made smaller, a box shows where it will sit');
  check(await js<boolean>(`(() => { const s = getSelection(); const p = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('p'); return !!p && !p.querySelector('.mp-image') && p.previousElementSibling?.querySelector('.mp-image') !== null; })()`), 'the caret is after the image');
  // This journey follows the Photo treatment; tests/e2e/treatments.ts follows the others.
  await chooseTreatment(tab, 0, 'Photo');
  check((await scripts()).some((url) => /images-worker/.test(url)), 'the optimizer loaded with the first picture');
  const [added] = await writingImages(tab);
  check(!!added && added.src.startsWith('blob:') && added.height > added.width, `EXIF orientation 6 is applied: the 4000 × 3000 photo shows upright at the column's width (${Math.round(added!.width)} × ${Math.round(added!.height)}), in ${addMs} ms`);
  check(await js<boolean>(`(() => { const i = document.querySelector('.ProseMirror .mp-image img'); return +i.getAttribute('width') > 0 && +i.getAttribute('height') > 0; })()`), "the image's height is reserved by its width and height");
  await waitSaved(tab);
  await shoot('added');
  await selectImage(tab, 0);
  const selected = await js<{ outline: string; border: string; background: string; tools: string[] }>(`(() => {
    const f = document.querySelector('.ProseMirror .mp-image'); const c = getComputedStyle(f); const i = getComputedStyle(f.querySelector('img'));
    return { outline: c.outlineStyle + '/' + i.outlineStyle, border: c.borderStyle + '/' + i.borderStyle, background: c.backgroundColor, tools: [...f.querySelectorAll('.mp-image-tools button')].filter((b) => b.getClientRects().length).map((b) => b.textContent) };
  })()`);
  check(selected.outline === 'none/none' && selected.border === 'none/none' && /rgba\(0, 0, 0, 0\)|transparent/.test(selected.background), `a selected image has no outline, border or box (${JSON.stringify(selected)})`);
  check(selected.tools.join(',') === 'Replace,Remove', `a selected image offers Replace and Remove, nothing else: ${selected.tools.join(', ')}`);
  await shoot('selected');
  // The stored bytes, read back over the bridge as an agent would: the camera's EXIF is gone.
  const stored = await js<{ exif: boolean; type: string }>(`(async () => {
    const call = (operation, params) => window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
    const projectId = (await call('project.list', { cursor: null, limit: 10 })).data.items[0].projectId;
    const { draft } = (await call('draft.read', { projectId, draftId: ${JSON.stringify(draft)} })).data;
    const { asset } = (await call('asset.read', { projectId, assetHash: draft.assetHashes[0] })).data;
    const text = atob(asset.data.replace(/-/g, '+').replace(/_/g, '/'));
    return { exif: text.includes('Exif'), type: asset.mediaType };
  })()`);
  check(!stored.exif, `no EXIF survives in the published bytes (the stored ${stored.type})`);
  // ---- The same engine as an agent calls it, over the bridge ----
  const api = await js<Record<string, any>>(`(async () => {
    const b64u = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); };
    const call = (operation, params) => window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
    const optimize = (bytes, declaredMediaType, targetBytes = 12000) => call('asset.optimize', { bytes: b64u(bytes), declaredMediaType, targetBytes, preferredMediaType: 'image/webp' });
    const bytesOf = async (canvas, type, quality) => new Uint8Array(await (await canvas.convertToBlob({ type, quality })).arrayBuffer());
    let seed = 3; const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    const flat = (w, h) => { const c = new OffscreenCanvas(w, h); const x = c.getContext('2d'); x.fillStyle = '#7a9'; x.fillRect(0, 0, w, h); x.fillStyle = '#123'; x.fillRect(0, 0, w / 3, h / 4); return c; };
    const noise = new OffscreenCanvas(1600, 1600); { const x = noise.getContext('2d'); const p = x.createImageData(1600, 1600); for (let i = 0; i < p.data.length; i++) p.data[i] = (i & 3) === 3 ? 255 : random() * 256; x.putImageData(p, 0, 0); }
    const png = await bytesOf(flat(64, 48), 'image/png');
    const actl = Uint8Array.of(0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0);
    const apng = new Uint8Array([...png.subarray(0, 33), ...actl, ...png.subarray(33)]);
    const webp = await bytesOf(flat(64, 48), 'image/webp', 0.8);
    const vp8x = new Uint8Array(18); vp8x.set([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x02, 0, 0, 0, 63, 0, 0, 47, 0, 0]);
    const body = new Uint8Array([...new TextEncoder().encode('WEBP'), ...vp8x, ...webp.subarray(12)]);
    const animated = new Uint8Array(8 + body.length); animated.set(new TextEncoder().encode('RIFF')); new DataView(animated.buffer).setUint32(4, body.length, true); animated.set(body, 8);
    const huge = Uint8Array.from(atob(${JSON.stringify(Buffer.from(pngHeader(10_000, 5_001)).toString('base64'))}), (c) => c.charCodeAt(0));
    const photo = await bytesOf(flat(1600, 1200), 'image/jpeg', 0.92);
    const pick = (r) => (r.ok ? { ok: true, bytes: r.data.asset.byteLength, edge: Math.max(r.data.asset.width, r.data.asset.height) } : { code: r.error.code, problem: r.error.diagnosticCode });
    const projectId = (await call('project.list', { cursor: null, limit: 10 })).data.items[0].projectId;
    const { draft } = (await call('draft.read', { projectId, draftId: ${JSON.stringify(draft)} })).data;
    const read1 = await call('asset.read', { projectId, assetHash: draft.assetHashes[0] });
    const read2 = await call('asset.read', { projectId, assetHash: draft.assetHashes[0] });
    return {
      photo: pick(await optimize(photo, 'image/jpeg')),
      detail: pick(await optimize(await bytesOf(noise, 'image/png'), 'image/png', 4096)),
      pixels: pick(await optimize(huge, 'image/png')),
      apng: pick(await optimize(apng, 'image/png')),
      webp: pick(await optimize(animated, 'image/webp')),
      same: read1.ok && read2.ok && read1.data.asset.data === read2.data.asset.data,
    };
  })()`);
  check(api.photo.ok && api.photo.bytes <= 12000 && api.photo.edge <= 1024, `asset.optimize: a 1600 × 1200 photo is resized and re-encoded under the 12,000-byte target (${api.photo.bytes} bytes)`);
  check(api.detail.ok && api.detail.bytes <= 4096, `asset.optimize: a picture of pure noise is made to fit 4 KB, not refused: ${JSON.stringify(api.detail)}`);
  check(api.pixels.problem === 'malformed', `asset.optimize: a 10,000 × 5,001 header with no pixels is damaged, not too large: ${JSON.stringify(api.pixels)}`);
  check(api.apng.problem === 'animated', `asset.optimize: an animated PNG is refused: ${JSON.stringify(api.apng)}`);
  check(api.webp.problem === 'animated', `asset.optimize: an animated WebP is refused: ${JSON.stringify(api.webp)}`);
  check(api.same, 'asset.read gives back the same bytes');

  const ALT = 'Green hills under a low sun';
  await describeImage(tab, 0, ALT);
  await waitSaved(tab);
  check((await writingImages(tab))[0]?.alt === ALT, 'the description is typed under the image, on the page');

  // ---- Publish, then read ----
  await pressPublish(tab);
  check(await js<boolean>(`(() => { const i = document.querySelector('${PUBLISH} .mp-pub img'); return !!i && i.src.startsWith('blob:'); })()`), 'the publish card draws the image through the reader renderer');
  const link = await publish(tab);
  check(link.startsWith(`${READER}/read#`), 'one photo still fits a link');
  check(await js<boolean>(`!!document.querySelector('${PUBLISH} .mp-pub img[src^="blob:"]')`), 'the published card draws the image');
  await closePublish(tab);
  const opened = await openLink(tab, link);
  check(opened.status.startsWith('Signature valid'), `the link verifies: ${opened.status}`);
  const [shown] = await pageImages(1, 'first open');
  check(shown!.src === 'blob:' && shown!.alt === ALT, 'the page draws the verified image from a Blob URL with its alt text, the description');
  check(shown!.natural[1]! > shown!.natural[0]! && Math.max(...shown!.natural) <= 1024 && shown!.width === String(shown!.natural[0]) && shown!.height === String(shown!.natural[1]), `upright, at most 1,024 pixels, with width and height set (${shown!.natural.join(' × ')})`);
  check(Math.abs(shown!.box[0]! / shown!.box[1]! - shown!.natural[0]! / shown!.natural[1]!) < 0.02, `drawn at its own aspect ratio (${shown!.box.join(' × ')})`);
  const corners = await js<{ topRight: number[]; topLeft: number[] }>(`(() => {
    const i = document.querySelector('.mp-pub-body img'); const c = new OffscreenCanvas(i.naturalWidth, i.naturalHeight); const x = c.getContext('2d'); x.drawImage(i, 0, 0);
    return { topRight: [...x.getImageData(i.naturalWidth - 6, 6, 1, 1).data], topLeft: [...x.getImageData(6, 6, 1, 1).data] };
  })()`);
  check(corners.topRight[0]! < 60 && corners.topLeft.slice(0, 3).reduce((a, b) => a + b) > 150, `turned clockwise, not mirrored: the dark top-left marker is now top-right (${corners.topRight.slice(0, 3).join(', ')})`);
  await shoot('publication-page');
  await tab.send('Page.reload');
  await tab.until(`${q('.mr-reader')}?.dataset.readerState === 'verified'`, 'the reader after reload', 15_000).catch(() => {});
  await pageImages(1, 'after a reload');
  check(true, 'the image is still there after a reload');

  // ---- Print and the plotter compose with the image ----
  await tab.send('Page.navigate', { url: `${READER}/print${link.slice(link.indexOf('#'))}` });
  await tab.until(`${q('[data-part="status"]')} && !/Preparing|Checking/.test(${q('[data-part="status"]')}.textContent) && ${q('.pp-crop')}`, 'the print preparation with its image', 45_000);
  check(/ppi/.test(await js<string>(`${q('.pp-crop')}.textContent`)), 'print lists the image with its resolution');
  check(await js<boolean>(`!!document.querySelector('.mp-print-sheet image, .mp-print-sheet img, svg image')`), 'the print sheet draws the image');
  if (await js<boolean>(`!!${q('input[name="pp-view"][value="plot"]')}`)) {
    await js(`${q('input[name="pp-view"][value="plot"]')}.click()`);
    await tab.until(`!!${q('svg[data-plot]')}`, 'the plot preview', 30_000);
    check((await js<number>(`document.querySelectorAll('svg[data-plot] path').length`)) > 0, 'the plotter composes the edition with its image');
  }

  // ---- Back to the draft: replace, then add by drop and by paste ----
  await openStudio(tab, `/write?draft=${draft}`);
  await imagesSettled(tab, 1);
  const before = (await writingImages(tab))[0]!;
  const wide = await makePicture(tab, { name: 'wide.jpg', width: 1800, height: 900, seed: 3 });
  await replaceImage(tab, 0, wide);
  await tab.until(`(() => { const i = document.querySelector('.ProseMirror .mp-image > img, .ProseMirror .mp-image > canvas'); return i && i.getBoundingClientRect().width > i.getBoundingClientRect().height * 1.5; })()`, 'the replaced image', 30_000);
  await chooseTreatment(tab, 0, 'Photo');
  check((await writingImages(tab))[0]!.alt === ALT && (await writingImages(tab))[0]!.src !== before.src, 'Replace shows the new picture and keeps its description');
  const tall = await makePicture(tab, { name: 'tall.png', width: 600, height: 900, type: 'image/png', seed: 5, grain: 0 });
  await dropImages(tab, [tall]);
  await imagesSettled(tab, 2);
  await chooseTreatment(tab, 1, 'Photo');
  const leaf = await makePicture(tab, { name: 'leaf.webp', width: 1200, height: 800, type: 'image/webp', seed: 9 });
  await pasteImage(tab, leaf, 'image/webp');
  await imagesSettled(tab, 3);
  await chooseTreatment(tab, 2, 'Photo');
  check((await imageCount()) === 3, 'a drop and a paste each add an image');
  await waitSaved(tab);
  await shoot('three');

  // ---- A fourth image, and pictures that cannot be added ----
  const fourth = await makePicture(tab, { name: 'fourth.jpg', width: 800, height: 600, seed: 11 });
  const tooMany = await refusalFor(fourth);
  check(tooMany === 'An issue holds 3 images. Remove one first.', `a fourth image is refused in one line: ${tooMany}`);
  await shoot('fourth');
  await tab.until(`!${q('[data-part="image-note"]')}`, 'the line to clear by itself', 10_000);
  // The rest are checked with two images, so the count is not what refuses them.
  await selectImage(tab, 2);
  await pointerClick(tab, `document.querySelectorAll('.ProseMirror .mp-image')[2].querySelectorAll('.mp-image-tools button')[1]`);
  await imagesSettled(tab, 2);
  const refusals = {
    svg: await refusalFor(writeFile('drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')),
    heic: await refusalFor(writeFile('photo.heic', heicBytes())),
    bytes: await refusalFor(writeFile('huge.jpg', new Uint8Array(21 * 1024 * 1024).fill(0xff))),
    pixels: await refusalFor(writeFile('huge.png', pngHeader(10_000, 5_001))),
  };
  const expected = {
    svg: 'SVG cannot be added. Use JPEG, PNG or WebP.',
    heic: 'This browser cannot open HEIC. Choose a JPEG.',
    bytes: 'This file cannot be added. Use JPEG, PNG or WebP.',
    pixels: 'This image is damaged. Choose another.',
  };
  // The numbers behind a refusal go to the console, not the screen.
  for (const [kind, line] of Object.entries(expected)) check(refusals[kind as keyof typeof refusals] === line, `${kind}: "${refusals[kind as keyof typeof refusals]}"`);
  // Several chosen at once, as from a phone's photo library: the first fits, the second is one too many.
  await js(`document.querySelector('[data-part="image-note"]')?.setAttribute('data-seen', '')`);
  await chooseImages(tab, [await makePicture(tab, { name: 'one.jpg', width: 900, height: 600, seed: 31 }), await makePicture(tab, { name: 'two.jpg', width: 900, height: 600, seed: 32 })]);
  await tab.until(`${q('[data-part="image-note"]:not([data-seen])')}`, 'the refusal of the second', 30_000);
  await imagesSettled(tab, 3);
  check((await imageNote(tab)) === 'An issue holds 3 images. Remove one first.', 'choosing two at once adds the first and refuses the second');
  await more('Undo');
  await imagesSettled(tab, 2);
  await more('Undo');
  await imagesSettled(tab, 3);
  check(true, 'Undo takes the added image away, and again brings the removed image back');

  // ---- A missing description blocks publishing and leads to its field ----
  const undescribed = (await writingImages(tab)).flatMap((image, index) => (image.described ? [] : [index]));
  check(undescribed.length === 2, `two images have no description yet (${undescribed.join(', ')})`);
  await describeImage(tab, undescribed[0]!, 'A tall hill');
  await waitSaved(tab);
  const last = undescribed[1]!;
  await pressPublish(tab);
  await tab.until(`${q(`${PUBLISH} [data-part="blockers"]`)}`, 'the blocker', 15_000);
  check((await textOf(tab, `${PUBLISH} [data-part="blockers"]`)).startsWith('Describe each image.'), 'publishing is blocked by the missing description');
  await shoot('blocked');
  await pointerClick(tab, byText(PUBLISH, 'Go to the image'));
  await tab.until(`document.activeElement?.classList.contains('mp-image-alt')`, 'the caret in the description', 10_000);
  check(await js<boolean>(`document.activeElement === document.querySelectorAll('.ProseMirror .mp-image-alt')[${last}]`), "the link puts the caret in that image's description field");
  await tab.type('A leaf');
  await tab.press('Enter');
  await waitSaved(tab);
  await more('Undo');
  await tab.until(`document.querySelectorAll('.ProseMirror .mp-image-alt')[${last}]?.value === ''`, 'the description undone');
  await more('Redo');
  await tab.until(`document.querySelectorAll('.ProseMirror .mp-image-alt')[${last}]?.value === 'A leaf'`, 'the description redone');
  check(true, 'Undo and Redo take the description back and forth');

  // ---- Markdown and back ----
  await chooseMode(tab, 'Markdown');
  const source = await js<string>(`${q('#mp-source')}.value`);
  check((source.match(/!\[[^\]]+\]\(asset:/g) ?? []).length === 3, 'Markdown shows the three images with their descriptions');
  await chooseMode(tab, 'Writing');
  await imagesSettled(tab, 3);
  check((await writingImages(tab)).every((image) => image.described), 'back in Writing, the three images are there, described');

  // ---- Size: the writing page and the publish card agree ----
  await waitSaved(tab);
  await Bun.sleep(1500);
  const writingSays = await cornerNote();
  await pressPublish(tab);
  const card = await textOf(tab, PUBLISH);
  const asFile = 'Too long for a link. Publishes as a file.';
  check(writingSays.includes(asFile) === card.includes(asFile), `the writing page ("${writingSays}") and the publish card agree on link or file`);
  if (writingSays.includes(asFile)) check(!(await js<boolean>(`!!${byText(PUBLISH, 'Copy link')}`)), 'an edition too large for a link publishes as a file');
  await shoot('three-publish');
  await pointerClick(tab, byText(PUBLISH, 'Cancel'));
  await tab.until(`!${q(PUBLISH)}.open`, 'the publish dialog to close');

  // ---- Remove two and publish again: all but the replaced one ----
  for (const left of [2, 1]) {
    const index = (await writingImages(tab)).findIndex((image) => image.alt !== ALT);
    await selectImage(tab, index);
    await pointerClick(tab, `document.querySelectorAll('.ProseMirror .mp-image')[${index}].querySelectorAll('.mp-image-tools button')[1]`);
    await imagesSettled(tab, left);
  }
  await waitSaved(tab);
  await Bun.sleep(1500);
  check(!(await cornerNote()).includes(asFile), 'with one image the edition fits a link again');
  const second = await publish(tab);
  await closePublish(tab);
  const reopened = await openLink(tab, second);
  check(reopened.status.startsWith('Signature valid'), 'the next edition verifies');
  const [kept] = await pageImages(1, 'the next edition');
  check(kept!.alt === ALT && kept!.natural[0]! > kept!.natural[1]!, 'the next edition shows the one replaced image, wide, with its description');
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  const problems = tab.problems.filter((p) => !p.includes('favicon'));
  for (const problem of problems) failures.push(`page problem: ${problem}`);
  tab.close();
}
if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log(`PASS images journey on ${STUDIO}`);
process.exit(0);
