import { describe, expect, test } from 'bun:test';
import { encodeLinkFile, inspectLink, type LinkInspection } from '@manifest/protocol/v2';
import { alternateLinkAttributes, buildFeed, exportFeed, feedFileName, feedFromLink, type Feed, type FeedResult } from '../src';
import { readBoth } from './readers';
import { EDITION_LINK, inspect, NOW, PROFILE, textPolicy } from './vectors';

function feed(result: FeedResult): Feed {
  if (!result.ok) throw new Error(`expected a feed, got ${result.code}: ${result.message}`);
  return result;
}

const verified = async (vector: typeof EDITION_LINK): Promise<Extract<LinkInspection, { status: 'verified' }>> => {
  const result = await inspect(vector);
  if (result.status !== 'verified') throw new Error(result.status);
  return result;
};

describe('a link and its one edition', () => {
  test('has exactly one item, the edition the link carries, read the same by two feed parsers', async () => {
    const inspection = await verified(EDITION_LINK);
    const { entry, size, publication } = inspection.verified;
    const result = feed(await feedFromLink(inspection, { url: EDITION_LINK.url }));

    expect(result.included).toEqual([entry.hash]);
    expect(result.omitted).toEqual([]);
    expect(result.size).toBe(size);
    for (const read of await readBoth(result.xml)) {
      expect(read.title).toBe(publication.title);
      expect(read.description).toBe(publication.description);
      expect(read.items.map((item) => item.guid)).toEqual(result.included);
      expect(read.items.map((item) => item.title)).toEqual([entry.edition.title]);
      // RFC 822 dates carry whole seconds.
      expect(read.items.map((item) => item.published?.slice(0, 19))).toEqual([entry.edition.createdAt.slice(0, 19)]);
      // The item opens the link the feed was made from.
      expect(read.items.every((item) => item.link === EDITION_LINK.url)).toBe(true);
      expect(read.link).toBe(EDITION_LINK.url);
    }
  });

  test('the excerpt is the edition document as plain text, without the heading the title repeats', async () => {
    const inspection = await verified(EDITION_LINK);
    const result = feed(await feedFromLink(inspection));
    const [read] = await readBoth(result.xml);
    const html = inspection.verified.entry.document.html;
    const heading = /^<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1];
    const description = read.items[0]!.description!;
    expect(description.length).toBeGreaterThan(20);
    if (heading) expect(description.startsWith(heading)).toBe(false);
    expect(description).not.toContain('<');
    expect(description).not.toContain('&lt;');
  });

  test('the same link gives the same bytes, and the url and file forms agree on content', async () => {
    const a = feed(await buildFeed({ form: 'url', url: EDITION_LINK.url }, { profile: PROFILE, now: NOW, contentPolicy: textPolicy }));
    const b = feed(await buildFeed({ form: 'url', url: EDITION_LINK.url }, { profile: PROFILE, now: NOW, contentPolicy: textPolicy }));
    expect(b.digest).toBe(a.digest);
    const link = (await verified(EDITION_LINK)).verified.link;
    const c = feed(await buildFeed({ form: 'file', bytes: await encodeLinkFile(link) }, { profile: PROFILE, now: NOW, contentPolicy: textPolicy }));
    expect(c.included).toEqual(a.included);
    expect(c.title).toBe(a.title);
  });

  test('the channel and items open the given link when the caller supplies one', async () => {
    const result = feed(await buildFeed({ form: 'url', url: EDITION_LINK.url }, { profile: PROFILE, now: NOW, contentPolicy: textPolicy, link: 'https://example.org/zine' }));
    expect(result.xml.match(/<link>https:\/\/example\.org\/zine<\/link>/g)).toHaveLength(1 + result.included.length);
    expect(result.xml).not.toContain(EDITION_LINK.url);
  });

  test('a snapshot carries the signed head and size, never a later edition', async () => {
    const inspection = await verified(EDITION_LINK);
    const result = feed(await feedFromLink(inspection));
    expect(result.xml).toContain(`<manifest:head>${inspection.verified.headHash}</manifest:head>`);
    expect(result.xml).toContain(`<manifest:size>${inspection.verified.size}</manifest:size>`);
    expect(result.xml).toContain(`<manifest:publisher>${inspection.verified.publisher.publisherId}</manifest:publisher>`);
    expect(result.xml).toContain(`<lastBuildDate>${new Date(inspection.verified.head.createdAt).toUTCString()}</lastBuildDate>`);
  });
});

