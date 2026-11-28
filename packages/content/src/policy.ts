import type { Hash, InertTag } from './tree';

/**
 * manifest-html/1 as one table (CONTENT.md MP-CNT-003, MP-CNT-004). The compiler, the
 * serializer and the reader validator all read it, so they cannot disagree about what is
 * allowed. test/policy.test.ts checks it against spec/policy.json.
 */

export const HTML_POLICY_VERSION = 'manifest-html/1';

export const LIMITS = {
  documentUtf8Bytes: 262_144,
  documentNodes: 20_000,
  elementDepth: 32,
  editionAssets: 3,
  titleScalars: 1_024,
  altScalars: 2_048,
} as const;

export const HASH_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
export const HEADING_ID_PATTERN = /^zine-[a-z0-9-]{1,64}$/;
export const CODE_LANGUAGE_PATTERN = /^[A-Za-z0-9_+-]{1,32}$/;
const OL_START_PATTERN = /^[0-9]+$/;

export const isHash = (value: string): value is Hash => HASH_PATTERN.test(value);
const scalarCount = (value: string) => [...value].length;

/**
 * Code points that may never appear in signed HTML: controls other than TAB and LF (CR
 * included, since the parser would silently rewrite it), noncharacters, and lone surrogates.
 */
export const FORBIDDEN_CHARACTER = /[^\P{Cc}\t\n]|\p{Noncharacter_Code_Point}|\p{Cs}/u;

/**
 * What an element may contain. `flow` takes blocks and phrasing, `phrasing` takes inline
 * content, `list` takes li plus inter-element whitespace, `pre` takes exactly one code,
 * `text` takes text only, and `void` takes nothing.
 */
export type ContentModel = 'flow' | 'phrasing' | 'list' | 'pre' | 'text' | 'void';
type Category = 'block' | 'phrasing' | 'list-item';

type AttributeSpec = {
  readonly name: string;
  readonly required: boolean;
  /** Value check for attributes whose meaning does not depend on document context. */
  readonly accepts: (value: string) => boolean;
};

type ElementSpec = {
  readonly category: Category;
  readonly content: ContentModel;
  /** In emission order. */
  readonly attributes: readonly AttributeSpec[];
};

const headingId: AttributeSpec = { name: 'id', required: false, accepts: (v) => HEADING_ID_PATTERN.test(v) };
const heading: ElementSpec = { category: 'block', content: 'phrasing', attributes: [headingId] };
const plain = (category: Category, content: ContentModel): ElementSpec => ({ category, content, attributes: [] });

export const ELEMENTS: Readonly<Record<InertTag, ElementSpec>> = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  p: plain('block', 'phrasing'),
  blockquote: plain('block', 'flow'),
  ol: {
    category: 'block',
    content: 'list',
    attributes: [
      { name: 'start', required: false, accepts: (v) => OL_START_PATTERN.test(v) && Number(v) >= 1 && Number(v) <= Number.MAX_SAFE_INTEGER },
    ],
  },
  ul: plain('block', 'list'),
  li: plain('list-item', 'flow'),
  pre: plain('block', 'pre'),
  code: {
    category: 'phrasing',
    content: 'text',
    attributes: [{ name: 'data-language', required: false, accepts: (v) => CODE_LANGUAGE_PATTERN.test(v) }],
  },
  strong: plain('phrasing', 'phrasing'),
  em: plain('phrasing', 'phrasing'),
  a: {
    category: 'phrasing',
    content: 'phrasing',
    attributes: [
      // href is checked by checkLink, which needs to report the target kind.
      { name: 'href', required: true, accepts: () => true },
      { name: 'title', required: false, accepts: (v) => scalarCount(v) <= LIMITS.titleScalars },
    ],
  },
  hr: plain('block', 'void'),
  br: plain('phrasing', 'void'),
  img: {
    category: 'phrasing',
    content: 'void',
    attributes: [
      { name: 'data-asset', required: true, accepts: isHash },
      { name: 'alt', required: false, accepts: (v) => scalarCount(v) <= LIMITS.altScalars },
    ],
  },
};

export const isInertTag = (name: string): name is InertTag => Object.hasOwn(ELEMENTS, name);

