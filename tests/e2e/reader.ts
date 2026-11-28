// Steps on the reader page that other end-to-end scripts share, so they do not copy its selectors.
// Each takes a tab from cdp.ts launch(). The reader page is the publication's own page once a link
// verifies; its controls sit in one menu, behind the More button that floats at the top right corner.
import type { Tab } from './cdp';

/** What the reader settled on: its state, and the announcement in its status region. */
export type Opened = { state: string; status: string };

const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const text = (tab: Tab, selector: string) => tab.evaluate<string>(`${q(selector)}?.textContent.replace(/\\s+/g, ' ').trim() ?? ''`);

/** The reader root's state: empty, verifying, verified, expired, rejected, content-rejected, or render-failed. */
export const readerState = (tab: Tab) => tab.evaluate<string>(`${q('.mr-reader')}?.dataset.readerState ?? ''`);

/** Waits until the reader has decided about whatever it is opening. */
export async function settled(tab: Tab, timeout = 15_000): Promise<Opened> {
  await tab.until(`(() => { const s = ${q('.mr-reader')}?.dataset.readerState; return s && s !== 'verifying'; })()`, 'the reader to settle', timeout);
  // The announcement is written a moment after the view.
  await tab.until(`${q('.mr-status')}?.textContent.trim() || !['verified', 'rejected', 'content-rejected', 'render-failed'].includes(${q('.mr-reader')}.dataset.readerState)`, 'the announcement', 2000).catch(() => {});
  return { state: await readerState(tab), status: await statusText(tab) };
}

/** Opens a reader link (or any reader address) and waits for the check to finish. */
export async function openLink(tab: Tab, link: string, timeout = 15_000): Promise<Opened> {
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.until(`location.href === 'about:blank'`, 'about:blank');
  await tab.send('Page.navigate', { url: link });
  await tab.until(`${q('.mr-reader')}?.dataset.readerState`, 'the reader to start', timeout);
  return settled(tab, timeout);
}

/** The status region's text: the spoken verification result, or the result of the last action. */
export const statusText = (tab: Tab) => text(tab, '.mr-status');

/** Waits for the status region to match. */
export const waitStatus = (tab: Tab, pattern: RegExp, what = `status ${pattern}`) => tab.until(`${pattern}.test(${q('.mr-status')}?.textContent ?? '')`, what, 15_000);

/** The edition's title (the page's h1), its body text, and the publication's name in the masthead ('' when it has none). */
export const editionTitle = (tab: Tab) => text(tab, 'h1.mr-title');
export const editionText = (tab: Tab) => text(tab, '.mr-body');
export const publicationName = (tab: Tab) => text(tab, '.mr-masthead .mp-pub-name');

/** The closing line, for example "Signature valid·aedd 3890 8942", and the short fingerprint alone. */
export const signatureLine = (tab: Tab) => text(tab, '.mr-verdict');
export const shortFingerprint = (tab: Tab) => text(tab, '.mr-verdict .mr-fingerprint');

/** Opens Details from the closing line and returns its text. Close it with Escape. */
export async function openDetails(tab: Tab): Promise<string> {
  await tab.evaluate(`${q('.mr-verdict .mr-fingerprint')}.click()`);
  await tab.until(`${q('dialog.mr-details')}?.open`, 'Details');
  return text(tab, 'dialog.mr-details');
}

export type Control = 'Copy link' | 'Download file' | 'Print' | 'Display';

/**
 * Uses one of the reader's controls the way a person does: the floating "More" button, then the menu
 * item.
 */
export async function useControl(tab: Tab, label: Control): Promise<void> {
  await tab.evaluate(`${q('.mr-actions [aria-label="More"]')}.click()`);
  await tab.until(`${q('#mr-more-menu')}?.matches(':popover-open')`, 'the More menu');
  await tab.evaluate(`[...document.querySelectorAll('#mr-more-menu .mp-menu-item')].find((e) => e.textContent.trim() === ${JSON.stringify(label)}).click()`);
}

/** The Print address the reader offers for the edition shown, or null when the edition is too large for a link. */
export const printHref = (tab: Tab) => tab.evaluate<string | null>(`${q('#mr-more-menu a[href^="/print"]')}?.getAttribute('href') ?? null`);
