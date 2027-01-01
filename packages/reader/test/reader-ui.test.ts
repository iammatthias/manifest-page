// SOFTWARE-KEY FIXTURES: links here are signed by test/support/entry.ts, never by a passkey.
// Reader page behavior: bounded decoding views, wording, preferences, share portability, failure
// recovery, chrome outside author markup, the publication's index (order, search, availability,
// streaming), reading position and branding.
import { afterEach, describe, expect, test } from 'bun:test';
import { encodeBase64Url, gzip } from '@manifest/protocol';
import { packJson } from '../../protocol/src/v2/pack';
import { mount, tick, type Mounted } from './support/dom';
import { signEntry } from './support/entry';

const valid = await signEntry({ title: 'Fixture entry', sequence: 2, html: '<p>Published from a <strong>software test key</strong>.</p>' });
/** A pack whose format byte is one this reader does not open yet. */
const newer = () => {
  const bytes = valid.file.slice();
  bytes[0] = 5;
  return bytes;
};

let open: Mounted | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

const buttons = (page: Mounted, label: string) => [...page.root.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent?.trim() === label);
const button = (page: Mounted, label: string) => buttons(page, label)[0]!;

/** Captures what downloadBytes hands to the browser. */
function captureDownloads(page: Mounted) {
  const saved: { name: string; bytes: Promise<Uint8Array> }[] = [];
  const url = page.window.URL as unknown as { createObjectURL(blob: Blob): string };
  url.createObjectURL = (blob: Blob) => {
    saved.push({ name: '', bytes: blob.arrayBuffer().then((b) => new Uint8Array(b)) });
    return 'blob:captured';
  };
  const proto = page.window.HTMLAnchorElement.prototype as unknown as { click(): void };
  proto.click = function (this: HTMLAnchorElement) {
    saved[saved.length - 1]!.name = this.getAttribute('download') ?? '';
  };
  return saved;
}

describe('bounded decoding failures', () => {
  const cases: Array<[string, () => Promise<{ kind: 'file'; bytes: Uint8Array } | { kind: 'url'; url: string }>, string, string]> = [
    ['an unsupported version', async () => ({ kind: 'file', bytes: newer() }), 'UNSUPPORTED_VERSION', 'This issue needs a newer reader'],
    ['an older format', async () => ({ kind: 'file', bytes: await gzip(new TextEncoder().encode('{"v":1}')) }), 'UNSUPPORTED_VERSION', 'This link uses an older format'],
    ['output over 1 MiB', async () => ({ kind: 'url', url: `https://manifest.page/read#v=2&p=${encodeBase64Url(await packJson(' '.repeat(1_048_577)))}` }), 'SIZE_LIMIT', 'This issue is too large to open'],
    ['malformed encoding', async () => ({ kind: 'url', url: 'https://manifest.page/read#v=2&p=***' }), 'INVALID_TRANSPORT', 'This link is incomplete'],
    ['truncated compressed data', async () => ({ kind: 'file', bytes: valid.file.slice(0, 200) }), 'INVALID_GZIP', 'This link is damaged'],
  ];
  for (const [name, source, code, said] of cases) {
    test(`${name} shows its own recovery view`, async () => {
      const page = (open = await mount({ source: await source() }));
      const state = await page.settled();
      expect(state.kind).toBe('rejected');
      expect(page.text('.mr-code code')).toBe(code);
      expect(page.text('h1')).toBe(said);
      expect(buttons(page, 'Download file')).toHaveLength(1);
      expect(page.root.querySelector('.mr-body')).toBeNull();
    });
  }
});

describe('the tab title', () => {
  test('names the screen: Open a file with nothing to open, the issue once verified, the refusal when refused', async () => {
    const page = (open = await mount({ source: null }));
    expect(page.document.title).toBe('Open a file · manifest.page');
    await page.reader.open({ kind: 'url', url: valid.url });
    expect(page.document.title).toStartWith('Fixture entry');
    expect(page.document.title).not.toContain('Open a file');
    await page.reader.open({ kind: 'url', url: 'https://manifest.page/read#v=2&p=***' });
    expect(page.document.title).toBe('This link is incomplete · manifest.page');
    await page.reader.open(null);
    expect(page.document.title).toBe('Open a file · manifest.page');
  });
});

