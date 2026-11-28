/** A full protocol hash: Base64url SHA-256, 43 characters. */
export type Hash = string;

export type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

/** The attributes each manifest-html/1 element may carry, keyed by their HTML names. */
export type InertAttributes = {
  h1: { id?: string };
  h2: { id?: string };
  h3: { id?: string };
  h4: { id?: string };
  h5: { id?: string };
  h6: { id?: string };
  p: {};
  blockquote: {};
  ol: { start?: string };
  ul: {};
  li: {};
  pre: {};
  code: { 'data-language'?: string };
  strong: {};
  em: {};
  a: { href: string; title?: string };
  hr: {};
  br: {};
  img: { 'data-asset': Hash; alt?: string };
};

export type InertTag = keyof InertAttributes;

export type InertText = { readonly type: 'text'; readonly value: string };

export type InertElement = {
  [T in InertTag]: {
    readonly type: 'element';
    readonly tag: T;
    readonly attrs: Readonly<InertAttributes[T]>;
    readonly children: readonly InertNode[];
  };
}[InertTag];

/**
 * A data-only node of validated article content. A renderer builds DOM from it with
 * createElement, createTextNode and setAttribute over `attrs`; it never needs innerHTML.
 */
export type InertNode = InertText | InertElement;

/** Elements, plus any text that is not ASCII whitespace, count as visible content. */
export function hasVisibleContent(nodes: readonly InertNode[]): boolean {
  return nodes.some((node) =>
    node.type === 'text'
      ? /[^\t\n\f\r ]/.test(node.value)
      : node.tag === 'img' || node.tag === 'hr' || hasVisibleContent(node.children),
  );
}
