import { type DOMOutputSpec, type Mark, Schema } from 'prosemirror-model';
import { styleValue } from '../rich/paste-html';

/** The markers a list can use. Two adjacent lists need different markers, or they merge. */
export type ListMarker = '-' | '*' | '+' | '.' | ')';

/**
 * The manifest-markdown/1 document model (MP-ARC-013). It holds exactly what the publishing
 * compiler's mdast can mean, so a document parsed from Markdown and written back compiles to the
 * same HTML (see adapter.ts).
 *
 * - Soft breaks are inline nodes. Kept as "\n" in text, ProseMirror's DOM reading would turn
 *   them into spaces on the next keystroke.
 * - Marks carry `depth`, their nesting depth in the source, so `**[a](u)**` and `[**a**](u)`
 *   keep their order. Edits create marks at depth 0.
 * - `literal_block` holds source the model cannot represent. It is shown as text and written
 *   back byte for byte (MP-CNT-002: never altered, always reported).
 * - An image never renders its destination as `src`. `asset:` destinations are logical, and
 *   loading them would fetch and break `img-src 'self' blob:`. A node view resolves them.
 * - Pasted bold and italic are read from neutralized style text, because the CSP blanks inline
 *   styles (see paste-html.ts).
 */
export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      content: 'inline*',
      group: 'block',
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
    heading: {
      attrs: { level: { default: 1 } },
      content: '(text | image)*',
      group: 'block',
      defining: true,
      parseDOM: ([1, 2, 3, 4, 5, 6] as const).map((level) => ({ tag: `h${level}`, attrs: { level } })),
      toDOM: (node) => [`h${node.attrs['level']}`, 0],
    },
    blockquote: {
      content: 'block+',
      group: 'block',
      defining: true,
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: () => ['blockquote', 0],
    },
    horizontal_rule: {
      group: 'block',
      parseDOM: [{ tag: 'hr' }],
      toDOM: () => ['hr'],
    },
    code_block: {
      /**
       * The fence info string: the language, then anything after it. `blank` marks an empty fence
       * written with one blank line, which compiles to a code line where a bare fence has none.
       */
      attrs: { info: { default: '' }, blank: { default: false } },
      content: 'text*',
      marks: '',
      group: 'block',
      code: true,
      defining: true,
      parseDOM: [
        {
          tag: 'pre',
          preserveWhitespace: 'full',
          getAttrs: (dom) => ({ info: dom.getAttribute('data-info') ?? dom.querySelector('code')?.getAttribute('data-language') ?? '' }),
        },
      ],
      toDOM: (node): DOMOutputSpec => ['pre', node.attrs['info'] ? { 'data-info': node.attrs['info'] } : {}, ['code', 0]],
    },
    ordered_list: {
      attrs: { order: { default: 1 }, tight: { default: true } },
      content: 'list_item+',
      group: 'block',
      parseDOM: [{ tag: 'ol', getAttrs: (dom) => ({ order: dom.hasAttribute('start') ? Number(dom.getAttribute('start')) || 1 : 1 }) }],
      toDOM: (node): DOMOutputSpec => ['ol', node.attrs['order'] === 1 ? {} : { start: node.attrs['order'] }, 0],
    },
    bullet_list: {
      attrs: { tight: { default: true } },
      content: 'list_item+',
      group: 'block',
      parseDOM: [{ tag: 'ul' }],
      toDOM: () => ['ul', 0],
    },
    list_item: {
      content: 'block+',
      defining: true,
      parseDOM: [{ tag: 'li' }],
      toDOM: () => ['li', 0],
    },
    literal_block: {
      /** `first` and `last` are the markers of lists at the block's edges, so a neighbour can avoid them. */
      attrs: { source: {}, first: { default: null }, last: { default: null } },
      group: 'block',
      atom: true,
      selectable: true,
      parseDOM: [{ tag: 'pre[data-literal]', getAttrs: (dom) => ({ source: dom.textContent ?? '' }) }],
      toDOM: (node) => ['pre', { class: 'literal-block', 'data-literal': '' }, node.attrs['source']],
    },
    text: { group: 'inline' },
    image: {
      inline: true,
      attrs: { src: {}, alt: { default: '' }, title: { default: null } },
      group: 'inline',
      draggable: true,
      parseDOM: [
        { tag: 'img[data-src]', getAttrs: (dom) => imageAttrs(dom, dom.getAttribute('data-src')) },
        { tag: 'img[src]', getAttrs: (dom) => imageAttrs(dom, dom.getAttribute('src')) },
      ],
      toDOM: (node) => ['img', { alt: node.attrs['alt'] ?? '', 'data-src': node.attrs['src'], title: node.attrs['title'] }],
    },
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      linebreakReplacement: true,
      parseDOM: [{ tag: 'br' }],
      toDOM: () => ['br'],
    },
    soft_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      leafText: () => ' ',
      parseDOM: [{ tag: 'span.soft-break' }],
      toDOM: () => ['span', { class: 'soft-break' }, ' '],
    },
  },
  // Order is rank: a link is drawn outside emphasis, and code innermost.
  marks: {
    link: {
      attrs: { href: {}, title: { default: null }, depth: { default: 0 } },
      inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom) => ({ href: dom.getAttribute('href'), title: dom.getAttribute('title') }) }],
      toDOM: (mark) => ['a', { href: mark.attrs['href'], title: mark.attrs['title'] }],
    },
    em: {
      attrs: { depth: { default: 0 } },
      parseDOM: [
        { tag: 'em' },
        { tag: 'i', getAttrs: (dom) => styleValue(dom, 'font-style') !== 'normal' && null },
        { tag: '*', consuming: false, getAttrs: (dom) => styleValue(dom, 'font-style') === 'italic' && null },
      ],
      toDOM: () => ['em'],
    },
    strong: {
      attrs: { depth: { default: 0 } },
      parseDOM: [
        { tag: 'strong' },
        { tag: 'b', getAttrs: (dom) => styleValue(dom, 'font-weight') !== 'normal' && null },
        { tag: '*', consuming: false, getAttrs: (dom) => /^(bold(er)?|[6-9]\d\d)$/.test(styleValue(dom, 'font-weight')) && null },
      ],
      toDOM: () => ['strong'],
    },
    code: {
      code: true,
      parseDOM: [{ tag: 'code' }],
      toDOM: () => ['code'],
    },
  },
});

