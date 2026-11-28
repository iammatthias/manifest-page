// SOFTWARE-KEY FIXTURES: the reader's corpus, format 4 links signed at test time by
// test/support/entry.ts, never by a passkey. The protocol's own refusals are in v2.test.ts.
import { afterEach, describe, expect, test } from 'bun:test';
import { encodeLinkFile, type Link } from '@manifest/protocol/v2';
import { shortFingerprint } from '../src';
import { mount, type Mounted } from './support/dom';
import { cloneLink, signEntry } from './support/entry';
import { PROFILE } from './support/sign';

let open: Mounted | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});
const start = async (...args: Parameters<typeof mount>) => (open = await mount(...args));

const valid = await signEntry({
  title: 'First light',
  sequence: 2,
  createdAt: '2026-11-21T09:30:00.000Z',
  publication: { title: 'Fixture Journal' },
  html: '<h1>Fixture</h1><p>Published from a <strong>software test key</strong>.</p>',
});
const unsafe = await signEntry({ html: '<p onclick="alert(1)">Click</p><script>alert(1)</script>' });
const flip = (value: string) => (value[0] === 'A' ? 'B' : 'A') + value.slice(1);
const fileOf = async (link: Link) => ({ kind: 'file' as const, bytes: await encodeLinkFile(link) });

