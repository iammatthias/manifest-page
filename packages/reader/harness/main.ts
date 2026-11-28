// The harness host. It plays the role apps/web will: read the fragment, hand it to the reader, and
// keep history in step. Fixtures (make-demo.ts): ?fixture=demo (default) | unsafe | tampered |
// truncated | older | empty. ?csp-probe deliberately violates the CSP to prove the checker can see it.
import { localPreferences, mountReader, type ReaderSource } from '../src';
import olderUrl from '../../../spec/conformance/fixtures/valid.url.txt?raw';
import demoUrl from './demo.url.txt?raw';
import unsafeUrl from './unsafe.url.txt?raw';

const PROFILE = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push(event.violatedDirective);
  document.documentElement.dataset['cspViolations'] = String(violations.length);
});
document.documentElement.dataset['cspViolations'] = '0';
if (new URLSearchParams(location.search).has('csp-probe')) {
  document.body.setAttribute('style', 'outline: 1px solid red');
}

const demo = demoUrl.trim();

async function sourceFromLocation(): Promise<ReaderSource | null> {
  if (location.hash.includes('p=')) return { kind: 'url', url: location.href };
  switch (new URLSearchParams(location.search).get('fixture') ?? 'demo') {
    case 'empty':
      return null;
    case 'truncated':
      return { kind: 'url', url: demo.slice(0, 900) };
    case 'unsafe':
      return { kind: 'url', url: unsafeUrl.trim() };
    case 'tampered':
      // One character of the pack changed: the link no longer unpacks to what was signed.
      return { kind: 'url', url: demo.slice(0, -40) + (demo.at(-40) === 'A' ? 'B' : 'A') + demo.slice(-39) };
    case 'older':
      // A version 1 link, which this reader refuses (DESIGN 29.10).
      return { kind: 'url', url: olderUrl.trim() };
    default:
      return { kind: 'url', url: demo };
  }
}

const reader = mountReader(document.getElementById('reader')!, {
  profile: PROFILE,
  source: await sourceFromLocation(),
  preferencesStore: localPreferences(localStorage),
  onNavigate(_edition, link) {
    if (link !== null) history.pushState(null, '', `${location.pathname}${location.search}${link.slice(link.indexOf('#'))}`);
  },
  onStateChange(state) {
    document.documentElement.dataset['readerState'] = state.kind;
  },
});
addEventListener('popstate', async () => void reader.open(await sourceFromLocation()));