/** Whether `child` may appear directly inside an element with `content`. */
export function admits(content: ContentModel, child: InertTag | 'text'): boolean {
  if (child === 'text') return content === 'flow' || content === 'phrasing' || content === 'text';
  const { category } = ELEMENTS[child];
  switch (content) {
    case 'flow':
      return category !== 'list-item';
    case 'phrasing':
      return category === 'phrasing';
    case 'list':
      return category === 'list-item';
    case 'pre':
      return child === 'code';
    case 'text':
    case 'void':
      return false;
  }
}

export type LinkTarget =
  | { readonly kind: 'web' | 'mailto' | 'anchor' }
  | { readonly kind: 'edition'; readonly edition: Hash };

export type LinkRejection =
  | 'control-or-space'
  | 'no-scheme'
  | 'scheme-not-allowed'
  | 'not-absolute'
  | 'credentials'
  | 'malformed'
  | 'bad-anchor'
  | 'bad-edition-hash';

const ANCHOR_PATTERN = /^#zine-[a-z0-9-]{1,64}$/;
const SCHEME_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const EDITION_PREFIX = 'manifest-edition:';

/**
 * The characters an accepted web or mailto href may contain: the ones micromark's normalizeUri
 * leaves unencoded, plus brackets for an IPv6 host. Everything else must be percent-encoded.
 */
