import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { serializeInert, validateInertHtml, type PolicyViolationReason } from '../src';

const spec = (path: string) => JSON.parse(readFileSync(new URL(`../../../spec/${path}`, import.meta.url), 'utf8'));
const HASH = 'InvwB0OwLHVsMiU9QTvPJqLZVRDwhV99zUI9c_m4di0';
const OTHER_HASH = 'FVpwpzqsgKFeoeG2Jr5IvxRLX-OCIV9o7B7e1AQk6yU';

function rejects(html: string, reason: PolicyViolationReason) {
  const result = validateInertHtml(html);
  expect(result).toMatchObject({ ok: false, code: 'CONTENT_POLICY_VIOLATION', reason });
}

describe('conformance fixtures', () => {
  test('the canonical document validates and round-trips to the same bytes', () => {
    const { html } = spec('conformance/fixtures/document.canonical.json');
    const result = validateInertHtml(html);
    if (!result.ok) throw new Error(result.reason);
    expect(serializeInert(result.nodes)).toBe(html);
    expect(result.nodes[0]).toEqual({ type: 'element', tag: 'h1', attrs: { id: 'zine-title' }, children: [{ type: 'text', value: 'Fixture' }] });
  });

  test('the signed unsafe document is a content policy violation', () => {
    const bundle = spec('conformance/fixtures/signed-unsafe-html.bundle.json');
    const document = bundle.records.find((entry: { record: { kind: string } }) => entry.record.kind === 'document').record;
    rejects(document.html, 'disallowed-element');
  });
});

describe('accepted markup', () => {
  test.each([
    ['links of every allowed kind', `<p><a href="https://example.com/a?b#c" title="t">w</a><a href="http://x.org">h</a><a href="mailto:a@b.c">m</a><a href="#zine-intro">i</a><a href="manifest-edition:${HASH}">e</a></p>`],
    ['an image with alt', `<p><img data-asset="${HASH}" alt="cat"></p>`],
    ['an image written with a trailing solidus', `<p><img data-asset="${HASH}"/></p>`],
    ['code with a language', '<pre><code data-language="c++">x\n</code></pre>'],
    ['the largest ordered list start', '<ol start="9007199254740991"><li>a</li></ol>'],
    ['whitespace between list items', '<ul>\n<li>a</li>\n</ul>'],
    ['bare phrasing in a list item and at the root', '<ul><li>a<ul><li>b</li></ul></li></ul>text'],
    ['an empty document', ''],
    ['limits at their bounds', `<h1 id="zine-${'a'.repeat(64)}">x</h1><p><img data-asset="${HASH}" alt="${'😀'.repeat(2048)}"><code data-language="${'a'.repeat(32)}">x</code><a href="https://x.example" title="${'😀'.repeat(1024)}">x</a></p>`],
  ])('%s', (_name, html) => {
    expect(validateInertHtml(html).ok).toBe(true);
  });

  test('reports referenced assets and editions for the caller to check against the manifest', () => {
    const result = validateInertHtml(
      `<p><img data-asset="${HASH}"><img data-asset="${HASH}"><a href="manifest-edition:${OTHER_HASH}">x</a></p>`,
    );
    expect(result).toMatchObject({ ok: true, assetHashes: [HASH], editionHashes: [OTHER_HASH] });
  });

  test('the validated tree is frozen', () => {
    const result = validateInertHtml('<p>a</p>');
    if (!result.ok) throw new Error(result.reason);
    expect(Object.isFrozen(result.nodes)).toBe(true);
    expect(Object.isFrozen(result.nodes[0])).toBe(true);
  });
});