function imageAttrs(dom: HTMLElement, src: string | null) {
  return { src, alt: dom.getAttribute('alt') ?? '', title: dom.getAttribute('title') };
}

/** Two marks mean the same formatting when they differ at most in source depth. */
export function sameFormat(a: Mark, b: Mark): boolean {
  if (a.type !== b.type) return false;
  if (a.type !== schema.marks.link) return true;
  return a.attrs['href'] === b.attrs['href'] && a.attrs['title'] === b.attrs['title'];
}

export type BlockType =
  | { kind: 'paragraph' }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6 }
  | { kind: 'code_block' };

/** Link destinations the dialect accepts (MP-CNT-004). Final validation happens at preparation. */
export function isAllowedHref(href: string): boolean {
  if (/[\u0000- \u007f]/.test(href)) return false;
  if (/^#zine-[a-z0-9-]{1,64}$/.test(href)) return true;
  if (/^manifest-edition:[A-Za-z0-9_-]+$/.test(href)) return true;
  if (/^mailto:[^@\s]+@[^@\s]+$/i.test(href)) return true;
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    const url = new URL(href);
    return url.username === '' && url.password === '' && url.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * What a writer typed or pasted into the link field, as an address the dialect accepts, or null.
 * A bare domain gets https://, a bare email address gets mailto:, and a doubled scheme
 * (https://https://…, from typing over a prefilled one) is collapsed.
 */
export function normalizeAddress(typed: string): string | null {
  let text = typed.trim();
  while (/^https?:\/\/https?:\/\//i.test(text)) text = text.replace(/^https?:\/\//i, '');
  if (isAllowedHref(text)) return text;
  if (/^[^@\s/:]+@[^@\s/]+\.[^@\s/]+$/.test(text)) return isAllowedHref(`mailto:${text}`) ? `mailto:${text}` : null;
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text)) return isAllowedHref(`https://${text}`) ? `https://${text}` : null;
  return null;
}
