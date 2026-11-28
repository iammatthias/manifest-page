/**
 * The chosen version 2 shape, as a model: one append-only RFC 9162 tree per publication whose
 * leaves are edition record hashes in sequence order, pages that are aligned subtrees of P
 * editions, node and frontier records that let a reader walk the tree from a store, a head signed
 * by an identity key, and a link of format 4 (DESIGN.md 27.2, MP2-190). DESIGN.md is the contract; this file is a throwaway that measures it and makes vectors.
 */
import { decodeBase64Url, encodeBase64Url } from '../../packages/protocol/src/base64url';
import { canonicalize, type JsonValue } from '../../packages/protocol/src/json';
import {
  challengeFor,
  keyIdOf,
  publicationIdOf,
  publisherIdOf,
  recordHash,
  sha256,
  type AuthorityRecord,
  type ContentRecord,
  type DocumentRecord,
  type EditionRecord,
  type KeyDescriptor,
  type PublisherRecord,
} from '../../packages/protocol/src/records';
import { checkProof, fixtureKey, prove, type FixtureKey, type Proof } from './es256';
import {
  concat,
  consistencyProof,
  foldPeaks,
  inclusionProof,
  inclusionRanges,
  isPowerOfTwo,
  knowledgeFromPath,
  lastPagePath,
  leafHash,
  leavesOracle,
  nodeHash,
  pageRanges,
  peaks,
  verifyConsistency,
  verifyInclusion,
  buildMerkleTree,
  type Bytes,
  type Knowledge,
  type Oracle,
  type Range,
} from './tree';

export type Digest = string;

// The branding catalog of DESIGN.md section 28, spelled out here from the design text: this model
// never imports the product's lists.
export const GROUNDS = ['paper', 'night', 'newsprint', 'wheat', 'sage', 'mist', 'clay', 'dusk', 'deep', 'ember'] as const;
export const TYPEFACES = ['serif', 'sans', 'mono', 'display', 'book', 'gazette'] as const;
export const LAYOUTS = ['column', 'folio', 'broadsheet', 'margin', 'cover', 'chapbook', 'card', 'letter'] as const;
const COLOUR = /^#[0-9A-F]{6}$/;
export type Branding = {
  version: 1;
  palette: (typeof GROUNDS)[number] | `#${string}`;
  typeface: (typeof TYPEFACES)[number];
  layout: (typeof LAYOUTS)[number];
  accent: `#${string}`;
  publisherMark: boolean;
};
const BRANDING_MEMBERS = ['accent', 'layout', 'palette', 'publisherMark', 'typeface', 'version'];

/** Section 28: exactly six members, version 1, palette a ground name or colour, the catalog's names. The member at fault, or null. */
export function brandingProblem(value: unknown): string | null {
  if (!isObject(value)) return '';
  const extra = Object.keys(value).find((k) => !BRANDING_MEMBERS.includes(k));
  if (extra !== undefined) return extra;
  const missing = BRANDING_MEMBERS.find((k) => !(k in value));
  if (missing !== undefined) return missing;
  const { version, palette, typeface, layout, accent, publisherMark } = value;
  if (version !== 1) return 'version';
  if (!(GROUNDS as readonly unknown[]).includes(palette) && !(typeof palette === 'string' && COLOUR.test(palette))) return 'palette';
  if (!(TYPEFACES as readonly unknown[]).includes(typeface)) return 'typeface';
  if (!(LAYOUTS as readonly unknown[]).includes(layout)) return 'layout';
  if (typeof accent !== 'string' || !COLOUR.test(accent)) return 'accent';
  if (typeof publisherMark !== 'boolean') return 'publisherMark';
  return null;
}

/** PublicationRecord version 2: version 1's fields, rssEnabled removed. */
export type PublicationRecord2 = {
  v: 2;
  kind: 'publication';
  publisherId: Digest;
  publicationId: Digest;
  seed: string;
  revision: number;
  previous: Digest | null;
  title: string;
  description: string;
  branding: Branding;
};

/** A publication head, unsigned (DESIGN.md MP2-120). Its publication key signs it (MP2-151). */
export type Head = {
  v: 2;
  kind: 'head';
  publisherId: Digest;
  publicationId: Digest;
  publicationHash: Digest;
  revision: number;
  size: number;
  root: Digest;
  createdAt: string;
  /** DESIGN 29.6 (MP2-201): the digest of the deleted edition hashes; absent when none is deleted. */
  deleted?: Digest;
};
export type Certificate = { body: AuthorityRecord; approvals: Proof[] };
/** One publication's head and its `publication-head` proof by an identity key (MP2-190). */
export type SignedHead = { head: Head; authorization: Proof };
export type Page = { v: 2; kind: 'page'; editions: EditionRecord[] };
export type NodeItem = { v: 2; kind: 'node'; left: Digest; right: Digest };
export type Frontier = { v: 2; kind: 'frontier'; peaks: Digest[] };

const text = (value: unknown) => canonicalize(value as JsonValue);
export const bytesOf = (value: unknown) => new TextEncoder().encode(text(value)).length;
const domain = async (d: string, value: unknown) => encodeBase64Url(await sha256(new TextEncoder().encode(`${d}\u0000${text(value)}`)));
export const headHash = (head: Head) => domain('manifest:head:2', head);
export const anyRecordHash = (record: ContentRecord | PublicationRecord2 | AuthorityRecord) => domain('manifest:record:1', record);
const b = decodeBase64Url;
const e = encodeBase64Url;

/** DESIGN 29.7: the largest revision a head or a PublicationRecord2 may have. */
export const REVISION_MAX = 2 ** 32 - 1;

/**
 * DESIGN 31 (MP2-210): the publication's identity, the digest under manifest:publication-identity:1 of
 * { authority: record hash of epoch 0's AuthorityRecord, publicationId, publisherId }.
 */
