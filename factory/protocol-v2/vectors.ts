/**
 * Writes factory/protocol-v2/vectors/*.json. Each vector names the DESIGN.md rule it exercises and
 * its expected outcome, and is checked against this model's verifiers before it is written.
 * SOFTWARE-KEY FIXTURES: private scalar 1, deterministic RFC 6979 signatures and labelled nonces.
 */
import { mkdirSync } from 'node:fs';
import { decodeBase64Url, encodeBase64Url } from '../../packages/protocol/src/base64url';
import { canonicalize, type JsonValue } from '../../packages/protocol/src/json';
import { keyIdOf, publicationIdOf, publisherIdOf, recordHash, sha256, type AuthorityRecord, type PublisherRecord } from '../../packages/protocol/src/records';
import { decodeLinkTransport, encodeLinkUrl, parseCanonicalLinkJson } from '../../packages/protocol/src/v2/codec';
import { validateInertHtml } from '../../packages/content/src/reader';
import { linkUrl } from './model';
import { brandingProblem, deletedDigest, GROUNDS, LAYOUTS, REVISION_MAX, TYPEFACES } from './v2';
import { fixtureKey, prove, type FixtureKey, type Proof } from './es256';
import {
  anyRecordHash,
  consistencyProof,
  frontierDigest,
  frontierOf,
  headHash,
  claimCommitment,
  claimFault,
  headProofCommitment,
  publicationIdentity,
  type ClaimProof,
  type HeadClaim,
  inclusionProof,
  leavesOracle,
  makeIssue,
  makeLink,
  makePress,
  nodeDigest,
  nodeOf,
  pageDigest,
  pageOf,
  pageRanges,
  peaks,
  signHead,
  verifyConsistency,
  verifyInclusion,
  verifyLink,
  linkFrom,
  logOf,
  checkLink,
  type Certificate,
  type Head,
  type Issue,
  type Link,
  type Log,
  type Press,
  type PublicationRecord2,
} from './v2';
import { buildMerkleTree, prefixOf } from './tree';
import { writeExpiryVectors } from './expiry';
import { writeClientDataVectors, writeTransportVectors } from './wire';

const DIR = new URL('./vectors/', import.meta.url).pathname;
const text = (v: unknown) => canonicalize(v as JsonValue);
const b = decodeBase64Url;
const e = encodeBase64Url;
const FIXTURE = 'SOFTWARE KEY FIXTURE; PRIVATE SCALAR 1 IS PUBLIC; DETERMINISTIC RFC 6979 SIGNATURES; NOT A PASSKEY CEREMONY';
const write = (name: string, value: unknown) => Bun.write(`${DIR}${name}`, `${JSON.stringify({ fixtureClass: FIXTURE, ...(value as object) }, null, 2)}\n`);
const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`vector self-check failed: ${what}`);
};

