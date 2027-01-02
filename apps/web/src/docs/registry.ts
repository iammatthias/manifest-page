/**
 * The public documents of the reader host. Each is one Markdown file in this folder; its HTML page
 * and its `text/markdown` representation are both made from that file, so they cannot drift.
 */
import type { MarkdownInstance } from 'astro';
import type { Surface } from '../surfaces';
import { API_REFERENCE, operationsTable } from './api';
import { toHtml, toMarkdown, type Block } from './blocks';
import { DOC_GROUPS, DOCS_INDEX, DOCUMENT_PATHS, groupOf, type DocGroup } from './tree';

export interface Action {
  label: string;
  surface: Surface;
  path: string;
}

interface Frontmatter {
  title: string;
  description: string;
  /** The canonical path, or null for the 404 document. */
  path: string | null;
  /** A shorter label for the navigation, when the title is long. */
  nav?: string;
  actions?: Action[];
}

export interface PublicDocument {
  path: string | null;
  title: string;
  description: string;
  nav: string;
  /** `docs` for the docs index and the pages under it. The site footer lists the others. */
  section: 'docs' | null;
  /** The group of the docs tree this page belongs to, which gives it the docs navigation. */
  group: DocGroup | null;
  actions: readonly Action[];
  /** The Markdown body, without frontmatter and without the title. */
  body: string;
  html(): Promise<string>;
}

/** Where a path sits: its group in the docs tree, and whether it is under /docs. */
const placeOf = (path: string | null): Pick<PublicDocument, 'section' | 'group'> => ({
  section: path !== null && (path === DOCS_INDEX || path.startsWith(`${DOCS_INDEX}/`)) ? 'docs' : null,
  group: (path !== null && groupOf(path)) || null,
});

const modules = import.meta.glob<MarkdownInstance<Frontmatter>>('./*.md', { eager: true });

function load(file: string, module: MarkdownInstance<Frontmatter>): PublicDocument {
  const { title, description, path, nav, actions = [] } = module.frontmatter;
  if (typeof title !== 'string' || typeof description !== 'string' || (path !== null && typeof path !== 'string')) {
    throw new Error(`${file} needs title, description and path in its frontmatter`);
  }
  return {
    path,
    title,
    description,
    nav: nav ?? title,
    ...placeOf(path),
    actions,
    body: module.rawContent().trim(),
    html: () => module.compiledContent(),
  };
}

/** A Markdown document may hold this marker where the generated operations table goes. */
const OPERATIONS_TABLE = '<!-- operations-table -->';

function withGenerated(document: PublicDocument): PublicDocument {
  if (!document.body.includes(OPERATIONS_TABLE)) return document;
  const table = operationsTable();
  return {
    ...document,
    body: document.body.replace(OPERATIONS_TABLE, table.markdown),
    html: async () => (await document.html()).replace(OPERATIONS_TABLE, table.html),
  };
}

/** Documents made from code rather than a Markdown file. */
const GENERATED: PublicDocument[] = [
  {
    path: '/docs/api',
    title: 'Operation reference',
    description: 'Every operation: what it does, where it runs, what it asks of a person, its params and result, and a recorded example.',
    nav: 'Operation reference',
    ...placeOf('/docs/api'),
    actions: [],
    body: API_REFERENCE.markdown,
    html: async () => API_REFERENCE.html,
  },
];

const pages = [...Object.entries(modules).map(([file, module]) => withGenerated(load(file, module))), ...GENERATED];

/** The /docs index: every page of the tree with its description, grouped by kind. Made from the tree, so it cannot miss a page. */
function docsIndex(): PublicDocument {
  /** `gap`: what stands between a page's name and its description. The page sets them on two lines. */
  const list = (gap: string) => DOC_GROUPS.flatMap((group): Block[] => [
    { kind: 'heading', level: 2, text: group.label, id: group.id },
    {
      kind: 'list',
      items: group.paths.map((path) => {
        const page = pages.find((candidate) => candidate.path === path);
        if (!page) throw new Error(`No Markdown document has path ${path}`);
        return [{ link: page.title, href: path }, `${gap}${page.description}`];
      }),
    },
  ]);
  const html = toHtml(list(' '));
  return {
    path: DOCS_INDEX,
    title: 'Documentation',
    description: 'Publish with Studio, open what you were sent, use the command line, and check the format.',
    nav: 'Documentation',
    ...placeOf(DOCS_INDEX),
    actions: [],
    body: toMarkdown(list('. ')),
    html: async () => html,
  };
}

const loaded = [...pages, docsIndex()];

/** Every public document, in the order of the tree (tree.ts). */
export const DOCUMENTS: readonly PublicDocument[] = DOCUMENT_PATHS.map((path) => {
  const document = loaded.find((candidate) => candidate.path === path);
  if (!document) throw new Error(`No Markdown document has path ${path}`);
  return document;
});

const notFound = loaded.find((candidate) => candidate.path === null);
if (!notFound) throw new Error('No Markdown document is the 404 page');
export const NOT_FOUND: PublicDocument = notFound;

export function documentFor(pathname: string): PublicDocument | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
  return DOCUMENTS.find((document) => document.path === path);
}

/** The docs tree with its documents: what the navigation, the /docs index and llms.txt list. */
export const TREE: readonly { group: DocGroup; documents: readonly PublicDocument[] }[] = DOC_GROUPS.map((group) => ({
  group,
  documents: DOCUMENTS.filter((document) => document.group === group),
})).filter((entry) => entry.documents.length > 0);

/** The pages before and after `document` in its group, for the links under the text. */
export function neighbours(document: PublicDocument): { previous: PublicDocument | null; next: PublicDocument | null } {
  const siblings = TREE.find((entry) => entry.group === document.group)?.documents ?? [];
  const index = siblings.indexOf(document);
  return { previous: siblings[index - 1] ?? null, next: index < 0 ? null : (siblings[index + 1] ?? null) };
}

export type Origins = Record<Surface, string>;

export const actionHref = (action: Action, origins: Origins) => new URL(action.path, origins[action.surface]).href;

/** The `text/markdown` representation: the title, the description as the lead, the actions, then the body. */
export function markdownOf(document: PublicDocument, origins: Origins): string {
  const actions = document.actions.map((action) => `- [${action.label}](${actionHref(action, origins)})`).join('\n');
  return [`# ${document.title}`, document.description, actions, document.body].filter(Boolean).join('\n\n') + '\n';
}