export const publicationIdentity = async (epochZero: AuthorityRecord, publisherId: Digest, publicationId: Digest) =>
  domain('manifest:publication-identity:1', { authority: await anyRecordHash(epochZero), publicationId, publisherId });

/** DESIGN 31 (MP2-211): a head with its identifiers folded into `identity`. */
export type HeadClaim = { identity: Digest; publicationHash: Digest; revision: number; size: number; root: Digest; createdAt: string; deleted?: Digest };

/** DESIGN 31 (MP2-211): the digest, under manifest:head-proof:2, of the claim's members, `deleted` only when the head has one. */
export const claimCommitment = (claim: HeadClaim) => {
  const members: Record<string, unknown> = { createdAt: claim.createdAt, identity: claim.identity, publicationHash: claim.publicationHash, revision: claim.revision, root: claim.root, size: claim.size };
  if (claim.deleted !== undefined) members['deleted'] = claim.deleted;
  return domain('manifest:head-proof:2', members);
};

/** DESIGN 31: a head proof commits to `claimCommitment` of the head under epoch 0. */
export const headProofCommitment = async (epochZero: AuthorityRecord, head: Head) => {
  const claim: HeadClaim = { identity: await publicationIdentity(epochZero, head.publisherId, head.publicationId), publicationHash: head.publicationHash, revision: head.revision, size: head.size, root: head.root, createdAt: head.createdAt };
  if (head.deleted !== undefined) claim.deleted = head.deleted;
  return claimCommitment(claim);
};

/** DESIGN 29.6 (MP2-201): the digest, under manifest:deleted:1, of the deleted edition hashes in ascending raw byte order. */
export const deletedDigest = (hashes: readonly Digest[]) => domain('manifest:deleted:1', [...hashes].sort((x, y) => Buffer.compare(Buffer.from(b(x)), Buffer.from(b(y)))));

export async function pageDigest(page: Page): Promise<Digest> {
  const leaves = await Promise.all(page.editions.map(async (x) => b(await recordHash(x))));
  return e((await buildMerkleTree(leaves)).root);
}
export const nodeDigest = async (node: NodeItem) => e(await nodeHash(b(node.left), b(node.right)));
export const frontierDigest = async (frontier: Frontier) => e(await foldPeaks(frontier.peaks.map(b)));

// ---------------------------------------------------------------------------------------------
// Fixture publisher and publication (software keys, synthetic).

export type Press = {
  key: FixtureKey;
  keyId: Digest;
  publisher: PublisherRecord;
  publisherHash: Digest;
  /** Epoch 0 with its founding approval, as version 1 makes it. */
  certificate: Certificate;
  authorityHash: Digest;
  /** The key history links carry: epoch 0 with no approval (24.12 item 1), as Studio makes it. */
  authorityChain: Certificate[];
  publication: PublicationRecord2;
  publicationHash: Digest;
};

const BRANDING: Branding = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8A3B12', publisherMark: true };

export async function makePress(branding: Branding = BRANDING): Promise<Press> {
  const key = await fixtureKey(1n);
  const keyId = await keyIdOf(key.publicKey);
  const createdAt = '2026-11-21T09:00:00.000Z';
  const foundingKey = { keyId, credentialId: key.credentialId, publicKey: key.publicKey };
  const publisher: PublisherRecord = { v: 1, kind: 'publisher', publisherId: await publisherIdOf(key.publicKey), foundingKey, createdAt };
  const publisherHash = await recordHash(publisher);
  const body: AuthorityRecord = { v: 1, kind: 'authority', publisherId: publisher.publisherId, publisherHash, epoch: 0, previous: null, activeKeys: [foundingKey], createdAt };
  const authorityHash = await recordHash(body);
  const certificate = { body, approvals: [await prove(key, keyId, 'authority', authorityHash, 'epoch 0')] };
  const seed = e(new Uint8Array(32).fill(7));
  const publicationId = await publicationIdOf(publisher.publisherId, seed);
  const publication: PublicationRecord2 = {
    v: 2,
    kind: 'publication',
    publisherId: publisher.publisherId,
    publicationId,
    seed,
    revision: 1,
    previous: null,
    title: 'Field Notes',
    description: 'Field Notes, a zine.',
    branding,
  };
  const authorityChain = [{ body, approvals: [] }];
  return { key, keyId, publisher, publisherHash, certificate, authorityHash, authorityChain, publication, publicationHash: await anyRecordHash(publication) };
}

/** EditionRecord with its one optional member (MP2-153): absent means the entry never expires. */
export type EditionRecord2 = EditionRecord & { expiresAt?: string };

export type Issue = { edition: EditionRecord2; hash: Digest; document: DocumentRecord };

export async function makeIssue(press: Press, sequence: number, previous: Digest | null, html: string, title = `Issue ${sequence}: notes from the river`, createdAt?: string, expiresAt?: string): Promise<Issue> {
  const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html };
  const minute = new Date(Date.parse('2026-11-21T10:00:00.000Z') + sequence * 60_000).toISOString();
  const edition: EditionRecord2 = {
    v: 1,
    kind: 'edition',
    publisherId: press.publisher.publisherId,
    publicationId: press.publication.publicationId,
    sequence,
    previous,
    title,
    createdAt: createdAt ?? minute,
    publicationHash: press.publicationHash,
    documentHash: await recordHash(document),
    assetHashes: [],
    sourceHash: null,
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
  return { edition, hash: await recordHash(edition), document };
}

/** Every complete subtree of the tree of `n` leaves that a node record is kept for: size at least 2P. */
export const nodeRangesCompletedAt = (n: number, P: number): Range[] => {
  const out: Range[] = [];
  for (let s = 2 * P; s <= n; s *= 2) if (n % s === 0) out.push({ start: n - s, size: s });
  return out;
};

