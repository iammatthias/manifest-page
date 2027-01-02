// The entries of a short-link list as the reader collects them across items pages (DESIGN 34.5, 34.13),
// and as Studio does, so both agree on what the list shows (34.19 item 5).
import { encodeBase64Url } from '@manifest/protocol';
import { EXPIRY_ALLOWANCE_SECONDS, type PublicationRecord2 } from '@manifest/protocol/v2';
import type { OpenedItem } from '@manifest/short/item';

export interface Entry {
  slug: string;
  href: string;
  hash: string;
  sequence: number;
  title: string;
  createdAt: string;
  /** The publication as this issue was published: its name and look. */
  publication: PublicationRecord2;
  expiresAt: string | null;
}

export function entryOf(slug: string, { issueKey, verified }: OpenedItem): Entry {
  const { entry } = verified;
  return {
    slug,
    href: `/s/${slug}#k=${encodeBase64Url(issueKey)}`,
    hash: entry.hash,
    sequence: entry.sequence,
    title: entry.edition.title,
    createdAt: entry.edition.createdAt,
    publication: entry.publication,
    expiresAt: verified.expiresAt,
  };
}

/** State across pages (34.13): one entry per edition; two entries that claim one sequence with different hashes both go, wherever they were. */
export class Listing {
  readonly entries = new Map<string, Entry>();
  /** How many items the Worker sent, whether or not they checked out. */
  served = 0;
  private readonly bySequence = new Map<number, string>();
  private readonly conflicted = new Set<number>();

  add(entry: Entry) {
    if (this.conflicted.has(entry.sequence) || this.entries.has(entry.hash)) return;
    const claimed = this.bySequence.get(entry.sequence);
    if (claimed !== undefined && claimed !== entry.hash) {
      this.conflicted.add(entry.sequence);
      this.entries.delete(claimed);
      return;
    }
    this.bySequence.set(entry.sequence, entry.hash);
    this.entries.set(entry.hash, entry);
  }

  /** Whether an entry claims this number, shown or not: another edition under it would hide both. */
  claims(sequence: number): boolean {
    return this.bySequence.has(sequence);
  }

  /** The entries still within their signed expiry and grace, by sequence. */
  live(now = Date.now()): Entry[] {
    return [...this.entries.values()].filter((entry) => entry.expiresAt === null || now <= Date.parse(entry.expiresAt) + EXPIRY_ALLOWANCE_SECONDS * 1000).sort((a, b) => a.sequence - b.sequence);
  }
}
