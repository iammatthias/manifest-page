// SOFTWARE-KEY FIXTURES: the version 2 vectors (factory/protocol-v2/vectors, private scalar 1, public)
// and links the protocol's test press signs with the same deterministic signer. Never a passkey.
// A link or file opens its entry after the protocol's own verifier passes; a tampered one shows the
// plain failure page and nothing of the edition.
import { afterEach, describe, expect, test } from 'bun:test';
import { decodeBase64Url, type Digest, type ErrorCode } from '@manifest/protocol';
import { encodeLinkFile, encodeLinkUrl, type Link } from '@manifest/protocol/v2';
import { verifySource, type ReaderSource } from '../src';
import { printHref } from '../src/source';
import { makePress } from '../../protocol/test/v2/press';
import { png } from '../../protocol/test/v2/raster';
import { mount, tick, type Mounted } from './support/dom';
import { PROFILE } from './support/sign';

type Vector = { expect: string; rule: string; edition?: number;  link: Link; url?: string };
const vectors = async (name: string) => ((await Bun.file(new URL(`../../../factory/protocol-v2/vectors/${name}`, import.meta.url)).json()) as { vectors: Vector[] }).vectors;
const links = await vectors('link.json');
/** Edition 9 of 9 under a one-publication author head. */
const valid = links[0]!;
const validLink = valid.link as Link;

let open: Mounted | null = null;
let restoreClick: (() => void) | null = null;
afterEach(async () => {
  restoreClick?.();
  restoreClick = null;
  await open?.close();
  open = null;
});

const button = (page: Mounted, label: string) => [...page.root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label)!;

function captureDownloads(page: Mounted) {
  const saved: { name: string; bytes: Promise<Uint8Array> }[] = [];
  const url = page.window.URL as unknown as { createObjectURL(blob: Blob): string };
  url.createObjectURL = (blob: Blob) => {
    saved.push({ name: '', bytes: blob.arrayBuffer().then((b) => new Uint8Array(b)) });
    return 'blob:captured';
  };
  // happy-dom shares element prototypes between windows, so the real click comes back after the test.
  const proto = page.window.HTMLAnchorElement.prototype as unknown as { click(): void };
  const click = proto.click;
  restoreClick = () => void (proto.click = click);
  proto.click = function (this: HTMLAnchorElement) {
    saved[saved.length - 1]!.name = this.getAttribute('download') ?? '';
  };
  return saved;
}

const fileOf = async (link: Link): Promise<ReaderSource> => ({ kind: 'file', bytes: await encodeLinkFile(link), name: 'tampered.manifest' });
const clone = (link: Link) => structuredClone(link) as Link;
const flip = (hash: string) => (hash[0] === 'A' ? 'B' : 'A') + hash.slice(1);

describe('routing by the link or file itself', () => {
  test('a bare v=2 fragment verifies, and another version is refused as UNSUPPORTED_VERSION', async () => {
    const bare = await verifySource({ kind: 'url', url: valid.url!.slice(valid.url!.indexOf('#') + 1) }, { profile: PROFILE });
    expect(bare.kind).toBe('verified');
    const later = await verifySource({ kind: 'url', url: valid.url!.replace('#v=2&', '#v=3&') }, { profile: PROFILE });
    expect(later.kind === 'rejected' && later.error.code).toBe('UNSUPPORTED_VERSION');
  });
});