/** The publisher's full state for the first n issues: tree, pages, and the items a store holds. */
export type Log = { n: number; P: number; leaves: Bytes[]; root: Bytes; oracle: Oracle; issues: Issue[] };

export async function logOf(issues: Issue[], n: number, P: number): Promise<Log> {
  const leaves = issues.slice(0, n).map((i) => b(i.hash));
  const { root, oracle } = await leavesOracle(leaves);
  return { n, P, leaves, root, oracle, issues: issues.slice(0, n) };
}

export const pageOf = (log: Log, range: Range): Page => ({ v: 2, kind: 'page', editions: log.issues.slice(range.start, range.start + range.size).map((i) => i.edition) });
export async function frontierOf(log: Log): Promise<Frontier> {
  return { v: 2, kind: 'frontier', peaks: await Promise.all(peaks(log.n).map(async (r) => e(await log.oracle(r)))) };
}
export async function nodeOf(log: Log, range: Range): Promise<NodeItem> {
  const half = range.size / 2;
  return { v: 2, kind: 'node', left: e(await log.oracle({ start: range.start, size: half })), right: e(await log.oracle({ start: range.start + half, size: half })) };
}

/** The fields every link of one SignedHead shares. */
export const signedFields = (signed: SignedHead) => ({ authorization: signed.authorization, head: signed.head });

// ---------------------------------------------------------------------------------------------
// What one publish sends to a store (hosted mode), and what the store then holds.

export type StoreItem = { key: string; text: string };

/** The items one publish of edition n writes: its records, the tail page, the frontier, completed nodes, the head. */
export async function publishItems(press: Press, log: Log, signed: SignedHead, firstPublish = false): Promise<StoreItem[]> {
  const issue = log.issues[log.n - 1]!;
  const items: StoreItem[] = [
    { key: `rec:${issue.hash}`, text: text(issue.edition) },
    { key: `rec:${issue.edition.documentHash}`, text: text(issue.document) },
  ];
  if (firstPublish) {
    items.push({ key: `rec:${press.publisherHash}`, text: text(press.publisher) });
    items.push({ key: `rec:${press.authorityHash}`, text: text(press.certificate) });
    items.push({ key: `rec:${press.publicationHash}`, text: text(press.publication) });
  }
  const last = pageRanges(log.n, log.P).at(-1)!;
  items.push({ key: `page:${e(await log.oracle(last))}`, text: text(pageOf(log, last)) });
  for (const range of nodeRangesCompletedAt(log.n, log.P)) items.push({ key: `node:${e(await log.oracle(range))}`, text: text(await nodeOf(log, range)) });
  if (peaks(log.n).length > 1) items.push({ key: `frontier:${e(log.root)}`, text: text(await frontierOf(log)) });
  items.push({ key: `head:${press.publication.publicationId}`, text: text(signed) });
  return items;
}

/** A key-value store that counts reads per key, as Workers KV bills them. */
export class Store {
  values = new Map<string, string>();
  reads = 0;
  bytesRead = 0;
  put(items: StoreItem[]) {
    for (const item of items) this.values.set(item.key, item.text);
  }
  get(key: string): unknown {
    this.reads++;
    const value = this.values.get(key);
    if (value === undefined) throw new Error(`absent ${key}`);
    this.bytesRead += value.length;
    return JSON.parse(value);
  }
}

/** Builds every item the store holds for a log of n editions (as if published one by one). */
export async function fillStore(store: Store, press: Press, issues: Issue[], n: number, P: number) {
  store.put([
    { key: `rec:${press.publisherHash}`, text: text(press.publisher) },
    { key: `rec:${press.authorityHash}`, text: text(press.certificate) },
    { key: `rec:${press.publicationHash}`, text: text(press.publication) },
  ]);
  const log = await logOf(issues, n, P);
  for (const i of issues.slice(0, n)) store.put([{ key: `rec:${i.hash}`, text: text(i.edition) }, { key: `rec:${i.edition.documentHash}`, text: text(i.document) }]);
  for (const range of pageRanges(n, P)) store.put([{ key: `page:${e(await log.oracle(range))}`, text: text(pageOf(log, range)) }]);
  for (let s = 2 * P; s <= n; s *= 2) for (let start = 0; start + s <= n; start += s) store.put([{ key: `node:${e(await log.oracle({ start, size: s }))}`, text: text(await nodeOf(log, { start, size: s })) }]);
  if (peaks(n).length > 1) store.put([{ key: `frontier:${e(log.root)}`, text: text(await frontierOf(log)) }]);
  const signed = await signHead(press, log, n);
  store.put([{ key: `head:${press.publication.publicationId}`, text: text(signed) }]);
  return { log, signed };
}

// ---------------------------------------------------------------------------------------------
// The reader's walk: subtree hashes resolved from store records only, every one checked.

export type Walk = { oracle: Oracle; editions: Map<number, EditionRecord>; pageAt: (range: Range) => Promise<Page> };

