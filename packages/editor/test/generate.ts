import type { Mark, Node } from 'prosemirror-model';
import { schema } from '../src/markdown/schema';

const { nodes, marks } = schema;
export const HASH = 'InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0';

/** A small seeded generator, so a failure names a seed that reproduces it. */
export function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)]!;
  const chance = (p: number) => next() < p;
  return { int, pick, chance };
}
export type Random = ReturnType<typeof random>;

const PUNCTUATION = [...'!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'];
const WORDS = ['dawn', 'field', 'Café', 'שלום', '中文', '☕', 'x', 'a1', 'long-word', '10:30', 'Re:Zero', '$5', 'www.example.com'];
const URLS = ['https://example.com', 'https://example.com/a_(b)', 'https://example.com/a b', 'mailto:a@b.example', '#zine-notes', 'https://例え.jp/パス'];

function words(r: Random, count = 1 + r.int(4)): string {
  return Array.from({ length: count }, () => (r.chance(0.25) ? r.pick(PUNCTUATION) : r.pick(WORDS))).join(r.chance(0.8) ? ' ' : '');
}

/** Markdown a writer might type, within the CommonMark the dialect reads. */
function sourceInline(r: Random, depth: number): string {
  const parts: string[] = [];
  for (let i = 1 + r.int(5); i > 0; i--) {
    const roll = r.int(depth > 2 ? 4 : 15);
    if (roll < 3) parts.push(words(r));
    else if (roll === 3) parts.push(r.pick(['&amp;', '&#32;', '&copy;', '\\*', '\\_', '\\[', '\\`', '\\\\', '&#42;']));
    else if (roll === 4) parts.push(r.pick(['*', '_', '**', '***']));
    else if (roll === 5) parts.push(`*${sourceInline(r, depth + 1)}*`);
    else if (roll === 6) parts.push(`_${sourceInline(r, depth + 1)}_`);
    else if (roll === 7) parts.push(`**${sourceInline(r, depth + 1)}**`);
    else if (roll === 8) parts.push(`__${sourceInline(r, depth + 1)}__`);
    else if (roll === 9) parts.push(r.pick(['`code`', '`` a`b ``', '` `', '`*x*`']));
    else if (roll === 10) parts.push(`[${sourceInline(r, depth + 1)}](${r.pick(['https://example.com', '<https://example.com/a b>', 'https://example.com/a_(b) "T"'])})`);
    else if (roll === 11) parts.push(r.pick(['<https://a.example>', '<a@b.example>', `![alt *x*](asset:${HASH})`, '[ref]', '[Ref][r]']));
    else if (roll === 12) parts.push(r.pick(['  \n', '\\\n', '\n', ' \\\n', '\t\\\n', '\\\n ', ' \n ', '\\\n\\\n']));
    else parts.push(r.pick([' ', '', '\t']));
  }
  return parts.join('');
}

export function sourceBlocks(r: Random, depth: number): string {
  const blocks: string[] = [];
  for (let i = 1 + r.int(4); i > 0; i--) {
    const line = () => sourceInline(r, 0).replace(/\n/g, ' ');
    const roll = r.int(depth > 1 ? 6 : 12);
    if (roll < 3) blocks.push(sourceInline(r, 0));
    else if (roll === 3) blocks.push(`${'#'.repeat(1 + r.int(6))} ${line()}`);
    else if (roll === 4) blocks.push(`${line()}\n${r.pick(['===', '---'])}`);
    else if (roll === 5) blocks.push(r.pick(['```js\nlet a = `b`;\n\n```', '~~~\n```\ninner\n~~~', '    indented\n      more', '```\n```', r.pick(['***', '---', '___', '* * *'])]));
    else if (roll === 6) blocks.push(sourceBlocks(r, depth + 1).split('\n').map((l) => `> ${l}`).join('\n'));
    else if (roll <= 9) {
      const ordered = r.chance(0.4);
      const marker = ordered ? r.pick(['.', ')']) : r.pick(['-', '*', '+']);
      const start = ordered ? r.pick([1, 1, 3, 0, 10]) : 0;
      const loose = r.chance(0.3);
      const items = Array.from({ length: 1 + r.int(3) }, (_, n) => {
        const bullet = (ordered ? `${start + n}${marker}` : marker) + r.pick([' ', ' ', '  ']);
        const body = r.chance(0.2) ? '' : sourceBlocks(r, depth + 1);
        return bullet + body.split('\n').map((l, k) => (k === 0 || l === '' ? l : ' '.repeat(bullet.length) + l)).join('\n');
      });
      blocks.push(items.join(loose ? '\n\n' : '\n'));
    } else if (roll === 10) blocks.push(r.pick(['[r]: https://example.com/r "Ref"\n\n[ref]: <https://example.com/ref>', '[^a]: note', '[r]: https://example.com']));
    else blocks.push(line());
  }
  return blocks.join(r.pick(['\n\n', '\n\n\n', '\r\n\r\n']));
}

// Documents as Write mode can make them: any marks on any text, breaks anywhere, any nesting.

const TEXT = [...'abc xyz é中☕\t', ...PUNCTUATION];
const linkMarks = URLS.map((href, i) => marks.link.create({ href, title: i % 3 === 0 ? 'T "q"' : null }));