describe('only verified links that passed the content policy', () => {
  test('a link whose content fails the policy is CONTENT_REJECTED and has no XML', async () => {
    const rejecting = await inspect(EDITION_LINK, () => ({ ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'no' }));
    expect(rejecting.status).toBe('content-rejected');
    const result = await feedFromLink(rejecting);
    expect(result).toMatchObject({ ok: false, code: 'CONTENT_REJECTED', protocolCode: 'CONTENT_POLICY_VIOLATION' });
    expect('xml' in result).toBe(false);
    const built = await buildFeed({ form: 'url', url: EDITION_LINK.url }, { profile: PROFILE, now: NOW, contentPolicy: () => ({ ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'no' }) });
    expect(built.ok ? 'feed' : built.code).toBe('CONTENT_REJECTED');
  });

  test('an expired entry has no feed (MP2-156): EXPIRED, and nothing of the entry in the failure', async () => {
    const { cases } = (await Bun.file(new URL('../../../factory/protocol-v2/vectors/expiry.json', import.meta.url)).json()) as { cases: Array<{ expect: string; why: string; nowMs: number; url: string }> };
    const expired = cases.find((c) => c.expect === 'expired' && /301 s/.test(c.why))!;
    const live = cases.find((c) => c.expect === 'verified' && /299 s/.test(c.why))!;
    const result = await buildFeed({ form: 'url', url: expired.url }, { profile: PROFILE, now: expired.nowMs, contentPolicy: textPolicy });
    expect(result).toEqual({ ok: false, code: 'EXPIRED', message: 'the issue expired on 2026-12-21T10:09:00.000Z', protocolCode: null });
    expect((await buildFeed({ form: 'url', url: live.url }, { profile: PROFILE, now: live.nowMs, contentPolicy: textPolicy })).ok).toBe(true);
  });

  test('an inspection with no content policy is CONTENT_UNCHECKED', async () => {
    const unchecked = await inspectLink({ form: 'url', url: EDITION_LINK.url }, { profile: PROFILE, now: NOW });
    expect(unchecked.status).toBe('verified-unchecked-content');
    expect(await feedFromLink(unchecked)).toMatchObject({ ok: false, code: 'CONTENT_UNCHECKED' });
  });

  test('a signature for another Studio origin is VERIFICATION_FAILED', async () => {
    const result = await buildFeed({ form: 'url', url: EDITION_LINK.url }, { now: NOW, profile: { origin: 'http://studio.manifest.localhost:8797', rpId: 'studio.manifest.localhost' }, contentPolicy: textPolicy });
    expect(result.ok ? 'feed' : result.code).toBe('VERIFICATION_FAILED');
  });

  test('a version 1 link, a draft link and a damaged link are VERIFICATION_FAILED', async () => {
    for (const url of ['https://manifest.page/read#p=H4sIAAAA', 'https://manifest.page/draft#d=AAAA', EDITION_LINK.url.slice(0, -40)]) {
      const result = await buildFeed({ form: 'url', url }, { profile: PROFILE, now: NOW, contentPolicy: textPolicy });
      expect(result.ok ? 'feed' : result.code).toBe('VERIFICATION_FAILED');
    }
  });
});