export function walker(store: Store, head: Head, P: number): Walk {
  const n = head.size;
  const memo = new Map<string, Bytes>();
  const editions = new Map<number, EditionRecord>();
  const key = (r: Range) => `${r.start}:${r.size}`;
  const top = peaks(n);
  let frontier: Bytes[] | null = null;

  async function loadFrontier() {
    if (frontier) return frontier;
    if (top.length === 1) frontier = [b(head.root)];
    else {
      const item = store.get(`frontier:${head.root}`) as Frontier;
      if (item.peaks.length !== top.length) throw new Error('frontier does not fit the head size');
      frontier = item.peaks.map(b);
      if (e(await foldPeaks(frontier)) !== head.root) throw new Error('frontier does not fold to the head root');
    }
    top.forEach((r, i) => memo.set(key(r), frontier![i]!));
    for (let i = 0; i < top.length; i++) memo.set(`${top[i]!.start}:${n - top[i]!.start}`, await foldPeaks(frontier.slice(i)));
    return frontier;
  }

  async function pageAt(range: Range): Promise<Page> {
    const digest = await oracle(range);
    const page = store.get(`page:${e(digest)}`) as Page;
    if (page.editions.length !== range.size) throw new Error('page has the wrong length');
    const leaves = await Promise.all(page.editions.map(async (x) => b(await recordHash(x))));
    const { root, oracle: local } = await leavesOracle(leaves);
    if (e(root) !== e(digest)) throw new Error('page does not hash to its node');
    page.editions.forEach((x, i) => {
      if (x.sequence !== range.start + i + 1 || x.publicationId !== head.publicationId) throw new Error('page edition out of place');
      if (i > 0 && x.previous !== e(leaves[i - 1]!)) throw new Error('page edition previous disagrees with the tree');
      editions.set(x.sequence, x);
    });
    // Every subtree inside the page is now known.
    for (let s = 1; s <= range.size; s *= 2) {
      for (let o = 0; o + s <= range.size; o += s) memo.set(key({ start: range.start + o, size: s }), await local({ start: o, size: s }));
    }
    return page;
  }

  const oracle: Oracle = async (range) => {
    await loadFrontier();
    const hit = memo.get(key(range));
    if (hit) return hit;
    const complete = isPowerOfTwo(range.size) && range.start % range.size === 0;
    if (!complete) throw new Error(`not a node of this tree: ${key(range)}`);
    if (range.size >= P) {
      const parent = { start: range.start - (range.start % (2 * range.size)), size: 2 * range.size };
      const node = store.get(`node:${e(await oracle(parent))}`) as NodeItem;
      if (e(await nodeHash(b(node.left), b(node.right))) !== e(await oracle(parent))) throw new Error('node does not hash to its key');
      memo.set(key({ start: parent.start, size: range.size }), b(node.left));
      memo.set(key({ start: parent.start + range.size, size: range.size }), b(node.right));
      return memo.get(key(range))!;
    }
    const pageStart = range.start - (range.start % P);
    await pageAt({ start: pageStart, size: Math.min(P, n - pageStart) });
    return memo.get(key(range))!;
  };
  return { oracle, editions, pageAt };
}

/** The newest k editions, walking pages from the right. */
export async function listNewest(store: Store, head: Head, P: number, k: number) {
  const walk = walker(store, head, P);
  const ranges = pageRanges(head.size, P).reverse();
  for (const range of ranges) {
    if (walk.editions.size >= Math.min(k, head.size)) break;
    await walk.pageAt(range);
  }
  return walk.editions;
}

/** A reader holding `older` checks that the stored head extends it, from records alone. */
export async function extendsFromStore(store: Store, older: Head, newer: Head, P: number): Promise<boolean> {
  if (newer.size < older.size || newer.revision < older.revision) return false;
  if (older.size === 0 || older.size === newer.size) return verifyConsistency(older.size, newer.size, b(older.root), b(newer.root), []);
  const walk = walker(store, newer, P);
  const proof = await consistencyProof(older.size, newer.size, walk.oracle);
  return verifyConsistency(older.size, newer.size, b(older.root), b(newer.root), proof);
}

// ---------------------------------------------------------------------------------------------
// The link.

const byRawHash = <T>(entries: [Digest, T][]) => entries.sort(([x], [y]) => Buffer.compare(Buffer.from(b(x)), Buffer.from(b(y)))).map(([, r]) => r);

/** `oracle` defaults to the publisher's full tree. */
export async function makeLink(press: Press, log: Log, signed: SignedHead, index: number, oracle: Oracle = log.oracle): Promise<Link> {
  const issue = log.issues[index]!;
  const records = new Map<Digest, ContentRecord | PublicationRecord2>([
    [press.publisherHash, press.publisher],
    [press.publicationHash, press.publication],
    [issue.hash, issue.edition],
    [issue.edition.documentHash, issue.document],
  ]);
  return {
    v: 2,
    kind: 'link',
    ...signedFields(signed),
    authorityChain: press.authorityChain,
    records: byRawHash([...records]),
    path: await Promise.all(inclusionRanges(log.n, index).map(async (r) => e(await oracle(r)))),
  };
}

export type LinkCheck =
  | { ok: true; edition: EditionRecord2; knowledge: Knowledge }
  | { ok: false; code: string; rule: string; message: string };
const no = (code: string, rule: string, message: string): LinkCheck => ({ ok: false, code, rule, message });

/** MP2-153: `expiresAt`, when present, is a Timestamp strictly after `createdAt`. null is not a Timestamp. */
const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
export function expiryProblem(record: { createdAt: string; expiresAt?: unknown }): string | null {
  if (!Object.hasOwn(record, 'expiresAt')) return null;
  const t = record.expiresAt;
  if (typeof t !== 'string' || !TIMESTAMP.test(t) || Number.isNaN(Date.parse(t))) return 'expiresAt is not a Timestamp';
  return Date.parse(t) > Date.parse(record.createdAt) ? null : 'expiresAt is not after createdAt';
}

/** MP2-156. A verifier given \`now\` (epoch ms) treats an entry as expired once now is more than 300 s past its expiresAt. */
export const EXPIRY_ALLOWANCE_SECONDS = 300;
export const isExpired = (expiresAt: string | null | undefined, now: number) => expiresAt !== undefined && expiresAt !== null && now > Date.parse(expiresAt) + EXPIRY_ALLOWANCE_SECONDS * 1000;

/** MP2-156 over a verified link: the link's own entry expired is `expired` and nothing else. */
export function expiryAt(checked: Extract<LinkCheck, { ok: true }>, now: number) {
  if (isExpired(checked.edition.expiresAt, now)) return { status: 'expired' as const, expiresAt: checked.edition.expiresAt as string };
  return { status: 'verified' as const };
}

