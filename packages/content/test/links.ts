// Link cases shared by links.test.ts (Bun) and links-chromium.test.ts (Chromium over CDP).

export type Expected = { ok: true; kind: 'web' | 'mailto' | 'anchor' | 'edition' } | { ok: false };

const ZWJ = '‍';
const FOO = 'ＦＯＯ';

/** The eight inputs codex-content-conformance.md finding 3 found accepted in Bun and refused in Chromium, as href values. */
export const REPORT_INPUTS = [
  `mailto://${FOO}.test/`,
  `mailto://a${ZWJ}b.test/`,
  `MAILTO://${FOO}.test/`,
  `MAILTO://a${ZWJ}b.test/`,
];

export const FIXED: readonly (readonly [string, Expected])[] = [
  // Finding 2: credentials and non-addresses.
  ['mailto://user:secret@example.test/recipient', { ok: false }],
  ['mailto://user@example.test', { ok: false }],
  ['mailto:missing-address', { ok: false }],
  ['mailto:reader@', { ok: false }],
  ['mailto:@example.com', { ok: false }],
  ['mailto:?subject=hi', { ok: false }],
  ['mailto:', { ok: false }],
  ['mailto:a@b.c', { ok: true, kind: 'mailto' }],
  ['MAILTO:a@b.c', { ok: true, kind: 'mailto' }],
  ['mailto:first.last+tag@sub.example.org', { ok: true, kind: 'mailto' }],
  ['mailto:a@example.com,b@example.org', { ok: true, kind: 'mailto' }],
  ['mailto:a@example.com?subject=Hello%20there&body=x', { ok: true, kind: 'mailto' }],
  ['mailto:a@%E4%BE%8B%E3%81%88.jp', { ok: true, kind: 'mailto' }],
  ['mailto:a..b@example.com', { ok: false }],
  // codex-wave2 finding 5 and claude-wave2 finding 5: RFC 6068 section 2.
  ['mailto:a@example.test?subject', { ok: false }],
  ['mailto:joe@example.com?cc=bob@example.com?body=hello', { ok: false }],
  ['mailto:Mike&family@example.org', { ok: false }],
  ['mailto:%FF@example.test', { ok: false }],
  ['mailto:%22a..b%22@example.org', { ok: true, kind: 'mailto' }],
  ['mailto:a@%5B127.0.0.1%5D', { ok: true, kind: 'mailto' }],
  ['mailto:a&b@example.com', { ok: false }],
  ['mailto:a/b@example.com', { ok: false }],
  ['mailto:a=b@example.com', { ok: false }],
  ['mailto:x&cc=victim@attacker.example', { ok: false }],
  ['mailto:x@y.z?nonsense', { ok: false }],
  ['mailto:x@y.z?a/b?c=d', { ok: false }],
  ['mailto:a@b.c?', { ok: false }],
  ['mailto:a@b.c?x=%FF', { ok: false }],
  ['mailto:a@example.com#f', { ok: false }],
  ['mailto:a@example.com.', { ok: false }],
  ['mailto:a@%5Bx%5D%5D', { ok: false }],
  ['mailto:%22a%20b%22@example.org', { ok: false }],
  // RFC 6068 section 6, every example except the one marked WRONG.
  ['mailto:chris@example.com', { ok: true, kind: 'mailto' }],
  ['mailto:infobot@example.com?subject=current-issue', { ok: true, kind: 'mailto' }],
  ['mailto:infobot@example.com?body=send%20current-issue', { ok: true, kind: 'mailto' }],
  ['mailto:infobot@example.com?body=send%20current-issue%0D%0Asend%20index', { ok: true, kind: 'mailto' }],
  ['mailto:list@example.org?In-Reply-To=%3C3469A91.D10AF4C@example.com%3E', { ok: true, kind: 'mailto' }],
  ['mailto:majordomo@example.com?body=subscribe%20bamboo-l', { ok: true, kind: 'mailto' }],
  ['mailto:joe@example.com?cc=bob@example.com&body=hello', { ok: true, kind: 'mailto' }],
  ['mailto:gorby%25kremvax@example.com', { ok: true, kind: 'mailto' }],
  ['mailto:unlikely%3Faddress@example.com?blat=foop', { ok: true, kind: 'mailto' }],
  ['mailto:joe@an.example?cc=bob@an.example&body=hello', { ok: true, kind: 'mailto' }],
  ['mailto:Mike%26family@example.org', { ok: true, kind: 'mailto' }],
  ['mailto:%22not%40me%22@example.org', { ok: true, kind: 'mailto' }],
  ['mailto:%22oh%5C%5Cno%22@example.org', { ok: true, kind: 'mailto' }],
  ["mailto:%22%5C%5C%5C%22it's%5C%20ugly%5C%5C%5C%22%22@example.org", { ok: true, kind: 'mailto' }],
  ['mailto:user@example.org?subject=caf%C3%A9', { ok: true, kind: 'mailto' }],
  ['mailto:user@example.org?subject=%3D%3Futf-8%3FQ%3Fcaf%3DC3%3DA9%3F%3D', { ok: true, kind: 'mailto' }],
  ['mailto:user@example.org?subject=%3D%3Fiso-8859-1%3FQ%3Fcaf%3DE9%3F%3D', { ok: true, kind: 'mailto' }],
  ['mailto:user@example.org?subject=caf%C3%A9&body=caf%C3%A9', { ok: true, kind: 'mailto' }],
  ['mailto:user@%E7%B4%8D%E8%B1%86.example.org?subject=Test&body=NATTO', { ok: true, kind: 'mailto' }],
  // claude-wave2 finding 6: host code points the URL parser maps to other characters.
  ['https://x%E1%B2%82.test/', { ok: false }],
  ['https://x%CD%85.test/', { ok: false }],
  ['https://x%E1%8F%B8.test/', { ok: false }],
  ['https://x%E1%BE%80.test/', { ok: false }],
  ['mailto:a@x%E1%B2%82.test', { ok: false }],
  ['https://x%C3%9F.test/', { ok: true, kind: 'web' }],
  // Finding 3: the eight report inputs, as HTML attribute values and as compiled hrefs.
  ...REPORT_INPUTS.map((href) => [href, { ok: false }] as const),
  ...REPORT_INPUTS.map((href) => [href.replace(FOO, '%EF%BC%A6%EF%BC%AF%EF%BC%AF').replace(ZWJ, '%E2%80%8D'), { ok: false }] as const),
  // Hosts whose IDNA mapping is where parsers differ.
  [`https://${FOO}.test/`, { ok: false }],
  ['https://%EF%BC%A6.test/', { ok: false }],
  ['https://a%E2%80%8Db.test/', { ok: false }],
  ['https://EXAMPLE.com/', { ok: true, kind: 'web' }],
  ['https://%E4%BE%8B%E3%81%88.jp/%E3%83%91%E3%82%B9', { ok: true, kind: 'web' }],
  ['https://xn--r8jz45g.jp/', { ok: true, kind: 'web' }],
  ['https://xn--zz.example/', { ok: false }],
  ['https://xn--.example/', { ok: false }],
  // Authority shape.
  ['https://example.com:8080/a', { ok: true, kind: 'web' }],
  ['https://example.com:99999/', { ok: false }],
  // codex-wave2 finding 7: the URL parser reads the number, so leading zeros are allowed.
  ['https://example.com:000443/', { ok: true, kind: 'web' }],
  ['https://example.com:0000000000000000000000080/', { ok: true, kind: 'web' }],
  ['https://example.com:065536/', { ok: false }],
  ['https://example.com:/', { ok: false }],
  ['https://[::1]/', { ok: true, kind: 'web' }],
  ['https://[::1]:8443/x', { ok: true, kind: 'web' }],
  ['https://[zz]/', { ok: false }],
  ['https://user@x.example', { ok: false }],
  ['https://@x.example', { ok: false }],
  ['https:evil.example', { ok: false }],
  ['https:/evil.example', { ok: false }],
  ['https:///evil.example', { ok: false }],
  ['https://a_b.example/', { ok: true, kind: 'web' }],
  ['https://example.com/a?b=c#d', { ok: true, kind: 'web' }],
  ['https://example.com/a%20b', { ok: true, kind: 'web' }],
  ['https://example.com/a%zzb', { ok: false }],
  ['https://example.com/a[b]', { ok: false }],
  ['https://example.com/café', { ok: false }],
  ['https://example.com/a|b', { ok: false }],
  ['http://x.org', { ok: true, kind: 'web' }],
  ['https://0x7f.1/', { ok: true, kind: 'web' }],
  ['https://999.1.1.1/', { ok: false }],
  ['#zine-top', { ok: true, kind: 'anchor' }],
  ['javascript:alert(1)', { ok: false }],
  ['//evil.example', { ok: false }],
];

