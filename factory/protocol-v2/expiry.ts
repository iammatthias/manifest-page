/**
 * Writes factory/protocol-v2/vectors/expiry.json (DESIGN.md MP2-153 and MP2-156, as built: one optional
 * `expiresAt` on an EditionRecord, version 1's other members unchanged). Each case is a link, the time
 * `now` it is verified at (epoch milliseconds, and the same instant as a Timestamp), and the outcome the
 * reference verifier (v2.ts) reaches. Run alone with `bun factory/protocol-v2/expiry.ts`, which writes only
 * this file; vectors.ts also calls it, so `bun factory/protocol-v2/model.ts` writes it with the rest.
 * SOFTWARE-KEY FIXTURES: private scalar 1, deterministic RFC 6979 signatures.
 */
import { decodeBase64Url, encodeBase64Url } from '../../packages/protocol/src/base64url';
import { canonicalize, type JsonValue } from '../../packages/protocol/src/json';
import { encodeLinkUrl } from '../../packages/protocol/src/v2/codec';
import { anyRecordHash, expiryAt, headHash, isExpired, leavesOracle, makeIssue, makeLink, makePress, peaks, signHead, verifyLink, type Issue, type Link, type Log, type Press } from './v2';

const P = 32;
const text = (v: unknown) => canonicalize(v as JsonValue);
const url = (link: unknown) => encodeLinkUrl(JSON.parse(text(link)));
const FIXTURE = 'SOFTWARE KEY FIXTURE; PRIVATE SCALAR 1 IS PUBLIC; DETERMINISTIC RFC 6979 SIGNATURES; NOT A PASSKEY CEREMONY';
const check = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`expiry vector self-check failed: ${what}`);
};
const iso = (ms: number) => new Date(ms).toISOString();
const e = encodeBase64Url;

/** Editions 1..n of one publication, `expires` giving the expiresAt of the editions that have one. */
async function chain(press: Press, n: number, expires: Record<number, string>): Promise<Log> {
  const issues: Issue[] = [];
  for (let s = 1; s <= n; s++) issues.push(await makeIssue(press, s, issues.at(-1)?.hash ?? null, `<p>Entry ${s} of the expiry fixtures.</p>`, undefined, undefined, expires[s]));
  const leaves = issues.map((i) => decodeBase64Url(i.hash));
  const { root, oracle } = await leavesOracle(leaves);
  return { n, P, leaves, root, oracle, issues };
}

/** The link with its records in raw record-hash order again, as a forger who changed a record would send it. */
async function sorted(link: Link): Promise<Link> {
  const keyed = await Promise.all(link.records.map(async (r) => [await anyRecordHash(r as never), r] as const));
  keyed.sort(([x], [y]) => Buffer.compare(Buffer.from(decodeBase64Url(x)), Buffer.from(decodeBase64Url(y))));
  return { ...link, records: keyed.map(([, r]) => r) };
}

