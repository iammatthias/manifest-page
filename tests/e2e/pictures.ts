// Pictures for the image journeys, made in the page and written to disk, and the three ways a writer
// adds one in Studio: the pill's image button (the file chooser, answered over CDP), a drop on the
// page, and a paste. Nothing is downloaded: every picture is drawn in a canvas here.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Tab } from './cdp';
import { pointerClick, q } from './studio';

const DIR = mkdtempSync(join(tmpdir(), 'manifest-pictures-'));

export type PictureSpec = {
  name: string;
  width: number;
  height: number;
  type?: 'image/jpeg' | 'image/png' | 'image/webp';
  quality?: number;
  /** Detail: the size of the grain added to every pixel (0 to 255). */
  grain?: number;
  /** A seed, so two pictures of the same size differ. */
  seed?: number;
  /** JPEG only: add EXIF Orientation 6 ("turn 90° clockwise to view"), as a phone held upright writes. */
  upright?: boolean;
};

/** Draws a landscape "photo" (sky, hills, a sun, grain) in the page and saves it; returns its path. */
export async function makePicture(tab: Tab, spec: PictureSpec): Promise<string> {
  const { width, height, type = 'image/jpeg', quality = 0.9, grain = 14, seed = 7, upright = false } = spec;
  const base64 = await tab.evaluate<string>(`(async () => {
    let seed = ${seed};
    const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    const canvas = new OffscreenCanvas(${width}, ${height});
    const x = canvas.getContext('2d');
    const sky = x.createLinearGradient(0, 0, 0, ${height});
    sky.addColorStop(0, 'hsl(' + Math.round(random() * 360) + ' 50% 75%)'); sky.addColorStop(0.6, '#f2d7a6'); sky.addColorStop(1, '#5b7f4f');
    x.fillStyle = sky; x.fillRect(0, 0, ${width}, ${height});
    x.fillStyle = '#f6c453'; x.beginPath(); x.arc(${width} * (0.3 + random() * 0.4), ${height} * 0.3, ${height} * 0.08, 0, 7); x.fill();
    for (const [color, base] of [['#6d8f5a', 0.62], ['#3f6b45', 0.75]]) {
      x.fillStyle = color; x.beginPath(); x.moveTo(0, ${height});
      for (let i = 0; i <= ${width}; i += Math.max(10, ${width} / 200)) x.lineTo(i, ${height} * base + Math.sin(i / (${width} / 11) + base * 9 + seed % 7) * ${height} * 0.05);
      x.lineTo(${width}, ${height}); x.fill();
    }
    if (${grain} > 0) {
      // Grain in bands, so a very large picture never needs one huge pixel buffer.
      const band = Math.max(1, Math.floor(4_000_000 / ${width}));
      for (let top = 0; top < ${height}; top += band) {
        const rows = Math.min(band, ${height} - top);
        const pixels = x.getImageData(0, top, ${width}, rows);
        for (let i = 0; i < pixels.data.length; i += 4) { const n = (random() - 0.5) * ${grain}; pixels.data[i] += n; pixels.data[i + 1] += n; pixels.data[i + 2] += n; }
        x.putImageData(pixels, 0, top);
      }
    }
    // A dark marker in the top-left corner, to see the orientation after turning.
    x.fillStyle = '#111'; x.fillRect(0, 0, ${width} * 0.2, ${height} * 0.1);
    const blob = await canvas.convertToBlob({ type: ${JSON.stringify(type)}, quality: ${quality} });
    let bytes = new Uint8Array(await blob.arrayBuffer());
    if (${upright}) {
      const exif = Uint8Array.of(0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0);
      const out = new Uint8Array(bytes.length + exif.length);
      out.set(bytes.subarray(0, 2)); out.set(exif, 2); out.set(bytes.subarray(2), 2 + exif.length);
      bytes = out;
    }
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  })()`);
  const path = join(DIR, spec.name);
  writeFileSync(path, Buffer.from(base64, 'base64'));
  return path;
}

/** Writes raw bytes as a file to add (an SVG, a HEIC header, a text file). */
export function writeFile(name: string, bytes: Uint8Array | string): string {
  const path = join(DIR, name);
  writeFileSync(path, bytes);
  return path;
}

/** The first bytes of a PNG claiming `width` × `height`: enough for the size check, which reads only the header. */
export function pngHeader(width: number, height: number): Uint8Array {
  const out = new Uint8Array(8 + 25 + 12);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(out.buffer);
  view.setUint32(8, 13);
  out.set(new TextEncoder().encode('IHDR'), 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out.set([8, 6, 0, 0, 0], 24);
  view.setUint32(33, 0);
  out.set(new TextEncoder().encode('IEND'), 37);
  return out;
}

/** A minimal HEIF file: an `ftyp` box naming the heic brand. Enough to be read as HEIC; no browser here decodes it. */
export const heicBytes = () => {
  const ftyp = Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypheic'), 0, 0, 0, 0, ...Buffer.from('mif1heic')]);
  return Buffer.concat([ftyp, Buffer.alloc(64)]);
};

const FILE_INPUT = 'input[type="file"][data-part="image-file"]';

/** Sets the files of the page's image file input, as the system's chooser would. */
async function setChooserFiles(tab: Tab, paths: string[]) {
  const { root } = await tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: FILE_INPUT });
  if (!nodeId) throw new Error('FAIL no image file input on the page');
  await tab.send('DOM.setFileInputFiles', { nodeId, files: paths });
}

