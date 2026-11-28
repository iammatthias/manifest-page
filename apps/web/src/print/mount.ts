/**
 * The /print page entry. It receives an edition the way the reader does, as a link fragment,
 * and checks it again with the reader's own verifier. Only a verified edition whose content
 * passed the policy is printable; anything else is refused before any print code runs.
 */
import { followKeyboard, showPress } from '@manifest/brand';
import { decodeBase64Url, type AssetRecord, type Digest } from '@manifest/protocol';
import { isExpired } from '@manifest/protocol/v2';
import { expiredLine, verifySource } from '@manifest/reader/verify';
import { heldEdition, type ReaderSource } from '@manifest/reader';
import Verifier from '@manifest/reader/worker?worker';
import { PrintService, workerRunner, buildPrintView, type Job, type PrintWorker } from '@manifest/print-browser';
import PrintWorkerScript from '@manifest/print-browser/worker?worker';
import { h, icon } from './dom';
import { editionSources } from './sources';

// The page's controls load beside verification, not before it, so the first script stays small.
const pageModule = import('./page');

const root = document.querySelector<HTMLElement>('[data-print-page]')!;
const output = document.querySelector<HTMLElement>('[data-print-output]')!;
const profile = { origin: root.dataset['studioOrigin']!, rpId: root.dataset['rpId']! };

/** A page that cannot print: what happened, in the site's own look, and the one way on. */
function refuse(state: string, message: string, link: { href: string; label: string } = { href: '/read', label: 'Open a file' }) {
  root.dataset['state'] = state;
  root.replaceChildren(
    h('main', { class: 'pp-refusal' }, h('p', { class: 'mp-notice', 'data-tone': 'error', role: 'alert', 'data-part': 'status' }, icon('warning'), h('span', {}, message)), h('p', {}, h('a', { class: 'mp-button', href: link.href }, link.label))),
  );
}

/** MP2-156: an entry past its time composes no job. The page is the reader's one line and nothing else. */
function refuseExpired(expiresAt: string) {
  root.dataset['state'] = 'expired';
  root.replaceChildren(h('main', { class: 'pp-refusal' }, h('p', { role: 'status', 'data-part': 'status' }, expiredLine(expiresAt))));
}

/** Blob URLs for verified image bytes, one per asset, released when the page goes away. */
const urls = new Map<string, string>();
/** Treated images drawn for paper (treated.ts), filled before the page shows. */
let painted = new Map<string, string>();
addEventListener('pagehide', () => {
  for (const url of [...urls.values(), ...painted.values()]) URL.revokeObjectURL(url);
  urls.clear();
  painted.clear();
});
function imageUrl(job: Job, hash: string): string | null {
  const known = urls.get(hash) ?? painted.get(hash);
  if (known) return known;
  const asset = job.assets.get(hash);
  if (!asset) return null;
  const url = URL.createObjectURL(new Blob([decodeBase64Url(asset.data) as Uint8Array<ArrayBuffer>], { type: asset.mediaType }));
  urls.set(hash, url);
  return url;
}

async function boot() {
  if (!location.hash.includes('p=')) {
    return refuse('empty', 'Open an issue, then use Print.');
  }
  const source: ReaderSource = { kind: 'url', url: location.href };
  const state = await verifySource(source, { profile, createWorker: () => new Verifier() });
  if (state.kind === 'expired') return refuseExpired(state.expiresAt);
  if (state.kind === 'rejected') return refuse('refused', 'This link could not be checked, so it cannot be printed.');
  if (state.kind === 'content-rejected') return refuse('refused', 'This issue has content this page does not print.');
  if (state.kind !== 'verified') return refuse('refused', 'This link could not be checked.');
  const back = { href: `/read${location.hash}`, label: 'Back' };
  const sources = editionSources(state.session.opened);
  const chosen = sources.find((s) => s.binding.editionHash === state.edition);
  if (!chosen) return refuse('refused', 'This issue cannot be printed.', back);

  const service = new PrintService({
    run: workerRunner(() => new PrintWorkerScript() as unknown as PrintWorker),
    surface: {
      activated: () => navigator.userActivation?.isActive ?? true,
      print(job, view) {
        if (output.dataset['printJob'] !== job.id || output.dataset['printView'] !== view) buildPrintView(output, job, view, (hash) => imageUrl(job, hash));
        print();
      },
    },
  });
  // Treated images are drawn for paper first, so the preview and the sheet show the same drawing.
  const held = heldEdition(state.session.opened, chosen.binding.editionHash);
  if (held && held.assets.some((a) => a.v === 2 && a.treatment.kind !== 'photo')) {
    const { printedTreatments } = await import('./treated');
    painted = await printedTreatments(held.edition.assetHashes.map((hash, i) => [hash, held.assets[i]!] as [Digest, AssetRecord]), (held.publication.branding as { accent?: string }).accent as `#${string}` ?? null);
  }
  const sessionId = service.addSession(sources);
  let page: { stop(): void } | null = null;
  const expiresAt = (chosen.edition as { expiresAt?: string | null }).expiresAt ?? null;
  let ended = false;
  /** MP2-156, on a page left open: once the entry expires nothing it built stays printable, by the button or the browser's own Print. */
  const lapse = () => {
    if (ended || expiresAt === null) return;
    ended = true;
    clearInterval(watch);
    removeEventListener('beforeprint', check);
    page?.stop();
    service.removeSession(sessionId);
    output.replaceChildren();
    delete output.dataset['printJob'];
    delete output.dataset['printView'];
    refuseExpired(expiresAt);
  };
  // The clock is read each second rather than by one timer to the moment, so a clock that jumps (a wake from sleep) is seen too.
  const check = () => {
    if (isExpired(expiresAt, Date.now())) lapse();
  };
  const watch = expiresAt === null ? undefined : setInterval(check, 1000);
  if (expiresAt !== null) addEventListener('beforeprint', check);
  root.replaceChildren();
  const { startPrintPage } = await pageModule;
  if (ended) return;
  page = startPrintPage({ root, output, service, sessionId, source: chosen, images: imageUrl, readerLink: `/read${location.hash}`, expired: lapse });
}

followKeyboard(window);
showPress(document);

// A different link on the same page is a different edition: start again from verification.
addEventListener('hashchange', () => location.reload());
void boot();
