// A page of staging or production never requests an image at a private network address; a local
// page does. The page says which it is with a marker in its head (Head.astro writes it for the
// local profile only). Here the page is a happy-dom document and the request is a counted fake.
import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { ANY_IMAGE_HOST, IMAGE_HOSTS_META } from '@manifest/content/reader';
import type { InertNode } from '@manifest/content/reader';
import { loadExternal, type ExternalResult } from '../src/external';
import { EXTERNAL_REFUSED, externalImage } from '../src/external-view';
import { renderInert } from '../src/render';

const HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA';
const image = (url: string) => ({ url, sha256: HASH, mediaType: 'image/jpeg' as const, width: 4032, height: 3024, byteLength: 10 });
const PRIVATE = ['https://192.168.1.1:8443/a.jpg', 'https://localhost:8443/a.jpg', 'https://169.254.169.254/a.jpg', 'https://[::ffff:7f00:1]/a.jpg', 'https://printer.local/a.jpg', 'https://intranet/a.jpg'];
const PUBLIC = 'https://images.example.com/hills.jpg';

function page(marker?: string): Document {
  const document = new Window({ url: 'https://manifest.page/read' }).document as unknown as Document;
  if (marker !== undefined) {
    const meta = document.createElement('meta');
    meta.setAttribute('name', IMAGE_HOSTS_META);
    meta.setAttribute('content', marker);
    document.head.appendChild(meta);
  }
  return document;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const counted = () => {
  const asked: string[] = [];
  const load = async (e: { url: string }): Promise<ExternalResult> => (asked.push(e.url), { kind: 'failed', reason: 'network' });
  return { asked, load };
};

describe('an image at a private address', () => {
  for (const mode of ['tap', 'open'] as const) {
    test(`is not requested on a page with no marker (${mode}), whatever is selected, and one line says so`, async () => {
      for (const marker of [undefined, '', 'ANY', 'local']) {
        const document = page(marker);
        for (const url of PRIVATE) {
          const { asked, load } = counted();
          const canvas = document.createElement('canvas');
          const frame = externalImage(document, canvas, image(url), 'Hills', mode, load);
          document.body.appendChild(frame);
          await tick();
          const button = frame.querySelector('button')!;
          canvas.click();
          button.click();
          button.removeAttribute('disabled');
          button.click();
          await tick();
          expect(asked).toEqual([]);
          expect([frame.getAttribute('data-state'), button.textContent, frame.querySelectorAll('button').length, frame.contains(canvas)]).toEqual(['refused', EXTERNAL_REFUSED, 1, true]);
        }
      }
    });
  }

  test('is requested on a local page, and a public address on every page', async () => {
    for (const [document, url] of [[page(ANY_IMAGE_HOST), PRIVATE[0]!], [page(ANY_IMAGE_HOST), PUBLIC], [page(), PUBLIC]] as const) {
      const { asked, load } = counted();
      const frame = externalImage(document, document.createElement('canvas'), image(url), 'Hills', 'open', load);
      await tick();
      expect(asked).toEqual([url]);
      expect(frame.getAttribute('data-state')).toBe('failed');
    }
  });

  test('the renderer draws its placeholder and the line, with no request', async () => {
    const document = page();
    const tree: InertNode[] = [{ type: 'element', tag: 'p', attrs: {}, children: [{ type: 'element', tag: 'img', attrs: { 'data-asset': HASH, alt: 'Hills' }, children: [] }] }] as unknown as InertNode[];
    const div = document.createElement('div');
    div.appendChild(renderInert(tree, { document, asset: () => ({ url: 'blob:https://manifest.page/1', width: 64, height: 48, treatment: { kind: 'dots' }, external: image(PRIVATE[0]!) }), editions: { kind: 'inert' }, externalImages: 'open' }));
    document.body.appendChild(div);
    for (let i = 0; i < 50 && !div.querySelector('button'); i++) await tick();
    expect(div.querySelector('.mp-external')!.getAttribute('data-state')).toBe('refused');
    expect(div.querySelector('.mp-external canvas')).not.toBeNull();
    expect(div.querySelector('button')!.textContent).toBe(EXTERNAL_REFUSED);
  });
});

describe('loadExternal', () => {
  const fetching = () => {
    const asked: string[] = [];
    const fake = (async (url: string) => (asked.push(url), new Response(new Uint8Array([1]), { status: 404 }))) as unknown as typeof fetch;
    return { asked, fake };
  };

  test('sends nothing to a private address without a local page, and says why', async () => {
    for (const document of [undefined, page(), page('ANY')]) {
      for (const url of PRIVATE) {
        const { asked, fake } = fetching();
        expect(await loadExternal(image(url), { fetch: fake, ...(document ? { document } : {}) })).toEqual({ kind: 'failed', reason: 'private-address' });
        expect(asked).toEqual([]);
      }
    }
  });

  test('requests it on a local page', async () => {
    const { asked, fake } = fetching();
    expect(await loadExternal(image(PRIVATE[0]!), { fetch: fake, document: page(ANY_IMAGE_HOST) })).toEqual({ kind: 'failed', reason: 'status' });
    expect(asked).toEqual([PRIVATE[0]!]);
  });
});
