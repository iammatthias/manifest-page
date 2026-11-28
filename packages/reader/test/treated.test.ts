// The renderer's treated images (DESIGN.md MP2-171, MP2-173) as DOM: a named canvas instead of an
// image element, no style attribute anywhere, and an external image's placeholder with one button
// that names its host and swaps in only verified bytes. Pixels are checked in tests/e2e/treatments.ts.
import { describe, expect, test } from 'bun:test';
import type { InertNode } from '@manifest/content/reader';
import { Window } from 'happy-dom';
import * as arithmetic from '@manifest/content/treatments';
import { inkOf } from '../src/treated';
import { whileOnPage } from '../src/canvas';
import { externalImage } from '../src/external-view';
import { renderInert, type RenderedAsset } from '../src/render';

const HASH = 'mtyj1_GdPi1xueYVK477qAmtyj1_GdPi1xueYVK477o';
const tree: InertNode[] = [{ type: 'element', tag: 'p', attrs: {}, children: [{ type: 'element', tag: 'img', attrs: { 'data-asset': HASH, alt: 'Hills at dusk' }, children: [] }] }];
const external = { url: 'https://images.example.com/hills.jpg', sha256: HASH, mediaType: 'image/jpeg' as const, width: 4032, height: 3024, byteLength: 10 };

function render(asset: RenderedAsset, externalImages?: 'tap' | 'open' | 'never') {
  const window = new Window({ url: 'https://manifest.page/read' });
  const document = window.document as unknown as Document;
  const div = document.createElement('div');
  div.appendChild(renderInert(tree, { document, asset: () => asset, editions: { kind: 'inert' }, ...(externalImages ? { externalImages } : {}) }));
  document.body.appendChild(div);
  return { window, document, div };
}

describe('treated images', () => {
  test('dots, a dither and duotone are canvases named by their alt text; photo stays an image', () => {
    for (const treatment of [{ kind: 'dots' }, { kind: 'dither', method: 'atkinson', tones: 2 }, { kind: 'duotone' }] as const) {
      const { div } = render({ url: 'blob:https://manifest.page/1', width: 128, height: 85, treatment });
      const canvas = div.querySelector('canvas')!;
      expect(canvas.getAttribute('role')).toBe('img');
      expect(canvas.getAttribute('aria-label')).toBe('Hills at dusk');
      expect(canvas.getAttribute('class')).toBe(`mp-treated mp-treated-${treatment.kind}`);
      expect([canvas.getAttribute('width'), canvas.getAttribute('height')]).toEqual(['128', '85']);
      expect(div.querySelector('img')).toBeNull();
      expect(div.querySelector('[style]')).toBeNull();
    }
    const { div } = render({ url: 'blob:https://manifest.page/2', width: 320, height: 240, treatment: { kind: 'photo' } });
    expect(div.querySelector('img')!.getAttribute('alt')).toBe('Hills at dusk');
  });

  test('the accent marks when it has 3:1 against the ground, else ink', () => {
    expect(inkOf({ color: 'rgb(28, 27, 24)', backgroundColor: 'rgb(244, 240, 230)', textDecorationColor: 'rgb(181, 63, 57)' }, arithmetic).mark).toEqual([181, 63, 57]);
    expect(inkOf({ color: 'rgb(28, 27, 24)', backgroundColor: 'rgb(244, 240, 230)', textDecorationColor: 'rgb(227, 181, 138)' }, arithmetic).mark).toEqual([28, 27, 24]);
    expect(inkOf({ color: 'rgb(236, 239, 233)', backgroundColor: 'rgb(18, 22, 21)', textDecorationColor: 'rgb(224, 164, 88)' }, arithmetic).mark).toEqual([224, 164, 88]);
  });

  test('an external image shows its placeholder and a button naming the host; the card shows no button', async () => {
    const { div } = render({ url: 'blob:https://manifest.page/3', width: 64, height: 48, treatment: { kind: 'dots' }, external });
    await new Promise((r) => setTimeout(r, 20));
    expect(div.querySelector('.mp-external')!.getAttribute('data-state')).toBe('placeholder');
    expect(div.querySelector('button')!.textContent).toBe('Load · images.example.com');
    const card = render({ url: 'blob:https://manifest.page/4', width: 64, height: 48, treatment: { kind: 'dots' }, external }, 'never').div;
    await new Promise((r) => setTimeout(r, 20));
    expect(card.querySelector('button')).toBeNull();
    expect(card.querySelector('.mp-external canvas')).not.toBeNull();
  });

  test('a tap swaps in verified bytes; changed bytes keep the placeholder and say so; a failure can be tried again', async () => {
    const window = new Window({ url: 'https://manifest.page/read' });
    const document = window.document as unknown as Document;
    const outcomes = [{ kind: 'failed', reason: 'network' }, { kind: 'changed' }] as const;
    let calls = 0;
    const frame = externalImage(document, document.createElement('canvas'), external, 'Hills', 'tap', async () => outcomes[calls++]!);
    document.body.appendChild(frame);
    const button = () => frame.querySelector('button')!;
    button().click();
    await new Promise((r) => setTimeout(r, 0));
    expect([frame.getAttribute('data-state'), button().textContent, button().hasAttribute('disabled')]).toEqual(['failed', 'Not loaded · images.example.com', false]);
    button().click();
    await new Promise((r) => setTimeout(r, 0));
    expect([frame.getAttribute('data-state'), button().textContent, button().hasAttribute('disabled')]).toEqual(['changed', 'Changed since publishing · images.example.com', true]);
    expect(frame.querySelector('canvas')).not.toBeNull();

    const loaded = externalImage(document, document.createElement('canvas'), external, 'Hills', 'open', async () => ({ kind: 'verified', blob: new Blob([new Uint8Array(10)], { type: 'image/jpeg' }) }));
    await new Promise((r) => setTimeout(r, 0));
    expect(loaded.getAttribute('data-state')).toBe('verified');
    expect(loaded.querySelector('img')!.getAttribute('src')!.startsWith('blob:')).toBe(true);
    expect(loaded.querySelector('canvas')).toBeNull();
  });

  test('a picture load cancelled because the page is being left is no error; any other failure is reported and draws nothing', async () => {
    const cancelled = () => Promise.reject(new TypeError('Importing a module script failed.'));
    const leaving = new Window({ url: 'https://manifest.page/read' });
    const drawn: string[] = [];
    const left = whileOnPage(leaving.document as unknown as Document, async () => {
      await new Promise((r) => setTimeout(r, 0));
      return cancelled();
    }, () => drawn.push('left'));
    leaving.dispatchEvent(new leaving.Event('beforeunload'));
    await expect(left).resolves.toBeUndefined();

    const staying = new Window({ url: 'https://manifest.page/read' });
    await expect(whileOnPage(staying.document as unknown as Document, cancelled, () => drawn.push('stayed'))).rejects.toThrow('Importing a module script failed.');
    expect(drawn).toEqual([]);
  });
});

