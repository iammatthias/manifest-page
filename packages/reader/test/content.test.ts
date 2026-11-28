// SOFTWARE-KEY FIXTURES: links here are signed by test/support/entry.ts, never by a passkey.
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { join } from 'node:path';
import { checkRaster, LINK_REL } from '../src';
import { mount, type Mounted } from './support/dom';
import { assetRecord, randomHash, signEntry } from './support/entry';

let open: Mounted | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

const png = new Uint8Array(await Bun.file(join(import.meta.dir, 'fixtures/hills.png')).arrayBuffer());
const hills = assetRecord(png, 'image/png', 96, 60);

/** Attributes the reader itself may add beyond the manifest-html/1 allowlist, per element. */
const ALLOWED: Record<string, string[]> = {
  a: ['href', 'title', 'rel', 'target', 'referrerpolicy', 'role', 'tabindex'],
  img: ['src', 'alt', 'width', 'height'],
  code: ['data-language'],
  ol: ['start'],
  h1: ['id', 'tabindex'],
  h2: ['id', 'tabindex'],
  h3: ['id', 'tabindex'],
};

const summer = await signEntry({
  title: 'Summer',
  sequence: 2,
  assets: [hills],
  publication: { title: 'Field Notes', description: 'Walks, weather and small machines.' },
  html: ([hill]) =>
    `<h1 id="zine-top">Summer</h1><p><a href="https://example.com/a?b=c" title="Example">web</a> <a href="mailto:ed@example.com">mail</a> <a href="#zine-later">jump</a></p><p><img data-asset="${hill}" alt="Rolling hills under a gold sun"></p><ol start="3"><li>three</li></ol><pre><code data-language="ts">let x = 1;</code></pre><h2 id="zine-later">Later</h2><p>End.</p>`,
});

describe('rendering signed content', () => {
  test('links carry the required rel, safe targets and only allowlisted attributes', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: summer.url } }));
    expect((await page.settled()).kind).toBe('verified');
    const body = page.root.querySelector('.mr-body')!;
    const links = [...body.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['web', 'mail', 'jump']);
    for (const a of links) expect(a.getAttribute('rel')).toBe(LINK_REL);
    const [web, mail, jump] = links as [HTMLAnchorElement, HTMLAnchorElement, HTMLAnchorElement];
    expect(web.getAttribute('target')).toBe('_blank');
    expect(web.getAttribute('title')).toBe('Example');
    expect(web.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(mail.getAttribute('target')).toBeNull();
    expect(jump.getAttribute('href')).toBe('#zine-later');
    for (const element of body.querySelectorAll('*')) {
      const tag = element.tagName.toLowerCase();
      for (const attribute of element.attributes) expect(ALLOWED[tag] ?? []).toContain(attribute.name);
    }
  });

  test('images get a Blob URL created only after verification, and revoked on teardown', async () => {
    const page = (open = await mount());
    const created: string[] = [];
    const revoked: string[] = [];
    const states: string[] = [];
    const URLs = page.window.URL as unknown as typeof URL;
    spyOn(URLs, 'createObjectURL').mockImplementation(() => {
      states.push(page.reader.state.kind);
      const url = `blob:https://manifest.page/${created.length}`;
      created.push(url);
      return url;
    });
    spyOn(URLs, 'revokeObjectURL').mockImplementation((url: string) => void revoked.push(url));
    await page.reader.open({ kind: 'url', url: summer.url });
    const img = page.root.querySelector('.mr-body img')!;
    expect(img.getAttribute('src')).toBe(created[0]!);
    expect(img.getAttribute('alt')).toBe('Rolling hills under a gold sun');
    expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['96', '60']);
    expect(states).toEqual(['verified']);
    page.reader.destroy();
    expect(revoked).toEqual(created);
  });

  test('an in-document anchor scrolls and focuses without touching the location', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: summer.url } }));
    await page.settled();
    const before = page.window.location.href;
    const jump = [...page.root.querySelectorAll<HTMLAnchorElement>('.mr-body a')].find((a) => a.textContent === 'jump')!;
    const event = new page.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    jump.dispatchEvent(event as unknown as Event);
    expect(event.defaultPrevented).toBe(true);
    expect(page.document.activeElement?.id).toBe('zine-later');
    expect(page.window.location.href).toBe(before);
  });

  test('selecting a hash outside the signed manifest is refused', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: summer.url } }));
    await page.settled();
    expect(page.reader.select(randomHash())).toBe(false);
    expect(page.reader.state.kind === 'verified' && page.reader.state.edition).toBe(summer.entry);
  });

  test('copy link puts the selected edition link on the clipboard', async () => {
    const copied: string[] = [];
    const page = (open = await mount({ source: { kind: 'url', url: summer.url }, clipboard: { writeText: async (text) => void copied.push(text) } }));
    await page.settled();
    [...page.root.querySelectorAll<HTMLButtonElement>('.mr-actions button')].find((b) => b.textContent === 'Copy link')!.click();
    await Bun.sleep(80);
    expect(copied).toEqual([summer.url]);
    expect(page.text('.mr-status')).toBe('Link copied.');
  });
});

describe('content policy over signed bundles', () => {
  test('a document linking to an edition outside the manifest is content-rejected', async () => {
    // A link carries one entry and its document may link to no other (verify-link.ts).
    const bad = await signEntry({ html: `<p><a href="manifest-edition:${randomHash()}">elsewhere</a></p>` });
    const page = (open = await mount({ source: { kind: 'url', url: bad.url } }));
    const state = await page.settled();
    expect(state.kind).toBe('content-rejected');
    if (state.kind === 'content-rejected') expect(state.error.code).toBe('CONTENT_POLICY_VIOLATION');
    expect(page.root.textContent).not.toContain('elsewhere');
  });

  test('an image whose asset is not listed by its edition is content-rejected', async () => {
    const bad = await signEntry({ html: `<p><img data-asset="${randomHash()}" alt="x"></p>` });
    const page = (open = await mount({ source: { kind: 'url', url: bad.url } }));
    expect((await page.settled()).kind).toBe('content-rejected');
  });

  test('an animated image is rejected as INVALID_ASSET before any Blob URL exists', async () => {
    const body = new Uint8Array([0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 1, 0, 0, 0, 0]);
    const crc = Bun.hash.crc32(body);
    const acTL = new Uint8Array([0, 0, 0, 8, ...body, crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255]);
    expect(checkRaster({ mediaType: 'image/png', width: 96, height: 60, byteLength: png.length + 20 }, new Uint8Array([...png.subarray(0, 33), ...acTL, ...png.subarray(33)]))).toEqual({ ok: false, problem: 'animated' });
    const animated = new Uint8Array([...png.subarray(0, 33), ...acTL, ...png.subarray(33)]);
    const bad = await signEntry({ assets: [assetRecord(animated, 'image/png', 96, 60)], html: ([hash]) => `<p><img data-asset="${hash}" alt="x"></p>` });
    const page = (open = await mount());
    const created = spyOn(page.window.URL as unknown as typeof URL, 'createObjectURL');
    const state = await page.reader.open({ kind: 'url', url: bad.url });
    expect(state.kind).toBe('content-rejected');
    if (state.kind === 'content-rejected') expect(state.error.code).toBe('INVALID_ASSET');
    expect(created).not.toHaveBeenCalled();
    expect(page.root.querySelector('img')).toBeNull();
  });
});
