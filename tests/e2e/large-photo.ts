// Measures adding a 48-megapixel camera JPEG in Studio, in headless Chromium: the time from choosing
// it to the image in the text, and the peak resident memory of the browser's processes while it is
// made smaller, against the same browser idle on the writing page. For contrast it then measures a
// full-size decode of the same file in a Worker, which is what the optimizer did before it asked the
// decoder for a reduced size. Not part of test:e2e: it is a measurement, run by hand.
//
// The photo is drawn in a canvas in a first browser and written to disk, so making it is not
// measured; a second browser does the add. Virtual passkey, synthetic picture: test-only evidence.
//
//   BASE_PORT=8810 CDP_PORT_OFFSET=810 CHROME_PATH=... bun tests/e2e/large-photo.ts [width height grain]
import { readdirSync, statSync } from 'node:fs';
import { launch, type Tab } from './cdp';
import { chooseImages, imagesSettled, makePicture, writingImages } from './pictures';
import { openStudio, withPasskey, writeDraft } from './studio';

const [width, height, grain] = [Number(process.argv[2] ?? 8064), Number(process.argv[3] ?? 6048), Number(process.argv[4] ?? 10)];

/** Every process of the browser listening on `port`, with its descendants. */
async function processTree(port: number): Promise<number[]> {
  const run = async (args: string[]) => (await new Response(Bun.spawn(args, { stdout: 'pipe' }).stdout).text()).trim();
  const roots = (await run(['pgrep', '-f', `remote-debugging-port=${port}`])).split('\n').filter(Boolean).map(Number);
  const all = new Set(roots);
  for (const pid of [...all]) for (const child of (await run(['pgrep', '-P', String(pid)])).split('\n').filter(Boolean).map(Number)) all.add(child);
  return [...all];
}

/** Resident memory of those processes, in MB, sampled every 50 ms while `work` runs; returns the peak. */
async function peakDuring(port: number, work: () => Promise<void>): Promise<{ peak: number; idle: number }> {
  const sample = async () => {
    const pids = await processTree(port);
    const out = await new Response(Bun.spawn(['ps', '-o', 'rss=', '-p', pids.join(',')], { stdout: 'pipe' }).stdout).text();
    return out.split('\n').filter(Boolean).reduce((sum, kb) => sum + Number(kb), 0) / 1024;
  };
  const idle = await sample();
  let peak = idle;
  let running = true;
  const sampler = (async () => {
    while (running) {
      peak = Math.max(peak, await sample());
      await Bun.sleep(50);
    }
  })();
  try {
    await work();
  } finally {
    running = false;
    await sampler;
  }
  return { peak, idle };
}

const maker = await launch(9405);
let path: string;
try {
  path = await makePicture(maker, { name: 'camera-48mp.jpg', width, height, quality: 0.9, grain, upright: true });
} finally {
  maker.close();
}
const megabytes = statSync(path).size / 1024 / 1024;
console.log(`source: ${width} × ${height} (${((width * height) / 1e6).toFixed(1)} MP) JPEG, ${megabytes.toFixed(1)} MB, EXIF orientation 6`);

