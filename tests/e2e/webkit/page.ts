// The image pipeline on a page of its own, for the WebKit run (tests/e2e/webkit-images.ts): no
// Studio gate, no passkey, the same Worker and fallbacks Studio uses.
import { browserMedia, readSourceHeader } from '../../../packages/adapters-browser/src/media/index';

const media = browserMedia(() => new Worker('/worker.js', { type: 'module' }));

/** What Studio does with a chosen file before asset.optimize (apps/web/src/studio/images.ts), then the optimize itself. */
async function add(url: string, targetBytes: number) {
  let bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const header = readSourceHeader(bytes, bytes.length);
  if (typeof header === 'string') return { stage: 'header', problem: header };
  let declared: string = header.type;
  if (declared === 'image/heic' || bytes.length > 1024 * 1024) {
    const png = await media.still(bytes, declared);
    if (png.kind === 'refused') return { stage: 'still', problem: png.problem, message: png.message };
    bytes = new Uint8Array(png.bytes);
    declared = 'image/png';
  }
  const out = await media.optimize({ bytes, declaredMediaType: declared as 'image/png', targetBytes, preferredMediaType: 'image/webp' });
  if (out.kind === 'refused') return { stage: 'optimize', problem: out.problem, message: out.message, attempts: out.attempts };
  return { stage: 'done', mediaType: out.mediaType, width: out.width, height: out.height, bytes: out.bytes.length, attempts: out.attempts.length };
}

async function treat(url: string) {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const header = readSourceHeader(bytes, bytes.length);
  if (typeof header === 'string') return { stage: 'header', problem: header };
  const out = await media.treat(bytes, header.type);
  if (out.kind === 'refused') return { stage: 'treat', problem: out.problem };
  return { stage: 'done', suggested: out.suggested, variants: out.variants.map((v) => ({ choice: v.choice, width: v.width, tones: v.step.tones ?? null, method: v.step.method ?? null, mediaType: v.mediaType, bytes: v.bytes.length })) };
}

Object.assign(globalThis, { add, treat, ready: true });