function text(r: Random): string {
  let out = '';
  for (let i = 1 + r.int(8); i > 0; i--) out += r.chance(0.5) ? r.pick(['dawn', 'Field', '10:30', ':name']) : r.pick(TEXT);
  return out;
}

function formatting(r: Random): Mark[] {
  const set: Mark[] = [];
  if (r.chance(0.3)) set.push(marks.em.create());
  if (r.chance(0.3)) set.push(marks.strong.create());
  if (r.chance(0.2)) set.push(r.pick(linkMarks));
  if (r.chance(0.15)) set.push(marks.code.create());
  return set;
}

function inlineContent(r: Random, heading: boolean): Node[] {
  const out: Node[] = [];
  for (let i = r.int(7); i > 0; i--) {
    const roll = r.int(heading ? 6 : 9);
    if (roll < 5) {
      const set = formatting(r);
      out.push(schema.text(text(r), set));
    }
    else if (roll === 5) out.push(nodes.image.create({ src: `asset:${HASH}`, alt: text(r) }, null, formatting(r).filter((m) => m.type !== marks.code)));
    else if (roll === 6) out.push(nodes.hard_break.create(null, null, formatting(r).filter((m) => m.type !== marks.code)));
    else out.push(nodes.soft_break.create(null, null, formatting(r).filter((m) => m.type !== marks.code)));
  }
  return out;
}

/** Blocks as Write mode can make them, with no shape left out. */
export function blockContent(r: Random, depth: number, count = 1 + r.int(3)): Node[] {
  const out: Node[] = [];
  for (let i = count; i > 0; i--) {
    const roll = r.int(depth > 2 ? 4 : 8);
    if (roll < 2) out.push(nodes.paragraph.create(null, inlineContent(r, false)));
    else if (roll === 2) out.push(nodes.heading.create({ level: 1 + r.int(6) }, inlineContent(r, true)));
    else if (roll === 3) out.push(r.chance(0.5) ? nodes.horizontal_rule.create() : nodes.code_block.create({ info: r.pick(['', 'js', 'a`b', 'x y']) }, r.chance(0.8) ? schema.text(text(r) + r.pick(['\n```', '\n', '\n\n~~~ x'])) : null));
    else if (roll === 4) out.push(nodes.blockquote.create(null, blockContent(r, depth + 1)));
    else {
      const items = Array.from({ length: 1 + r.int(3) }, () => nodes.list_item.create(null, blockContent(r, depth + 1)));
      const tight = r.chance(0.6);
      out.push(r.chance(0.5) ? nodes.bullet_list.create({ tight }, items) : nodes.ordered_list.create({ order: r.pick([1, 2, 9, 0]), tight }, items));
    }
  }
  return out;
}

/**
 * What a reader can tell apart in a document: block structure, words with their formatting,
 * line breaks, images and code. Whitespace runs count as one space, as HTML renders them.
 */
export function meaning(doc: Node): string[] {
  const out: string[] = [];
  const walk = (node: Node, path: string) => {
    if (node.type === nodes.code_block) {
      out.push(`${path}code[${String(node.attrs['info']).trim()}]:${node.textContent}`);
      return;
    }
    if (node.type === nodes.horizontal_rule) return void out.push(`${path}hr`);
    if (!node.isTextblock) {
      const label = node.type === nodes.heading ? `h` : node.type === nodes.ordered_list ? `ol${node.attrs['order']}` : node.type.name;
      node.forEach((child) => walk(child, `${path}${label}/`));
      return;
    }
    const tokens: string[] = [];
    node.forEach((child) => {
      const format = child.marks.filter((m) => m.type !== marks.code || child.isText).map((m) => (m.type === marks.link ? `a(${m.attrs['href']}|${m.attrs['title']})` : m.type.name)).sort().join('+');
      if (child.isText) {
        for (const char of child.text ?? '') tokens.push(/[ \t\n]/.test(char) && !marks.code.isInSet(child.marks) ? ' ' : `${char}{${format}}`);
      } else if (child.type === nodes.image) tokens.push(`img(${child.attrs['alt']}){${format}}`);
      else if (child.type === nodes.hard_break) tokens.push('br');
      else tokens.push(' ');
    });
    // Whitespace is one space, and none next to a line break or at either end.
    const collapsed: string[] = [];
    for (const token of tokens) {
      if (token === ' ' && (collapsed.at(-1) === ' ' || collapsed.at(-1) === 'br')) continue;
      if (token === 'br' && collapsed.at(-1) === ' ') collapsed.pop();
      collapsed.push(token);
    }
    // Markdown has no line break at the end of a paragraph; one at the start is kept.
    while (collapsed.at(-1) === ' ' || collapsed.at(-1) === 'br') collapsed.pop();
    while (collapsed[0] === ' ') collapsed.shift();
    if (collapsed.length > 0 || node.type === nodes.heading) out.push(`${path}${node.type === nodes.heading ? `h${node.attrs['level']}` : 'p'}:${collapsed.join('')}`);
  };
  doc.forEach((child) => walk(child, ''));
  return out;
}

