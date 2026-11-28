/**
 * The version 2 size model and vector generator: `bun factory/protocol-v2/model.ts`.
 * Writes factory/protocol-v2/results.md (the comparison) and factory/protocol-v2/vectors/*.json.
 * Every signature is a deterministic software-key fixture (es256.ts), never a passkey ceremony.
 */
import { compileMarkdown } from '../../packages/content/src/index';
import { validateInertHtml } from '../../packages/content/src/reader';
import { decodeBase64Url, encodeBase64Url } from '../../packages/protocol/src/base64url';
import { encodeLinkUrl } from '../../packages/protocol/src/v2/codec';
import { canonicalize, type JsonValue } from '../../packages/protocol/src/json';
import { recordHash } from '../../packages/protocol/src/records';
import { chainRow, prollyRow, v1Row, type Row } from './alternatives';
import { checkProof } from './es256';
import { writeVectors } from './vectors';
import {
  bytesOf,
  consistencyProof,
  extendsFromStore,
  foldPeaks,
  frontierOf,
  headHash,
  headProofCommitment,
  leavesOracle,
  lastPagePath,
  nodeHash,
  listNewest,
  makeIssue,
  makeLink,
  makePress,
  nodeOf,
  nodeRangesCompletedAt,
  pageOf,
  pageRanges,
  peaks,
  publishItems,
  signHead,
  Store,
  verifyConsistency,
  verifyLink,
  walker,
  type Issue,
  type Link,
  type Log,
  type SignedHead,
} from './v2';

const OUT = new URL('.', import.meta.url).pathname;
let storedRows: number[][] = [];
const text = (v: unknown) => canonicalize(v as JsonValue);
const MAX = 2_100;
const SIZES = [1, 10, 200, 2_000];
const P = 32;

/** A deterministic PRNG, so titles, dates and text windows reproduce. */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ADJ = ['quiet', 'late', 'small', 'second', 'borrowed', 'northern', 'paper', 'lost', 'open', 'slow', 'winter', 'last', 'common', 'wild', 'early', 'local', 'other', 'unfinished', 'kitchen', 'long'];
const NOUN = ['river', 'garden', 'letters', 'bicycles', 'radio', 'harbour', 'library', 'printers', 'weather', 'maps', 'neighbours', 'bread', 'trains', 'staircase', 'orchard', 'archive', 'night shift', 'market', 'tide', 'workshop', 'photographs', 'field', 'ferry', 'chorus'];
const FORMS = [
  (a: string, n: string, m: string) => `Notes on the ${a} ${n}`,
  (a: string, n: string, m: string) => `What the ${n} remembers`,
  (a: string, n: string, m: string) => `${a[0]!.toUpperCase()}${a.slice(1)} ${n}, ${m}`,
  (a: string, n: string, m: string) => `A ${a} guide to ${m}`,
  (a: string, n: string, m: string) => `Between the ${n} and the ${m}`,
  (a: string, n: string, m: string) => `On ${m}`,
  (a: string, n: string, m: string) => `Letters from the ${a} ${n}`,
  (a: string, n: string, m: string) => `How we fixed the ${n}`,
];
export const titleOf = (sequence: number) => {
  const r = rng(sequence * 977);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  return pick(FORMS)(pick(ADJ), pick(NOUN), pick(NOUN));
};

