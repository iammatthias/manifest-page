// A fresh happy-dom Window per test. The reader takes its document from the root element, so Bun's
// native fetch, Blob, DecompressionStream and WebCrypto stay in place for the protocol pipeline.
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { mountReader, type MountOptions, type ReaderHandle, type ReaderState } from '../../src';
import { PROFILE } from './sign';

export const FIXTURES = join(import.meta.dir, '../../../../spec/conformance/fixtures');
export const fixtureBytes = async (name: string) => new Uint8Array(await Bun.file(join(FIXTURES, name)).arrayBuffer());
export const fixtureText = async (name: string) => (await Bun.file(join(FIXTURES, name)).text()).trim();

export type Mounted = {
  window: Window;
  document: Document;
  root: HTMLElement;
  reader: ReaderHandle;
  /** Every element ever inserted under the root, for "never entered the DOM" assertions. */
  inserted: Element[];
  settled(): Promise<ReaderState>;
  text(selector: string): string;
  close(): Promise<void>;
};

const SETTLED = new Set(['empty', 'verified', 'rejected', 'content-rejected', 'expired']);

export async function mount(options: Partial<MountOptions> = {}): Promise<Mounted> {
  const window = new Window({ url: 'https://manifest.page/read' });
  const document = window.document as unknown as Document;
  const root = document.createElement('div');
  document.body.appendChild(root);
  const inserted: Element[] = [];
  const observer = new window.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        const element = node as unknown as Element;
        inserted.push(element, ...element.querySelectorAll('*'));
      }
      if (record.type === 'attributes' && record.target.nodeType === 1) inserted.push(record.target as unknown as Element);
    }
  });
  observer.observe(root as never, { childList: true, subtree: true, attributes: true });
  let waiting: Array<(state: ReaderState) => void> = [];
  const reader = mountReader(root, {
    profile: PROFILE,
    // Dates in a fixed zone and locale, so the tests do not depend on the machine.
    dates: { locale: 'en-GB', timeZone: 'UTC' },
    ...options,
    onStateChange(state) {
      options.onStateChange?.(state);
      if (SETTLED.has(state.kind)) {
        const resolve = waiting;
        waiting = [];
        for (const fn of resolve) fn(state);
      }
    },
  });
  return {
    window,
    document,
    root,
    reader,
    inserted,
    settled: () => (SETTLED.has(reader.state.kind) ? Promise.resolve(reader.state) : new Promise((resolve) => waiting.push(resolve))),
    text: (selector) => root.querySelector(selector)?.textContent ?? '',
    async close() {
      observer.disconnect();
      await window.happyDOM.close();
    },
  };
}

/** Waits for the status region's deferred update. */
export const tick = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
