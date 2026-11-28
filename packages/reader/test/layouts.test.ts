// SOFTWARE-KEY FIXTURES (test/support/entry.ts): how the reader builds the page for each layout.
import { afterEach, describe, expect, test } from 'bun:test';
import { LAYOUT_ORDER, type Layout } from '@manifest/content/reader';
import { mount, type Mounted } from './support/dom';
import { signEntry } from './support/entry';

let open: Mounted | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

const LONG = Array.from({ length: 130 }, (_, i) => `word${i}`).join(' ');
const HTML = `<p>${LONG}</p><p>Second.</p><h2 id="zine-part">Part</h2><p>Third.</p><ul><li>Item</li></ul><h2 id="zine-end">End</h2><p>Last.</p>`;

async function sheetFor(branding: { layout: Layout; palette?: string; accent?: string; publisherMark?: boolean }, title = 'Crossings', html = HTML) {
  const signed = await signEntry({ title, html, publication: { title: 'Harbour Notes', branding: branding as never } });
  const page = (open = await mount({ source: { kind: 'url', url: signed.url } }));
  await page.settled();
  expect(page.reader.state.kind).toBe('verified');
  return page.root.querySelector<HTMLElement>('.mr-sheet')!;
}
const classes = (parent: Element) => [...parent.children].map((child) => child.className.split(' ')[0] || child.tagName.toLowerCase());
const reading = (sheet: Element) => [...sheet.querySelectorAll('.mp-pub-body :is(p, h2, li)')].map((el) => el.textContent!.slice(0, 6));

describe('the page of each layout', () => {
  test.each(LAYOUT_ORDER.filter((layout) => layout !== 'letter' && layout !== 'broadsheet'))('%s: a head of masthead, dateline and title, then the body as written', async (layout) => {
    const sheet = await sheetFor({ layout });
    expect(sheet.getAttribute('data-layout')).toBe(layout);
    expect(classes(sheet.querySelector('.mp-pub-page')!).slice(0, 3)).toEqual(['mp-pub-head', 'mp-pub-body', 'mp-pub-closing']);
    expect(classes(sheet.querySelector('.mp-pub-head')!)).toEqual(['mp-pub-masthead', 'mp-pub-dateline', 'mp-pub-title']);
    expect(sheet.querySelector('.mp-pub-run, .mp-pub-signoff')).toBeNull();
    expect(sheet.querySelector('.mp-pub-number')!.textContent).toBe('No. 1');
    expect(classes(sheet.querySelector('.mp-pub-body')!)).toEqual(['p', 'p', 'h2', 'p', 'ul', 'h2', 'p']);
  });

  test.each(LAYOUT_ORDER)('%s: the mark is the one link to the reader home in its masthead or sign-off, and turning the mark off leaves none', async (layout) => {
    const sheet = await sheetFor({ layout });
    const part = layout === 'letter' ? '.mp-pub-signoff' : '.mp-pub-masthead';
    const links = [...sheet.querySelectorAll<HTMLAnchorElement>(`${part} a`)];
    expect(links.map((a) => [a.className, a.getAttribute('href'), a.getAttribute('aria-label'), a.querySelector('svg.mp-mark') !== null])).toEqual([['mp-pub-home', 'https://manifest.page/', 'manifest.page home', true]]);
    await open?.close();
    const plain = await sheetFor({ layout, publisherMark: false });
    expect(plain.querySelector('a.mp-pub-home')).toBeNull();
    expect(plain.querySelector<HTMLAnchorElement>('.mp-published-with a')!.getAttribute('href')).toBe('https://manifest.page/');
  });

  test('letter: no masthead; the name is signed after the text, and the page is still named by its title', async () => {
    const sheet = await sheetFor({ layout: 'letter' });
    expect(classes(sheet.querySelector('.mp-pub-head')!)).toEqual(['mp-pub-dateline', 'mp-pub-title']);
    expect(classes(sheet.querySelector('.mp-pub-page')!).slice(0, 4)).toEqual(['mp-pub-head', 'mp-pub-body', 'mp-pub-signoff', 'mp-pub-closing']);
    expect(sheet.querySelector('.mp-pub-signoff .mp-pub-name')!.textContent).toBe('Harbour Notes');
    expect(sheet.querySelector('.mp-pub-signoff svg.mp-mark')).not.toBeNull();
    expect(sheet.getAttribute('aria-labelledby')).toBe('mr-title');
    expect(sheet.ownerDocument.title).toContain('Harbour Notes');
  });

  test('letter with the mark turned off signs the name alone', async () => {
    const sheet = await sheetFor({ layout: 'letter', publisherMark: false });
    expect(sheet.querySelector('.mp-pub-signoff svg')).toBeNull();
    expect(sheet.querySelector('.mp-pub-signoff .mp-pub-name')).not.toBeNull();
  });

  test('broadsheet: the blocks between headings are grouped into runs, in reading order', async () => {
    const plain = reading(await sheetFor({ layout: 'column' }));
    await open?.close();
    const sheet = await sheetFor({ layout: 'broadsheet' });
    expect(classes(sheet.querySelector('.mp-pub-body')!)).toEqual(['mp-pub-run', 'h2', 'mp-pub-run', 'h2', 'mp-pub-run']);
    expect(reading(sheet)).toEqual(plain);
    expect(sheet.hasAttribute('data-short')).toBe(false);
  });

  test('a short entry and a long title are marked for the stylesheet', async () => {
    const sheet = await sheetFor({ layout: 'broadsheet' }, 'The last ferry of the season leaves at twenty to four, and nine of us are on it', '<p>Only a few words here.</p>');
    expect([sheet.getAttribute('data-title'), sheet.hasAttribute('data-short')]).toEqual(['long', true]);
  });

  test('a ground that is its own colour is shown as signed, with the accent in a shade that reads on it', async () => {
    const sheet = await sheetFor({ layout: 'cover', palette: '#1B1413', accent: '#8C3B2E' });
    expect([sheet.getAttribute('data-palette'), sheet.getAttribute('data-theme'), sheet.style.getPropertyValue('--look-bg')]).toEqual(['own', 'dark', '#1B1413']);
    expect(sheet.style.getPropertyValue('--look-accent')).not.toBe('#8C3B2E');
    expect(sheet.style.getPropertyValue('--look-fill')).toBe('#8C3B2E');
  });
});