/**
 * A deterministic table of hrefs crossing schemes, authorities and tails, for the Bun and
 * Chromium agreement check.
 */
export function generatedHrefs(): string[] {
  const schemes = ['https://', 'http://', 'HTTPS://', 'mailto:', 'mailto://', 'MAILTO:'];
  const hosts = [
    'example.com', 'EXAMPLE.COM', 'a.b.c.example', 'x', 'a_b.example', 'a-b.example', '-a.example', 'a..b', 'example.com.',
    '127.0.0.1', '0x7f.1', '1.2.3.4.5', '256.1.1.1', '[::1]', '[::ffff:1.2.3.4]', '[1::2::3]', 'xn--r8jz45g.jp', 'xn--zz.example',
    'xn--a.example', 'xn--.example', 'xn--bcher-kva.de', 'XN--BCHER-KVA.de', 'xn--mnchen-3ya.de', '%E4%BE%8B%E3%81%88.jp', '%EF%BC%A6%EF%BC%AF%EF%BC%AF.test', 'a%E2%80%8Db.test', '%C3%A9.fr',
    '%C3%89.fr', '%E2%84%AA.example', '%C3%9F.de', '%CF%82.gr', '%D8%A7%D9%84.example', '%41.example', '%2E.example', '%25.example',
    'user@example.com', 'user:pass@example.com', 'example.com:80', 'example.com:65536', 'example.com:0', 'example.com:',
    `${FOO}.test`, `a${ZWJ}b.test`, 'café.fr', 'a%20b.example', '%00.example', 'a.com%2Fb',
    // IDNA edge cases: a leading combining mark, mixed direction, hyphens in positions 3 and 4, long labels.
    '%CC%81a.example', 'a%D7%90.example', '%D7%90a.example', '%D7%90%D7%91.example', 'ab--c.example', 'a'.repeat(63) + '.example',
    'a'.repeat(64) + '.example', '%C3%A9'.repeat(40) + '.example', '%C3%A9'.repeat(70) + '.example', 'xn--ab--c.example', '%D9%A1%D9%A2.example',
    '1%D9%A1.example', '%E0%A4%95%E0%A5%8D%E2%80%8D.example', '%E3%80%82.example', '%EF%BC%8E.example',
  ];
  const tails = ['', '/', '/a/b?c=d#e', '?q', '#f', '/%7Bx%7D', '/a%2', '/[x]', "/!$&'()*+,;=:@~"];
  const hrefs: string[] = [];
  for (const scheme of schemes) for (const host of hosts) for (const tail of tails) hrefs.push(scheme + host + tail);
  for (const local of ['a', 'a.b', 'a+b', '.a', 'a.', '%41', 'a%2', "!$&'*+-/=_~", '//a', 'a:b']) {
    for (const domain of ['example.com', 'x', '%E4%BE%8B.jp', '[::1]', '']) {
      for (const tail of ['', '?subject=x', '?a=b&c=d', ',b@example.com', '?']) hrefs.push(`mailto:${local}@${domain}${tail}`);
    }
  }
  return hrefs;
}
