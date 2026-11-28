// Registers this origin's service worker. Every app page of both surfaces loads it from the shell
// layout. When a newer service worker takes over this tab, the tab asks it whether its own pages are
// of that build, and if not reloads once at a safe moment (update.ts): the next navigation would get
// the new pages anyway, and this tab should not stay on old ones.
import type { Surface } from '../surfaces';
import { onWorkChange, safeToReload, workState } from '../studio/update';
import { showNotice } from './notice';
import { offlineMessage } from './offline';
import type { FromWorker, ToWorker } from './policy';

// The reader page (ReaderPage.astro) has no data-surface; only Studio's pages say 'studio'.
const surface: Surface = document.documentElement.dataset['surface'] === 'studio' ? 'studio' : 'reader';
/** sessionStorage: the build this tab last reloaded into, so it never reloads for one build twice. */
const RELOADED_FOR = 'manifest.reloaded-for';

/** The versioned files this page loaded: its scripts, stylesheets and preloads. */
const pageAssets = () =>
  [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]')]
    .map((element) => new URL(element instanceof HTMLScriptElement ? element.src : element.href, location.href))
    .filter((url) => url.origin === location.origin && url.pathname.startsWith('/_astro/'))
    .map((url) => url.pathname);

function showsPublication(): boolean {
  const reader = document.querySelector('[data-reader]');
  // A page without the reader (print) counts as showing one: it reloads only when hidden.
  if (!reader) return true;
  const state = reader.getAttribute('data-reader-state');
  return state === 'verified' || state === 'verifying';
}

function reloadedFor(): string | null {
  try {
    return sessionStorage.getItem(RELOADED_FOR);
  } catch {
    // Without session storage a reload could not be told from a loop; never reload.
    return '';
  }
}

async function start(container: ServiceWorkerContainer) {
  const registration = await container.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  let newer: string | null = null;

  const tryReload = () => {
    if (newer === null) return;
    const last = reloadedFor();
    if (last === '' || last === newer) return;
    const { unsaved, held } = workState();
    if (!safeToReload({ surface, unsaved, held, hidden: document.visibilityState === 'hidden', showsPublication: showsPublication() })) return;
    try {
      sessionStorage.setItem(RELOADED_FOR, newer);
    } catch {
      return;
    }
    location.reload();
  };

  // Every new controller is asked, the first install included: install stored the pages the server
  // served then, so a page loaded from that server belongs to its build and stays.
  container.addEventListener('controllerchange', () => container.controller?.postMessage({ type: 'check', references: pageAssets() } satisfies ToWorker));
  container.addEventListener('message', (event: MessageEvent<FromWorker>) => {
    if (event.data?.type !== 'build' || event.data.current) return;
    newer = event.data.buildId;
    tryReload();
  });
  container.startMessages();

  onWorkChange(tryReload);
  // Leaving and returning both look for a new version, so a tab left open finds one and can reload
  // while it is hidden.
  document.addEventListener('visibilitychange', () => {
    tryReload();
    check();
  });
  const reader = document.querySelector('[data-reader]');
  if (reader) new MutationObserver(tryReload).observe(reader, { attributes: true, attributeFilter: ['data-reader-state'] });

  const check = () => registration.update().catch(() => {});
  addEventListener('online', check);
  addEventListener('offline', () => registration.active && showNotice('info', { text: offlineMessage(surface) }));
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  start(navigator.serviceWorker).catch(() => {
    // Without a service worker the site still works online; it only cannot open offline.
  });
}