describe('verification wording', () => {
  test('Details lead with the full fingerprint to compare, one line of meaning, and the identifiers behind Technical details', async () => {
    const copied: string[] = [];
    const page = (open = await mount({ source: { kind: 'url', url: valid.url }, clipboard: { writeText: async (text) => void copied.push(text) } }));
    await page.settled();
    const state = page.reader.state;
    if (state.kind !== 'verified') throw new Error('not verified');
    const { publisherId, stateHash } = state.session.opened;
    const { link } = valid;
    const authorityHash = state.session.opened.facts.flatMap((group) => group.facts).find((fact) => fact.key === 'authorityHash')!.value;
    const details = page.root.querySelector('dialog.mr-details')!;
    expect(details.querySelector('.mr-details-head .mr-mark')).not.toBeNull();
    expect(page.text('#mr-details-title')).toBe('Signature valid');
    // The fingerprint in groups of four, whose text is the fingerprint itself.
    const groups = [...details.querySelectorAll('#mr-full-fingerprint > span')].map((span) => span.textContent);
    expect(groups.join('')).toBe(publisherId);
    expect(groups.slice(0, -1).every((group) => group!.length === 4)).toBe(true);
    button(page, 'Copy').click();
    await tick();
    expect(copied.at(-1)).toBe(publisherId);
    expect(page.text('.mr-fingerprint-row [role="status"]')).toBe('Copied');
    // The three identifiers, whole, each with its own Copy.
    expect(page.text('.mr-details-label')).toBe('Publisher ID');
    const opened = state.session.opened;
    const edition = opened.listings.get(state.edition)!;
    expect([...details.querySelectorAll('.mp-id')].map((row) => [row.querySelector('.mp-id-label')!.textContent, row.querySelector('.mp-id-value')!.textContent])).toEqual([
      ['Publication ID', edition.publicationId],
      ['Issue ID', state.edition],
    ]);
    details.querySelector<HTMLButtonElement>('[aria-label="Copy Issue ID"]')!.click();
    await tick();
    expect(copied.at(-1)).toBe(state.edition);
    // What was signed, and one line of what it means, with the rest in the docs.
    expect(page.text('.mr-details-signed')).toContain(page.text('h1.mr-title'));
    expect(page.text('.mr-details-meaning')).toBe('What this proves');
    expect(details.querySelector('.mr-details-meaning a')!.getAttribute('href')).toBe('https://manifest.page/docs/signatures');
    // Every reported identifier, grouped, behind a closed disclosure, full values for assistive technology.
    const technical = details.querySelector<HTMLDetailsElement>('details.mr-technical')!;
    expect(technical.open).toBe(false);
    expect([...technical.querySelectorAll('.mr-facts-title')].map((e) => e.textContent)).toEqual(['This issue', 'Publication', 'Keys']);
    expect([...technical.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'Issue date', 'Publication settings', 'Version', 'Version number', 'Version date', 'Issues', 'Parts received', 'Key list', 'Key list number', 'Signing key',
    ]);
    for (const value of [stateHash, authorityHash, link.authorization.keyId]) {
      expect([...technical.querySelectorAll('.mp-visually-hidden')].map((e) => e.textContent)).toContain(value);
    }
    expect([...technical.querySelectorAll('code.mr-id')].every((code) => code.textContent!.length <= 19 && code.getAttribute('aria-hidden') === 'true')).toBe(true);
    technical.querySelector<HTMLButtonElement>('[aria-label="Copy version"]')!.click();
    await tick();
    expect(copied.at(-1)).toBe(stateHash);
    button(page, 'Copy all as JSON').click();
    await tick();
    const json = JSON.parse(copied.at(-1)!);
    expect(json).toMatchObject({ publisherId, headHash: stateHash, authorityHash, authorityEpoch: link.authorityChain.at(-1)!.body.epoch, keyId: link.authorization.keyId, recordCount: link.records.length });
    // Outside the details, the reader's own words stop at the signature and the fingerprint.
    const short = page.text('.mr-fingerprint');
    expect(short).toMatch(/^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);
    expect(page.text('.mr-verdict')).toBe(`Signature valid·${short}`);
    expect(page.text('.mr-status')).toBe(`Signature valid for publisher ${short}.`);
  });
});

