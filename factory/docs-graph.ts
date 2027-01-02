// The link graph of the public documents: where each link on a product screen lands, whether that
// place answers the question or sends the reader on, and which pages repeat each other.
//
//   bun factory/docs-graph.ts            the report; exits 1 on a dead link or an unexplained hop
//   bun factory/docs-graph.ts --words    only the word count of each page
//
// It reads the Markdown files and the tree, so it needs no server and no build.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DOCS_INDEX, DOCUMENT_PATHS, DOC_PATHS } from '../apps/web/src/docs/tree';

const ROOT = join(import.meta.dir, '..');
const DOCS_DIR = join(ROOT, 'apps/web/src/docs');

/** A section that holds fewer words of its own than this, and a link to another page, sends the reader on. */
const OWN_WORDS = 40;
const SHORT_PAGE = 120;

/**
 * Places that link on by design. Each needs a reason a reader would accept. Keep this list short:
 * a page that lands here for any other reason should be rewritten to hold its answer.
 */
const BY_DESIGN: Record<string, string> = {
  '/docs': 'the list of pages; every link to it is labelled Docs',
  '/': 'the home page; its one action opens Studio',
};

/** Source files that name a docs path to route or store it, not to link a person to it. */
const NOT_LINKS = [/^apps\/web\/src\/docs\//, /^apps\/web\/src\/sw\//, /^apps\/web\/src\/surfaces\.ts$/, /^apps\/web\/src\/middleware\.ts$/, /^apps\/web\/src\/pages\//];

/** Documents made in code. Their links to other pages are read from the generator's source. */
const GENERATED: Record<string, string[]> = { '/docs/api': ['apps/web/src/docs/api.ts', 'apps/web/src/docs/operations.ts'] };

interface Section {
  id: string;
  level: number;
  text: string;
}
interface Page {
  path: string;
  title: string;
  file: string;
  body: string;
  sections: Section[];
  generated: boolean;
}
interface Link {
  from: string;
  where: string;
  path: string;
  hash: string;
}

/** The id Astro gives a heading (github-slugger): lowercase, punctuation dropped, spaces to hyphens. */
const slug = (heading: string) =>
  heading
    .replace(/[`*_]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

const withoutCode = (markdown: string) => markdown.replace(/^```[\s\S]*?^```/gm, '').replace(/<!--[\s\S]*?-->/g, '');
const prose = (markdown: string) =>
  withoutCode(markdown)
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/^#+\s/gm, '')
    .replace(/[`*_>|[\]]/g, ' ');
const words = (markdown: string) => prose(markdown).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
const linksIn = (markdown: string) => [...withoutCode(markdown).matchAll(/\]\((\/[^)\s#]*)(#[^)\s]*)?\)/g)].map((match) => ({ path: match[1]!.length > 1 ? match[1]!.replace(/\/$/, '') : '/', hash: match[2] ?? '' }));

function loadPage(file: string): Page | null {
  const source = readFileSync(join(DOCS_DIR, file), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!front) return null;
  const path = /^path:\s*(\S+)/m.exec(front[1]!)?.[1];
  if (!path || path === 'null') return null;
  const body = source.slice(front[0].length);
  const sections: Section[] = [];
  const lines = body.split('\n');
  let fenced = false;
  lines.forEach((line, index) => {
    if (line.startsWith('```')) fenced = !fenced;
    const heading = fenced ? null : /^(#+)\s+(.*)$/.exec(line);
    if (!heading) return;
    const level = heading[1]!.length;
    let end = lines.length;
    for (let next = index + 1; next < lines.length; next++) {
      const later = /^(#+)\s/.exec(lines[next]!);
      if (later && later[1]!.length <= level) {
        end = next;
        break;
      }
    }
    sections.push({ id: slug(heading[2]!), level, text: lines.slice(index + 1, end).join('\n') });
  });
  return { path, title: /^title:\s*(.*)$/m.exec(front[1]!)?.[1] ?? path, file: `apps/web/src/docs/${file}`, body, sections, generated: false };
}

const pages = new Map<string, Page>();
for (const file of readdirSync(DOCS_DIR).filter((name) => name.endsWith('.md'))) {
  const page = loadPage(file);
  if (page) pages.set(page.path, page);
}
for (const [path, sources] of Object.entries(GENERATED)) {
  const body = sources.flatMap((source) => [...readFileSync(join(ROOT, source), 'utf8').matchAll(/["'`(](\/docs\/[a-z-]+)(#[a-z-]+)?(?=["'`)])/g)].map((match) => `[x](${match[1]}${match[2] ?? ''})`)).join('\n');
  pages.set(path, { path, title: path, file: sources[0]!, body, sections: [], generated: true });
}
pages.set(DOCS_INDEX, { path: DOCS_INDEX, title: 'Documentation', file: 'apps/web/src/docs/tree.ts', body: DOC_PATHS.map((path) => `[x](${path})`).join('\n'), sections: [], generated: true });

let failures = 0;
const fail = (line: string) => {
  failures++;
  console.log(`FAIL ${line}`);
};

for (const path of DOCUMENT_PATHS) if (!pages.has(path)) fail(`${path} is in the tree and has no document`);
for (const path of pages.keys()) if (!DOCUMENT_PATHS.includes(path)) fail(`${path} has a document and is not in the tree`);

if (process.argv.includes('--words')) {
  let total = 0;
  for (const path of DOCUMENT_PATHS) {
    const page = pages.get(path);
    if (!page || page.generated) continue;
    total += words(page.body);
    console.log(`${String(words(page.body)).padStart(6)}  ${path}`);
  }
  console.log(`${String(total).padStart(6)}  total, ${DOCUMENT_PATHS.length} pages (${[...pages.values()].filter((page) => page.generated).map((page) => page.path).join(' and ')} are made in code and not counted)`);
  process.exit(failures ? 1 : 0);
}

// ---- Links from the product's screens ----------------------------------------------------------

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|svelte|astro|mjs)$/.test(name) && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

const SITE_PATH = String.raw`(docs(?:\/[a-z-]+)?|about|privacy|contact)(#[a-z0-9-]+)?`;
/** `'/docs'`, `${origin}/docs`, `${home}about#x` (no slash of its own) and `manifest.page/docs/x` inside a sentence. */
const PRODUCT_LINK = new RegExp(String.raw`(?:["'\`}]\/|\}|manifest\.page\/)${SITE_PATH}(?![\w/-]|\.[a-z])`, 'g');

const productLinks: Link[] = [];
const roots = ['apps/web/src', ...readdirSync(join(ROOT, 'packages')).map((name) => `packages/${name}/src`)];
for (const root of roots) {
  let files: string[];
  try {
    files = sourceFiles(join(ROOT, root));
  } catch {
    continue;
  }
  for (const full of files) {
    const file = relative(ROOT, full);
    if (NOT_LINKS.some((pattern) => pattern.test(file))) continue;
    readFileSync(full, 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (/^\s*(import|export)\b.*\bfrom\b/.test(line)) return;
        for (const match of line.matchAll(PRODUCT_LINK)) productLinks.push({ from: `${file}:${index + 1}`, where: line.trim().slice(0, 110), path: `/${match[1]}`, hash: match[2] ?? '' });
      });
  }
}

// ---- What a link lands on ----------------------------------------------------------------------

interface Landing {
  exists: boolean;
  /** Words outside the sentences and list items that hold a link to another page. */
  own: number;
  onward: { path: string; hash: string }[];
  hop: boolean;
}

function landing(path: string, hash: string): Landing {
  const page = pages.get(path);
  if (!page) return { exists: false, own: 0, onward: [], hop: false };
  let text = page.body;
  if (hash) {
    // A page made in code has its headings only when served; tests/e2e/docs-links.ts checks those.
    if (page.generated) return { exists: true, own: OWN_WORDS, onward: [], hop: false };
    const section = page.sections.find((candidate) => candidate.id === hash.slice(1));
    if (!section) return { exists: false, own: 0, onward: [], hop: false };
    text = section.text;
  }
  const onward = linksIn(text).filter((link) => link.path !== path && pages.has(link.path));
  const own = words(
    withoutCode(text)
      .split(/\n|(?<=[.!?])\s+/)
      .filter((piece) => !/\]\(\//.test(piece))
      .join('\n'),
  );
  return { exists: true, own, onward, hop: page.generated ? path === DOCS_INDEX : onward.length > 0 && own < OWN_WORDS };
}

const name = (link: { path: string; hash: string }) => link.path + link.hash;
const reasonFor = (link: { path: string; hash: string }) => (link.hash ? undefined : BY_DESIGN[link.path]);

console.log('# Product links\n');
const seenChains = new Set<string>();
const chains: string[] = [];
const byDesign = new Set<string>();
function follow(trail: string[], link: { path: string; hash: string }, depth: number) {
  const at = landing(link.path, link.hash);
  if (!at.hop || depth > 3) return;
  const reason = reasonFor(link);
  if (reason) {
    byDesign.add(`${name(link)} -> any of ${at.onward.length} pages   (by design: ${reason})`);
    return;
  }
  for (const next of at.onward) {
    const chain = [...trail, name(next)];
    if (trail.includes(name(next))) continue;
    const line = chain.join(' -> ');
    if (!seenChains.has(line)) {
      seenChains.add(line);
      chains.push(line);
      failures++;
    }
    follow(chain, next, depth + 1);
  }
}

for (const link of productLinks) {
  const at = landing(link.path, link.hash);
  const reason = reasonFor(link);
  const verdict = !at.exists ? 'DEAD' : !at.hop ? `answers (${at.own} words of its own)` : reason ? `links on, by design: ${reason}` : `LINKS ON (${at.own} words of its own, then ${at.onward.map(name).join(', ')})`;
  console.log(`${link.from}\n    ${name(link)}  ${verdict}`);
  if (!at.exists) fail(`${link.from} links to ${name(link)}, which does not exist`);
  else if (at.hop && !reason) fail(`${link.from} lands on ${name(link)}, which mainly links on`);
  follow([`[${link.from.replace(/^.*\//, '')}]`, name(link)], link, 1);
}

// ---- Links between pages -----------------------------------------------------------------------

const inbound = new Map<string, Set<string>>();
for (const page of pages.values()) {
  if (page.path === DOCS_INDEX) continue;
  for (const link of linksIn(page.body)) {
    if (!pages.has(link.path)) {
      if (!/^\/(schemas|read|llms\.txt|skill\.md|sitemap\.xml|robots\.txt|docs\/operations\.json)/.test(link.path)) fail(`${page.path} links to ${name(link)}, which is not a document`);
      continue;
    }
    const at = landing(link.path, link.hash);
    if (!at.exists) fail(`${page.path} links to ${name(link)}, which has no such heading`);
    if (link.path !== page.path) {
      if (!inbound.has(link.path)) inbound.set(link.path, new Set());
      inbound.get(link.path)!.add(page.path);
      follow([page.path, name(link)], link, 1);
    }
  }
}
for (const link of productLinks) {
  if (!inbound.has(link.path)) inbound.set(link.path, new Set());
  inbound.get(link.path)!.add('a product screen');
}

console.log('\n# Chains of two or more hops\n');
console.log(chains.length ? chains.join('\n') : 'none');
for (const line of byDesign) console.log(line);

console.log('\n# Pages that mainly link on\n');
const hops = [...pages.values()].filter((page) => landing(page.path, '').hop);
console.log(hops.length ? hops.map((page) => `${page.path}  ${landing(page.path, '').own} words of its own${BY_DESIGN[page.path] ? `   (by design: ${BY_DESIGN[page.path]})` : ''}`).join('\n') : 'none');

console.log(`\n# Pages under ${SHORT_PAGE} words\n`);
const short = [...pages.values()].filter((page) => !page.generated && page.path !== '/' && words(page.body) < SHORT_PAGE);
console.log(short.length ? short.map((page) => `${String(words(page.body)).padStart(4)}  ${page.path}`).join('\n') : 'none');

console.log('\n# Pages nothing links to (the docs list and the navigation aside)\n');
const orphans = DOCUMENT_PATHS.filter((path) => path !== '/' && !inbound.get(path)?.size);
console.log(orphans.length ? orphans.join('\n') : 'none');

// ---- Pages that say the same thing -------------------------------------------------------------

const sentences = (page: Page) =>
  new Set(
    prose(page.body)
      .split(/\n|(?<=[.!?:])\s+/)
      .map((piece) => piece.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim())
      .filter((piece) => piece.split(' ').length >= 5),
  );
const grams = (page: Page) => {
  const list = prose(page.body).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (let index = 0; index + 4 <= list.length; index++) out.add(list.slice(index, index + 4).join(' '));
  return out;
};
const written = [...pages.values()].filter((page) => !page.generated);
const overlaps: { a: string; b: string; share: number; same: string[] }[] = [];
for (let i = 0; i < written.length; i++) {
  for (let j = i + 1; j < written.length; j++) {
    const [a, b] = [written[i]!, written[j]!];
    const [ga, gb] = [grams(a), grams(b)];
    const common = [...ga].filter((gram) => gb.has(gram)).length;
    const share = common / Math.max(1, Math.min(ga.size, gb.size));
    const sb = sentences(b);
    const same = [...sentences(a)].filter((sentence) => sb.has(sentence));
    if (share >= 0.08 || same.length >= 2) overlaps.push({ a: a.path, b: b.path, share, same });
  }
}
overlaps.sort((x, y) => y.share - x.share);
console.log('\n# Pages that repeat each other (share of the shorter page\'s four-word runs found in the other)\n');
console.log(overlaps.length ? overlaps.map((pair) => `${(pair.share * 100).toFixed(0).padStart(3)}%  ${pair.a}  and  ${pair.b}${pair.same.length ? `\n        same sentence: ${pair.same.slice(0, 3).map((sentence) => `"${sentence}"`).join('; ')}` : ''}`).join('\n') : 'none');

console.log(`\n${DOCUMENT_PATHS.length} pages, ${productLinks.length} product links, ${chains.length} chains, ${failures} problems`);
process.exit(failures ? 1 : 0);
