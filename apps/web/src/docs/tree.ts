/**
 * The page tree of the public documents, as plain data. The route gate, the service worker's
 * stored pages, the navigation, the /docs index, llms.txt, the sitemap and the tests all read this
 * list, so a page is added in one place. Save the page's Markdown file before adding its path
 * here: the registry throws for a path with no document. factory/reference/docs-map.md says why
 * the tree has this shape, and `bun factory/docs-graph.ts` checks that no link lands on a page that
 * only sends the reader on.
 *
 * This module imports nothing, so the service worker bundle and the tests can load it.
 */
export type GroupId = 'guides' | 'concepts' | 'reference' | 'site';

export interface DocGroup {
  id: GroupId;
  label: string;
  paths: readonly string[];
}

export const DOCS_INDEX = '/docs';

export const DOC_GROUPS: readonly DocGroup[] = [
  {
    id: 'guides',
    label: 'Guides',
    paths: ['/docs/publish', '/docs/images', '/docs/publications', '/docs/devices', '/docs/passkeys', '/docs/read', '/docs/agents'],
  },
  {
    id: 'concepts',
    label: 'Concepts',
    paths: ['/docs/links', '/docs/signatures', '/privacy'],
  },
  {
    id: 'reference',
    label: 'Reference',
    paths: ['/docs/format', '/docs/limits', '/docs/errors', '/docs/sdk', '/docs/api', '/docs/site'],
  },
  {
    id: 'site',
    label: 'Site',
    paths: ['/about', '/contact'],
  },
];

/** Every page in the docs tree, in navigation order. */
export const DOC_PATHS: readonly string[] = DOC_GROUPS.flatMap((group) => group.paths);

/** Every public document, in sitemap order: home, the docs index, then the tree. */
export const DOCUMENT_PATHS: readonly string[] = ['/', DOCS_INDEX, ...DOC_PATHS];

export const groupOf = (path: string): DocGroup | undefined => DOC_GROUPS.find((group) => group.paths.includes(path));