describe('the publisher mark and fingerprint', () => {
  test('a button beside the mark shows the full fingerprint, and the branding comes from the signed publication record', async () => {
    const signed = await signEntry({ html: '<p>1</p>', publication: { title: 'Folio', branding: { palette: 'night', typeface: 'mono', layout: 'folio', accent: '#E8C547' } } });
    const page = (open = await mount({ source: { kind: 'file', bytes: signed.file } }));
    await page.settled();
    // The fingerprint in the closing line opens Details, which holds the full fingerprint.
    const button = page.root.querySelector<HTMLButtonElement>('.mr-verdict .mr-fingerprint')!;
    const dialog = page.root.querySelector<HTMLDialogElement>('dialog.mr-details')!;
    expect(page.root.querySelector('.mr-masthead .mr-mark')).not.toBeNull();
    expect(page.root.querySelector('.mr-mark')!.getAttribute('aria-hidden')).toBe('true');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(dialog.open).toBe(false);
    button.click();
    expect(dialog.open).toBe(true);
    expect(page.text('#mr-full-fingerprint')).toBe(signed.publisherId);
    const sheet = page.root.querySelector('.mr-sheet')!;
    expect([sheet.getAttribute('data-palette'), sheet.getAttribute('data-typeface'), sheet.getAttribute('data-layout')]).toEqual(['night', 'mono', 'folio']);
  });

  test('publisherMark false leaves the mark out', async () => {
    const signed = await signEntry({ html: '<p>1</p>', publication: { title: 'Plain', branding: { publisherMark: false } } });
    const page = (open = await mount({ source: { kind: 'file', bytes: signed.file } }));
    await page.settled();
    expect(page.root.querySelector('.mr-masthead .mr-mark, .mr-masthead a')).toBeNull();
    expect(page.root.querySelector('.mr-fingerprint')).not.toBeNull();
  });
});

describe('reader preferences', () => {
  test('Reset restores the defaults, and preferences change neither verification nor exported bytes', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: valid.url } }));
    await page.settled();
    const saved = captureDownloads(page);
    const exportBytes = async () => {
      button(page, 'Download file').click();
      await tick();
      return saved.at(-1)!.bytes;
    };
    const before = await exportBytes();
    const state = page.reader.state;
    page.reader.setPreferences({ textScale: 180, colorMode: 'dark', contrast: 'high' });
    expect(page.reader.state).toBe(state);
    expect(await exportBytes()).toEqual(before);
    button(page, 'Reset').click();
    expect(page.reader.preferences).toEqual({ textScale: 100, colorMode: 'publication', contrast: 'normal' });
    expect(page.root.getAttribute('data-color-mode')).toBe('publication');
  });
});

describe('share portability', () => {
  test('a link over 8,192 characters is copied, and the note about long links follows the copy', async () => {
    const noise = encodeBase64Url(crypto.getRandomValues(new Uint8Array(9000)));
    const signed = await signEntry({ title: 'Long', html: `<p>${noise}</p>` });
    expect(signed.url.length).toBeGreaterThan(8192);
    const copied: string[] = [];
    const page = (open = await mount({ source: { kind: 'url', url: signed.url }, clipboard: { writeText: async (text) => void copied.push(text) } }));
    await page.settled();
    button(page, 'Copy link').click();
    await tick(120);
    expect(copied).toHaveLength(1);
    expect(page.text('.mr-status')).toBe('Link copied. Long link. If it does not open, send the file.');
  });

  test('the file from Download file opens in the reader as the same snapshot', async () => {
    const signed = await signEntry({ title: 'Trip', html: '<p>There and back.</p>' });
    const page = (open = await mount({ source: { kind: 'url', url: signed.url } }));
    const opened = await page.settled();
    const before = opened.kind === 'verified' ? opened.session.opened.stateHash : null;
    const saved = captureDownloads(page);
    // The reading page calls it Download file.
    button(page, 'Download file').click();
    await tick();
    expect(saved[0]!.name).toBe('trip.manifest');
    const state = await page.reader.open({ kind: 'file', bytes: await saved[0]!.bytes, name: saved[0]!.name });
    expect(state.kind).toBe('verified');
    expect(state.kind === 'verified' ? state.session.opened.stateHash : null).toBe(before!);
    expect(page.text('.mr-body')).toBe('There and back.');
  });
});

