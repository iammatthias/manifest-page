import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { compileMarkdown, type InertNode as ContentNode } from '@manifest/content';
import { renderInert } from '@manifest/reader/render';
import { compileForPreview } from '../src/preview/compile';

const DIR = new URL('../../../fixtures/markdown/', import.meta.url);
const cases = readdirSync(DIR)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({ name: file.slice(0, -5), ...JSON.parse(readFileSync(new URL(file, DIR), 'utf8')) }) as { name: string; markdown: string; assets: string[] })
  .flatMap((c) => {
    const compiled = compileMarkdown(c.markdown, c.assets);
    return compiled.ok ? [{ ...c, nodes: compiled.nodes }] : [];
  });

const window = new Window();
const document = window.document as unknown as Document;
/** Every asset is on this device, as a Blob URL named after its hash. Preview's links go nowhere else. */
const draw = (nodes: readonly ContentNode[], onAnchor?: (id: string) => void) =>
  renderInert(nodes, { document, asset: (hash) => ({ url: `blob:test/${hash}` }), editions: { kind: 'inert' }, ...(onAnchor ? { onAnchor } : {}) });

/** Attributes the preview adds of its own, as the reader does: link safety and focus targets. */
const OWN: Record<string, readonly string[]> = { a: ['rel', 'referrerpolicy', 'target'], img: ['src'], h1: ['tabindex'], h2: ['tabindex'], h3: ['tabindex'], h4: ['tabindex'], h5: ['tabindex'], h6: ['tabindex'] };

/** Reads rendered DOM back into inert nodes, minus the preview's own attributes. */
function read(parent: { childNodes: ArrayLike<ChildNode> }): ContentNode[] {
  return Array.from(parent.childNodes, (child): ContentNode => {
    if (child.nodeType === 3) return { type: 'text', value: child.textContent ?? '' };
    const element = child as Element;
    const tag = element.tagName.toLowerCase() as ContentNode extends infer N ? (N extends { tag: infer T } ? T : never) : never;
    const attrs: Record<string, string> = {};
    for (const attribute of Array.from(element.attributes)) if (!OWN[tag]?.includes(attribute.name)) attrs[attribute.name] = attribute.value;
    return { type: 'element', tag, attrs, children: read(element) } as ContentNode;
  });
}

/** What the reader's renderer keeps of an attribute set: images draw from their Blob URL, and an edition link in Preview goes nowhere. */
const drawn = (tag: string, attrs: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(attrs)
      .filter(([name, value]) => !(tag === 'img' && name === 'data-asset') && !(tag === 'a' && name === 'href' && value.startsWith('manifest-edition:')))
      .sort(),
  );

const sortAttrs = (nodes: readonly ContentNode[]): unknown =>
  nodes.map((node) => (node.type === 'text' ? node : { ...node, attrs: drawn(node.tag, node.attrs as Record<string, string>), children: sortAttrs(node.children) }));

describe('Preview draws exactly the compiler’s inert tree, through the reader’s renderer', () => {
  test.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const compiled = compileForPreview(c.markdown, c.assets);
    if (!compiled.ok) throw new Error('did not compile');
    const host = document.createElement('div');
    host.append(draw(compiled.nodes));
    expect(sortAttrs(read(host))).toEqual(sortAttrs(c.nodes));
  });

  test('heading ids, code languages and the asset’s own image reach the page', () => {
    const compiled = compileMarkdown('# Title\n\n```js\nx\n```\n\n![A cat](asset:InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0)\n', ['InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0']);
    if (!compiled.ok) throw new Error('did not compile');
    const host = document.createElement('div');
    host.append(draw(compiled.nodes));
    expect(host.querySelector('h1')?.getAttribute('id')).toBe('zine-title');
    expect(host.querySelector('code')?.getAttribute('data-language')).toBe('js');
    const img = host.querySelector('img')!;
    expect([img.getAttribute('src'), img.getAttribute('alt')]).toEqual(['blob:test/InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0', 'A cat']);
  });
});