const hostile: [string, string, PolicyViolationReason][] = [
  ['script', '<p>x</p><script>alert(1)</script>', 'disallowed-element'],
  ['uppercase script', '<SCRIPT>alert(1)</SCRIPT>', 'disallowed-element'],
  ['style', '<style>p{}</style>', 'disallowed-element'],
  ['iframe', '<iframe></iframe>', 'disallowed-element'],
  ['template', '<template><p>x</p></template>', 'disallowed-element'],
  ['table', '<table></table>', 'disallowed-element'],
  ['svg namespace', '<svg><p>x</p></svg>', 'disallowed-element'],
  ['mathml namespace', '<math><mi>x</mi></math>', 'disallowed-element'],
  ['cdata', '<p><![CDATA[x]]></p>', 'parse-error'],
  ['event handler', '<p onclick="alert(1)">x</p>', 'disallowed-attribute'],
  ['style attribute', '<p style="color:red">x</p>', 'disallowed-attribute'],
  ['class attribute', '<em class="x">x</em>', 'disallowed-attribute'],
  ['arbitrary data attribute', '<p data-x="1">x</p>', 'disallowed-attribute'],
  ['role attribute', '<p role="button">x</p>', 'disallowed-attribute'],
  ['img src', `<p><img data-asset="${HASH}" src="https://x/y.png"></p>`, 'disallowed-attribute'],
  ['img with only src', '<p><img src="x.png"></p>', 'disallowed-attribute'],
  ['img without data-asset', '<p><img alt="x"></p>', 'missing-attribute'],
  ['short asset hash', '<p><img data-asset="abc"></p>', 'invalid-attribute'],
  ['anchor without href', '<p><a>x</a></p>', 'missing-attribute'],
  ['javascript link', '<a href="javascript:alert(1)">x</a>', 'unsafe-link'],
  ['mixed-case javascript link', '<a href="JaVaScRiPt:alert(1)">x</a>', 'unsafe-link'],
  ['entity-encoded scheme letter', '<a href="&#x6a;avascript:alert(1)">x</a>', 'unsafe-link'],
  ['tab-obfuscated scheme', '<a href="java&#9;script:alert(1)">x</a>', 'unsafe-link'],
  ['newline-obfuscated scheme', '<a href="java&#x0A;script:alert(1)">x</a>', 'unsafe-link'],
  ['leading-space scheme', '<a href=" javascript:alert(1)">x</a>', 'unsafe-link'],
  ['vbscript link', '<a href="vbscript:x">x</a>', 'unsafe-link'],
  ['data link', '<a href="data:text/html,x">x</a>', 'unsafe-link'],
  ['blob link', '<a href="blob:https://x/1">x</a>', 'unsafe-link'],
  ['file link', '<a href="file:///etc/passwd">x</a>', 'unsafe-link'],
  ['protocol-relative link', '<a href="//evil.example">x</a>', 'unsafe-link'],
  ['backslash link', '<a href="https:\\\\evil.example">x</a>', 'unsafe-link'],
  ['single-slash https', '<a href="https:/evil.example">x</a>', 'unsafe-link'],
  ['slashless https', '<a href="https:evil.example">x</a>', 'unsafe-link'],
  ['credentials', '<a href="https://user:pass@x.example">x</a>', 'unsafe-link'],
  ['username only', '<a href="https://user@x.example">x</a>', 'unsafe-link'],
  ['empty userinfo', '<a href="https://@x.example">x</a>', 'unsafe-link'],
  ['relative link', '<a href="page.html">x</a>', 'unsafe-link'],
  ['anchor outside the zine prefix', '<a href="#top">x</a>', 'unsafe-link'],
  ['short edition hash', '<a href="manifest-edition:abc">x</a>', 'unsafe-link'],
  ['title over 1,024 scalars', `<a href="https://x.example" title="${'😀'.repeat(1025)}">x</a>`, 'invalid-attribute'],
  ['alt over 2,048 scalars', `<p><img data-asset="${HASH}" alt="${'😀'.repeat(2049)}"></p>`, 'invalid-attribute'],
  ['code language over 32 characters', `<p><code data-language="${'a'.repeat(33)}">x</code></p>`, 'invalid-attribute'],
  ['heading id over 64 characters', `<h1 id="zine-${'a'.repeat(65)}">x</h1>`, 'invalid-attribute'],
  ['C0 control in text', '<p>a\u0001b</p>', 'forbidden-character'],
  ['C0 control in a link', '<a href="https://x.example/\u0001">x</a>', 'forbidden-character'],
  ['carriage return', '<p>a\r\nb</p>', 'forbidden-character'],
  ['NUL', '<p>a\u0000b</p>', 'forbidden-character'],
  ['DEL', '<p>a\u007Fb</p>', 'forbidden-character'],
  ['noncharacter', '<p>﷐</p>', 'forbidden-character'],
  ['lone surrogate', '<p>\uD800</p>', 'forbidden-character'],
  ['comment', '<p>a</p><!-- hidden -->', 'comment'],
  ['processing instruction', '<p>a</p><?php x ?>', 'parse-error'],
  ['doctype', '<!DOCTYPE html><p>a</p>', 'doctype'],
  ['duplicate attribute', `<p><img data-asset="${HASH}" data-asset="${OTHER_HASH}"></p>`, 'duplicate-attribute'],
  ['nested anchors', '<a href="https://a.example"><a href="https://b.example">x</a></a>', 'nested-anchor'],
  ['anchor nested through emphasis', '<a href="https://a.example"><em><a href="https://b.example">x</a></em></a>', 'nested-anchor'],
  ['duplicate heading ids', '<h2 id="zine-a">a</h2><h3 id="zine-a">b</h3>', 'duplicate-heading-id'],
  ['heading id without prefix', '<h1 id="title">a</h1>', 'invalid-attribute'],
  ['ordered list start zero', '<ol start="0"><li>a</li></ol>', 'invalid-attribute'],
  ['ordered list start past the safe range', '<ol start="9007199254740992"><li>a</li></ol>', 'invalid-attribute'],
  ['code language with a space', '<pre><code data-language="a b">x</code></pre>', 'invalid-attribute'],
  ['implied paragraph end', '<p>a<p>b</p>', 'invalid-nesting'],
  ['implied list item end', '<ul><li>a<li>b</li></ul>', 'invalid-nesting'],
  ['unclosed element', '<p>a', 'unbalanced-tags'],
  ['misnested formatting', '<strong>a<em>b</strong>c</em>', 'unbalanced-tags'],
  ['stray end tag', '<p>a</p></em>', 'unbalanced-tags'],
  ['void end tag', '<p>a</br></p>', 'unbalanced-tags'],
  ['end tag with attributes', '<p>a</p class="x">', 'parse-error'],
  ['self-closing paragraph', '<p/>', 'parse-error'],
  ['entity without semicolon', '<p>&nbsp</p>', 'parse-error'],
  ['block in paragraph', '<p><ul><li>a</li></ul></p>', 'invalid-nesting'],
  ['list item at the root', '<li>a</li>', 'invalid-nesting'],
  ['text directly in a list', '<ul>a<li>b</li></ul>', 'invalid-nesting'],
  ['text directly in pre', '<pre>x</pre>', 'invalid-nesting'],
  ['pre newline the parser would drop', '<pre>\n<code>x</code></pre>', 'invalid-nesting'],
  ['element inside code', '<p><code><em>x</em></code></p>', 'invalid-nesting'],
  ['heading inside heading', '<h1><h2>x</h2></h1>', 'invalid-nesting'],
];

