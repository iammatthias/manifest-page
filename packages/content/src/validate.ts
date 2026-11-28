import { html as htmlSpec, parseFragment, Tokenizer, type DefaultTreeAdapterTypes, type Token } from 'parse5';
import { admits, checkLink, ELEMENTS, FORBIDDEN_CHARACTER, isInertTag, LIMITS, type ContentModel } from './policy';
import type { Hash, InertNode, InertTag } from './tree';

export type PolicyViolationReason =
  | 'too-large'
  | 'too-many-nodes'
  | 'too-deep'
  | 'forbidden-character'
  | 'parse-error'
  | 'comment'
  | 'doctype'
  | 'disallowed-element'
  | 'disallowed-attribute'
  | 'duplicate-attribute'
  | 'missing-attribute'
  | 'invalid-attribute'
  | 'unsafe-link'
  | 'duplicate-heading-id'
  | 'invalid-nesting'
  | 'nested-anchor'
  | 'unbalanced-tags'
  | 'parser-repair'
  | 'foreign-namespace';

export type ContentPolicyViolation = {
  readonly ok: false;
  readonly code: 'CONTENT_POLICY_VIOLATION';
  readonly reason: PolicyViolationReason;
  /** Tag, attribute or parser error names only. Never author text or URLs. */
  readonly detail: string;
  /** UTF-16 offset into the HTML string, when the failure has a location. */
  readonly offset: number | null;
};

export type ValidatedHtml = {
  readonly ok: true;
  readonly nodes: readonly InertNode[];
  /** Unique data-asset hashes in document order. The caller checks them against the edition's assetHashes. */
  readonly assetHashes: readonly Hash[];
  /** Unique manifest-edition link targets in document order. The caller checks them against the signed manifest. */
  readonly editionHashes: readonly Hash[];
};

class Violation {
  constructor(readonly reason: PolicyViolationReason, readonly detail: string, readonly offset: number | null) {}
}

type MutableElement = { type: 'element'; tag: InertTag; attrs: Record<string, string>; children: MutableNode[] };
type MutableNode = { type: 'text'; value: string } | MutableElement;
type Frame = { node: MutableElement | null; content: ContentModel; children: MutableNode[] };

const nameDetail = (name: string) => name.slice(0, 32);

/** Builds the tree from tokens with a strict open/close stack, so nothing the HTML parser would repair survives. */
class TreeBuilder {
  readonly root: MutableNode[] = [];
  private readonly stack: Frame[] = [{ node: null, content: 'flow', children: this.root }];
  private nodes = 0;
  private anchors = 0;
  private readonly headingIds = new Set<string>();
  readonly assets = new Set<Hash>();
  readonly editions = new Set<Hash>();

  private get top(): Frame {
    return this.stack[this.stack.length - 1]!;
  }

  private count(offset: number | null) {
    if (++this.nodes > LIMITS.documentNodes) throw new Violation('too-many-nodes', String(LIMITS.documentNodes), offset);
  }

  text(chars: string, offset: number | null) {
    const frame = this.top;
    if (!admits(frame.content, 'text') && !(frame.content === 'list' && /^[\t\n\f ]*$/.test(chars))) {
      throw new Violation('invalid-nesting', `text in ${frame.node?.tag ?? 'root'}`, offset);
    }
    const last = frame.children[frame.children.length - 1];
    if (last?.type === 'text') {
      last.value += chars;
      return;
    }
    this.count(offset);
    frame.children.push({ type: 'text', value: chars });
  }

  start(token: Token.TagToken) {
    const offset = token.location?.startOffset ?? null;
    const tag = token.tagName;
    if (!isInertTag(tag)) throw new Violation('disallowed-element', nameDetail(tag), offset);
    const spec = ELEMENTS[tag];
    const parent = this.top;
    if (!admits(parent.content, tag)) throw new Violation('invalid-nesting', `${tag} in ${parent.node?.tag ?? 'root'}`, offset);
    if (tag === 'a' && this.anchors > 0) throw new Violation('nested-anchor', 'a', offset);
    if (token.selfClosing && spec.content !== 'void') throw new Violation('parse-error', 'self-closing non-void element', offset);
    if (this.stack.length > LIMITS.elementDepth) throw new Violation('too-deep', String(LIMITS.elementDepth), offset);
    this.count(offset);

    const given = new Map(token.attrs.map((attr) => [attr.name, attr.value]));
    for (const name of given.keys()) {
      if (!spec.attributes.some((attribute) => attribute.name === name)) {
        throw new Violation('disallowed-attribute', `${tag}[${nameDetail(name)}]`, offset);
      }
    }
    const attrs: Record<string, string> = {};
    for (const attribute of spec.attributes) {
      const value = given.get(attribute.name);
      if (value === undefined) {
        if (attribute.required) throw new Violation('missing-attribute', `${tag}[${attribute.name}]`, offset);
        continue;
      }
      if (!attribute.accepts(value)) throw new Violation('invalid-attribute', `${tag}[${attribute.name}]`, offset);
      attrs[attribute.name] = value;
    }
    this.checkContextual(tag, attrs, offset);

    const element: MutableElement = { type: 'element', tag, attrs, children: [] };
    parent.children.push(element);
    if (spec.content === 'void') return;
    if (tag === 'a') this.anchors++;
    this.stack.push({ node: element, content: spec.content, children: element.children });
  }