export async function writeVectors(press: Press, issues: Issue[], full: Log, at: (n: number, p?: number) => Promise<Log>, P: number) {
  mkdirSync(DIR, { recursive: true });

  // 1. Canonical records and their digests.
  const log9 = await at(9);
  const head9 = await signHead(press, log9, 9);
  const page0 = pageOf(await at(40), { start: 0, size: 32 });
  const log64 = await at(64);
  const node64 = await nodeOf(log64, { start: 0, size: 64 });
  const frontier9 = await frontierOf(log9);
  const rec = async (rule: string, name: string, value: unknown, digest: string, derivation: string) => ({ rule, name, canonical: text(value), utf8Bytes: new TextEncoder().encode(text(value)).length, digest, derivation });
  // 1b. Branding (section 28): the fixture PublicationRecord with one change to its branding each.
  const styled = async (why: string, change: Record<string, unknown>, refused?: string) => {
    const record = { ...press.publication, branding: { ...press.publication.branding, ...change } };
    expect(brandingProblem(record.branding) === (refused ?? null), `branding ${why}`);
    const canonical = text(record);
    const utf8Bytes = new TextEncoder().encode(canonical).length;
    if (refused !== undefined) return { rule: 'DESIGN.md 28', why, expect: 'SCHEMA_INVALID', fieldPath: `/branding/${refused}`, canonical, utf8Bytes };
    return { rule: 'DESIGN.md 28', why, expect: 'valid', canonical, utf8Bytes, digest: await anyRecordHash(record as PublicationRecord2), derivation: 'SHA-256("manifest:record:1" NUL canonical)' };
  };
  const branding = [
    await styled('palette holds a ground colour', { palette: '#F8EEEB' }),
    ...(await Promise.all(GROUNDS.slice(3).map((palette) => styled(`ground name ${palette}`, { palette })))),
    ...(await Promise.all(TYPEFACES.slice(3).map((typeface) => styled(`typeface ${typeface}`, { typeface })))),
    ...(await Promise.all(LAYOUTS.slice(2).map((layout) => styled(`layout ${layout}`, { layout })))),
    await styled('the widest look: a ground colour, broadsheet, display', { palette: '#F8EEEB', layout: 'broadsheet', typeface: 'display' }),
    await styled('palette holds a lowercase colour', { palette: '#f8eeeb' }, 'palette'),
    await styled('layout slim, which the catalog does not have', { layout: 'slim' }, 'layout'),
    await styled('layout plate, which the catalog does not have', { layout: 'plate' }, 'layout'),
    await styled('a seventh member', { ground: '#F8EEEB' }, 'ground'),
  ];
  await write('records.json', {
    description: 'Canonical JSON (RFC 8785) of every version 2 item and its digest. A verifier recomputes each digest from `canonical`.',
    brandingDescription: 'The fixture PublicationRecord v2 with one change to its branding each (DESIGN.md section 28). A valid one has its digest; a refused one names the member a parser refuses.',
    branding,
    vectors: [
      await rec('MP2-011', 'PublisherRecord (unchanged v1 shape)', press.publisher, press.publisherHash, 'SHA-256("manifest:record:1" NUL canonical)'),
      await rec('MP2-011', 'AuthorityCertificate body (unchanged v1 shape)', press.certificate.body, press.authorityHash, 'SHA-256("manifest:record:1" NUL canonical body); approvals are not hashed'),
      await rec('MP2-012', 'PublicationRecord v2', press.publication, press.publicationHash, 'SHA-256("manifest:record:1" NUL canonical)'),
      await rec('MP2-011, MP2-023', 'EditionRecord (unchanged v1 shape), sequence 1', issues[0]!.edition, issues[0]!.hash, 'SHA-256("manifest:record:1" NUL canonical)'),
      await rec('MP2-011', 'DocumentRecord (unchanged v1 shape)', issues[0]!.document, issues[0]!.edition.documentHash, 'SHA-256("manifest:record:1" NUL canonical)'),
      await rec('MP2-013', 'Head v2, size 9', head9.head, await headHash(head9.head), 'SHA-256("manifest:head:2" NUL canonical)'),
      await rec('MP2-016', 'Page of editions 1..32', page0, await pageDigest(page0), 'RFC 9162 MTH over the raw record hashes of `editions`'),
      await rec('MP2-017', 'Node over leaves 0..63', node64, await nodeDigest(node64), 'SHA-256(0x01 || left || right)'),
      await rec('MP2-018', 'Frontier of a size-9 tree', frontier9, await frontierDigest(frontier9), 'right fold of peaks: H(p1, H(p2, ... pk)) with H(l, r) = SHA-256(0x01 || l || r); equals the head root'),
    ],
  });
  expect((await frontierDigest(frontier9)) === head9.head.root, 'frontier folds to root');

  // 2. Trees at sizes 0, 1, 2, 3, 7, 8, 9, P-1, P, P+1, 2P and 300.
  const sizes = [0, 1, 2, 3, 7, 8, 9, P - 1, P, P + 1, 2 * P, 300];
  const trees = [];
  for (const n of sizes) {
    const leaves = issues.slice(0, n).map((i) => i.hash);
    const root = n === 0 ? e(await sha256(new Uint8Array())) : e(await full.oracle({ start: 0, size: n }));
    const pk = await Promise.all(peaks(n).map(async (r) => ({ ...r, hash: e(await full.oracle(r)) })));
    const pages = await Promise.all(pageRanges(n, P).map(async (r) => ({ ...r, digest: e(await full.oracle(r)) })));
    if (n > 0) expect((await frontierDigest({ v: 2, kind: 'frontier', peaks: pk.map((x) => x.hash) })) === root, `fold at ${n}`);
    trees.push({ rule: 'MP2-015, MP2-016, MP2-018', size: n, leaves: n <= 9 ? leaves : `issues 1..${n} (records.json gives the derivation; leaves are the record hashes of the fixture editions)`, leafFirst: leaves[0] ?? null, leafLast: leaves.at(-1) ?? null, root, peaks: pk, pages });
  }
  await write('trees.json', { description: `RFC 9162 roots, peaks and P=${P} pages. Leaf i is the raw 32-byte record hash of the edition with sequence i+1. The empty tree root is SHA-256 of the empty string.`, pageSize: P, allLeaves300: issues.slice(0, 300).map((i) => i.hash), vectors: trees });

  // 3. Inclusion proofs.
  const inclusion = [];
  for (const [n, index] of [[1, 0], [2, 1], [3, 2], [7, 3], [8, 7], [9, 8], [300, 0], [300, 257], [300, 299]] as const) {
    const tree = await buildMerkleTree(issues.slice(0, n).map((i) => b(i.hash)));
    const siblings = inclusionProof(tree, index).map(e);
    const ok = await verifyInclusion({ leaf: b(issues[index]!.hash), index, leafCount: n, siblings: siblings.map(b), root: tree.root });
    expect(ok, `inclusion ${n}/${index}`);
    inclusion.push({ rule: 'MP2-021', expect: 'valid', size: n, index, leaf: issues[index]!.hash, root: e(tree.root), siblings });
  }
  const t9 = await buildMerkleTree(issues.slice(0, 9).map((i) => b(i.hash)));
  const good = inclusionProof(t9, 5).map(e);
  const bad = async (why: string, mutate: { index?: number; siblings?: string[]; root?: string; leaf?: string; size?: number }) => {
    const v = { size: mutate.size ?? 9, index: mutate.index ?? 5, leaf: mutate.leaf ?? issues[5]!.hash, root: mutate.root ?? e(t9.root), siblings: mutate.siblings ?? good };
    const ok = await verifyInclusion({ leaf: b(v.leaf), index: v.index, leafCount: v.size, siblings: v.siblings.map(b), root: b(v.root) });
    expect(!ok, `invalid inclusion ${why}`);
    inclusion.push({ rule: 'MP2-021', expect: 'INVALID_PROOF', why, ...v });
  };
  await bad('index of another leaf', { index: 4 });
  await bad('one sibling missing', { siblings: good.slice(0, -1) });
  await bad('one extra sibling', { siblings: [...good, good[0]!] });
  await bad('siblings reordered', { siblings: [good[1]!, good[0]!, ...good.slice(2)] });
  await bad('leaf of another edition', { leaf: issues[6]!.hash });
  await bad('size claimed smaller than the signed size', { size: 6 });
  await bad('index equal to size', { index: 9 });
  await write('inclusion.json', { description: 'RFC 9162 section 2.1.3 inclusion proofs. leaf is the raw edition record hash; index is sequence - 1; size is the head size.', vectors: inclusion });

  // 4. Consistency (extension) proofs.
  const consistency = [];
  const rootOf = async (n: number) => (n === 0 ? await sha256(new Uint8Array()) : await full.oracle({ start: 0, size: n }));
  for (const [m, n] of [[0, 5], [5, 5], [1, 2], [3, 7], [4, 8], [7, 9], [8, 9], [P - 1, P + 1], [P, 300], [31, 300], [299, 300]] as const) {
    const proof = m === 0 || m === n ? [] : await consistencyProof(m, n, full.oracle);
    expect(await verifyConsistency(m, n, await rootOf(m), await rootOf(n), proof), `consistency ${m}->${n}`);
    consistency.push({ rule: 'MP2-060', expect: 'valid', oldSize: m, newSize: n, oldRoot: e(await rootOf(m)), newRoot: e(await rootOf(n)), proof: proof.map(e) });
  }
  // A fork: the same first 6 editions, then a different seventh.
  const forkLeaves = [...issues.slice(0, 6).map((i) => b(i.hash)), await sha256(new TextEncoder().encode('another seventh edition')), ...issues.slice(7, 9).map((i) => b(i.hash))];
  const fork = await leavesOracle(forkLeaves);
  const invalid = async (why: string, code: string, m: number, n: number, oldRoot: Uint8Array, newRoot: Uint8Array, proof: Uint8Array[]) => {
    expect(!(await verifyConsistency(m, n, oldRoot, newRoot, proof)), `invalid consistency ${why}`);
    consistency.push({ rule: 'MP2-060, MP2-061', expect: code, why, oldSize: m, newSize: n, oldRoot: e(oldRoot), newRoot: e(newRoot), proof: proof.map(e) });
  };
  const p79 = await consistencyProof(7, 9, full.oracle);
  await invalid('rollback: the candidate is smaller than the held head', 'older', 9, 7, await rootOf(9), await rootOf(7), p79);
  await invalid('fork: the newer tree changed leaf 6 (the proof is valid for the newer tree, not the older root)', 'conflict', 7, 9, await rootOf(7), fork.root, await consistencyProof(7, 9, fork.oracle));
  await invalid('fork: same size, different root', 'conflict', 9, 9, await rootOf(9), fork.root, []);
  await invalid('gap: proof made for another old size', 'invalid', 6, 9, await rootOf(6), await rootOf(9), p79);
  await invalid('gap: proof with its last hash removed', 'invalid', 7, 9, await rootOf(7), await rootOf(9), p79.slice(0, -1));
  await invalid('extra hash appended', 'invalid', 7, 9, await rootOf(7), await rootOf(9), [...p79, p79[0]!]);
  await write('consistency.json', { description: 'RFC 9162 section 2.1.4 consistency proofs between two heads of one publication. `expect` is the MP2-061 outcome: valid (extends or same), older, conflict (BRANCH_CONFLICT), or invalid (INVALID_PROOF).', vectors: consistency });

  // 5. A head of size 9 signed by its publication key.
  const wrongPurpose = await prove(press.key, head9.authorization.keyId, 'snapshot', head9.authorization.commitmentHash, 'head 9 with purpose snapshot');
  await write('head.json', {
    description: 'A publication head of size 9 (DESIGN.md MP2-120) and its proof (MP2-190): a webauthn-es256-v1 assertion with purpose "publication-head" over `commitment` (DESIGN.md section 31), by the publisher\'s founding key, active in epoch 0 of the key history. `identity` is the publication\'s identity under epoch 0 (MP2-210); `commitment` is the digest of the claim (MP2-211); `headHash` names the head and is not signed. The public key is scalar 1 times the P-256 generator.',
    rule: 'MP2-120, MP2-150, MP2-151, MP2-210, MP2-211',
    head: head9.head,
    headHash: await headHash(head9.head),
    identity: await publicationIdentity(press.authorityChain[0]!.body, head9.head.publisherId, head9.head.publicationId),
    commitment: await headProofCommitment(press.authorityChain[0]!.body, head9.head),
    authorization: head9.authorization,
    publicKey: press.key.publicKey,
    invalid: [
      { why: 'purpose snapshot instead of publication-head, validly signed', expect: 'INVALID_PROOF', authorization: wrongPurpose },
      { why: 'revision changed after signing, so the proof commits to another head hash', expect: 'INVALID_PROOF', head: { ...head9.head, revision: 10 } },
    ],
  });

  // 5b. The partial form (DESIGN 31.5): the same head as a claim, checked with a public key and no key history.
  {
    const epochZero = press.authorityChain[0]!.body;
    const partial = ({ nonce, clientDataJSON, authenticatorData, signature }: Proof): ClaimProof => ({ nonce, clientDataJSON, authenticatorData, signature });
    const claimOf = async (head: Head): Promise<HeadClaim> => ({
      identity: await publicationIdentity(epochZero, head.publisherId, head.publicationId),
      publicationHash: head.publicationHash,
      revision: head.revision,
      size: head.size,
      root: head.root,
      createdAt: head.createdAt,
      ...(head.deleted === undefined ? {} : { deleted: head.deleted }),
    });
    const { publicKey } = press.key;
    const keyId = head9.authorization.keyId;
    const claim = await claimOf(head9.head);
    expect((await claimCommitment(claim)) === head9.authorization.commitmentHash, 'the claim of head 9 gives its proof commitment');
    const deletedHead: Head = { ...head9.head, revision: 10, deleted: await deletedDigest([issues[1]!.hash]) };
    const deletedProof = await prove(press.key, keyId, 'publication-head', await headProofCommitment(epochZero, deletedHead), 'claim head 10 with a deletion');
    const otherIdentity = await publicationIdentity(epochZero, head9.head.publisherId, e(new Uint8Array(32).fill(7)));
    const otherKey = await fixtureKey(5n);
    const flipped = b(head9.authorization.signature);
    flipped[flipped.length - 1]! ^= 1;
    const heads: Array<{ why: string; expect: string; claim: HeadClaim; proof: ClaimProof; publicKey: typeof publicKey }> = [];
    const head = async (why: string, code: string, c: HeadClaim, proof: Proof | ClaimProof = head9.authorization, key = publicKey) => {
      const given = 'purpose' in proof ? partial(proof) : proof;
      const checked = await claimFault('publication-head', await claimCommitment(c), given, key);
      expect((checked?.code ?? 'verified') === code, `claim ${why}: ${checked?.code ?? 'verified'}`);
      heads.push({ why, expect: code, claim: c, proof: given, publicKey: key });
    };
    await head('the claim of the size 9 head, with the proof link.json carries for it', 'verified', claim);
    await head('a head that names deleted entries, signed with them', 'verified', await claimOf(deletedHead), deletedProof);
    await head('size raised by one after signing', 'INVALID_PROOF', { ...claim, size: claim.size + 1 });
    await head('size lowered to 0 after signing', 'INVALID_PROOF', { ...claim, size: 0 });
    await head('another root', 'INVALID_PROOF', { ...claim, root: e(new Uint8Array(32).fill(9)) });
    await head('revision raised after signing', 'INVALID_PROOF', { ...claim, revision: claim.revision + 1 });
    await head('another publicationHash', 'INVALID_PROOF', { ...claim, publicationHash: e(new Uint8Array(32).fill(4)) });
    await head('another createdAt', 'INVALID_PROOF', { ...claim, createdAt: '2026-11-22T00:00:00.000Z' });
    await head('a deleted digest added to a head signed without one', 'INVALID_PROOF', { ...claim, deleted: deletedHead.deleted! });
    await head('the deleted digest removed from a head signed with one', 'INVALID_PROOF', { ...(await claimOf({ ...deletedHead, deleted: undefined })) }, deletedProof);
    await head('another deleted digest', 'INVALID_PROOF', { ...(await claimOf(deletedHead)), deleted: await deletedDigest([issues[2]!.hash]) }, deletedProof);
    await head('the identity of another publication of this publisher', 'INVALID_PROOF', { ...claim, identity: otherIdentity });
    await head('the bare publicationId where the identity belongs', 'INVALID_PROOF', { ...claim, identity: head9.head.publicationId });
    await head('a proof signed with purpose snapshot over the same commitment', 'INVALID_PROOF', claim, await prove(press.key, keyId, 'snapshot', head9.authorization.commitmentHash, 'claim with purpose snapshot'));
    await head('a proof signed with purpose publication-close over the same commitment', 'INVALID_PROOF', claim, await prove(press.key, keyId, 'publication-close', head9.authorization.commitmentHash, 'claim with purpose close'));
    await head('another public key than the signer\'s', 'INVALID_PROOF', claim, head9.authorization, otherKey.publicKey);
    await head('the last signature byte changed', 'INVALID_SIGNATURE', claim, { ...partial(head9.authorization), signature: e(flipped) });

    const identity = claim.identity;
    const closeProof = await prove(press.key, keyId, 'publication-close', identity, 'claim close');
    const closes: Array<{ why: string; expect: string; commitment: string; proof: ClaimProof; publicKey: typeof publicKey }> = [];
    const close = async (why: string, code: string, commitment: string, proof: Proof = closeProof, key = publicKey) => {
      const checked = await claimFault('publication-close', commitment, partial(proof), key);
      expect((checked?.code ?? 'verified') === code, `close ${why}: ${checked?.code ?? 'verified'}`);
      closes.push({ why, expect: code, commitment, proof: partial(proof), publicKey: key });
    };
    await close('a close of the publication, over its identity', 'verified', identity);
    await close('the identity of another publication', 'INVALID_PROOF', otherIdentity);
    await close('the bare publicationId, which a close no longer signs', 'INVALID_PROOF', head9.head.publicationId);
    await close('a close signed over the bare publicationId, offered for the identity', 'INVALID_PROOF', identity, await prove(press.key, keyId, 'publication-close', head9.head.publicationId, 'claim close over the bare id'));
    await close('a head proof offered as a close of its own commitment', 'INVALID_PROOF', head9.authorization.commitmentHash, head9.authorization);
    await close('another public key than the signer\'s', 'INVALID_PROOF', identity, closeProof, otherKey.publicKey);

    await write('claim.json', {
      description:
        'The partial form of a head proof and of a close proof (DESIGN.md section 31.5, MP2-211, MP2-212): what a verifier with a public key and no key history checks. `identity` is SHA-256("manifest:publication-identity:1" NUL canonical { authority, publicationId, publisherId }), with `authority` the record hash of epoch 0. A head proof commits to SHA-256("manifest:head-proof:2" NUL canonical claim); a close commits to the identity. The proof carries no credentialId, commitmentHash or keyId: the verifier derives the last two. `expect` is `verified` or the error code. Passing says only that the holder of the public key signed the claim: not that the key is in any key history.',
      rule: 'MP2-210, MP2-211, MP2-212',
      authority: await anyRecordHash(epochZero),
      publisherId: head9.head.publisherId,
      publicationId: head9.head.publicationId,
      identity,
      head: head9.head,
      claim,
      canonicalClaim: text(claim),
      commitment: await claimCommitment(claim),
      heads,
      closes,
    });
  }

  // 6. Complete one-edition links.
  const links = [];
  for (const index of [8, 7]) {
    const link = await makeLink(press, log9, head9, index);
    expect((await verifyLink(link)).ok, `link ${index}`);
    links.push({ rule: 'MP2-040..MP2-045, MP2-070', expect: 'valid', edition: index + 1, link, url: await linkUrl(link) });
  }
  const base = await makeLink(press, log9, head9, 7);
  const invalidLink = async (why: string, code: string, link: unknown) => {
    const checked = await verifyLink(link as Link);
    expect(!checked.ok && checked.code === code, `invalid link ${why}: ${checked.ok ? 'ok' : checked.code}`);
    links.push({ rule: checked.ok ? '' : checked.rule, expect: code, why, link });
  };
  const other = issues[2]!;
  await invalidLink('an unreferenced record rides along', 'SCHEMA_INVALID', { ...base, records: [...base.records, other.document] });
  await invalidLink('two editions', 'SCHEMA_INVALID', { ...base, records: [...base.records, other.edition] });
  await invalidLink('document missing', 'MISSING_CONTENT', { ...base, records: base.records.filter((r) => r.kind !== 'document') });
  await invalidLink('path sibling changed', 'INVALID_PROOF', { ...base, path: [base.path[1]!, ...base.path.slice(1)] });
  await invalidLink('head size changed after the head was signed', 'INVALID_PROOF', { ...base, head: { ...base.head, size: 10 } });
  await invalidLink('the head names another publisher', 'INVALID_PROOF', { ...base, head: { ...base.head, publisherId: e(new Uint8Array(32).fill(9)) } });
  // A correctly signed link whose document breaks the content policy (MP2-070 step 9).
  const unsafeDoc = { ...issues[0]!.document, html: '<p>hello</p><script>alert(1)</script>' };
  const unsafeIssue = await makeIssue(press, 1, null, unsafeDoc.html);
  const unsafeLog = await leavesOracle([b(unsafeIssue.hash)]);
  const unsafeHead = await signHead(press, { n: 1, P, leaves: [b(unsafeIssue.hash)], root: unsafeLog.root, oracle: unsafeLog.oracle, issues: [unsafeIssue] }, 1, 'unsafe');
  const unsafeLink = await makeLink(press, { n: 1, P, leaves: [b(unsafeIssue.hash)], root: unsafeLog.root, oracle: unsafeLog.oracle, issues: [unsafeIssue] }, unsafeHead, 0);
  expect((await verifyLink(unsafeLink)).ok && !validateInertHtml(unsafeIssue.document.html).ok, 'unsafe link is signed but fails policy');
  // The sidecar and the publication link are gone from the format (owner decision, 2026-11-22): a link has exactly its members and kind `link`.
  await invalidLink('a link with a sidecar member: null', 'SCHEMA_INVALID', { ...base, sidecar: null });
  await invalidLink('a link with a sidecar member: pages', 'SCHEMA_INVALID', { ...base, sidecar: { before: [], previous: null, pages: [[]], content: [] } });
  await invalidLink('a link of format 2: an author head beside the head', 'SCHEMA_INVALID', { ...base, authorHead: { v: 2, kind: 'author-head' }, authorIndex: 0, authorPath: [] });
  await invalidLink('kind publication-link, which does not exist', 'SCHEMA_INVALID', { ...base, kind: 'publication-link' });
  // DESIGN 29.10 (L2): a format 4 link admits no version 1 PublicationRecord, whatever names it.
  const { expiry: _expiry, externalImages: _images, ...v2Fields } = press.publication as typeof press.publication & { expiry?: unknown; externalImages?: unknown };
  const v1Publication = { ...v2Fields, v: 1, rssEnabled: false };
  await invalidLink('a version 1 PublicationRecord in place of the version 2 one', 'UNSUPPORTED_VERSION', { ...base, records: base.records.map((r) => (r.kind === 'publication' ? v1Publication : r)) });
  links.push({ rule: 'MP2-070 step 9, MP-PRO-003', expect: 'CONTENT_POLICY_VIOLATION', why: 'valid signature over prohibited HTML', link: unsafeLink, url: await linkUrl(unsafeLink) });
  await write('link.json', { description: 'Complete one-edition links of format 4 (DESIGN.md MP2-190) for a size-9 publication head signed by the founding key, with an unapproved epoch 0 of the key history (24.12 item 1). `url` is https://manifest.page/read#v=2&p= followed by Base64url of the link\'s pack (format 4, DESIGN.md sections 21, 22.10 and 27.2). The pack encoder is deterministic, so every conforming encoder that follows section 21 byte for byte gives this URL; hash identity never depends on it (MP-PRO-014).', vectors: links });

  // 6b. The wire: transport and clientDataJSON cases for link.json vectors[0] (wire.ts).
  const first = await makeLink(press, log9, head9, 8);
  await writeTransportVectors(write, first, await linkUrl(first));
  await writeClientDataVectors(write, press, log9, head9);

  // 7. Lineage inside a page.
  const page = pageOf(await at(9), { start: 0, size: 9 });
  const swapped = { ...page, editions: [page.editions[1]!, page.editions[0]!, ...page.editions.slice(2)] };
  await write('pages.json', {
    description: 'Pages are checked against the node that names them: length, digest, sequence = start + i + 1, and previous = record hash of the edition before it.',
    rule: 'MP2-016, MP2-023',
    vectors: [
      { expect: 'valid', start: 0, size: 9, digest: e(await full.oracle({ start: 0, size: 9 })), page },
      { expect: 'INVALID_PROOF', why: 'editions 1 and 2 swapped', start: 0, size: 9, digest: e(await full.oracle({ start: 0, size: 9 })), computedDigest: await pageDigest(swapped), page: swapped },
    ],
  });
  expect((await pageDigest(page)) === e(await full.oracle({ start: 0, size: 9 })), 'page digest');
  void recordHash;
  void anyRecordHash;

  await writeMergeVectors(press, issues, at, head9, links, P);
  await writeExpiryVectors(press, write);
  await writeHeadKeyVectors(press);
}