describe('the conformance corpus', () => {
  test('the valid share URL is verified and renders the fixture document', async () => {
    const page = await start({ source: { kind: 'url', url: valid.url } });
    const state = await page.settled();
    expect(state.kind).toBe('verified');
    expect(page.root.getAttribute('data-reader-state')).toBe('verified');
    expect(page.text('.mr-body h1')).toBe('Fixture');
    expect(page.text('.mr-body p')).toBe('Published from a software test key.');
    expect(page.text('.mr-body strong')).toBe('software test key');
    expect(page.text('.mr-masthead .mp-pub-name')).toBe('Fixture Journal');
    expect(page.text('.mr-fingerprint')).toBe(shortFingerprint(valid.publisherId));
    expect(page.text('.mp-pub-dateline .mp-pub-number')).toBe('No. 2');
    expect(page.text('.mp-pub-dateline time')).toBe('21 November 2026');
    expect(page.text('.mr-details')).toContain(valid.publisherId);
    expect(page.text('.mr-details')).toContain(state.kind === 'verified' ? state.session.opened.stateHash : '');
  });

  test('the valid .manifest file is verified and renders the same document', async () => {
    const page = await start({ source: { kind: 'file', bytes: valid.file } });
    expect((await page.settled()).kind).toBe('verified');
    expect(page.text('.mr-body')).toBe('FixturePublished from a software test key.');
  });

  test('a bare fragment opens the same edition', async () => {
    const page = await start({ source: { kind: 'url', url: valid.url.slice(valid.url.indexOf('#')) } });
    expect((await page.settled()).kind).toBe('verified');
  });

  test('verified content is never in the DOM before verification settles', async () => {
    const page = await start();
    const states: string[] = [];
    const seenEarly: boolean[] = [];
    const observer = new page.window.MutationObserver(() => {
      const state = page.root.getAttribute('data-reader-state') ?? '';
      states.push(state);
      if (state !== 'verified') seenEarly.push((page.root.textContent ?? '').includes('software test key'));
    });
    observer.observe(page.root as never, { childList: true, subtree: true, attributes: true });
    await page.reader.open({ kind: 'url', url: valid.url });
    observer.disconnect();
    expect(states).toContain('verifying');
    expect(page.reader.state.kind).toBe('verified');
    expect(seenEarly.every((seen) => !seen)).toBe(true);
  });

  test('signed unsafe HTML is content-rejected and no script or handler ever enters the DOM', async () => {
    const page = await start({ source: { kind: 'file', bytes: valid.file } });
    await page.settled();
    await page.reader.open({ kind: 'url', url: 'not a link' });
    const settled = await page.reader.open({ kind: 'file', bytes: unsafe.file });
    expect(settled.kind).toBe('content-rejected');
    expect(page.text('.mr-code')).toContain('CONTENT_POLICY_VIOLATION');
    expect(page.text('.mr-rejected')).toContain('Signature valid');
    const all = [...page.inserted, ...page.root.querySelectorAll('*')];
    expect(page.inserted.some((element) => element.classList.contains('mr-body'))).toBe(true); // the observer saw the earlier edition
    expect(all.some((element) => element.tagName.toLowerCase() === 'script')).toBe(false);
    expect(all.some((element) => [...element.attributes].some((attribute) => attribute.name.startsWith('on')))).toBe(false);
    expect(page.root.textContent).not.toContain('alert');
  });

  const refusals: Array<[string, string, () => Promise<{ kind: 'file'; bytes: Uint8Array }>, typeof PROFILE]> = [
    ['tampered-signature', 'INVALID_SIGNATURE', async () => {
      const link = cloneLink(valid.link);
      link.authorization.signature = flip(link.authorization.signature);
      return fileOf(link);
    }, PROFILE],
    ['tampered-inclusion-path', 'INVALID_PROOF', async () => {
      const link = cloneLink(valid.link);
      link.path[0] = flip(link.path[0]!);
      return fileOf(link);
    }, PROFILE],
    ['wrong-origin', 'WRONG_ORIGIN', () => fileOf(valid.link), { ...PROFILE, origin: 'https://studio.example.com' }],
    ['wrong-rp', 'WRONG_ORIGIN', () => fileOf(valid.link), { ...PROFILE, rpId: 'studio.example.com' }],
  ];
  test.each(refusals)('%s is rejected with %s', async (_name, expectedError, source, profile) => {
    const page = await start({ source: await source(), profile });
    const state = await page.settled();
    expect(state.kind).toBe('rejected');
    if (state.kind === 'rejected') expect(state.error.code as string).toBe(expectedError);
    expect(page.text('.mr-code')).toContain(expectedError);
    expect(page.text('h1')).toBeTruthy();
    expect(page.root.querySelector('.mr-body')).toBeNull();
    expect(page.root.textContent).not.toContain('software test key');
  });

  test('a truncated link says what happened and what to do and offers Download file and Open a file', async () => {
    // Cut after 401 payload characters: one character past a whole group is never Base64url, whatever the bytes are.
    const page = await start({ source: { kind: 'url', url: valid.url.slice(0, valid.url.indexOf('p=') + 2 + 401) } });
    const state = await page.settled();
    expect(state.kind).toBe('rejected');
    expect(page.text('h1')).toBe('This link is incomplete');
    expect([...page.root.querySelectorAll('.mr-rejected .mr-row button')].map((b) => b.textContent)).toEqual(['Download file', 'Open a file']);
    expect(page.root.querySelector('input[type=url], form')).toBeNull();
    expect([...page.root.querySelectorAll('.mr-rejected > p:not(.mr-row)')].map((p) => p.textContent)).toEqual(['Ask for the whole link.']);
  });

  test('with no source the page is one Open a file button and nothing else', async () => {
    const page = await start();
    expect(page.root.getAttribute('data-reader-state')).toBe('empty');
    expect(page.text('.mr-main').trim()).toBe('Open a file');
    expect([...page.root.querySelectorAll('.mr-main button')].map((b) => b.textContent)).toEqual(['Open a file']);
    expect(page.root.querySelector('input[type=url], form')).toBeNull();
  });

  test('a .manifest file dropped on the page opens', async () => {
    const page = await start();
    const dropped = new page.window.File([valid.file as Uint8Array<ArrayBuffer>], 'valid.manifest');
    const event = new page.window.Event('drop', { cancelable: true }) as unknown as DragEvent & { dataTransfer: unknown };
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [dropped] } });
    page.window.dispatchEvent(event as never);
    expect(event.defaultPrevented).toBe(true);
    for (let i = 0; i < 200 && page.reader.state.kind !== 'verified'; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(page.reader.state.kind).toBe('verified');
  });
});
