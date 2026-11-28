/**
 * The footer's links, the same on every page that has a footer (the public pages, the reader's site
 * views, Studio's gate and home). Labels are the pages' own titles; public.test.ts checks that each
 * label is its page's h1. Paths are on the reader origin.
 */
export const FOOTER_LINKS: ReadonlyArray<{ label: string; path: string }> = [
  { label: 'Docs', path: '/docs' },
  { label: 'About', path: '/about' },
  { label: 'Privacy', path: '/privacy' },
  { label: 'Contact', path: '/contact' },
];

/** The footer's links with a reader origin in front, ready for `createShellFooter`. */
export const footerLinksFor = (readerOrigin: string) => FOOTER_LINKS.map((link) => ({ label: link.label, href: readerOrigin + link.path }));