/** MP2-060 rule 7 as amended by MP2-087: a reader holds link.json vectors[0] (edition 9 of 9), then opens a newer link of one entry. */
async function writeMergeVectors(press: Press, issues: Issue[], at: (n: number, p?: number) => Promise<Log>, head9: Awaited<ReturnType<typeof signHead>>, links: unknown[], P: number) {
  const heldLink = (links[0] as { link: Link }).link;
  const held = await verifyLink(heldLink);
  expect(held.ok && held.edition.sequence === 9, 'held link is edition 9 of 9');
  const heldHead = { size: heldLink.head.size, root: heldLink.head.root };
  const log40 = await at(40);
  const head40 = await signHead(press, log40, 40);
  const merges: unknown[] = [];
  const merge = async (why: string, newer: Link, want: string) => {
    const checked = await verifyLink(newer);
    expect(checked.ok, `merge newer link ${why}`);
    const ok = checked as Extract<typeof checked, { ok: true }>;
    const relation = await prefixOf(ok.knowledge, heldHead);
    expect(relation === want, `merge ${why}: ${relation}`);
    // A proven prefix (or the same head) keeps the held link's edition listed; otherwise the session starts again from the newer link.
    const listed = relation === 'extends' || relation === 'same' ? new Set([(held as typeof ok).edition.sequence, ok.edition.sequence]).size : 1;
    merges.push({ rule: 'MP2-060, MP2-087', why, held: { size: heldHead.size, root: heldHead.root, link: 'link.json vectors[0]' }, expect: relation, listedAfterMerge: listed, newer, url: await linkUrl(newer) });
  };
  await merge('same head, another edition: both listed', (links[1] as { link: Link }).link, 'same');
  await merge('newer head of 40, edition 10: its path holds MTH(editions 1-8) and the leaf of edition 9, so the held head is a proven prefix', await makeLink(press, log40, head40, 9), 'extends');
  await merge('newer head of 40, edition 9 again: the same edition, the held head is a proven prefix', await makeLink(press, log40, head40, 8), 'extends');
  await merge('newer head of 40, edition 40: its path knows nothing inside editions 1-9, so the two cannot be compared', await makeLink(press, log40, head40, 39), 'unverified');
  // A fork: the same editions 1-6, a different edition 7, then 8-40 chained on it, signed at size 40.
  const forkIssues = issues.slice(0, 6);
  for (let sq = 7; sq <= 40; sq++) {
    const base = issues[sq - 1]!;
    const html = sq === 7 ? base.document.html.replace('</p>', ' Another version of this edition.</p>') : base.document.html;
    forkIssues.push(await makeIssue(press, sq, forkIssues.at(-1)!.hash, html, base.edition.title, base.edition.createdAt));
  }
  const forkTree = await leavesOracle(forkIssues.map((i) => b(i.hash)));
  const forkLog: Log = { n: 40, P, leaves: forkIssues.map((i) => b(i.hash)), root: forkTree.root, oracle: forkTree.oracle, issues: forkIssues };
  const forkHead = await signHead(press, forkLog, 40, 'fork');
  await merge('fork: a newer head of 40 whose edition 7 differs; its edition 9 path proves MTH(editions 1-8) differs from the held head; both heads are validly signed', await makeLink(press, forkLog, forkHead, 8), 'conflict');
  void head9;

  await write('merges.json', {
    description: 'Merging two links of one publication (MP2-060 rule 7, MP2-087). A reader holds `held` (link.json vectors[0], edition 9 of the size-9 head) and opens `newer`, a link of one entry. `expect` is prefixOf(the newer link\'s knowledge, the held head): same, extends, conflict or unverified; the knowledge is the leaf and the siblings of the newer link\'s own inclusion path and nothing else. `listedAfterMerge` is the number of distinct editions the merge session lists: one per link that carries an entry, the held link\'s edition kept only when the held head is the same or a proven prefix.',
    vectors: merges,
  });
}