describe('escaping and characters XML cannot carry', () => {
  /** The verified inspection with its text replaced: feedFromLink trusts what verification produced. */
  async function withText(change: { publicationTitle?: string; description?: string; editionTitle?: string; html?: string }) {
    const inspection = await verified(EDITION_LINK);
    const { entry, publication } = inspection.verified;
    const edited = {
      ...inspection,
      verified: {
        ...inspection.verified,
        publication: { ...publication, title: change.publicationTitle ?? publication.title, description: change.description ?? publication.description },
        entry: { ...entry, edition: { ...entry.edition, title: change.editionTitle ?? entry.edition.title }, document: { ...entry.document, html: change.html ?? entry.document.html } },
      },
    };
    return edited as unknown as typeof inspection;
  }

  const HOSTILE = ['<script>alert(1)</script>', ']]> & </title><item>', `"quoted" & 'single' <b>`, 'Ünïcödé 日本語 🌊 ‮evil'];

  test.each(HOSTILE)('the text %p reaches both parsers unchanged and adds no markup', async (text) => {
    const result = feed(await feedFromLink(await withText({ publicationTitle: text, description: `${text} description`, editionTitle: text })));
    expect(result.xml).not.toContain('<script');
    expect(result.xml).not.toContain('<b>');
    expect(result.xml.match(/<item>/g)).toHaveLength(1);
    for (const read of await readBoth(result.xml)) {
      expect(read.title).toBe(text);
      expect(read.description).toBe(`${text} description`);
      expect(read.items.map((item) => item.title)).toEqual([text]);
    }
  });

  test('markup in the document body becomes plain text in the description', async () => {
    const result = feed(await feedFromLink(await withText({ html: '<p>A <a href="https://example.com/x">link</a> and <code>&lt;img src=x onerror=alert(1)&gt;</code> code.</p><ul><li>one</li><li>two</li></ul>' })));
    const [read, lenient] = await readBoth(result.xml);
    expect(read.items[0]!.description).toBe('A link and &lt;img src=x onerror=alert(1)&gt; code. one two');
    expect(lenient.items[0]!.description).toBe('A link and <img src=x onerror=alert(1)> code. one two');
    expect(result.xml).not.toContain('<img');
    expect(result.xml).not.toContain('example.com');
  });

  test('a long body is cut to an excerpt at a word boundary', async () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
    const result = feed(await feedFromLink(await withText({ html: `<p>${words}</p>` })));
    const description = (await readBoth(result.xml))[0].items[0]!.description!;
    expect(description.endsWith('…')).toBe(true);
    expect([...description].length).toBeLessThanOrEqual(481);
  });

  test('an edition title with a control character is omitted and reported', async () => {
    const inspection = await withText({ editionTitle: 'Bell \u0007 title' });
    const result = feed(await feedFromLink(inspection));
    expect(result.included).toEqual([]);
    expect(result.omitted).toEqual([{ editionHash: inspection.verified.entry.hash, sequence: inspection.verified.entry.sequence, reason: 'unrepresentable-text' }]);
    await readBoth(result.xml);
  });

  test('a document that no longer validates is omitted as unavailable', async () => {
    const result = feed(await feedFromLink(await withText({ html: '<script>alert(1)</script>' })));
    expect(result.omitted.map((o) => o.reason)).toEqual(['unavailable']);
    expect(result.xml).not.toContain('<script');
  });

  test('a publication title with a control character fails as UNREPRESENTABLE_TEXT', async () => {
    const result = await feedFromLink(await withText({ publicationTitle: 'Bad \u0001 name' }));
    expect(result.ok ? 'feed' : result.code).toBe('UNREPRESENTABLE_TEXT');
  });
});

describe('export and discovery', () => {
  test('the export names the file after the publication and holds the same feed', async () => {
    const file = await exportFeed({ form: 'url', url: EDITION_LINK.url }, { profile: PROFILE, now: NOW, contentPolicy: textPolicy });
    if (!file.ok) throw new Error(file.code);
    const built = feed(await buildFeed({ form: 'url', url: EDITION_LINK.url }, { profile: PROFILE, now: NOW, contentPolicy: textPolicy }));
    expect(file.digest).toBe(built.digest);
    expect(file.fileName).toBe(feedFileName(file.title));
    expect(feedFileName('  Zürich — Nachtblatt #3 ')).toBe('zurich-nachtblatt-3.rss.xml');
    expect(feedFileName('日本')).toBe('feed.rss.xml');
  });

  test('discovery attributes point at the feed file the publisher hosts', () => {
    expect(alternateLinkAttributes('https://example.org/feed.rss.xml', 'On trains')).toEqual({ rel: 'alternate', type: 'application/rss+xml', title: 'On trains', href: 'https://example.org/feed.rss.xml' });
  });
});
