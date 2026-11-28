/**
 * The structures the chosen one is compared against, measured with the same records:
 * v1 as built (one ManifestRecord per snapshot, sorted-leaf tree), (b) a hash-linked chain of
 * catalog pages, and (c) a prolly tree (content-defined chunking, as AT Protocol's MST does).
 */
import { encodeBase64Url } from '../../packages/protocol/src/base64url';
import { encodeBundleFile, formatShareUrl } from '../../packages/protocol/src/codec';
import { canonicalize, type JsonValue } from '../../packages/protocol/src/json';
import { recordHash, sha256, type Bundle, type EditionRecord, type ManifestRecord } from '../../packages/protocol/src/records';
import { assembleBundle, prepareSnapshot } from '../../packages/protocol/src/snapshot';
import { prove } from './es256';
import { bytesOf, type Issue, type Press } from './v2';

const text = (v: unknown) => canonicalize(v as JsonValue);
const digestOf = async (domain: string, v: unknown) => encodeBase64Url(await sha256(new TextEncoder().encode(`${domain}\u0000${text(v)}`)));

export type Row = {
  structure: string;
  n: number;
  headBytes: number;
  publishRecords: number;
  publishBytes: number;
  /** Bytes a one-edition link carries besides that edition's record and document, for the newest and the oldest edition. */
  linkExtraNewest: number;
  linkExtraOldest: number;
  /** Complete URL length for the newest edition; null where the structure was not encoded. */
  linkUrlChars: number | null;
  newest50Reads: number;
  newest50Bytes: number;
  allReads: number;
  allBytes: number;
  inclusionBytes: number;
  extensionBytes: number | null;
  serverState: string;
  storedBytes?: number | null;
};

// ---------------------------------------------------------------------------------------------
// v1 as built.

export async function v1Row(press: Press, issues: Issue[], n: number): Promise<Row> {
  const v1publication = { ...press.publication, v: 1 as const, rssEnabled: false } as never as Record<string, unknown>;
  const pubHash = await recordHash(v1publication as never);
  const eds = issues.slice(0, n).map((i) => ({ ...i, edition: { ...i.edition, publicationHash: pubHash } }));
  for (const i of eds) i.hash = await recordHash(i.edition);
  const manifest: ManifestRecord = {
    v: 1,
    kind: 'manifest',
    publisherId: press.publisher.publisherId,
    createdAt: '2026-11-21T12:00:00.000Z',
    publications: [{ publicationId: press.publication.publicationId, publicationHash: pubHash, head: eds.at(-1)!.hash, editions: eds.map((i) => ({ editionHash: i.hash, sequence: i.edition.sequence, title: i.edition.title, createdAt: i.edition.createdAt })) }],
    featuredEdition: null,
  };
  // The publish-time bundle Studio stores carries every edition's content; a share link is the sparse export of one.
  const newestIssue = eds.at(-1)!;
  const select = (records: never[]) =>
    prepareSnapshot({ publisher: press.publisher, authorityChain: [press.certificate as never], manifest, records, sequence: n, previous: null, createdAt: '2026-11-21T12:00:00.000Z' });
  // Studio's publish-time selection carries every edition's content; past 512 records or 1 MiB it cannot be built, so fall back to a sparse selection.
  let fullSelection = true;
  const all = await select([v1publication, ...eds.flatMap((i) => [i.edition, i.document])] as never[]).catch(() => {
    fullSelection = false;
    return select([v1publication, newestIssue.edition, newestIssue.document] as never[]);
  });
  const authorization = await prove(press.key, press.keyId, 'snapshot', all.snapshotHash, `v1 ${n}`);
  const bundle = assembleBundle(all, authorization as never);
  const newest = eds.at(-1)!;
  const keep = new Set([bundle.snapshot.publisherHash, bundle.snapshot.manifestHash, pubHash, newest.hash, newest.edition.documentHash]);
  const sparse: Bundle = { ...bundle, records: bundle.records.filter((r) => keep.has(r.hash)) };
  const compressed = await encodeBundleFile(sparse);
  const url = formatShareUrl(compressed, newest.hash);
  const leafList = all.records.length * 43;
  const head = bytesOf({ snapshot: bundle.snapshot, authorization });
  return {
    structure: 'v1 as built',
    n,
    headBytes: head,
    publishRecords: 5,
    publishBytes: bytesOf(newest.edition) + bytesOf(newest.document) + bytesOf(manifest) + leafList + head,
    linkExtraNewest: bytesOf(sparse) - bytesOf(newest.edition) - bytesOf(newest.document),
    linkExtraOldest: bytesOf(sparse) - bytesOf(newest.edition) - bytesOf(newest.document),
    linkUrlChars: url.length,
    newest50Reads: 2,
    newest50Bytes: head + bytesOf(manifest),
    allReads: 2,
    allBytes: head + bytesOf(manifest),
    inclusionBytes: sparse.records[0]!.proof.siblings.length * 43,
    extensionBytes: null,
    serverState: `sorted leaf list ${leafList} B (computed), manifest ${bytesOf(manifest)} B${fullSelection ? '' : '; the all-content publish bundle exceeds 512 records, so a sparse snapshot was measured'}`,
  };
}

// ---------------------------------------------------------------------------------------------
// (b) A hash-linked chain of pages. Page k lists editions [kP, kP+P) and names page k-1's digest.

type ChainPage = { v: 2; kind: 'chain-page'; previous: string | null; editions: EditionRecord[] };

