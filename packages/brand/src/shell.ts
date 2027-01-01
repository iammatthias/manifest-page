import { createLockup, type Surface } from './lockup';

/**
 * The page shell's class names, the one source for the Astro layouts (which write the markup) and
 * the helpers below (which build the same markup in the DOM). shell.css styles them.
 *
 * <header class="mp-shell-header" [data-back]>
 *   <div class="mp-shell-inner">
 *     <div class="mp-shell-start"> [Back control] <a class="mp-lockup">…</a> </div>
 *     <div class="mp-shell-end"> the page's controls </div>
 *   </div>
 * </header>
 * … <main class="mp-shell-main"> …
 * <footer class="mp-shell-footer"><div class="mp-shell-inner"><nav class="mp-shell-links">…</nav></div></footer>
 *
 * `data-back` on the header says its left slot starts with a Back control (the lockup then drops its words
 * on a phone). The body of a page that scrolls takes `mp-shell-page`, so the footer rests at the bottom.
 */
export const SHELL = {
  page: 'mp-shell-page',
  header: 'mp-shell-header',
  inner: 'mp-shell-inner',
  start: 'mp-shell-start',
  end: 'mp-shell-end',
  nav: 'mp-shell-nav',
  menu: 'mp-shell-menu',
  main: 'mp-shell-main',
  footer: 'mp-shell-footer',
  links: 'mp-shell-links',
} as const;

/** The lockup link's name where its words are hidden. */
export const LOCKUP_LABEL = 'manifest.page';

export type ShellLink = { label: string; href: string };

export type ShellHeaderOptions = {
  /** The reader origin's home: where the lockup goes. */
  home: string;
  /** The label after the wordmark, "Studio" on Studio. */
  surface?: Surface | undefined;
  /** A way back, first in the left slot. */
  back?: HTMLElement | null;
  /** The page's controls, in the right slot. */
  end?: Array<Node | null | undefined>;
};

export type ShellHeader = { header: HTMLElement; start: HTMLElement; end: HTMLElement; lockup: HTMLElement };

const div = (doc: Document, className: string) => {
  const element = doc.createElement('div');
  element.className = className;
  return element;
};

/** The header, built in the DOM. Astro pages write the same markup (see SHELL). */
export function createShellHeader(doc: Document, { home, surface, back, end = [] }: ShellHeaderOptions): ShellHeader {
  const header = doc.createElement('header');
  header.className = SHELL.header;
  const inner = div(doc, SHELL.inner);
  const start = div(doc, SHELL.start);
  const right = div(doc, SHELL.end);
  const lockup = createLockup(doc, { href: home, ...(surface ? { surface } : {}) });
  lockup.setAttribute('aria-label', LOCKUP_LABEL);
  if (back) {
    header.setAttribute('data-back', '');
    start.append(back);
  }
  start.append(lockup);
  for (const node of end) if (node) right.append(node);
  inner.append(start, right);
  header.append(inner);
  return { header, start, end: right, lockup };
}

/** A row of text links for the right slot, such as Docs and Studio. */
export function createShellNav(doc: Document, links: readonly ShellLink[], label = 'Primary'): HTMLElement {
  const nav = doc.createElement('nav');
  nav.className = SHELL.nav;
  nav.setAttribute('aria-label', label);
  for (const link of links) {
    const a = doc.createElement('a');
    a.setAttribute('href', link.href);
    a.textContent = link.label;
    nav.append(a);
  }
  return nav;
}

/** The footer: the same links on every page that has one. */
export function createShellFooter(doc: Document, links: readonly ShellLink[]): HTMLElement {
  const footer = doc.createElement('footer');
  footer.className = SHELL.footer;
  const inner = div(doc, SHELL.inner);
  const nav = doc.createElement('nav');
  nav.className = SHELL.links;
  nav.setAttribute('aria-label', 'Site');
  for (const link of links) {
    const a = doc.createElement('a');
    a.setAttribute('href', link.href);
    a.textContent = link.label;
    nav.append(a);
  }
  inner.append(nav);
  footer.append(inner);
  return footer;
}
