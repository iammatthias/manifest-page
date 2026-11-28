/**
 * Local feed export for Studio and the CLI: the feed XML as a file, from a link or file the
 * caller already holds. It is a snapshot (MP2-089). It changes nothing, writes nothing and sends
 * nothing; a newer edition needs a newer link and a new export. Hosting the file is the
 * publisher's separate action.
 */
import { buildFeed, type BuildOptions, type Feed, type FeedFailure } from './feed';

export type FeedFile = Feed & { fileName: string };

/** A file name from the channel title: lower-case ASCII words joined by hyphens, then `.rss.xml`. */
export function feedFileName(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'feed'}.rss.xml`;
}

export async function exportFeed(source: Parameters<typeof buildFeed>[0], options: BuildOptions): Promise<FeedFile | FeedFailure> {
  const result = await buildFeed(source, options);
  return result.ok ? { ...result, fileName: feedFileName(result.title) } : result;
}
