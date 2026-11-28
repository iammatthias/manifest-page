// SOFTWARE-KEY FIXTURES: links here are signed by test/support/entry.ts, never by a passkey.
import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { localPreferences, presentation, renderInert } from '../src';
import { mount, type Mounted } from './support/dom';
import { randomHash, signEntry } from './support/entry';

const paper = await signEntry({ title: 'Fixture', html: '<h2>Fixture</h2><p>Published from a <strong>software test key</strong>.</p>', publication: { branding: { palette: 'paper', accent: '#B53F39' } } });

let open: Mounted | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

describe('reader preferences', () => {
  test('change presentation without touching the rendered content nodes', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: paper.url } }));
    await page.settled();
    const body = page.root.querySelector('.mr-body')!;
    const nodes = [...body.querySelectorAll('*')];
    const html = body.innerHTML;
    const sheet = page.root.querySelector<HTMLElement>('.mr-sheet')!;
    expect(sheet.getAttribute('data-palette')).toBe('paper');
    const accent = sheet.style.getPropertyValue('--look-accent');
    expect(accent).toMatch(/^#[0-9A-F]{6}$/);

    page.reader.setPreferences({ textScale: 150, colorMode: 'dark', contrast: 'high' });
    expect(page.root.querySelector('.mr-body')).toBe(body);
    expect([...body.querySelectorAll('*')]).toEqual(nodes);
    nodes.forEach((node, i) => expect(node).toBe(body.querySelectorAll('*')[i]!));
    expect(body.innerHTML).toBe(html);
    expect(sheet.getAttribute('data-palette')).toBe('night');
    // The accent keeps its hue on the other ground, in a shade that reads there.
    expect(sheet.style.getPropertyValue('--look-bg')).toBe('#121615');
    expect(sheet.style.getPropertyValue('--look-accent')).not.toBe(accent);
    expect(sheet.style.getPropertyValue('--pub-scale')).toBe('1.5');
    expect(sheet.getAttribute('data-contrast')).toBe('high');
    expect(page.root.getAttribute('data-color-mode')).toBe('dark');

    page.reader.setPreferences({ textScale: 100, colorMode: 'publication', contrast: 'normal' });
    expect(sheet.getAttribute('data-palette')).toBe('paper');
    expect(page.reader.state.kind).toBe('verified');
  });

  test('the accent is shown as picked where it reads, and in a shade of the same hue where it does not', () => {
    const base = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', publisherMark: true } as const;
    const normal = { textScale: 100, colorMode: 'publication', contrast: 'normal' } as const;
    expect(presentation({ ...base, accent: '#B53F39' }, normal).accent.text).toBe('#B53F39');
    // A yellow on paper: links and the number take a darker yellow, never the text colour.
    const faint = presentation({ ...base, accent: '#E8C547' }, normal).accent;
    expect(faint.text).toBe(faint.mark);
    expect(faint.text).toBe('#846B00');
    expect(presentation({ ...base, palette: 'night', accent: '#E8C547' }, normal).accent.text).toBe('#E8C547');
    // Paper's red when the reader asks for dark: the night ground, and the same red lighter.
    const dark = presentation({ ...base, accent: '#B53F39' }, { ...normal, colorMode: 'dark' });
    expect([dark.ground.name, dark.ground.scheme]).toEqual(['night', 'dark']);
    expect(dark.accent.text).not.toBe('#B53F39');
    // A ground that is its own colour keeps its hue in the other scheme.
    const own = presentation({ ...base, palette: '#F8EEEB', accent: '#8C3B2E' }, { ...normal, colorMode: 'dark' });
    expect([own.ground.name, own.ground.scheme]).toEqual([null, 'dark']);
  });

  test('are loaded from and saved to the local settings, and a damaged or blocked store keeps the defaults', async () => {
    const items = new Map<string, string>([['manifest.display', JSON.stringify({ textScale: 120, colorMode: 'light', contrast: 'normal' })]]);
    const storage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
    const page = (open = await mount({ preferencesStore: localPreferences(storage) }));
    expect(page.reader.preferences.textScale).toBe(120);
    page.reader.setPreferences({ textScale: 90, colorMode: 'light', contrast: 'normal' });
    expect(JSON.parse(items.get('manifest.display')!).textScale).toBe(90);
    items.set('manifest.display', '{"textScale":"huge"}');
    expect(localPreferences(storage).load()).toBeNull();
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(localPreferences(blocked).load()).toBeNull();
    expect(() => localPreferences(blocked).save({ textScale: 100, colorMode: 'dark', contrast: 'normal' })).not.toThrow();
  });
});

describe('the fragment stays local', () => {
  test('no network call or console output carries the payload across every view', async () => {
    const { url } = paper;
    const seen: string[] = [];
    const record = (...args: unknown[]) => void seen.push(args.map(String).join(' '));
    const originals = { fetch: globalThis.fetch, log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
    Object.assign(globalThis, { fetch: (...args: unknown[]) => (record('fetch', ...args), Promise.reject(new Error('no network'))) });
    Object.assign(console, { log: record, info: record, warn: record, error: record, debug: record });
    try {
      const page = (open = await mount());
      for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const) {
        Object.assign(page.window, { [name]: function (...args: unknown[]) { record(name, ...args); } });
      }
      Object.assign(page.window.navigator, { sendBeacon: (...args: unknown[]) => (record('beacon', ...args), true) });
      expect((await page.reader.open({ kind: 'url', url })).kind).toBe('verified');
      await page.reader.open({ kind: 'url', url: url.slice(0, 300) });
      await page.reader.open({ kind: 'url', url: `${url}&e=${randomHash()}` });
      await page.reader.open(null);
      expect(seen).toEqual([]);
      expect([...page.document.querySelectorAll('img, link, script')].map((e) => e.getAttribute('src') ?? e.getAttribute('href'))).toEqual([]);
    } finally {
      Object.assign(globalThis, { fetch: originals.fetch });
      Object.assign(console, originals);
    }
  });
});

describe('renderInert', () => {
  test('refuses edition links outside the manifest even when handed such a tree', () => {
    const { document } = new Window();
    const listed = randomHash();
    const fragment = renderInert(
      [
        { type: 'element', tag: 'p', attrs: {}, children: [
          { type: 'element', tag: 'a', attrs: { href: `manifest-edition:${randomHash()}` }, children: [{ type: 'text', value: 'stray' }] },
          { type: 'element', tag: 'a', attrs: { href: `manifest-edition:${listed}` }, children: [{ type: 'text', value: 'listed' }] },
          { type: 'element', tag: 'a', attrs: { href: 'javascript:alert(1)' }, children: [{ type: 'text', value: 'script' }] },
        ] },
      ],
      {
        document: document as unknown as Document,
        asset: () => null,
        editions: { kind: 'navigate', isListed: (hash) => hash === listed, href: () => null, open: () => {} },
      },
    );
    const p = fragment.firstChild as HTMLElement;
    expect([...p.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['listed']);
    expect(p.textContent).toBe('straylistedscript');
    expect(p.querySelector('a')!.getAttribute('role')).toBe('link');
  });
});