// ---------------------------------------------------------------------------------------------
// The link checks: member rules, one proof, the key history, the head proof, and the steps after it.
// Written from the design text, not from packages/protocol.

export type Code = 'SCHEMA_INVALID' | 'UNSUPPORTED_VERSION' | 'SIZE_LIMIT' | 'MISSING_CONTENT' | 'INVALID_HASH' | 'INVALID_PROOF' | 'INVALID_AUTHORITY' | 'INVALID_SIGNATURE';
export type Fault = { code: Code; step: string; message: string };
export type Check = { ok: true; edition: EditionRecord2 } | ({ ok: false } & Fault);
export const fault = (code: Code, step: string, message: string): Fault => ({ code, step, message });
export type LinkRecord = PublisherRecord | PublicationRecord2 | EditionRecord2 | DocumentRecord;

const PROOF_MEMBERS = ['authenticatorData', 'clientDataJSON', 'commitmentHash', 'credentialId', 'keyId', 'nonce', 'profile', 'purpose', 'signature'];
/** Version 1's purposes, the only ones a key-history approval may have. */
const APPROVAL_PURPOSES = new Set(['authority', 'key-accept', 'snapshot']);
const HASH = /^[A-Za-z0-9_-]{43}$/;

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const hasMembers = (v: unknown, members: readonly string[]) => isObject(v) && text(Object.keys(v).sort()) === text([...members].sort());
export const isHash = (v: unknown) => typeof v === 'string' && HASH.test(v);
export const isInt = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
export const isKey = (v: unknown) => hasMembers(v, ['credentialId', 'keyId', 'publicKey']) && isHash((v as KeyDescriptor).keyId) && hasMembers((v as KeyDescriptor).publicKey, ['alg', 'crv', 'x', 'y']);
export const isProof = (v: unknown, purposes: ReadonlySet<string>) =>
  hasMembers(v, PROOF_MEMBERS) && purposes.has((v as Proof).purpose) && (v as Proof).profile === 'webauthn-es256-v1' && isHash((v as Proof).commitmentHash) && isHash((v as Proof).keyId);
export const rawOrder = (x: Digest, y: Digest) => Buffer.compare(Buffer.from(b(x)), Buffer.from(b(y)));

/** The key history's member rules: version 1's one to nine approvals, except that epoch 0 may carry none (24.12 item 1). */
export function keyHistorySchema(chain: unknown, purposes: ReadonlySet<string> = APPROVAL_PURPOSES): string | null {
  if (!Array.isArray(chain) || chain.length === 0) return 'the key history is empty';
  for (const certificate of chain) {
    if (!hasMembers(certificate, ['approvals', 'body']) || !isObject(certificate.body) || !Array.isArray(certificate.approvals)) return 'an AuthorityCertificate is { body, approvals }';
    if (!certificate.approvals.every((p: unknown) => isProof(p, purposes))) return 'an approval is not a WebAuthnProof2';
    if (certificate.approvals.length > 9 || (certificate.approvals.length === 0 && certificate.body.epoch !== 0)) return 'only epoch 0 may carry no approval';
  }
  return null;
}

/** head, records and path are present, and every edition's expiresAt follows MP2-153. */
export function recordsSchema(l: { head: unknown; records: unknown; path: unknown }): string | null {
  if (!isObject(l.head) || !Array.isArray(l.records) || !Array.isArray(l.path) || !l.path.every(isHash)) return 'head, records or path malformed';
  for (const r of l.records) {
    const problem = isObject(r) && r.kind === 'edition' ? expiryProblem(r as EditionRecord2) : null;
    if (problem) return problem;
    const style = isObject(r) && r.kind === 'publication' ? brandingProblem(r.branding) : null;
    if (style !== null) return `branding member ${style || '(the object)'} is outside section 28`;
  }
  return null;
}

/** One proof against the key it must come from (version 1 MP-PRO-041, the checks a fixture can fail). */
export async function proofFault(proof: Proof, key: KeyDescriptor, purpose: string, commitment: Digest, step: string): Promise<Fault | null> {
  if (proof.purpose !== purpose) return fault('INVALID_PROOF', step, `purpose ${proof.purpose}, expected ${purpose}`);
  if (proof.commitmentHash !== commitment) return fault('INVALID_PROOF', step, 'the proof commits to another hash');
  if (proof.keyId !== key.keyId || proof.credentialId !== key.credentialId) return fault('INVALID_PROOF', step, 'the proof names another key or credential');
  let valid = false;
  try {
    valid = await checkProof(proof, key.publicKey);
  } catch {
    valid = false;
  }
  return valid ? null : fault('INVALID_SIGNATURE', step, 'the signature does not verify');
}

/** DESIGN 31.5: a head or close proof as a verifier with no key history receives it. */
export type ClaimProof = { nonce: string; clientDataJSON: string; authenticatorData: string; signature: string };

/**
 * DESIGN 31.5 (MP2-211, MP2-212): the partial check. The proof is rebuilt around `commitment` and the
 * fingerprint of `publicKey`, with no credential id; a commitment or key the signer did not sign gives
 * another challenge (INVALID_PROOF), and then the signature is checked (INVALID_SIGNATURE).
 */
export async function claimFault(purpose: 'publication-head' | 'publication-close', commitment: Digest, proof: ClaimProof, publicKey: KeyDescriptor['publicKey']): Promise<Fault | null> {
  const step = 'claim proof';
  const whole: Proof = { profile: 'webauthn-es256-v1', purpose, commitmentHash: commitment, keyId: await keyIdOf(publicKey), credentialId: '', ...proof };
  const challenge = e(await challengeFor({ purpose: purpose as never, commitmentHash: commitment, keyId: whole.keyId, nonce: proof.nonce }));
  let signedChallenge: unknown;
  try {
    signedChallenge = JSON.parse(new TextDecoder().decode(b(proof.clientDataJSON))).challenge;
  } catch {
    return fault('INVALID_JSON', step, 'the client data is not JSON');
  }
  if (signedChallenge !== challenge) return fault('INVALID_PROOF', step, 'the proof answers another challenge');
  let valid = false;
  try {
    valid = await checkProof(whole, publicKey);
  } catch {
    valid = false;
  }
  return valid ? null : fault('INVALID_SIGNATURE', step, 'the signature does not verify');
}

