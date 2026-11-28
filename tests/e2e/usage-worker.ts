// The usage endpoint in the real Worker (DESIGN.md section 30): signed reports go to POST /usage on
// a running `wrangler dev` and each answer is checked. Every signature is made by a software key
// (packages/protocol/test/software-authenticator.ts): synthetic, never a passkey ceremony. What was
// counted is read afterwards with `bun factory/usage-report.ts local`, since no answer says.
//
// Run it only against a Worker of your own: it sends reports that are counted, so it has no default
// port and refuses the owner's preview on 8787.
//
//   BASE_PORT=8841 bun tests/e2e/usage-worker.ts
import { encodeBase64Url, keyIdOf, type AuthorityCertificate, type ProofPurpose } from '../../packages/protocol/src';
import { closeCommitment, closeSigningRequest, deletedDigest, epochZeroHash, headCommitment, type Head, type WebAuthnProof2 } from '../../packages/protocol/src/v2';
import { softwareAuthenticator } from '../../packages/protocol/test/software-authenticator';
import { reportOf, type UsageEvent } from '../../apps/web/src/usage/report';
import type { UsageReport } from '../../apps/web/src/usage/shape';

const PORT = process.env['BASE_PORT'];
if (!PORT || PORT === '8787') {
  console.error('usage: BASE_PORT=<the port of your own wrangler dev, never 8787> bun tests/e2e/usage-worker.ts');
  process.exit(2);
}
const STUDIO = `http://studio.manifest.localhost:${PORT}`;
const READER = `http://manifest.localhost:${PORT}`;
const RP_ID = 'studio.manifest.localhost';
const digest = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));

const authenticator = await softwareAuthenticator();
const keyId = await keyIdOf(authenticator.publicKey);
const publisherId = digest();
const chain = [{ body: { v: 1, kind: 'authority', publisherId, epoch: 0, activeKeys: [{ keyId, credentialId: encodeBase64Url(authenticator.credentialId), publicKey: authenticator.publicKey }] }, approvals: [] }] as unknown as AuthorityCertificate[];
const prove = (purpose: string, commitment: string, nonce?: string) =>
  authenticator.prove(purpose as ProofPurpose, commitment, keyId, { origin: STUDIO, rpId: RP_ID, ...(nonce ? { nonce } : {}) }) as unknown as Promise<WebAuthnProof2>;

async function head(publicationId: string, size: number, more: { deleted?: string[]; expiresAt?: string | null; revision?: number } = {}): Promise<UsageEvent> {
  const deleted = more.deleted ?? [];
  const value: Head = { v: 2, kind: 'head', publisherId, publicationId, publicationHash: digest(), revision: more.revision ?? size, size, root: digest(), createdAt: new Date().toISOString(), ...(deleted.length ? { deleted: await deletedDigest(deleted) } : {}) };
  return { kind: 'head', head: value, proof: await prove('publication-head', await headCommitment(await epochZeroHash(chain), value)), chain, deleted, expiresAt: more.expiresAt ?? null, gone: deleted.map(() => ({ expiresAt: null })) };
}

/** Posts through the host name by address: a `.localhost` name may not resolve outside a browser. */
async function send(reports: (UsageEvent | UsageReport)[], origin: string | null = STUDIO, host = STUDIO): Promise<number> {
  const body = JSON.stringify({ reports: await Promise.all(reports.map((report) => ('chain' in report ? reportOf(report) : report))) });
  const response = await fetch(`http://127.0.0.1:${PORT}/usage`, { method: 'POST', headers: { Host: new URL(host).host, 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body });
  const text = await response.text();
  // The reader's refusal is the Worker's method gate, which says "Method not allowed". The endpoint itself says nothing.
  if (host === STUDIO && text !== '') throw new Error(`the answer has a body: ${text.slice(0, 80)}`);
  return response.status;
}

let failed = 0;
function expect(label: string, got: number, want: number) {
  if (got !== want) failed++;
  console.log(`${got === want ? 'ok  ' : 'FAIL'} ${label}: ${got}${got === want ? '' : `, wanted ${want}`}`);
}

const zine = digest();
const first = await head(zine, 1, { expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() });
expect('a first signed head', await send([first]), 204);
expect('the same head again', await send([first]), 204);
expect('a run of two more heads in one request', await send([await head(zine, 2), await head(zine, 3)]), 204);
const deleted = [digest()];
expect('a head that signs one deletion, with its list', await send([await head(zine, 3, { deleted, revision: 4 })]), 204);
const forged = (await reportOf(await head(zine, 4))) as UsageReport & { kind: 'head' };
expect('a head whose size the signature does not cover', await send([{ ...forged, claim: { ...forged.claim, size: 400 } }]), 401);
const elsewhere = digest();
const wrongOrigin: Head = { v: 2, kind: 'head', publisherId, publicationId: elsewhere, publicationHash: digest(), revision: 1, size: 1, root: digest(), createdAt: new Date().toISOString() };
const evil = (await authenticator.prove('publication-head' as ProofPurpose, await headCommitment(await epochZeroHash(chain), wrongOrigin), keyId, { origin: 'https://evil.example', rpId: RP_ID })) as unknown as WebAuthnProof2;
expect('a head signed on another origin', await send([{ kind: 'head', head: wrongOrigin, proof: evil, chain, deleted: [], expiresAt: null, gone: [] }]), 401);
expect('counts with no signature', await send([{ kind: 'entry_created', n: 1 } as unknown as UsageReport]), 400);
expect('a report from another origin', await send([first], 'https://evil.example'), 403);
expect('a report with no Origin', await send([first], null), 403);
const onReader = await send([first], READER, READER);
expect('a report to the reader host', onReader, 405);
const notes = digest();
expect('a second publication and its close', await send([await head(notes, 1), { kind: 'close', publicationId: notes, proof: await prove('publication-close', await closeCommitment(chain, notes)), chain, gone: [{ expiresAt: null }] }]), 204);
const account = await closeSigningRequest(keyId, keyId, digest());
expect('the account deletion', await send([{ kind: 'account', proof: await prove('publication-close', keyId, account.nonce), chain, gone: [{ expiresAt: null }] }]), 204);
expect('a head after the account deletion', await send([await head(zine, 4)]), 204);

console.log(failed === 0 ? '\nEvery answer was as expected.' : `\n${failed} answers were wrong.`);
console.log('Expected counts for this run when the Worker has its database and secret: passkey_created 1, publication_created 2,');
console.log('entry_created 4 (one under a day a week ahead), entry_deleted 4 (one under unknown), publication_deleted 2, passkey_deleted 1; none of them otherwise.');
process.exit(failed === 0 ? 0 : 1);
