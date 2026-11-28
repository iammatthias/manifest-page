import { describe, expect, test } from 'bun:test';
import type { Node } from 'prosemirror-model';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { schema } from '../src/markdown/schema';

const { nodes, marks } = schema;
const p = (...content: Node[]) => nodes.paragraph.create(null, content);
const t = (text: string, ...m: ReturnType<typeof marks.em.create>[]) => schema.text(text, m);
const br = () => nodes.hard_break.create();
const doc = (...content: Node[]) => nodes.doc.create(null, content);

// Documents a writer can build in Write mode. Serializing and parsing again must give the same document.
const docs: Array<[string, Node]> = [
  ['paragraph starting with "1) "', doc(p(t('1) not a list')))],
  ['paragraph starting with "1. "', doc(p(t('1. not a list')))],
  ['paragraph starting with "- " and "+ "', doc(p(t('- dash')), p(t('+ plus')))],
  ['paragraph starting with spaces', doc(p(t('    four spaces')))],
  ['paragraph starting with a tab', doc(p(t('\tindented')))],
  ['=== after a hard break', doc(p(t('Foo'), br(), t('===')))],
  ['--- after a hard break', doc(p(t('Foo'), br(), t('---')))],
  ['# after a hard break', doc(p(t('Foo'), br(), t('# not heading')))],
  ['literal markup characters', doc(p(t('*a* _b_ `c` [d](e) <f> &amp; \\ ~~g~~ | h |')))],
  ['marks inside headings', doc(nodes.heading.create({ level: 2 }, [t('A '), t('bold', marks.strong.create())]))],
  ['code with backticks and fences', doc(nodes.code_block.create(null, t('```\ninner\n```')))],
  ['link with parentheses', doc(p(t('site', marks.link.create({ href: 'https://a.example/x_(y)' }))))],
  ['image with brackets in alt', doc(p(nodes.image.create({ src: 'asset:abc', alt: 'a [b] c' })))],
  ['ordered list starting at 7', doc(nodes.ordered_list.create({ order: 7, tight: true }, [nodes.list_item.create(null, p(t('seven')))]))],
];

describe('rich documents survive serialization', () => {
  for (const [name, original] of docs) {
    test(name, () => {
      const markdown = serializeMarkdown(original);
      const again = parseMarkdown(markdown);
      if (!again.eq(original)) throw new Error(`${JSON.stringify(markdown)} parsed to ${JSON.stringify(again.toJSON())}`);
      expect(serializeMarkdown(again)).toBe(markdown);
    });
  }

  test('a hard break inside a setext heading stays as written, since a heading line cannot hold it', () => {
    const parsed = parseMarkdown('Foo  \nbar\n===\n\nAfter\n');
    expect(parsed.firstChild!.attrs['source']).toBe('Foo  \nbar\n===');
    expect(serializeMarkdown(parsed)).toBe('Foo  \nbar\n===\n\nAfter\n');
  });
});