export async function chainRow(issues: Issue[], n: number, P: number, headBytes: number): Promise<Row> {
  const pages: ChainPage[] = [];
  const digests: string[] = [];
  for (let start = 0; start < n; start += P) {
    const page: ChainPage = { v: 2, kind: 'chain-page', previous: digests.at(-1) ?? null, editions: issues.slice(start, Math.min(n, start + P)).map((i) => i.edition) };
    pages.push(page);
    digests.push(await digestOf('manifest:chain-page:2', page));
  }
  const sizes = pages.map(bytesOf);
  const newest = issues[n - 1]!;
  // A one-edition link proves its page is reachable from the head: every page from the newest back to its own.
  const oldestProof = sizes.reduce((a, s) => a + s, 0) - bytesOf(issues[0]!.edition);
  const newestProof = sizes.at(-1)! - bytesOf(newest.edition);
  let reads = 1;
  let listed = 0;
  let bytes = headBytes;
  for (let k = pages.length - 1; k >= 0 && listed < Math.min(50, n); k--, reads++) {
    listed += pages[k]!.editions.length;
    bytes += sizes[k]!;
  }
  return {
    structure: `(b) page chain P=${P}`,
    n,
    headBytes,
    publishRecords: 4,
    publishBytes: bytesOf(newest.edition) + bytesOf(newest.document) + sizes.at(-1)! + headBytes,
    linkExtraNewest: headBytes + newestProof,
    linkExtraOldest: headBytes + oldestProof,
    linkUrlChars: null,
    newest50Reads: reads,
    newest50Bytes: bytes,
    allReads: 1 + pages.length,
    allBytes: headBytes + sizes.reduce((a, s) => a + s, 0),
    inclusionBytes: oldestProof,
    extensionBytes: sizes.at(-1)! + (n % P === 1 && n > 1 ? sizes.at(-2)! : 0),
    serverState: 'pages only',
  };
}

// ---------------------------------------------------------------------------------------------
// (c) A prolly tree: a chunk ends after an entry whose digest's first byte is below 256/F.

type ProllyNode = { v: 2; kind: 'prolly'; level: number; entries: (EditionRecord | { first: number; digest: string })[] };
type Built = { nodes: Map<string, ProllyNode>; levels: { digest: string; first: number; last: number }[][]; root: string };

async function buildProlly(issues: Issue[], n: number, F: number): Promise<Built> {
  const nodes = new Map<string, ProllyNode>();
  const boundary = (hash: string) => Buffer.from(hash, 'base64url')[0]! < 256 / F;
  let items: { entry: ProllyNode['entries'][number]; key: string; first: number; last: number }[] = issues.slice(0, n).map((i) => ({ entry: i.edition, key: i.hash, first: i.edition.sequence, last: i.edition.sequence }));
  const levels: Built['levels'] = [];
  for (let level = 0; ; level++) {
    const chunks: (typeof items)[] = [[]];
    for (const item of items) {
      chunks.at(-1)!.push(item);
      if (boundary(item.key)) chunks.push([]);
    }
    if (chunks.at(-1)!.length === 0) chunks.pop();
    const next: typeof items = [];
    const row: Built['levels'][number] = [];
    for (const chunk of chunks) {
      const node: ProllyNode = { v: 2, kind: 'prolly', level, entries: chunk.map((c) => c.entry) };
      const digest = await digestOf('manifest:prolly:2', node);
      nodes.set(digest, node);
      row.push({ digest, first: chunk[0]!.first, last: chunk.at(-1)!.last });
      next.push({ entry: { first: chunk[0]!.first, digest }, key: digest, first: chunk[0]!.first, last: chunk.at(-1)!.last });
    }
    levels.push(row);
    if (next.length === 1) return { nodes, levels, root: next[0]!.key };
    items = next;
  }
}

/** Bytes of the nodes on the path from the root to the leaf holding sequence s. */
const pathBytes = (t: Built, s: number) => t.levels.reduce((sum, row) => sum + bytesOf(t.nodes.get(row.find((x) => x.first <= s && s <= x.last)!.digest)), 0);

export async function prollyRow(issues: Issue[], n: number, F: number, headBytes: number): Promise<Row> {
  const t = await buildProlly(issues, n, F);
  const before = n > 1 ? await buildProlly(issues, n - 1, F) : null;
  const added = [...t.nodes.keys()].filter((d) => !before?.nodes.has(d));
  const newest = issues[n - 1]!;
  const leaves = t.levels[0]!;
  let reads = 1 + (t.levels.length - 1);
  let listed = 0;
  let bytes = headBytes;
  for (let k = leaves.length - 1; k >= 0 && listed < Math.min(50, n); k--) {
    if (k < leaves.length - 1) reads++;
    listed += t.nodes.get(leaves[k]!.digest)!.entries.length;
    bytes += bytesOf(t.nodes.get(leaves[k]!.digest));
  }
  for (let l = 1; l < t.levels.length; l++) bytes += bytesOf(t.nodes.get(t.levels[l]!.at(-1)!.digest));
  const all = [...t.nodes.values()].reduce((a, x) => a + bytesOf(x), 0);
  return {
    structure: `(c) prolly F=${F}`,
    n,
    headBytes,
    publishRecords: 3 + added.length,
    publishBytes: bytesOf(newest.edition) + bytesOf(newest.document) + headBytes + added.reduce((a, d) => a + bytesOf(t.nodes.get(d)), 0),
    linkExtraNewest: headBytes + pathBytes(t, n) - bytesOf(newest.edition),
    linkExtraOldest: headBytes + pathBytes(t, 1) - bytesOf(issues[0]!.edition),
    linkUrlChars: null,
    newest50Reads: reads,
    newest50Bytes: bytes,
    allReads: 1 + t.nodes.size,
    allBytes: headBytes + all,
    inclusionBytes: Math.max(pathBytes(t, 1), pathBytes(t, n)),
    extensionBytes: n > 1 ? pathBytes(t, n - 1) : 0,
    serverState: `nodes only (${t.nodes.size}, depth ${t.levels.length})`,
  };
}