describe('failure recovery', () => {
  test('a rejected file can be saved back unchanged, and the view offers no Studio action', async () => {
    const bytes = newer();
    const page = (open = await mount({ source: { kind: 'file', bytes, name: 'newer.manifest' } }));
    await page.settled();
    const saved = captureDownloads(page);
    button(page, 'Download file').click();
    await tick();
    expect(saved[0]!.name).toBe('newer.manifest');
    expect(await saved[0]!.bytes).toEqual(bytes);
    expect([...page.root.querySelectorAll('a[href], form[action]')].map((e) => e.getAttribute('href') ?? e.getAttribute('action'))).toEqual([]);
  });

  test('a rejected link is kept as a text file', async () => {
    const page = (open = await mount({ source: { kind: 'url', url: 'https://manifest.page/read#p=***' } }));
    await page.settled();
    const saved = captureDownloads(page);
    button(page, 'Download file').click();
    await tick();
    expect(saved[0]!.name).toBe('entry-link.txt');
    expect(new TextDecoder().decode(await saved[0]!.bytes)).toBe('https://manifest.page/read#p=***');
  });

  test('a page that fails to build becomes an error view that keeps the bytes and names only the error', async () => {
    const signed = await signEntry({ title: 'Page', html: '<p>Body</p>' });
    const page = (open = await mount());
    const original = page.document.createElement.bind(page.document);
    page.document.createElement = ((tag: string) => {
      if (tag === 'article') throw new TypeError('<img src=x onerror=alert(1)>');
      return original(tag);
    }) as typeof page.document.createElement;
    const state = await page.reader.open({ kind: 'file', bytes: signed.file, name: 'broken.manifest' });
    page.document.createElement = original;
    expect(state.kind).toBe('render-failed');
    expect(page.text('h1')).toBe('This issue could not be shown');
    expect(page.text('.mr-verified-line')).toMatch(/^Signature valid · [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);
    expect(page.text('.mr-code code')).toBe('TypeError');
    expect(page.root.querySelector('img')).toBeNull();
    expect(page.root.querySelector('.mr-body')).toBeNull();
    expect(buttons(page, 'Download file')).toHaveLength(1);
  });
});

describe('application chrome stays outside author markup', () => {
  test('author headings and anchors cannot reach the verification controls', async () => {
    const signed = await signEntry({ title: 'Ids', html: '<h2 id="zine-verification-details">Verification details</h2><p><a href="#zine-verification-details">Signature valid</a></p>' });
    const page = (open = await mount({ source: { kind: 'file', bytes: signed.file } }));
    await page.settled();
    const body = page.root.querySelector('.mr-body')!;
    for (const selector of ['.mr-details', '.mr-verdict', '.mr-fingerprint', '#mr-full-fingerprint', '.mr-actions', '.mr-masthead', '.mr-title', '.mr-status']) {
      const element = page.root.querySelector(selector)!;
      expect(element).not.toBeNull();
      expect(body.contains(element)).toBe(false);
    }
    expect([...page.root.querySelectorAll('[id]')].filter((e) => !body.contains(e)).every((e) => e.id.startsWith('mr-'))).toBe(true);
    expect([...body.querySelectorAll('[id]')].every((e) => e.id.startsWith('zine-'))).toBe(true);
  });

  test('an author link aimed at a reader control is refused as content', async () => {
    const signed = await signEntry({ title: 'Aim', html: '<p><a href="#mr-full-fingerprint">fingerprint</a></p>' });
    const page = (open = await mount({ source: { kind: 'file', bytes: signed.file } }));
    expect((await page.settled()).kind).toBe('content-rejected');
    expect(page.root.querySelector('.mr-body')).toBeNull();
  });
});

describe("the publication's masthead", () => {
  test('is the mark as the link home and the name as plain text, with no index and no list of other editions', async () => {
    const signed = await signEntry({ title: 'Issue 3', sequence: 3, html: '<p>3</p>', publication: { title: 'Many' } });
    const page = (open = await mount({ source: { kind: 'url', url: signed.url } }));
    await page.settled();
    expect(page.text('.mr-masthead .mp-pub-name')).toBe('Many');
    const home = page.root.querySelector<HTMLAnchorElement>('.mr-masthead a.mp-pub-home')!;
    expect([home.getAttribute('href'), home.getAttribute('aria-label'), home.querySelector('.mr-mark') !== null]).toEqual(['https://manifest.page/', 'manifest.page home', true]);
    expect(page.root.querySelector('.mr-masthead button, .mr-masthead a:not(.mp-pub-home), .mp-pub-name a, .mr-all, dialog.mr-index')).toBeNull();
    expect(page.root.textContent).not.toMatch(/All editions|Issue 1|Issue 2|Not here/);
  });

  test('an unnamed publication shows its mark alone', async () => {
    const signed = await signEntry({ title: 'Only', html: '<p>1</p>', publication: { title: 'Untitled publication' } });
    const page = (open = await mount({ source: { kind: 'file', bytes: signed.file } }));
    await page.settled();
    expect(page.root.querySelector('.mr-masthead > a.mp-pub-home:only-child .mr-mark')).not.toBeNull();
    expect(page.root.querySelector('.mr-sheet .mp-pub-name')).toBeNull();
    expect(page.root.textContent).not.toContain('Untitled publication');
    expect(page.document.title).toBe('Only');
  });
});

describe('motion and loading', () => {
  test('the checking view is plain text with a busy state, and the stylesheets animate nothing', async () => {
    const page = (open = await mount());
    void page.reader.open({ kind: 'url', url: valid.url });
    expect(page.root.getAttribute('data-reader-state')).toBe('verifying');
    // One line, nothing from the edition, and no heading: the page has not decided what it is yet.
    expect(page.text('.mr-checking')).toBe('Checking');
    expect(page.root.querySelector('h1')).toBeNull();
    expect(page.root.querySelector('[aria-busy="true"]')).not.toBeNull();
    await page.settled();
    const css = await Bun.file(new URL('../src/reader.css', import.meta.url)).text();
    expect(css).not.toMatch(/@keyframes|animation\s*:|transition\s*:/);
  });
});

describe('the Print link', () => {
  const printOf = (page: Mounted, scope: string) => [...page.root.querySelectorAll<HTMLAnchorElement>(`${scope} a`)].filter((a) => a.textContent === 'Print').map((a) => a.getAttribute('href'));

  test('beside Download file, it opens /print with the fragment Copy link gives', async () => {
    const signed = await signEntry({ title: 'Two', sequence: 2, html: '<p>two</p>', publication: { title: 'Press' } });
    const copied: string[] = [];
    const page = (open = await mount({ source: { kind: 'url', url: signed.url }, clipboard: { writeText: async (text) => void copied.push(text) } }));
    await page.settled();
    await tick(50);
    button(page, 'Copy link').click();
    await tick(120);
    const fragment = copied[0]!.slice(copied[0]!.indexOf('#'));
    expect(fragment).toBe(signed.url.slice(signed.url.indexOf('#')));
    expect(printOf(page, '#mr-more-menu')).toEqual([`/print${fragment}`]);
  });
});

describe('dates', () => {
  test("an edition is dated in the reader's time zone, with the exact UTC instant in Details", async () => {
    // Signed at 02:30 UTC on the 21st: still the evening of the 20th in New York.
    const signed = await signEntry({ title: 'After midnight', html: '<p>late</p>', createdAt: '2026-11-21T02:30:00.000Z' });
    const page = (open = await mount({ source: { kind: 'file', bytes: signed.file }, dates: { locale: 'en-US', timeZone: 'America/New_York' } }));
    await page.settled();
    const time = page.root.querySelector('.mp-pub-dateline time')!;
    expect(time.textContent).toBe('November 20, 2026');
    expect(time.getAttribute('datetime')).toBe('2026-11-21T02:30:00.000Z');
    expect(page.text('dialog.mr-details')).toContain('Issue date2026-11-21 02:30:00 UTC');
  });
});

describe('a repeated title', () => {
  test('a plain heading that repeats the title is shown once; a heading with a link is kept', async () => {
    const spring = await signEntry({ title: 'Spring', html: '<h1 id="zine-spring">Spring</h1><p><a href="#zine-spring">top</a></p>' });
    const summer = await signEntry({ title: 'Summer', html: '<h1><a href="https://example.org/">Summer</a></h1><p>s</p>' });
    const page = (open = await mount({ source: { kind: 'file', bytes: spring.file } }));
    await page.settled();
    expect(page.root.querySelectorAll('.mr-body h1')).toHaveLength(0);
    const top = [...page.root.querySelectorAll<HTMLAnchorElement>('.mr-body a')].find((a) => a.textContent === 'top')!;
    top.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }) as unknown as Event);
    expect(page.document.activeElement).toBe(page.root.querySelector('.mr-title'));
    await page.reader.open({ kind: 'file', bytes: summer.file });
    expect(page.text('.mr-body h1')).toBe('Summer');
    expect(page.root.querySelector('.mr-body h1 a')).not.toBeNull();
  });
});
