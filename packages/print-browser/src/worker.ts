/**
 * The module Worker entry for print jobs. The page starts it with Vite's `?worker` import and
 * hands the factory to `workerRunner`. Fonts are fetched same-origin from the bundled files,
 * checked against the manifest digests, and kept for the Worker's lifetime.
 */
import { FONT_URLS } from './font-urls';
import type { FontSource } from './fonts';
import { runJob, type ImageDecoder } from './job';
import type { FromPrintWorker, ToPrintWorker } from './runner';

const bytes = new Map<string, Promise<Uint8Array>>();
const fonts: FontSource = (file) => {
  let pending = bytes.get(file.file);
  if (!pending) {
    pending = fetch(FONT_URLS[file.file]!).then(async (response) => {
      if (!response.ok) throw new Error(`font ${file.file}: ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    });
    pending.catch(() => bytes.delete(file.file));
    bytes.set(file.file, pending);
  }
  return pending;
};

/** Verified image bytes to pixels, off the page's thread. The canvas never leaves the Worker. */
const decodeImage: ImageDecoder = async (data, mediaType) => {
  const bitmap = await createImageBitmap(new Blob([data as Uint8Array<ArrayBuffer>], { type: mediaType }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: pixels.width, height: pixels.height, rgba: pixels.data };
  } finally {
    bitmap.close();
  }
};

const scope = globalThis as unknown as { onmessage: ((event: MessageEvent<ToPrintWorker>) => void) | null; postMessage(message: FromPrintWorker): void };
const running = new Map<number, { aborted: boolean }>();

scope.onmessage = ({ data }) => {
  if (data.type === 'cancel') {
    const signal = running.get(data.id);
    if (signal) signal.aborted = true;
    return;
  }
  const signal = { aborted: false };
  running.set(data.id, signal);
  void runJob(data.input, { fonts, signal, decodeImage, onProgress: (done, total) => scope.postMessage({ type: 'progress', id: data.id, done, total }) }).then((output) => {
    running.delete(data.id);
    scope.postMessage({ type: 'done', id: data.id, output });
  });
};