describe('a version 2 link on the page', () => {
  test('shows the masthead, number and date, title, body and the signature line', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: valid.url! } }));
    const state = await page.settled();
    expect(state.kind).toBe('verified');
    expect(page.root.dataset['readerLook']).toBe('publication');
    expect(page.text('.mr-masthead .mp-pub-name')).toBe('Field Notes');
    expect(page.text('.mp-pub-number')).toBe('No. 9');
    expect(page.text('.mp-pub-dateline time')).toMatch(/\d{4}$/);
    const edition = validLink.records.find((r) => r.kind === 'edition')!;
    expect(edition.kind === 'edition' && page.text('h1.mr-title')).toBe(edition.kind === 'edition' ? edition.title : '');
    expect(page.text('.mr-body').length).toBeGreaterThan(20);
    expect(page.text('.mr-verdict')).toMatch(/^Signature valid·[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);
    await tick();
    expect(page.text('.mr-status')).toMatch(/^Signature valid for publisher [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}\.$/);
  });

  test('Details state what the version 2 check covers, and nothing says how many publications there are', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: valid.url! } }));
    await page.settled();
    const technical = page.root.querySelector('dialog.mr-details details.mr-technical')!;
    expect([...technical.querySelectorAll('.mr-facts-title')].map((e) => e.textContent)).toEqual(['This issue', 'Publication', 'Keys']);
    expect([...technical.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'Issue', 'Issue date', 'Publication', 'Publication settings',
      'Version', 'Version number', 'Version date', 'Issues', 'Parts received',
      'Publisher fingerprint', 'Key list', 'Key list number', 'Signing key',
    ]);
    const facts = Object.fromEntries([...technical.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]));
    expect(facts['Issues']).toBe(String(validLink.head.size));
    expect(facts['Signing key']).toContain(validLink.authorization.keyId);
    expect(facts['Parts received']).toBe(String(validLink.records.length));
    expect(facts['Version date']).toMatch(/ UTC$/);
    const outside = [...page.root.querySelectorAll('.mr-sheet > .mp-pub-page')].map((e) => e.textContent).join(' ');
    expect(outside).not.toMatch(/publication(s)? ·|Publications/);
  });

  test('Copy link gives the received link back, Download file the pack it carries, and the file opens the same edition', async () => {
    const copied: string[] = [];
    const page = (open = await mount({ source: { kind: 'url', url: valid.url! }, readerOrigin: 'https://manifest.page', clipboard: { writeText: async (text) => void copied.push(text) } }));
    await page.settled();
    const saved = captureDownloads(page);
    button(page, 'Copy link').click();
    await tick();
    expect(copied).toEqual([valid.url!]);
    expect(page.root.querySelector<HTMLAnchorElement>('.mr-actions a[href^="/print"]')!.getAttribute('href')).toBe(printHref(valid.url!));
    button(page, 'Download file').click();
    await tick();
    const bytes = await saved[0]!.bytes;
    expect(bytes).toEqual(decodeBase64Url(valid.url!.slice(valid.url!.indexOf('&p=') + 3)));
    expect(saved[0]!.name).toMatch(/\.manifest$/);
    const before = page.reader.state.kind === 'verified' ? page.reader.state.session.opened.stateHash : null;
    const reopened = await page.reader.open({ kind: 'file', bytes, name: saved[0]!.name });
    expect(reopened.kind).toBe('verified');
    expect(reopened.kind === 'verified' && reopened.session.opened.stateHash).toBe(before!);
    button(page, 'Copy link').click();
    await tick();
    expect(copied.at(-1)).toBe(valid.url!);
  });

  test('an image arrives as checked bytes and is drawn from them', async () => {
    const press = await makePress();
    const published = await press.editions(2, new Map([[2, [await png(4, 3, 200)]]]));
    const { link } = await press.state(published);
    const url = await encodeLinkUrl(await link(2));
    const page = (open = await mount({ source: { kind: 'url', url } }));
    expect((await page.settled()).kind).toBe('verified');
    const image = page.root.querySelector('.mr-body img')!;
    expect(image.getAttribute('src')).toMatch(/^blob:/);
    expect([image.getAttribute('width'), image.getAttribute('height')]).toEqual(['4', '3']);
  });
});

