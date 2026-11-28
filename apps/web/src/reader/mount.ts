import { showPress } from '@manifest/brand';
import { localPreferences, mountReader, type ReaderSource } from '@manifest/reader';
import Verifier from '@manifest/reader/worker?worker';
import { installReaderBridge } from '../bridge/reader';

// A finger's press shows on every control of the page (press.ts).
showPress(document);

const root = document.querySelector<HTMLElement>('[data-reader]')!;
const profile = { origin: root.dataset['studioOrigin']!, rpId: root.dataset['rpId']! };

const fromLocation = (): ReaderSource | null => (/^#(v|p)=|p=/.test(location.hash) ? { kind: 'url', url: location.href } : null);

// Set at once, so the site header never shows over a publication's page while the check starts.
root.setAttribute('data-reader-state', fromLocation() ? 'verifying' : 'empty');

// One verifier Worker is started ahead of need, so the check starts without waiting for the script.
let spare: Worker | null = new Verifier();
const createWorker = () => {
  const worker = spare ?? new Verifier();
  spare = new Verifier();
  return worker;
};

/** localStorage, or nothing where the browser blocks it (the getter itself can throw). */
function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const reader = mountReader(root, {
  profile,
  readerOrigin: location.origin,
  readerHome: `${location.origin}/`,
  createWorker,
  source: fromLocation(),
  // The only thing the reading side keeps: Display choices, in this origin's localStorage.
  preferencesStore: localPreferences(storage()),
  onNavigate: (_edition, link) => {
    if (link) history.pushState(null, '', link.slice(link.indexOf('#')));
  },
});
installReaderBridge();

const reopen = () => {
  const source = fromLocation();
  if (source) void reader.open(source);
};
addEventListener('popstate', reopen);
addEventListener('hashchange', reopen);
