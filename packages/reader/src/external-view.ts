/**
 * An external image on the page (DESIGN.md MP2-173): its placeholder as dots, and one small button
 * that names the host. Tapping either loads it; only verified bytes replace the placeholder.
 */
import type { ExternalImage } from '@manifest/protocol';
import { loadExternal, mayRequest, type ExternalResult } from './external';

/** The button's words. A host name follows after a dot. */
export const EXTERNAL_WORDS = { load: 'Load', loading: 'Loading', changed: 'Changed since publishing', failed: 'Not loaded' } as const;
/** The whole line on an image this page does not request (image-host.ts). It names no host and loads nothing. */
export const EXTERNAL_REFUSED = 'Not loaded · private address';

export type ExternalState = 'placeholder' | 'loading' | 'verified' | 'changed' | 'failed' | 'refused';

export function externalImage(
  doc: Document,
  placeholder: HTMLElement,
  external: ExternalImage,
  alt: string,
  mode: 'tap' | 'open' | 'never',
  load: (e: ExternalImage) => Promise<ExternalResult> = (e) => loadExternal(e, { document: doc }),
  /** The frame the renderer already placed, holding the placeholder; made here when absent. */
  given?: HTMLElement,
): HTMLElement {
  const frame = given ?? doc.createElement('span');
  frame.setAttribute('class', 'mp-external');
  if (!given) frame.setAttribute('data-state', 'placeholder');
  if (placeholder.parentNode !== frame) frame.appendChild(placeholder);
  if (mode === 'never') return frame;
  const button = doc.createElement('button');
  button.setAttribute('type', 'button');
  button.setAttribute('class', 'mp-external-load');
  if (!mayRequest(external.url, doc)) {
    // Nothing here can start a load: the line is a disabled button, and no handler is attached.
    button.setAttribute('disabled', '');
    button.appendChild(doc.createTextNode(EXTERNAL_REFUSED));
    frame.appendChild(button);
    frame.setAttribute('data-state', 'refused');
    return frame;
  }
  const host = new URL(external.url).host;
  const label = (words: string) => button.replaceChildren(doc.createTextNode(`${words} · ${host}`));
  label(EXTERNAL_WORDS.load);
  frame.appendChild(button);

  const state = (next: ExternalState) => frame.setAttribute('data-state', next);
  let busy = false;
  const start = async () => {
    if (busy || frame.getAttribute('data-state') === 'verified' || frame.getAttribute('data-state') === 'changed') return;
    busy = true;
    state('loading');
    label(EXTERNAL_WORDS.loading);
    button.setAttribute('disabled', '');
    const result = await load(external);
    busy = false;
    if (result.kind === 'verified') {
      const img = doc.createElement('img');
      img.setAttribute('class', 'mp-external-image');
      img.setAttribute('alt', alt);
      img.setAttribute('width', String(external.width));
      img.setAttribute('height', String(external.height));
      img.setAttribute('src', URL.createObjectURL(result.blob));
      frame.replaceChildren(img);
      state('verified');
      return;
    }
    state(result.kind);
    label(result.kind === 'changed' ? EXTERNAL_WORDS.changed : EXTERNAL_WORDS.failed);
    // Bytes that are the signed ones but not the signed image never change on a retry.
    if (result.kind === 'failed' && result.reason !== 'not-as-signed' && result.reason !== 'private-address') button.removeAttribute('disabled');
  };
  button.addEventListener('click', () => void start());
  placeholder.addEventListener('click', () => void start());
  if (mode === 'open') queueMicrotask(() => void start());
  return frame;
}