/** Presses the pill's image button and answers the file chooser with `paths`. */
export async function chooseImages(tab: Tab, paths: string[]) {
  await tab.send('Page.setInterceptFileChooserDialog', { enabled: true });
  await pointerClick(tab, q('.mp-pill [data-part="image-tool"]'));
  await setChooserFiles(tab, paths);
}

/** Presses Replace on the image `index` (selecting it first) and answers the chooser with `path`. */
export async function replaceImage(tab: Tab, index: number, path: string) {
  await selectImage(tab, index);
  await tab.send('Page.setInterceptFileChooserDialog', { enabled: true });
  await pointerClick(tab, `document.querySelectorAll('.ProseMirror .mp-image')[${index}].querySelector('.mp-image-tools button')`);
  await setChooserFiles(tab, [path]);
}

/** Clicks the image `index` in Writing, which selects it. */
export async function selectImage(tab: Tab, index: number) {
  await pointerClick(tab, `document.querySelectorAll('.ProseMirror .mp-image')[${index}].querySelector(':scope > img, :scope > canvas')`);
  await tab.until(`document.querySelectorAll('.ProseMirror .mp-image')[${index}]?.classList.contains('ProseMirror-selectednode')`, 'the image to be selected');
}

/** Drops `paths` on the page at the element `expression` evaluates to (its centre). */
export async function dropImages(tab: Tab, paths: string[], expression = q('.ProseMirror')) {
  const at = await tab.evaluate<{ x: number; y: number }>(
    `(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 40) }; })()`,
  );
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) await tab.send('Input.dispatchDragEvent', { type, x: at.x, y: at.y, data });
}

/** Pastes the picture at `path` into the text, as a clipboard holding only that file. */
export async function pasteImage(tab: Tab, path: string, type = 'image/png') {
  const base64 = Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64');
  await tab.evaluate(`(() => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(base64)}), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'image.png', { type: ${JSON.stringify(type)} }));
    const editor = ${q('.ProseMirror')};
    editor.focus();
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
}

/** The images in Writing, as the writer sees them. */
export const writingImages = (tab: Tab) =>
  tab.evaluate<Array<{ src: string; kind: string; alt: string; width: number; height: number; described: boolean }>>(
    `[...document.querySelectorAll('.ProseMirror .mp-image')].map((f) => { const img = f.querySelector(':scope > img, :scope > canvas'); return { src: img.getAttribute('src') ?? 'canvas', kind: img.localName === 'canvas' ? img.getAttribute('class').replace('mp-treated mp-treated-', '') : 'photo', alt: f.querySelector('.mp-image-alt').value, width: img.getBoundingClientRect().width, height: img.getBoundingClientRect().height, described: !f.classList.contains('mp-image-undescribed') }; })`,
  );

/** Waits until Writing shows `count` images and nothing is still being made. */
export const imagesSettled = (tab: Tab, count: number, timeout = 30_000) =>
  tab.until(`document.querySelectorAll('.ProseMirror .mp-image > img, .ProseMirror .mp-image > canvas').length === ${count} && !document.querySelector('.mp-image-pending, .mp-image-replacing')`, `${count} images in the text`, timeout);

/** The line above the pill, if any. */
export const imageNote = (tab: Tab) => tab.evaluate<string>(`${q('[data-part="image-note"]')}?.textContent.trim() ?? ''`);

/** Types `text` into the description of the image `index` and leaves the field, which commits it. */
export async function describeImage(tab: Tab, index: number, text: string) {
  await tab.evaluate(`document.querySelectorAll('.ProseMirror .mp-image-alt')[${index}].focus()`);
  await tab.type(text);
  await tab.press('Enter');
}

/** The tiles of the treatment strip under the selected image (DESIGN.md section 25), as the writer reads them. */
export const treatmentTiles = (tab: Tab) =>
  tab.evaluate<Array<{ label: string; size: string; over: string; selected: boolean; disabled: boolean }>>(
    `[...document.querySelectorAll('.ProseMirror .mp-image.ProseMirror-selectednode .mp-treat-tile')].map((b) => ({ label: b.querySelector('.mp-treat-text').textContent, size: b.querySelector('.mp-treat-size').textContent, over: b.querySelector('.mp-treat-over')?.textContent ?? '', selected: b.getAttribute('aria-pressed') === 'true', disabled: b.disabled }))`,
  );

/** Selects the image `index` and picks the treatment `label` from its strip; waits until it is drawn that way. */
export async function chooseTreatment(tab: Tab, index: number, label: string) {
  if (!(await tab.evaluate<boolean>(`!!document.querySelectorAll('.ProseMirror .mp-image')[${index}]?.classList.contains('ProseMirror-selectednode')`))) await selectImage(tab, index);
  await tab.until(`document.querySelectorAll('.ProseMirror .mp-image')[${index}]?.querySelector('.mp-treat-tile')`, 'the treatment strip', 30_000);
  await pointerClick(tab, `[...document.querySelectorAll('.ProseMirror .mp-image')[${index}].querySelectorAll('.mp-treat-tile')].find((b) => b.querySelector('.mp-treat-text').textContent === ${JSON.stringify(label)})`);
  await tab.until(
    `(() => { const f = document.querySelectorAll('.ProseMirror .mp-image')[${index}]; const t = [...(f?.querySelectorAll('.mp-treat-tile') ?? [])].find((b) => b.getAttribute('aria-pressed') === 'true'); return !!t && t.querySelector('.mp-treat-text').textContent === ${JSON.stringify(label)}; })()`,
    `${label} chosen`,
    15_000,
  );
}