/** Version 1 section 4.1 with an epoch-0 approval optional (24.12 item 1). The bodies by hash, in epoch order. */
async function keyHistory(chain: Certificate[], publisher: PublisherRecord): Promise<Map<Digest, AuthorityRecord> | Fault> {
  const step = 'key history';
  const publisherHash = await recordHash(publisher);
  const founding = publisher.foundingKey;
  const bodies = new Map<Digest, AuthorityRecord>();
  let previous: AuthorityRecord | null = null;
  let previousKeys = new Map<Digest, KeyDescriptor>();
  for (const [epoch, { body, approvals }] of chain.entries()) {
    const previousHash = previous === null ? null : await recordHash(previous);
    if (body.v !== 1 || body.kind !== 'authority' || body.epoch !== epoch || body.publisherId !== publisher.publisherId || body.publisherHash !== publisherHash || body.previous !== previousHash) return fault('INVALID_AUTHORITY', step, `epoch ${epoch} does not continue the chain`);
    const keys = body.activeKeys;
    if (!Array.isArray(keys) || keys.length < 1 || keys.length > 8) return fault('INVALID_AUTHORITY', step, 'activeKeys holds 1 to 8 keys');
    for (let i = 1; i < keys.length; i++) if (rawOrder(keys[i - 1]!.keyId, keys[i]!.keyId) >= 0) return fault('INVALID_AUTHORITY', step, 'activeKeys are unique and sorted by raw keyId');
    if (new Set(keys.map((k) => k.credentialId)).size !== keys.length) return fault('INVALID_AUTHORITY', step, 'two active keys share a credential');
    for (const k of keys) if ((await keyIdOf(k.publicKey)) !== k.keyId) return fault('INVALID_AUTHORITY', step, 'a keyId does not match its key');
    const current = new Map(keys.map((k) => [k.keyId, k] as const));
    const commitment = await recordHash(body);
    let authorizers: Map<Digest, KeyDescriptor>;
    let added: Digest[];
    if (epoch === 0) {
      if (text(keys) !== text([founding])) return fault('INVALID_AUTHORITY', step, 'epoch 0 holds exactly the founding key');
      authorizers = new Map([[founding.keyId, founding]]);
      added = [];
    } else {
      authorizers = previousKeys;
      added = [...current.keys()].filter((id) => !previousKeys.has(id));
      for (const [id, k] of current) if (previousKeys.has(id) && text(previousKeys.get(id)) !== text(k)) return fault('INVALID_AUTHORITY', step, 'a retained key changed');
    }
    // 24.12 item 1: epoch 0 may carry no approval. Present, it is checked as version 1 checks it.
    if (!(epoch === 0 && approvals.length === 0)) {
      const sorted = [...approvals].sort((x, y) => (x.purpose === y.purpose ? rawOrder(x.keyId, y.keyId) : x.purpose < y.purpose ? -1 : 1));
      if (text(sorted) !== text(approvals)) return fault('INVALID_AUTHORITY', step, 'approvals are not sorted');
      const authorizations = approvals.filter((p) => p.purpose === 'authority');
      const acceptances = approvals.filter((p) => p.purpose === 'key-accept');
      if (authorizations.length !== 1 || acceptances.length !== added.length || approvals.length !== 1 + added.length || text(acceptances.map((p) => p.keyId).sort()) !== text([...added].sort())) return fault('INVALID_AUTHORITY', step, 'approvals are not one authority proof and one key-accept per new key');
      const authorizer = authorizers.get(authorizations[0]!.keyId);
      if (!authorizer) return fault('INVALID_AUTHORITY', step, 'the authority proof is not by a key active before this epoch');
      const bad = await proofFault(authorizations[0]!, authorizer, 'authority', commitment, step);
      if (bad) return bad;
      for (const proof of acceptances) {
        const accepted = await proofFault(proof, current.get(proof.keyId)!, 'key-accept', commitment, step);
        if (accepted) return accepted;
      }
    }
    bodies.set(commitment, body);
    previous = body;
    previousKeys = current;
  }
  return bodies;
}

/** The PublisherRecord epoch 0 names, its fingerprint, and the verified key history. */
export async function keyHistoryOf(link: { records: LinkRecord[]; authorityChain: Certificate[] }): Promise<{ publisher: PublisherRecord; authorities: Map<Digest, AuthorityRecord> } | Fault> {
  const publisher = link.records.find((r) => r.kind === 'publisher') as PublisherRecord | undefined;
  if (!publisher || (await recordHash(publisher)) !== link.authorityChain[0]!.body.publisherHash) return fault('MISSING_CONTENT', 'key history', 'the PublisherRecord epoch 0 names is missing');
  if ((await publisherIdOf(publisher.foundingKey.publicKey)) !== publisher.publisherId) return fault('INVALID_HASH', 'key history', 'publisherId does not derive from the founding key');
  const authorities = await keyHistory(link.authorityChain, publisher);
  return authorities instanceof Map ? { publisher, authorities } : authorities;
}