describe('hostile corpus', () => {
  test.each(hostile)('%s', (_name, html, reason) => rejects(html, reason));
});

describe('budgets', () => {
  const nest = (depth: number) => '<blockquote>'.repeat(depth) + '</blockquote>'.repeat(depth);

  test('UTF-8 bytes: 262,144 passes and 262,145 fails', () => {
    const atLimit = `<p>${'€'.repeat(87_379)}</p>`;
    expect(new TextEncoder().encode(atLimit).length).toBe(262_144);
    expect(validateInertHtml(atLimit).ok).toBe(true);
    rejects(`<p>${'€'.repeat(87_379)}a</p>`, 'too-large');
  });

  test('nodes: 20,000 pass and 20,001 fail', () => {
    expect(validateInertHtml('<br>'.repeat(20_000)).ok).toBe(true);
    rejects('<br>'.repeat(20_001), 'too-many-nodes');
  });

  test('element depth: 32 passes and 33 fails', () => {
    expect(validateInertHtml(nest(32)).ok).toBe(true);
    rejects(nest(33), 'too-deep');
  });

  test('a void element at depth 33 fails', () => {
    rejects(`${'<blockquote>'.repeat(32)}<hr>${'</blockquote>'.repeat(32)}`, 'too-deep');
  });
});

test('validation runs without DOM globals', () => {
  expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
  expect(validateInertHtml('<p>a</p>').ok).toBe(true);
});

test('the reader entry bundles for browsers and Workers without touching document', async () => {
  const build = await Bun.build({ entrypoints: [new URL('../src/reader.ts', import.meta.url).pathname], target: 'browser' });
  expect(build.success).toBe(true);
  const code = await build.outputs[0]!.text();
  expect(code).not.toContain('document.createElement');
  expect(code).not.toContain('micromark');
});