/** What is measured, each in a fresh browser so one measurement's freed memory cannot hide the next's. */
const KINDS = {
  /** The writer's path: the pill's button, through the optimizer's Worker. */
  studio: async (tab: Tab) => {
    await chooseImages(tab, [path]);
    await imagesSettled(tab, 1, 120_000);
    const [image] = await writingImages(tab);
    return `shown ${Math.round(image!.width)} × ${Math.round(image!.height)}`;
  },
  /** asset.optimize over the bridge, as an agent calls it: the same Worker without the editor. */
  api: (tab: Tab) =>
    tab.evaluate<string>(`(async () => {
      let s = ''; for (let i = 0; i < window.__photo.length; i += 0x8000) s += String.fromCharCode(...window.__photo.subarray(i, i + 0x8000));
      const bytes = btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
      const r = await window.manifest.call({ apiVersion: 1, operation: 'asset.optimize', requestId: crypto.randomUUID(), params: { bytes, declaredMediaType: 'image/jpeg', targetBytes: 16384, preferredMediaType: 'image/webp' } });
      return r.ok ? 'optimized to ' + r.data.asset.width + ' × ' + r.data.asset.height : JSON.stringify(r.error);
    })()`),
  /** The optimizer's Worker alone, sent the bytes directly: no base64, no author service. */
  worker: (tab: Tab) =>
    tab.evaluate<string>(`(async () => {
      const worker = new Worker(${JSON.stringify(`/_astro/${readdirSync(new URL('../../apps/web/dist/client/_astro/', import.meta.url)).find((f) => f.startsWith('images-worker-'))}`)}, { type: 'module' });
      const bytes = window.__photo.slice();
      const reply = await new Promise((resolve) => { worker.onmessage = (e) => resolve(e.data); worker.postMessage({ id: 1, request: { bytes, declaredMediaType: 'image/jpeg', targetBytes: 16384, preferredMediaType: 'image/webp' } }, [bytes.buffer]); });
      worker.terminate();
      return reply.outcome ? reply.outcome.kind + ' ' + reply.outcome.width + ' × ' + reply.outcome.height + ' after ' + reply.outcome.attempts.length + ' encodes' : reply.error;
    })()`),
  /** For contrast: the whole picture decoded on the page, as before the reduced-size decode. */
  whole: (tab: Tab) => decodeOnPage(tab, `createImageBitmap(new Blob([window.__photo], { type: 'image/jpeg' }), { imageOrientation: 'from-image' })`),
  /** createImageBitmap's resize options, which Chromium applies after a whole decode. */
  resized: (tab: Tab) => decodeOnPage(tab, `createImageBitmap(new Blob([window.__photo], { type: 'image/jpeg' }), { imageOrientation: 'from-image', resizeWidth: 2048, resizeQuality: 'high' })`),
  /** WebCodecs' ImageDecoder with a desired size, which the optimizer now uses. */
  decoder: (tab: Tab) =>
    decodeOnPage(tab, `(async () => { const d = new ImageDecoder({ data: window.__photo, type: 'image/jpeg', desiredWidth: 2048, desiredHeight: 1536 }); const { image } = await d.decode(); const b = await createImageBitmap(image); image.close(); d.close(); return b; })()`),
} satisfies Record<string, (tab: Tab) => Promise<string>>;

async function decodeOnPage(tab: Tab, expression: string): Promise<string> {
  return tab.evaluate<string>(`(async () => {
    const bitmap = await ${expression};
    const c = new OffscreenCanvas(1, 1); c.getContext('2d').drawImage(bitmap, 0, 0, 1, 1);
    const size = bitmap.width + ' × ' + bitmap.height; bitmap.close(); return 'decoded ' + size;
  })()`);
}

const photo = Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64');
for (const [kind, run] of Object.entries(KINDS)) {
  const port = 9406 + Number(process.env['CDP_PORT_OFFSET'] ?? 0);
  const tab: Tab = await launch(9406);
  try {
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await withPasskey(tab);
    await openStudio(tab, '/write');
    await writeDraft(tab, { title: 'Big', body: 'A photo from a phone.' });
    if (kind !== 'studio') await tab.evaluate(`window.__photo = Uint8Array.from(atob(${JSON.stringify(photo)}), (c) => c.charCodeAt(0)); true`);
    await Bun.sleep(2000);
    let said = '';
    let ms = 0;
    const memory = await peakDuring(port, async () => {
      const started = performance.now();
      said = await run(tab);
      ms = performance.now() - started;
    });
    console.log(`${kind}: ${Math.round(ms)} ms, ${said}; browser ${Math.round(memory.idle)} MB idle, ${Math.round(memory.peak)} MB peak (+${Math.round(memory.peak - memory.idle)} MB)`);
    if (tab.problems.length) console.log('page problems:', tab.problems);
  } finally {
    tab.close();
    await Bun.sleep(500);
  }
}
process.exit(0);