  private checkContextual(tag: InertTag, attrs: Record<string, string>, offset: number | null) {
    if (tag === 'a') {
      const link = checkLink(attrs['href']!);
      if (!link.ok) throw new Violation('unsafe-link', link.reason, offset);
      if (link.target.kind === 'edition') this.editions.add(link.target.edition);
    } else if (tag === 'img') {
      this.assets.add(attrs['data-asset']!);
    } else if (attrs['id'] !== undefined) {
      if (this.headingIds.has(attrs['id'])) throw new Violation('duplicate-heading-id', tag, offset);
      this.headingIds.add(attrs['id']);
    }
  }

  end(token: Token.TagToken) {
    const offset = token.location?.startOffset ?? null;
    const frame = this.top;
    if (frame.node === null || frame.node.tag !== token.tagName || token.attrs.length > 0) {
      throw new Violation('unbalanced-tags', nameDetail(token.tagName), offset);
    }
    if (frame.content === 'pre' && frame.children.length !== 1) throw new Violation('invalid-nesting', 'pre must hold one code', offset);
    if (frame.node.tag === 'a') this.anchors--;
    this.stack.pop();
  }

  eof() {
    if (this.stack.length > 1) throw new Violation('unbalanced-tags', `unclosed ${this.top.node?.tag}`, null);
  }
}

function tokenize(html: string): TreeBuilder {
  const builder = new TreeBuilder();
  const onCharacter = (token: Token.CharacterToken) => builder.text(token.chars, token.location?.startOffset ?? null);
  const tokenizer = new Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onStartTag: (token) => builder.start(token),
      onEndTag: (token) => builder.end(token),
      onCharacter,
      onWhitespaceCharacter: onCharacter,
      onNullCharacter: (token) => {
        throw new Violation('forbidden-character', 'U+0000', token.location?.startOffset ?? null);
      },
      onComment: (token) => {
        throw new Violation('comment', 'comment', token.location?.startOffset ?? null);
      },
      onDoctype: (token) => {
        throw new Violation('doctype', 'doctype', token.location?.startOffset ?? null);
      },
      onEof: () => builder.eof(),
      onParseError: (error) => {
        const reason = error.code === 'duplicate-attribute' ? 'duplicate-attribute' : 'parse-error';
        throw new Violation(reason, error.code, error.startOffset);
      },
    },
  );
  tokenizer.write(html, true);
  return builder;
}

type Parse5Node = DefaultTreeAdapterTypes.ChildNode;

/** True when parse5's tree is exactly the token tree, i.e. the parser repaired nothing. */
function sameTree(parsed: readonly Parse5Node[], built: readonly MutableNode[]): boolean {
  if (parsed.length !== built.length) return false;
  return parsed.every((node, index) => {
    const mine = built[index]!;
    if (node.nodeName === '#text') return mine.type === 'text' && 'value' in node && node.value === mine.value;
    if (mine.type !== 'element' || !('tagName' in node)) return false;
    if (node.namespaceURI !== htmlSpec.NS.HTML) throw new Violation('foreign-namespace', nameDetail(node.tagName), null);
    const keys = Object.keys(mine.attrs);
    return (
      node.tagName === mine.tag &&
      node.attrs.length === keys.length &&
      node.attrs.every((attr) => attr.namespace === undefined && mine.attrs[attr.name] === attr.value) &&
      sameTree(node.childNodes, mine.children)
    );
  });
}

function freeze(nodes: readonly MutableNode[]): readonly InertNode[] {
  return Object.freeze(
    nodes.map((node) =>
      node.type === 'text'
        ? Object.freeze({ type: 'text', value: node.value })
        : (Object.freeze({
            type: 'element',
            tag: node.tag,
            attrs: Object.freeze({ ...node.attrs }),
            children: freeze(node.children),
          }) as InertNode),
    ),
  );
}

function check(html: string): ValidatedHtml {
  if (html.length > LIMITS.documentUtf8Bytes || new TextEncoder().encode(html).length > LIMITS.documentUtf8Bytes) {
    throw new Violation('too-large', String(LIMITS.documentUtf8Bytes), null);
  }
  const forbidden = FORBIDDEN_CHARACTER.exec(html);
  if (forbidden !== null) {
    const codePoint = forbidden[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    throw new Violation('forbidden-character', `U+${codePoint}`, forbidden.index);
  }
  const builder = tokenize(html);
  const fragment = parseFragment(html, {
    onParseError: (error) => {
      throw new Violation('parse-error', error.code, error.startOffset);
    },
  });
  if (!sameTree(fragment.childNodes, builder.root)) throw new Violation('parser-repair', 'tree differs from tokens', null);
  return {
    ok: true,
    nodes: freeze(builder.root),
    assetHashes: Object.freeze([...builder.assets]),
    editionHashes: Object.freeze([...builder.editions]),
  };
}

/**
 * Reader-side manifest-html/1 check (MP-CNT-003, MP-CNT-004, MP-PRO-080). It needs no DOM,
 * so it runs in Bun and in a Worker. Success yields a frozen data-only tree; anything else is
 * a CONTENT_POLICY_VIOLATION and nothing may be rendered.
 */
export function validateInertHtml(html: string): ValidatedHtml | ContentPolicyViolation {
  try {
    return check(html);
  } catch (error) {
    if (!(error instanceof Violation)) throw error;
    return { ok: false, code: 'CONTENT_POLICY_VIOLATION', reason: error.reason, detail: error.detail, offset: error.offset };
  }
}