export async function writeExpiryVectors(press: Press, write: (name: string, value: unknown) => Promise<unknown>) {
  const cases: unknown[] = [];

  // One link, one expiresAt. Edition 9 of 9 expires thirty days after the fixture's first edition.
  const T = '2026-12-21T10:09:00.000Z';
  const tMs = Date.parse(T);
  const log = await chain(press, 9, { 9: T });
  const signed = await signHead(press, log, 9, 'expiry head 9');
  const link = await makeLink(press, log, signed, 8);
  const edition = link.records.find((r) => r.kind === 'edition') as Issue['edition'];
  check(edition.expiresAt === T, 'the link carries expiresAt');

  const verdict = async (why: string, rule: string, subject: Link, nowMs: number, expect: string, extra: Record<string, unknown> = {}) => {
    const checked = await verifyLink(subject);
    if (expect === 'verified' || expect === 'expired') {
      check(checked.ok, `${why}: ${checked.ok ? '' : checked.code}`);
      const at = expiryAt(checked as Extract<typeof checked, { ok: true }>, nowMs);
      check(at.status === expect, `${why}: ${at.status}`);
      if (at.status === 'expired') extra = { expiresAt: at.expiresAt, ...extra };
    } else check(!checked.ok && checked.code === expect, `${why}: ${checked.ok ? 'ok' : checked.code}`);
    cases.push({ rule, why, now: iso(nowMs), nowMs, expect, ...extra, link: subject, url: await url(subject) });
  };

  await verdict('expiresAt is T; one hour before T', 'MP2-156', link, tMs - 3_600_000, 'verified');
  await verdict('expiresAt is T; at T itself', 'MP2-156', link, tMs, 'verified');
  await verdict('expiresAt is T; 299 s after T, inside the 300 s allowance', 'MP2-156', link, tMs + 299_000, 'verified');
  await verdict('expiresAt is T; exactly 300 s after T, still inside (the test is now > T + 300 s)', 'MP2-156', link, tMs + 300_000, 'verified');
  await verdict('expiresAt is T; 301 s after T', 'MP2-156', link, tMs + 301_000, 'expired');
  await verdict('expiresAt is T; a year after T', 'MP2-156', link, tMs + 365 * 86_400_000, 'expired');

  // The same link without an expiresAt never expires: a different edition record, a different leaf.
  const never = await chain(press, 9, {});
  const neverLink = await makeLink(press, never, await signHead(press, never, 9, 'expiry head 9 never'), 8);
  await verdict('no expiresAt: never expires, a hundred years on', 'MP2-153', neverLink, tMs + 100 * 365 * 86_400_000, 'verified');

  // The leaf covers expiresAt: changing or removing it is a record the head's tree does not contain.
  const changed = await sorted({ ...link, records: link.records.map((r) => (r.kind === 'edition' ? { ...r, expiresAt: '2027-12-21T10:09:00.000Z' } : r)) });
  await verdict('expiresAt changed to a later time after signing', 'MP2-153, MP2-021', changed, tMs - 3_600_000, 'INVALID_PROOF');
  const removed = await sorted({ ...link, records: link.records.map((r) => (r.kind === 'edition' ? (({ expiresAt: _, ...rest }) => rest)(r as Issue['edition']) : r)) as Link['records'] });
  await verdict('expiresAt removed after signing', 'MP2-153, MP2-021', removed, tMs + 365 * 86_400_000, 'INVALID_PROOF');
  const added = await sorted({ ...neverLink, records: neverLink.records.map((r) => (r.kind === 'edition' ? { ...r, expiresAt: T } : r)) });
  await verdict('expiresAt added after signing', 'MP2-153, MP2-021', added, tMs - 3_600_000, 'INVALID_PROOF');

  // Step 3 (schema): the member is a Timestamp strictly after createdAt, and null is not one.
  const created = edition.createdAt;
  const withExpiry = (value: unknown): Link => ({ ...link, records: link.records.map((r) => (r.kind === 'edition' ? { ...r, expiresAt: value } : r)) as Link['records'] });
  await verdict('expiresAt equal to createdAt', 'MP2-153', withExpiry(created), tMs - 3_600_000, 'SCHEMA_INVALID');
  await verdict('expiresAt before createdAt', 'MP2-153', withExpiry('2026-11-20T10:09:00.000Z'), tMs - 3_600_000, 'SCHEMA_INVALID');
  await verdict('expiresAt null: never is the absence of the member', 'MP2-153', withExpiry(null), tMs - 3_600_000, 'SCHEMA_INVALID');
  await verdict('expiresAt not a Timestamp', 'MP2-153', withExpiry('next week'), tMs - 3_600_000, 'SCHEMA_INVALID');

  await write('expiry.json', {
    description:
      'Entry expiry (DESIGN.md MP2-153 and MP2-156). An EditionRecord may carry one optional member, `expiresAt`, a Timestamp after `createdAt`; absent means never. `now` is the verifier\'s clock as epoch milliseconds (`nowMs`, also given as a Timestamp). After every other check passes, a link whose own edition has `expiresAt` and now > expiresAt + 300 s is `expired`: nothing of the entry is returned. At exactly +300 s it is verified. The `url` of each case is the link\'s pack (pack format 3, section 21) from the package encoder, which gives `expiresAt` a member number and an edition with one a shape of its own, appended after the shapes of section 21.3.',
    allowanceSeconds: 300,
    pruneAfterSeconds: 86_400,
    expiresAt: T,
    cases,
  });
}

if (import.meta.main) {
  const { mkdirSync } = await import('node:fs');
  const dir = new URL('./vectors/', import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  const write = (name: string, value: unknown) => Bun.write(`${dir}${name}`, `${JSON.stringify({ fixtureClass: FIXTURE, ...(value as object) }, null, 2)}\n`);
  await writeExpiryVectors(await makePress(), write);
  void isExpired;
}