/**
 * vectors/head-key.json: links of format 4 (DESIGN.md 27.2, MP2-190), each with the verdict v2.ts's
 * checkLink reaches. Which key may sign a head: one active in the last epoch of the link's key
 * history. The identity is the press (scalar 1) with a second identity key (scalar 9) added at
 * epoch 1 and the founding key retired at epoch 2; scalar 2 is a key never in the history, scalar 5
 * another publisher's founding key. Run alone: bun factory/protocol-v2/vectors.ts
 */
export async function writeHeadKeyVectors(press: Press) {
  const HEAD_KEY_FIXTURE = 'SOFTWARE KEY FIXTURE; PRIVATE SCALARS 1, 2, 5 AND 9 ARE PUBLIC; DETERMINISTIC RFC 6979 SIGNATURES; NOT A PASSKEY CEREMONY';
  const identity = press.key;
  const second = await fixtureKey(9n);
  const stranger = await fixtureKey(2n);
  const descriptorOf = async (key: FixtureKey) => ({ keyId: await keyIdOf(key.publicKey), credentialId: key.credentialId, publicKey: key.publicKey });
  const founding = press.publisher.foundingKey;
  const secondKey = await descriptorOf(second);
  const sorted = <T extends { keyId: string }>(keys: T[]) => [...keys].sort((x, y) => Buffer.compare(Buffer.from(b(x.keyId)), Buffer.from(b(y.keyId))));

  // The key history: epoch 0 bare (24.12 item 1) or approved, epoch 1 adds the second key, epoch 2 retires the founding key.
  const authority0 = press.certificate.body;
  const bare: Certificate[] = [{ body: authority0, approvals: [] }];
  const approved: Certificate[] = [press.certificate];
  const authority1: AuthorityRecord = { ...authority0, epoch: 1, previous: press.authorityHash, activeKeys: sorted([founding, secondKey]), createdAt: '2026-11-21T11:00:00.000Z' };
  const hash1 = await recordHash(authority1);
  const approvals1 = [await prove(identity, founding.keyId, 'authority', hash1, 'head-key authority epoch 1'), await prove(second, secondKey.keyId, 'key-accept', hash1, 'head-key key-accept epoch 1')];
  const added: Certificate[] = [...bare, { body: authority1, approvals: approvals1 }];
  const authority2: AuthorityRecord = { ...authority1, epoch: 2, previous: hash1, activeKeys: [secondKey], createdAt: '2026-11-21T11:30:00.000Z' };
  const retired: Certificate[] = [...added, { body: authority2, approvals: [await prove(second, secondKey.keyId, 'authority', await recordHash(authority2), 'head-key authority epoch 2')] }];

  // Three editions of the press's publication, and two of a second publication of the same publisher.
  const issues: Issue[] = [];
  for (let s = 1; s <= 3; s++) issues.push(await makeIssue(press, s, issues.at(-1)?.hash ?? null, `<p>Entry ${s} of the identity press.</p>`));
  const log = await logOf(issues, 3, 32);
  const signed = await signHead(press, log, 3, 'head-key head 3');
  const head = signed.head;
  const seed = e(new Uint8Array(32).fill(8));
  const notes: PublicationRecord2 = { ...press.publication, publicationId: await publicationIdOf(press.publisher.publisherId, seed), seed, title: 'Notes', description: 'Notes, a second zine.' };
  const notesPress: Press = { ...press, publication: notes, publicationHash: await anyRecordHash(notes) };
  const notesIssues: Issue[] = [];
  for (let s = 1; s <= 2; s++) notesIssues.push(await makeIssue(notesPress, s, notesIssues.at(-1)?.hash ?? null, `<p>Note ${s}.</p>`));
  const notesLog = await logOf(notesIssues, 2, 32);
  const notesHead = (await signHead(notesPress, notesLog, 2, 'head-key notes head 2')).head;

  // Another publisher (scalar 5): its record, a bare epoch 0, and the same publication seed.
  const otherKey = await fixtureKey(5n);
  const otherFounding = await descriptorOf(otherKey);
  const otherPublisher: PublisherRecord = { v: 1, kind: 'publisher', publisherId: await publisherIdOf(otherKey.publicKey), foundingKey: otherFounding, createdAt: '2026-11-21T09:00:00.000Z' };
  const otherChain: Certificate[] = [{ body: { v: 1, kind: 'authority', publisherId: otherPublisher.publisherId, publisherHash: await recordHash(otherPublisher), epoch: 0, previous: null, activeKeys: [otherFounding], createdAt: '2026-11-21T09:00:00.000Z' }, approvals: [] }];

  type Vector = { name: string; rule: string; why: string; expect: string; link: Link; url: string };
  const vectors: Vector[] = [];
  let labels = 0;
  /** A head proof over `h` under epoch 0 of `chain` (DESIGN 31). */
  const sign = async (h: Head, key: FixtureKey, purpose = 'publication-head', chain: Certificate[] = bare) => prove(key, await keyIdOf(key.publicKey), purpose, await headProofCommitment(chain[0]!.body, h), `head-key ${labels++}`);

  type Parts = { head?: Head; entry?: number; signer?: FixtureKey; authorityChain?: Certificate[]; authorization?: Link['authorization']; publisher?: PublisherRecord; issues?: Issue[]; log?: Log; publication?: PublicationRecord2; edit?: (link: Link) => unknown };
  async function add(name: string, rule: string, why: string, expect: string, parts: Parts = {}) {
    const h = parts.head ?? head;
    const authorization = parts.authorization ?? (await sign(h, parts.signer ?? identity, 'publication-head', parts.authorityChain ?? bare));
    const built = await linkFrom({ publisher: parts.publisher ?? press.publisher, publication: parts.publication ?? press.publication, authorization, authorityChain: parts.authorityChain ?? bare, head: h, log: parts.log ?? log, index: (parts.entry ?? 3) - 1 });
    const link = (parts.edit ? parts.edit(built) : built) as Link;
    const checked = await checkLink(JSON.parse(text(link)));
    const verdict = checked.ok ? 'verified' : checked.code;
    if (verdict !== expect) throw new Error(`vector self-check failed: ${name}: the model says ${verdict}${checked.ok ? '' : ` (${checked.message})`}, the vector expects ${expect}`);
    const url = await encodeLinkUrl(JSON.parse(text(link)));
    const back = parseCanonicalLinkJson(await decodeLinkTransport({ form: 'url', url }));
    if (text(back) !== text(link)) throw new Error(`vector ${name}: the URL does not decode to the same JSON`);
    vectors.push({ name, rule, why, expect, link, url });
  }

  // Valid: the founding key, a second identity key, a second publication.
  await add('founding key, epoch 0 unapproved', 'MP2-190, 24.12 item 1', 'the key history is a bare epoch 0; the head proof by the founding key is its proof of possession', 'verified');
  await add('founding key, epoch 0 approved', 'MP2-190, version 1 section 4.1', 'epoch 0 carries its founding authority proof', 'verified', { authorityChain: approved, entry: 2 });
  await add('second identity key', 'MP2-190', 'epoch 1 adds the second key, which signs the head', 'verified', { signer: second, authorityChain: added, entry: 1 });
  await add('a second publication under the same key', 'MP2-190, 27.2', 'the founding key signs the head of another publication of this publisher', 'verified', { head: notesHead, log: notesLog, publication: notes, entry: 2 });

  // Retiring a key (27.11): the same head, judged by the chain the link carries.
  await add('founding key under the chain that ends before its retirement', '27.11', 'the chain ends at epoch 1, where the founding key is active: a link made before the retirement keeps verifying', 'verified', { authorityChain: added });
  await add('founding key under the chain that retires it', 'MP2-190, 27.11', 'epoch 2 retires the founding key, so it is not active in the last epoch of the chain', 'INVALID_AUTHORITY', { authorityChain: retired });
  await add('second key under the chain that retired the founding key', 'MP2-190, 27.11', 'the key that stays active signs after the retirement', 'verified', { signer: second, authorityChain: retired });

  // Keys that are not active in the last epoch.
  await add('second key under a chain that ends before it was added', 'MP2-190', 'the second key signs, but the link carries only epoch 0', 'INVALID_AUTHORITY', { signer: second });
  await add('a key never in the history', 'MP2-190', 'scalar 2, a key no epoch names, signs the head', 'INVALID_AUTHORITY', { signer: stranger });
  await add("another publisher's key", 'MP2-190', "another publisher's founding key signs this publisher's head, under this publisher's key history", 'INVALID_AUTHORITY', { signer: otherKey });

  // Another publisher's key history: every signature valid, refused where the head meets the publisher.
  await add("another publisher's history and record, under this publisher's head", 'MP2-190, MP2-031', "the link carries the other publisher's record and bare epoch 0, and the other key signs a head naming this publisher", 'INVALID_HASH', { signer: otherKey, publisher: otherPublisher, authorityChain: otherChain });
  const theirHead: Head = { ...head, publisherId: otherPublisher.publisherId };
  await add("another publisher's head over this publication's record", 'MP2-190, MP2-032', "the other publisher signs a head naming itself and this publication's record; this publication's id does not derive from the other publisher", 'INVALID_HASH', { head: theirHead, signer: otherKey, publisher: otherPublisher, authorityChain: otherChain });

  // The proof itself.
  await add('head proof with purpose snapshot', 'MP2-190', 'the founding key signs the head hash with purpose snapshot', 'INVALID_PROOF', { authorization: await sign(head, identity, 'snapshot') });
  await add('head proof with purpose authority', 'MP2-190', 'the founding key signs the head hash with purpose authority', 'INVALID_PROOF', { authorization: await sign(head, identity, 'authority') });
  const good = await sign(head, identity);
  await add('head proof naming another credential', 'MP2-190, version 1 MP-PRO-041', 'the proof names the founding keyId with the credential id of scalar 2', 'INVALID_PROOF', { authorization: { ...good, credentialId: stranger.credentialId } });
  await add('head changed after signing', 'MP2-190', 'the revision changed after the founding key signed, so the proof commits to another head hash', 'INVALID_PROOF', { authorization: good, edit: (l) => ({ ...l, head: { ...l.head, revision: 4 } }) });
  const der = Buffer.from(b(good.signature));
  der[der.length - 1]! ^= 1;
  await add('head signature changed', 'MP2-190', 'one bit of the head signature flipped', 'INVALID_SIGNATURE', { authorization: { ...good, signature: e(der) } });

  // The key history (24.12 item 1).
  await add('authority epoch 1 with no approval', '24.12 item 1, version 1 schema', 'only epoch 0 may carry approvals []', 'SCHEMA_INVALID', { signer: second, authorityChain: [...bare, { body: authority1, approvals: [] }] });
  await add('authority epoch 1 with only its key-accept', 'version 1 section 4.1', 'epoch 1 adds the second key with no authority proof', 'INVALID_AUTHORITY', { signer: second, authorityChain: [...bare, { body: authority1, approvals: [approvals1[1]!] }] });

  // DESIGN 29.10 (L3): the head proof commits to epoch 0, which names the publisher record. Each tamper
  // keeps the founding key's signature and changes the records consistently, as release review L3 did.
  const tampered = async (why: string, publisher: PublisherRecord, epochZero: AuthorityRecord, authorization = good) =>
    add(why, 'DESIGN 29.10, MP2-190', 'the proof was made over the genuine epoch 0, so it commits to another epoch 0', 'INVALID_PROOF', { publisher, authorityChain: [{ body: epochZero, approvals: [] }], authorization });
  const epochOf = async (publisher: PublisherRecord, change: Partial<AuthorityRecord> = {}): Promise<AuthorityRecord> => ({ ...authority0, publisherHash: await recordHash(publisher), activeKeys: [publisher.foundingKey], ...change });
  const olderPublisher: PublisherRecord = { ...press.publisher, createdAt: '1970-01-01T00:00:00.000Z' };
  await tampered("a bare epoch 0 whose publisher record's createdAt was changed to 1970, epoch 0 naming it", olderPublisher, await epochOf(olderPublisher));
  await tampered("a bare epoch 0 whose own createdAt was changed to 1999", press.publisher, { ...authority0, createdAt: '1999-01-01T00:00:00.000Z' });
  const otherCredential = e(new Uint8Array(16).fill(0xcd));
  const reCredentialed: PublisherRecord = { ...press.publisher, foundingKey: { ...founding, credentialId: otherCredential } };
  await tampered('the founding credential id changed in the publisher record, epoch 0 and the proof together', reCredentialed, await epochOf(reCredentialed), { ...good, credentialId: otherCredential });

  // DESIGN 29.6 (MP2-201): a head that names its deleted entries, signed with them.
  const deletedHead: Head = { ...head, deleted: await deletedDigest([issues[1]!.hash, e(new Uint8Array(32).fill(3))]) };
  await add('a head that names deleted entries', 'DESIGN 29.6, MP2-201', 'the head carries the digest of two deleted edition hashes and is signed with it; a reader of links does nothing more with it', 'verified', { head: deletedHead });
  await add('a head whose deleted digest changed after signing', 'DESIGN 29.6, MP2-190', 'the founding key signed the head without deleted; the link adds the member', 'INVALID_PROOF', { authorization: good, edit: (l) => ({ ...l, head: deletedHead }) });

  // DESIGN 29.7 (V1): a revision is at most 2^32 - 1.
  await add('a head revision at the bound, 4294967295', 'DESIGN 29.7', 'the largest revision a head may have, signed', 'verified', { head: { ...head, revision: REVISION_MAX } });
  await add('a head revision one above the bound, 4294967296', 'DESIGN 29.7', 'the head schema refuses it; nothing is clamped', 'SCHEMA_INVALID', { head: { ...head, revision: REVISION_MAX + 1 } });

  await Bun.write(
    `${DIR}head-key.json`,
    `${JSON.stringify(
      {
        fixtureClass: HEAD_KEY_FIXTURE,
        description:
          "Links of format 4 (DESIGN.md 27.2, MP2-190): a head signed by an identity key, which MUST be active in the last epoch of the link's authorityChain. `expect` is `verified` or the error code v2.ts checkLink reaches, written from the design text and not from packages/protocol. `link` is the link as JSON; a verifier inspects its canonical serialization (RFC 8785). `url` is that link packed in pack format 4 by packages/protocol/src/v2/codec.ts encodeLinkUrl, and decodes back to the same JSON. The publisher is scalar 1; scalar 9 is added at authority epoch 1, and scalar 1 retired at epoch 2.",
        vectors,
      },
      null,
      2,
    )}\n`,
  );
  return vectors.length;
}

if (import.meta.main) {
  const press = await makePress();
  console.log(`wrote ${await writeHeadKeyVectors(press)} vectors to ${DIR}head-key.json`);
}
