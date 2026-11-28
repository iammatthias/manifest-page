// Acceptance through independent tools: libxml2's xmllint for well-formedness, and two feed
// parsers built on different XML stacks (rss-parser on xml2js/sax, @rowanmanning/feed-parser on
// fast-xml-parser). Each returns the items as plain data so tests compare what a reader shows.
import { parseFeed } from '@rowanmanning/feed-parser';
import Parser from 'rss-parser';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type ReadItem = { guid: string | null; title: string | null; link: string | null; published: string | null; description: string | null };
export type ReadFeed = { title: string | null; link: string | null; description: string | null; items: ReadItem[] };

/** libxml2 parses the document strictly; returns its complaint, or null when well-formed. */
export function xmllint(xml: string): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-rss-'));
  const path = join(dir, 'feed.xml');
  writeFileSync(path, xml);
  const run = Bun.spawnSync(['xmllint', '--noout', '--nonet', path]);
  return run.exitCode === 0 ? null : new TextDecoder().decode(run.stderr);
}

export async function withRssParser(xml: string): Promise<ReadFeed> {
  const feed = await new Parser().parseString(xml);
  return {
    title: feed.title ?? null,
    link: feed.link ?? null,
    description: feed.description ?? null,
    items: feed.items.map((item) => ({
      guid: item.guid ?? null,
      title: item.title ?? null,
      link: item.link ?? null,
      published: item.isoDate ?? null,
      description: item.content ?? null,
    })),
  };
}

export function withFeedParser(xml: string): ReadFeed {
  const feed = parseFeed(xml);
  return {
    title: feed.title,
    link: feed.url,
    description: feed.description,
    items: feed.items.map((item) => ({
      guid: item.id,
      title: item.title,
      link: item.url,
      published: item.published?.toISOString() ?? null,
      description: item.description,
    })),
  };
}

/** Both parsers' readings, after checking the document is well-formed. */
export async function readBoth(xml: string): Promise<[ReadFeed, ReadFeed]> {
  const problem = xmllint(xml);
  if (problem !== null) throw new Error(`xmllint rejected the feed: ${problem}`);
  return [await withRssParser(xml), withFeedParser(xml)];
}