/** The steps after the head proof: the head is the publisher's, its publication record, then the entry. */
export async function afterHeadProof(link: { head: Head; records: LinkRecord[]; path: Digest[] }, publisher: PublisherRecord): Promise<Check> {
  const no = (f: Fault): Check => ({ ok: false, ...f });
  const { head } = link;
  if (head.publisherId !== publisher.publisherId) return no(fault('INVALID_HASH', 'publication', 'the head belongs to another publisher'));
  const byHash = new Map<Digest, LinkRecord>();
  for (const r of link.records) byHash.set(await anyRecordHash(r as never), r);
  const publication = byHash.get(head.publicationHash) as PublicationRecord2 | undefined;
  if (publication?.kind !== 'publication' || publication.v !== 2) return no(fault('MISSING_CONTENT', 'publication', 'the head publication record is missing'));
  if (publication.publicationId !== head.publicationId || (await publicationIdOf(head.publisherId, publication.seed)) !== head.publicationId) return no(fault('INVALID_HASH', 'publication', 'publicationId does not derive from the publisher and seed'));

  const editions = link.records.filter((r) => r.kind === 'edition') as EditionRecord2[];
  if (editions.length !== 1) return no(fault('SCHEMA_INVALID', 'entry', 'a link carries exactly one edition'));
  const edition = editions[0]!;
  const index = edition.sequence - 1;
  if (index < 0 || index >= head.size) return no(fault('INVALID_PROOF', 'entry', 'edition sequence outside the head'));
  if (edition.publicationId !== head.publicationId || edition.publisherId !== head.publisherId) return no(fault('SCHEMA_INVALID', 'entry', 'edition belongs elsewhere'));
  const leaf = b(await recordHash(edition));
  if (!(await verifyInclusion({ leaf, index, leafCount: head.size, siblings: link.path.map(b), root: b(head.root) }))) return no(fault('INVALID_PROOF', 'entry', 'inclusion proof does not reach the root'));
  if (index % 2 === 1 && (edition.previous === null || e(await leafHash(b(edition.previous))) !== link.path[0])) return no(fault('INVALID_PROOF', 'entry', 'previous disagrees with leaf i-1'));
  if (index === 0 && edition.previous !== null) return no(fault('INVALID_PROOF', 'entry', 'first edition has a previous'));
  const named = new Set<Digest>([await recordHash(publisher), head.publicationHash, e(leaf), edition.publicationHash, edition.documentHash, ...edition.assetHashes, ...(edition.sourceHash ? [edition.sourceHash] : [])]);
  for (const h of byHash.keys()) if (!named.has(h)) return no(fault('SCHEMA_INVALID', 'entry', 'a record is not named by the head or the edition'));
  if (!byHash.has(edition.documentHash)) return no(fault('MISSING_CONTENT', 'entry', 'document missing'));
  if (byHash.get(edition.publicationHash)?.kind !== 'publication') return no(fault('MISSING_CONTENT', 'entry', "the edition's own publication record is missing"));
  return { ok: true, edition };
}

// ---------------------------------------------------------------------------------------------
// Link format 4 (DESIGN.md 27.2, MP2-190): a head signed by an identity key.

export type Link = { v: 2; kind: 'link'; authorization: Proof; authorityChain: Certificate[]; head: Head; records: LinkRecord[]; path: Digest[] };

const LINK_MEMBERS = ['authorityChain', 'authorization', 'head', 'kind', 'path', 'records', 'v'];
/** WebAuthnProof2's purposes (MP2-190, MP2-196). A link's authorization with any but publication-head fails its proof check. */
const PURPOSES = new Set(['authority', 'key-accept', 'snapshot', 'publication-head', 'publication-close']);

function linkSchema(link: unknown): string | null {
  if (!isObject(link)) return 'a link is an object';
  if (link.kind !== 'link') return 'the only link kind is link';
  if (!hasMembers(link, LINK_MEMBERS)) return 'a link of format 4 has exactly its seven members';
  if (!isProof(link.authorization, PURPOSES)) return "authorization is not a WebAuthnProof2 with one of MP2-190's purposes";
  return keyHistorySchema(link.authorityChain) ?? recordsSchema(link as { head: unknown; records: unknown; path: unknown });
}

/**
 * MP2-190's walk, 24.3 with step 3 removed: bounds, the key history from epoch 0, the head proof by a
 * key active in the chain's last AuthorityRecord, the head and its publication record, the entry.
 */
export async function checkLink(input: unknown): Promise<Check> {
  const no = (f: Fault): Check => ({ ok: false, ...f });
  const schema = linkSchema(input);
  if (schema) return no(fault('SCHEMA_INVALID', 'schema', schema));
  const link = input as Link;
  const { head } = link;

  if (link.v !== 2 || head.v !== 2) return no(fault('UNSUPPORTED_VERSION', 'bounds', 'not version 2'));
  // DESIGN 29.10 (L2): a format 4 link carries only version 2 PublicationRecords.
  if (link.records.some((r) => r.kind === 'publication' && (r as { v: unknown }).v !== 2)) return no(fault('UNSUPPORTED_VERSION', 'bounds', 'a PublicationRecord in a format 4 link is version 2'));
  // DESIGN 29.7: a revision above REVISION_MAX is refused by the head schema, never clamped; so is a PublicationRecord2's. 29.6: `deleted`, when present, is a hash.
  if (!isInt(head.revision, 1, REVISION_MAX)) return no(fault('SCHEMA_INVALID', 'schema', 'head revision outside 1 to 2^32 - 1'));
  if (Object.hasOwn(head, 'deleted') && !isHash(head.deleted)) return no(fault('SCHEMA_INVALID', 'schema', 'head deleted is not a hash'));
  for (const r of link.records) if (r.kind === 'publication' && (r as PublicationRecord2).v === 2 && !isInt((r as PublicationRecord2).revision, 1, REVISION_MAX)) return no(fault('SCHEMA_INVALID', 'schema', 'publication revision outside 1 to 2^32 - 1'));
  if (!isInt(head.size, 1, 65_536) || link.path.length > 16) return no(fault('SIZE_LIMIT', 'bounds', 'head size or path length'));
  if (link.authorityChain.length > 33) return no(fault('SIZE_LIMIT', 'bounds', 'at most 33 authority epochs'));

  const history = await keyHistoryOf(link);
  if ('code' in history) return no(history);
  const newest = [...history.authorities.values()].at(-1)!;
  const signer = newest.activeKeys.find((k) => k.keyId === link.authorization.keyId);
  if (!signer) return no(fault('INVALID_AUTHORITY', 'head proof', 'the head is not signed by a key active in the last epoch of the key history'));
  const bad = await proofFault(link.authorization, signer, 'publication-head', await headProofCommitment(link.authorityChain[0]!.body, head), 'head proof');
  if (bad) return no(bad);

  return afterHeadProof(link, history.publisher);
}