const URL_CHARACTERS = /^[A-Za-z0-9!#$%&'()*+,\-./:;=?@_~[\]]*$/;
const BAD_PERCENT = /%(?![0-9A-Fa-f]{2})/;
const WEB_AUTHORITY = /^https?:\/\/([^/?#]*)/i;
const HOST_LABEL = /^(?:[A-Za-z0-9_-]|%[0-9A-Fa-f]{2}){1,189}$/;
const IPV6_HOST = /^\[[0-9A-Fa-f:.]{2,45}\]$/;
/** Any run of digits: the URL parser reads the number, so 000443 is port 443. */
const PORT = /^[0-9]+$/;
const PCT = '%[0-9A-Fa-f]{2}';
/**
 * What an addr-spec may carry literally in a mailto URI (RFC 6068 section 2, rule 1): unreserved
 * characters, the sub-delims other than "&", ";", "=" and the address separator ",", "@" and ":".
 * Everything else, "/", "?", "#", "[" and "]" included, is percent-encoded.
 */
const MAILTO_ADDRESS = new RegExp(`^(?:[A-Za-z0-9\\-._~!$'()*+:@]|${PCT})+$`);
/** RFC 6068 qchar: unreserved, pct-encoded and some-delims. "=", "&", "?", "/" and "#" are not qchar. */
const QCHARS = new RegExp(`^(?:[A-Za-z0-9\\-._~!$'()*+,;:@]|${PCT})*$`);
/** RFC 5322 atext, with RFC 6532's non-ASCII scalars. */
const ATEXT = "[A-Za-z0-9!#$%&'*+\\-/=?^_`{|}~\\u0080-\\u{10FFFF}]";
const DOT_ATOM = new RegExp(`^${ATEXT}+(?:\\.${ATEXT}+)*$`, 'u');
/**
 * RFC 5322 quoted-string without folding whitespace (RFC 6068 rules 2 and 3): qtext, or a quoted
 * pair of a backslash and a visible character or a space or tab.
 */
const QUOTED_STRING = /^"(?:[\u0021\u0023-\u005B\u005D-\u007E\u0080-\u{10FFFF}]|\\[\t\u0020-\u007E])*"/u;
/** RFC 6068 dtext-no-obs inside brackets. */
const DOMAIN_LITERAL = /^\[[\u0021-\u005A\u005E-\u007E]*\]$/;

/**
 * A host label after percent-decoding. A non-ASCII label must already be in the form IDNA maps
 * it to (NFKC, lowercase, no joiners or other ignorables), because that mapping is where Bun
 * and Chromium disagree.
 */
function isPlainLabel(label: string): boolean {
  if (!HOST_LABEL.test(label)) return false;
  if (/^xn--/i.test(label)) {
    const decoded = label.length <= 63 ? decodePunycode(label.slice(4).toLowerCase()) : null;
    return decoded !== null && /[^\u0000-\u007F]/.test(decoded) && isPlainUnicode(decoded);
  }
  if (/^[A-Za-z0-9_-]+$/.test(label)) return label.length <= 63;
  let decoded: string;
  try {
    decoded = decodeURIComponent(label);
  } catch {
    return false;
  }
  return isPlainUnicode(decoded);
}

function isPlainUnicode(decoded: string): boolean {
  return (
    /^[\p{L}\p{M}\p{N}-]+$/u.test(decoded) &&
    !/\p{Default_Ignorable_Code_Point}/u.test(decoded) &&
    decoded.normalize('NFKC') === decoded &&
    decoded.toLowerCase() === decoded
  );
}

/** RFC 3492 decoding of the part after "xn--", or null when it is not valid Punycode. */
function decodePunycode(input: string): string | null {
  const base = 36;
  const delimiter = input.lastIndexOf('-');
  const output = [...(delimiter > 0 ? input.slice(0, delimiter) : '')].map((c) => c.codePointAt(0)!);
  if (output.some((c) => c >= 0x80)) return null;
  let n = 128;
  let i = 0;
  let bias = 72;
  for (let at = delimiter > 0 ? delimiter + 1 : 0; at < input.length; ) {
    const old = i;
    for (let w = 1, k = base; ; k += base) {
      if (at >= input.length) return null;
      const c = input.charCodeAt(at++);
      const digit = c >= 0x61 && c <= 0x7a ? c - 0x61 : c >= 0x30 && c <= 0x39 ? c - 22 : -1;
      if (digit < 0) return null;
      i += digit * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      w *= base - t;
      if (i > 0x10ffff * 64) return null;
    }
    const length = output.length + 1;
    let delta = old === 0 ? Math.floor((i - old) / 700) : (i - old) >> 1;
    delta += Math.floor(delta / length);
    let k = 0;
    for (; delta > ((base - 1) * 26) >> 1; k += base) delta = Math.floor(delta / (base - 1));
    bias = k + Math.floor((base * delta) / (delta + 38));
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return null;
    output.splice(i++, 0, n);
  }
  return output.length === 0 ? null : String.fromCodePoint(...output);
}

function isPlainHost(host: string): boolean {
  const labels = (host.endsWith('.') ? host.slice(0, -1) : host).split('.');
  return labels.every(isPlainLabel) && parserKeepsHost(host);
}

/** The Unicode form of one host label as written, or as the URL parser serializes it. */
function unicodeLabel(label: string): string | null {
  if (/^xn--/i.test(label)) return decodePunycode(label.slice(4).toLowerCase());
  try {
    return decodeURIComponent(label).toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Whether the URL parser resolves a plain host to the same characters it was written with. UTS
 * 46 maps some code points that pass the label checks to other ones (U+1C82 to Cyrillic o,
 * U+0345 to iota, Cherokee small letters to capitals). Each label's Unicode form must survive
 * the parser unchanged, apart from ASCII case, so the host a reader is shown is the host the
 * browser opens. A host of ASCII labels only is left to the parser, which may still read it as a
 * number (0x7f.1 is 127.0.0.1); that changes no character an author typed outside ASCII.
 */
function parserKeepsHost(host: string): boolean {
  const labels = host.split('.');
  if (labels.every((label) => /^[A-Za-z0-9_-]*$/.test(label) && !/^xn--/i.test(label))) return true;
  let parsed: string;
  try {
    parsed = new URL(`https://${host}/`).hostname;
  } catch {
    return false;
  }
  const output = parsed.split('.');
  return output.length === labels.length && labels.every((label, i) => unicodeLabel(label) !== null && unicodeLabel(label) === unicodeLabel(output[i]!));
}

/**
 * One addr-spec of a mailto URI (RFC 6068 section 2): only allowed literal characters,
 * percent-encoding of UTF-8 only, then an RFC 5322 dot-atom or quoted-string local part, "@", and
 * a domain that is a domain literal or a plain host name.
 */
function isMailtoAddress(address: string): boolean {
  if (!MAILTO_ADDRESS.test(address)) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(address);
  } catch {
    return false;
  }
  if (FORBIDDEN_CHARACTER.test(decoded) || /[\u0080-\u009F]/.test(decoded)) return false;
  const local = decoded.startsWith('"') ? QUOTED_STRING.exec(decoded)?.[0] : decoded.slice(0, Math.max(decoded.indexOf('@'), 0));
  if (local === undefined || local === '' || decoded[local.length] !== '@') return false;
  if (!local.startsWith('"') && !DOT_ATOM.test(local)) return false;
  const domain = decoded.slice(local.length + 1);
  if (domain.startsWith('[')) return DOMAIN_LITERAL.test(domain);
  if (!DOT_ATOM.test(domain)) return false;
  return isPlainHost(domain.split('.').map(encodeURIComponent).join('.'));
}

/**
 * RFC 6068 section 2: `mailto:` to [ "?" hfield *( "&" hfield ) ] with hfield = hfname "=" hfvalue
 * over qchar, and no fragment. The grammar lets `to` be empty; this policy allows mailto links
 * only to addresses (MP-CNT-004), so at least one address is required.
 */
function checkMailto(href: string): LinkRejection | null {
  const rest = href.slice('mailto:'.length);
  if (rest.startsWith('/')) return rest.includes('@') ? 'credentials' : 'malformed';
  if (rest.includes('#')) return 'malformed';
  const query = rest.indexOf('?');
  const to = query === -1 ? rest : rest.slice(0, query);
  if (query !== -1) {
    const fields = rest.slice(query + 1).split('&');
    const valid = fields.every((field) => {
      const parts = field.split('=');
      return parts.length === 2 && parts.every((part) => QCHARS.test(part) && decodesAsUtf8(part));
    });
    if (!valid) return 'malformed';
  }
  return to !== '' && to.split(',').every(isMailtoAddress) ? null : 'malformed';
}

function decodesAsUtf8(value: string): boolean {
  try {
    decodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

function checkWeb(href: string): LinkRejection | null {
  const authority = WEB_AUTHORITY.exec(href)?.[1];
  if (authority === undefined || authority === '') return 'not-absolute';
  if (authority.includes('@')) return 'credentials';
  const ipv6 = authority.startsWith('[');
  const colon = ipv6 ? authority.indexOf(':', authority.indexOf(']')) : authority.indexOf(':');
  const host = colon === -1 ? authority : authority.slice(0, colon);
  const port = colon === -1 ? null : authority.slice(colon + 1);
  if (port !== null && !(PORT.test(port) && Number(port) <= 65_535)) return 'malformed';
  if (!(ipv6 ? IPV6_HOST.test(host) : isPlainHost(host))) return 'malformed';
  const rest = href.slice(href.indexOf('//') + 2 + authority.length);
  return /[[\]]/.test(rest) ? 'malformed' : null;
}

/**
 * MP-CNT-004 link allowlist over the entity-decoded href. These checks decide acceptance on their
 * own: characters, scheme, then the shape of the authority or address. The platform URL parser
 * runs last and can only refuse, so its quirks on one host never widen what is accepted.
 */
export function checkLink(href: string): { ok: true; target: LinkTarget } | { ok: false; reason: LinkRejection } {
  if (/[\u0000- \u007F-\u009F\\]/.test(href) || FORBIDDEN_CHARACTER.test(href)) {
    return { ok: false, reason: 'control-or-space' };
  }
  if (href.startsWith('#')) {
    return ANCHOR_PATTERN.test(href) ? { ok: true, target: { kind: 'anchor' } } : { ok: false, reason: 'bad-anchor' };
  }
  const scheme = SCHEME_PATTERN.exec(href)?.[1]?.toLowerCase();
  if (scheme === undefined) return { ok: false, reason: 'no-scheme' };
  if (scheme === 'manifest-edition') {
    const edition = href.slice(EDITION_PREFIX.length);
    return href.startsWith(EDITION_PREFIX) && isHash(edition)
      ? { ok: true, target: { kind: 'edition', edition } }
      : { ok: false, reason: 'bad-edition-hash' };
  }
  if (scheme !== 'http' && scheme !== 'https' && scheme !== 'mailto') return { ok: false, reason: 'scheme-not-allowed' };
  if (!URL_CHARACTERS.test(href) || BAD_PERCENT.test(href)) return { ok: false, reason: 'malformed' };
  const rejection = scheme === 'mailto' ? checkMailto(href) : checkWeb(href);
  if (rejection !== null) return { ok: false, reason: rejection };
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'credentials' };
  if (url.protocol !== `${scheme}:` || (scheme === 'mailto') !== (url.host === '')) return { ok: false, reason: 'malformed' };
  return { ok: true, target: { kind: scheme === 'mailto' ? 'mailto' : 'web' } };
}