describe('a tampered version 2 link is refused with nothing of the edition shown', () => {
  const documentAt = validLink.records.findIndex((r) => r.kind === 'document');
  const editionAt = validLink.records.findIndex((r) => r.kind === 'edition');
  const publicationAt = validLink.records.findIndex((r) => r.kind === 'publication');
  const publisherAt = validLink.records.findIndex((r) => r.kind === 'publisher');
  const cases: Array<[string, (link: Link) => void, ErrorCode]> = [
    ['the head revision (the publication tree no longer commits to it)', (l) => void (l.head.revision += 1), 'INVALID_PROOF'],
    ['the head signature', (l) => void (l.authorization.signature = flip(l.authorization.signature)), 'INVALID_SIGNATURE'],
    ['the key history', (l) => void (l.authorityChain[0]!.body.activeKeys[0]!.keyId = flip(l.authorityChain[0]!.body.activeKeys[0]!.keyId)), 'INVALID_AUTHORITY'],
    ['the head size (no longer a leaf of the publication tree)', (l) => void (l.head.size += 1), 'INVALID_PROOF'],
    ['the publication record (masthead name)', (l) => void ((l.records[publicationAt] as { title: string }).title = 'Other Notes'), 'MISSING_CONTENT'],
    // The changed record hashes elsewhere, so the records are no longer in hash order: refused before the proof is read.
    ['the edition title', (l) => void ((l.records[editionAt] as { title: string }).title = 'Changed'), 'SCHEMA_INVALID'],
    ['the document text', (l) => void ((l.records[documentAt] as { html: string }).html = '<p>Changed.</p>'), 'SCHEMA_INVALID'],
    ['the inclusion path', (l) => void (l.path[0] = flip(l.path[0]!)), 'INVALID_PROOF'],
    ['the publisher record', (l) => void ((l.records[publisherAt] as { createdAt: string }).createdAt = '2020-01-01T00:00:00.000Z'), 'MISSING_CONTENT'],
  ];
  for (const [part, change, code] of cases) {
    test(part, async () => {
      const link = clone(validLink);
      change(link);
      const state = await verifySource(await fileOf(link), { profile: PROFILE });
      expect(state.kind === 'rejected' && state.error.code).toBe(code);
    });
  }

  test('an image whose bytes changed after signing', async () => {
    const press = await makePress();
    const published = await press.editions(1, new Map([[1, [await png(4, 3, 200)]]]));
    const link = clone(await (await press.state(published)).link(1));
    const asset = link.records.find((r) => r.kind === 'asset') as { data: string };
    const bytes = decodeBase64Url(asset.data);
    bytes[bytes.length - 20]! ^= 1;
    asset.data = (await import('@manifest/protocol')).encodeBase64Url(bytes);
    const state = await verifySource(await fileOf(link), { profile: PROFILE });
    expect(state.kind === 'rejected' && state.error.code).toBe('SCHEMA_INVALID');
  });

  test('every refused vector is refused by the reader with its code', async () => {
    for (const vector of links.filter((v) => v.expect !== 'valid')) {
      const state = await verifySource(vector.url ? { kind: 'url', url: vector.url } : await fileOf(vector.link), { profile: PROFILE });
      const code = state.kind === 'rejected' || state.kind === 'content-rejected' ? state.error.code : state.kind;
      expect(`${vector.rule}: ${code}`).toBe(`${vector.rule}: ${vector.expect}`);
    }
  });

  test('the page shows the plain failure view in the site look, and no node of the edition ever entered it', async () => {
    const link = clone(validLink);
    (link.records[documentAt] as { html: string }).html = '<p>Swapped in after signing.</p>';
    const page = (open = await mount({ source: await fileOf(link) }));
    expect((await page.settled()).kind).toBe('rejected');
    expect(page.root.dataset['readerLook']).toBe('site');
    expect(page.text('h1')).toBe('This link is damaged');
    expect(page.inserted.some((element) => /Swapped in|Field Notes/.test(element.textContent ?? ''))).toBe(false);
    expect(page.root.querySelector('.mr-body')).toBeNull();
  });

  test('signed HTML that fails the content policy is refused as a whole', async () => {
    const unsafe = links.find((v) => v.expect === 'CONTENT_POLICY_VIOLATION')!;
    const page = (open = await mount({ source: { kind: 'url', url: unsafe.url! } }));
    expect((await page.settled()).kind).toBe('content-rejected');
    expect(page.text('h1')).toBe('This issue has content this page does not show');
    expect(page.text('.mr-verified-line')).toMatch(/^Signature valid · /);
    expect(page.root.querySelector('.mr-body')).toBeNull();
  });

  test('a document that links to another edition is refused, as Studio refuses it', async () => {
    const press = await makePress();
    const other: Digest = (await press.editions(1))[0]!.edition.documentHash;
    const published = await press.editions(2, new Map(), (s) => (s === 2 ? `<p><a href="manifest:edition/${other}">Earlier</a></p>` : `<p>Edition ${s}.</p>`));
    const { link } = await press.state(published);
    const state = await verifySource({ kind: 'url', url: await encodeLinkUrl(await link(2)) }, { profile: PROFILE });
    expect(state.kind === 'content-rejected' || state.kind === 'rejected' ? state.error.code : state.kind).toBe('CONTENT_POLICY_VIOLATION');
  });

  // MP-CNT-001: an edition holds at least one visible content node (review finding 3, codex-reader-worker.md).
  test.each(['', ' \n\t', '<p> </p>', '<p></p>'])('a correctly signed body with nothing visible (%j) is refused', async (html) => {
    const press = await makePress();
    const published = await press.editions(1, new Map(), () => html);
    const { link } = await press.state(published);
    const state = await verifySource({ kind: 'url', url: await encodeLinkUrl(await link(1)) }, { profile: PROFILE });
    expect(state.kind).toBe('content-rejected');
    expect(state.kind === 'content-rejected' && state.error.code).toBe('CONTENT_POLICY_VIOLATION');
  });
});