/**
 * The head over `log` at `revision`, signed by an identity key (the press's founding key unless
 * another is given) over the head and the press's epoch 0. `deleted` names deleted entries (29.6).
 */
export async function signHead(press: Press, log: Log, revision: number, label = `head ${revision}`, signer: FixtureKey = press.key, deleted: readonly Digest[] = []): Promise<SignedHead> {
  const createdAt = new Date(Date.parse('2026-11-21T10:00:00.000Z') + revision * 60_000 + 30_000).toISOString();
  const head: Head = {
    v: 2,
    kind: 'head',
    publisherId: press.publisher.publisherId,
    publicationId: press.publication.publicationId,
    publicationHash: press.publicationHash,
    revision,
    size: log.n,
    root: e(log.root),
    createdAt,
    ...(deleted.length === 0 ? {} : { deleted: await deletedDigest(deleted) }),
  };
  return { head, authorization: await prove(signer, await keyIdOf(signer.publicKey), 'publication-head', await headProofCommitment(press.authorityChain[0]!.body, head), label) };
}

/** A link to edition `index + 1` of `log`, from parts that need not be the press's. */
export async function linkFrom(parts: { publisher: PublisherRecord; publication: PublicationRecord2; authorization: Proof; authorityChain: Certificate[]; head: Head; log: Log; index: number }): Promise<Link> {
  const issue = parts.log.issues[parts.index]!;
  const records: LinkRecord[] = [parts.publisher, parts.publication, issue.edition, issue.document];
  const hashed = await Promise.all(records.map(async (r) => [await anyRecordHash(r as never), r] as const));
  hashed.sort(([x], [y]) => rawOrder(x, y));
  return {
    v: 2,
    kind: 'link',
    authorization: parts.authorization,
    authorityChain: parts.authorityChain,
    head: parts.head,
    records: hashed.map(([, r]) => r),
    path: await Promise.all(inclusionRanges(parts.log.n, parts.index).map(async (r) => e(await parts.log.oracle(r)))),
  };
}

/** MP2-190's verification order over a parsed link (checkLink), plus what its path teaches. */
export async function verifyLink(link: Link): Promise<LinkCheck> {
  const checked = await checkLink(link);
  if (!checked.ok) return no(checked.code, checked.step, checked.message);
  const leaf = await recordHash(checked.edition);
  return { ok: true, edition: checked.edition, knowledge: await knowledgeFromPath(link.head, checked.edition.sequence - 1, leaf, link.path) };
}

/** MP2-070 step 9 over the entry's document. */
export function contentPolicy(link: Link, validate: (html: string) => { ok: boolean }) {
  return (link.records.filter((r) => r.kind === 'document') as DocumentRecord[]).every((d) => validate(d.html).ok);
}

/**
 * DESIGN 29.3 item 3: a value's base, the fields a value carries for an earlier head of a publication
 * with no proof of its head. Its publisher, publication and (when not named) record and deleted digest
 * are the head's; its root is rebuilt from the carried run at its size.
 */
export type BaseFields = { revision: number; size: number; createdAt: string; publicationHash: Digest; deleted?: Digest };
/** The run a value carries: the first `from` leaves by their peaks, then the run's edition hashes, ending at the head's size. Null when none is carried. */
export type CarriedRun = { from: number; peaks: Digest[]; leaves: Digest[] } | null;

/** The base's head, or why a reader refuses it: not below the head's revision, larger than the head, below the run, or with no run and not the head's size. */
export async function baseHead(head: Head, base: BaseFields, run: CarriedRun): Promise<Head | string> {
  if (!isInt(base.revision, 1, REVISION_MAX) || base.revision >= head.revision) return 'a base revision is below the head revision';
  if (!isInt(base.size, 0, head.size)) return 'a base is no larger than its head';
  let root: Digest;
  if (run === null) {
    if (base.size !== head.size) return 'with no run a base is of the head size';
    root = head.root;
  } else {
    if (base.size < run.from) return 'a base is not below the run';
    const stack = run.peaks.map((hash, i) => ({ size: peaks(run.from)[i]!.size, hash: b(hash) as Uint8Array }));
    for (const leaf of run.leaves.slice(0, base.size - run.from)) {
      let item = { size: 1, hash: (await leafHash(b(leaf))) as Uint8Array };
      while (stack.length > 0 && stack.at(-1)!.size === item.size) {
        const left = stack.pop()!;
        item = { size: item.size * 2, hash: await nodeHash(left.hash, item.hash) };
      }
      stack.push(item);
    }
    root = e(await foldPeaks(stack.map((s) => s.hash)));
    if (base.size === head.size && root !== head.root) return 'a base of the head size has the head root';
  }
  const { deleted: _, ...rest } = head;
  return { ...rest, publicationHash: base.publicationHash, revision: base.revision, size: base.size, root, createdAt: base.createdAt, ...(base.deleted === undefined ? {} : { deleted: base.deleted }) };
}

export { lastPagePath, concat, peaks, pageRanges, foldPeaks, consistencyProof, verifyConsistency, inclusionProof, verifyInclusion, leavesOracle, leafHash, nodeHash };