/** Editions with realistic titles, irregular dates and bodies cut from consecutive, non-overlapping windows of the spec's prose. */
export async function makeIssues(press: Awaited<ReturnType<typeof makePress>>, count: number, words = 250): Promise<Issue[]> {
  const md = await Promise.all(['PRD', 'PRODUCT', 'OVERVIEW', 'PROTOCOL', 'ARCHITECTURE', 'CONTENT', 'DATA', 'DRAFTS', 'PRINT', 'API', 'HUMAN-AGENTS', 'QA-FACTORY'].map((f) => Bun.file(new URL(`../../spec/${f}.md`, import.meta.url)).text()));
  const all = md.join(' ').replace(/[^A-Za-z0-9.,;'"?!\s]/g, ' ').split(/\s+/).filter(Boolean);
  const issues: Issue[] = [];
  const r = rng(words);
  let at = Date.parse('2024-03-02T08:14:09.000Z');
  for (let s = 1; s <= count; s++) {
    const start = ((s - 1) * words) % (all.length - words);
    const chosen = all.slice(start, start + words);
    const paragraphs: string[] = [];
    for (let i = 0; i < chosen.length; i += 80) paragraphs.push(chosen.slice(i, i + 80).join(' '));
    const title = titleOf(s);
    const compiled = compileMarkdown(`# ${title}\n\n${paragraphs.join('\n\n')}`, []);
    if (!compiled.ok) throw new Error('fixture Markdown did not compile');
    at += Math.floor((0.5 + r() * 13) * 86_400_000) + Math.floor(r() * 1000);
    issues.push(await makeIssue(press, s, issues.at(-1)?.hash ?? null, compiled.html, title, new Date(at).toISOString()));
  }
  return issues;
}

/** The link's URL in pack format 1 (DESIGN.md section 21), from the package's own encoder. */
export const linkUrl = async (link: Link) => encodeLinkUrl(JSON.parse(text(link)));

/** A log over the first n leaves that reuses one oracle: MTH(D[a:b]) depends only on those leaves. */
const logAt = (full: Log, n: number): Log => ({ ...full, n, leaves: full.leaves.slice(0, n), issues: full.issues.slice(0, n), root: new Uint8Array() as never });

async function main() {
  const press = await makePress();
  const t0 = performance.now();
  const issues = await makeIssues(press, MAX);
  const full = await leavesOracle(issues.map((i) => decodeBase64Url(i.hash)));
  const fullLog: Log = { n: MAX, P, leaves: issues.map((i) => decodeBase64Url(i.hash)), root: full.root, oracle: full.oracle, issues };
  const at = async (n: number, p = P): Promise<Log> => ({ ...logAt(fullLog, n), P: p, root: await full.oracle({ start: 0, size: n }) });
  console.error(`issues built in ${(performance.now() - t0).toFixed(0)} ms`);

  // -------------------------------------------------------------------------------------------
  // Structural checks the design relies on, for every size 1..MAX.
  const checks: string[] = [];
  for (let n = 1; n <= MAX; n++) {
    const root = await full.oracle({ start: 0, size: n });
    const fold = await foldPeaks(await Promise.all(peaks(n).map((r) => full.oracle(r))));
    if (encodeBase64Url(fold) !== encodeBase64Url(root)) throw new Error(`fold of peaks differs from the root at ${n}`);
    for (const p of [16, 32, 64]) {
      let acc = await full.oracle(pageRanges(n, p).at(-1)!);
      for (const sibling of lastPagePath(n, p)) acc = await nodeHash(await full.oracle(sibling), acc);
      if (encodeBase64Url(acc) !== encodeBase64Url(root)) throw new Error(`last page does not fold to the root at n=${n}, P=${p}`);
    }
  }
  checks.push(`fold of peaks equals the RFC 9162 root, and the last page is a node on the right edge whose left siblings fold to the root, for every n in 1..${MAX} and P in {16, 32, 64}`);
  let pairs = 0;
  for (let n = 1; n <= 80; n++) {
    for (let m = 1; m < n; m++) {
      const proof = await consistencyProof(m, n, full.oracle);
      if (!(await verifyConsistency(m, n, await full.oracle({ start: 0, size: m }), await full.oracle({ start: 0, size: n }), proof))) throw new Error(`consistency ${m}->${n}`);
      if (await verifyConsistency(m, n, await full.oracle({ start: 0, size: m }), await full.oracle({ start: 0, size: n }), proof.slice(1))) throw new Error(`truncated consistency accepted ${m}->${n}`);
      pairs++;
    }
  }
  checks.push(`RFC 9162 consistency proofs generate and verify for all ${pairs} pairs 0<m<n<=80, and every proof with its first hash removed is rejected`);

  // -------------------------------------------------------------------------------------------
  // The hosted store, filled the way publishing fills it: one publish at a time, P = 32.
  const stores = new Map<number, Store>();
  const heads = new Map<number, SignedHead>();
  const publishes: { n: number; p: number; writes: number; bytes: number }[] = [];
  const unsigned = { profile: 'webauthn-es256-v1' } as never;
  const stored = new Map<number, { written: number; referenced: number }>();
  for (const p of [16, 32, 64]) {
    const store = new Store();
    stores.set(p, store);
    for (let n = 1; n <= MAX; n++) {
      if (p === P && SIZES.includes(n - 1)) {
        // Everything written so far (superseded last pages and frontiers included) against what the head of n - 1 references.
        const written = [...store.values].filter(([k]) => !k.startsWith('head:')).reduce((a, [, v]) => a + v.length, 0);
        const m = n - 1;
        const log = await at(m, p);
        let referenced = text(press.publisher).length + text(press.certificate).length + text(press.publication).length;
        for (const i of issues.slice(0, m)) referenced += text(i.edition).length + text(i.document).length;
        for (const r of pageRanges(m, p)) referenced += text(pageOf(log, r)).length;
        for (let s = 2 * p; s <= m; s *= 2) for (let start = 0; start + s <= m; start += s) referenced += text(await nodeOf(log, { start, size: s })).length;
        if (peaks(m).length > 1) referenced += text(await frontierOf(log)).length;
        stored.set(m, { written, referenced });
      }
      const log = await at(n, p);
      const signed: SignedHead = p === P && SIZES.includes(n) ? await signHead(press, log, n) : { head: { ...(await signHead_unsigned(press, log, n)) }, authorization: unsigned };
      const items = await publishItems(press, log, signed, n === 1);
      store.put(items);
      if (p === P && SIZES.includes(n)) heads.set(n, signed);
      publishes.push({ n, p, writes: items.length, bytes: items.reduce((a, i) => a + i.text.length, 0) });
    }
  }

  const rows: Row[] = [];
  const linkRows: { n: number; which: string; total: number; extra: number; url: number; pathHashes: number }[] = [];
  const walkRows: { n: number; newestReads: number; newestBytes: number; allReads: number; ext1Reads: number; ext1Bytes: number; extHalfReads: number; extHalfBytes: number; extOk: boolean }[] = [];
  for (const n of SIZES) {
    const log = await at(n);
    const signed = heads.get(n)!;
    const store = stores.get(P)!;
    const ownBytes = (i: number) => bytesOf(issues[i]!.edition) + bytesOf(issues[i]!.document);
    let newestExtra = 0;
    let oldestExtra = 0;
    for (const [which, index] of [['newest', n - 1], ['oldest', 0]] as const) {
      const link = await makeLink(press, log, signed, index);
      const checked = await verifyLink(link);
      if (!checked.ok) throw new Error(`link does not verify: ${checked.message}`);
      const extra = bytesOf(link) - ownBytes(index);
      if (which === 'newest') newestExtra = extra;
      else oldestExtra = extra;
      linkRows.push({ n, which, total: bytesOf(link), extra, url: (await linkUrl(link)).length, pathHashes: link.path.length });
    }
    // Walks from the store, counting every key read (the head read included).
    store.reads = 0;
    store.bytesRead = 0;
    store.get(`head:${press.publication.publicationId}`);
    const newest = await listNewest(store, signed.head, P, 50);
    const newestReads = store.reads;
    const newestBytes = store.bytesRead;
    if (newest.size < Math.min(50, n)) throw new Error('listing came up short');
    store.reads = 0;
    const walk = walker(store, signed.head, P);
    store.bytesRead = 0;
    for (const range of pageRanges(n, P)) await walk.pageAt(range);
    const allReads = store.reads + 1;
    const allBytes = store.bytesRead + bytesOf(signed);
    const ext = async (m: number) => {
      if (m < 1 || m >= n) return { reads: 0, bytes: 0, ok: true };
      const older = (await signHead_unsigned(press, await at(m), m)) as never;
      store.reads = 0;
      const ok = await extendsFromStore(store, older, signed.head, P);
      const proof = await consistencyProof(m, n, log.oracle);
      return { reads: store.reads, bytes: proof.length * 43, ok };
    };
    const e1 = await ext(n - 1);
    const eh = await ext(Math.floor(n / 2));
    walkRows.push({ n, newestReads, newestBytes, allReads, ext1Reads: e1.reads, ext1Bytes: e1.bytes, extHalfReads: eh.reads, extHalfBytes: eh.bytes, extOk: e1.ok && eh.ok });
    if (!e1.ok || !eh.ok) throw new Error('extension from the store failed');

    const pub = publishes.find((x) => x.n === n && x.p === P)!;
    const headBytes = bytesOf(signed);
    rows.push({
      structure: `(a) RFC 9162 tree, pages P=${P}`,
      n,
      headBytes,
      publishRecords: pub.writes,
      publishBytes: pub.bytes,
      linkExtraNewest: newestExtra,
      linkExtraOldest: oldestExtra,
      linkUrlChars: linkRows.find((r) => r.n === n && r.which === 'newest')!.url,
      newest50Reads: newestReads,
      newest50Bytes: newestBytes,
      allReads,
      allBytes,
      inclusionBytes: Math.max(...linkRows.filter((r) => r.n === n).map((r) => r.pathHashes)) * 43,
      extensionBytes: e1.bytes,
      serverState: 'records, pages, nodes, frontiers: all publisher-made and self-verifying',
      storedBytes: null,
    });
    const base = bytesOf([press.certificate]) + bytesOf(press.publisher) + bytesOf(press.publication);
    rows.push(await v1Row(press, issues, n));
    for (const row of [await chainRow(issues, n, P, headBytes), await prollyRow(issues, n, P, headBytes)]) {
      row.linkExtraNewest += base;
      row.linkExtraOldest += base;
      rows.push(row);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Sweep every size for the sawtooth costs, per page size.
  const sweep: { p: number; maxWrites: number; meanWrites: number; maxBytes: number; meanBytes: number; maxNewestReads: number; meanNewestReads: number; worstN: number }[] = [];
  for (const p of [16, 32, 64]) {
    const own = publishes.filter((x) => x.p === p && x.n > 1);
    const store = stores.get(p)!;
    let maxReads = 0;
    let sumReads = 0;
    let worstN = 0;
    for (let n = 1; n <= MAX; n++) {
      const head = (await signHead_unsigned(press, await at(n, p), n)) as never;
      store.reads = 0;
      await listNewest(store, head, p, 50);
      const reads = store.reads + 1;
      sumReads += reads;
      if (reads > maxReads) [maxReads, worstN] = [reads, n];
    }
    sweep.push({
      p,
      maxWrites: Math.max(...own.map((x) => x.writes)),
      meanWrites: own.reduce((a, x) => a + x.writes, 0) / own.length,
      maxBytes: Math.max(...own.map((x) => x.bytes)),
      meanBytes: own.reduce((a, x) => a + x.bytes, 0) / own.length,
      maxNewestReads: maxReads,
      meanNewestReads: sumReads / MAX,
      worstN,
    });
  }

  // -------------------------------------------------------------------------------------------
  // Feed page build time in Bun (wall clock, this machine): 50 newest, verify, validate, link.
  const feedTimes: { n: number; reads: number; shortLinks: number; fullLinks: number; phases: string }[] = [];
  for (const n of [50, 200, 2_000]) {
    const log = await at(n);
    const signed = n === 50 ? await signHead(press, log, n) : heads.get(n)!;
    const store = stores.get(P)!;
    store.put([{ key: `head:${press.publication.publicationId}`, text: text(signed) }]);
    /** One cold feed build from the store. `phase` records the time of each step. */
    const build = async (full: boolean, phase: Record<string, number> = {}) => {
      let mark = performance.now();
      const step = (name: string) => {
        const now = performance.now();
        phase[name] = (phase[name] ?? 0) + now - mark;
        mark = now;
      };
      const stored = store.get(`head:${press.publication.publicationId}`) as SignedHead;
      if (stored.authorization.commitmentHash !== (await headProofCommitment(press.authorityChain[0]!.body, stored.head))) throw new Error('head commitment');
      if (!(await checkProof(stored.authorization, press.key.publicKey))) throw new Error('head signature');
      const cert = store.get(`rec:${press.authorityHash}`) as typeof press.certificate;
      if (!(await checkProof(cert.approvals[0]!, press.publisher.foundingKey.publicKey))) throw new Error('certificate');
      store.get(`rec:${press.publisherHash}`);
      store.get(`rec:${press.publicationHash}`);
      step('signatures');
      const walk = walker(store, stored.head, P);
      for (const range of pageRanges(stored.head.size, P).reverse()) {
        if (walk.editions.size >= Math.min(50, stored.head.size)) break;
        await walk.pageAt(range);
      }
      const editions = [...walk.editions.values()].sort((a, b) => b.sequence - a.sequence).slice(0, 50);
      step('pages');
      let xml = '';
      const documents = [];
      for (const edition of editions) {
        const document = store.get(`rec:${edition.documentHash}`) as Issue['document'];
        if ((await recordHash(document)) !== edition.documentHash) throw new Error('document hash');
        const validated = validateInertHtml(document.html);
        if (!validated.ok) throw new Error('document policy');
        documents.push(document);
      }
      step('documents');
      for (const edition of editions) {
        const link = full ? await linkUrl(await makeLink(press, log, stored, edition.sequence - 1, walk.oracle)) : `https://manifest.page/read#v=2&h=${stored.head.publicationId}&n=${edition.sequence}`;
        xml += `<item><title>${edition.title}</title><link>${link}</link></item>`;
      }
      step('links');
      return xml.length;
    };
    const phases: Record<string, number> = {};
    const time = async (full: boolean) => {
      await build(full);
      const samples: number[] = [];
      for (let i = 0; i < 5; i++) {
        const s = performance.now();
        await build(full, full ? {} : phases);
        samples.push(performance.now() - s);
      }
      return Number(samples.sort((a, b) => a - b)[2]!.toFixed(1));
    };
    store.reads = 0;
    await build(false);
    const reads = store.reads;
    feedTimes.push({ n, reads, shortLinks: await time(false), fullLinks: await time(true), phases: Object.entries(phases).map(([k, v]) => `${k} ${(v / 5).toFixed(1)}`).join(', ') });
  }

  await writeVectors(press, issues, fullLog, at, P);
  storedRows = [...stored].map(([n, v]) => [n, v.referenced, v.written, v.written - v.referenced]);

  const markdown = report(rows, linkRows, walkRows, sweep, feedTimes, checks);
  await Bun.write(`${OUT}results.md`, markdown);
  console.log(markdown);
}

/** A head with no proof, for walks that never check a signature. */
async function signHead_unsigned(press: Awaited<ReturnType<typeof makePress>>, log: Log, revision: number) {
  return {
    v: 2 as const,
    kind: 'head' as const,
    publisherId: press.publisher.publisherId,
    publicationId: press.publication.publicationId,
    publicationHash: press.publicationHash,
    revision,
    size: log.n,
    root: encodeBase64Url(log.root),
    createdAt: '2026-11-21T10:00:00.000Z',
  };
}

function report(rows: Row[], links: any[], walks: any[], sweep: any[], feed: any[], checks: string[]) {
  const table = (head: string[], body: (string | number | null)[][]) =>
    [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...body.map((r) => `| ${r.map((c) => (c === null ? 'none' : typeof c === 'number' ? c.toLocaleString('en-US', { maximumFractionDigits: 1 }) : c)).join(' | ')} |`)].join('\n');
  return [
    '# Version 2 size model results',
    '',
    'Generated by `bun factory/protocol-v2/model.ts`. Bytes are canonical JSON (UTF-8) unless marked as URL characters. Editions are 250-word bodies cut from spec/PRD.md, about 1.9 KB of HTML each. Signatures are deterministic software-key fixtures. Reads count KV keys, which is how Workers KV bills bulk reads.',
    '',
    '## Structural checks',
    '',
    ...checks.map((c) => `- ${c}`),
    '',
    '## Comparison at 1, 10, 200 and 2,000 editions',
    '',
    'Link extra is what a one-edition link carries besides that edition\'s EditionRecord and DocumentRecord, uncompressed. (b) and (c) include the same head, authority chain, publisher and publication records as (a). List and publish columns count key reads and writes against the withdrawn store and include the head; they are kept as the evidence for the structure choice.',
    '',
    table(
      ['structure', 'editions', 'head B', 'publish keys', 'publish B', 'link extra, newest B', 'link extra, oldest B', 'link URL chars', 'newest 50 reads', 'newest 50 B', 'list all reads', 'list all B', 'inclusion B', 'extension proof B', 'server holds'],
      rows.map((r) => [r.structure, r.n, r.headBytes, r.publishRecords, r.publishBytes, r.linkExtraNewest, r.linkExtraOldest, r.linkUrlChars, r.newest50Reads, r.newest50Bytes, r.allReads, r.allBytes, r.inclusionBytes, r.extensionBytes, r.serverState]),
    ),
    '',
    '## Chosen structure (a): links',
    '',
    table(['editions', 'edition', 'link JSON B', 'extra B', 'URL chars', 'path hashes'], links.map((l) => [l.n, l.which, l.total, l.extra, l.url, l.pathHashes])),
    '',
    '## Chosen structure (a): walks from the store (withdrawn with the store; kept as structure evidence)',
    '',
    table(['editions', 'newest 50 reads', 'newest 50 B read', 'list all reads', 'extend from n-1: reads', 'proof B', 'extend from n/2: reads', 'proof B'], walks.map((w) => [w.n, w.newestReads, w.newestBytes, w.allReads, w.ext1Reads, w.ext1Bytes, w.extHalfReads, w.extHalfBytes])),
    '',
    '## Sweep over every size 2..2,100, by page size',
    '',
    table(['P', 'max keys per publish', 'mean keys', 'max B per publish', 'mean B', 'max newest-50 reads', 'mean', 'worst at n'], sweep.map((s) => [s.p, s.maxWrites, s.meanWrites, s.maxBytes, s.meanBytes, s.maxNewestReads, s.meanNewestReads, s.worstN])),
    '',
    '## Chosen structure (a): store size (P = 32, hosted; withdrawn)',
    '',
    'Referenced: what the head of n editions names (records, pages, nodes, frontier). Written: everything one-by-one publishing wrote up to n, superseded last pages and frontiers included, which expire unreferenced (MP2-050).',
    '',
    table(['editions', 'referenced B', 'written B', 'superseded B'], storedRows),
    '',
    '## Feed page build from the store, 50 items, median of 5 after one warm-up (withdrawn with the store; Bun wall clock on this Mac, not Workers CPU time)',
    '',
    table(['editions', 'KV reads, cold', 'short hosted links ms', 'mean ms per step (short links)', 'full self-contained links ms'], feed.map((f) => [f.n, f.reads, f.shortLinks, f.phases, f.fullLinks])),
    '',
  ].join('\n');
}

/** Writes vectors/*.json alone, without the measurements: bun factory/protocol-v2/model.ts --vectors */
async function vectorsOnly() {
  const press = await makePress();
  const issues = await makeIssues(press, MAX);
  const full = await leavesOracle(issues.map((i) => decodeBase64Url(i.hash)));
  const fullLog: Log = { n: MAX, P, leaves: issues.map((i) => decodeBase64Url(i.hash)), root: full.root, oracle: full.oracle, issues };
  const at = async (n: number, p = P): Promise<Log> => ({ ...logAt(fullLog, n), P: p, root: await full.oracle({ start: 0, size: n }) });
  await writeVectors(press, issues, fullLog, at, P);
}

if (import.meta.main) await (process.argv.includes('--vectors') ? vectorsOnly() : main());
